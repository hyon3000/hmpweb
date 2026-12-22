/* promotion safety: a page that does not list hmp-wav-header.js yet (older index.html) still gets it while the parser is running */
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpWavHeader)document.write('<script src="hmp-wav-header.js?v=5a8dee67"><\/script>');
/* HMP Web - "Record audio" tool. Plain browser JS: no modules, no build step.
 * SPDX-License-Identifier: MIT OR Beerware
 * Needs hmp-rec-common.js (globalThis.HMPRecCommon) loaded first, and the #dlg-rec-audio shell from index_dev.html.
 * Nothing is uploaded. The recording is written to a local file while it is made (picker, else browser storage,
 * else memory as a last resort), so memory use stays small for long recordings.
 */
(() => {
  'use strict';
  const ID = 'rec-audio';
  const MIMES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
  const WAV_LIMIT = 4000000000;        // WAV sizes are 32-bit; stop well before 4 GB
  const MEM_WARN = 200 * 1024 * 1024;  // only the last-resort in-memory WAV path uses this
  const READY = 'Press Start to record. Nothing is uploaded: the file is saved on this computer while you record.';
  const NO_SOUND = 'No sound was shared. In the sharing window choose a tab or screen and tick Share audio.';
  const QUIET = { quiet: true }, NOSOUND = { nosound: true };
  // AudioWorklet that turns the input into interleaved 16-bit PCM in batches of 4096 frames.
  const WORKLET_SRC = `
    const BATCH = 4096;
    class HmpRecPcm extends AudioWorkletProcessor {
      constructor() {
        super();
        this.ch = 0; this.buf = null; this.fill = 0; this.paused = false;
        this.port.onmessage = e => {
          const d = e.data || {};
          if ('paused' in d) { if (d.paused) this.flush(); this.paused = !!d.paused; }
          if (d.stop) { this.flush(); this.paused = true; this.port.postMessage({ done: true }); }
        };
      }
      flush() {
        if (this.buf && this.fill > 0) {
          const out = this.buf.slice(0, this.fill);
          this.port.postMessage({ ch: this.ch, pcm: out.buffer }, [out.buffer]);
        }
        this.fill = 0;
      }
      process(inputs) {
        const inp = inputs[0];
        if (this.paused || !inp || !inp.length || !inp[0] || !inp[0].length) return true;
        const ch = inp.length, len = inp[0].length;
        if (ch !== this.ch || !this.buf) { this.flush(); this.ch = ch; this.buf = new Int16Array(BATCH * ch); this.fill = 0; }
        for (let i = 0; i < len; i++) {
          for (let c = 0; c < ch; c++) {
            let s = inp[c][i]; s = s > 1 ? 1 : s < -1 ? -1 : s;
            this.buf[this.fill++] = s < 0 ? s * 32768 : s * 32767;
          }
          if (this.fill >= this.buf.length) this.flush();
        }
        return true;
      }
    }
    registerProcessor('hmp-rec-pcm', HmpRecPcm);
  `;

  const $ = id => document.getElementById(id);
  const H = () => globalThis.HMPRecCommon;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const extOf = m => /ogg/.test(m) ? 'ogg' : /mp4/.test(m) ? 'm4a' : 'webm';

  let ui = null;            // element references, built once
  let st = 'idle';          // idle | starting | recording | paused | finishing | done
  let S = null;             // the live recording session
  let lastRes = null;       // the finished file, kept until "Record again" or the page is left
  let canRecord = false;
  let exitAfterSave = false;
  let exitWaiters = [];
  let playerConfig = null;

  // Small element builder: attrs {text, true => boolean attribute, false/null => omitted}.
  function mk(tag, attrs, kids) {
    const e = document.createElement(tag);
    for (const k of Object.keys(attrs || {})) {
      const v = attrs[k];
      if (k === 'text') e.textContent = v;
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const c of kids || []) e.append(c);
    return e;
  }

  // Adds whatever the shell does not already provide. Existing elements with our ids are reused.
  function ensureUI() {
    if (ui) return true;
    const dlg = $('dlg-rec-audio'), start = $('rec-audio-start'), status = $('rec-audio-status'), source = $('rec-audio-source');
    const apply = $('rec-audio-apply');
    if (!dlg || (!start && !apply) || !status || !source) return false;
    const row = (apply || start).parentElement;
    let pause = $('rec-audio-pause'), stop = $('rec-audio-stop');
    if (!apply && !pause) {
      pause = mk('button', { id: 'rec-audio-pause', type: 'button', disabled: true, text: 'Pause' });
      if (stop) stop.before(pause); else row.append(pause);
    }
    if (!apply && !stop) { stop = mk('button', { id: 'rec-audio-stop', type: 'button', disabled: true, text: 'Stop' }); row.append(stop); }

    const time = $('rec-audio-time') || mk('strong', { id: 'rec-audio-time', text: '0:00' });
    const size = $('rec-audio-size') || mk('span', { id: 'rec-audio-size' });
    const meter = $('rec-audio-meter') || mk('meter', { id: 'rec-audio-meter', min: 0, max: 1, low: 0.6, high: 0.85, optimum: 0.4, value: 0, 'aria-label': 'Input level' });
    const panel = mk('div', { class: 'rec-audio-panel' }, [mk('p', {}, [time, ' ', size]), mk('p', {}, ['Input level: ', meter])]);

    const device = $('rec-audio-device') || mk('select', { id: 'rec-audio-device', 'aria-label': 'Microphone' });
    const aec = $('rec-audio-aec') || mk('input', { type: 'checkbox', id: 'rec-audio-aec' });
    const ns = $('rec-audio-ns') || mk('input', { type: 'checkbox', id: 'rec-audio-ns' });
    const agc = $('rec-audio-agc') || mk('input', { type: 'checkbox', id: 'rec-audio-agc' });
    const format = $('rec-audio-format') || mk('select', { id: 'rec-audio-format', 'aria-label': 'File format' }, [
      mk('option', { value: 'wav', text: 'WAV (uncompressed)' }),
      mk('option', { value: 'webm', text: 'WebM (Opus)' }),
      mk('option', { value: 'mp3', text: 'MP3' })]);
    if (![...format.options].some(o => o.value === 'mp3')) {
      format.textContent = '';
      format.append(mk('option', { value: 'wav', text: 'WAV (uncompressed)' }),
        mk('option', { value: 'webm', text: 'WebM (Opus)' }), mk('option', { value: 'mp3', text: 'MP3' }));
    }
    const inputRow = mk('p', {}, [mk('label', {}, ['Microphone: ', device])]);
    const micBox = mk('div', { id: 'rec-audio-mic-opts', class: 'rec-audio-opts' }, [
      mk('p', {}, [mk('label', {}, [aec, ' Reduce echo'])]),
      mk('p', {}, [mk('label', {}, [ns, ' Reduce background noise'])]),
      mk('p', {}, [mk('label', {}, [agc, ' Keep the volume steady'])]),
      mk('p', { class: 'rec-audio-hint', text: 'All three are off by default, which keeps music natural. Turn one on only if speech is hard to hear or the room is noisy.' })]);
    const fmtHint = mk('p', { id: 'rec-audio-format-hint', class: 'rec-audio-hint' });
    const fmtBox = mk('div', { class: 'rec-audio-opts' }, [mk('p', {}, [mk('label', {}, ['File format: ', format])]), fmtHint]);

    const hint = $('rec-audio-hint') || mk('p', { id: 'rec-audio-hint', class: 'rec-audio-hint' });
    source.closest('p').hidden = true;
    row.before(inputRow, hint, micBox, fmtBox);
    if (!apply) row.before(panel);

    const saved = mk('p', { id: 'rec-audio-saved', class: 'rec-audio-saved' });
    const where = mk('p', { id: 'rec-audio-where', class: 'rec-audio-hint' });
    const openBtn = mk('button', { id: 'rec-audio-open', type: 'button', text: 'Open in player' });
    const saveAgainBtn = mk('button', { id: 'rec-audio-save-again', type: 'button', text: 'Save again', hidden: true });
    const again = mk('button', { id: 'rec-audio-again', type: 'button', text: 'Record again' });
    const result = mk('div', { id: 'rec-audio-result', class: 'rec-audio-result', hidden: true },
      [saved, where, mk('p', {}, [openBtn, ' ', saveAgainBtn, ' ', again])]);
    status.after(result);

    ui = { dlg, apply, start, pause, stop, source, status, time, size, meter, device, aec, ns, agc, format, fmtHint, hint,
      micBox, saved, where, openBtn, saveAgainBtn, again, result };

    if (apply) apply.addEventListener('click', applyInPlayer);
    else {
      start.addEventListener('click', startRec);
      pause.addEventListener('click', togglePause);
      stop.addEventListener('click', () => stopRecording('button'));
    }
    openBtn.addEventListener('click', openInPlayer);
    saveAgainBtn.addEventListener('click', saveAgain);
    again.addEventListener('click', recordAgain);
    device.addEventListener('change', () => {
      source.value = device.value === 'hmp-loopback' ? 'loopback' : 'microphone';
      onSource();
    });
    source.addEventListener('change', onSource);
    format.addEventListener('change', onFormat);
    dlg.addEventListener('close', closeTool);
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => { if (dlg.open) refreshDevices(); });
    }
    if (!$('rec-audio-style')) {
      document.head.append(mk('style', { id: 'rec-audio-style', text: '.rec-audio-panel meter{width:100%;height:1.2em}.rec-audio-hint{font-size:90%;color:#555;margin:.2em 0}.rec-audio-opts p{margin:.35em 0}.rec-audio-saved{font-weight:bold;margin:.3em 0}.rec-audio-result{margin-top:.5em}.rec-audio-warn{color:#8a4b00}' }));
    }
    onSource(); onFormat();
    return true;
  }

  const host = () => ui?.apply ? globalThis.HMPRecAudioHost : null;

  function publish() {
    host()?.update(st, ui.status.textContent, S ? elapsedMs() / 1000 : (lastRes?.duration || 0), lastRes?.name);
  }

  function applyInPlayer() {
    const view = host();
    if (!view || !canRecord || !['idle', 'done'].includes(st)) return;
    lastRes = null;
    playerConfig = { source: ui.source.value, format: ui.format.value, constraints: micConstraints() };
    view.enter({ toggle: toggleInPlayer, stop: () => stopRecording('button'), exit: exitPlayerMode });
    setState('idle');
    say('Ready to record. Press Record to capture the selected input.');
    ui.dlg.close();
    $('play').focus();
  }

  function toggleInPlayer() {
    if (st === 'done') { lastRes = null; setState('idle'); }
    if (st === 'idle') startRec();
    else if (st === 'recording' || st === 'paused') togglePause();
  }

  function exitPlayerMode() {
    if (st === 'recording' || st === 'paused' || st === 'finishing') {
      exitAfterSave = true;
      const done = new Promise(resolve => exitWaiters.push(resolve));
      if (st !== 'finishing') stopRecording('button');
      return done;
    }
    if (st === 'starting' && S) {
      const pending = S;
      pending.cancelled = true;
      S = null;
      releaseSession(pending);
      setState('idle');
    }
    host()?.leave();
    return Promise.resolve(true);
  }

  function completeModeExit(saved = true) {
    if (!exitAfterSave) return;
    exitAfterSave = false;
    if (saved) host()?.leave();
    for (const resolve of exitWaiters.splice(0)) resolve(saved);
  }

  function say(msg, kind) {
    ui.status.textContent = msg;
    ui.status.classList.toggle('rec-audio-warn', kind === 'warn');
    publish();
  }

  function setState(s) {
    st = s;
    const live = s === 'recording' || s === 'paused', locked = s === 'starting' || s === 'finishing' || live;
    if (ui.apply) ui.apply.disabled = locked || !canRecord;
    else {
      ui.start.disabled = locked || s === 'done' || !canRecord;
      ui.pause.disabled = !live;
      ui.pause.textContent = s === 'paused' ? 'Resume' : 'Pause';
      ui.stop.disabled = !live;
    }
    for (const c of [ui.source, ui.format, ui.device, ui.aec, ui.ns, ui.agc]) c.disabled = locked;
    ui.result.hidden = s !== 'done';
    publish();
  }

  function onSource() {
    const mic = ui.source.value !== 'loopback';
    ui.micBox.hidden = !mic;
    ui.hint.textContent = mic
      ? 'Records from a microphone connected to this computer.'
      : 'Records the sound this computer plays, for example a video or music in a browser tab. Works best in Chrome or Edge on a computer. Firefox and phones usually cannot share computer sound.';
  }

  function onFormat() {
    ui.fmtHint.textContent = ui.format.value === 'wav'
      ? 'Keeps every detail, but makes big files (about 6 to 12 MB per minute).'
      : ui.format.value === 'mp3' ? 'MP3 is encoded locally with FFmpeg. A temporary WAV is kept in local browser storage until encoding finishes.'
        : 'Small WebM audio using Opus. Good for speech and most music.';
  }

  function checkSupport() {
    const md = navigator.mediaDevices || {};
    canRecord = !!(md.getUserMedia && (globalThis.AudioContext || globalThis.webkitAudioContext));
    const loop = [...ui.source.options].find(o => o.value === 'loopback');
    if (loop) {
      const can = !!md.getDisplayMedia;
      loop.disabled = !can;
      loop.textContent = can ? 'Computer sound' : 'Computer sound (not available in this browser)';
      if (!can && ui.source.value === 'loopback') ui.source.value = 'microphone';
    }
    const webm = [...ui.format.options].find(o => o.value === 'webm');
    const mp3 = [...ui.format.options].find(o => o.value === 'mp3');
    if (webm) webm.disabled = !globalThis.MediaRecorder || !MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus');
    if (mp3) mp3.disabled = typeof Worker !== 'function' || typeof File !== 'function'
      || typeof navigator.storage?.getDirectory !== 'function';
    if (!globalThis.MediaRecorder && ui.format.value !== 'wav') ui.format.value = 'wav';
    onSource(); onFormat();
    if (!canRecord) say('Recording is not possible in this browser. Please use a recent Chrome, Edge or Firefox, on a secure (https) page.', 'warn');
  }

  async function refreshDevices() {
    const md = navigator.mediaDevices;
    if (!ui || !md) return;
    let list = [];
    try { list = (await md.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch {}
    const keep = ui.device.value;
    ui.device.textContent = '';
    ui.device.append(new Option('Default microphone', ''));
    list.forEach((d, i) => ui.device.append(new Option(d.label || 'Microphone ' + (i + 1), d.deviceId)));
    if (md.getDisplayMedia) ui.device.append(new Option('System audio (loopback)', 'hmp-loopback'));
    ui.device.value = [...ui.device.options].some(o => o.value === keep) ? keep : '';
  }

  function openTool() {
    if (!ensureUI()) return;
    if (!ui.dlg.open) { try { ui.dlg.showModal(); } catch { /* already shown */ } }
    if (!H()) {
      say('Recording could not start because a helper file did not load. Reload the page and try again.', 'warn');
      setState(st);
      return;
    }
    checkSupport();
    refreshDevices();
    if (st === 'idle' && canRecord) say(ui.apply ? 'Choose an input and a format, then click Apply.' : READY);
    setState(st);
  }

  // Called when the dialog closes (Close button, Escape, or the tool registry).
  function closeTool() {
    if (ui?.apply) return;
    if (st === 'starting') { if (S) S.cancelled = true; return; }
    if (st === 'recording' || st === 'paused') stopRecording('closed');
  }

  function elapsedMs() {
    const s = S;
    if (!s) return 0;
    if (s.paused) return s.acc;
    if (s.raw) return s.chan ? s.bytes / (2 * s.chan * s.rate) * 1000 : 0;
    return s.acc + (s.seg ? performance.now() - s.seg : 0);
  }

  function levelNow() {
    const s = S;
    if (!s || !s.an) return 0;
    if (!s.fbuf) s.fbuf = new Float32Array(s.an.fftSize);
    s.an.getFloatTimeDomainData(s.fbuf);
    let sum = 0;
    for (let i = 0; i < s.fbuf.length; i++) sum += s.fbuf[i] * s.fbuf[i];
    return Math.min(1, Math.sqrt(sum / s.fbuf.length) * 3);
  }

  function tick() {
    const s = S;
    if (!s || !ui) return;
    ui.time.textContent = H().fmtTime(elapsedMs() / 1000);
    ui.size.textContent = s.bytes ? ' Saved so far: ' + H().fmtSize(s.bytes) : '';
    if (ui.apply) publish();
    else ui.meter.value = levelNow();
  }

  function fmtOf(s) {
    if (s.fmt === 'wav') { s.ext = 'wav'; s.mime = 'audio/wav'; }
    else if (s.fmt === 'mp3') { s.mime = 'audio/mpeg'; s.ext = 'mp3'; }
    else { s.mime = s.pick || 'audio/webm'; s.ext = 'webm'; }
    s.name = 'recording-' + H().stamp() + '.' + s.ext;
  }

  function micConstraints() {
    const audio = { echoCancellation: !!ui.aec.checked, noiseSuppression: !!ui.ns.checked, autoGainControl: !!ui.agc.checked };
    if (ui.device.value) audio.deviceId = { ideal: ui.device.value };
    return { audio };
  }

  // Computer sound: ask for a tab/screen with audio, drop the video part, keep only the audio track.
  async function getShared() {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' });
    stream.getVideoTracks().forEach(t => { t.stop(); stream.removeTrack(t); });
    if (!stream.getAudioTracks().length) { H().stopStream(stream); throw NOSOUND; }
    return stream;
  }

  function startError(e, phase) {
    const n = e && e.name;
    const button = host() ? 'Record' : 'Start';
    if (phase === 'save' && n === 'AbortError') return 'Saving was cancelled. Press ' + button + ' to try again.';
    if (phase === 'share' && (n === 'NotAllowedError' || n === 'AbortError')) return 'Sharing was cancelled. Press ' + button + ' again, then choose a tab or screen and tick Share audio.';
    if (n === 'RecordingAudioPaused') return 'The audio input could not start. Focus this tab and press ' + button + ' again.';
    return H().friendlyError(e, phase === 'share' ? 'the shared sound' : phase === 'mic' ? 'the microphone' : 'the recording');
  }

  function checkCancel(s) { if (s.cancelled || S !== s) throw QUIET; }

  async function startRec() {
    if (!ensureUI() || st !== 'idle' || !canRecord) return;
    lastRes = null;
    setState('starting');
    say('Preparing the audio input…');
    const selected = host() ? playerConfig : null;
    const loopback = (selected?.source ?? ui.source.value) === 'loopback';
    const requested = selected?.format ?? ui.format.value;
    const fmt = requested === 'webm' || requested === 'mp3' ? requested : 'wav';
    let note = '';
    const s = {
      fmt, pick: fmt === 'webm' ? (H().pickMime(['audio/webm;codecs=opus']) || 'audio/webm') : fmt === 'mp3' ? 'audio/mpeg' : '', ext: 'wav', mime: 'audio/wav', name: '',
      acc: 0, seg: 0, bytes: 0, chan: 0, rate: 0, chain: Promise.resolve(), werr: null, doneFn: null, closed: false,
      raw: fmt !== 'webm', sink: null, outputSink: null, mp3TempName: '', mp3TempHandle: null, stream: null, ctx: null, rec: null, wk: null, sp: null, src: null, an: null, gain: null,
      timer: 0, paused: false, fbuf: null, started: false, cancelled: false, skipPicker: !!selected
    };
    if (fmt === 'webm' && (!globalThis.MediaRecorder || !MediaRecorder.isTypeSupported?.(s.pick))) {
      setState('idle');
      say(fmt.toUpperCase() + ' recording is not supported in this browser. Choose WAV or another available format.', 'warn');
      return;
    }
    fmtOf(s);
    S = s;
    let phase = 'share';
    const getMicrophone = () => navigator.mediaDevices.getUserMedia(selected?.constraints ?? micConstraints());
    try {
      if (selected) {
        // Unlock live analysis from the Record gesture, before a permission sheet can consume it.
        const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
        s.ctx = new AudioContext();
        void s.ctx.resume().catch(() => {});
      }
      if (loopback || selected) {
        phase = loopback ? 'share' : 'mic';
        say(loopback ? 'Choose a tab or screen and enable audio sharing.' : 'Waiting for microphone access…');
        s.stream = await (loopback ? getShared() : getMicrophone());
        checkCancel(s);
      }
      phase = 'save';
      if (selected) say('Preparing recording storage…');
      // In the player, write to local temporary storage and offer the file on Stop.
      s.sink = s.raw ? await openWavSink(s.fmt === 'mp3' ? s.name.replace(/\.mp3$/i, '.wav') : s.name, s.fmt === 'mp3' || s.skipPicker, s.fmt === 'mp3')
        : await H().createSink({ suggestedName: s.name, mime: s.mime, ext: s.ext, description: 'Audio recording',
          skipPicker: s.skipPicker, onWarn: w => { if (S === s) say(w, 'warn'); } });
      if (s.fmt === 'mp3') s.outputSink = await H().createSink({ suggestedName: s.name, mime: s.mime, ext: s.ext,
        description: 'MP3 audio', skipPicker: s.skipPicker, requireStreaming: true, onWarn: w => { if (S === s) say(w, 'warn'); } });
      if (s.fmt === 'mp3') {
        const dir = await navigator.storage.getDirectory();
        s.mp3TempName = 'hmp-mp3-' + H().stamp() + '-' + Math.random().toString(36).slice(2, 8) + '.tmp';
        s.mp3TempHandle = await dir.getFileHandle(s.mp3TempName, { create: true });
      }
      checkCancel(s);
      if (!s.stream) {
        phase = 'mic';
        s.stream = await getMicrophone();
        checkCancel(s);
      }
      phase = 'go';
      if (selected) say('Starting capture and spectrogram…');
      note = (await beginCapture(s)) || note;
      checkCancel(s);
      s.started = true;
      s.seg = performance.now();
      s.timer = setInterval(tick, 200);
      setState('recording');
      say(note + 'Recording. Press Pause or Stop when you are done.');
    } catch (e) {
      releaseSession(s);
      if (s.sink && !s.started) { try { await s.sink.abort(); } catch { /* nothing more to do */ } }
      if (s.outputSink && !s.started) { try { await s.outputSink.abort(); } catch { /* nothing more to do */ } }
      if (s.mp3TempName) { try { await (await navigator.storage.getDirectory()).removeEntry(s.mp3TempName); } catch { /* cleanup is best effort */ } }
      if (S !== s) return;
      S = null;
      setState('idle');
      if (e === NOSOUND) say(NO_SOUND, 'warn');
      else if (e !== QUIET) say(startError(e, phase), 'warn');
    }
  }

  // Builds the audio graph, then starts the MediaRecorder (compressed) or the PCM capture (WAV).
  async function beginCapture(s) {
    let note = '';
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    s.ctx ??= new AC();
    s.rate = s.ctx.sampleRate;
    if (s.ctx.state !== 'running') await Promise.race([s.ctx.resume().catch(() => {}), sleep(1500)]);
    checkCancel(s);
    if (s.skipPicker && s.ctx.state !== 'running') throw new DOMException('Audio input context suspended', 'RecordingAudioPaused');
    s.src = s.ctx.createMediaStreamSource(s.stream);
    s.an = s.ctx.createAnalyser();
    s.an.fftSize = 1024;
    s.gain = s.ctx.createGain();
    s.gain.gain.value = 0;  // silent link to the output keeps the graph running without any sound
    s.src.connect(s.an);
    s.an.connect(s.gain);
    s.gain.connect(s.ctx.destination);
    if (host() && s.fmt === 'webm') {
      try { await attachPcm(s); } catch { /* compressed capture can still run without a PCM monitor */ }
    }
    checkCancel(s);
    if (s.fmt === 'webm') {
      try {
        s.rec = new MediaRecorder(s.stream, s.pick ? { mimeType: s.pick } : undefined);
        s.rec.ondataavailable = e => { if (e.data && e.data.size) { s.bytes += e.data.size; enqueue(s, () => s.sink.write(e.data)); } };
        s.rec.onerror = () => stopRecording('error');
        s.rec.start(1000);
      } catch {
        // Do not silently write WAV with a compressed filename.
        s.rec = null;
        throw new DOMException('Selected recording format is not supported', 'NotSupportedError');
      }
    }
    if (s.raw && !s.wk && !s.sp) await attachPcm(s);
    s.stream.getTracks().forEach(t => t.addEventListener('ended', () => {
      if (S === s && (st === 'recording' || st === 'paused')) stopRecording('ended');
    }));
    return note;
  }

  async function attachPcm(s) {
    const track = s.stream.getAudioTracks()[0];
    const reported = track?.getSettings?.().channelCount;
    const channels = Number.isInteger(reported) && reported > 0 ? Math.min(32, reported) : 0;
    try {
      if (!s.ctx.audioWorklet || !globalThis.AudioWorkletNode) throw new Error('no audio worklet');
      const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'text/javascript' }));
      try { await s.ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      const options = { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] };
      if (channels) {
        options.channelCount = channels;
        options.channelCountMode = 'explicit';
      }
      s.wk = new AudioWorkletNode(s.ctx, 'hmp-rec-pcm', options);
      s.wk.port.onmessage = m => onPcm(s, m.data);
      s.src.connect(s.wk);
      s.wk.connect(s.gain);
    } catch {
      // Fallback for browsers without AudioWorklet: ScriptProcessorNode (deprecated, but works everywhere).
      const nch = channels || 1;
      s.sp = s.ctx.createScriptProcessor(4096, nch, nch);
      s.sp.onaudioprocess = e => {
        if (s.paused || s.closed) return;
        const ib = e.inputBuffer, ch = ib.numberOfChannels, len = ib.length;
        const out = new Int16Array(len * ch), data = [];
        for (let c = 0; c < ch; c++) data.push(ib.getChannelData(c));
        let k = 0;
        for (let i = 0; i < len; i++) {
          for (let c = 0; c < ch; c++) {
            const v = Math.max(-1, Math.min(1, data[c][i]));
            out[k++] = v < 0 ? v * 32768 : v * 32767;
          }
        }
        if (ch) onPcm(s, { ch, pcm: out.buffer });
      };
      s.src.connect(s.sp);
      s.sp.connect(s.gain);
    }
  }

  function onPcm(s, d) {
    if (d.done) { if (s.doneFn) s.doneFn(); return; }
    if (s.closed || !d.pcm || !d.pcm.byteLength) return;
    if (S === s && s.started) host()?.feed(s, s.rate, d.ch, d.pcm);
    if (!s.raw) return;
    if (!s.chan) s.chan = d.ch;
    if (d.ch !== s.chan) return;
    s.bytes += d.pcm.byteLength;
    enqueue(s, () => s.sink.write(d.pcm));
    if (s.bytes > WAV_LIMIT && S === s) stopRecording('limit');
  }

  // Writes happen one after another, in order. A failed write (for example a full disk) stops the recording
  // but keeps everything written so far.
  function enqueue(s, fn) {
    s.chain = s.chain.then(() => (s.werr ? null : fn())).catch(e => {
      if (!s.werr) s.werr = e;
      if (S === s && (st === 'recording' || st === 'paused')) stopRecording('write');
    });
  }

  function togglePause() {
    const s = S;
    if (!s) return;
    if (st === 'recording') {
      s.acc = elapsedMs();
      s.seg = 0;
      s.paused = true;
      try { if (s.rec) s.rec.pause(); } catch { /* already paused */ }
      if (s.wk) s.wk.port.postMessage({ paused: true });
      setState('paused');
      say('Paused. Press Resume to continue, or Stop to finish.');
    } else if (st === 'paused') {
      s.paused = false;
      s.seg = performance.now();
      try { if (s.rec) s.rec.resume(); } catch { /* not paused */ }
      if (s.wk) s.wk.port.postMessage({ paused: false });
      setState('recording');
      say('Recording. Press Pause or Stop when you are done.');
    }
  }

  // FFmpeg core fetched on the page (CORS, storage-hosted on the deployed site) and SHA-256 checked, then handed to the
  // worker as Blobs. A worker importScripts() of the storage host is blocked by the page's cross-origin isolation.
  async function ffmpegCoreBlobs() {
    const get = async (path, type, sha) => {
      const r = globalThis.hmpFetchAsset ? await hmpFetchAsset(path) : await fetch(globalThis.hmpAssetUrl ? hmpAssetUrl(path) : new URL(path, document.baseURI));
      if (!r.ok) throw Error('FFmpeg file unavailable: ' + path);
      const bytes = await r.arrayBuffer();
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
      if (digest !== sha) throw Error('FFmpeg file integrity check failed: ' + path);
      return new Blob([bytes], { type });
    };
    return {
      js: await get('ffmpeg/ffmpeg-core.js', 'text/javascript', 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21'),
      wasm: await get('ffmpeg/ffmpeg-core.wasm', 'application/wasm', '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7'),
    };
  }
  async function encodeMp3File(file, outputHandle, sink) {
    const core = await ffmpegCoreBlobs();
    return new Promise((resolve, reject) => {
      const workerUrl = new URL('hmp-ffmpeg-worker.js?v=5232c116', document.baseURI);
      const worker = new Worker(workerUrl);
      let settled = false;
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        worker.terminate();
        err ? reject(err) : resolve(value);
      };
      worker.onerror = e => finish(new Error(e.message || 'FFmpeg worker failed'));
      worker.onmessage = e => {
        const m = e.data || {};
        if (m.error) { finish(new Error(m.error)); return; }
        if (m.stage) { if (S) say('Encoding MP3 locally…'); return; }
        if (Number.isFinite(m.progress) && S) say('Encoding MP3 locally… ' + Math.round(m.progress * 100) + '%');
        if (m.done) (async () => {
          const encoded = await outputHandle.getFile();
          if (encoded.size !== m.size) throw new Error('Temporary MP3 size did not match encoder output');
          const reader = encoded.stream().getReader();
          try {
            while (true) {
              const part = await reader.read();
              if (part.done) break;
              await sink.write(part.value);
            }
          } finally { reader.releaseLock(); }
          finish(null, m.size);
        })().catch(err => finish(err));
      };
      worker.postMessage({ id: 1, op: 'encode-mp3', file, outputHandle, core });
    });
  }

  function endText(reason, werr) {
    if (reason === 'ended') return 'The sound stopped or sharing ended, so the recording finished here. Everything up to this point is saved.';
    if (reason === 'limit') return 'The temporary WAV reached its 4 GB format limit. The recording up to that point was saved.';
    if (reason === 'error') return 'Recording stopped unexpectedly. Everything up to this point is saved.';
    if (reason === 'write') return 'Recording stopped: ' + H().friendlyError(werr, 'the recording') + ' Everything up to this point is saved.';
    return 'Recording saved.';
  }

  // Stops capture, releases the devices, then finishes the file. Data written so far always stays.
  async function stopRecording(reason) {
    const s = S;
    if (!s || (st !== 'recording' && st !== 'paused')) return;
    s.acc = elapsedMs();
    s.seg = 0;
    clearInterval(s.timer);
    setState('finishing');
    say('Saving the file. Please wait a moment...');
    try {
      if (s.rec && s.rec.state !== 'inactive') {
        const stopped = new Promise(r => s.rec.addEventListener('stop', r, { once: true }));
        s.rec.stop();
        await Promise.race([stopped, sleep(4000)]);
      }
      if (s.wk) {
        const drained = new Promise(r => { s.doneFn = r; });
        s.wk.port.postMessage({ stop: true });
        await Promise.race([drained, sleep(3000)]);
      }
    } catch { /* keep whatever was written */ }
    s.closed = true;
    try { await s.chain; } catch { /* ignore */ }
    releaseSession(s);
    let res, fallbackMessage = '';
    try {
      if (s.raw) {
        const wavName = s.fmt === 'mp3' ? s.name.replace(/\.mp3$/i, '.wav') : s.name;
        const wavRes = await s.sink.finish((n, junk) => wavHeader(n, s.rate, s.chan || 1, junk), s.fmt === 'mp3');
        if (s.fmt === 'mp3') {
          try {
            await encodeMp3File(wavRes.file, s.mp3TempHandle, s.outputSink);
            res = await s.outputSink.finish();
            try { await wavRes.cleanup?.(); } catch { /* temporary storage cleanup is best effort */ }
            try { await (await navigator.storage.getDirectory()).removeEntry(s.mp3TempName); } catch { /* cleanup is best effort */ }
          } catch (e) {
            try { await s.outputSink.abort(); } catch { /* keep the original WAV */ }
            const file = new File([wavRes.file], wavName, { type: 'audio/wav' });
            H().download(file);
            res = { file, name: wavName, size: file.size, where: 'download' };
            console.error('MP3 encoding failed; preserving the original WAV', e);
            fallbackMessage = 'MP3 encoding failed; the complete WAV was saved instead.';
            try { await (await navigator.storage.getDirectory()).removeEntry(s.mp3TempName); } catch { /* cleanup is best effort */ }
          }
        } else res = wavRes;
      } else res = await s.sink.finish();
    } catch (e) {
      if (s.sink && s.sink !== s.outputSink) { try { await s.sink.abort(); } catch { /* best effort: removes the temporary recording file */ } }
      if (s.outputSink) { try { await s.outputSink.abort(); } catch { /* best effort */ } }
      if (s.mp3TempName) { try { await (await navigator.storage.getDirectory()).removeEntry(s.mp3TempName); } catch { /* cleanup is best effort */ } }
      S = null;
      setState('idle');
      say('The recording could not be saved completely. ' + H().friendlyError(e, 'the recording'), 'warn');
      completeModeExit(false);
      return;
    }
    S = null;
    const duration = s.raw ? s.bytes / (2 * (s.chan || 1) * s.rate) : s.acc / 1000;
    if (fallbackMessage) { s.ext = 'wav'; s.mime = 'audio/wav'; }
    lastRes = { file: res.file, name: res.name, size: res.size, where: res.where, ext: s.ext, mime: s.mime, duration };
    try { host()?.addRecording(res.file); } catch (error) { console.error('Adding recording to playlist failed', error); }
    showResult();
    setState('done');
    say(fallbackMessage || endText(reason, s.werr), fallbackMessage ? 'warn' : undefined);
    completeModeExit();
  }

  function releaseSession(s) {
    clearInterval(s.timer);
    H().stopStream(s.stream);
    try { if (s.wk) { s.wk.port.onmessage = null; s.wk.disconnect(); } } catch { /* ignore */ }
    try { if (s.sp) { s.sp.onaudioprocess = null; s.sp.disconnect(); } } catch { /* ignore */ }
    try { if (s.src) s.src.disconnect(); if (s.an) s.an.disconnect(); if (s.gain) s.gain.disconnect(); } catch { /* ignore */ }
    try { if (s.ctx && s.ctx.state !== 'closed') s.ctx.close(); } catch { /* ignore */ }
  }

  function showResult() {
    const r = lastRes;
    ui.saved.textContent = 'Saved: ' + r.name + ' (' + H().fmtSize(r.size) + ')';
    ui.where.textContent = r.where === 'disk'
      ? 'It was saved to the place you chose.'
      : 'Your browser downloaded the file. Look in your Downloads folder.';
    ui.saveAgainBtn.hidden = !(r.where !== 'disk' && typeof globalThis.showSaveFilePicker === 'function');
  }

  async function saveAgain() {
    const r = lastRes;
    if (!r) return;
    const type = (r.file.type || r.mime || 'application/octet-stream').split(';')[0];
    try {
      const got = await H().saveBlob(new File([r.file], r.name, { type }), r.name, r.ext, 'Audio recording');
      if (!got) { say('Saving was cancelled. Your recording is still here: choose Save again.', 'warn'); return; }
      r.name = got.name; r.size = got.size; r.where = got.where;
      showResult();
      say(got.where === 'disk' ? 'Saved to the place you chose.' : 'Your browser downloaded the file. Look in your Downloads folder.');
    } catch (e) {
      say(H().friendlyError(e, 'the file'), 'warn');
    }
  }

  function openInPlayer() {
    if (!lastRes) return;
    const hm = globalThis.hmpTools;
    if (!hm || typeof hm.openFile !== 'function') { say('The player is not ready yet. Reload the page and try again.', 'warn'); return; }
    try { hm.openFile(lastRes.file); } catch { say('The player could not open this file. The recording is still saved.', 'warn'); return; }
    if (ui.dlg.open) ui.dlg.close();
  }

  function recordAgain() {
    if (st !== 'done') return;
    lastRes = null;
    ui.time.textContent = '0:00';
    ui.size.textContent = '';
    ui.meter.value = 0;
    setState('idle');
    say(READY);
  }

  // ---- Storage sinks for WAV (the shared helper cannot patch the header, so WAV has its own sink) ----

  // 16-bit PCM WAV header for `data` bytes of samples.
  // junk = the header is rewritten in place over an 80-byte reserve (save-picker file); it becomes RF64 when the recording passes 4 GB.
  function wavHeader(data, rate, ch, junk = false) {
    return globalThis.HmpWavHeader.make({ dataBytes: data, rate, channels: ch, junk, rf64: data + (junk ? 72 : 36) > 0xffffffff });   // hmp-wav-header.js
  }

  // Returns an object with write(ArrayBuffer), finish(makeHeader) -> {file,name,size,where}, abort().
  // Preference: save picker (header patched in place at the end), else browser storage (header added when
  // finishing, so the file is never rewritten), else memory (last resort, warned above 200 MB).
  async function openWavSink(name, skipPicker = false, requireStreaming = false) {
    if (!skipPicker && typeof globalThis.showSaveFilePicker === 'function') {
      try {
        const h = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }] });
        const w = await h.createWritable();
        await w.write(new Uint8Array(80));  // placeholder header (80 bytes: room for an RF64 header), rewritten with the real sizes at the end
        let bytes = 0;
        return {
          where: 'disk',
          write: async buf => { await w.write(buf); bytes += buf.byteLength; },
          finish: async (mkHeader, keepPrivate = false) => {
            await w.write({ type: 'write', position: 0, data: mkHeader(bytes, true) });
            await w.close();
            const file = await h.getFile();
            return { file, name: h.name, size: file.size, where: 'disk' };
          },
          abort: async () => { try { await w.abort(); } catch { /* nothing to undo */ } }
        };
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;  // the user cancelled: the caller reports it
        // any other picker problem: fall through to browser storage
      }
    }
    if (navigator.storage && navigator.storage.getDirectory) {
      try {
        const dir = await navigator.storage.getDirectory();
        const fh = await dir.getFileHandle('hmp-rec-' + H().stamp() + '-' + Math.random().toString(36).slice(2, 8) + '.pcm', { create: true });
        const w = await fh.createWritable();
        let bytes = 0;
        return {
          where: 'browser',
          write: async buf => { await w.write(buf); bytes += buf.byteLength; },
          finish: async (mkHeader, keepPrivate = false) => {
            await w.close();
            const pcm = await fh.getFile();
            const file = new File([mkHeader(bytes), pcm], name, { type: 'audio/wav' });
            if (!keepPrivate) H().download(file);
            return { file, name, size: file.size, where: keepPrivate ? 'browser' : 'download', cleanup: async () => { try { await dir.removeEntry(fh.name); } catch {} } };
          },
          abort: async () => { try { await w.abort(); } catch { /* nothing to undo */ } try { await dir.removeEntry(fh.name); } catch { /* best effort */ } }
        };
      } catch { /* no browser storage here */ }
    }
    if (requireStreaming) throw new DOMException('MP3 needs local OPFS storage for bounded-memory encoding.', 'NotSupportedError');
    const parts = [];
    let bytes = 0, warned = false;
    return {
      where: 'memory',
      write: async buf => {
        parts.push(buf);
        bytes += buf.byteLength;
        if (!warned && bytes > MEM_WARN) {
          warned = true;
          say('This recording is getting large (' + H().fmtSize(bytes) + ') and is held in memory. Stop soon to save it.', 'warn');
        }
      },
      finish: async (mkHeader, keepPrivate = false) => {
        const file = new File([mkHeader(bytes), ...parts], name, { type: 'audio/wav' });
        if (!keepPrivate) H().download(file);
        return { file, name, size: file.size, where: 'download' };
      },
      abort: async () => { parts.length = 0; }
    };
  }

  // Releases everything the page holds for this session: called on dialog close and when the page is left.
  function leaveSafely() {
    if (st === 'recording' || st === 'paused') stopRecording('closed');
  }

  let boots = 0;
  function boot() {
    const hm = globalThis.hmpTools;
    if (!hm || typeof hm.register !== 'function') {
      if (++boots < 40) setTimeout(boot, 150);
      return;
    }
    hm.register(ID, { open: openTool, close: closeTool });
    ensureUI();
    window.addEventListener('pagehide', leaveSafely);
    window.addEventListener('beforeunload', e => {
      if (st === 'recording' || st === 'paused') { e.preventDefault(); e.returnValue = ''; }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
