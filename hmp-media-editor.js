/* promotion safety: a page that does not list hmp-wav-header.js yet (older index.html) still gets it while the parser is running */
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpWavHeader)document.write('<script src="hmp-wav-header.js?v=5a8dee67"><\/script>');
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpEditorIcons)document.write('<script src="hmp-editor-icons.js?v=23f80476"><\/script>');
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HMPEditorSnap)document.write('<script src="hmp-editor-snap.js?v=247b8659"><\/script>');
/* Local browser media editor for HMP. */
(() => {
  'use strict';
  // shared editor look (older pages do not list the stylesheet or the dialog class)
  if (!document.querySelector('link[href^="hmp-editor-ui.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'hmp-editor-ui.css?v=517adaa4'; document.head.appendChild(l); }
  document.getElementById('dlg-media-editor')?.classList.add('hmp-editor');

  const RATE = 48000;
  const FPS = 30;
  const MAX_SIZE = 4096;
  const C = globalThis.HMPRecCommon;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const COLORS = globalThis.HMPVideoColor;
  const Curves = globalThis.HMPEditCurves;
  const kindOf = clip => clip.kind ?? clip.asset.kind;
  const T = globalThis.HMPEditorTools;
  const KF = globalThis.HMPEditorKeyframes, TR = globalThis.HMPEditorTracks, TX = globalThis.HMPEditorText, RN = globalThis.HMPEditorRender, TRN = globalThis.HMPEditorTrans;
  const FXM = globalThis.HMPEditorFx;
  const hasSound = clip => kindOf(clip) !== 'image' && !clip.silent && !clip.fx?.mute && T.gainLinear(clip) > 0 &&
    (clip.volume > 0 || clip.curves?.volume?.some(point => point.y > 0));
  const integrals = new WeakMap(), linear = Curves.integral();
  function speedMap(clip) {
    const points = clip.curves?.speed;
    if (!points?.length) return linear;
    if (!integrals.has(points)) integrals.set(points, Curves.integral(points));
    return integrals.get(points);
  }
  const lengthOf = clip => (clip.out - clip.in) * clip.stretch / speedMap(clip).mean;
  const endOf = clip => clip.start + lengthOf(clip);
  const fraction = (clip, time) => (time - clip.start) / lengthOf(clip);
    const baseValue = (clip, key) => key === 'speed' ? 1 : key === 'rotation' ? (clip.rotation ?? 0) : key === 'scale' ? (clip.scale ?? 100) :
    FXM.SPEC[key] ? (clip.look?.[key] ?? FXM.SPEC[key].value) :
    (clip.color && Object.hasOwn(clip.color, key) ? clip.color[key] : clip[key]);
  const valueAt = (clip, key, time) => KF.value(clip.curves?.[key], fraction(clip, time), baseValue(clip, key),
    key === 'speed' || key === 'pitch' ? undefined : clip.curveModes?.[key]);
  function forwardSource(clip, frac) {
    const speed = speedMap(clip);
    return clip.in + (clip.out - clip.in) * speed.at(frac) / speed.mean;
  }
  // A reversed clip plays its own output backwards: output time t shows what the forward clip shows at its length - t.
  function sourceTime(clip, time) {
    if (clip.freeze) return clip.in;
    const frac = fraction(clip, time);
    return forwardSource(clip, clip.reverse ? 1 - frac : frac);
  }
  function fadeAt(clip, time, visual = false) {
    const fade = clip.fade || {};
    const pos = time - clip.start + (fade.offset || 0);
    const remaining = (fade.length ?? lengthOf(clip)) - pos;
    const fadeOut = visual && fade.audioOut ? 0 : fade.out;
    // Sound crossfades use an equal-power curve (sine in, cosine out) so the loudness stays constant.
    const shape = x => !visual && fade.curve === 'power' ? Math.sin(x * Math.PI / 2) : x;
    return (fade.in && !(visual && clip.trans) ? shape(clamp(pos / fade.in, 0, 1)) : 1) * (fadeOut ? shape(clamp(remaining / fadeOut, 0, 1)) : 1);
  }
  const imageEffects = [
    ['blur', 'Blur (px)', 32], ['pixelate', 'Pixel size (px)', 64], ['vignette', 'Vignette (%)', 100],
    ['grayscale', 'Grayscale (%)', 100], ['sepia', 'Sepia (%)', 100], ['invert', 'Invert (%)', 100],
  ];

  function scaleFade(clip, ratio) {
    if (!clip.fade || ratio === 1) return;
    const fade = { ...clip.fade };
    for (const key of ['in', 'out', 'offset', 'length']) if (fade[key] !== undefined) fade[key] *= ratio;
    clip.fade = fade;
  }

  function setStretch(clip, stretch) {
    scaleFade(clip, stretch / clip.stretch);
    clip.stretch = stretch;
  }

  const milliseconds = value => Math.round(value * 1000) / 1000;
  const stamp = () => C.stamp();
  // The main player must not keep playing underneath the editor (two sounds at once).
  const pauseMainPlayer = () => {
    const button = document.getElementById('play');
    if (button && /^\s*pause/i.test(button.textContent)) button.click();
  };
  const displayTime = value => value.toFixed(2) + ' s';
  const abortError = () => new DOMException('Export cancelled', 'AbortError');

  function element(tag, properties = {}, ...children) {
    const el = document.createElement(tag);
    Object.assign(el, properties);
    el.append(...children);
    return el;
  }

  function waitFor(target, event, ready, signal, ms = 8000) {
    signal?.throwIfAborted();
    if (ready?.()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error('Media did not finish loading.')), ms);
      const success = () => finish();
      const failure = () => finish(new Error('This media file could not be decoded.'));
      const cancel = () => finish(signal.reason);
      function finish(error) {
        clearTimeout(timeout);
        target.removeEventListener(event, success);
        target.removeEventListener('error', failure);
        signal?.removeEventListener('abort', cancel);
        if (error) reject(error); else resolve();
      }
      target.addEventListener(event, success);
      target.addEventListener('error', failure);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  function mediaKind(file) {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name)) return 'image';
    if (file.type.startsWith('audio/') || /\.(wav|mp3|flac|aac|m4a|ogg|oga|opus|aiff?)$/i.test(file.name)) return 'audio';
    if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|mkv|avi)$/i.test(file.name)) return 'video';
    if (/\.(mid|midi|kar|rmi)$/i.test(file.name) || /midi/.test(file.type)) throw new Error('MIDI files cannot be edited here. Convert it to audio with Save As first, then import that audio.');
    throw new Error('Choose an audio, video or image file.');
  }

  function videoElement(url) {
    return element('video', { src: url, muted: true, playsInline: true, preload: 'auto' });
  }

  function disposeMedia(media) {
    if (!(media instanceof HTMLMediaElement)) return;
    media.pause();
    media.removeAttribute('src');
    media.load();
  }

  async function mediaAsset(file, signal) {
    const kind = mediaKind(file);
    const url = URL.createObjectURL(file);
    let media;
    try {
      if (kind === 'image') {
        media = element('img');
        media.src = url;
        await waitFor(media, 'load', () => media.complete && media.naturalWidth > 0, signal);
        return { file, kind, url, media, width: media.naturalWidth, height: media.naturalHeight, length: 5 };
      }
      media = kind === 'video' ? videoElement(url) : element('audio', { src: url, preload: 'metadata' });
      await waitFor(media, 'loadedmetadata', () => media.readyState >= 1, signal);
      if (!Number.isFinite(media.duration)) {
        // MediaRecorder WebM sometimes has no Duration element; seeking to the end reveals it.
        media.currentTime = 1e12;
        await waitFor(media, 'durationchange', () => Number.isFinite(media.duration), signal, 5000);
        media.currentTime = 0;
      }
      if (media.duration <= 0) throw new Error('The file has no playable duration.');
      return { file, kind, url, media, width: media.videoWidth, height: media.videoHeight, length: media.duration };
    } catch (error) {
      disposeMedia(media);
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  const wavHeader = frames => globalThis.HmpWavHeader.make({ frames, rate: RATE, channels: 2 });   // hmp-wav-header.js

  function pcm16(buffer, offset = 0) {
    const bytes = new Uint8Array((buffer.length - offset) * 4);
    const output = new DataView(bytes.buffer);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const sample = value => clamp(Math.round(value * 32768), -32768, 32767);
    for (let frame = offset; frame < buffer.length; frame++) {
      const position = (frame - offset) * 4;
      output.setInt16(position, sample(left[frame]), true);
      output.setInt16(position + 2, sample(right[frame]), true);
    }
    return bytes;
  }

  async function spectralAudio(buffer, fx, signal) {
    // The shared player worklet emits a 2048-frame delayed signal.
    const delay = 2048, channels = buffer.numberOfChannels;
    const context = new OfflineAudioContext(channels, buffer.length + delay, buffer.sampleRate);
    await context.audioWorklet.addModule('./hmp-segment-fx-worklet.js');
    signal.throwIfAborted();
    const source = context.createBufferSource(), split = context.createChannelSplitter(channels);
    const result = context.createChannelMerger(channels);
    const eq = fx.eq?.length ? HMPEditorFx.eqBins(fx.eq.map(({ x, y }) => ({ x, db: y })), 2048, buffer.sampleRate) : null;
    source.buffer = buffer;
    source.connect(split);
    for (let ch = 0; ch < channels; ch += 2) {
      const pair = context.createChannelMerger(2), unpair = context.createChannelSplitter(2);
      const node = new AudioWorkletNode(context, 'hmp-segment-fx', { outputChannelCount: [2],
        channelCount: 2, channelCountMode: 'explicit', processorOptions: { active: true, amount: (fx.noise || 0) / 100, eq } });
      split.connect(pair, ch, 0);
      split.connect(pair, Math.min(ch + 1, channels - 1), 1);
      pair.connect(node).connect(unpair);
      unpair.connect(result, 0, ch);
      if (ch + 1 < channels) unpair.connect(result, 1, ch + 1);
    }
    result.connect(context.destination);
    source.start();
    const rendered = await context.startRendering();
    signal.throwIfAborted();
    for (let ch = 0; ch < channels; ch++) buffer.copyToChannel(rendered.getChannelData(ch).subarray(delay), ch);
    return buffer;
  }

  function audioRoute(context, input, destination, fx, phaseOrigin) {
    if (fx?.balance || fx?.chorus || fx?.reverb || fx?.compressor) {
      const route = HMPEditorFx.createMediaEffects(context, destination, fx.balance || 0, fx.chorus || 0, fx.reverb || 0, phaseOrigin);
      route.setCompressor(!!fx.compressor, fx.threshold ?? -24, fx.ratio ?? 4);
      destination = route.input;
    }
    for (const [key, type, hz] of [['bass', 'lowshelf', 160], ['mid', 'peaking', 1000], ['treble', 'highshelf', 5000]]) {
      if (!fx?.[key]) continue;
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      filter.gain.value = fx[key];
      input.connect(filter);
      input = filter;
    }
    input.connect(destination);
  }

  function setClipGain(param, clip, begin, length, clock) {
    const unit = T.gainLinear(clip);
    const gainAt = time => valueAt(clip, 'volume', time) * fadeAt(clip, time) * unit;
    param.setValueAtTime(gainAt(begin), clock);
    if (!clip.fade && !clip.curves?.volume?.length) return;
    const finish = begin + length;
    const fade = clip.fade || {};
    const origin = clip.start - (fade.offset || 0);
    const tail = origin + (fade.length ?? lengthOf(clip));
    const candidates = [origin, origin + (fade.in || 0), tail - (fade.out || 0), tail,
      ...(clip.curves?.volume || []).flatMap(point => {
        const t = clip.start + point.x * lengthOf(clip);
        return clip.curveModes?.volume === 'hold' ? [t - 0.002, t] : [t];
      })];
    const edges = [...new Set(candidates.filter(edge => edge > begin && edge < finish))].sort((a, b) => a - b);
    let from = begin;
    for (const to of [...edges, finish]) {
      // Sample the product of the fades and the piecewise linear volume envelope.
      const steps = clip.fade?.curve === 'power' ? 32 : 12;
      for (let step = 1; step <= steps; step++) {
        const time = from + (to - from) * step / steps;
        param.linearRampToValueAtTime(gainAt(time), clock + time - begin);
      }
      from = to;
    }
  }

  // Reversed clips never copy the whole clip: only 5 s pieces are filled (all at once for an offline block, lazily when playing live).
  function queueReversed(context, gain, clip, buffer, transformed, begin, length, startAt, sources) {
    const rate = buffer.sampleRate, channels = buffer.numberOfChannels;
    const total = transformed ? buffer.length : Math.max(0, Math.round(clip.out * rate) - Math.round(clip.in * rate));
    const base = transformed ? buffer.length - 1 : Math.round(clip.out * rate) - 1;
    const first = Math.round((begin - clip.start) * rate), last = Math.min(total, first + Math.round(length * rate));
    const planes = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
    const piece = Math.round(rate * 5);
    const place = (from, count) => {
      const chunk = new AudioBuffer({ length: count, numberOfChannels: channels, sampleRate: rate });
      for (let ch = 0; ch < channels; ch++) chunk.copyToChannel(T.reverseInto(planes[ch], new Float32Array(count), base, from, count), ch);
      const source = context.createBufferSource();
      source.buffer = chunk;
      source.connect(gain);
      source.start(startAt + (from - first) / rate);
      sources.push(source);
    };
    let next = first;
    const pump = () => {
      const live = !(context instanceof OfflineAudioContext);
      while (next < last && context.state !== 'closed' &&
          (!live || startAt + (next - first) / rate - context.currentTime < 8)) {
        const count = Math.min(piece, last - next);
        place(next, count);
        next += count;
      }
      return next >= last || context.state === 'closed';
    };
    if (!pump()) {
      const timer = setInterval(() => { if (pump()) clearInterval(timer); }, 500);
    }
  }

  function queueAudio(context, destination, clips, start, end, clock) {
    const sources = [];
    for (const clip of clips) {
      const transformed = clip.renderedAudio?.buffer;
      const buffer = transformed ?? clip.asset.audioBuffer;
      const begin = Math.max(start, clip.start);
      const from = (transformed ? 0 : clip.in) + begin - clip.start;
      const length = Math.min(end, endOf(clip)) - begin;
      if (!buffer || !hasSound(clip) || length <= 0 || (!clip.reverse && from >= buffer.duration)) continue;
      const gain = context.createGain();
      const startAt = Math.max(0, clock + begin - start);
      setClipGain(gain.gain, clip, begin, length, startAt);
      audioRoute(context, gain, destination, clip.fx, Math.max(0, start - clock));
      if (clip.reverse) { queueReversed(context, gain, clip, buffer, !!transformed, begin, length, startAt, sources); continue; }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.start(startAt, from, Math.min(length, buffer.duration - from));
      sources.push(source);
    }
    return sources;
  }

  async function inspectAudioTracks(clips, signal) {
    const failed = [];
    const audio = [...new Set(clips.filter(c => hasSound(c)).map(c => c.asset))];
    for (const asset of audio) {
      signal?.throwIfAborted();
      if (asset.audioBuffer) continue;
      try {
        const decoder = new OfflineAudioContext(2, 1, RATE);
        asset.audioBuffer = await decoder.decodeAudioData(await asset.file.arrayBuffer());
      } catch {
        await waitFor(asset.media, 'loadeddata', () => asset.media.readyState >= 2, signal, 1500).catch(() => {});
        // A video may have no audio track. Chromium can distinguish it from an undecodable track.
        let silent = false;
        if (asset.kind === 'video' && asset.media.readyState >= 2 && asset.media.captureStream) {
          const probe = asset.media.captureStream();
          silent = !probe.getAudioTracks().length;
          for (const track of probe.getTracks()) track.stop();
        }
        if (!silent) failed.push(asset.file.name);
      }
    }
    signal?.throwIfAborted();
    return failed;
  }

  async function transformAudio(clip, signal) {
    const source = clip.asset.audioBuffer;
    const { speed, pitch } = clip.curves || {};
    const spectral = clip.fx?.eq?.some(point => point.y !== 0) || clip.fx?.noise;
    if (!source || !hasSound(clip) || (clip.stretch === 1 && clip.pitch === 0 && !speed?.length && !pitch?.length && !spectral)) {
      clip.renderedAudio = null;
      return;
    }
    const key = JSON.stringify([clip.in, clip.out, clip.stretch, clip.pitch, speed, pitch, clip.fx?.eq, clip.fx?.noise]);
    if (clip.renderedAudio?.key === key) return;
    clip.renderedAudio = null;
    const rate = source.sampleRate;
    const from = Math.round(clip.in * rate);
    const to = Math.max(from + 1, Math.round(clip.out * rate));
    const frames = Math.max(1, Math.ceil(lengthOf(clip) * rate));
    if (from >= source.length) return;
    if ((frames + to - from) * source.numberOfChannels * 4 > 512 * 1024 * 1024) {
      throw new Error('Trim this clip to a shorter segment before applying stretch or pitch.');
    }
    signal.throwIfAborted();
    // A video can outlast its audio track. Preserve the source clock through that silence.
    const planes = Array.from({ length: source.numberOfChannels }, (_, index) => {
      const samples = source.getChannelData(index).subarray(from, to);
      if (samples.length === to - from) return samples.slice();
      const plane = new Float32Array(to - from);
      plane.set(samples);
      return plane;
    });
    const worker = new Worker('hmp-media-edit-stretch-worker.js?v=7caa35ca');
    try {
      const output = await new Promise((resolve, reject) => {
        const abort = () => finish(signal.reason);
        function finish(error, result) {
          signal.removeEventListener('abort', abort);
          if (error) reject(error); else resolve(result);
        }
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({ data }) => finish(data.error ? new Error(data.error) : null, data.output);
        worker.onerror = event => finish(new Error(event.message || 'Audio processing failed.'));
        try { worker.postMessage({ planes, sampleRate: rate, stretch: clip.stretch, pitch: clip.pitch, frames, curves: { speed, pitch } }, planes.map(p => p.buffer)); }
        catch (error) { finish(error); }
      });
      const buffer = new AudioBuffer({ length: frames, numberOfChannels: output.length, sampleRate: rate });
      output.forEach((channel, index) => buffer.copyToChannel(channel, index));
      clip.renderedAudio = { key, buffer: spectral ? await spectralAudio(buffer, clip.fx, signal) : buffer };
    } finally {
      worker.terminate();
    }
  }

  function createEditor(dialog) {
    const $ = id => dialog.querySelector('#' + id);
    const canvas = $('ed-output'), source = $('ed-source'), ctx = canvas.getContext('2d'), srcCtx = source.getContext('2d');
    const project = { assets: [], clips: [], selectedAsset: null, selected: null, time: 0, nextId: 1, range: null, tracks: [], markers: [], activeTrack: null, subs: null, bg: undefined };
    const inputs = new Map(Array.from(dialog.querySelectorAll('[data-ed-field]'), el => [el.dataset.edField, el]));
    const status = $('ed-status');
    const colorInputs = new Map(Object.entries(COLORS.controls).map(([key, spec]) => {
      const input = element('input', { id: 'ed-color-' + key, type: 'range', min: spec.min, max: spec.max,
        step: spec.step, value: spec.value });
      input.dataset.edMutate = '';
      input.setAttribute('aria-label', spec.label);
      const readout = element('output', { textContent: String(spec.value) });
      const label = element('label', {}, element('span', {}, spec.label + ' ', readout), input);
      const curveButton = element('button', { type: 'button', className: 'ed-curve-button', textContent: '…', title: 'Animate ' + spec.label + ' over clip time' });
      curveButton.dataset.edCurve = key;
      label.append(curveButton);
      $('ed-color-controls').append(label);
      input.oninput = () => {
        const clip = project.selected;
        if (busy() || !clip?.color) return;
        clip.color[key] = input.valueAsNumber;
        readout.textContent = input.value;
        applyClipColor(clip);
        drawScene(playableTime(project.time), true);
      };
      return [key, { input, readout }];
    }));
    const imageEffectInputs = imageEffects.map(([key, label, max]) => {
      const input = element('input', { id: 'ed-image-' + key, type: 'range', min: 0, max, step: 1, value: 0 });
      const readout = element('output', { textContent: '0' });
      input.dataset.edMutate = '';
      $('ed-image-effect-controls').append(element('label', {}, element('span', {}, label + ' ', readout), input));
      input.oninput = () => {
        const clip = project.selected;
        if (!clip || busy() || kindOf(clip) !== 'image' || clip.asset.text) return;
        clip.imageFx = { ...clip.imageFx, [key]: input.valueAsNumber };
        readout.textContent = input.value;
        drawScene(playableTime(project.time), true);
      };
      return { key, input, readout };
    });
    let imageLayer, pixelLayer;
    let play = null, task = null, imports = null, pendingImports = false, previewEpoch = 0;
    // Undo/redo: every refresh() compares the clip list with the last recorded state and records changes.
    const undoStack = [], redoStack = [], HISTORY_LIMIT = 100, assetIds = new WeakMap();
    let lastState = null, restoring = false, nextAssetId = 1;
    const setStatus = text => { status.textContent = text; };
    const duration = () => project.clips.reduce((max, clip) => Math.max(max, endOf(clip)), 0);
    const at = (clip, time) => time >= clip.start && time < endOf(clip);
    const trackOf = clip => project.tracks.find(track => track.id === clip.track);
    // Pictures, bottom layer first: lower tracks are drawn first, so an upper track covers them. Hidden tracks are skipped.
    const visualClips = () => TR.drawOrder(project.clips, project.tracks, kindOf).filter(clip => !trackOf(clip)?.hidden);
    const audibleClips = () => TR.audible(project.clips, project.tracks);
    const playableTime = time => Math.max(0, Math.min(time, duration() - 0.0001));
    const busy = () => !!task || !!play || pendingImports;
    const PROJECT_DB = 'hmp-media-editor-workspace-v1', PROJECT_KEY = 'current';
    const PROJECT_MAGIC = new TextEncoder().encode('HMPEDT1\n'), PROJECT_CHUNK = 4 * 1024 * 1024;
    let workspaceReady = false, autosaveTimer = null, autosaveRevision = 0, autosavedRevision = 0;
    let autosaveChain = Promise.resolve(), projectWrite = null, closePreparation = null;
    const persistedAssetIds = new Set();

    function openWorkspaceDB() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(PROJECT_DB, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('workspace')) db.createObjectStore('workspace');
          if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Workspace storage could not be opened.'));
        request.onblocked = () => reject(new Error('Workspace storage is blocked by another tab.'));
      });
    }
    const allAssets = () => [...new Set([...project.assets, ...project.clips.map(clip => clip.asset)])];
    function workspaceSnapshot() {
      const sourceAssets = allAssets();
      const assetIndex = new Map(sourceAssets.map((asset, index) => [asset, index]));
      const assets = sourceAssets.map(asset => {
        asset.persistId ||= crypto.randomUUID();
        return { id: asset.persistId, name: asset.file?.name || 'Untitled', kind: asset.missing ? asset.missing.kind : asset.kind,
          width: asset.missing ? asset.missing.width : asset.width, height: asset.missing ? asset.missing.height : asset.height, length: asset.missing ? asset.missing.length : asset.length, text: asset.text || null,
          ...(asset.missing ? { size: asset.missing.size } : {}),
          type: asset.file?.type || '', lastModified: asset.file?.lastModified || 0 };
      });
      const clips = project.clips.map(clip => {
        const { asset, preview, gamma, renderedAudio, colorFilter, ...props } = clip;
        return { ...props, asset: assetIndex.get(asset) };
      });
      return { version: 1, width: canvas.width, height: canvas.height, time: project.time,
        tracks: structuredClone(project.tracks), markers: [...project.markers], nextId: project.nextId, selectedAsset: assetIndex.get(project.selectedAsset) ?? null,
        selectedClip: project.clips.indexOf(project.selected), assets, clips, bg: project.bg || null,
        subs: project.subs?.n ? { name: project.subs.name, srt: srtCache.get(project.subs) ?? (srtCache.set(project.subs, SB.format(project.subs, 'srt')), srtCache.get(project.subs)) } : null };
    }
    function queueWorkspaceSave() {
      if (!workspaceReady) return;
      autosaveRevision++;
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(() => { void flushWorkspaceSave().catch(error => setStatus('Workspace autosave failed: ' + error.message)); }, 450);
    }
    async function persistWorkspaceSnapshot(snapshot) {
      const db = await openWorkspaceDB();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(['workspace', 'assets'], 'readwrite');
          const ws = tx.objectStore('workspace'), files = tx.objectStore('assets');
          const keep = new Set(snapshot.assets.map(asset => asset.id));
          for (const asset of allAssets()) {
            if (asset.file instanceof Blob && !persistedAssetIds.has(asset.persistId)) files.put(asset.file, asset.persistId);
          }
          ws.put(snapshot, PROJECT_KEY);
          const keys = files.getAllKeys();
          keys.onsuccess = () => { for (const key of keys.result) if (!keep.has(key)) files.delete(key); };
          tx.oncomplete = () => resolve();
          tx.onabort = tx.onerror = () => reject(tx.error || new Error('Workspace autosave failed.'));
        });
        for (const asset of allAssets()) if (asset.file instanceof Blob) persistedAssetIds.add(asset.persistId);
      } finally { db.close(); }
    }
    async function flushWorkspaceSave() {
      clearTimeout(autosaveTimer); autosaveTimer = null;
      if (!workspaceReady) return;
      autosaveChain = autosaveChain.catch(() => {}).then(async () => {
        while (autosavedRevision < autosaveRevision) {
          const revision = autosaveRevision;
          await persistWorkspaceSnapshot(workspaceSnapshot());
          autosavedRevision = revision;
        }
      });
      await autosaveChain;
    }
    function projectAssetFromText(desc) {
      const media = element('canvas', { width: desc.width, height: desc.height });
      const asset = { file: { name: desc.name }, kind: 'image', width: desc.width, height: desc.height,
        length: desc.length, text: desc.text, media, persistId: desc.id };
      drawText(asset);
      return asset;
    }
    // A media file that can no longer be found stays on the timeline as a clearly marked placeholder (shown like a picture, silent).
    function missingAsset(desc) {
      const width = clamp(Math.round(desc.width) || 640, 64, 1920), height = clamp(Math.round(desc.height) || (desc.kind === 'audio' ? 120 : 360), 64, 1080);
      const media = element('canvas', { width, height });
      const g = media.getContext('2d');
      g.fillStyle = '#3a1f1f'; g.fillRect(0, 0, width, height);
      g.strokeStyle = '#7a3b3b'; g.lineWidth = Math.max(2, width / 160);
      for (let x = -height; x < width; x += Math.max(24, width / 14)) { g.beginPath(); g.moveTo(x, height); g.lineTo(x + height, 0); g.stroke(); }
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold ' + Math.max(14, Math.round(height / 9)) + 'px sans-serif';
      g.fillText('File not found', width / 2, height / 2 - height / 12);
      g.font = Math.max(12, Math.round(height / 12)) + 'px sans-serif';
      g.fillText(String(desc.name || '').slice(0, 60), width / 2, height / 2 + height / 12);
      return { file: { name: desc.name || 'Untitled', type: desc.type || '', size: desc.size, lastModified: desc.lastModified || 0 }, kind: 'image', width, height,
        length: Number(desc.length) > 0 ? desc.length : 5, media, persistId: desc.id || crypto.randomUUID(),
        missing: { kind: desc.kind, size: desc.size, width: desc.width, height: desc.height, length: desc.length } };
    }
    async function materializeProject(snapshot, fileForAsset, allowMissing = false) {
      if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.assets) || !Array.isArray(snapshot.clips) ||
          snapshot.assets.length > 10000 || snapshot.clips.length > 50000)
        throw new Error('Workspace manifest has an unsupported or excessive item count.');
      const staged = [];
      try {
        for (const desc of snapshot.assets) {
          if (desc.text) { staged.push(projectAssetFromText(desc)); continue; }
          let file = null;
          try { file = await fileForAsset(desc); } catch (error) { if (!allowMissing) throw error; }
          if (!(file instanceof Blob) || file.size !== desc.size && desc.size !== undefined) {
            if (!allowMissing) throw new Error('Project media is missing or incomplete: ' + desc.name);
            staged.push(missingAsset(desc)); continue;
          }
          const restoredFile = new File([file], desc.name, { type: desc.type || file.type, lastModified: desc.lastModified || Date.now() });
          let asset;
          try { asset = await mediaAsset(restoredFile, new AbortController().signal); }
          catch (error) { if (!allowMissing) throw error; staged.push(missingAsset(desc)); continue; }
          asset.persistId = desc.id || crypto.randomUUID();
          staged.push(asset);
        }
        const clips = snapshot.clips.map(clip => {
          const asset = staged[clip.asset];
          if (!asset) throw new Error('Project references a missing media item.');
          const { asset: ignored, ...props } = clip;
          const restored = { ...props, asset, preview: asset.kind === 'video' ? videoElement(asset.url) : asset.media,
            gamma: null, renderedAudio: null };
          if (asset.missing && (clip.kind === 'audio' || asset.missing.kind === 'audio')) {
            // A missing sound stays on its sound lane, silent until it is found again.
            restored.kind = 'audio'; if (!restored.silent) { restored.silent = true; restored.missingSilent = true; }
          }
          if (restored.color) applyClipColor(restored);
          return restored;
        });
        return { assets: staged, clips };
      } catch (error) {
        for (const asset of staged) { disposeMedia(asset.media); URL.revokeObjectURL(asset.url); }
        throw error;
      }
    }
    function installProject(snapshot, staged) {
      for (const asset of project.assets) { disposeMedia(asset.media); if (asset.url) URL.revokeObjectURL(asset.url); }
      project.assets = staged.assets;
      project.clips = staged.clips;
      // Projects saved before tracks existed have no track list: ensureTracks() builds one that keeps the old stacking.
      project.tracks = Array.isArray(snapshot.tracks) ? snapshot.tracks.filter(t => t && t.id).map(TR.clean) : [];
      project.markers = (Array.isArray(snapshot.markers) ? snapshot.markers : []).filter(Number.isFinite).sort((a, b) => a - b);
      project.activeTrack = null; project.subs = null; cueSel = -1;
      project.bg = snapshot.bg && (snapshot.bg.mode === 'color' || snapshot.bg.mode === 'blur') ? { mode: snapshot.bg.mode, color: /^#[0-9a-f]{6}$/i.test(snapshot.bg.color) ? snapshot.bg.color : '#000000' } : undefined;
      if (typeof snapshot.subs?.srt === 'string') {
        const token = ++subsToken;
        void SB.parse(snapshot.subs.srt, { name: String(snapshot.subs.name || 'Subtitles') }).then(store => {
          if (token !== subsToken || !store.n) return;
          project.subs = store; lastState = captureState(); refresh();
        });
      } else subsToken++;
      project.time = Number.isFinite(snapshot.time) ? snapshot.time : 0;
      project.nextId = project.clips.reduce((next, clip) => Math.max(next, Number(clip.id) + 1 || 1), Number(snapshot.nextId) || 1);
      canvas.width = Math.round(clamp(snapshot.width || 1280, 16, MAX_SIZE) / 2) * 2;
      canvas.height = Math.round(clamp(snapshot.height || 720, 16, MAX_SIZE) / 2) * 2;
      project.selectedAsset = staged.assets[snapshot.selectedAsset] || null;
      project.selected = project.clips[snapshot.selectedClip] || null;
      if (project.selected) project.selectedAsset = project.selected.asset;
      undoStack.length = redoStack.length = 0; lastState = null;
      refresh();
    }
    async function restoreWorkspace() {
      const db = await openWorkspaceDB();
      let snapshot;
      try {
        snapshot = await new Promise((resolve, reject) => {
          const tx = db.transaction(['workspace'], 'readonly'), request = tx.objectStore('workspace').get(PROJECT_KEY);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        if (!snapshot) { workspaceReady = true; return false; }
        pendingImports = true; syncControls(); setStatus('Restoring saved workspace…');
        const staged = await materializeProject(snapshot, async desc => {
          const requestDb = db;
          return new Promise((resolve, reject) => {
            const request = requestDb.transaction('assets', 'readonly').objectStore('assets').get(desc.id);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('Saved media could not be read.'));
          });
        }, true);
        installProject(snapshot, staged);
        for (const [i, desc] of snapshot.assets.entries()) if (!desc.text && !staged.assets[i].missing) persistedAssetIds.add(desc.id);
        showRelink();
        workspaceReady = true;
        setStatus('Restored saved workspace.');
        return true;
      } finally { pendingImports = false; db.close(); syncControls(); }
    }
    // ---- Missing media: a friendly list with Locate... and Skip ----
    let relinkPanel = null;
    function missingAssets() { return allAssets().filter(asset => asset.missing); }
    function describeMissing(asset) {
      const m = asset.missing, parts = [];
      if (m.kind) parts.push(m.kind === 'image' ? 'picture' : m.kind === 'audio' ? 'sound' : m.kind);
      if (Number(m.length) > 0 && m.kind !== 'image') parts.push(Number(m.length).toFixed(1) + ' s');
      if (Number(m.size) > 0) parts.push(C.fmtSize(m.size));
      return parts.join(', ');
    }
    function fitsMissing(asset, file, length) {
      const m = asset.missing;
      if (file.name === asset.file.name && (!(m.size > 0) || file.size === m.size)) return true;
      if (m.size > 0 && file.size === m.size) return true;
      return m.kind !== 'image' && Number(m.length) > 0 && Number.isFinite(length) && Math.abs(length - m.length) < 0.1 && mediaKind(file) === m.kind;
    }
    async function relinkAsset(old, file) {
      const fresh = await mediaAsset(file, new AbortController().signal);
      if (!fitsMissing(old, file, fresh.kind === 'image' ? NaN : fresh.length)) {
        disposeMedia(fresh.media); URL.revokeObjectURL(fresh.url);
        return false;
      }
      fresh.persistId = old.persistId;
      const at = project.assets.indexOf(old); if (at >= 0) project.assets[at] = fresh;
      for (const clip of project.clips) if (clip.asset === old) {
        clip.asset = fresh; clip.preview = fresh.kind === 'video' ? videoElement(fresh.url) : fresh.media;
        if (clip.missingSilent) { delete clip.silent; delete clip.missingSilent; }
        if (clip.kind === fresh.kind) delete clip.kind;
        if (clip.color) applyClipColor(clip);
      }
      if (project.selectedAsset === old) project.selectedAsset = fresh;
      persistedAssetIds.delete(fresh.persistId);
      undoStack.length = redoStack.length = 0; lastState = null;
      refresh(); queueWorkspaceSave();
      return true;
    }
    function skipMissing() { hideRelink(); setStatus('Missing files were kept as placeholders. Use "Missing files…" to find them later.'); syncRelinkButton(); }
    function hideRelink() { relinkPanel?.remove(); relinkPanel = null; }
    function syncRelinkButton() {
      let b = $('ed-missing-files');
      if (!missingAssets().length) { b?.remove(); return; }
      if (b) return;
      b = element('button', { type: 'button', id: 'ed-missing-files', textContent: 'Missing files…' });
      b.onclick = () => showRelink(true);
      ($('ed-project-open')?.parentElement || dialog).append(b);
    }
    function showRelink() {
      hideRelink();
      const list = missingAssets();
      if (!list.length) { syncRelinkButton(); return; }
      const input = element('input', { type: 'file', multiple: true, hidden: true });
      const rows = element('div', { className: 'ed-relink-list' });
      const panel = relinkPanel = element('div', { id: 'ed-relink', className: 'ed-relink', role: 'region' });
      panel.setAttribute('aria-label', 'Missing files');
      const note = element('div', { className: 'ed-relink-note', role: 'status' });
      const fill = () => {
        rows.replaceChildren();
        const now = missingAssets();
        if (!now.length) { hideRelink(); syncRelinkButton(); setStatus('All files were found.'); return; }
        for (const asset of now) {
          const pick = element('input', { type: 'file', hidden: true });
          const locate = element('button', { type: 'button', textContent: 'Locate…' });
          locate.setAttribute('aria-label', 'Locate ' + asset.file.name);
          locate.onclick = () => pick.click();
          pick.onchange = async () => {
            const file = pick.files[0]; pick.value = '';
            if (!file) return;
            try {
              if (await relinkAsset(asset, file)) { note.textContent = 'Found ' + file.name + '.'; fill(); }
              else note.textContent = 'That file does not look like \u201c' + asset.file.name + '\u201d. Pick the right one, or skip it for now.';
            } catch (error) { note.textContent = 'That file could not be opened. Pick another one, or skip it for now.'; }
          };
          rows.append(element('div', { className: 'ed-relink-row' }, element('span', { className: 'ed-relink-name', title: asset.file.name }, asset.file.name),
            element('span', { className: 'ed-soft' }, describeMissing(asset)), locate, pick));
        }
      };
      const skip = element('button', { type: 'button', textContent: 'Skip' });
      skip.title = 'Keep the clips as placeholders for now';
      skip.onclick = skipMissing;
      input.onchange = async () => {
        const files = [...input.files]; input.value = '';
        let found = 0;
        for (const file of files) for (const asset of missingAssets()) {
          try { if (await relinkAsset(asset, file)) { found++; break; } } catch {}
        }
        note.textContent = found ? 'Found ' + found + ' file' + (found === 1 ? '' : 's') + '.' : 'None of those files match. Pick the right ones, or skip.';
        fill();
      };
      const many = element('button', { type: 'button', textContent: 'Locate several…' });
      many.onclick = () => input.click();
      panel.append(element('strong', {}, 'Some files can\u2019t be found'),
        element('div', { className: 'ed-soft' }, 'They may have been moved or deleted. Locate them again, or skip to keep placeholders on the timeline.'),
        rows, element('div', { className: 'ed-relink-actions' }, many, skip), note, input);
      fill();
      const bar = $('ed-project-open')?.parentElement;
      if (bar?.parentElement) bar.after(panel); else $('ed-timeline').before(panel);
      syncRelinkButton();
    }
    async function writeProjectFile() {
      if (task || pendingImports) throw new Error('Wait for the current editor operation to finish before saving the workspace.');
      if (typeof globalThis.showSaveFilePicker !== 'function')
        throw new Error('This browser cannot write large .hmpeditor files directly. Use a browser with file save support.');
      if (allAssets().some(asset => asset.missing)) { showRelink(); throw new Error('Some files can\u2019t be found. Locate them or remove those clips first, then save the workspace.'); }
      const snapshot = workspaceSnapshot(), payloads = [];
      const sourceAssets = allAssets();
      for (let i = 0; i < sourceAssets.length; i++) {
        const asset = sourceAssets[i];
        let blob = asset.text ? null : asset.file;
        if (!asset.text && !(blob instanceof Blob)) throw new Error('Original media is unavailable: ' + (asset.file?.name || 'asset'));
        payloads.push(blob);
        snapshot.assets[i].size = blob?.size || 0;
      }
      const manifest = new TextEncoder().encode(JSON.stringify(snapshot));
      if (manifest.byteLength > 32 * 1024 * 1024) throw new Error('Workspace metadata is too large to save.');
      const name = 'HMP-workspace-' + stamp() + '.hmpeditor';
      const handle = await globalThis.showSaveFilePicker({ suggestedName: name,
        types: [{ description: 'HMP editor workspace', accept: { 'application/x-hmp-editor': ['.hmpeditor'] } }] });
      let writer;
      try {
        writer = await handle.createWritable();
        const header = new Uint8Array(12); header.set(PROJECT_MAGIC); new DataView(header.buffer).setUint32(8, manifest.byteLength, true);
        await writer.write(header); await writer.write(manifest);
        for (let i = 0; i < payloads.length; i++) {
          const blob = payloads[i]; if (!blob) continue;
          for (let offset = 0; offset < blob.size; offset += PROJECT_CHUNK) {
            await writer.write(blob.slice(offset, Math.min(blob.size, offset + PROJECT_CHUNK)));
          }
          setStatus('Saving workspace media… ' + (i + 1) + ' / ' + payloads.length);
        }
        await writer.close(); writer = null;
        try { await flushWorkspaceSave(); setStatus('Saved workspace ' + handle.name + '.'); }
        catch (error) { setStatus('Saved workspace ' + handle.name + '; temporary autosave failed. ' + error.message); }
        return true;
      } catch (error) {
        try { await writer?.abort(); } catch {}
        throw error;
      }
    }
    function saveProjectFile() {
      if (!projectWrite) projectWrite = writeProjectFile().finally(() => { projectWrite = null; });
      return projectWrite;
    }
    async function readProjectFile(file) {
      if (!(file instanceof Blob) || file.size < 12) throw new Error('This is not a valid .hmpeditor workspace.');
      const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      if (PROJECT_MAGIC.some((byte, index) => header[index] !== byte)) throw new Error('Unsupported .hmpeditor file.');
      const manifestLength = new DataView(header.buffer).getUint32(8, true);
      if (!manifestLength || manifestLength > 32 * 1024 * 1024 || 12 + manifestLength > file.size) throw new Error('Invalid workspace manifest.');
      const snapshot = JSON.parse(await file.slice(12, 12 + manifestLength).text());
      if (snapshot.version !== 1 || !Array.isArray(snapshot.assets) || !Array.isArray(snapshot.clips) ||
          snapshot.assets.length > 10000 || snapshot.clips.length > 50000) throw new Error('Unsupported workspace version or item count.');
      let offset = 12 + manifestLength;
      const staged = await materializeProject(snapshot, async desc => {
        const size = Number(desc.size);
        if (!Number.isSafeInteger(size) || size < 0 || offset + size > file.size) throw new Error('Workspace media is truncated: ' + desc.name);
        const blob = size ? file.slice(offset, offset + size, desc.type || 'application/octet-stream') : new Blob([]);
        offset += size;
        return blob;
      });
      if (offset !== file.size) {
        for (const asset of staged.assets) { disposeMedia(asset.media); if (asset.url) URL.revokeObjectURL(asset.url); }
        throw new Error('Workspace contains unexpected trailing data.');
      }
      installProject(snapshot, staged);
      persistedAssetIds.clear();
      workspaceReady = true;
      queueWorkspaceSave();
      try {
        await flushWorkspaceSave();
        setStatus('Opened workspace ' + file.name + '.');
      } catch (error) {
        setStatus('Opened workspace ' + file.name + ', but temporary autosave failed. Keep the editor open or use Save workspace. ' + error.message);
      }
    }
    async function performBeforeClose(options = {}) {
      if (task || pendingImports) { setStatus('Finish or cancel the current editor operation before switching files.'); return false; }
      if (options.portable === true && allAssets().length) {
        try { await saveProjectFile(); }
        catch (error) {
          setStatus(error.name === 'AbortError' ? 'Workspace save cancelled; the editor remains open.' : 'Workspace save failed; the editor remains open. ' + error.message);
          return false;
        }
      }
      if (play) {
        play.abort(abortError());
        const deadline = Date.now() + 10000;
        while (play && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
        if (play) { setStatus('Preview is still stopping; the editor remains open.'); return false; }
      }
      // Never trap the user: the workspace is autosaved in the browser; if that is unavailable, closing still works.
      // The project stays in memory while the page is open; tell the user when it could not be stored in the browser.
      try { await flushWorkspaceSave(); } catch { setStatus('Your edits are kept while this page stays open, but this browser could not store them for later. Use Save workspace to keep a copy.'); }
      return true;
    }
    function beforeClose(options = {}) {
      if (!closePreparation) closePreparation = performBeforeClose(options).finally(() => { closePreparation = null; });
      return closePreparation;
    }

    const keyframes = {
      speed: ['Playback speed multiplier (×)', 0.25, 4, 'temporal'], pitch: ['Pitch (semitones)', -48, 48, 'temporal'],
      volume: ['Volume (× — 1 = 0 dB, 0.5 = −6 dB, 2 = +6 dB)', 0, 8, 'temporal'], x: ['Position X (px)', -8192, 8192, 'visual'],
      y: ['Position Y (px)', -8192, 8192, 'visual'], w: ['Width (px)', 1, 8192, 'visual'],
      h: ['Height (px)', 1, 8192, 'visual'], opacity: ['Opacity (0–1)', 0, 1, 'visual'],
      rotation: ['Rotation (degrees)', -360, 360, 'visual'], scale: ['Scale (%)', 1, 400, 'visual'],
      brightness: ['Brightness (%)', 0, 200, 'color'], contrast: ['Contrast (%)', 0, 200, 'color'],
      saturation: ['Saturation (%)', 0, 200, 'color'], gamma: ['Gamma', .2, 3, 'color'], hue: ['Hue (°)', -180, 180, 'color'],
    };
    for (const [key, spec] of Object.entries(FXM.SPEC)) keyframes[key] = [spec.label, spec.min, spec.max, 'look'];
    const curveMode = $('ed-curve-mode');
    const timingGraph = HMPEditorGraph($('ed-curve'), { busy, change(points, dragging) {
      const clip = project.selected;
      if (!clip || busy()) return;
      const length = lengthOf(clip);
      clip.curves = { ...clip.curves, [curveMode.value]: points };
      if (curveMode.value === 'speed') scaleFade(clip, lengthOf(clip) / length);
      if (!dragging) {
        project.time = Math.min(project.time, duration());
        showProperties();
        drawTimeline();
        syncControls();
        void stillPreview();
      }
      else drawScene(playableTime(project.time), true);
    } });
    let previousCurveClip, previousCurveKey, previousFxClip;
    const effectControls = [
      ['balance', 'Sound balance', -100, 100, 0], ['chorus', 'Chorus (%)', 0, 100, 0],
      ['reverb', 'Reverb (%)', 0, 100, 0], ['noise', 'Noise reduction (%)', 0, 100, 0],
      ['bass', 'Bass (dB)', -24, 24, 0], ['mid', 'Mid (dB)', -24, 24, 0],
      ['treble', 'Treble (dB)', -24, 24, 0], ['threshold', 'Compressor threshold (dB)', -60, 0, -24],
      ['ratio', 'Compressor ratio', 1, 20, 4], ['compressor', 'Compressor'], ['mute', 'Mute'],
    ].map(([key, title, min, max, initial]) => {
      const input = element('input', min === undefined ? { type: 'checkbox' } : { type: 'number', min, max, step: 'any', value: initial });
      input.id = 'ed-fx-' + key;
      input.dataset.edMutate = '';
      $('ed-audio-fields').append(element('label', {}, title, input));
      input.onchange = () => {
        const clip = project.selected;
        if (!clip || busy()) return;
        const value = min === undefined ? input.checked : clamp(input.valueAsNumber, min, max);
        if (typeof value === 'boolean' || Number.isFinite(value)) clip.fx = { ...clip.fx, [key]: value };
        showProperties();
      };
      return { key, input, initial };
    });
    const eqGraph = HMPEditorGraph($('ed-audio-eq'), { busy, change(points) {
      const clip = project.selected;
      if (clip && !busy()) clip.fx = { ...clip.fx, eq: points };
    } });

    function showGraphs(clip) {
      const kind = kindOf(clip);
      const keys = Object.keys(keyframes).filter(key => keyframes[key][3] === (kind === 'audio' ? 'temporal' : 'visual') || (kind === 'video' && ['temporal', 'color', 'visual'].includes(keyframes[key][3])) || (kind !== 'audio' && keyframes[key][3] === 'look') || (kind === 'image' && !!clip.color && keyframes[key][3] === 'color'));
      const current = curveMode.value;
      if ([...curveMode.options].map(option => option.value).join(',') !== keys.join(',')) {
        curveMode.replaceChildren(...keys.map(key => element('option', { value: key, textContent: keyframes[key][0] })));
        if (keys.includes(current)) curveMode.value = current;
      }
      const key = curveMode.value;
      let [ylabel, min, max] = keyframes[key];
      if (['x', 'y'].includes(key)) {
        const size = key === 'x' ? canvas.width : canvas.height;
        min = Math.min(-size, clip[key], ...(clip.curves?.[key] || []).map(p => p.y));
        max = Math.max(size, clip[key], ...(clip.curves?.[key] || []).map(p => p.y));
      } else if (key === 'w' || key === 'h') {
        max = Math.max((key === 'w' ? canvas.width : canvas.height) * 2, clip[key], ...(clip.curves?.[key] || []).map(p => p.y));
      }
      const length = lengthOf(clip);
      timingGraph.show({ xlabel: 'Clip time (s)', ylabel, min, max, base: baseValue(clip, key),
        position: clamp(fraction(clip, project.time), 0, 1), toDisplay: x => x * length, fromDisplay: time => time / length,
      }, clip.curves?.[key], previousCurveClip !== clip || previousCurveKey !== key);
      previousCurveClip = clip;
      previousCurveKey = key;
      syncInterp(clip, key);
      if (kindOf(clip) === 'image') return;
      eqGraph.show({ xlabel: 'FFT EQ frequency (Hz)', ylabel: 'Gain (dB)', min: -24, max: 24, base: 0,
        position: 1 / 3, toDisplay: x => 20 * 1000 ** x, fromDisplay: hz => Math.log(Math.max(20, hz) / 20) / Math.log(1000),
      }, clip.fx?.eq, previousFxClip !== clip);
      previousFxClip = clip;
    }

    function openCurve(key) {
      const clip = project.selected;
      if (!clip || !keyframes[key] || (keyframes[key][3] === 'color' && !clip.color)) return;
      curveMode.value = key;
      $('ed-automation').open = true;
      showGraphs(clip);
      $('ed-curve').scrollIntoView({ block: 'nearest' });
    }
    dialog.querySelectorAll('[data-ed-curve]').forEach(button => button.onclick = () => openCurve(button.dataset.edCurve));

    function syncControls() {
      const locked = busy();
      for (const el of dialog.querySelectorAll('[data-ed-mutate]')) el.disabled = locked;
      const clip = project.selected;
      for (const button of dialog.querySelectorAll('[data-ed-clip-action]')) button.disabled = locked || !clip;
      $('ed-detach').hidden = !clip || kindOf(clip) !== 'video' || !!clip.silent;
      if ($('ed-edit-audio')) $('ed-edit-audio').hidden = !clip || kindOf(clip) === 'image' || !!clip.silent || !globalThis.hmpAudioEdit;
      $('ed-crossfade').hidden = !clip;
      $('ed-split').disabled = locked || !clip || project.time - clip.start < 0.01 || endOf(clip) - project.time < 0.01;
      $('ed-play').disabled = !!task || pendingImports || !project.clips.length;
      $('ed-play').textContent = play ? 'Pause' : 'Play';
      showRate();
      $('ed-export').disabled = locked || !project.clips.length;
      $('ed-cancel').hidden = !task;
      $('ed-project-open').disabled = locked;
      $('ed-project-save').disabled = !!task || pendingImports;
      $('ed-project-file').disabled = locked;
      $('ed-close').disabled = !!task || pendingImports;
      syncHistoryButtons();
      syncRangeButtons();
    }

    function drawAssets() {
      const list = $('ed-assets');
      const needle = (binFilter.text || '').trim().toLowerCase();
      const items = allAssets().filter(asset => !asset.text && (binFilter.kind === 'all' || asset.kind === binFilter.kind) &&
        (!needle || asset.file.name.toLowerCase().includes(needle)));
      if (!items.length) {
        list.replaceChildren(element('p', { className: 'ed-dim', textContent: allAssets().some(asset => !asset.text) ? 'No file matches the search.' : 'No media yet. Import files, or drop them here.' }));
        return;
      }
      list.replaceChildren(...items.map(asset => {
        const row = element('div', { className: 'ed-bin-item' });
        row.draggable = true; row.dataset.asset = String(assetId(asset));
        const img = element('img', { className: 'ed-bin-thumb', alt: '', width: 64, height: 36 });
        void thumbFor(asset).then(url => { if (url && img.isConnected) img.src = url; });
        const name = element('button', { type: 'button', className: 'ed-bin-name', textContent: asset.file.name, title: asset.file.name });
        name.setAttribute('aria-pressed', asset === project.selectedAsset);
        name.onclick = () => {
          if (busy()) return;
          project.selectedAsset = asset;
          if (project.selected?.asset !== asset) project.selected = null;
          refresh();
        };
        const used = project.clips.filter(c => c.asset === asset).length;
        const info = element('span', { className: 'ed-bin-info', textContent: binInfo(asset) + (used ? ' \u00b7 used ' + used + 'x' : '') });
        const add = element('button', { type: 'button', className: 'ed-bin-add', textContent: 'Add to timeline', title: 'Put this file on the timeline at the playhead (or drag it onto a track)' });
        add.onclick = () => { if (busy()) return; project.selectedAsset = asset; insertClip(asset); };
        const del = element('button', { type: 'button', className: 'ed-bin-del', textContent: armedDelete === asset ? 'Delete anyway' : 'Delete from bin', title: 'Remove this file from the project' });
        del.onclick = () => deleteAsset(asset);
        row.ondragstart = event => { event.dataTransfer.setData('application/x-hmp-asset', row.dataset.asset); event.dataTransfer.setData('text/plain', asset.file.name); event.dataTransfer.effectAllowed = 'copy'; };
        row.append(img, element('div', { className: 'ed-bin-meta' }, name, info, element('div', { className: 'ed-bin-btns' }, add, del)));
        return row;
      }));
    }

    function showProperties() {
      const clip = project.selected;
      $('ed-clip-settings').hidden = !clip;
      $('ed-clip-name').textContent = clip?.asset.file.name ?? '';
      if (!clip) return;
      const visual = kindOf(clip) !== 'audio';
      const photo = kindOf(clip) === 'image';
      for (const node of dialog.querySelectorAll('[data-ed-visual]')) node.hidden = !visual;
      for (const node of dialog.querySelectorAll('[data-ed-temporal]')) node.hidden = photo;
      $('ed-photo-duration-label').hidden = !photo;
      $('ed-volume-label').hidden = photo;
      $('ed-image-effects').hidden = !photo || !!clip.asset.text;
      if (photo && !clip.asset.text) for (const { key, input, readout } of imageEffectInputs) {
        input.value = clip.imageFx?.[key] ?? 0;
        readout.textContent = input.value;
      }
      for (const node of dialog.querySelectorAll('[data-ed-audio]')) node.hidden = photo;
      for (const node of dialog.querySelectorAll('[data-ed-video]')) node.hidden = !clip.color;
      if (visual) syncOpacity(clip);
      $('ed-text-settings').hidden = !clip.asset.text || !!clip.asset.text.adjust;
      if (clip.asset.text && !clip.asset.text.adjust) {
        $('ed-text').value = clip.asset.text.value;
        $('ed-text-size').value = clip.asset.text.size;
        $('ed-text-color').value = clip.asset.text.color;
        globalThis.__edTextSync?.(clip);
      }
      for (const { key, input, initial } of effectControls) {
        if (initial === undefined) input.checked = !!clip.fx?.[key];
        else input.value = clip.fx?.[key] ?? initial;
      }
      showGraphs(clip);
      syncLook(clip);
      if (clip.color) for (const [key, { input, readout }] of colorInputs) {
        input.value = clip.color[key];
        readout.textContent = input.value;
      }
      const crop = clip.crop;
      const values = {
        start: clip.start, in: clip.in, out: clip.out, length: lengthOf(clip), volume: clip.volume,
        speed: 1 / clip.stretch, rotation: clip.rotation ?? 0, scale: clip.scale ?? 100,
        fadeIn: clip.fade?.in ?? 0, fadeOut: clip.fade?.out ?? 0, stretch: clip.stretch * 100, pitch: clip.pitch, x: clip.x, y: clip.y, w: clip.w, h: clip.h,
        cropLeft: crop?.x, cropTop: crop?.y, cropRight: crop ? clip.asset.width - crop.x - crop.w : undefined,
        cropBottom: crop ? clip.asset.height - crop.y - crop.h : undefined,
      };
      for (const [key, input] of inputs) if (values[key] !== undefined) input.value = Number(values[key].toFixed(3));
      if ($('ed-fade-dip')) { $('ed-fade-dip').value = clip.fade?.dip || 'alpha'; $('ed-fade-curve').value = clip.fade?.curve || 'linear'; }
      if ($('ed-speed-now')) $('ed-speed-now').textContent = 'Now ' + (1 / clip.stretch).toFixed(2) + '\u00d7';
      if ($('ed-volume-db')) $('ed-volume-db').textContent = '= ' + T.formatDb(T.dbOf(clip.volume));
      inputs.get('in').max = clip.asset.length;
      inputs.get('out').max = clip.asset.length;
    }

    function timelineScale() {
      return Math.max(5, Math.ceil(duration() * 1.3));
    }

    function updateTimeDisplay(scale = timelineScale()) {
      const total = duration();
      const scrub = $('ed-time');
      scrub.max = total || 1;
      scrub.value = project.time;
      $('ed-time-text').textContent = displayTime(project.time) + ' / ' + displayTime(total);
      placePlayhead(scale);
      if (play && tl.pps) {
        const x = project.time * tl.pps;
        if (x < timelineEl.scrollLeft || x > timelineEl.scrollLeft + trackViewWidth()) timelineEl.scrollLeft = Math.max(0, x - 40);
      }
    }
    function placePlayhead(scale = tl.scale) {
      for (const indicator of dialog.querySelectorAll('.ed-track i, .ed-ruler-playhead')) indicator.style.left = Math.min(100, 100 * project.time / scale) + '%';
    }

    function selectClip(clip) {
      if (project.selectedAsset !== clip.asset) $('ed-source-time').value = clip.in;
      project.selected = clip;
      project.selectedAsset = clip.asset;
      if (!at(clip, project.time)) project.time = clip.start;
    }

    // `moving`: clips that move with the dragged edge (linked mates, ripple followers, the roll neighbour) are not targets.
    function snapTime(clip, time, scale, width, matchEnd = false, playhead = project.time, moving = []) {
      if (!$('ed-snap').checked || !width) return time;
      const targets = [0, playhead];
      for (const other of project.clips) if (clip !== other && !moving.includes(other)) targets.push(other.start, endOf(other));
      targets.push(...project.markers);
      let best = time, distance = 8 * scale / width, hit = null;
      for (const target of targets) for (const offset of matchEnd ? [0, lengthOf(clip)] : [0]) {
        const candidate = target - offset, gap = Math.abs(time - candidate);
        if (candidate >= 0 && gap < distance) { distance = gap; best = candidate; hit = target; }
      }
      snapLine(hit);
      return best;
    }
    // Accent line shown on the timeline while a drag is snapping to an edge, marker or the playhead.
    function snapLine(time) {
      const lanes = tl.lanes; if (!lanes) return;
      let line = lanes.querySelector(':scope > .ed-snapline');
      if (time == null) { line?.remove(); return; }
      if (!line) { line = element('i', { className: 'ed-snapline', title: 'Snapped' }); lanes.append(line); }
      line.style.left = (LABEL_W + GAP_W + time * tl.pps) + 'px';
    }

    function setClipSection(clip, initial, from, to) {
      const length = lengthOf(initial);
      // Reversed clips: output section [from, to] is the forward section [1 - to, 1 - from]; only speed and pitch live in forward time.
      const [forwardFrom, forwardTo] = initial.reverse ? [1 - to, 1 - from] : [from, to];
      clip.start = initial.start + from * length;
      clip.in = forwardSource(initial, forwardFrom);
      clip.out = forwardSource(initial, forwardTo);
      clip.curves = Object.fromEntries(Object.entries(initial.curves || {}).map(([key, points]) => {
        const forward = initial.reverse && (key === 'speed' || key === 'pitch');
        if (forward) return [key, Curves.slice(points, forwardFrom, forwardTo)];
        // Hold and smooth keyframes: the new end points get the value the clip really shows there (slice() is linear).
        const cut = Curves.slice(points, from, to), mode = key === 'speed' || key === 'pitch' ? undefined : initial.curveModes?.[key];
        if (mode && cut.length) { cut[0].y = KF.value(points, from, cut[0].y, mode); cut[cut.length - 1].y = KF.value(points, to, cut[cut.length - 1].y, mode); }
        return [key, cut];
      }));
      if (initial.fade) clip.fade = { ...initial.fade, offset: (initial.fade.offset || 0) + from * length,
        length: initial.fade.length ?? length };
      clip.renderedAudio = null;
    }

    function trimBySource(clip, edge, boundary) {
      const map = speedMap(clip);
      const area = (boundary - clip.in) / (clip.out - clip.in) * map.mean;
      let point;
      if (area <= 0) point = area / -map.at(-1);
      else if (area >= map.mean) point = 1 + (area - map.mean) / (map.at(2) - map.mean);
      else {
        let low = 0, high = 1;
        for (let i = 0; i < 48; i++) {
          const mid = (low + high) / 2;
          if (map.at(mid) < area) low = mid;
          else high = mid;
        }
        point = (low + high) / 2;
      }
      const initial = { ...clip };
      if (initial.reverse) setClipSection(clip, initial, edge === 'left' ? 0 : 1 - point, edge === 'left' ? 1 - point : 1);
      else setClipSection(clip, initial, edge === 'left' ? point : 0, edge === 'right' ? point : 1);
      // Editing source times in the inspector keeps the timeline start pinned.
      clip.start = initial.start;
      clip[edge === 'left' ? 'in' : 'out'] = boundary;
    }

    function changeTrim(clip, edge, delta, initial) {
      const gap = Math.min(0.01, clip.asset.length);
      if (kindOf(clip) === 'image' || Object.values(initial.curves || {}).some(points => points.length) || initial.fade) {
        const length = lengthOf(initial), unit = Math.min(1, gap / length);
        const map = speedMap(initial);
        const factor = (initial.out - initial.in) / map.mean;
        const lower = initial.reverse ? 0 : Math.max(-initial.start / length, kindOf(clip) === 'image' ? -Infinity : initial.in / (factor * map.at(-1)));
        const upper = initial.reverse ? 1 : 1 + ((kindOf(clip) === 'image' ? 86400 : clip.asset.length) - initial.out) / (factor * (map.at(2) - map.mean));
        const from = edge === 'left' ? clamp(delta / length, lower, 1 - unit) : 0;
        const to = edge === 'right' ? clamp(1 + delta / length, unit, upper) : 1;
        setClipSection(clip, initial, from, to);
        project.time = edge === 'left' ? clip.start : Math.max(clip.start, endOf(clip) - 0.001);
        return;
      }
      if (initial.reverse) {
        // The left edge of a reversed clip is the end of its source section.
        if (edge === 'left') {
          const next = clamp(milliseconds(initial.out - delta / clip.stretch), initial.in + gap,
            Math.min(clip.asset.length, initial.out + initial.start / clip.stretch));
          clip.start = initial.start + (initial.out - next) * clip.stretch;
          clip.out = next;
          project.time = clip.start;
        } else {
          clip.in = clamp(milliseconds(initial.in - delta / clip.stretch), 0, initial.out - gap);
          project.time = Math.max(clip.start, endOf(clip) - 0.001);
        }
        clip.renderedAudio = null;
        return;
      }
      if (edge === 'left') {
        const next = clamp(milliseconds(initial.in + delta / clip.stretch),
          Math.max(0, initial.in - initial.start / clip.stretch), initial.out - gap);
        clip.start = initial.start + (next - initial.in) * clip.stretch;
        clip.in = next;
        project.time = clip.start;
      } else {
        clip.out = clamp(milliseconds(initial.out + delta / clip.stretch), initial.in + gap, clip.asset.length);
        project.time = Math.max(clip.start, endOf(clip) - 0.001);
      }
      clip.renderedAudio = null;
    }

    // ---- Timeline: zoom, ruler, virtualised lanes, time-range selection ----
    let LABEL_W = 150; const NARROW = matchMedia('(max-width: 600px), (pointer: coarse)'); const GAP_W = 8, RULER_H = 30, MAX_TRACK_PX = 8e6;
    const zoom = { pps: 0, fit: true };
    const tl = { scale: 5, pps: 1, trackPx: 1, lanes: null, rulerTick: null, winFrom: Infinity, winTo: -Infinity, raf: 0 };
    const timelineEl = $('ed-timeline');
    const trackViewWidth = () => Math.max(120, timelineEl.clientWidth - LABEL_W - GAP_W - 4);
    const fitPps = scale => trackViewWidth() / scale;
    const maxPps = scale => Math.min(20000, MAX_TRACK_PX / scale);
    const currentPps = scale => zoom.fit ? fitPps(scale) : clamp(zoom.pps, Math.min(fitPps(scale), maxPps(scale)), maxPps(scale));
    let rangeAnchor = null;
    const validRange = () => project.range && project.range.end - project.range.start > 0.001 ? project.range : null;

    function drawRuler() {
      const box = tl.rulerTick;
      if (!box) return;
      const { pps, scale } = tl, viewW = trackViewWidth();
      const from = Math.max(0, timelineEl.scrollLeft - 120), to = timelineEl.scrollLeft + viewW + 120;
      const step = T.rulerStep(pps), decimals = T.rulerDecimals(step);
      const ticks = [];
      for (let i = Math.max(0, Math.floor(from / pps / step)); i * step <= Math.min(scale, to / pps) + step * 1e-9; i++) {
        const time = i * step;
        const tick = element('span', { className: 'ed-ruler-tick', textContent: T.formatTime(time, decimals) });
        tick.style.left = Math.round(time * pps) + 'px';
        tick.dataset.edge = i === 0 ? 'start' : '';
        ticks.push(tick);
      }
      box.replaceChildren(...ticks);
    }

    function updateZoomUi() {
      const { pps, scale } = tl, low = fitPps(scale), high = maxPps(scale);
      const factor = pps / low;
      $('ed-zoom-text').textContent = factor < 1.05 ? 'Whole timeline' : 'Zoom ' + (factor < 10 ? factor.toFixed(1) : Math.round(factor)) + '×';
      $('ed-zoom').value = high > low ? Math.round(1000 * Math.log(pps / low) / Math.log(high / low)) : 0;
      $('ed-zoom-out').disabled = pps <= low * 1.001;
      $('ed-zoom-in').disabled = pps >= high * 0.999;
    }

    // Set the zoom so that the time under viewX (pixels from the left edge of the track area) stays put.
    function setZoom(pps, anchorTime, anchorViewX) {
      const scale = timelineScale(), low = fitPps(scale), high = maxPps(scale);
      pps = clamp(pps, Math.min(low, high), high);
      zoom.pps = pps;
      zoom.fit = pps <= low * 1.0001;
      drawTimeline();
      timelineEl.scrollLeft = zoom.fit ? 0 : Math.max(0, anchorTime * tl.pps - anchorViewX);
      drawRuler();
    }
    function zoomAnchor() {
      const x = project.time * tl.pps - timelineEl.scrollLeft;
      if (x >= 0 && x <= trackViewWidth()) return [project.time, x];
      const center = trackViewWidth() / 2;
      return [(timelineEl.scrollLeft + center) / tl.pps, center];
    }
    function zoomBy(factor, anchor = zoomAnchor()) {
      if (!project.clips.length) return;
      setZoom(tl.pps * factor, anchor[0], anchor[1]);
    }
    function zoomFit() { zoom.fit = true; drawTimeline(); timelineEl.scrollLeft = 0; drawRuler(); }
    function zoomToSelection() {
      const r = validRange() || (project.selected && { start: project.selected.start, end: endOf(project.selected) });
      if (!r) { setStatus('Select a time range or a clip first, then choose Zoom to selection.'); return; }
      const pps = trackViewWidth() * 0.92 / (r.end - r.start);
      setZoom(pps, r.start, trackViewWidth() * 0.04);
    }

    function setRange(a, b) {
      const limit = Math.max(tl.scale, duration());
      const start = clamp(Math.min(a, b), 0, limit), end = clamp(Math.max(a, b), 0, limit);
      project.range = end - start > 0.0005 ? { start, end } : null;
      drawRange();
    }
    function clearRange() { project.range = null; rangeAnchor = null; drawRange(); }

    function drawRange() {
      const r = validRange(), scale = tl.scale;
      for (const el of dialog.querySelectorAll('.ed-range')) {
        el.hidden = !r;
        if (r) { el.style.left = (100 * r.start / scale) + '%'; el.style.width = (100 * (r.end - r.start) / scale) + '%'; }
      }
      const startBox = $('ed-range-start'), endBox = $('ed-range-end');
      if (document.activeElement !== startBox) startBox.value = r ? T.formatTime(r.start) : '';
      if (document.activeElement !== endBox) endBox.value = r ? T.formatTime(r.end) : '';
      $('ed-range-info').textContent = r
        ? 'Selected ' + T.formatTime(r.start) + ' to ' + T.formatTime(r.end) + ' (' + (r.end - r.start).toFixed(3) + ' s). Cut, copy, reverse, gain and the other tools below act on this selection.'
        : 'No time selection. Drag on the time ruler (or an empty part of the timeline) to select a range, or type the times below. The tools act on the selected clip when there is no selection.';
      syncRangeButtons();
    }
    function syncRangeButtons() {
      const locked = busy(), r = validRange(), clip = project.selected;
      const scope = !!(r || clip);
      for (const id of ['ed-range-cut', 'ed-range-copy', 'ed-range-delete', 'ed-range-ripple', 'ed-range-split'])
        $(id).disabled = locked || !r;
      $('ed-range-paste').disabled = locked || !(copiedGroup || copiedClip);
      for (const id of ['ed-reverse', 'ed-gain-apply', 'ed-fade-apply', 'ed-speed-apply']) $(id).disabled = locked || !scope;
      $('ed-normalize').disabled = locked || !project.clips.length;
      $('ed-range-clear').disabled = locked || !r;
      $('ed-range-clip').disabled = locked || !clip;
      $('ed-range-all').disabled = locked || !project.clips.length;
      $('ed-zoom-sel').disabled = !(r || clip);
      $('ed-gain-label').textContent = r ? 'selection' : clip ? 'selected clip' : '(nothing selected)';
      if (clip && !r && kindOf(clip) !== 'image') {
        const db = clip.gainDb === undefined ? 0 : clip.gainDb === null ? -Infinity : clip.gainDb;
        if (document.activeElement !== $('ed-gain-text')) $('ed-gain-text').value = Number.isFinite(db) && db >= T.MIN_DB ? String(Number(db.toFixed(2))) : '-inf';
        $('ed-gain-slider').value = Number.isFinite(db) && db >= T.MIN_DB ? db : -61;
        $('ed-gain-total').textContent = 'Total loudness change = volume ' + T.formatDb(T.dbOf(clip.volume)) + ' + gain ' + T.formatDb(db) +
          ' = ' + T.formatDb(T.dbOf(clip.volume) + db) + ' (before fades and curves).';
      } else $('ed-gain-total').textContent = 'Total loudness = volume (and volume curve) × gain × fades. Gain 0 dB changes nothing.';
    }

    function timeAt(event, trackEl) {
      const rect = trackEl.getBoundingClientRect();
      return clamp((event.clientX - rect.left) / Math.max(1, rect.width) * tl.scale, 0, tl.scale);
    }
    // Drag = select a range, click = move the playhead, Shift+click = extend the selection from the last click.
    function sweep(el, onlySelf) {
      el.onpointerdown = event => {
        if (event.button !== 0 || busy() || (onlySelf && event.target !== el)) return;
        const t0 = timeAt(event, el), snap = time => snapTime(null, time, tl.scale, tl.trackPx);
        if (event.shiftKey) { setRange(rangeAnchor ?? project.time, snap(t0)); timelineEl.focus({ preventScroll: true }); return; }
        el.setPointerCapture(event.pointerId);
        let dragging = false;
        el.onpointermove = move => {
          if (move.pointerId !== event.pointerId) return;
          if (!dragging && Math.abs(move.clientX - event.clientX) < 4) return;
          dragging = true;
          setRange(snap(t0), snap(timeAt(move, el)));
        };
        el.onpointerup = el.onpointercancel = () => {
          el.onpointermove = el.onpointerup = el.onpointercancel = null; snapLine(null);
          rangeAnchor = dragging && project.range ? project.range.start : t0;
          if (!dragging) scrubTo(t0);
          timelineEl.focus({ preventScroll: true });
        };
      };
    }

    // ---- Tracks: model helpers ----
    const lockedClip = clip => !!trackOf(clip)?.locked;
    const linkedOf = clip => clip.link ? project.clips.filter(other => other !== clip && other.link === clip.link) : [];
    const newLink = () => 'L' + (project.nextId++) + Date.now().toString(36);
    function lockNote() { setStatus('This track is locked. Press Lock on the track again to edit its clips.'); }
    function addTrack(kind, name) {
      const track = TR.makeTrack(kind, name || TR.nextName(project.tracks, kind));
      if (kind === 'video') {
        // A new video track goes above the other video tracks, so it is drawn on top.
        const first = project.tracks.findIndex(t => t.kind === 'video');
        project.tracks.splice(first < 0 ? 0 : first, 0, track);
      } else project.tracks.push(track);
      return track;
    }
    function placeOnTrack(clip) {
      const kind = TR.clipKind(clip, kindOf), end = endOf(clip);
      let order = project.tracks.filter(t => t.kind === kind && !t.locked);
      if (kind === 'video' && !clip.asset?.text) order.reverse();
      const active = order.find(t => t.id === project.activeTrack);
      if (active) order = [active, ...order.filter(t => t !== active)];
      const free = order.find(t => !project.clips.some(o => o !== clip && o.track === t.id && o.start < end - 1e-6 && endOf(o) > clip.start + 1e-6));
      clip.track = (free || addTrack(kind)).id;
    }
    function ensureTracks() {
      const ids = new Set(project.tracks.map(t => t.id));
      const orphans = project.clips.filter(c => !ids.has(c.track));
      if (!project.tracks.length && orphans.length === project.clips.length) project.tracks = TR.migrate(project.clips, kindOf, endOf);
      else for (const clip of orphans) placeOnTrack(clip);
      if (!project.tracks.some(t => t.kind === 'video')) addTrack('video');
      if (!project.tracks.some(t => t.kind === 'audio')) addTrack('audio');
      if (!project.tracks.some(t => t.id === project.activeTrack)) project.activeTrack = null;
    }
    function trackById(id) { return project.tracks.find(t => t.id === id); }
    function moveTrack(id, direction) {
      const i = project.tracks.findIndex(t => t.id === id), j = i + direction;
      if (i < 0 || j < 0 || j >= project.tracks.length) return;
      [project.tracks[i], project.tracks[j]] = [project.tracks[j], project.tracks[i]];
      refresh();
    }
    function removeTrack(id) {
      const track = trackById(id);
      if (!track) return;
      if (project.tracks.filter(t => t.kind === track.kind).length < 2) { setStatus('Keep at least one ' + track.kind + ' track.'); return; }
      const doomed = project.clips.filter(c => c.track === id);
      removeClips(doomed);
      project.tracks = project.tracks.filter(t => t.id !== id);
      setStatus('Removed ' + track.name + (doomed.length ? ' and its ' + doomed.length + ' clip(s). Press Undo to bring them back.' : '.'));
      refresh();
    }
    const rowAt = clientY => {
      const rect = tl.lanes.getBoundingClientRect(), y = clientY - rect.top, tops = TR.rowTops(project.tracks);
      let hit = project.tracks[0];
      project.tracks.forEach((t, i) => { if (tops[i] <= y) hit = t; });
      return hit;
    };

    // ---- Timeline: trim modes ----
    function trimContext(clip, edge, initial, mode) {
      const c = { mode, followers: [], neighbor: null };
      if (mode === 'ripple') c.followers = project.clips.filter(o => o !== clip && o.track === clip.track && o.start >= endOf(initial) - 0.0005).map(o => [o, o.start]);
      if (mode === 'roll') {
        const o = project.clips.find(x => x !== clip && x.track === clip.track &&
          (edge === 'right' ? Math.abs(x.start - endOf(initial)) < 0.003 : Math.abs(endOf(x) - initial.start) < 0.003));
        if (o) c.neighbor = { clip: o, initial: { ...o, length: lengthOf(o) } };
      }
      return c;
    }
    function slipClip(clip, delta, initial) {
      const dir = initial.reverse ? -1 : 1;
      const shift = clamp(-dir * delta / initial.stretch, -initial.in, clip.asset.length - initial.out);
      clip.in = milliseconds(initial.in + shift);
      clip.out = milliseconds(initial.out + shift);
      clip.start = initial.start;
      clip.renderedAudio = null;
    }
    function applyTrim(clip, edge, delta, initial, c) {
      if (c.mode === 'slip' && kindOf(clip) !== 'image') { slipClip(clip, delta, initial); return; }
      changeTrim(clip, edge, delta, initial);
      if (c.mode === 'ripple') {
        if (edge === 'left') clip.start = initial.start;
        const shift = lengthOf(clip) - initial.length;
        for (const [o, s] of c.followers) o.start = milliseconds(Math.max(0, s + shift));
      } else if (c.mode === 'roll' && c.neighbor) {
        const n = c.neighbor, other = edge === 'right' ? 'left' : 'right';
        const mine = () => edge === 'right' ? endOf(clip) - endOf(initial) : clip.start - initial.start;
        for (let i = 0; i < 2; i++) {
          const d = mine();
          changeTrim(n.clip, other, d, n.initial);
          const nd = edge === 'right' ? n.clip.start - n.initial.start : endOf(n.clip) - endOf(n.initial);
          if (Math.abs(nd - d) < 1e-6) break;
          changeTrim(clip, edge, nd, initial);
        }
      }
    }
    // The fade as it looks inside the clip (clips cut from a longer fade keep an offset).
    function localFade(clip) {
      const f = clip.fade || {}, len = lengthOf(clip), offset = f.offset || 0, total = f.length ?? len;
      return { in: clamp((f.in || 0) - offset, 0, len), out: clamp((f.out || 0) - (total - offset - len), 0, len) };
    }
    // Fade for the clip that gets a new fade-in (edge 'in') or fade-out ('out') of `length` s at its own start / end. The other
    // side plays exactly as before: a split part keeps its offset into the longer fade it was cut from.
    function crossFade(clip, edge, length) {
      const f = clip.fade || {}, len = lengthOf(clip), offset = f.offset || 0, tail = Math.max(0, (f.length ?? len) - offset - len);
      return edge === 'in' ? { in: length, out: f.out || 0, ...(tail ? { length: len + tail } : {}), curve: 'power' }
        : { in: f.in || 0, ...(offset ? { offset, length: offset + len } : {}), out: length, audioOut: true, curve: 'power' };
    }
    function setFade(clip, edge, value) {
      const f = clip.fade || {}, local = localFade(clip), len = lengthOf(clip);
      const next = { in: local.in, out: local.out, [edge]: clamp(milliseconds(value), 0, len) };
      clip.fade = { ...f, in: next.in, out: next.out, offset: 0, length: undefined };
      delete clip.fade.length;
      if (!clip.fade.offset) delete clip.fade.offset;
    }

    // ---- Small shared pieces: a time bubble while dragging, and one pop-up menu (track "⋯" menu, clip right-click menu) ----
    let tipEl = null;
    // Drag-to-stretch: Ctrl (Cmd on macOS) + drag the right edge grip changes the speed so the length follows the drag. Touch: long-press the grip.
    const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
    const STRETCH_KEY = IS_MAC ? 'Cmd' : 'Ctrl';
    const STRETCH_HINT = STRETCH_KEY + '+drag: stretch (change speed)';
    let touchStretch = false; // chosen from the long-press menu on a touch screen; stays until "Trim" is chosen
    const stretchKey = event => !event.shiftKey && (IS_MAC ? event.metaKey : event.ctrlKey);
    function tipAt(event, text) {
      if (!tipEl) { tipEl = element('div', { className: 'ed-drag-tip', role: 'status' }); dialog.append(tipEl); }
      tipEl.textContent = text;
      tipEl.style.left = clamp(event.clientX + 12, 4, innerWidth - tipEl.offsetWidth - 4) + 'px';
      tipEl.style.top = Math.max(4, event.clientY - 34) + 'px';
    }
    const tipHide = () => { tipEl?.remove(); tipEl = null; snapLine(null); };
    let menuEl = null, menuOff = null;
    function closeMenu(refocus) {
      if (!menuEl) return;
      const back = menuEl._back; menuEl.remove(); menuEl = null; menuOff?.(); menuOff = null;
      if (refocus && back?.isConnected) back.focus({ preventScroll: true });
    }
    // items: [{ label, run, pressed? }] or { node } for a ready-made row. at: a point {x, y}; back: the element that gets focus again.
    function openMenu(at, items, back) {
      closeMenu();
      const menu = element('div', { className: 'ed-menu', role: 'menu' });
      menu._back = back;
      for (const item of items) {
        if (item.node) { menu.append(item.node); continue; }
        const b = element('button', { type: 'button', textContent: item.label });
        b.setAttribute('role', item.pressed === undefined ? 'menuitem' : 'menuitemcheckbox');
        if (item.pressed !== undefined) b.setAttribute('aria-checked', String(!!item.pressed));
        if (item.disabled) b.disabled = true;
        b.onclick = () => { closeMenu(true); item.run(); };
        menu.append(b);
      }
      dialog.append(menu); menuEl = menu;
      menu.style.left = clamp(at.x, 4, Math.max(4, innerWidth - menu.offsetWidth - 4)) + 'px';
      menu.style.top = clamp(at.y, 4, Math.max(4, innerHeight - menu.offsetHeight - 4)) + 'px';
      menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      const down = e => { if (!menu.contains(e.target)) closeMenu(false); };
      const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); } };
      document.addEventListener('pointerdown', down, true); document.addEventListener('keydown', key, true);
      menuOff = () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); };
    }
    dialog.addEventListener('close', () => { closeMenu(false); tipHide(); dialog.classList.remove('ed-stretch-key'); });
    { // the grip's cursor changes while the stretch key is held
      const sync = event => dialog.classList.toggle('ed-stretch-key', stretchKey(event));
      dialog.addEventListener('keydown', sync); dialog.addEventListener('keyup', sync); window.addEventListener('blur', () => dialog.classList.remove('ed-stretch-key'));
    }
    NARROW.addEventListener?.('change', () => { if (dialog.open) drawTimeline(); });

    // ---- Timeline: clip boxes and track rows ----
    function buildClipBox(clip, track, rowH) {
      const scale = tl.scale, timeline = timelineEl;
      const bar = element('button', { type: 'button', className: 'ed-clip-move',
        textContent: (clip.reverse ? '◀ ' : '') + (clip.freeze ? 'Freeze: ' : '') + clip.asset.file.name });
      const box = element('div', { className: 'ed-clip-bar' });
      box.dataset.kind = kindOf(clip);
      if (clip.link) box.dataset.linked = '';
      box.style.height = (rowH - 4) + 'px';
      bar.dataset.edClip = String(clip.id);
      bar.setAttribute('aria-pressed', clip === project.selected);
      const shapeIn = element('i', { className: 'ed-fade-shape ed-fade-shape-in' }), shapeOut = element('i', { className: 'ed-fade-shape ed-fade-shape-out' });
      const fitBar = () => {
        box.style.left = (clip.start / scale * 100) + '%';
        box.style.width = (lengthOf(clip) / scale * 100) + '%';
        bar.title = clip.asset.file.name + ': ' + displayTime(clip.start) + ' – ' + displayTime(endOf(clip)) + (clip.reverse ? ' (reversed)' : '') +
          (clip.link ? ' (linked picture and sound)' : '') + (lockedClip(clip) ? ' (track locked)' : '');
        const local = localFade(clip), len = lengthOf(clip) || 1;
        shapeIn.style.width = (100 * local.in / len) + '%';
        shapeOut.style.width = (100 * local.out / len) + '%';
        for (const b of box.querySelectorAll('.ed-fade')) {
          const out = b.dataset.edFade === 'out';
          b.style[out ? 'right' : 'left'] = 'calc(' + (100 * (out ? local.out : local.in) / len) + '% - 6px)';
          b.title = 'Fade ' + (out ? 'out' : 'in') + ': ' + (out ? local.out : local.in).toFixed(2) + ' s. Drag to change, or use the arrow keys.';
        }
      };
      // Waveform / filmstrip are drawn for one clip geometry: while a trim handle drags they are redrawn for the new one
      // (else they slide along with the left edge and overhang the right edge until release).
      const repaintArt = () => {
        for (const old of box.querySelectorAll(':scope > .ed-wave, :scope > .ed-film')) old.remove();
        const f = filmCanvas(clip, rowH), w = waveCanvas(clip, rowH);
        box.prepend(...(f ? [f] : []), ...(w ? [w] : []));
      };
      const handle = edge => {
        const title = 'Trim ' + edge + ' edge' + (edge === 'right' ? '. ' + STRETCH_KEY + '+drag: stretch (change speed)' : '');
        const button = element('button', { type: 'button', className: 'ed-trim hmp-grip', textContent: '⋮', title });
        button.setAttribute('aria-label', title + ' of ' + clip.asset.file.name);
        button.dataset.edTrim = edge;
        let tc = { mode: 'normal', followers: [], neighbor: null };
        const adjust = (delta, initial) => {
          applyTrim(clip, edge, delta, initial, tc);
        };
        const snapshot = () => ({ ...clip, length: lengthOf(clip) });
        const modeOf = event => event.shiftKey ? 'ripple' : (event.ctrlKey || event.metaKey) ? 'roll' : event.altKey ? 'slip' : ($('ed-trim-mode')?.value || 'normal');
        const handleSelector = '[data-ed-trim="' + edge + '"]';
        const canStretch = edge === 'right';
        if (canStretch) {
          button.oncontextmenu = event => event.preventDefault();
          // While the stretch key is held over the grip: a distinct cursor (CSS, via the class below) and a hint bubble.
          button.addEventListener('pointermove', event => { if (!event.buttons && stretchKey(event) && event.pointerType === 'mouse') tipAt(event, STRETCH_HINT); });
          button.addEventListener('pointerleave', () => tipHide());
          if (touchStretch) button.dataset.edStretch = '1';
        }
        const stretchBy = (initial, delta, playhead, width) => {
          const snapped = snapTime(clip, endOf(initial) + delta, scale, width, false, playhead, []);
          const wanted = Math.max(0.01, snapped - initial.start), ratio = wanted / initial.length;
          const next = clamp(initial.stretch * ratio, 0.2, 10);
          clip.stretch = initial.stretch; clip.fade = initial.fade; // always computed from the start of the drag, so nothing drifts
          setStretch(clip, next);
          clip.renderedAudio = null;
          project.time = Math.max(clip.start, endOf(clip) - 0.001);
          return next !== initial.stretch * ratio && Math.abs(next - initial.stretch * ratio) > 1e-9;
        };
        const restoreFocus = () => timeline.querySelector('[data-ed-clip="' + clip.id + '"]')?.parentElement
          .querySelector(handleSelector)?.focus({ preventScroll: true });
        button.onpointerdown = event => {
          if (event.button !== 0 || busy()) return;
          selectClip(clip);
          if (lockedClip(clip)) { lockNote(); return; }
          const playhead = project.time;
          const initial = snapshot();
          const stretching = canStretch && (stretchKey(event) || touchStretch);
          tc = trimContext(clip, edge, initial, stretching ? 'normal' : modeOf(event));
          const width = track.clientWidth;
          try { button.setPointerCapture(event.pointerId); } catch {}
          let pressTimer = 0, pressed = false;
          const endPress = () => { clearTimeout(pressTimer); pressTimer = 0; };
          if (canStretch && event.pointerType !== 'mouse') {
            // Touch / pen: hold still on the right grip to choose Trim or Stretch.
            pressTimer = setTimeout(() => {
              pressed = true; pressTimer = 0;
              try { button.releasePointerCapture(event.pointerId); } catch {}
              button.onpointermove = button.onpointerup = button.onpointercancel = null;
              openMenu({ x: event.clientX, y: Math.max(4, event.clientY - 90) }, [
                { label: 'Trim', pressed: !touchStretch, run: () => { touchStretch = false; refresh(); } },
                { label: 'Stretch (change speed)', pressed: touchStretch, run: () => { touchStretch = true; refresh(); setStatus('Drag the right edge to stretch the clip (changes its speed). Long-press the edge to switch back to Trim.'); } }], button);
            }, 550);
          }
          button.onpointermove = move => {
            if (move.pointerId !== event.pointerId || !width || pressed) return;
            if (pressTimer && Math.abs(move.clientX - event.clientX) + Math.abs(move.clientY - event.clientY) > 8) endPress();
            if (pressTimer) return;
            if (stretching) {
              const hit = stretchBy(initial, (move.clientX - event.clientX) / width * scale, playhead, width);
              fitBar(); repaintArt();
              tipAt(move, lengthOf(clip).toFixed(2) + ' s \u00b7 ' + (1 / clip.stretch).toFixed(2) + '\u00d7' + (hit ? ' \u00b7 speed limit reached' : ''));
              showProperties(); updateTimeDisplay(scale); void stillPreview();
              return;
            }
            const delta = (move.clientX - event.clientX) / width * scale;
            const edgeTime = edge === 'left' ? initial.start : endOf(initial);
            adjust(tc.mode === 'slip' ? delta : snapTime(clip, edgeTime + delta, scale, width, false, playhead, [...tc.followers.map(f => f[0]), tc.neighbor?.clip]) - edgeTime, initial);
            fitBar();
            repaintArt();
            tipAt(move, (edge === 'left' ? 'Start ' + displayTime(clip.start) : 'End ' + displayTime(endOf(clip))) + ' \u00b7 length ' + displayTime(lengthOf(clip)));
            showProperties();
            updateTimeDisplay(scale);
            void stillPreview();
          };
          button.onpointerup = button.onpointercancel = () => {
            endPress();
            button.onpointermove = button.onpointerup = button.onpointercancel = null;
            tipHide();
            refresh();
            restoreFocus();
          };
        };
        button.onkeydown = event => {
          if (busy() || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          selectClip(clip);
          if (lockedClip(clip)) { lockNote(); return; }
          const initial = snapshot();
          tc = trimContext(clip, edge, initial, modeOf(event));
          adjust((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey && tc.mode !== 'ripple' ? 0.5 : 0.05), initial);
          refresh();
          restoreFocus();
        };
        return button;
      };
      const fadeHandle = edge => {
        const button = element('button', { type: 'button', className: 'ed-fade hmp-grip' });
        button.dataset.edFade = edge;
        button.setAttribute('aria-label', 'Fade ' + edge + ' of ' + clip.asset.file.name);
        const current = () => localFade(clip)[edge];
        button.onpointerdown = event => {
          event.stopPropagation();
          if (event.button !== 0 || busy()) return;
          selectClip(clip);
          if (lockedClip(clip)) { lockNote(); return; }
          const x0 = event.clientX, width = track.clientWidth, start = current();
          button.setPointerCapture(event.pointerId);
          button.onpointermove = move => {
            if (move.pointerId !== event.pointerId || !width) return;
            setFade(clip, edge, start + (move.clientX - x0) / width * scale * (edge === 'in' ? 1 : -1));
            fitBar();
            void stillPreview();
          };
          button.onpointerup = button.onpointercancel = () => { button.onpointermove = button.onpointerup = button.onpointercancel = null; refresh(); };
        };
        button.onkeydown = event => {
          if (busy() || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          if (lockedClip(clip)) { lockNote(); return; }
          setFade(clip, edge, current() + (event.key === 'ArrowRight' ? 1 : -1) * (edge === 'in' ? 1 : -1) * 0.05);
          refresh();
          timeline.querySelector('[data-ed-clip="' + clip.id + '"]')?.parentElement.querySelector('[data-ed-fade="' + edge + '"]')?.focus({ preventScroll: true });
        };
        return button;
      };
      const transBadge = clip.trans ? element('i', { className: 'ed-trans-shape', title: 'Transition: ' + (TRN.TYPES.find(t => t[0] === clip.trans.type)?.[1] || clip.trans.type) + ', ' + clip.trans.dur.toFixed(2) + ' s' }) : null;
      if (transBadge) transBadge.style.width = (100 * clip.trans.dur / (lengthOf(clip) || 1)) + '%';
      const wave = waveCanvas(clip, rowH);
      const film = filmCanvas(clip, rowH);
      box.append(...(film ? [film] : []), ...(wave ? [wave] : []), shapeIn, shapeOut, ...(transBadge ? [transBadge] : []), handle('left'), bar, handle('right'));
      if (kindOf(clip) !== 'audio') box.append(fadeHandle('in'), fadeHandle('out'));
      else box.append(fadeHandle('in'), fadeHandle('out'));
      fitBar();
      bar.onclick = event => {
        if (event.detail === 0 && !busy()) { selectClip(clip); refresh(); }
      };
      // Right-click (or the menu key): the clip actions that used to be a small × on the clip
      bar.oncontextmenu = event => {
        event.preventDefault();
        if (busy()) return;
        selectClip(clip); refresh();
        const run = id => () => { const b = $(id); if (b && !b.disabled) b.click(); };
        openMenu({ x: event.clientX, y: event.clientY }, [
          { label: 'Delete clip', run: run('ed-remove') }, { label: 'Delete and close the gap', run: run('ed-ripple') },
          { label: 'Split at playhead', run: run('ed-split') }, { label: 'Duplicate', run: run('ed-duplicate') }], null);
      };
      bar.onpointerdown = event => {
        if (event.button !== 0 || busy()) return;
        clearRange();
        selectClip(clip);
        project.activeTrack = clip.track;
        if (lockedClip(clip)) { lockNote(); return; }
        const x = event.clientX, initial = clip.start, width = track.clientWidth, playhead = project.time;
        const group = [clip, ...linkedOf(clip).filter(o => !lockedClip(o))], starts = group.map(o => o.start);
        const floor = Math.min(...starts);
        let dropTrack = clip.track;
        bar.setPointerCapture(event.pointerId);
        bar.onpointermove = e => {
          if (e.pointerId !== event.pointerId) return;
          const target = snapTime(clip, initial + (e.clientX - x) / width * scale, scale, width, true, playhead, group);
          const d = Math.max(clamp(target, 0, scale) - initial, -floor);
          clip.start = milliseconds(initial + d);
          group.forEach((o, i) => { if (o !== clip) o.start = milliseconds(starts[i] + d); });
          project.time = clip.start;
          const hit = rowAt(e.clientY);
          if (hit && hit.kind === TR.clipKind(clip, kindOf) && !hit.locked) dropTrack = hit.id;
          for (const lane of timeline.querySelectorAll('.ed-lane')) lane.classList.toggle('ed-drop', lane.dataset.track === dropTrack && dropTrack !== clip.track);
          fitBar();
          showProperties();
          tipAt(e, 'Start ' + displayTime(clip.start));
        };
        const finish = () => {
          bar.onpointermove = bar.onpointerup = bar.onpointercancel = null;
          tipHide();
          if (dropTrack !== clip.track) clip.track = dropTrack;
          refresh();
        };
        bar.onpointerup = bar.onpointercancel = finish;
      };
      return box;
    }

    function buildTrackRow(track, top) {
      const trackEl = element('div', { className: 'ed-track' });
      trackEl.style.height = track.h + 'px';
      const list = project.clips.filter(c => c.track === track.id && endOf(c) >= tl.winFrom && c.start <= tl.winTo);
      for (const clip of list) trackEl.append(buildClipBox(clip, trackEl, track.h));
      trackEl.append(element('i'), element('div', { className: 'ed-range', hidden: true }));
      sweep(trackEl, true);
      const flag = (text, title, on, action) => {
        const b = element('button', { type: 'button', className: 'ed-track-flag', textContent: text, title });
        b.setAttribute('aria-pressed', String(!!on)); b.setAttribute('aria-label', title);
        b.onclick = () => { if (!busy()) action(); };
        return b;
      };
      const toggle = key => () => { track[key] = !track[key]; refresh(); };
      const name = element('input', { type: 'text', className: 'ed-track-name', value: track.name, maxLength: 40 });
      name.setAttribute('aria-label', 'Track name');
      name.onfocus = () => { project.activeTrack = track.id; };
      name.onchange = () => { if (!busy()) { track.name = name.value.trim().slice(0, 40) || track.name; refresh(); } };
      // Header: the name and three small toggles; everything else is in the "⋯" menu. On a narrow or touch screen only the 40 px "⋯" button is shown.
      const flags = element('div', { className: 'ed-track-row' },
        flag('M', 'Mute ' + track.name + ' (silence its sound)', track.muted, toggle('muted')),
        flag('S', 'Solo ' + track.name + ' (hear only soloed tracks)', track.solo, toggle('solo')),
        flag('L', 'Lock ' + track.name + ' (protect its clips from changes)', track.locked, toggle('locked')));
      flags.querySelectorAll('button').forEach(b => b.classList.add('ed-track-toggle'));
      const more = element('button', { type: 'button', className: 'ed-track-flag ed-track-more', textContent: '\u22ef', title: 'More for ' + track.name + ': mute, solo, lock, move, height, remove' });
      more.setAttribute('aria-label', 'More for ' + track.name); more.setAttribute('aria-haspopup', 'menu');
      more.onclick = () => {
        if (busy()) return;
        const r = more.getBoundingClientRect(), items = [
          { label: 'Mute', pressed: track.muted, run: toggle('muted') }, { label: 'Solo', pressed: track.solo, run: toggle('solo') }, { label: 'Lock', pressed: track.locked, run: toggle('locked') },
          ...(track.kind === 'video' ? [{ label: 'Hide picture', pressed: track.hidden, run: toggle('hidden') }] : []),
          { label: 'Move up', run: () => moveTrack(track.id, -1) }, { label: 'Move down', run: () => moveTrack(track.id, 1) },
          { label: 'Change height', run: () => { track.h = TR.HEIGHTS[(TR.HEIGHTS.indexOf(track.h) + 1) % TR.HEIGHTS.length]; refresh(); } },
          { label: 'Remove track', run: () => removeTrack(track.id) }];
        if (track.kind === 'audio') items.push({ node: faderRow(track) });
        openMenu({ x: r.left, y: r.bottom + 2 }, items, more);
      };
      flags.append(more);
      const head = element('div', { className: 'ed-track-head' }, name, flags);
      if (track.kind === 'audio' && track.h >= 72) head.append(faderRow(track));
      const lane = element('div', { className: 'ed-lane' + (track.id === project.activeTrack ? ' ed-lane-active' : '') }, head, trackEl);
      lane.dataset.track = track.id; lane.dataset.kind = track.kind;
      lane.style.top = top + 'px'; lane.style.height = track.h + 'px';
      bindDrop(lane, trackEl, track);
      return lane;
    }

      function renderRows(force) {
        const lanes = tl.lanes;
        if (!lanes) return;
        const left = timelineEl.scrollLeft, a = left / tl.pps, b = (left + trackViewWidth()) / tl.pps;
        if (!force && a >= tl.winFrom && b <= tl.winTo) return;
        const margin = Math.max(b - a, 2);
        tl.winFrom = a - margin;
        tl.winTo = b + margin;
        const tops = TR.rowTops(project.tracks);
        lanes.replaceChildren(...project.tracks.map((track, i) => buildTrackRow(track, tops[i])),
          ...(project.subs?.n ? [buildSubLane(project.tracks.reduce((sum, t) => sum + t.h, 0))] : []));
        placePlayhead();
        drawRange();
      }

      function drawTimeline() {
        LABEL_W = NARROW.matches ? 48 : 150;
        timelineEl.classList.toggle('ed-narrow', NARROW.matches);
        const scale = timelineScale(), pps = currentPps(scale);
        Object.assign(tl, { scale, pps, trackPx: Math.round(scale * pps) });
        const left = timelineEl.scrollLeft, top = timelineEl.scrollTop;
        $('ed-scale').textContent = '0 – ' + displayTime(scale);
        const tickBox = element('div', { className: 'ed-ruler-ticks' });
        const rulerTrack = element('div', { className: 'ed-ruler-track' }, tickBox,
          element('div', { className: 'ed-range', hidden: true }), element('i', { className: 'ed-ruler-playhead' }));
        for (const time of project.markers) {
          const flag = element('button', { type: 'button', className: 'ed-marker', title: 'Marker at ' + T.formatTime(time) + '. Click to jump here, double-click to delete.' });
          flag.setAttribute('aria-label', 'Marker at ' + T.formatTime(time));
          flag.style.left = (100 * time / scale) + '%';
          flag.onpointerdown = event => event.stopPropagation();
          flag.onclick = () => { if (!busy()) scrubTo(time); };
          flag.ondblclick = () => { if (!busy()) { project.markers = project.markers.filter(m => m !== time); refresh(); } };
          rulerTrack.append(flag);
        }
        const ruler = element('div', { className: 'ed-ruler' }, element('span', { className: 'ed-ruler-label', textContent: 'Time' }), rulerTrack);
        const lanes = element('div', { className: 'ed-lanes' });
        lanes.style.height = project.tracks.reduce((sum, t) => sum + t.h, 0) + (project.subs?.n ? SUB_LANE_H : 0) + 'px';
        const inner = element('div', { className: 'ed-tl-inner' }, ruler, lanes);
        inner.style.width = (LABEL_W + GAP_W + tl.trackPx) + 'px';
        inner.style.setProperty('--ed-cols', LABEL_W + 'px ' + tl.trackPx + 'px');
        timelineEl.replaceChildren(inner);
        timelineEl.scrollLeft = left;
        timelineEl.scrollTop = top;
        Object.assign(tl, { lanes, rulerTick: tickBox, winFrom: Infinity, winTo: -Infinity });
        sweep(rulerTrack, false);
        renderRows(true);
        drawRuler();
        $('ed-empty').hidden = project.clips.length > 0;
        $('ed-trim-hint').hidden = !project.clips.length;
        updateTimeDisplay();
        updateZoomUi();
      }

    function frame(target, clipTime, signal, tolerance = 0.01) {
      if (!(target instanceof HTMLVideoElement)) return Promise.resolve();
      return (async () => {
        await waitFor(target, 'loadedmetadata', () => target.readyState >= 1, signal);
        const time = clamp(clipTime, 0, Math.max(0, target.duration - 0.002));
        if (Math.abs(target.currentTime - time) > tolerance) target.currentTime = time;
        if (target.seeking) await waitFor(target, 'seeked', () => !target.seeking, signal);
        await waitFor(target, 'loadeddata', () => target.readyState >= 2, signal);
      })();
    }

    function applyClipColor(clip) {
      if (clip.color.gamma !== 1 && !clip.gamma) {
        const template = document.getElementById('video-gamma-filter');
        clip.gamma = template.cloneNode(true);
        clip.gamma.id = 'ed-gamma-' + clip.id;
        template.parentNode.append(clip.gamma);
      }
      const adjusted = Object.keys(COLORS.defaults).some(key => clip.color[key] !== COLORS.defaults[key]);
      clip.colorFilter = adjusted ? COLORS.filter(clip.color, clip.gamma) : 'none';
    }

    const seekFrames = new WeakMap();

    function seekDuringPlayback(media, time) {
      if (media.seeking || media.readyState < 2 || !media.videoWidth) return;
      let snapshot = seekFrames.get(media);
      if (!snapshot) {
        snapshot = element('canvas');
        seekFrames.set(media, snapshot);
      }
      if (snapshot.width !== media.videoWidth || snapshot.height !== media.videoHeight) {
        snapshot.width = media.videoWidth;
        snapshot.height = media.videoHeight;
      }
      snapshot.getContext('2d').drawImage(media, 0, 0);
      media.currentTime = time;
    }

    function layerContext(layer, width, height) {
      if (layer.width < width) layer.width = Math.ceil(width / 64) * 64;
      if (layer.height < height) layer.height = Math.ceil(height / 64) * 64;
      const context = layer.getContext('2d');
      context.clearRect(0, 0, width, height);
      return context;
    }

    function drawImageEffects(image, crop, bounds, effects) {
      const [x, y, w, h] = bounds;
      const { blur, pixelate, vignette, grayscale, sepia, invert } = effects;
      const filters = [];
      if (blur) filters.push(`blur(${blur}px)`);
      if (grayscale) filters.push(`grayscale(${grayscale}%)`);
      if (sepia) filters.push(`sepia(${sepia}%)`);
      if (invert) filters.push(`invert(${invert}%)`);
      ctx.filter = filters.join(' ') || 'none';
      if (!(pixelate > 1 || vignette)) {
        ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, x, y, w, h);
        return;
      }
      const width = Math.min(MAX_SIZE, Math.max(1, Math.round(w)));
      const height = Math.min(MAX_SIZE, Math.max(1, Math.round(h)));
      imageLayer ??= element('canvas', { width: 1, height: 1 });
      const layer = layerContext(imageLayer, width, height);
      if (pixelate > 1) {
        const columns = Math.max(1, Math.ceil(width / pixelate)), rows = Math.max(1, Math.ceil(height / pixelate));
        pixelLayer ??= element('canvas', { width: 1, height: 1 });
        const pixels = layerContext(pixelLayer, columns, rows);
        pixels.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, columns, rows);
        layer.imageSmoothingEnabled = false;
        layer.drawImage(pixelLayer, 0, 0, columns, rows, 0, 0, width, height);
        layer.imageSmoothingEnabled = true;
      } else {
        layer.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
      }
      if (vignette) {
        layer.save();
        layer.globalCompositeOperation = 'source-atop';
        layer.setTransform(width / 2, 0, 0, height / 2, width / 2, height / 2);
        const gradient = layer.createRadialGradient(0, 0, 0.3, 0, 0, 1.4);
        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(1, `rgba(0,0,0,${vignette / 100})`);
        layer.fillStyle = gradient;
        layer.fillRect(-1, -1, 2, 2);
        layer.restore();
      }
      ctx.drawImage(imageLayer, 0, 0, width, height, x, y, w, h);
    }

    // ---- Wave 3a: pixel looks (see hmp-editor-fx.js). One layer canvas is reused, so memory stays flat. ----
    const FXL = { canvas: null };
    function lookAt(clip, time) {
      const curved = clip.curves && FXM.KEYS.some(key => clip.curves[key]?.length);
      if (!curved && !FXM.hasLook(clip.look)) return null;
      const p = FXM.params(clip.look, key => valueAt(clip, key, time));
      if (kindOf(clip) === 'image' && clip.imageFx) {
        for (const [key, value] of Object.entries(clip.imageFx)) if (value && FXM.SPEC[key]) p[key] = Math.max(p[key], Math.min(value, FXM.SPEC[key].max));
      }
      return FXM.active(p) ? p : null;
    }
    // Draws source (sx,sy,sw,sh) into the layer at about bw x bh pixels (never more pixels than the output), applies the look, returns the layer.
    function lookLayer(source, sx, sy, sw, sh, bw, bh, p, filter) {
      let lw = Math.max(1, Math.round(bw)), lh = Math.max(1, Math.round(bh));
      const over = lw * lh / Math.max(1, canvas.width * canvas.height);
      if (over > 1) { const s = Math.sqrt(1 / over); lw = Math.max(1, Math.floor(lw * s)); lh = Math.max(1, Math.floor(lh * s)); }
      const layer = FXL.canvas ??= element('canvas', { width: 1, height: 1 });
      if (layer.width < lw) layer.width = Math.ceil(lw / 64) * 64;
      if (layer.height < lh) layer.height = Math.ceil(lh / 64) * 64;
      const lc = layer.getContext('2d', { willReadFrequently: true });
      lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalAlpha = 1; lc.filter = 'none'; lc.imageSmoothingEnabled = true;
      lc.clearRect(0, 0, lw, lh);
      const scale = lw / bw;
      lc.save();
      lc.translate(p.mirror ? lw : 0, p.flip ? lh : 0);
      lc.scale(p.mirror ? -1 : 1, p.flip ? -1 : 1);
      lc.filter = filter || 'none';
      lc.drawImage(source, sx, sy, sw, sh, 0, 0, lw, lh);
      lc.restore();
      const data = lc.getImageData(0, 0, lw, lh);
      FXM.process(data, lw, lh, scale === 1 ? p : { ...p, blur: p.blur * scale, pixelate: p.pixelate * scale });
      lc.putImageData(data, 0, 0);
      return { canvas: layer, w: lw, h: lh };
    }
    function drawLooked(image, crop, box, p, filter) {
      const L = lookLayer(image, crop.x, crop.y, crop.w, crop.h, box[2], box[3], p, filter);
      ctx.filter = 'none';
      ctx.drawImage(L.canvas, 0, 0, L.w, L.h, ...box);
    }
    // An adjustment layer applies its look and colour to everything drawn below it, inside its box.
    function drawAdjust(clip, time) {
      const color = clip.color ? { ...clip.color } : null;
      if (color) for (const key of ['brightness', 'contrast', 'saturation', 'gamma', 'hue']) color[key] = valueAt(clip, key, time);
      const adjusted = !!color && Object.keys(COLORS.defaults).some(key => color[key] !== COLORS.defaults[key]);
      const p = FXM.params(clip.look, key => valueAt(clip, key, time));
      if (!adjusted && !FXM.active(p)) return;
      const [x, y, w, h] = ['x', 'y', 'w', 'h'].map(key => Math.round(valueAt(clip, key, time)));
      const x0 = clamp(x, 0, canvas.width), y0 = clamp(y, 0, canvas.height), x1 = clamp(x + w, 0, canvas.width), y1 = clamp(y + h, 0, canvas.height);
      if (x1 - x0 < 1 || y1 - y0 < 1) return;
      const L = lookLayer(canvas, x0, y0, x1 - x0, y1 - y0, x1 - x0, y1 - y0, p, adjusted ? COLORS.filter(color, clip.gamma) : 'none');
      ctx.filter = 'none';
      ctx.globalAlpha = valueAt(clip, 'opacity', time) * fadeAt(clip, time, true);
      ctx.drawImage(L.canvas, 0, 0, L.w, L.h, x0, y0, x1 - x0, y1 - y0);
      ctx.globalAlpha = 1;
    }

    // Two full-size scratch pictures for transitions (reused; only touched while a transition is running).
    const TRL = { a: null, b: null };
    function grab(name) {
      const c = TRL[name] ??= element('canvas', { width: 1, height: 1 });
      if (c.width !== canvas.width || c.height !== canvas.height) { c.width = canvas.width; c.height = canvas.height; }
      const g = c.getContext('2d');
      g.globalCompositeOperation = 'copy'; g.drawImage(canvas, 0, 0); g.globalCompositeOperation = 'source-over';
    }

    function outputBounds(clip, time) {
      const [x, y, w, h] = ['x', 'y', 'w', 'h'].map(key => valueAt(clip, key, time));
      return { x, y, w, h };
    }

    function outputHandles({ x, y, w, h }) {
      return [
        { x, y, corner: 'nw' }, { x: x + w, y, corner: 'ne' },
        { x, y: y + h, corner: 'sw' }, { x: x + w, y: y + h, corner: 'se' },
        { x, y: y + h / 2, edge: 'left' }, { x: x + w, y: y + h / 2, edge: 'right' },
        { x: x + w / 2, y, edge: 'top' }, { x: x + w / 2, y: y + h, edge: 'bottom' },
      ];
    }

    function drawOutputHandles(bounds) {
      const { x, y, w, h } = bounds;
      const display = canvas.getBoundingClientRect();
      if (!display.width || !display.height) return;
      const px = canvas.width / display.width, py = canvas.height / display.height;
      ctx.strokeStyle = '#9cc7ff';
      ctx.lineWidth = px * 1.5;
      ctx.strokeRect(x, y, w, h);
      for (const handle of outputHandles(bounds)) {
        const wide = handle.corner ? 8 : handle.edge === 'top' || handle.edge === 'bottom' ? 11 : 6;
        const tall = handle.corner ? 8 : wide === 11 ? 6 : 11;
        const box = [handle.x - wide * px / 2, handle.y - tall * py / 2, wide * px, tall * py];
        ctx.fillStyle = handle.corner ? '#9cc7ff' : '#172c47';
        ctx.fillRect(...box);
        ctx.strokeRect(...box);
      }
    }

    function drawScene(time, editOverlay = false, updateVideo = false) {
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      drawBackdrop(time);
      for (const clip of visualClips()) {
        const visible = at(clip, time);
        const media = clip.preview;
        if (updateVideo && media instanceof HTMLVideoElement) {
          if (!visible) {
            if (!media.paused) media.pause();
          } else if (media.readyState >= 2) {
            const target = sourceTime(clip, time);
            const rate = valueAt(clip, 'speed', time) / clip.stretch;
            if (clip.reverse || clip.freeze || rate < 0.0625 || rate > 16) {
              if (!media.paused) media.pause();
              if (Math.abs(media.currentTime - target) > Math.max(0.005, rate / FPS)) seekDuringPlayback(media, target);
            } else {
              if (Math.abs(media.playbackRate - rate) > 0.005) media.playbackRate = rate;
              if (Math.abs(media.currentTime - target) / rate > 0.12) seekDuringPlayback(media, target);
              if (media.paused) media.play().catch(() => {});
            }
          }
        }
        if (!visible) continue;
        const image = media instanceof HTMLVideoElement && media.readyState < 2 ? seekFrames.get(media) : media;
        if (!image) continue;
        const transP = clip.trans && !clip.asset.text?.adjust ? TRN.progress(clip.trans, time - clip.start) : null;
        if (transP !== null) grab('a');
        const r = clip.crop;
        const color = clip.color ? { ...clip.color } : null;
        if (color) for (const key of ['brightness', 'contrast', 'saturation', 'gamma', 'hue']) color[key] = valueAt(clip, key, time);
        if (clip.asset.text?.adjust) { drawAdjust(clip, time); continue; }
        const filterStr = color ? COLORS.filter(color, clip.gamma) : (clip.colorFilter ?? 'none');
        ctx.filter = filterStr;
        // Fade through black keeps the picture opaque and lays black over it; the normal fade lets lower tracks show through.
        const fadeV = fadeAt(clip, time, true), dipBlack = clip.fade?.dip === 'black';
        ctx.globalAlpha = valueAt(clip, 'opacity', time) * (dipBlack ? 1 : fadeV);
        const bounds = ['x', 'y', 'w', 'h'].map(key => valueAt(clip, key, time));
        const placed = RN.begin(ctx, bounds, valueAt(clip, 'rotation', time), valueAt(clip, 'scale', time));
        const look = lookAt(clip, time);
        if (look) drawLooked(image, r, placed.box, look, filterStr);
        else if (clip.imageFx && Object.values(clip.imageFx).some(Boolean)) drawImageEffects(image, r, placed.box, clip.imageFx);
        else ctx.drawImage(image, r.x, r.y, r.w, r.h, ...placed.box);
        if (dipBlack) RN.dip(ctx, placed.box, fadeV);
        placed.end();
        if (transP !== null) { grab('b'); TRN.compose(ctx, canvas.width, canvas.height, TRL.a, TRL.b, clip.trans.type, transP); }
      }
      drawSubs(time);
      ctx.filter = 'none';
      ctx.globalAlpha = 1;
      const clip = project.selected;
      const remove = $('ed-output-remove');
      remove.hidden = !editOverlay || !clip?.crop || !at(clip, time);
      if (!remove.hidden) {
        const bounds = outputBounds(clip, time), rect = canvas.getBoundingClientRect();
        const parent = remove.parentElement.getBoundingClientRect();
        remove.style.left = clamp(rect.left - parent.left + (bounds.x + bounds.w) * rect.width / canvas.width - 18, 0, rect.width - 18) + 'px';
        remove.style.top = clamp(rect.top - parent.top + bounds.y * rect.height / canvas.height, 0, rect.height - 18) + 'px';
        drawOutputHandles(bounds);
      }
    }

    function drawSource() {
      const asset = project.selectedAsset;
      const visual = !!asset && asset.kind !== 'audio';
      source.hidden = !visual;
      $('ed-source-help').hidden = !visual || !project.selected?.crop;
      $('ed-source-time-row').hidden = asset?.kind !== 'video';
      if (!visual) return;
      // Use a bounded canvas even when the source image is much larger than the screen.
      const scale = Math.min(1, 1000 / asset.width, 700 / asset.height);
      const width = Math.max(1, Math.round(asset.width * scale)), height = Math.max(1, Math.round(asset.height * scale));
      if (source.width !== width || source.height !== height) {
        source.width = width;
        source.height = height;
      }
      if (asset.kind === 'video' && asset.media.readyState < 2) return;
      srcCtx.drawImage(asset.media, 0, 0, source.width, source.height);
      const r = project.selected?.crop;
      if (r) {
        srcCtx.strokeStyle = '#9cc7ff';
        srcCtx.lineWidth = Math.max(2, source.width / 300);
        const x = r.x * source.width / asset.width, y = r.y * source.height / asset.height;
        const w = r.w * source.width / asset.width, h = r.h * source.height / asset.height;
        srcCtx.strokeRect(x, y, w, h);
        srcCtx.fillStyle = '#9cc7ff';
        const size = Math.max(3, source.width * 0.017);
        for (const [cx, cy] of [[x, y + h / 2], [x + w, y + h / 2], [x + w / 2, y], [x + w / 2, y + h]]) {
          srcCtx.fillRect(cx - size / 2, cy - size / 2, size, size);
        }
      }
    }

    async function stillPreview() {
      const epoch = ++previewEpoch, time = playableTime(project.time);
      const asset = project.selectedAsset;
      const targets = visualClips().filter(clip => at(clip, time)).map(clip => frame(clip.preview, sourceTime(clip, time)));
      if (asset?.kind === 'video') {
        $('ed-source-time').max = asset.length;
        const input = Number($('ed-source-time').value);
        targets.push(frame(asset.media, Math.min(input, asset.length)));
      }
      await Promise.allSettled(targets);
      if (epoch === previewEpoch && dialog.open && !task && !play) {
        drawScene(time, true);
        drawSource();
      }
    }

    function refresh() {
      ensureTracks();
      drawAssets();
      showProperties();
      drawTimeline();
      drawCues();
      syncControls();
      void stillPreview();
      queueWorkspaceSave();
      checkpoint();
    }

    const assetId = asset => { if (!assetIds.has(asset)) assetIds.set(asset, nextAssetId++); return assetIds.get(asset); };
    function captureState() {
      const clips = project.clips.map(clip => {
        const { asset, preview, gamma, renderedAudio, colorFilter, ...props } = clip;
        return { asset, props: structuredClone(props), text: asset.text ? structuredClone(asset.text) : null };
      });
      const key = JSON.stringify([canvas.width, canvas.height, clips.map(c => [assetId(c.asset), c.props, c.text]), project.tracks, project.markers, project.subs?.rev ?? 0, project.bg ?? null]);
      return { clips, key, subs: project.subs, bg: project.bg ? { ...project.bg } : undefined, width: canvas.width, height: canvas.height, selected: project.selected?.id ?? null,
        tracks: structuredClone(project.tracks), markers: [...project.markers] };
    }
    function syncHistoryButtons() {
      const locked = busy();
      if ($('ed-undo')) $('ed-undo').disabled = locked || !undoStack.length;
      if ($('ed-redo')) $('ed-redo').disabled = locked || !redoStack.length;
    }
    function checkpoint() {
      if (restoring) return;
      const state = captureState();
      if (!lastState) lastState = state;
      else if (state.key !== lastState.key) {
        undoStack.push(lastState);
        if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
        redoStack.length = 0;
        lastState = state;
      }
      syncHistoryButtons();
    }
    function applyState(state) {
      restoring = true;
      try {
        const old = new Map(project.clips.map(clip => [clip.id, clip]));
        const selectedId = project.selected?.id;
        project.clips = state.clips.map(({ asset, props, text }) => {
          const p = structuredClone(props), before = old.get(p.id);
          old.delete(p.id);
          if (text) { asset.text = structuredClone(text); drawText(asset); }
          const kind = p.kind ?? asset.kind;
          const clip = { ...p, asset, gamma: before?.gamma ?? null, renderedAudio: null,
            preview: kind === 'video' ? (before?.preview ?? videoElement(asset.url)) : kind === 'audio' ? null : asset.media };
          if (clip.color) applyClipColor(clip);
          return clip;
        });
        for (const clip of old.values()) {
          clip.gamma?.remove();
          if (kindOf(clip) === 'video') disposeMedia(clip.preview);
        }
        project.tracks = structuredClone(state.tracks || []); project.markers = [...(state.markers || [])]; project.subs = state.subs ?? null; project.bg = state.bg ? { ...state.bg } : undefined;
        canvas.width = state.width; canvas.height = state.height;
        $('ed-canvas-w').value = state.width; $('ed-canvas-h').value = state.height;
        project.selected = project.clips.find(clip => clip.id === state.selected) || project.clips.find(clip => clip.id === selectedId) || null;
        if (project.selected) project.selectedAsset = project.selected.asset;
        project.time = clamp(project.time, 0, duration());
        lastState = state;
        refresh();
      } finally { restoring = false; }
      syncHistoryButtons();
    }
    function undo() {
      if (busy() || !undoStack.length) return;
      redoStack.push(lastState);
      applyState(undoStack.pop());
      setStatus('Undone.');
    }
    function redo() {
      if (busy() || !redoStack.length) return;
      undoStack.push(lastState);
      applyState(redoStack.pop());
      setStatus('Redone.');
    }

    function scrubTo(time) {
      if (busy()) return;
      project.time = clamp(time, 0, duration());
      updateTimeDisplay();
      if (project.selected && $('ed-automation').open) showGraphs(project.selected);
      syncControls();
      void stillPreview();
    }

    async function addFiles(files) {
      if (busy() || !files.length) return;
      const controller = imports = new AbortController();
      pendingImports = true;
      syncControls();
      setStatus('Reading media files…');
      const errors = [], added = [];
      try {
        for (const file of files) {
          try {
            const asset = await mediaAsset(file, controller.signal);
            if (controller.signal.aborted) {
              disposeMedia(asset.media);
              URL.revokeObjectURL(asset.url);
              break;
            }
            project.assets.push(asset);
            added.push(asset);
            project.selectedAsset = asset;
            project.selected = null;
          } catch (error) {
            if (controller.signal.aborted) break;
            errors.push(file.name + ' — ' + error.message);
          }
        }
      } finally {
        pendingImports = false;
        imports = null;
        if (!controller.signal.aborted) {
          for (const asset of added) {
            insertClip(asset);
            project.time = endOf(project.selected);
          }
          if (added.length) project.time = project.selected.start;
          if (added.length && !visualClips().length && $('ed-format').value === 'video') $('ed-format').value = 'audio';
          setStatus(errors.length ? errors.join(' ') : added.length === 1 ? 'Added ' + added[0].file.name + '.' : added.length + ' clips added.');
        }
        refresh();
      }
    }

    function insertClip(asset = project.selectedAsset) {
      if (!asset || busy()) return;
      const scale = asset.text?.fit ? 1 : Math.min(canvas.width / (asset.width || canvas.width), canvas.height / (asset.height || canvas.height));
      const w = Math.round((asset.width || canvas.width) * scale), h = Math.round((asset.height || canvas.height) * scale);
      const clip = { id: project.nextId++, asset, start: project.time, in: 0, out: asset.length, volume: 1,
        preview: asset.kind === 'video' ? videoElement(asset.url) : asset.media,
        x: Math.round((canvas.width - w) / 2), y: Math.round((canvas.height - h) / 2), w, h,
        crop: asset.kind !== 'audio' ? { x: 0, y: 0, w: asset.width, h: asset.height } : null,
        color: asset.kind === 'video' || (asset.kind === 'image' && !asset.text) ? { ...COLORS.defaults } : null, stretch: 1, pitch: 0, opacity: 1 };
      project.clips.push(clip);
      selectClip(clip);
      $('ed-source-time').value = 0;
      setStatus('Clip added.');
      refresh();
    }

    function updateField(key, input) {
      const clip = project.selected;
      if (!clip || busy()) return;
      const value = input.valueAsNumber;
      if (!Number.isFinite(value)) { showProperties(); return; }
      if (lockedClip(clip)) { lockNote(); showProperties(); return; }
      const gap = Math.min(0.01, clip.asset.length, clip.out - clip.in);
      if (key === 'in') {
        trimBySource(clip, 'left', clamp(value, 0, clip.out - gap));
        $('ed-source-time').value = clip.in;
      } else if (key === 'out') trimBySource(clip, 'right', clamp(value, clip.in + gap, clip.asset.length));
      // The field shows the timeline length (lengthOf), so the source span divides out the clip's speed.
      else if (key === 'length') clip.out = clip.in + clamp(value, 0.01, 86400) * speedMap(clip).mean / clip.stretch;
      else if (key === 'start') { clip.start = clamp(value, 0, 86400); project.time = clip.start; }
      else if (key === 'fadeIn' || key === 'fadeOut') setFade(clip, key === 'fadeIn' ? 'in' : 'out', value);
      else if (key === 'speed') setStretch(clip, clamp(1 / value, 0.2, 10));
      else if (key === 'rotation') clip.rotation = clamp(value, -360, 360);
      else if (key === 'scale') clip.scale = clamp(value, 1, 400);
      else if (key === 'volume') clip.volume = clamp(value, 0, 8);
      else if (key === 'stretch') setStretch(clip, clamp(value, 20, 1000) / 100);
      else if (key === 'pitch') clip.pitch = clamp(value, -48, 48);
      else if (key.startsWith('crop') && clip.crop) {
        const { width, height } = clip.asset;
        const edge = key.slice(4).toLowerCase();
        const coordinate = edge === 'right' ? width - value : edge === 'bottom' ? height - value : value;
        trimCrop(clip, edge, coordinate);
      } else if (key === 'x' || key === 'y') clip[key] = Math.round(clamp(value, -MAX_SIZE * 2, MAX_SIZE * 2));
      else if (key === 'w' || key === 'h') clip[key] = Math.round(clamp(value, 1, MAX_SIZE * 2));
      refresh();
    }

    function trimCrop(clip, edge, coordinate) {
      const r = clip.crop, { width, height } = clip.asset, value = Math.round(coordinate);
      const right = r.x + r.w, bottom = r.y + r.h;
      if (edge === 'left') { r.x = clamp(value, 0, right - 1); r.w = right - r.x; }
      else if (edge === 'top') { r.y = clamp(value, 0, bottom - 1); r.h = bottom - r.y; }
      else if (edge === 'right') r.w = clamp(value, r.x + 1, width) - r.x;
      else if (edge === 'bottom') r.h = clamp(value, r.y + 1, height) - r.y;
    }

    function editGeometry(clip, key, position, value) {
      const points = clip.curves?.[key];
      if (!points?.length) { clip[key] = value; return; }
      const next = points.filter(point => Math.abs(point.x - position) >= 0.0001);
      next.push({ x: position, y: value });
      next.sort((a, b) => a.x - b.x);
      clip.curves = { ...clip.curves, [key]: next };
    }

    function outputHit(point, bounds, rect) {
      const { x, y, w, h } = bounds;
      const toX = rect.width / canvas.width, toY = rect.height / canvas.height;
      let nearest = null, distance = Infinity;
      for (const handle of outputHandles(bounds)) {
        if (!handle.corner) continue;
        const dx = Math.abs(point.x - handle.x) * toX, dy = Math.abs(point.y - handle.y) * toY;
        if (dx <= 8 && dy <= 8 && dx * dx + dy * dy < distance) {
          nearest = handle.corner;
          distance = dx * dx + dy * dy;
        }
      }
      if (nearest) return { corner: nearest, cursor: nearest === 'nw' || nearest === 'se' ? 'nwse-resize' : 'nesw-resize' };
      const horizontal = point.x >= x && point.x <= x + w;
      const vertical = point.y >= y && point.y <= y + h;
      const sides = [
        ['left', vertical, Math.abs(point.x - x) * toX, 'ew-resize'],
        ['right', vertical, Math.abs(point.x - x - w) * toX, 'ew-resize'],
        ['top', horizontal, Math.abs(point.y - y) * toY, 'ns-resize'],
        ['bottom', horizontal, Math.abs(point.y - y - h) * toY, 'ns-resize'],
      ];
      const edge = sides.filter(side => side[1] && side[2] <= 6).sort((a, b) => a[2] - b[2])[0];
      if (edge) return { edge: edge[0], cursor: edge[3] };
      if (horizontal && vertical) return { cursor: 'move' };
      return null;
    }

    function rebaseCropGeometry(clip, initial, positionKey, sizeKey, shift, ratio) {
      // Apply the same source-region change at every keyframe so the remaining pixels stay in place.
      const position = initial.curves?.[positionKey], size = initial.curves?.[sizeKey];
      clip[positionKey] = initial[positionKey] + shift * initial[sizeKey];
      clip[sizeKey] = initial[sizeKey] * ratio;
      if (shift && (position?.length || size?.length)) {
        const times = new Set([...(position || []).map(p => p.x), ...(size || []).map(p => p.x)]);
        clip.curves = { ...clip.curves, [positionKey]: [...times].sort((a, b) => a - b).map(x => ({ x,
          y: Curves.value(position, x, initial[positionKey]) + shift * Curves.value(size, x, initial[sizeKey]),
        })) };
      }
      if (ratio !== 1 && size?.length) clip.curves = { ...clip.curves, [sizeKey]: size.map(({ x, y }) => ({ x, y: y * ratio })) };
    }

    function dragOutputCrop(drag, dx, dy) {
      const { clip, bounds, initial, edge } = drag, original = initial.crop;
      const horizontal = edge === 'left' || edge === 'right';
      const leading = edge === 'left' || edge === 'top';
      const positionKey = horizontal ? 'x' : 'y', sizeKey = horizontal ? 'w' : 'h';
      const first = original[positionKey], length = original[sizeKey];
      const distance = (horizontal ? dx : dy) * length / bounds[sizeKey];
      clip.crop = { ...original };
      trimCrop(clip, edge, first + (leading ? 0 : length) + distance);
      clip.outputCropped = initial.outputCropped || clip.crop[sizeKey] !== length;
      rebaseCropGeometry(clip, initial, positionKey, sizeKey, (clip.crop[positionKey] - first) / length, clip.crop[sizeKey] / length);
      drawSource();
    }

    function dragOutputCorner(drag, dx, dy) {
      const { clip, bounds, position, corner } = drag;
      const west = corner.includes('w'), north = corner.includes('n');
      const w = clamp(Math.round(bounds.w + (west ? -dx : dx)), 1, MAX_SIZE * 2);
      const h = clamp(Math.round(bounds.h + (north ? -dy : dy)), 1, MAX_SIZE * 2);
      if (dx) {
        editGeometry(clip, 'w', position, w);
        if (west) editGeometry(clip, 'x', position, bounds.x + bounds.w - w);
      }
      if (dy) {
        editGeometry(clip, 'h', position, h);
        if (north) editGeometry(clip, 'y', position, bounds.y + bounds.h - h);
      }
    }

    // Magnetic snapping of the picture area to the thirds and quarters of the frame (output: the project canvas; source: the source picture).
    // Switched off by the Snap checkbox (key N) or by holding Alt. Guides are DOM lines over the canvas, never part of any picture.
    const SNAP_REACH = 8; // CSS pixels
    const snapOn = event => !!$('ed-snap')?.checked && !event?.altKey;
    const snapGuides = { box: null, key: '' };
    function showSnapGuides(target, w, h, hitX = null, hitY = null) {
      const rect = target.getBoundingClientRect();
      if (!snapGuides.box) { snapGuides.box = element('div', { className: 'ed-snapguides', 'aria-hidden': 'true' }); dialog.append(snapGuides.box); }
      const key = [rect.left, rect.top, rect.width, rect.height, w, h, hitX, hitY].join();
      if (key === snapGuides.key) return;
      snapGuides.key = key; snapGuides.box.replaceChildren();
      for (const [vertical, size, hit] of [[true, w, hitX], [false, h, hitY]]) {
        for (const line of HMPEditorSnap.lines(size)) {
          const on = line === hit;
          if (!on && (line === 0 || line === size)) continue;
          const a = element('i', { className: 'ed-snapguide ' + (vertical ? 'v' : 'h') + (on ? ' on' : '') });
          if (vertical) Object.assign(a.style, { left: rect.left + line / w * rect.width + 'px', top: rect.top + 'px', height: rect.height + 'px' });
          else Object.assign(a.style, { top: rect.top + line / h * rect.height + 'px', left: rect.left + 'px', width: rect.width + 'px' });
          snapGuides.box.append(a);
        }
      }
    }
    function hideSnapGuides() { snapGuides.box?.replaceChildren(); snapGuides.key = ''; }
    // Snap one value on one axis of a frame of `size` that is `shown` CSS pixels long; returns { value, line }.
    const snapAxis = (value, size, shown, offsets, on) => on && shown ? HMPEditorSnap.snap(value, size, SNAP_REACH * size / shown, offsets) : { value, line: null };

    function dragArea(target, isSource) {
      let drag = null;
      const point = (event, rect, w, h) => ({ x: (event.clientX - rect.left) / rect.width * w,
        y: (event.clientY - rect.top) / rect.height * h });
      function sourceEdge(p, crop, rect, w, h) {
        const { x, y, w: width, h: height } = crop;
        const sides = [['left', x, y + height / 2], ['right', x + width, y + height / 2],
          ['top', x + width / 2, y], ['bottom', x + width / 2, y + height]];
        return sides.find(([, sx, sy]) =>
          Math.abs(p.x - sx) * rect.width / w <= 8 && Math.abs(p.y - sy) * rect.height / h <= 8)?.[0];
      }
      target.addEventListener('pointerdown', event => {
        let clip = project.selected;
        if (event.button !== 0 || busy()) return;
        const rect = target.getBoundingClientRect();
        if (!isSource) {
          const p = point(event, rect, canvas.width, canvas.height), time = playableTime(project.time);
          if (!clip?.crop || !outputHit(p, outputBounds(clip, time), rect)) {
            const hit = visualClips().slice().reverse().find(candidate => at(candidate, time) &&
              outputHit(p, outputBounds(candidate, time), rect));
            if (hit) { selectClip(hit); clip = hit; refresh(); }
          }
        }
        if (!clip?.crop) return;
        const w = isSource ? clip.asset.width : canvas.width, h = isSource ? clip.asset.height : canvas.height;
        const p = point(event, rect, w, h), time = playableTime(project.time);
        const bounds = outputBounds(clip, time);
        const hit = isSource ? { edge: sourceEdge(p, clip.crop, rect, w, h) } : outputHit(p, bounds, rect);
        if (!hit) return;
        const initial = { x: clip.x, y: clip.y, w: clip.w, h: clip.h, curves: clip.curves,
          crop: { ...clip.crop }, outputCropped: clip.outputCropped };
        drag = { ...hit, clip, p, w, h, bounds, initial, pointer: event.pointerId, position: clamp(fraction(clip, time), 0, 1) };
        if (!isSource) target.style.cursor = hit.cursor;
        target.setPointerCapture(event.pointerId);
      });
      target.addEventListener('pointermove', event => {
        if (busy()) return;
        const rect = target.getBoundingClientRect();
        if (!drag) {
          const clip = project.selected;
          if (!isSource) target.style.cursor = clip?.crop ? outputHit(point(event, rect, canvas.width, canvas.height),
            outputBounds(clip, playableTime(project.time)), rect)?.cursor || '' : '';
          return;
        }
        if (drag.pointer !== event.pointerId) return;
        const { clip, p, w, h, bounds, initial } = drag;
        let current = point(event, rect, w, h);
        const on = snapOn(event);
        let hitX = null, hitY = null;
        if (isSource) {
          if (drag.edge) {
            const horizontal = drag.edge === 'left' || drag.edge === 'right';
            const s = snapAxis(horizontal ? current.x : current.y, horizontal ? w : h, horizontal ? rect.width : rect.height, [0], on);
            if (horizontal) hitX = s.line; else hitY = s.line;
            trimCrop(clip, drag.edge, s.value);
          } else {
            const sx = snapAxis(current.x, w, rect.width, [0], on), sy = snapAxis(current.y, h, rect.height, [0], on);
            hitX = sx.line; hitY = sy.line; current = { x: sx.value, y: sy.value };
            const x = clamp(Math.round(Math.min(p.x, current.x)), 0, w - 1);
            const y = clamp(Math.round(Math.min(p.y, current.y)), 0, h - 1);
            clip.crop = { x, y, w: clamp(Math.round(Math.abs(current.x - p.x)), 1, w - x),
              h: clamp(Math.round(Math.abs(current.y - p.y)), 1, h - y) };
          }
          drawSource();
        } else {
          let dx = current.x - p.x, dy = current.y - p.y;
          Object.assign(clip, { x: initial.x, y: initial.y, w: initial.w, h: initial.h, curves: initial.curves });
          // The edge(s) the pointer is moving, measured on the unrotated box (the same box the handles use).
          const east = drag.edge === 'right' || drag.corner?.includes('e'), west = drag.edge === 'left' || drag.corner?.includes('w');
          const south = drag.edge === 'bottom' || drag.corner?.includes('s'), north = drag.edge === 'top' || drag.corner?.includes('n');
          const moveBox = !drag.edge && !drag.corner;
          const ox = moveBox ? [0, bounds.w / 2, bounds.w] : [0], oy = moveBox ? [0, bounds.h / 2, bounds.h] : [0];
          const baseX = moveBox || west ? bounds.x : bounds.x + bounds.w, baseY = moveBox || north ? bounds.y : bounds.y + bounds.h;
          if (moveBox || east || west) { const s = snapAxis(baseX + dx, canvas.width, rect.width, ox, on); dx = s.value - baseX; hitX = s.line; }
          if (moveBox || south || north) { const s = snapAxis(baseY + dy, canvas.height, rect.height, oy, on); dy = s.value - baseY; hitY = s.line; }
          if (drag.edge) dragOutputCrop(drag, dx, dy);
          else if (drag.corner) dragOutputCorner(drag, dx, dy);
          else {
            if (dx) editGeometry(clip, 'x', drag.position, Math.round(bounds.x + dx));
            if (dy) editGeometry(clip, 'y', drag.position, Math.round(bounds.y + dy));
          }
        }
        showSnapGuides(target, w, h, hitX, hitY);
        drawScene(playableTime(project.time), true);
        showProperties();
      });
      const finish = event => {
        if (drag?.pointer !== event.pointerId) return;
        drag = null;
        hideSnapGuides();
        if (!isSource) target.style.cursor = '';
        checkpoint();
      };
      target.addEventListener('pointerup', finish);
      target.addEventListener('pointercancel', finish);
      target.addEventListener('lostpointercapture', finish);
      if (!isSource) target.addEventListener('pointerleave', () => { if (!drag) target.style.cursor = ''; });
      if (!isSource) {
        // Scrolling over the selected clip scales it around the pointer (aspect ratio kept); edges stick to the thirds and quarters.
        let gesture = null;
        const endGesture = () => { if (!gesture) return; clearTimeout(gesture.timer); gesture = null; hideSnapGuides(); checkpoint(); };
        target.addEventListener('wheel', event => {
          const clip = project.selected;
          if (drag || busy() || !clip?.crop) return;
          const rect = target.getBoundingClientRect();
          const raw = event.deltaY || event.deltaX;
          if (!raw) return;
          const time = playableTime(project.time), at0 = point(event, rect, canvas.width, canvas.height);
          if (!gesture) {
            const b = outputBounds(clip, time);
            if (at0.x < b.x || at0.x > b.x + b.w || at0.y < b.y || at0.y > b.y + b.h || !at(clip, time)) return; // elsewhere: unchanged
            gesture = { clip, b, anchor: at0, scale: 1, position: clamp(fraction(clip, time), 0, 1),
              initial: { x: clip.x, y: clip.y, w: clip.w, h: clip.h, curves: clip.curves } };
          } else if (gesture.clip !== clip) { endGesture(); return; }
          event.preventDefault();
          clearTimeout(gesture.timer); gesture.timer = setTimeout(endGesture, 400);
          const dy = event.deltaMode === 1 ? raw * 16 : raw;
          gesture.scale = clamp(gesture.scale * Math.exp(-dy * (event.ctrlKey || event.shiftKey ? 0.0002 : 0.0008)), 0.02, 50);
          const { b, anchor } = gesture;
          let scale = gesture.scale, hitX = null, hitY = null;
          if (snapOn(event) && rect.width) {
            // Each moving edge is a function of the scale; take the edge nearest to a line (in CSS pixels) and solve for the scale that lands on it.
            let best = null;
            const edges = [[true, b.x, canvas.width, rect.width], [true, b.x + b.w, canvas.width, rect.width],
              [false, b.y, canvas.height, rect.height], [false, b.y + b.h, canvas.height, rect.height]];
            for (const [horizontal, edge, size, shown] of edges) {
              const a = horizontal ? anchor.x : anchor.y, now = a + (edge - a) * scale, arm = edge - a;
              if (Math.abs(arm) < 1e-6) continue;
              const s = HMPEditorSnap.snap(now, size, SNAP_REACH * size / shown, [0]);
              if (s.line === null) continue;
              const gap = Math.abs(s.value - now) * shown / size;
              if (!best || gap < best.gap) best = { gap, scale: (s.value - a) / arm, horizontal, line: s.line };
            }
            if (best && best.scale > 0) { scale = best.scale; if (best.horizontal) hitX = best.line; else hitY = best.line; }
          }
          const w = clamp(Math.round(b.w * scale), 1, MAX_SIZE * 2), h = clamp(Math.round(b.h * scale), 1, MAX_SIZE * 2);
          const x = Math.round(anchor.x - (anchor.x - b.x) * w / b.w), y = Math.round(anchor.y - (anchor.y - b.y) * h / b.h);
          Object.assign(clip, gesture.initial);
          const pos = gesture.position;
          editGeometry(clip, 'w', pos, w); editGeometry(clip, 'h', pos, h); editGeometry(clip, 'x', pos, x); editGeometry(clip, 'y', pos, y);
          showSnapGuides(target, canvas.width, canvas.height, hitX, hitY);
          drawScene(time, true);
          showProperties();
        }, { passive: false });
      }
    }

    function pauseVideoElements() {
      for (const clip of project.clips) if (clip.preview instanceof HTMLVideoElement) clip.preview.pause();
    }

    async function preparePictures(time, signal) {
      await Promise.all(visualClips().filter(clip => kindOf(clip) === 'video').map(clip =>
        frame(clip.preview, at(clip, time) ? sourceTime(clip, time) : clip.in, signal)));
    }

    function runScene({ from, until, clock, zero, signal, editing, onFrame }) {
      signal?.throwIfAborted();
      return new Promise((resolve, reject) => {
        let timer;
        const cancel = () => finish(signal.reason);
        function finish(error) {
          clearInterval(timer);
          signal?.removeEventListener('abort', cancel);
          pauseVideoElements();
          if (error) reject(error); else resolve();
        }
        function tick() {
          try {
            const t = Math.min(until, from + Math.max(0, clock() - zero));
            project.time = t;
            drawScene(Math.min(t, until - 0.0001), editing, true);
            updateTimeDisplay();
            onFrame?.(t);
            if (t >= until) finish();
          } catch (error) { finish(error); }
        }
        signal?.addEventListener('abort', cancel, { once: true });
        timer = setInterval(tick, 1000 / FPS);
        tick();
      });
    }

    async function prepareAudio(signal) {
      const failed = await inspectAudioTracks(project.clips, signal);
      for (const clip of project.clips) await transformAudio(clip, signal);
      return failed;
    }

    async function togglePlayback(opts) {
      const inOut = opts?.inOut === true;
      if (play) { play.abort(abortError()); return; }
      if (busy() || !duration()) return;
      const controller = play = new AbortController();
      ++previewEpoch;
      pauseMainPlayer();
      syncControls();
      setStatus('Preparing preview…');
      const ac = new AudioContext({ sampleRate: RATE });
      try {
        // resume() can stay pending (no audio device, autoplay policy); Pause and Close must still work.
        await Promise.race([ac.resume(), new Promise((_, reject) => {
          if (controller.signal.aborted) reject(controller.signal.reason);
          else controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
        })]);
        const range = validRange(), looping = !!range && !inOut && $('ed-range-loop').checked && range.start < duration();
        const wholeLoop = !looping && !inOut && $('ed-loop-all').checked;
        let from = looping || inOut ? range.start : project.time >= duration() ? 0 : project.time;
        const until = looping || inOut ? Math.min(range.end, duration()) : duration();
        const failed = await prepareAudio(controller.signal);
        do {
          await preparePictures(from, controller.signal);
          const zero = ac.currentTime + 0.04;
          const master = ac.createGain(), splitter = ac.createChannelSplitter(2), live = { master: [ac.createAnalyser(), ac.createAnalyser()], tracks: new Map() };
          master.connect(ac.destination); master.connect(splitter);
          live.master.forEach((an, i) => { an.fftSize = 2048; splitter.connect(an, i); });
          meterState.live = live;
          queueTracks(ac, master, audibleClips(), from, until, zero, live);
          setStatus(failed.length ? 'Audio could not be decoded for ' + failed.join(', ') + '.' : looping ? 'Looping the selection. Press Pause to stop.' : 'Playing preview.');
          await runScene({ from, until, clock: () => ac.currentTime, zero, signal: controller.signal, editing: true, onFrame: updateMeters });
          if (wholeLoop || (looping && !$('ed-loop-all').checked)) from = looping ? range.start : 0;
        } while (((looping && $('ed-range-loop').checked) || (wholeLoop && $('ed-loop-all').checked)) && !controller.signal.aborted);
        setStatus('Preview finished.');
      } catch (error) {
        setStatus(error.name === 'AbortError' ? 'Preview paused.' : error.message);
      } finally {
        await ac.close().catch(() => {});
        clearMeters();
        play = null;
        syncControls();
        void stillPreview();
      }
    }

    function exportSpan() {
      const r = validRange();
      if ($('ed-export-range').checked && r) {
        const to = Math.min(r.end, duration());
        if (to - r.start < 0.001) throw new Error('The selected range is outside the clips on the timeline. Move or clear the selection, or untick "Export only the selection".');
        return { ranged: true, from: r.start, to, samples: Math.round(r.start * RATE) };
      }
      return { ranged: false, from: 0, to: duration(), samples: 0 };
    }

    async function exportWav(sink, signal) {
      const span = exportSpan();
      const frames = span.ranged ? Math.round((span.to - span.from) * RATE) : Math.ceil(duration() * RATE);
      if (frames * 4 > 0xffffffff - 36) throw new Error('This timeline is too long for a single WAV file.');
      if (!audibleClips().some(clip => clip.asset.audioBuffer && hasSound(clip))) throw new Error('There is no decodable audio on the timeline (check that the tracks are not muted).');
      await sink.write(wavHeader(frames));
      const block = 8 * RATE;
      for (let offset = 0; offset < frames; offset += block) {
        signal.throwIfAborted();
        const length = Math.min(block, frames - offset);
        const { buffer, preroll } = await renderAudioBlock(offset + span.samples, length, signal);
        await sink.write(pcm16(buffer, preroll));
        setStatus('Saving WAV… ' + Math.floor(100 * (offset + length) / frames) + '%');
      }
    }

    async function renderAudioBlock(offset, length, signal, clips = audibleClips(), raw = false) {
      signal.throwIfAborted();
      const preroll = clips.some(clip => clip.fx?.reverb || clip.fx?.chorus || clip.fx?.compressor ||
        clip.fx?.bass || clip.fx?.mid || clip.fx?.treble) ? Math.min(offset, 2 * RATE) : 0;
      const context = new OfflineAudioContext(2, length + preroll, RATE);
      if (raw) queueAudio(context, context.destination, clips, (offset - preroll) / RATE, (offset + length) / RATE, 0);
      else queueTracks(context, context.destination, clips, (offset - preroll) / RATE, (offset + length) / RATE, 0);
      const buffer = await context.startRendering();
      signal.throwIfAborted();
      return { buffer, preroll };
    }

    async function exportVideo(sink, signal, onProgress) {
      const exportStart = performance.now();
      const visuals = visualClips();
      if (!visuals.length) throw new Error('Add a video or photo to export a video.');
      const videos = visuals.filter(clip => kindOf(clip) === 'video');
      const hasAudio = audibleClips().some(clip => clip.asset.audioBuffer && hasSound(clip));
      pauseVideoElements();
      const span = exportSpan(), cfg = exportSettings();
      const surface = cfg.w === canvas.width && cfg.h === canvas.height ? canvas : element('canvas', { width: cfg.w, height: cfg.h });
      const scaler = surface === canvas ? null : surface.getContext('2d');
      const started = performance.now();
      await HMPEditorWebM.encode({ sink, canvas: surface, fps: cfg.fps, bitrate: cfg.kbps * 1000, duration: span.to - span.from, signal,
        async draw(localTime) {
          const time = localTime + span.from;
          await Promise.all(videos.filter(clip => at(clip, time)).map(clip => frame(clip.preview, sourceTime(clip, time), signal, 0.000001)));
          signal.throwIfAborted();
          drawScene(time);
          if (scaler) { scaler.imageSmoothingEnabled = true; scaler.imageSmoothingQuality = 'high'; scaler.drawImage(canvas, 0, 0, cfg.w, cfg.h); }
        },
        renderAudio: hasAudio ? async (offset, length) => {
          const { buffer, preroll } = await renderAudioBlock(offset + span.samples, length, signal);
          return [buffer.getChannelData(0).subarray(preroll), buffer.getChannelData(1).subarray(preroll)];
        } : null,
        progress: value => (onProgress ? onProgress(value) : setStatus('Exporting video… ' + Math.floor(100 * value) + '%' + eta(exportStart, value))),
      });
      const units = (span.to - span.from) * cfg.fps * (cfg.w * cfg.h / 1e6);
      if (units > 0.5) { try { localStorage.setItem('hmp-editor-export-v1-speed', String(clamp((performance.now() - started) / 1000 / units, 0.005, 2))); } catch {} }
    }

    // MP4, MKV, GIF and MP3 are made in two steps: the composition is rendered to a temporary WebM/WAV file on disk
    // (the same drawScene frames as the preview), then the Save As converter worker re-encodes it with bounded memory.
    const CONVERT = { mp4: { media: 'video', label: 'MP4 video' }, mkv: { media: 'video', label: 'MKV video' },
      gif: { media: 'video', label: 'GIF animation' }, webp: { media: 'video', label: 'WebP animation' }, apng: { media: 'video', label: 'APNG animation' }, mp3: { media: 'audio', label: 'MP3 audio' } };
    for (const [value, text] of [['mp4', 'Video (MP4)'], ['mkv', 'Video (MKV)'], ['gif', 'Animation (GIF, no sound)'], ['webp', 'Animation (WebP, small, no sound)'], ['apng', 'Animation (APNG, best quality, no sound)'], ['mp3', 'Audio (MP3)']])
      $('ed-format').append(element('option', { value, textContent: text }));
    const eta = (t0, fraction) => {
      if (!(fraction > 0.03)) return '';
      const left = Math.round((performance.now() - t0) / 1000 * (1 - fraction) / fraction);
      return ' (about ' + (left >= 90 ? Math.round(left / 60) + ' min' : left + ' s') + ' left)';
    };
    async function exportConverted(kind, signal) {
      const spec = CONVERT[kind];
      if (!globalThis.hmpConvertForEditor) throw new Error('The converter is not available in this page.');
      if (spec.media === 'video' && !visualClips().length) throw new Error('This timeline has only sound. Choose an audio format, or add a video or photo.');
      if (spec.media === 'audio' && !audibleClips().some(hasSound)) throw new Error('All sound on the timeline is muted or at zero volume.');
      const video = spec.media === 'video', t0 = performance.now();
      const temp = await C.createSink({ suggestedName: 'edit-temp.' + (video ? 'webm' : 'wav'), mime: video ? 'video/webm' : 'audio/wav',
        ext: video ? 'webm' : 'wav', skipPicker: true, deferDownload: true, requireStreaming: true, onWarn: setStatus });
      let rendered = null;
      try {
        const failed = await prepareAudio(signal);
        if (failed.length && !video) throw new Error('Audio could not be decoded for ' + failed.join(', ') + '.');
        if (video) await exportVideo(temp, signal, p => setStatus('Rendering the picture… ' + Math.floor(100 * p / 2) + '%' + eta(t0, p / 2)));
        else await exportWav(temp, signal);
        signal.throwIfAborted();
        rendered = await temp.finish();
        const t1 = performance.now();
        setStatus('Converting to ' + kind.toUpperCase() + '…');
        const blob = await globalThis.hmpConvertForEditor(rendered.file, spec.media, kind, signal, event => {
          if (event.stage) setStatus(event.stage);
          else if (typeof event.progress === 'number') setStatus('Converting to ' + kind.toUpperCase() + '… ' + Math.floor(50 + 50 * event.progress) + '%' + eta(t1, event.progress));
        }, video ? { kbps: exportSettings().kbps } : undefined);
        signal.throwIfAborted();
        const file = await C.saveBlob(blob, 'media-edit-' + stamp() + '.' + kind, kind, spec.label);
        setStatus(file ? 'Saved ' + file.name + ' (' + C.fmtSize(file.size) + ').' : 'Save cancelled.');
      } catch (error) {
        await temp.abort().catch(() => {});
        throw error;
      } finally { Promise.resolve(rendered?.cleanup?.()).catch(() => {}); }
    }

    async function save() {
      if (busy() || !project.clips.length) return;
      if (project.clips.some(clip => clip.asset.missing)) { showRelink(); setStatus('Some files can\u2019t be found yet. Locate them or remove those clips, then export again.'); return; }
      const kind = $('ed-format').value;
      const controller = task = new AbortController(), signal = controller.signal;
      let sink;
      const time = project.time;
      ++previewEpoch;
      syncControls();
      setStatus('Preparing export…');
      try {
        if (kind === 'photo') {
          const t = playableTime(time);
          await preparePictures(t, signal);
          if (!visualClips().some(clip => at(clip, t))) throw new Error('Move the playhead to a visible frame.');
          drawScene(t);
          const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          if (!png) throw new Error('The picture could not be encoded.');
          signal.throwIfAborted();
          const file = await C.saveBlob(png, 'media-edit-' + stamp() + '.png', 'png', 'PNG image');
          setStatus(file ? 'Saved ' + file.name : 'Save cancelled.');
        } else {
          if (CONVERT[kind]) { await exportConverted(kind, signal); return; }
          // Check the cheap conditions before the save dialog opens, so the user never picks a file for nothing.
          if (kind === 'video' && !visualClips().length) throw new Error('This timeline has only sound. Choose "Audio (WAV)" under Save as, or add a video or photo.');
          if (kind === 'audio' && !audibleClips().some(hasSound)) throw new Error('All sound on the timeline is muted or at zero volume.');
          const mime = kind === 'audio' ? 'audio/wav' : 'video/webm';
          const ext = kind === 'audio' ? 'wav' : 'webm';
          sink = await C.createSink({ suggestedName: 'media-edit-' + stamp() + '.' + ext, mime, ext,
            description: kind === 'audio' ? 'WAV audio' : 'Edited video', onWarn: setStatus });
          const failed = await prepareAudio(signal);
          if (failed.length) throw new Error('Audio could not be decoded for ' + failed.join(', ') + '. Use Mute under Audio effects to export without it.');
          if (kind === 'audio') await exportWav(sink, signal);
          else await exportVideo(sink, signal);
          signal.throwIfAborted();
          const file = await sink.finish();
          sink = null;
          setStatus('Saved ' + file.name + ' (' + C.fmtSize(file.size) + ').');
        }
      } catch (error) {
        if (sink) await sink.abort().catch(() => {});
        setStatus(error.name === 'AbortError' ? 'Export cancelled.' : error.message);
      } finally {
        task = null;
        project.time = time;
        updateTimeDisplay();
        syncControls();
        void stillPreview();
      }
    }

    { const empty = globalThis.HmpEmptyState?.make({ hint: 'Nothing on the timeline yet. Add a video, sound or picture to begin editing.', accept: $('ed-files').accept, onFiles: files => void addFiles(files), onOpen: () => $('ed-files').click() });
      if (empty) $('ed-empty').replaceChildren(empty); else $('ed-empty').textContent = 'Add a file to begin editing.'; }
    $('ed-files').onchange = event => {
      const files = [...event.target.files];
      event.target.value = '';
      void addFiles(files);
    };
    $('ed-project-save').onclick = () => saveProjectFile().catch(error => {
      setStatus(error.name === 'AbortError' ? 'Workspace save cancelled; the editor is still open.' : 'Workspace save failed: ' + error.message);
    });
    $('ed-project-open').onclick = () => $('ed-project-file').click();
    $('ed-project-file').onchange = event => {
      const file = event.target.files?.[0]; event.target.value = '';
      if (file) {
        pendingImports = true; syncControls(); setStatus('Opening workspace…');
        void readProjectFile(file).catch(error => setStatus('Workspace open failed; current edits are unchanged. ' + error.message))
          .finally(() => { pendingImports = false; syncControls(); });
      }
    };
    $('ed-close').onclick = () => { void globalThis.hmpTools?.close?.('media-editor'); };
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      void globalThis.hmpTools?.close?.('media-editor');
    });
    dialog.addEventListener('input', event => {
      if (event.target.id !== 'ed-files' && event.target.id !== 'ed-project-file') queueWorkspaceSave();
    });
    dialog.addEventListener('change', event => {
      if (event.target.id !== 'ed-files' && event.target.id !== 'ed-project-file') queueWorkspaceSave();
      if (event.target.id !== 'ed-files' && event.target.id !== 'ed-project-file') checkpoint();
    });
    $('ed-time').oninput = event => scrubTo(Number(event.target.value));
    $('ed-source-time').oninput = () => { if (!busy()) void stillPreview(); };
    $('ed-play').onclick = togglePlayback;
    if ($('ed-undo')) $('ed-undo').onclick = undo;
    if ($('ed-redo')) $('ed-redo').onclick = redo;
    $('ed-export').onclick = save;
    $('ed-cancel').onclick = () => task?.abort(abortError());
    function removeClip(ripple) {
      const clip = project.selected;
      if (!clip || busy()) return;
      if (lockedClip(clip)) { lockNote(); return; }
      const end = endOf(clip);
      // Linked clips (a picture and its sound) go together.
      const mates = linkedOf(clip).filter(other => !lockedClip(other));
      project.clips.splice(project.clips.indexOf(clip), 1);
      for (const mate of mates) project.clips.splice(project.clips.indexOf(mate), 1);
      for (const mate of mates) { mate.gamma?.remove(); if (kindOf(mate) === 'video') disposeMedia(mate.preview); }
      if (ripple) {
        // Close only the gap exposed by this deletion, across all lanes.
        const before = project.clips.filter(other => other.start < end);
        const edge = Math.min(end, Math.max(clip.start, ...before.map(endOf)));
        if (edge < end) for (const other of project.clips) if (other.start >= end - 1e-7) other.start -= end - edge;
        project.time = edge;
      }
      clip.gamma?.remove();
      if (kindOf(clip) === 'video') disposeMedia(clip.preview);
      project.selected = null;
      project.time = Math.min(project.time, duration());
      refresh();
    }

    // ---- Range operations, reverse, gain, normalize ----
    const EPS = 0.0005, round6 = value => Math.round(value * 1e6) / 1e6;
    let copiedGroup = null;
    const overlapping = r => project.clips.filter(c => !lockedClip(c) && c.start < r.end - EPS && endOf(c) > r.start + EPS);
    const innerClips = r => project.clips.filter(c => !lockedClip(c) && c.start >= r.start - EPS && endOf(c) <= r.end + EPS);
    const currentDb = clip => clip.gainDb === undefined ? 0 : clip.gainDb === null ? -Infinity : clip.gainDb;

    function splitClipAt(clip, time) {
      if (time - clip.start < EPS || endOf(clip) - time < EPS) return null;
      const part = fraction(clip, time);
      const right = { ...clip, id: project.nextId++, gamma: null, crop: clip.crop && { ...clip.crop },
        color: clip.color && { ...clip.color }, preview: kindOf(clip) === 'video' ? videoElement(clip.asset.url) : clip.preview };
      if (clip.asset.text) {
        right.asset = { ...clip.asset, text: { ...clip.asset.text }, media: element('canvas', { width: clip.asset.width, height: clip.asset.height }) };
        right.preview = right.asset.media;
        drawText(right.asset);
      }
      delete right.trans;
      setClipSection(right, clip, part, 1);
      setClipSection(clip, { ...clip }, 0, part);
      if (clip.link) {
        const key = clip.link + '|' + round6(time);
        if (!splitLinks.has(key)) splitLinks.set(key, newLink());
        right.link = splitLinks.get(key);
      }
      // Splitting just the picture leaves the separated audio as an independent clip.
      delete clip.detachedAudioId;
      delete right.detachedAudioId;
      project.clips.splice(project.clips.indexOf(clip) + 1, 0, right);
      if (right.color) applyClipColor(right);
      return right;
    }
    function splitAtRange(r) {
      for (const time of [r.start, r.end]) for (const clip of [...project.clips]) if (!lockedClip(clip)) splitClipAt(clip, time);
    }
    function getScope(allowAll = false) {
      const r = validRange();
      if (r) return { range: r, from: r.start, to: r.end, clips: overlapping(r) };
      const clip = project.selected;
      if (clip) {
        const twin = alignedDetachedAudio(clip);
        return { range: null, from: clip.start, to: endOf(clip), clips: twin ? [clip, twin] : [clip] };
      }
      if (allowAll && project.clips.length) return { range: null, from: 0, to: duration(), clips: [...project.clips] };
      setStatus('Select a clip, or select a time range on the ruler first.');
      return null;
    }
    // Clips the operation changes; a range first splits the clips at its two edges.
    function scopeTargets(scope) {
      if (!scope.range) return scope.clips;
      splitAtRange(scope.range);
      return innerClips(scope.range);
    }
    function removeClips(list) {
      for (const clip of list) {
        project.clips.splice(project.clips.indexOf(clip), 1);
        clip.gamma?.remove();
        if (kindOf(clip) === 'video') disposeMedia(clip.preview);
      }
      if (list.includes(project.selected)) project.selected = null;
    }
    function deleteRange(ripple) {
      const r = validRange();
      if (!r || busy()) { if (!r) setStatus('Select a time range first.'); return false; }
      if (!overlapping(r).length) { setStatus('There is nothing in that range to delete.'); return false; }
      splitAtRange(r);
      removeClips(innerClips(r));
      if (ripple) {
        const span = r.end - r.start;
        for (const clip of project.clips) if (clip.start >= r.end - EPS) clip.start = round6(clip.start - span);
        project.time = r.start;
        project.range = null;
      }
      project.time = Math.min(project.time, duration());
      setStatus(ripple ? 'Deleted the selection and closed the gap.' : 'Deleted the selection (the gap stays).');
      refresh();
      return true;
    }
    function cloneClipData(clip) {
      return { ...clip, imageFx: clip.imageFx && { ...clip.imageFx }, crop: clip.crop && { ...clip.crop }, color: clip.color && { ...clip.color },
        fx: clip.fx && structuredClone(clip.fx), fade: clip.fade && { ...clip.fade },
        curves: clip.curves && Object.fromEntries(Object.entries(clip.curves).map(([key, points]) => [key, points.map(point => ({ ...point }))])),
        gamma: null, renderedAudio: null, preview: kindOf(clip) === 'video' ? null : clip.preview };
    }
    function copyRange() {
      const r = validRange();
      if (!r) { setStatus('Select a time range first.'); return false; }
      const parts = overlapping(r).map(clip => {
        const piece = cloneClipData(clip), length = lengthOf(clip);
        setClipSection(piece, clip, Math.max(0, (r.start - clip.start) / length), Math.min(1, (r.end - clip.start) / length));
        piece.start = round6(piece.start - r.start);
        delete piece.detachedAudioId;
        return piece;
      });
      if (!parts.length) { setStatus('There is nothing in that range to copy.'); return false; }
      copiedGroup = { length: r.end - r.start, clips: parts };
      copiedClip = null;
      setStatus('Copied ' + T.formatTime(r.end - r.start) + ' of the timeline. Move the playhead and choose Paste.');
      syncRangeButtons();
      return true;
    }
    function cutRange() { if (copyRange()) deleteRange(true); }
    function pasteGroup() {
      if (!copiedGroup || busy()) return;
      const base = project.time;
      const pasteLinks = new Map();
      const created = copiedGroup.clips.map(source => {
        const clip = { ...cloneClipData(source), id: project.nextId++, start: round6(base + source.start),
          link: source.link ? (pasteLinks.get(source.link) || pasteLinks.set(source.link, newLink()).get(source.link)) : undefined,
          preview: kindOf(source) === 'video' ? videoElement(source.asset.url) : source.preview };
        if (source.asset.text) {
          clip.asset = { ...source.asset, text: { ...source.asset.text }, media: element('canvas', { width: source.asset.width, height: source.asset.height }) };
          clip.preview = clip.asset.media;
          drawText(clip.asset);
        }
        if (clip.color) applyClipColor(clip);
        project.clips.push(clip);
        return clip;
      });
      selectClip(created[0]);
      project.selectedAsset = created[0].asset;
      setRange(base, base + copiedGroup.length);
      setStatus('Pasted at the playhead.');
      refresh();
    }
    $('ed-range-split').onclick = () => {
      const r = validRange();
      if (!r || busy()) return;
      splitAtRange(r);
      setStatus('Split the clips at the start and end of the selection.');
      refresh();
    };

    function mirrorFade(clip, a, b, newStart) {
      if (!clip.fade) return;
      const fade = clip.fade, length = fade.length ?? lengthOf(clip);
      const origin = clip.start - (fade.offset || 0);
      const mirroredOrigin = a + b - (origin + length);
      clip.fade = { in: fade.out || 0, out: fade.in || 0, offset: round6(newStart - mirroredOrigin), length };
    }
    function reverseScope() {
      if (busy()) return;
      const scope = getScope();
      if (!scope) return;
      const targets = scopeTargets(scope);
      if (!targets.length) { setStatus('There is nothing in that range to reverse.'); return; }
      const a = scope.from, b = scope.to;
      for (const clip of targets) {
        const newStart = round6(a + b - endOf(clip));
        mirrorFade(clip, a, b, newStart);
        if (clip.curves) clip.curves = Object.fromEntries(Object.entries(clip.curves).map(([key, points]) => [key,
          key === 'speed' || key === 'pitch' ? points : points.map(point => ({ x: 1 - point.x, y: point.y })).reverse()]));
        if (kindOf(clip) !== 'image') clip.reverse = !clip.reverse;
        clip.start = newStart;
      }
      project.time = a;
      setStatus(scope.range ? 'Reversed the selection (sound and picture, and the order of the clips inside it).' : 'Reversed the clip.');
      refresh();
    }

    function applyGain() {
      if (busy()) return;
      const db = T.parseDb($('ed-gain-text').value);
      if (Number.isNaN(db)) { setStatus('Type a gain such as -6, +3 or -inf (silence). The range is -60 to +24 dB.'); syncRangeButtons(); return; }
      const scope = getScope();
      if (!scope) return;
      const targets = scopeTargets(scope).filter(clip => kindOf(clip) !== 'image');
      if (!targets.length) { setStatus('There is no sound in that part.'); return; }
      for (const clip of targets) { if (db === 0) delete clip.gainDb; else clip.gainDb = db; }
      setStatus('Gain set to ' + T.formatDb(db) + (Number.isFinite(db) ? '.' : ' (silent).'));
      refresh();
    }
    function applyFades() {
      if (busy()) return;
      const fadeIn = Math.max(0, $('ed-fade-in').valueAsNumber || 0), fadeOut = Math.max(0, $('ed-fade-out').valueAsNumber || 0);
      const scope = getScope();
      if (!scope) return;
      const targets = scopeTargets(scope);
      if (!targets.length) { setStatus('There is nothing in that range to fade.'); return; }
      const length = scope.to - scope.from;
      for (const clip of targets) clip.fade = { in: Math.min(fadeIn, length), out: Math.min(fadeOut, length), offset: round6(clip.start - scope.from), length };
      setStatus('Fades applied over ' + T.formatTime(length) + '.');
      refresh();
    }
    function applySpeed() {
      if (busy()) return;
      const speed = $('ed-speed-factor').valueAsNumber;
      if (!(speed >= 0.1 && speed <= 5)) { setStatus('Speed must be between 0.1 and 5 (2 means twice as fast).'); return; }
      const scope = getScope();
      if (!scope) return;
      const factor = 1 / speed, a = scope.from, b = scope.to;
      const clips = scope.range ? overlapping(scope.range) : scope.clips;
      if (clips.some(clip => clip.stretch * factor < 0.2 || clip.stretch * factor > 10)) {
        setStatus('That speed is outside what a clip can do (5 times faster to 5 times slower).'); return;
      }
      const targets = scopeTargets(scope);
      if (!targets.length) { setStatus('There is nothing in that range to change.'); return; }
      const ripple = (factor - 1) * (b - a);
      for (const clip of project.clips) if (!targets.includes(clip) && clip.start >= b - EPS) clip.start = round6(clip.start + ripple);
      for (const clip of targets) {
        clip.start = round6(a + (clip.start - a) * factor);
        setStretch(clip, clip.stretch * factor);
        clip.renderedAudio = null;
      }
      if (scope.range) setRange(a, a + (b - a) * factor);
      setStatus('Speed set to ' + speed + '× for the selection.');
      refresh();
    }

    async function measureMix(clips, from, to, signal) {
      const meter = new T.LoudnessMeter(2, RATE);
      const first = Math.round(from * RATE), total = Math.max(0, Math.round((to - from) * RATE)), block = 8 * RATE;
      for (let done = 0; done < total; done += block) {
        const count = Math.min(block, total - done);
        const { buffer, preroll } = await renderAudioBlock(first + done, count, signal, clips, true);
        meter.push([buffer.getChannelData(0), buffer.getChannelData(1)], preroll, preroll + count);
        setStatus('Measuring… ' + Math.floor(100 * (done + count) / total) + '%');
      }
      return meter;
    }
    async function normalizeScope() {
      if (busy()) return;
      const mode = $('ed-norm-mode').value, target = parseFloat($('ed-norm-target').value);
      const [low, high, unit] = mode === 'peak' ? [-60, 0, 'dBFS'] : [-70, 0, 'LUFS'];
      if (!Number.isFinite(target) || target < low || target > high) {
        setStatus('Type a target between ' + low + ' and ' + high + ' ' + unit + (mode === 'peak' ? ' (for example -1).' : ' (for example -16).')); return;
      }
      const scope = getScope(true);
      if (!scope) return;
      const analysed = scope.clips.filter(hasSound);
      if (!analysed.length) { setStatus('There is no sound in that part to normalize.'); return; }
      const controller = task = new AbortController(), signal = controller.signal;
      ++previewEpoch;
      syncControls();
      setStatus('Measuring…');
      try {
        const failed = await prepareAudio(signal);
        if (failed.length) throw new Error('Audio could not be decoded for ' + failed.join(', ') + '.');
        const meter = await measureMix(analysed, scope.from, Math.min(scope.to, duration()), signal);
        signal.throwIfAborted();
        const measured = mode === 'peak' ? meter.peakDb() : meter.integrated();
        if (!Number.isFinite(measured)) throw new Error(mode === 'peak' ? 'That part is silent, so there is nothing to normalize.'
          : 'That part is too quiet to measure loudness. Try Peak mode instead.');
        const delta = target - measured;
        task = null;
        const targets = scopeTargets(scope).filter(clip => kindOf(clip) !== 'image');
        let limited = false;
        for (const clip of targets) {
          const now = currentDb(clip);
          if (now === -Infinity) continue;
          let next = now + delta;
          if (next > T.MAX_DB) { next = T.MAX_DB; limited = true; }
          next = Math.max(T.MIN_DB, next);
          if (Math.abs(next) < 1e-9) delete clip.gainDb; else clip.gainDb = next;
        }
        const over = mode === 'loudness' && meter.peakDb() + delta > 0;
        setStatus('Measured ' + measured.toFixed(2) + ' ' + unit + ' (' + (mode === 'peak' ? 'peak' : 'integrated loudness') + '); gain changed by ' +
          (delta >= 0 ? '+' : '−') + Math.abs(delta).toFixed(2) + ' dB.' + (limited ? ' The gain limit of +24 dB was reached.' : '') +
          (over ? ' The loudest peaks now go over 0 dB and will be clipped; choose a lower target or use Peak mode.' : ''));
        refresh();
      } catch (error) {
        setStatus(error.name === 'AbortError' ? 'Normalize cancelled. Nothing was changed.' : error.message);
      } finally { task = null; syncControls(); }
    }

    // Keep the arrow-key/shortcut and button wiring for the range tools in one place.
    $('ed-range-cut').onclick = cutRange;
    $('ed-range-copy').onclick = copyRange;
    $('ed-range-paste').onclick = () => { if (copiedGroup) pasteGroup(); else pasteClip(); };
    $('ed-range-delete').onclick = () => deleteRange(false);
    $('ed-range-ripple').onclick = () => deleteRange(true);
    $('ed-range-clear').onclick = clearRange;
    $('ed-range-clip').onclick = () => { const clip = project.selected; if (clip) { setRange(clip.start, endOf(clip)); rangeAnchor = clip.start; } };
    $('ed-range-all').onclick = () => { setRange(0, duration()); rangeAnchor = 0; };
    $('ed-range-from-playhead').onclick = () => setRange(project.time, validRange()?.end ?? Math.max(duration(), project.time + 1));
    $('ed-range-to-playhead').onclick = () => setRange(validRange()?.start ?? 0, project.time);
    const applyRangeInputs = () => {
      const texts = [$('ed-range-start').value.trim(), $('ed-range-end').value.trim()];
      if (!texts[0] && !texts[1]) { clearRange(); return; }
      const a = texts[0] ? T.parseTime(texts[0]) : 0, b = texts[1] ? T.parseTime(texts[1]) : duration();
      if (Number.isNaN(a) || Number.isNaN(b)) { setStatus('Type times like 1:23.456, 83.5 or 1m30s.'); drawRange(); return; }
      if (a > b) setStatus('Start and end were swapped so the start is first.');
      setRange(a, b);
      rangeAnchor = project.range ? project.range.start : null;
    };
    $('ed-range-start').onchange = $('ed-range-end').onchange = applyRangeInputs;
    $('ed-reverse').onclick = reverseScope;
    $('ed-gain-apply').onclick = applyGain;
    $('ed-gain-text').onchange = applyGain;
    $('ed-gain-slider').oninput = () => { const v = Number($('ed-gain-slider').value); $('ed-gain-text').value = v <= -61 ? '-inf' : String(v); };
    $('ed-gain-slider').onchange = applyGain;
    $('ed-fade-apply').onclick = applyFades;
    $('ed-speed-apply').onclick = applySpeed;
    $('ed-normalize').onclick = normalizeScope;
    $('ed-norm-mode').onchange = () => { $('ed-norm-target').value = $('ed-norm-mode').value === 'peak' ? '-1' : '-16'; };
    $('ed-zoom-in').onclick = () => zoomBy(1.5);
    $('ed-zoom-out').onclick = () => zoomBy(1 / 1.5);
    $('ed-zoom-fit').onclick = zoomFit;
    $('ed-zoom-sel').onclick = zoomToSelection;
    $('ed-zoom').oninput = () => {
      const scale = tl.scale, low = fitPps(scale), high = maxPps(scale);
      setZoom(low * Math.pow(high / low, Number($('ed-zoom').value) / 1000), ...zoomAnchor());
    };
    timelineEl.addEventListener('wheel', event => {
      if (!(event.ctrlKey || event.metaKey) || !project.clips.length) return;
      event.preventDefault();
      const rect = timelineEl.getBoundingClientRect();
      const x = clamp(event.clientX - rect.left - LABEL_W - GAP_W, 0, trackViewWidth());
      const dy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      zoomBy(clamp(Math.pow(1.002, -dy), 0.5, 2), [(timelineEl.scrollLeft + x) / tl.pps, x]);
    }, { passive: false });
    { // pinch-zoom with two fingers (touch): the time under the middle of the fingers stays put
      const fingers = new Map(); let pinch = null;
      const mid = () => { const [a, b] = [...fingers.values()]; return [(a.x + b.x) / 2, Math.abs(a.x - b.x) || 1]; };
      const viewX = x => clamp(x - timelineEl.getBoundingClientRect().left - LABEL_W - GAP_W, 0, trackViewWidth());
      timelineEl.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'touch') return;
        fingers.set(e.pointerId, { x: e.clientX });
        if (fingers.size === 2 && project.clips.length) { const [m, d] = mid(), vx = viewX(m); pinch = { d, pps: tl.pps, time: (timelineEl.scrollLeft + vx) / tl.pps }; }
      }, true);
      timelineEl.addEventListener('pointermove', e => {
        if (!fingers.has(e.pointerId)) return;
        fingers.get(e.pointerId).x = e.clientX;
        if (pinch && fingers.size === 2) { const [m, d] = mid(); setZoom(pinch.pps * d / pinch.d, pinch.time, viewX(m)); }
      }, true);
      const lift = e => { fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; };
      timelineEl.addEventListener('pointerup', lift, true); timelineEl.addEventListener('pointercancel', lift, true);
      timelineEl.addEventListener('touchmove', e => { if (e.touches.length === 2) e.preventDefault(); }, { passive: false });
    }
    timelineEl.addEventListener('scroll', () => {
      if (tl.raf) return;
      tl.raf = requestAnimationFrame(() => { tl.raf = 0; drawRuler(); renderRows(false); });
    });
    timelineEl.tabIndex = 0;
    timelineEl.setAttribute('role', 'group');
    timelineEl.setAttribute('aria-label', 'Timeline. Left and right arrows move the playhead, with Shift they select a range. Plus and minus zoom. I and O mark the selection start and end.');
    timelineEl.addEventListener('keydown', event => {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || target?.isContentEditable) return;
      const mod = event.ctrlKey || event.metaKey, key = event.key;
      if (mod && key.toLowerCase() === 'a') {
        if (busy()) return;
        event.preventDefault(); setRange(0, duration()); rangeAnchor = 0; return;
      }
      if (mod && !['ArrowLeft', 'ArrowRight'].includes(key)) return;
      const move = time => {
        if (busy()) return;
        const t = clamp(time, 0, Math.max(duration(), 0));
        if (event.shiftKey) { rangeAnchor ??= project.time; setRange(rangeAnchor, t); }
        else rangeAnchor = t;
        scrubTo(t);
      };
      const step = event.ctrlKey || event.metaKey ? 1 : event.altKey ? 1 / FPS : 0.1; // Alt = one frame
      if (key === 'ArrowLeft' || key === 'ArrowRight') { event.preventDefault(); move(project.time + (key === 'ArrowLeft' ? -step : step)); }
      else if (key === 'Home') { event.preventDefault(); move(0); }
      else if (key === 'End') { event.preventDefault(); move(duration()); }
      else if (key === '+' || key === '=') { event.preventDefault(); zoomBy(1.5); }
      else if (key === '-' || key === '_') { event.preventDefault(); zoomBy(1 / 1.5); }
      else if (key === '0') { event.preventDefault(); zoomFit(); }
      else if (key.toLowerCase() === 'z' && !event.altKey) { event.preventDefault(); zoomToSelection(); }
      else if (key.toLowerCase() === 'i' && !busy()) { event.preventDefault(); setRange(project.time, validRange()?.end ?? Math.max(duration(), project.time + 1)); }
      else if (key.toLowerCase() === 'o' && !busy()) { event.preventDefault(); setRange(validRange()?.start ?? 0, project.time); }
      else if (key === 'Escape' && validRange()) { event.preventDefault(); clearRange(); }
      else if ((key === 'Delete' || key === 'Backspace') && validRange() && !busy()) { event.preventDefault(); deleteRange(event.shiftKey); }
      else if ((key === 'Delete' || key === 'Backspace') && project.selected && !busy()) { event.preventDefault(); removeClip(event.shiftKey); }
    });
    if (globalThis.ResizeObserver) {
      let lastWidth = 0;
      new ResizeObserver(() => {
        const width = timelineEl.clientWidth;
        if (width && width !== lastWidth && dialog.open) { lastWidth = width; drawTimeline(); }
      }).observe(timelineEl);
    }

    let copiedClip = null;
    function copyClip(clip) {
      if (!clip) return;
      copiedGroup = null;
      copiedClip = { ...clip,
        imageFx: clip.imageFx && { ...clip.imageFx }, crop: clip.crop && { ...clip.crop }, color: clip.color && { ...clip.color },
        fx: clip.fx && structuredClone(clip.fx), fade: clip.fade && { ...clip.fade },
        curves: clip.curves && Object.fromEntries(Object.entries(clip.curves).map(([key, points]) =>
          [key, points.map(point => ({ ...point }))])),
        gamma: null, preview: kindOf(clip) === 'video' ? null : clip.preview };
    }
    function pasteClip() {
      if (copiedGroup) { pasteGroup(); return; }
      if (!copiedClip || busy()) return;
      const sourceClip = copiedClip;
      const clip = { ...sourceClip, id: project.nextId++, start: milliseconds(project.time), gamma: null,
        imageFx: sourceClip.imageFx && { ...sourceClip.imageFx }, crop: sourceClip.crop && { ...sourceClip.crop }, color: sourceClip.color && { ...sourceClip.color },
        fx: sourceClip.fx && structuredClone(sourceClip.fx), fade: sourceClip.fade && { ...sourceClip.fade },
        curves: sourceClip.curves && Object.fromEntries(Object.entries(sourceClip.curves).map(([key, points]) =>
          [key, points.map(point => ({ ...point }))])), renderedAudio: null,
        preview: kindOf(sourceClip) === 'video' ? videoElement(sourceClip.asset.url) : sourceClip.preview };
      if (sourceClip.asset.text) {
        clip.asset = { ...sourceClip.asset, text: { ...sourceClip.asset.text },
          media: element('canvas', { width: sourceClip.asset.width, height: sourceClip.asset.height }) };
        clip.preview = clip.asset.media;
        drawText(clip.asset);
      }
      if (clip.color) applyClipColor(clip);
      delete clip.detachedAudioId;
      delete clip.link;
      delete clip.track;
      project.clips.push(clip);
      selectClip(clip);
      project.selectedAsset = clip.asset;
      refresh();
    }
    dialog.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) && event.key.toLowerCase() !== 'x') return;
      const target = event.target;
      // Only text-like fields keep their own Ctrl+Z; sliders, checkboxes and buttons let the editor undo.
      const textLike = target?.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'color', 'file'].includes(target.type);
      if (target?.isContentEditable || textLike || /^(TEXTAREA|SELECT)$/.test(target?.tagName || '')) return;
      if (!(event.ctrlKey || event.metaKey) && target?.tagName === 'INPUT') return;
      const lower = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (lower === 'z' || lower === 'y')) {
        event.preventDefault();
        if (lower === 'y' || event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
        if (validRange()) { event.preventDefault(); copyRange(); }
        else if (project.selected) { event.preventDefault(); copyClip(project.selected); }
      } else if ((event.ctrlKey || event.metaKey) && lower === 'x') {
        if (validRange() && !busy()) { event.preventDefault(); cutRange(); }
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
        event.preventDefault(); pasteClip();
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'x') {
        if (project.selected && !busy()) { event.preventDefault(); removeClip(false); }
      }
    });

    // Keys still work after a mouse click left the focus on the page body (a button that became disabled drops focus):
    // forward them to the dialog's own handlers. Escape and other keys with a native meaning are left to the page.
    document.addEventListener('keydown', event => {
      if (!dialog.open || event.__edForwarded || dialog.contains(event.target) || event.isComposing) return;
      const t = event.target;
      if (t && t !== document.body && t !== document.documentElement && t !== document) return;
      const open = document.querySelectorAll('dialog[open]');
      if (open[open.length - 1] !== dialog || ['Escape', 'Tab', 'Enter', ' '].includes(event.key)) return;
      const copy = new KeyboardEvent('keydown', { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, bubbles: true, cancelable: true });
      copy.__edForwarded = true;
      dialog.dispatchEvent(copy);
      if (copy.defaultPrevented) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);

    // ================= Wave 2: tracks, clip operations, fades, keyframes, titles and subtitles =================
    const splitLinks = new Map();
    function cloneClip(source) {
      const clip = { ...source, id: project.nextId++, gamma: null, renderedAudio: null,
        imageFx: source.imageFx && { ...source.imageFx }, crop: source.crop && { ...source.crop }, color: source.color && { ...source.color },
        fx: source.fx && structuredClone(source.fx), fade: source.fade && { ...source.fade },
        curves: source.curves && Object.fromEntries(Object.entries(source.curves).map(([key, points]) => [key, points.map(point => ({ ...point }))])),
        curveModes: source.curveModes && { ...source.curveModes },
        preview: kindOf(source) === 'video' ? videoElement(source.asset.url) : source.preview };
      if (source.asset.text) {
        clip.asset = { ...source.asset, text: { ...source.asset.text }, media: element('canvas', { width: source.asset.width, height: source.asset.height }) };
        clip.preview = clip.asset.media;
        drawText(clip.asset);
      }
      if (clip.color) applyClipColor(clip);
      delete clip.detachedAudioId;
      delete clip.link;
      return clip;
    }
    // Split the clip and everything linked to it at the playhead; returns the new right-hand clips.
    function splitGroupAt(clip, time) {
      const group = [clip, ...linkedOf(clip)].filter(c => !lockedClip(c));
      const rights = [];
      for (const member of group) { const right = splitClipAt(member, time); if (right) rights.push(right); }
      return rights;
    }
    function splitAtPlayhead() {
      if (busy()) return;
      const time = project.time;
      // The selected clip is split when the playhead is inside it; otherwise every clip under the playhead is.
      const sel = project.selected && time - project.selected.start >= EPS && endOf(project.selected) - time >= EPS ? project.selected : null;
      const base = sel ? [sel, ...linkedOf(sel)] : project.clips.filter(c => at(c, time));
      if (sel && lockedClip(sel)) { lockNote(); return; }
      const rights = [];
      for (const member of base.filter(c => !lockedClip(c))) { const right = splitClipAt(member, time); if (right) rights.push(right); }
      if (!rights.length) { setStatus('Move the playhead inside a clip, then split.'); return; }
      const first = sel ? rights.find(r => r.track === sel.track) || rights[0] : rights[0];
      selectClip(first);
      setStatus('Split into ' + (rights.length + 1) + ' parts.');
      refresh();
    }
    function groupOffset(clip) { return endOf(clip) - clip.start; }
    function duplicateAfter(clip, times) {
      const group = [clip, ...linkedOf(clip)].filter(c => !lockedClip(c));
      const step = groupOffset(clip);
      const created = [];
      for (let k = 1; k <= times; k++) {
        const links = new Map();
        for (const member of group) {
          const copy = cloneClip(member);
          copy.start = milliseconds(member.start + step * k);
          if (member.link) { if (!links.has(member.link)) links.set(member.link, newLink()); copy.link = links.get(member.link); }
          if (project.clips.some(o => o.track === copy.track && o.start < endOf(copy) - 1e-6 && endOf(o) > copy.start + 1e-6)) delete copy.track;
          project.clips.push(copy);
          created.push(copy);
        }
      }
      return created;
    }
    function duplicateSelected() {
      const clip = project.selected;
      if (!clip || busy()) return;
      if (lockedClip(clip)) { lockNote(); return; }
      const created = duplicateAfter(clip, 1);
      selectClip(created[0]);
      project.time = created[0].start;
      setStatus('Duplicated the clip right after the original.');
      refresh();
    }
    function repeatSelected() {
      const clip = project.selected, times = Math.round(clamp($('ed-loop-count').valueAsNumber || 2, 2, 50)) - 1;
      if (!clip || busy()) return;
      if (lockedClip(clip)) { lockNote(); return; }
      duplicateAfter(clip, times);
      setStatus('The clip now plays ' + (times + 1) + ' times in a row.');
      refresh();
    }
    function freezeFrame() {
      const clip = project.selected, time = project.time;
      if (!clip || busy()) return;
      if (kindOf(clip) !== 'video') { setStatus('Select a video clip and put the playhead on the frame you want to hold.'); return; }
      if (lockedClip(clip)) { lockNote(); return; }
      if (time - clip.start < EPS || endOf(clip) - time < EPS) { setStatus('Move the playhead inside the clip (not on its first or last frame) to freeze a frame.'); return; }
      const length = clamp($('ed-freeze-length').valueAsNumber || 2, 0.1, 60), picture = sourceTime(clip, time);
      const frozen = cloneClip(clip);
      splitGroupAt(clip, time);
      // Everything from the playhead on moves later to make room for the held picture.
      for (const other of project.clips) if (other.start >= time - EPS) other.start = milliseconds(other.start + length);
      Object.assign(frozen, { start: milliseconds(time), in: picture, out: picture + length, stretch: 1, curves: {}, curveModes: undefined,
        reverse: false, freeze: true, silent: true, fade: undefined, pitch: 0, track: clip.track });
      delete frozen.trans; // the held picture continues the clip: no transition in from the layers below
      frozen.preview = videoElement(clip.asset.url);
      project.clips.push(frozen);
      selectClip(frozen);
      setStatus('Held this frame for ' + length + ' s. Everything after it moved later.');
      refresh();
    }
    function linkSelected() {
      const clip = project.selected;
      if (!clip || busy()) return;
      const mates = project.clips.filter(o => o !== clip && o.track !== clip.track && Math.abs(o.start - clip.start) < 0.01);
      if (!mates.length) { setStatus('Nothing to link: put another clip on a different track so that it starts at the same time as this one.'); return; }
      const link = clip.link || newLink();
      clip.link = link;
      for (const mate of mates) mate.link = link;
      setStatus('Linked ' + (mates.length + 1) + ' clips. They now move and split together.');
      refresh();
    }
    function unlinkSelected() {
      const clip = project.selected;
      if (!clip || busy() || !clip.link) { setStatus('This clip is not linked.'); return; }
      const link = clip.link;
      for (const other of project.clips) if (other.link === link) delete other.link;
      setStatus('Unlinked. The clips now move on their own.');
      refresh();
    }
    function addMarker() {
      if (busy()) return;
      const time = milliseconds(project.time);
      if (!project.markers.includes(time)) project.markers = [...project.markers, time].sort((a, b) => a - b);
      setStatus('Marker added at ' + T.formatTime(time) + '. Clips snap to markers when Snap is on.');
      refresh();
    }
    function clearMarkers() {
      if (busy() || !project.markers.length) return;
      project.markers = [];
      setStatus('Markers cleared.');
      refresh();
    }

    // ---- Controls built here so the page needs no extra markup ----
    const tool = (id, text, title, action, parent) => {
      const b = element('button', { id, type: 'button', textContent: text, title });
      b.dataset.edMutate = '';
      b.onclick = () => { if (!busy()) action(); };
      parent.append(b);
      return b;
    };
    const labelled = (text, control, parent) => { const l = element('label', {}, text + ' ', control); parent.append(l); return l; };
    {
      const bar = element('div', { className: 'ed-actions ed-track-tools', role: 'group' });
      bar.setAttribute('aria-label', 'Tracks, markers and subtitles');
      tool('ed-add-vtrack', 'Add video track', 'Add a picture track on top of the others', () => { const t = addTrack('video'); project.activeTrack = t.id; setStatus('Added ' + t.name + ' on top.'); refresh(); }, bar);
      tool('ed-add-atrack', 'Add audio track', 'Add a sound track', () => { const t = addTrack('audio'); project.activeTrack = t.id; setStatus('Added ' + t.name + '.'); refresh(); }, bar);
      const mode = element('select', { id: 'ed-trim-mode' },
        ...[['normal', 'Normal'], ['ripple', 'Ripple: later clips follow'], ['roll', 'Roll: neighbour edge follows'], ['slip', 'Slip: change what the clip shows']]
          .map(([value, text]) => element('option', { value, textContent: text })));
      mode.dataset.edMutate = '';
      mode.title = 'What dragging a clip edge does. Shift = ripple, Ctrl = roll, Alt = slip.';
      labelled('Trim mode', mode, bar);
      tool('ed-add-marker', 'Add marker (M)', 'Put a marker at the playhead; clips snap to markers', addMarker, bar);
      tool('ed-clear-markers', 'Clear markers', 'Remove every marker', clearMarkers, bar);
      const subs = element('input', { id: 'ed-subs-file', type: 'file', accept: '.srt,.vtt,text/vtt,application/x-subrip,text/plain', hidden: true });
      subs.onchange = async () => { const f = subs.files[0]; subs.value = ''; if (f) await importSubtitles(f); };
      bar.append(subs);
      tool('ed-subs-import', 'Import subtitles (SRT/VTT)', 'Add a subtitle file as text clips on their own track', () => subs.click(), bar);
      tool('ed-subs-srt', 'Export subtitles (SRT)', 'Save all titles and subtitles as an SRT file', () => void exportSubtitles('srt'), bar);
      tool('ed-subs-vtt', 'Export subtitles (VTT)', 'Save all titles and subtitles as a WebVTT file', () => void exportSubtitles('vtt'), bar);
      $('ed-zoom').closest('.ed-zoom-bar').after(bar);
      const acts = dialog.querySelector('.ed-clip-actions');
      const clipTool = (id, text, title, action) => { const b = tool(id, text, title, action, acts); b.dataset.edClipAction = ''; delete b.dataset.edMutate; return b; };
      clipTool('ed-duplicate', 'Duplicate (Ctrl+D)', 'Copy the clip right after itself', duplicateSelected);
      clipTool('ed-link', 'Link clips that start together', 'Linked clips move, split and delete together', linkSelected);
      clipTool('ed-unlink', 'Unlink', 'Let the linked clips move on their own', unlinkSelected);
      clipTool('ed-freeze', 'Freeze frame', 'Hold the picture at the playhead for the given time', freezeFrame);
      const freezeLen = element('input', { id: 'ed-freeze-length', type: 'number', min: 0.1, max: 60, step: 0.1, value: 2 });
      freezeLen.style.width = '5em'; freezeLen.setAttribute('aria-label', 'Freeze length in seconds');
      acts.append(element('label', {}, 'Freeze for (s) ', freezeLen));
      clipTool('ed-repeat', 'Repeat clip', 'Play the clip several times in a row', repeatSelected);
      const loopCount = element('input', { id: 'ed-loop-count', type: 'number', min: 2, max: 50, step: 1, value: 2 });
      loopCount.style.width = '4em'; loopCount.setAttribute('aria-label', 'Number of times the clip plays');
      acts.append(element('label', {}, 'Times ', loopCount));
      // Extra number fields in the clip inspector.
      const fields = dialog.querySelector('#ed-clip-settings .ed-fields');
      const field = (key, text, min, max, step, visual) => {
        const input = element('input', { id: 'ed-' + key, type: 'number', min, max, step });
        input.dataset.edMutate = '';
        input.dataset.edField = key;
        const label = element('label', {}, text + ' ', input);
        if (visual) label.dataset.edVisual = '';
        else label.dataset.edTemporal = '';
        fields.append(label);
        inputs.set(key, input);
        input.onchange = () => updateField(key, input);
      };
      field('speed', 'Speed (×)', 0.1, 5, 'any', false);
      field('rotation', 'Rotation (degrees)', -360, 360, 'any', true);
      field('scale', 'Scale (%)', 1, 400, 'any', true);
      const fadeStyle = element('select', { id: 'ed-fade-dip' }, element('option', { value: 'alpha', textContent: 'Fade out to the track below' }), element('option', { value: 'black', textContent: 'Fade through black' }));
      const fadeCurve = element('select', { id: 'ed-fade-curve' }, element('option', { value: 'linear', textContent: 'Straight' }), element('option', { value: 'power', textContent: 'Smooth (equal power, best for crossfades)' }));
      for (const [select, key, text, visual] of [[fadeStyle, 'dip', 'Picture fade', true], [fadeCurve, 'curve', 'Sound fade', false]]) {
        select.dataset.edMutate = '';
        const label = element('label', {}, text + ' ', select);
        if (visual) label.dataset.edVisual = ''; else label.dataset.edAudio = '';
        fields.append(label);
        select.onchange = () => {
          const clip = project.selected;
          if (!clip || busy() || lockedClip(clip)) return;
          const fade = { in: 0, out: 0, ...clip.fade };
          if (select.value === (key === 'dip' ? 'alpha' : 'linear')) delete fade[key]; else fade[key] = select.value;
          clip.fade = fade;
          refresh();
        };
      }
      // Keyframes: interpolation and add-at-playhead.
      const details = $('ed-automation');
      const interp = element('select', { id: 'ed-curve-interp' },
        element('option', { value: 'linear', textContent: 'Straight line' }), element('option', { value: 'hold', textContent: 'Hold (jump at the next keyframe)' }),
        element('option', { value: 'smooth', textContent: 'Smooth (ease in and out)' }));
      interp.dataset.edMutate = '';
      interp.onchange = () => {
        const clip = project.selected, key = curveMode.value;
        if (!clip || busy() || key === 'speed' || key === 'pitch') return;
        const modes = { ...clip.curveModes };
        if (interp.value === 'linear') delete modes[key]; else modes[key] = interp.value;
        clip.curveModes = Object.keys(modes).length ? modes : undefined;
        refresh();
      };
      const addKey = element('button', { id: 'ed-kf-add', type: 'button', textContent: 'Add keyframe at playhead', title: 'Add a point at the playhead holding the current value' });
      addKey.dataset.edMutate = '';
      addKey.onclick = () => {
        const clip = project.selected, key = curveMode.value;
        if (!clip || busy() || lockedClip(clip) || !at(clip, project.time)) { setStatus('Put the playhead inside the selected clip first.'); return; }
        const x = clamp(fraction(clip, project.time), 0, 1), points = (clip.curves?.[key] || []).filter(p => Math.abs(p.x - x) > 0.0001);
        points.push({ x, y: valueAt(clip, key, project.time) });
        points.sort((a, b) => a.x - b.x);
        clip.curves = { ...clip.curves, [key]: points };
        refresh();
      };
      details.append(element('label', {}, 'Between keyframes ', interp), addKey);
    }
    function syncInterp(clip, key) {
      const select = $('ed-curve-interp');
      if (!select) return;
      select.value = clip.curveModes?.[key] || 'linear';
      select.disabled = busy() || key === 'speed' || key === 'pitch';
    }

    // ---- Titles and subtitles ----
    const textDefaults = subtitle => ({ font: 'sans-serif', bold: true, outline: '#000000', shadow: false, box: '#000000', boxAlpha: 0, align: 'center', subtitle, fit: true });
    function refitText(clip) {
      const asset = clip.asset, text = asset.text;
      if (!text.fit) { drawText(asset); return; }
      const m = TX.measure(text);
      const sx = clip.crop?.w ? clip.w / clip.crop.w : 1, sy = clip.crop?.h ? clip.h / clip.crop.h : 1;
      const cx = clip.x + clip.w / 2, cy = clip.y + clip.h / 2;
      asset.media.width = asset.width = m.width;
      asset.media.height = asset.height = m.height;
      clip.crop = { x: 0, y: 0, w: m.width, h: m.height };
      clip.w = Math.round(m.width * sx); clip.h = Math.round(m.height * sy);
      clip.x = Math.round(cx - clip.w / 2); clip.y = Math.round(cy - clip.h / 2);
      drawText(asset);
    }
    function applyTextAnimation(clip) {
      const text = clip.asset.text, kind = text.anim || 'none', length = lengthOf(clip);
      const dur = clamp(Number(text.animDur) || 0.5, 0.05, length / 2);
      const curves = { ...clip.curves };
      delete curves.y;
      clip.curves = curves;
      const fade = { ...clip.fade };
      delete fade.in; delete fade.out;
      if (kind !== 'none') { fade.in = dur; fade.out = kind === 'fade' ? dur : 0; }
      clip.fade = (fade.in || fade.out) ? { in: fade.in || 0, out: fade.out || 0, ...fade } : undefined;
      if (kind === 'slideup' || kind === 'slidedown') {
        const away = (kind === 'slideup' ? 1 : -1) * Math.round(canvas.height * 0.08);
        clip.curves.y = [{ x: 0, y: clip.y + away }, { x: clamp(dur / length, 0.001, 1), y: clip.y }];
      }
    }
    function addText(subtitle) {
      if (busy()) return;
      const title = subtitle ? 'Subtitle' : 'Title', height = canvas.height;
      const text = { value: title, size: Math.round(clamp(height * (subtitle ? 0.05 : 0.1), 8, 300)), color: '#ffffff', ...textDefaults(subtitle) };
      const asset = { kind: 'image', file: { name: title }, width: 1, height: 1, length: 3, text, media: element('canvas', { width: 1, height: 1 }) };
      const m = TX.measure(text);
      asset.media.width = asset.width = m.width; asset.media.height = asset.height = m.height;
      drawText(asset);
      insertClip(asset);
      const clip = project.selected;
      if (clip && subtitle) { clip.y = Math.round(canvas.height - clip.h - canvas.height * 0.05); refresh(); }
      $('ed-text').focus();
      $('ed-text').select();
    }
    {
      const box = $('ed-text-settings');
      const add = (label, control) => { const l = element('label', {}, label + ' ', control); box.append(l); return l; };
      const select = (id, options) => element('select', { id }, ...options.map(([value, text]) => element('option', { value, textContent: text })));
      const font = select('ed-text-font', TX.FONTS.map(([name, css]) => [css, name]));
      const bold = element('input', { id: 'ed-text-bold', type: 'checkbox' });
      const outline = element('input', { id: 'ed-text-outline', type: 'color' });
      const outlineW = element('input', { id: 'ed-text-outline-width', type: 'number', min: 0, max: 40, step: 0.5 });
      const shadow = element('input', { id: 'ed-text-shadow', type: 'checkbox' });
      const boxColor = element('input', { id: 'ed-text-box', type: 'color' });
      const boxAlpha = element('input', { id: 'ed-text-box-alpha', type: 'number', min: 0, max: 100, step: 5 });
      const align = select('ed-text-align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]);
      const posX = element('input', { id: 'ed-text-x', type: 'number', min: -50, max: 150, step: 1 });
      const posY = element('input', { id: 'ed-text-y', type: 'number', min: -50, max: 150, step: 1 });
      const anim = select('ed-text-anim', TX.ANIMS);
      const animDur = element('input', { id: 'ed-text-anim-dur', type: 'number', min: 0.05, max: 10, step: 0.05, value: 0.5 });
      add('Font', font); add('Bold', bold); add('Outline colour', outline); add('Outline width (px)', outlineW); add('Shadow', shadow);
      add('Background box colour', boxColor); add('Background box opacity (%)', boxAlpha); add('Alignment', align);
      add('Horizontal position (%)', posX); add('Vertical position (%)', posY); add('Animation', anim); add('Animation time (s)', animDur);
      for (const el of [font, bold, outline, outlineW, shadow, boxColor, boxAlpha, align, posX, posY, anim, animDur]) el.dataset.edMutate = '';
      const change = (prop, read) => () => {
        const clip = project.selected;
        if (!clip?.asset.text || busy() || lockedClip(clip)) return;
        const value = read();
        if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) return;
        clip.asset.text[prop] = value;
        if (prop === 'anim' || prop === 'animDur') applyTextAnimation(clip); else refitText(clip);
        refresh();
      };
      font.onchange = change('font', () => font.value);
      bold.onchange = change('bold', () => bold.checked);
      outline.onchange = change('outline', () => outline.value);
      outlineW.onchange = change('outlineW', () => clamp(outlineW.valueAsNumber, 0, 40));
      shadow.onchange = change('shadow', () => shadow.checked);
      boxColor.onchange = change('box', () => boxColor.value);
      boxAlpha.onchange = change('boxAlpha', () => clamp(boxAlpha.valueAsNumber, 0, 100) / 100);
      align.onchange = change('align', () => align.value);
      anim.onchange = change('anim', () => anim.value);
      animDur.onchange = change('animDur', () => clamp(animDur.valueAsNumber, 0.05, 10));
      const place = axis => () => {
        const clip = project.selected;
        const value = (axis === 'x' ? posX : posY).valueAsNumber;
        if (!clip?.asset.text || busy() || lockedClip(clip) || !Number.isFinite(value)) return;
        if (axis === 'x') clip.x = Math.round(value * canvas.width / 100 - clip.w / 2);
        else clip.y = Math.round(value * canvas.height / 100 - clip.h / 2);
        if (axis === 'y' && clip.curves?.y) applyTextAnimation(clip);
        refresh();
      };
      posX.onchange = place('x'); posY.onchange = place('y');
      globalThis.__edTextSync = clip => {
        const text = clip.asset.text;
        font.value = TX.fontOf(text); bold.checked = text.bold !== false; outline.value = text.outline || '#000000';
        outlineW.value = Number((text.outlineW ?? Math.max(2, text.size / 11)).toFixed(1)); shadow.checked = !!text.shadow;
        boxColor.value = text.box || '#000000'; boxAlpha.value = Math.round((text.boxAlpha || 0) * 100); align.value = text.align || 'center';
        posX.value = Number(((clip.x + clip.w / 2) * 100 / canvas.width).toFixed(1)); posY.value = Number(((clip.y + clip.h / 2) * 100 / canvas.height).toFixed(1));
        anim.value = text.anim || 'none'; animDur.value = text.animDur ?? 0.5;
      };
    }

    // Shortcuts act only while the editor has focus, never inside text fields, and never reach the player's own shortcuts.
    dialog.addEventListener('keydown', event => {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || target?.isContentEditable || busy()) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'd') { event.preventDefault(); event.stopPropagation(); duplicateSelected(); }
      else if (!event.ctrlKey && !event.metaKey && !event.altKey && key === 's') { event.preventDefault(); event.stopPropagation(); splitAtPlayhead(); }
      else if (!event.ctrlKey && !event.metaKey && !event.altKey && key === 'm') { event.preventDefault(); event.stopPropagation(); addMarker(); }
    });

    $('ed-output-remove').onclick = () => removeClip(false);
    $('ed-remove').onclick = () => removeClip(false);
    $('ed-ripple').onclick = () => removeClip(true);
    $('ed-close-gap').onclick = () => {
      const clip = project.selected;
      if (!clip || busy()) return;
      const start = clip.start;
      const edge = Math.max(0, ...project.clips.filter(other => other.start < start).map(endOf));
      if (edge >= start) { setStatus('There is no empty gap before this clip.'); return; }
      for (const other of project.clips) if (other.start >= start) other.start -= start - edge;
      project.time = edge;
      refresh();
    };
    $('ed-curve-mode').onchange = () => { if (project.selected) showGraphs(project.selected); };
    $('ed-split').onclick = () => {
      if (!project.selected || busy() || $('ed-split').disabled) return;
      splitAtPlayhead();
    };
    $('ed-detach').onclick = async () => {
      const clip = project.selected;
      if (!clip || busy() || kindOf(clip) !== 'video' || clip.silent) return;
      const controller = imports = new AbortController();
      pendingImports = true;
      syncControls();
      setStatus('Checking embedded audio…');
      try {
        const failed = await inspectAudioTracks([{ ...clip, volume: 1, fx: null }], controller.signal);
        if (!clip.asset.audioBuffer) throw new Error(failed.length ? 'Embedded audio could not be decoded.' : 'This video has no embedded audio.');
        const audio = { ...clip, id: project.nextId++, kind: 'audio', preview: null, color: null, gamma: null, crop: null, track: undefined };
        clip.link = audio.link = clip.link || newLink();
        clip.silent = true;
        clip.detachedAudioId = audio.id;
        clip.renderedAudio = null;
        project.clips.splice(project.clips.indexOf(clip) + 1, 0, audio);
        selectClip(audio);
        setStatus('Embedded audio added as a separate clip.');
      } catch (error) { setStatus(error.message); }
      finally { pendingImports = false; imports = null; refresh(); }
    };
    function alignedDetachedAudio(clip) {
      const audio = project.clips.find(other => other.id === clip.detachedAudioId);
      if (!audio || Math.abs(audio.start - clip.start) > 0.001 || audio.in !== clip.in || audio.out !== clip.out ||
          audio.stretch !== clip.stretch || audio.curves?.speed !== clip.curves?.speed) return null;
      return audio;
    }

    $('ed-crossfade').onclick = () => {
      const clip = project.selected;
      if (!clip || busy()) return;
      if (lockedClip(clip)) { lockNote(); return; }
      const sound = kindOf(clip) === 'audio';
      const candidates = project.clips.filter(other => other !== clip && !other.asset.text && (sound ? kindOf(other) === 'audio' : kindOf(other) !== 'audio') &&
        (other.start < clip.start || (other.start === clip.start && project.clips.indexOf(other) < project.clips.indexOf(clip))))
        .sort((a, b) => b.start - a.start || project.clips.indexOf(b) - project.clips.indexOf(a));
      // A neighbour on the same track is the natural partner; otherwise use the nearest earlier clip.
      const previous = candidates.find(other => other.track === clip.track) || candidates[0];
      if (!previous) { setStatus('Add a clip before this one on the timeline to make a crossfade.'); return; }
      const requested = $('ed-transition-time').valueAsNumber || 0.5;
      const transition = clamp(requested, 0.01, Math.min(lengthOf(previous), lengthOf(clip)));
      const incomingAudio = alignedDetachedAudio(clip), outgoingAudio = alignedDetachedAudio(previous);
      const start = endOf(previous) - transition;
      for (const incoming of [clip, incomingAudio]) if (incoming) {
        incoming.start = start;
        incoming.fade = crossFade(incoming, 'in', transition);
      }
      for (const outgoing of [previous, outgoingAudio]) if (outgoing) {
        outgoing.fade = crossFade(outgoing, 'out', transition);
      }
      const index = project.clips.indexOf(clip), before = project.clips.indexOf(previous);
      if (index < before) { project.clips.splice(index, 1); project.clips.splice(before, 0, clip); }
      project.time = clip.start;
      refresh();
    };

    function drawText(asset) { TX.draw(asset.media, asset.text); }
    $('ed-text').addEventListener('change', () => { if (!busy()) refresh(); });
    $('ed-add-title').onclick = () => addText(false);
    $('ed-add-subtitle').onclick = () => addText(true);
    for (const [id, key] of [['ed-text', 'value'], ['ed-text-size', 'size'], ['ed-text-color', 'color']]) {
      $(id).oninput = event => {
        const asset = project.selected?.asset;
        if (!asset?.text || busy()) return;
        const value = key === 'size' ? clamp(event.target.valueAsNumber, 8, 300) : event.target.value;
        if (key === 'size' && !Number.isFinite(value)) return;
        asset.text[key] = value;
        refitText(project.selected);
        drawScene(playableTime(project.time), true);
        drawSource();
      };
    }
    for (const [id, direction] of [['ed-front', 1], ['ed-back', -1]]) {
      $(id).onclick = () => {
        if (busy() || !project.selected) return;
        const index = project.clips.indexOf(project.selected), to = index + direction;
        if (to < 0 || to >= project.clips.length) return;
        [project.clips[index], project.clips[to]] = [project.clips[to], project.clips[index]];
        refresh();
      };
    }
    $('ed-image-effects-reset').onclick = () => {
      const clip = project.selected;
      if (!clip || busy() || kindOf(clip) !== 'image' || clip.asset.text) return;
      clip.imageFx = null;
      showProperties();
      drawScene(playableTime(project.time), true);
    };
    $('ed-color-reset').onclick = () => {
      const clip = project.selected;
      if (busy() || !clip?.color) return;
      clip.color = { ...COLORS.defaults };
      applyClipColor(clip);
      refresh();
    };
    $('ed-crop-reset').onclick = () => {
      const clip = project.selected;
      if (busy() || !clip?.crop) return;
      const { crop, asset } = clip;
      if (clip.outputCropped) {
        const initial = { ...clip };
        rebaseCropGeometry(clip, initial, 'x', 'w', -crop.x / crop.w, asset.width / crop.w);
        rebaseCropGeometry(clip, initial, 'y', 'h', -crop.y / crop.h, asset.height / crop.h);
        clip.outputCropped = false;
      }
      clip.crop = { x: 0, y: 0, w: asset.width, h: asset.height };
      refresh();
    };
    function syncOpacity(clip) {
      const value = Number((clip.opacity * 100).toFixed(8));
      $('ed-opacity').value = value;
      $('ed-opacity-slider').value = value;
    }
    function setOpacity(value) {
      const clip = project.selected;
      if (busy() || !clip?.crop) return;
      if (Number.isFinite(value)) clip.opacity = clamp(value, 0, 100) / 100;
      syncOpacity(clip);
      drawScene(playableTime(project.time), true);
    }
    $('ed-opacity').onchange = event => setOpacity(event.target.valueAsNumber);
    $('ed-opacity-slider').oninput = event => setOpacity(event.target.valueAsNumber);
    $('ed-opacity-slider').addEventListener('wheel', event => {
      if (busy() || !project.selected?.crop || !event.deltaY) return;
      event.preventDefault();
      const step = event.altKey ? 0.1 : event.shiftKey ? 5 : 1;
      setOpacity(project.selected.opacity * 100 - Math.sign(event.deltaY) * step);
    }, { passive: false });
    for (const [key, input] of inputs) input.onchange = () => updateField(key, input);
    for (const [id, dimension] of [['ed-canvas-w', 'width'], ['ed-canvas-h', 'height']]) {
      $(id).onchange = event => {
        if (busy()) return;
        const size = Math.round(clamp(event.target.valueAsNumber || canvas[dimension], 16, MAX_SIZE) / 2) * 2;
        canvas[dimension] = size;
        event.target.value = size;
        refresh();
      };
    }
    dragArea(source, true);
    dragArea(canvas, false);
    dialog.addEventListener('cancel', event => { if (task) event.preventDefault(); });
    window.addEventListener('pagehide', () => {
      imports?.abort(abortError());
      play?.abort(abortError());
      task?.abort(abortError());
      for (const clip of project.clips) if (kindOf(clip) === 'video') disposeMedia(clip.preview);
      for (const asset of project.assets) {
        disposeMedia(asset.media);
        URL.revokeObjectURL(asset.url);
      }
    });
    // The delete badge and crop handles are placed in screen pixels, so redraw when the preview is resized.
    if (globalThis.ResizeObserver) new ResizeObserver(() => { if (dialog.open && !busy() && project.clips.length) drawScene(playableTime(project.time), true); }).observe(canvas);
    // Hook for the audio editor (hmp-audio-edit.js): edit a clip's source sound, then put the result back as a clip.
    if ($('ed-edit-audio')) $('ed-edit-audio').onclick = async () => {
      const clip = project.selected;
      if (!clip || busy() || kindOf(clip) === 'image' || !globalThis.hmpAudioEdit) return;
      const controller = imports = new AbortController();
      pendingImports = true; syncControls(); setStatus('Preparing the sound for editing…');
      let channels = null, sampleRate = RATE;
      try {
        const failed = await inspectAudioTracks([{ ...clip, volume: 1, fx: null }], controller.signal);
        const buffer = clip.asset.audioBuffer;
        if (!buffer) throw new Error(failed.length ? 'The sound in this clip could not be decoded.' : 'This clip has no sound.');
        sampleRate = buffer.sampleRate;
        const from = Math.max(0, Math.round(clip.in * sampleRate)), to = Math.min(buffer.length, Math.round(clip.out * sampleRate));
        channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => Float32Array.from(buffer.getChannelData(c).subarray(from, to)));
        setStatus('Audio editor opened.');
      } catch (error) { setStatus(error.message); }
      finally { pendingImports = false; imports = null; refresh(); }
      if (!channels) return;
      globalThis.hmpAudioEdit.open({ channels, sampleRate, name: clip.asset.file.name.replace(/\.[^.]+$/, ''), onApply: async file => {
        const asset = await mediaAsset(file);
        project.assets.push(asset);
        // Speed, pitch, volume, fades and keyframes stay with the clip: curves are stored as fractions of the clip, so a changed length rescales them in proportion.
        const oldLength = clip.out - clip.in, resized = Math.abs(asset.length - oldLength) > 0.002;
        const audio = { ...clip, id: project.nextId++, asset, kind: 'audio', preview: null, color: null, gamma: null, crop: null, in: 0, out: asset.length,
          curves: clip.curves && structuredClone(clip.curves), fade: clip.fade && { ...clip.fade }, silent: false, renderedAudio: null, detachedAudioId: undefined,
          track: kindOf(clip) === 'video' ? undefined : clip.track };
        if (resized && audio.fade) { const k = asset.length / oldLength; for (const f of ['in', 'out', 'offset', 'length']) if (audio.fade[f] !== undefined) audio.fade[f] *= k; }
        const at = project.clips.indexOf(clip);
        if (kindOf(clip) === 'video') { clip.silent = true; clip.renderedAudio = null; project.clips.splice(at + 1, 0, audio); }
        else { project.clips.splice(at, 1, audio); }
        selectClip(audio); setStatus('Edited sound added to the timeline.' + (resized ? ' The new sound has a different length, so the clip\u2019s speed, pitch and keyframes were kept and stretched in proportion.' : ' Speed, pitch and keyframes were kept.')); refresh();
      } });
    };
    // ================= Wave 3: subtitle store (up to 200,000 cues, compact typed arrays) =================
    const SB = globalThis.HMPEditorSubs;
    const SUB_LANE_H = 26;
    const cueRowH = () => matchMedia('(max-width: 600px), (pointer: coarse)').matches ? 40 : 22; // touch size rule: rows are 40 px tall on narrow or touch screens
    const cueCache = new Map(), srtCache = new WeakMap();
    let cueSel = -1, subsToken = 0, cueRaf = 0;
    function cueBitmap(store, i) {
      const key = store.rev + ':' + i + ':' + canvas.height;
      const hit = cueCache.get(key);
      if (hit) { cueCache.delete(key); cueCache.set(key, hit); return hit; }
      const text = { value: SB.textOf(store, i).slice(0, 400), size: Math.round(clamp(canvas.height * 0.05, 8, 300)), color: '#ffffff', ...textDefaults(true) };
      const m = TX.measure(text);
      const bitmap = element('canvas', { width: m.width, height: m.height });
      TX.draw(bitmap, text);
      cueCache.set(key, bitmap);
      if (cueCache.size > 12) cueCache.delete(cueCache.keys().next().value);
      return bitmap;
    }
    // Only the cues shown at this time are decoded and drawn (binary search), so a frame costs the same for 10 or 200,000 cues.
    function drawSubs(time) {
      const store = project.subs;
      if (!store?.n) return;
      let bottom = canvas.height * 0.95;
      for (const i of SB.active(store, time, 3)) {
        const bmp = cueBitmap(store, i);
        const k = Math.min(1, canvas.width * 0.94 / bmp.width), w = bmp.width * k, h = bmp.height * k;
        ctx.drawImage(bmp, (canvas.width - w) / 2, bottom - h, w, h);
        bottom -= h;
      }
    }
    function buildSubLane(top) {
      const store = project.subs;
      const trackEl = element('div', { className: 'ed-track' });
      trackEl.style.height = SUB_LANE_H + 'px';
      const { from, to } = SB.range(store, tl.winFrom, tl.winTo);
      const stride = Math.max(1, Math.ceil((to - from) / 300));
      for (let i = from; i < to; i += stride) {
        const label = 'Subtitle ' + (i + 1) + ': ' + SB.textOf(store, i).slice(0, 80);
        const box = element('button', { type: 'button', className: 'ed-cue-box', title: label });
        box.setAttribute('aria-label', label);
        box.style.left = (store.starts[i] / tl.scale * 100) + '%';
        box.style.width = Math.max(0, (store.ends[i] - store.starts[i]) / tl.scale * 100) + '%';
        box.onpointerdown = event => event.stopPropagation();
        box.onclick = () => { if (!busy()) { cueSel = i; scrubTo(store.starts[i]); drawCueRows(); } };
        trackEl.append(box);
      }
      sweep(trackEl, true);
      const head = element('div', { className: 'ed-track-head' }, element('span', { className: 'ed-sub-name', textContent: 'Subtitles (' + store.n + ')' }));
      const lane = element('div', { className: 'ed-lane ed-sublane' }, head, trackEl);
      lane.dataset.kind = 'subs'; lane.style.top = top + 'px'; lane.style.height = SUB_LANE_H + 'px';
      return lane;
    }
    function drawCueRows() {
      const view = $('ed-cue-view');
      if (!view || !project.subs) return;
      const CUE_ROW = cueRowH(), store = project.subs, first = Math.max(0, Math.floor(view.scrollTop / CUE_ROW) - 2), count = Math.ceil(view.clientHeight / CUE_ROW) + 5;
      $('ed-cue-spacer').style.height = (store.n * CUE_ROW) + 'px';
      const rows = [];
      for (let i = first; i < Math.min(store.n, first + count); i++) {
        const row = element('button', { type: 'button', className: 'ed-cue-row', textContent: (i + 1) + '  ' + SB.stamp(store.starts[i], false) + '  ' + SB.textOf(store, i).replace(/\s+/g, ' ').slice(0, 90) });
        row.style.top = (i * CUE_ROW) + 'px'; row.style.height = CUE_ROW + 'px'; row.style.lineHeight = (CUE_ROW - 2) + 'px';
        row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(i === cueSel));
        row.onclick = () => { if (!busy()) { cueSel = i; scrubTo(store.starts[i]); drawCueRows(); } };
        rows.push(row);
      }
      $('ed-cue-spacer').replaceChildren(...rows);
    }
    function drawCues() {
      const store = project.subs, box = $('ed-cues');
      if (!box) return;
      box.hidden = !store?.n;
      if (!store?.n) { cueSel = -1; return; }
      $('ed-cues-summary').textContent = 'Subtitles: ' + store.n + ' cue' + (store.n === 1 ? '' : 's') + ' from ' + store.name;
      if (cueSel >= store.n) cueSel = -1;
      drawCueRows();
      $('ed-cue-delete').disabled = busy() || cueSel < 0;
      $('ed-cue-clear').disabled = busy();
    }
    {
      const bar = $('ed-subs-import').parentElement;
      const details = element('details', { id: 'ed-cues', hidden: true }, element('summary', { id: 'ed-cues-summary', textContent: 'Subtitles' }));
      const view = element('div', { id: 'ed-cue-view', tabIndex: 0 });
      view.setAttribute('role', 'listbox'); view.setAttribute('aria-label', 'Subtitle cues. Click one to jump to it.');
      view.append(element('div', { id: 'ed-cue-spacer' }));
      view.onscroll = () => { cancelAnimationFrame(cueRaf); cueRaf = requestAnimationFrame(drawCueRows); };
      const del = element('button', { id: 'ed-cue-delete', type: 'button', textContent: 'Delete selected cue', title: 'Remove the highlighted subtitle' });
      del.onclick = () => { if (!busy() && project.subs && cueSel >= 0) { project.subs = SB.without(project.subs, cueSel); cueSel = -1; if (!project.subs.n) project.subs = null; refresh(); } };
      const clear = element('button', { id: 'ed-cue-clear', type: 'button', textContent: 'Remove all subtitles', title: 'Remove the imported subtitles from the project (Undo brings them back)' });
      clear.onclick = () => { if (!busy()) { project.subs = null; cueSel = -1; setStatus('Imported subtitles removed.'); refresh(); } };
      details.append(view, element('div', { className: 'ed-actions' }, del, clear));
      bar.after(details);
    }
    async function importSubtitles(file) {
      if (busy()) return;
      if (file.size > 150 * 1024 * 1024) { setStatus('That subtitle file is very large (over 150 MB). Please use a smaller SRT or WebVTT file.'); return; }
      pendingImports = true; syncControls();
      const started = performance.now();
      try {
        const store = await SB.parse(await file.text(), { name: file.name, onProgress: f => setStatus('Reading subtitles… ' + Math.round(f * 100) + '%') });
        if (!store.n) { setStatus('No subtitles were found in ' + file.name + '. Use an SRT or WebVTT file.'); return; }
        project.subs = store; cueSel = -1; subsToken++;
        setStatus('Added ' + store.n + ' subtitle' + (store.n === 1 ? '' : 's') + ' from ' + file.name + ' in ' + ((performance.now() - started) / 1000).toFixed(1) + ' s' +
          (store.truncated ? '. Only the first ' + SB.MAX_CUES + ' were used' : '') + '.');
      } catch (error) { setStatus('That subtitle file could not be read. Check that it is a text file in SRT or WebVTT format.'); }
      finally { pendingImports = false; }
      refresh();
    }
    async function exportSubtitles(kind) {
      const fromClips = project.clips.filter(c => c.asset.text && !c.asset.text.adjust).sort((a, b) => a.start - b.start)
        .map(c => ({ start: c.start, end: endOf(c), text: c.asset.text.value }));
      const store = project.subs;
      if (!fromClips.length && !store?.n) { setStatus('There are no titles or subtitles to export. Use Add subtitle or Import subtitles first.'); return; }
      let body, total;
      if (!fromClips.length) { body = SB.format(store, kind); total = store.n; }
      else {
        const all = fromClips.slice();
        for (let i = 0; store && i < store.n; i++) all.push({ start: store.starts[i], end: store.ends[i], text: SB.textOf(store, i) });
        all.sort((a, b) => a.start - b.start);
        body = SB.format(SB.fromCues(all), kind); total = all.length;
      }
      const blob = new Blob([body], { type: kind === 'vtt' ? 'text/vtt' : 'application/x-subrip' });
      try {
        const file = await C.saveBlob(blob, 'subtitles-' + stamp() + '.' + kind, kind, kind === 'vtt' ? 'WebVTT subtitles' : 'SRT subtitles');
        setStatus(file ? 'Saved ' + file.name + ' (' + total + ' cues).' : 'Save cancelled.');
      } catch (error) { setStatus('Subtitles could not be saved. Please try again.'); }
    }
    globalThis.__edSubsDebug = () => ({ store: project.subs, drawn: () => $('ed-cue-spacer').children.length });

    // ================= Wave 3a: colour tools, filters and adjustment layers =================
    const syncLookHooks = [];
    function syncLook(clip) { for (const hook of syncLookHooks) hook(clip); }
    {
      const details = element('details', { id: 'ed-look-settings' }, element('summary', { textContent: 'Color tools and filters' }));
      details.dataset.edVisual = '';
      const own = (clip, patch) => { clip.look = { ...clip.look, ...patch }; };
      const editable = () => { const clip = project.selected; if (!clip || busy()) return null; if (lockedClip(clip)) { lockNote(); return null; } return clip; };
      const presetSelect = element('select', { id: 'ed-look-preset' }, ...FXM.PRESETS.map(([value, text]) => element('option', { value, textContent: text })));
      const applyBtn = element('button', { id: 'ed-look-apply', type: 'button', textContent: 'Apply filter', title: 'Replace the color tools below with this ready-made look' });
      presetSelect.dataset.edMutate = ''; applyBtn.dataset.edMutate = '';
      applyBtn.onclick = () => {
        const clip = editable(); if (!clip) return;
        const look = FXM.applyPreset(presetSelect.value);
        clip.look = look || undefined;
        setStatus(look ? 'Filter applied. Fine-tune it with the sliders below.' : 'Filter removed.');
        refresh();
      };
      details.append(element('div', { className: 'ed-fields' }, element('label', {}, 'Ready-made filter ', presetSelect)), applyBtn);
      const fields = element('div', { className: 'ed-fields', id: 'ed-look-fields' });
      const sliders = new Map();
      const keyRows = [];
      for (const key of FXM.KEYS) {
        const spec = FXM.SPEC[key];
        const input = element('input', { id: 'ed-look-' + key, type: 'range', min: spec.min, max: spec.max, step: spec.step, value: spec.value });
        input.dataset.edMutate = '';
        input.setAttribute('aria-label', spec.label);
        const readout = element('output', { textContent: String(spec.value) });
        const label = element('label', {}, element('span', {}, spec.label + ' ', readout), input);
        const curveButton = element('button', { type: 'button', className: 'ed-curve-button', textContent: '…', title: 'Animate ' + spec.label + ' over clip time' });
        curveButton.dataset.edCurve = key;
        curveButton.onclick = () => openCurve(key);
        label.append(curveButton);
        input.oninput = () => {
          const clip = project.selected;
          if (busy() || !clip || lockedClip(clip)) return;
          own(clip, { [key]: input.valueAsNumber });
          readout.textContent = input.value;
          drawScene(playableTime(project.time), true);
        };
        input.onchange = () => { if (!busy()) refresh(); };
        sliders.set(key, { input, readout });
        if (key.startsWith('key')) keyRows.push(label);
        fields.append(label);
      }
      const keyMode = element('select', { id: 'ed-look-key' }, element('option', { value: 'off', textContent: 'Off' }),
        element('option', { value: 'green', textContent: 'Green screen' }), element('option', { value: 'blue', textContent: 'Blue screen' }));
      keyMode.dataset.edMutate = '';
      keyMode.onchange = () => { const clip = editable(); if (!clip) return; own(clip, { key: keyMode.value }); refresh(); };
      const flag = (id, text, key) => {
        const box = element('input', { id, type: 'checkbox' }); box.dataset.edMutate = '';
        box.onchange = () => { const clip = editable(); if (!clip) return; own(clip, { [key]: box.checked || undefined }); refresh(); };
        return { box, label: element('label', {}, text + ' ', box) };
      };
      const mirror = flag('ed-look-mirror', 'Mirror (left-right)', 'mirror'), flip = flag('ed-look-flip', 'Flip (upside down)', 'flip');
      fields.append(element('label', {}, 'Chroma key (remove a colour) ', keyMode), mirror.label, flip.label);
      details.append(fields);
      const curveHost = element('div', { id: 'ed-look-curve' });
      const curveSelect = element('select', { id: 'ed-look-curve-preset' }, ...FXM.CURVES.map(([value, text]) => element('option', { value, textContent: text })));
      curveSelect.dataset.edMutate = '';
      curveSelect.onchange = () => {
        const clip = editable(); if (!clip) return;
        const entry = FXM.CURVES.find(c => c[0] === curveSelect.value);
        own(clip, { curve: entry?.[2] ? entry[2].map(pt => ({ ...pt })) : undefined });
        refresh();
      };
      let curveClip = null;
      const curveGraph = HMPEditorGraph(curveHost, { busy, change(points, dragging) {
        const clip = project.selected;
        if (!clip || busy()) return;
        own(clip, { curve: points.length ? points.map(pt => ({ ...pt })) : undefined });
        drawScene(playableTime(project.time), true);
        if (!dragging) { checkpoint(); queueWorkspaceSave(); }
      } });
      const curveBox = element('details', { id: 'ed-look-curve-box' }, element('summary', { textContent: 'Brightness curve (all colours)' }),
        element('p', { className: 'ed-soft', textContent: 'Drag on the graph to bend the brightness. With no points the picture is unchanged.' }),
        element('div', { className: 'ed-fields' }, element('label', {}, 'Curve shape ', curveSelect)), curveHost);
      details.append(curveBox);
      const reset = element('button', { id: 'ed-look-reset', type: 'button', textContent: 'Reset color tools and filters' });
      reset.dataset.edMutate = '';
      reset.onclick = () => {
        const clip = editable(); if (!clip) return;
        clip.look = undefined;
        if (clip.curves) { const curves = { ...clip.curves }; for (const key of FXM.KEYS) delete curves[key]; clip.curves = curves; }
        refresh();
      };
      details.append(reset);
      $('ed-color-settings').after(details);
      syncLookHooks.push(clip => {
        for (const [key, { input, readout }] of sliders) { input.value = clip.look?.[key] ?? FXM.SPEC[key].value; readout.textContent = input.value; }
        keyMode.value = clip.look?.key || 'off';
        for (const row of keyRows) row.hidden = keyMode.value === 'off';
        mirror.box.checked = !!clip.look?.mirror; flip.box.checked = !!clip.look?.flip;
        curveSelect.value = 'none';
        curveGraph.show({ xlabel: 'Input brightness (0–255)', ylabel: 'Output brightness (0–1)', min: 0, max: 1, base: 0.5, position: 0.5,
          toDisplay: x => Math.round(x * 255), fromDisplay: v => v / 255 }, clip.look?.curve, curveClip !== clip);
        curveClip = clip;
      });
      const bar = $('ed-add-vtrack').parentElement;
      const adj = element('button', { id: 'ed-add-adjust', type: 'button', textContent: 'Add adjustment layer', title: 'A clip that changes the color of everything below it (use the color tools on it)' });
      adj.dataset.edMutate = '';
      adj.onclick = () => {
        if (busy()) return;
        const text = { value: '', size: 10, color: '#ffffff', adjust: true };
        const asset = { kind: 'image', file: { name: 'Adjustment layer' }, width: canvas.width, height: canvas.height, length: 5, text, media: element('canvas', { width: 1, height: 1 }) };
        insertClip(asset);
        const clip = project.selected;
        if (clip) { clip.color = { ...COLORS.defaults }; applyClipColor(clip); setStatus('Adjustment layer added. It changes everything below it; use the color tools to set the look.'); refresh(); }
      };
      bar.append(adj);
    }

    if (globalThis.__HMP_EDITOR_TEST) globalThis.__edTest = { drawScene, project, canvas, ctx, playableTime, valueAt, refresh, undo, redo };

    // ================= Wave 3b: transitions =================
    {
      const details = element('details', { id: 'ed-trans-settings' }, element('summary', { textContent: 'Transition into this clip' }));
      details.dataset.edVisual = '';
      const type = element('select', { id: 'ed-trans-type' }, ...TRN.TYPES.map(([value, text]) => element('option', { value, textContent: text })));
      const dur = element('input', { id: 'ed-trans-dur', type: 'number', min: 0.1, max: 10, step: 0.1, value: 1 });
      const easing = element('select', { id: 'ed-trans-ease' }, ...TRN.EASES.map(([value, text]) => element('option', { value, textContent: text })));
      const add = element('button', { id: 'ed-trans-add', type: 'button', textContent: 'Add transition', title: 'Overlap this clip with the one before it and blend them with the chosen transition' });
      const remove = element('button', { id: 'ed-trans-remove', type: 'button', textContent: 'Remove transition' });
      for (const el of [type, dur, easing, add, remove]) el.dataset.edMutate = '';
      details.append(element('div', { className: 'ed-fields' }, element('label', {}, 'Kind ', type), element('label', {}, 'Length (s) ', dur), element('label', {}, 'Speed curve ', easing)),
        element('div', { className: 'ed-actions' }, add, remove));
      details.append(element('p', { className: 'ed-soft', textContent: 'The clip is moved so that it overlaps the clip before it. Put both clips on the same track, or the clip with the transition above the other.' }));
      $('ed-look-settings').after(details);
      syncLookHooks.push(clip => {
        const t = clip.trans;
        if (t) { type.value = t.type; dur.value = t.dur; easing.value = t.ease || 'linear'; }
        remove.disabled = !t;
        add.textContent = t ? 'Change transition' : 'Add transition';
      });
      add.onclick = () => {
        const clip = project.selected;
        if (!clip || busy()) return;
        if (lockedClip(clip)) { lockNote(); return; }
        const sound = kindOf(clip) === 'audio';
        if (sound) { setStatus('Transitions are for pictures. Select a video or photo clip. For sound use Crossfade.'); return; }
        const candidates = project.clips.filter(other => other !== clip && !other.asset.text && kindOf(other) !== 'audio' &&
          (other.start < clip.start || (other.start === clip.start && project.clips.indexOf(other) < project.clips.indexOf(clip))))
          .sort((a, b) => b.start - a.start || project.clips.indexOf(b) - project.clips.indexOf(a));
        const previous = candidates.find(other => other.track === clip.track) || candidates[0];
        if (!previous) { setStatus('Add a clip before this one on the timeline, then add the transition.'); return; }
        const length = clamp(Number(dur.value) || 1, 0.1, Math.min(10, lengthOf(previous), lengthOf(clip)));
        const incomingAudio = alignedDetachedAudio(clip), outgoingAudio = alignedDetachedAudio(previous);
        const start = milliseconds(endOf(previous) - length);
        for (const incoming of [clip, incomingAudio]) if (incoming) {
          incoming.start = start;
          incoming.fade = crossFade(incoming, 'in', length);
        }
        for (const outgoing of [previous, outgoingAudio]) if (outgoing) outgoing.fade = crossFade(outgoing, 'out', length);
        clip.trans = { type: type.value, dur: length, ease: easing.value };
        const index = project.clips.indexOf(clip), before = project.clips.indexOf(previous);
        if (index < before) { project.clips.splice(index, 1); project.clips.splice(before, 0, clip); }
        project.time = clip.start;
        setStatus('Transition added: ' + TRN.TYPES.find(t => t[0] === type.value)[1] + ', ' + length.toFixed(2) + ' s.');
        refresh();
      };
      remove.onclick = () => {
        const clip = project.selected;
        if (!clip?.trans || busy() || lockedClip(clip)) return;
        delete clip.trans;
        if (clip.fade) { const f = { ...clip.fade }; delete f.in; clip.fade = Object.keys(f).some(k => f[k]) ? f : undefined; }
        setStatus('Transition removed. The clips still overlap; use Delete range or move the clip if you want a gap.');
        refresh();
      };
    }

    // ================= Wave 3d: transport, shuttle keys, jumps, in/out =================
    // Keys act only while the editor window has focus and not inside a text box. They stop at the editor (stopPropagation),
    // so they never reach the main player's shortcuts.
    let shuttle = null, shuttleStamp = 0;
    const rateOut = element('output', { id: 'ed-rate', textContent: 'Paused' });
    rateOut.setAttribute('aria-live', 'polite');
    function showRate() {
      rateOut.textContent = shuttle ? (shuttle.dir < 0 ? 'Reverse ' : 'Forward ') + shuttle.rate + '×' : play ? 'Playing 1×' : 'Paused';
    }
    function stopShuttle() {
      if (!shuttle) return;
      cancelAnimationFrame(shuttle.raf); shuttle = null;
      pauseVideoElements(); showRate(); void stillPreview();
    }
    function shuttleTick(now) {
      const s = shuttle;
      if (!s) return;
      const dt = Math.min(0.25, (now - s.last) / 1000); s.last = now;
      const end = duration();
      const t = clamp(project.time + s.dir * s.rate * dt, 0, end);
      project.time = t; updateTimeDisplay();
      if (project.selected && $('ed-automation').open) showGraphs(project.selected);
      if (now - s.drawn > 90 || t <= 0 || t >= end) { s.drawn = now; void stillPreview(); }
      if ((s.dir < 0 && t <= 0) || (s.dir > 0 && t >= end)) { setStatus(s.dir < 0 ? 'Reached the start.' : 'Reached the end.'); stopShuttle(); return; }
      s.raf = requestAnimationFrame(shuttleTick);
    }
    function startShuttle(dir, rate) {
      if (task || pendingImports || !duration()) return;
      if (play) play.abort(abortError());
      if (shuttle) cancelAnimationFrame(shuttle.raf);
      shuttle = { dir, rate, last: performance.now(), drawn: 0, raf: 0 };
      shuttle.raf = requestAnimationFrame(shuttleTick);
      showRate();
      setStatus((dir < 0 ? 'Playing backwards at ' : 'Playing forward at ') + rate + '× (picture only). Press K to pause.');
    }
    function pressJ() {
      if (task || pendingImports) return;
      if (shuttle?.dir < 0) { shuttle.rate = Math.min(8, shuttle.rate * 2); showRate(); setStatus('Backwards at ' + shuttle.rate + '×.'); }
      else startShuttle(-1, 1);
    }
    function pressL() {
      if (task || pendingImports) return;
      if (shuttle?.dir > 0) { shuttle.rate = Math.min(8, shuttle.rate * 2); showRate(); setStatus('Forward at ' + shuttle.rate + '×.'); }
      else if (play) startShuttle(1, 2);
      else { stopShuttle(); void togglePlayback(); }
    }
    function pressK() { stopShuttle(); if (play) play.abort(abortError()); showRate(); }
    const frameTime = delta => { const t = clamp(Math.round(project.time * FPS) / FPS + delta / FPS, 0, duration()); scrubTo(t); };
    const cuts = () => [...new Set(project.clips.flatMap(c => [milliseconds(c.start), milliseconds(endOf(c))]))].sort((a, b) => a - b);
    function jump(list, dir) {
      if (busy()) return;
      const t = project.time, target = dir < 0 ? [...list].reverse().find(x => x < t - 0.0005) : list.find(x => x > t + 0.0005);
      if (target === undefined) { setStatus(dir < 0 ? 'No earlier ' + (list === project.markers ? 'marker.' : 'cut.') : 'No later ' + (list === project.markers ? 'marker.' : 'cut.')); return; }
      scrubTo(target);
    }
    function clearIn() { const r = validRange(); if (!r) return; if (r.end >= duration() - 0.001) clearRange(); else setRange(0, r.end); setStatus('In point cleared.'); }
    function clearOut() { const r = validRange(); if (!r) return; if (r.start <= 0.001) clearRange(); else setRange(r.start, duration()); setStatus('Out point cleared.'); }
    function playInOut() {
      const r = validRange();
      if (!r) { setStatus('Set an in point (I) and an out point (O) first.'); return; }
      if (busy()) { if (play) play.abort(abortError()); return; }
      stopShuttle(); void togglePlayback({ inOut: true });
    }
    {
      const bar = element('div', { className: 'ed-actions ed-transport', role: 'group' });
      bar.setAttribute('aria-label', 'Playback controls');
      const button = (id, text, title, action) => { const b = element('button', { id, type: 'button', textContent: text, title }); b.onclick = action; bar.append(b); return b; };
      button('ed-to-start', 'To start', 'Jump to the start (Home)', () => { stopShuttle(); if (!busy()) scrubTo(0); });
      button('ed-prev-cut', 'Previous cut', 'Jump to the previous clip edge (Up arrow)', () => jump(cuts(), -1));
      button('ed-frame-back', '−1 frame', 'Back one frame (comma)', () => frameTime(-1));
      button('ed-rev', 'Reverse (J)', 'Play backwards; press again to go faster', pressJ);
      button('ed-pause', 'Pause (K)', 'Pause', pressK);
      button('ed-fwd', 'Forward (L)', 'Play; press again to go faster', pressL);
      button('ed-frame-fwd', '+1 frame', 'Forward one frame (period)', () => frameTime(1));
      button('ed-next-cut', 'Next cut', 'Jump to the next clip edge (Down arrow)', () => jump(cuts(), 1));
      button('ed-to-end', 'To end', 'Jump to the end (End)', () => { stopShuttle(); if (!busy()) scrubTo(duration()); });
      button('ed-play-inout', 'Play in to out', 'Play only the selected range once (P)', playInOut);
      const loop = element('input', { id: 'ed-loop-all', type: 'checkbox' });
      bar.append(element('label', {}, loop, ' Loop playback'), element('span', { className: 'ed-soft ed-rate-wrap' }, 'Speed: ', rateOut));
      loop.title = 'Start again from the beginning (or the selection) when playback reaches the end';
      dialog.querySelector('.ed-preview-bar').after(bar);
      dialog.addEventListener('pointerdown', () => { if (shuttle) stopShuttle(); }, true);
    }
    dialog.addEventListener('keydown', event => {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || target?.isContentEditable) return;
      const key = event.key, lower = key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
      const take = fn => { event.preventDefault(); event.stopPropagation(); fn(); };
      if (!mod && !event.altKey && !event.shiftKey) {
        if (lower === 'j') take(pressJ);
        else if (lower === 'k') take(pressK);
        else if (lower === 'l') take(pressL);
        else if (lower === 'p') take(playInOut);
        else if (key === ',') take(() => { if (!busy()) frameTime(-1); });
        else if (key === '.') take(() => { if (!busy()) frameTime(1); });
        else if (key === 'ArrowUp') take(() => jump(cuts(), -1));
        else if (key === 'ArrowDown') take(() => jump(cuts(), 1));
        else if (key === '[') take(() => jump(project.markers, -1));
        else if (key === ']') take(() => jump(project.markers, 1));
        else if (key === 'Home') take(() => { stopShuttle(); if (!busy()) scrubTo(0); });
        else if (key === 'End') take(() => { stopShuttle(); if (!busy()) scrubTo(duration()); });
        else if (lower === 'i' && !busy()) take(() => setRange(project.time, validRange()?.end ?? Math.max(duration(), project.time + 1)));
        else if (lower === 'o' && !busy()) take(() => setRange(validRange()?.start ?? 0, project.time));
      } else if (mod && !event.altKey && !event.shiftKey && lower === 'i') take(() => { if (!busy()) clearIn(); });
      else if (mod && !event.altKey && !event.shiftKey && lower === 'o') take(() => { if (!busy()) clearOut(); });
    });

    // ================= Shortcuts that work anywhere in the editor, and the "?" sheet =================
    // (Existing keys stay as they are: J K L, P, comma and period, Up/Down, [ and ] = marker jumps, I and O, Ctrl+D, S, M, X, Ctrl+Z/Y/X/C/V.)
    {
      const KEYS = globalThis.HmpEditorShortcuts;
      function trimToPlayhead(edge) {
        const clip = project.selected;
        if (!clip || busy()) { if (!clip) setStatus('Click a clip first.'); return; }
        if (lockedClip(clip)) { lockNote(); return; }
        const t = project.time, edgeTime = edge === 'left' ? clip.start : endOf(clip);
        if (!(t > clip.start + 0.01 && t < endOf(clip) - 0.01)) { setStatus('Move the playhead inside the selected clip first.'); return; }
        const initial = { ...clip, length: lengthOf(clip) };
        applyTrim(clip, edge, t - edgeTime, initial, trimContext(clip, edge, initial, 'normal'));
        refresh();
        setStatus(edge === 'left' ? 'Trimmed the start of the clip to the playhead.' : 'Trimmed the end of the clip to the playhead.');
      }
      const spaceTarget = t => !t || (!/^(INPUT|TEXTAREA|SELECT|SUMMARY|A)$/.test(t.tagName) && (t.tagName !== 'BUTTON' || !!t.closest('#ed-timeline')) && !t.isContentEditable);
      dialog.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || (KEYS ? KEYS.typing(event) : /^(TEXTAREA|SELECT)$/.test(event.target?.tagName || ''))) return;
        const key = event.key, lower = key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
        const take = fn => { event.preventDefault(); event.stopPropagation(); fn(); };
        if (key === ' ' && !mod && !event.altKey && spaceTarget(event.target)) take(() => { if (!busy() || play) void togglePlayback(); });
        else if (mod && !event.altKey && !event.shiftKey && lower === 's') take(() => { const b = $('ed-export'); if (b && !b.disabled && !busy()) b.click(); else setStatus('Add a clip first, then press Ctrl+S to export.'); });
        else if (mod && !event.altKey && lower === 'a' && !event.target.closest?.('#ed-timeline')) take(() => { if (!busy()) { setRange(0, duration()); rangeAnchor = 0; } });
        else if (!mod && !event.altKey && !event.shiftKey && lower === 'n') take(() => { const b = $('ed-snap'); b.checked = !b.checked; b.dispatchEvent(new Event('change', { bubbles: true })); setStatus(b.checked ? 'Snap is on.' : 'Snap is off.'); });
        else if (event.altKey && !mod && (key === 'ArrowLeft' || key === 'ArrowRight')) take(() => { if (!busy()) scrubTo(clamp(Math.round(project.time * FPS) / FPS + (key === 'ArrowLeft' ? -1 : 1) / FPS, 0, duration())); });
        else if (event.altKey && !mod && (key === '[' || key === ']')) take(() => trimToPlayhead(key === '[' ? 'left' : 'right'));
        else if (!mod && !event.altKey && (key === '+' || key === '=') && !event.target.closest?.('#ed-timeline')) take(() => zoomBy(1.5));
        else if (!mod && !event.altKey && (key === '-' || key === '_') && !event.target.closest?.('#ed-timeline')) take(() => zoomBy(1 / 1.5));
        else if (!mod && !event.altKey && (key === 'Delete' || key === 'Backspace') && !event.target.closest?.('#ed-timeline')) take(() => { if (busy()) return; if (validRange()) deleteRange(event.shiftKey); else removeClip(event.shiftKey); });
      });
      dialog.addEventListener('keyup', event => { if (event.key === ' ' && !event.ctrlKey && !event.metaKey && !event.altKey && event.target?.closest?.('#ed-timeline') && spaceTarget(event.target)) event.preventDefault(); }); // a focused clip button must not also "click" on Space
      if (KEYS) {
        const sheet = KEYS.attach({ dialog, title: 'Media editor', groups: [
          { name: 'Playback', items: [['Space', 'Play or pause'], ['K', 'Pause'], ['J / L', 'Play backwards / forwards (press again for faster)'], ['P', 'Play the selected range'], ['Home / End', 'Go to the start / end'], [', / .', 'Back / forward one frame'], ['Alt + Left / Right', 'Back / forward one frame'], ['Up / Down', 'Previous / next cut'], ['[ / ]', 'Previous / next marker']] },
          { name: 'Edit', items: [['S', 'Split the clip at the playhead'], ['Delete / Backspace / X', 'Delete the selection or the selected clip'], ['Shift + Delete', 'Delete and close the gap'], ['Ctrl + D', 'Duplicate the clip'], ['Ctrl + X / C / V', 'Cut, copy, paste'], ['Alt + [ / Alt + ]', 'Trim the start / end of the clip to the playhead'], [STRETCH_KEY + ' + drag right edge', 'Stretch the clip (change speed) instead of trimming'], ['I / O', 'Start / end of the time selection at the playhead'], ['Ctrl + A', 'Select the whole timeline'], ['Esc', 'Clear the selection']] },
          { name: 'Project', items: [['Ctrl + Z', 'Undo'], ['Ctrl + Shift + Z / Ctrl + Y', 'Redo'], ['Ctrl + S', 'Export'], ['M', 'Add a marker'], ['N', 'Turn snapping on or off'], ['+ / -', 'Zoom the timeline'], ['0', 'Show the whole timeline (timeline focused)'], ['Z', 'Zoom to the selection (timeline focused)'], ['?', 'Show this list']] }] });
        const head = dialog.querySelector('.ed-head');
        if (head) { const b = sheet.button(); head.insertBefore(b, $('ed-close')); }
        for (const [id, k] of [['ed-play', 'Space'], ['ed-export', 'Ctrl+S'], ['ed-remove', 'Delete'], ['ed-split', 'S'], ['ed-ripple', 'Shift+Delete'], ['ed-duplicate', 'Ctrl+D'], ['ed-add-marker', 'M']]) { const b = $(id); if (b) KEYS.tip(b, k); }
        KEYS.tip($('ed-snap')?.closest('label'), 'N');
      }
    }

    // ================= Wave 3b: aspect presets, background, fit modes, export presets =================
    const ASPECTS = [['16:9', 16, 9], ['9:16', 9, 16], ['1:1', 1, 1], ['4:5', 4, 5], ['4:3', 4, 3], ['21:9', 21, 9]];
    const even = v => Math.max(2, Math.round(v / 2) * 2);
    function aspectName() {
      const r = canvas.width / canvas.height;
      const hit = ASPECTS.find(([, a, b]) => Math.abs(r - a / b) / (a / b) < 0.006);
      return hit ? hit[0] : 'custom';
    }
    function fitGeometry(clip, mode) {
      const cw = canvas.width, ch = canvas.height, sw = clip.crop?.w || clip.asset.width || cw, sh = clip.crop?.h || clip.asset.height || ch;
      if (mode === 'stretch') return { x: 0, y: 0, w: cw, h: ch };
      const s = mode === 'fill' ? Math.max(cw / sw, ch / sh) : Math.min(cw / sw, ch / sh);
      const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
      return { x: Math.round((cw - w) / 2), y: Math.round((ch - h) / 2), w, h };
    }
    function fitClip(clip, mode) {
      Object.assign(clip, fitGeometry(clip, mode));
      clip.fitMode = mode;
      if (clip.curves) { const curves = { ...clip.curves }; for (const key of ['x', 'y', 'w', 'h']) delete curves[key]; clip.curves = Object.keys(curves).length ? curves : undefined; }
    }
    function setAspect(name) {
      const hit = ASPECTS.find(([n]) => n === name);
      if (!hit || busy()) return;
      const [, a, b] = hit, oldW = canvas.width, oldH = canvas.height, short = Math.min(oldW, oldH);
      const w = a >= b ? even(short * a / b) : even(short), h = a >= b ? even(short) : even(short * b / a);
      if (w > MAX_SIZE || h > MAX_SIZE) { setStatus('That shape would be larger than ' + MAX_SIZE + ' pixels. Make the output smaller first.'); return; }
      canvas.width = w; canvas.height = h;
      $('ed-canvas-w').value = w; $('ed-canvas-h').value = h;
      if ($('ed-aspect-refit').checked) {
        for (const clip of project.clips) {
          if (kindOf(clip) === 'audio') continue;
          if (clip.asset.text?.adjust) { Object.assign(clip, { x: 0, y: 0, w, h }); continue; }
          if (clip.asset.text) { clip.x = Math.round(clip.x * w / oldW); clip.y = Math.round(clip.y * h / oldH); continue; }
          fitClip(clip, clip.fitMode || 'fit');
        }
      }
      setStatus('Output shape set to ' + name + ' (' + w + ' x ' + h + ').');
      refresh();
    }
    // The area behind the pictures: a colour, or a blurred enlargement of the first picture.
    const BG = { small: null };
    function drawBackdrop(time) {
      const bg = project.bg, W = canvas.width, H = canvas.height;
      if (bg?.mode === 'blur') {
        const clip = visualClips().find(c => at(c, time) && !c.asset.text && c.crop);
        const media = clip?.preview;
        const image = media instanceof HTMLVideoElement && media.readyState < 2 ? seekFrames.get(media) : media;
        if (clip && image) {
          const sw = Math.max(8, Math.ceil(W / 24)), sh = Math.max(8, Math.ceil(H / 24));
          const small = BG.small ??= element('canvas', { width: 1, height: 1 });
          if (small.width !== sw || small.height !== sh) { small.width = sw; small.height = sh; }
          const g = small.getContext('2d');
          g.fillStyle = '#000'; g.fillRect(0, 0, sw, sh);
          const s = Math.max(sw / clip.crop.w, sh / clip.crop.h), dw = clip.crop.w * s, dh = clip.crop.h * s;
          g.drawImage(image, clip.crop.x, clip.crop.y, clip.crop.w, clip.crop.h, (sw - dw) / 2, (sh - dh) / 2, dw, dh);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(small, 0, 0, sw, sh, 0, 0, W, H);
          ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, 0, W, H);
          return;
        }
      }
      ctx.fillStyle = bg?.mode === 'color' && /^#[0-9a-f]{6}$/i.test(bg.color) ? bg.color : '#000';
      ctx.fillRect(0, 0, W, H);
    }
    {
      const fields = $('ed-canvas-w').closest('.ed-fields');
      const aspect = element('select', { id: 'ed-aspect', title: 'Shape of the finished video' },
        ...ASPECTS.map(([name]) => element('option', { value: name, textContent: name + ({ '16:9': ' (YouTube, TV)', '9:16': ' (phone, Reels, Shorts)', '1:1': ' (square)', '4:5': ' (portrait post)', '4:3': ' (classic)', '21:9': ' (wide screen)' })[name] })),
        element('option', { value: 'custom', textContent: 'Custom (use the width and height)' }));
      aspect.dataset.edMutate = '';
      aspect.onchange = () => { if (aspect.value !== 'custom') setAspect(aspect.value); };
      const refit = element('input', { id: 'ed-aspect-refit', type: 'checkbox', checked: true }); refit.dataset.edMutate = '';
      const bgMode = element('select', { id: 'ed-bg-mode' }, element('option', { value: 'black', textContent: 'Black' }),
        element('option', { value: 'color', textContent: 'A color' }), element('option', { value: 'blur', textContent: 'Blurred copy of the picture' }));
      const bgColor = element('input', { id: 'ed-bg-color', type: 'color', value: '#000000' });
      bgMode.dataset.edMutate = ''; bgColor.dataset.edMutate = '';
      const setBg = () => {
        if (busy()) return;
        project.bg = bgMode.value === 'black' ? undefined : { mode: bgMode.value, color: bgColor.value };
        bgColor.hidden = bgMode.value !== 'color';
        refresh();
      };
      bgMode.onchange = setBg; bgColor.onchange = setBg;
      fields.append(element('label', {}, 'Shape ', aspect), element('label', {}, 'Background ', bgMode, bgColor), element('label', {}, 'Re-fit clips when the shape changes ', refit));
      syncLookHooks.push(() => {
        aspect.value = aspectName();
        bgMode.value = project.bg?.mode || 'black'; bgColor.value = project.bg?.color || '#000000'; bgColor.hidden = bgMode.value !== 'color';
      });
      // Per-clip fit buttons.
      const acts = dialog.querySelector('.ed-clip-actions');
      for (const [mode, text, title] of [['fit', 'Fit to frame', 'Show the whole picture; empty areas show the background'],
        ['fill', 'Fill frame', 'Cover the whole frame; edges may be cut off'], ['stretch', 'Stretch to frame', 'Stretch the picture to the frame shape']]) {
        const b = element('button', { id: 'ed-fit-' + mode, type: 'button', textContent: text, title });
        b.dataset.edClipAction = ''; b.dataset.edVisual = '';
        b.onclick = () => {
          const clip = project.selected;
          if (!clip || busy() || kindOf(clip) === 'audio') return;
          if (lockedClip(clip)) { lockNote(); return; }
          fitClip(clip, mode); setStatus(text + ' applied.'); refresh();
        };
        acts.append(b);
      }
    }
    // ---- Export presets ----
    const EXPORT_KEY = 'hmp-editor-export-v1', BITS = { low: 0.04, medium: 0.08, high: 0.16 };
    const exportEls = {};
    function exportSettings() {
      const res = exportEls.res.value, fps = clamp(Number(exportEls.fps.value) || FPS, 1, 120), q = exportEls.quality.value;
      let w = canvas.width, h = canvas.height;
      if (res !== 'original') { const k = Number(res) / Math.min(w, h); w = even(w * k); h = even(h * k); }
      while (w * h > 64e6) { w = even(w * 0.9); h = even(h * 0.9); }
      const kbps = q === 'custom' ? clamp(Number(exportEls.kbps.value) || 5000, 100, 200000) : Math.max(100, Math.round(w * h * fps * BITS[q] / 1000));
      return { w, h, fps, kbps };
    }
    function exportEstimate() {
      const kind = $('ed-format').value, s = exportSettings();
      const span = validRange() && $('ed-export-range').checked ? Math.max(0, Math.min(validRange().end, duration()) - validRange().start) : duration();
      const audioOnly = kind === 'audio' || kind === 'mp3';
      const animated = !!globalThis.HMPConvertAV?.animated(kind);
      let bytes;
      if (kind === 'photo') bytes = s.w * s.h * 1.5;
      else if (kind === 'audio') bytes = span * RATE * 4;
      else if (kind === 'mp3') bytes = span * 192000 / 8;
      else if (animated) { const a = HMPConvertAV.ANIM[kind], w = Math.min(a.width, s.w), h = s.h * w / s.w; bytes = Math.min(span, a.seconds) * a.fps * w * h * a.bpp; }
      else bytes = span * (s.kbps + 160) * 125;
      const rate = Number(localStorage.getItem(EXPORT_KEY + '-speed')) || 0.07;
      const eta = audioOnly ? span * 0.05 : kind === 'photo' ? 1 : span * s.fps * (s.w * s.h / 1e6) * rate;
      const secs = Math.max(1, Math.round(eta));
      $('ed-exp-estimate').textContent = span <= 0 ? 'Add clips to see the size and time of the export.' :
        'Estimated size: about ' + C.fmtSize(bytes) + '. Estimated time: about ' + (secs >= 90 ? Math.round(secs / 60) + ' min' : secs + ' s') + '.' +
        (animated ? ' Animations keep up to ' + HMPConvertAV.ANIM[kind].seconds + ' s at ' + HMPConvertAV.ANIM[kind].fps + ' pictures per second, no sound.' : kind === 'video' || kind === 'mkv' || kind === 'mp4' ? ' Output: ' + s.w + ' x ' + s.h + ' at ' + s.fps + ' frames per second' + ( ', about ' + Math.round(s.kbps / 100) / 10 + ' Mbit/s.') : '');
    }
    function saveExportPrefs() {
      try { localStorage.setItem(EXPORT_KEY, JSON.stringify({ res: exportEls.res.value, fps: exportEls.fps.value, quality: exportEls.quality.value, kbps: exportEls.kbps.value, format: $('ed-format').value })); } catch {}
    }
    {
      const sel = (id, options, value) => { const s = element('select', { id }, ...options.map(([v, t]) => element('option', { value: v, textContent: t }))); s.value = value; return s; };
      exportEls.res = sel('ed-exp-res', [['original', 'Same as the preview'], ['480', '480p'], ['720', '720p (HD)'], ['1080', '1080p (Full HD)'], ['1440', '1440p (2K)'], ['2160', '4K (2160p)']], 'original');
      exportEls.fps = sel('ed-exp-fps', [['24', '24 frames per second (film)'], ['25', '25 (PAL)'], ['30', '30'], ['50', '50'], ['60', '60']], '30');
      exportEls.quality = sel('ed-exp-quality', [['low', 'Low (smaller file)'], ['medium', 'Medium'], ['high', 'High (bigger file)'], ['custom', 'Custom bitrate']], 'medium');
      exportEls.kbps = element('input', { id: 'ed-exp-kbps', type: 'number', min: 100, max: 200000, step: 100, value: 5000 });
      exportEls.kbps.setAttribute('aria-label', 'Video bitrate in kilobits per second');
      const kbpsLabel = element('label', {}, 'Bitrate (kbit/s) ', exportEls.kbps);
      const estimate = element('p', { id: 'ed-exp-estimate', className: 'ed-soft' });
      estimate.setAttribute('aria-live', 'polite');
      const details = element('details', { id: 'ed-export-settings', open: true }, element('summary', { textContent: 'Export settings' }),
        element('div', { className: 'ed-fields' }, element('label', {}, 'Size ', exportEls.res), element('label', {}, 'Frame rate ', exportEls.fps), element('label', {}, 'Quality ', exportEls.quality), kbpsLabel),
        element('p', { className: 'ed-soft', textContent: 'The size keeps the shape of the preview. To export only part of the timeline, select a range and tick "Export only the selection". Size, frame rate and quality apply to video formats.' }), estimate);
      const sync = () => {
        kbpsLabel.hidden = exportEls.quality.value !== 'custom';
        const kind = $('ed-format').value, audio = kind === 'audio' || kind === 'mp3', photo = kind === 'photo';
        for (const el of [exportEls.res, exportEls.fps, exportEls.quality, exportEls.kbps]) el.disabled = audio || (photo && el !== exportEls.res);
        exportEstimate();
      };
      for (const el of [exportEls.res, exportEls.fps, exportEls.quality, exportEls.kbps, $('ed-format'), $('ed-export-range')]) el.addEventListener('change', () => { sync(); saveExportPrefs(); });
      syncLookHooks.push(sync);
      $('ed-export').parentElement.before(details);
      try {
        const saved = JSON.parse(localStorage.getItem(EXPORT_KEY) || 'null');
        if (saved) {
          for (const [key, el] of [['res', exportEls.res], ['fps', exportEls.fps], ['quality', exportEls.quality], ['kbps', exportEls.kbps]]) if (saved[key] !== undefined) el.value = saved[key];
          if (saved.format && [...$('ed-format').options].some(o => o.value === saved.format)) $('ed-format').value = saved.format;
        }
      } catch {}
      sync();
    }

    if (globalThis.__HMP_EDITOR_TEST) Object.assign(globalThis.__edTest ??= {}, { exportSettings, fitGeometry, setAspect });

    // ================= Wave 3c: track faders, normalize track, waveforms, level meters =================
    const trackGain = track => track?.gainDb ? Math.pow(10, track.gainDb / 20) : 1;
    // Clips of one track share a track gain node (the fader); live preview can also meter each track.
    function queueTracks(context, destination, clips, start, end, clock, meters) {
      const groups = new Map();
      for (const clip of clips) { const key = clip.track || ''; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(clip); }
      const sources = [];
      for (const [id, group] of groups) {
        const node = context.createGain();
        node.gain.value = trackGain(trackById(id));
        node.connect(destination);
        if (meters) { const analyser = context.createAnalyser(); analyser.fftSize = 2048; node.connect(analyser); meters.tracks.set(id, analyser); }
        sources.push(...queueAudio(context, node, group, start, end, clock));
      }
      return sources;
    }
    // ---- Level meters (peak + RMS in dBFS, clip indicator) ----
    const METER_MIN = -60, meterBuf = new Float32Array(2048);
    const meterState = { clipped: false, last: null, hold: new Map() };
    const dbFs = x => globalThis.HmpAudioDsp.lin2db(x, 1e-7);   // hmp-audio-dsp.js: the one amplitude -> dB
    function readLevel(analyser) {
      analyser.getFloatTimeDomainData(meterBuf);
      let peak = 0, sum = 0;
      for (let i = 0; i < meterBuf.length; i++) { const v = meterBuf[i], a = v < 0 ? -v : v; if (a > peak) peak = a; sum += v * v; }
      return { peak, rms: Math.sqrt(sum / meterBuf.length) };
    }
    const meterX = (db, w) => clamp((db - METER_MIN) / -METER_MIN, 0, 1) * w;
    function paintMeter(canvasEl, levels, scale) {
      const g = canvasEl.getContext('2d'), w = canvasEl.width, h = canvasEl.height, rows = levels.length;
      g.fillStyle = '#10141b'; g.fillRect(0, 0, w, h);
      const rh = scale ? Math.floor((h - 10) / rows) : Math.floor(h / rows);
      levels.forEach((level, i) => {
        const y = i * rh, rms = dbFs(level.rms), peak = dbFs(level.peak);
        g.fillStyle = '#2c6e49'; g.fillRect(0, y + 1, meterX(rms, w), rh - 2);
        g.fillStyle = rms > -12 ? '#d6a431' : '#5fc58a'; g.fillRect(0, y + 1, meterX(Math.min(rms, -12), w), rh - 2);
        if (rms > -12) { g.fillStyle = rms > -3 ? '#d1495b' : '#d6a431'; g.fillRect(meterX(-12, w), y + 1, meterX(rms, w) - meterX(-12, w), rh - 2); }
        g.fillStyle = peak >= -0.1 ? '#ff4d5e' : '#ffffff'; g.fillRect(Math.max(0, meterX(peak, w) - 1), y, 2, rh);
      });
      if (scale) {
        g.fillStyle = '#9aa7b8'; g.font = '9px sans-serif';
        for (const db of [-60, -40, -20, -12, -6, -3, 0]) { const x = meterX(db, w); g.fillRect(x, h - 10, 1, 3); g.fillText(String(db), Math.min(w - 14, Math.max(0, x - 6)), h - 1); }
      }
    }
    function updateMeters() {
      const live = meterState.live;
      if (!live) return;
      const master = live.master.map(readLevel);
      const tracks = new Map([...live.tracks].map(([id, analyser]) => [id, readLevel(analyser)]));
      meterState.last = { master, tracks };
      const peak = Math.max(...master.map(l => l.peak));
      if (peak >= 0.9995) meterState.clipped = true;
      const held = Math.max(...master.map(l => dbFs(l.peak)), meterState.hold.get('m') ?? -Infinity);
      meterState.hold.set('m', Math.max(held - 0.6, -Infinity));
      paintMeter($('ed-master-meter'), master, true);
      $('ed-master-db').textContent = 'Peak ' + (Number.isFinite(dbFs(peak)) ? dbFs(peak).toFixed(1) : '−∞') + ' dBFS, RMS ' +
        (Number.isFinite(dbFs(Math.max(...master.map(l => l.rms)))) ? dbFs(Math.max(...master.map(l => l.rms))).toFixed(1) : '−∞') + ' dBFS';
      $('ed-meter-clip').dataset.on = meterState.clipped ? '1' : '';
      for (const canvasEl of timelineEl.querySelectorAll('.ed-track-meter')) {
        const level = tracks.get(canvasEl.dataset.track);
        paintMeter(canvasEl, [level || { peak: 0, rms: 0 }], false);
      }
    }
    function clearMeters() {
      meterState.live = null;
      paintMeter($('ed-master-meter'), [{ peak: 0, rms: 0 }, { peak: 0, rms: 0 }], true);
      for (const canvasEl of timelineEl.querySelectorAll('.ed-track-meter')) paintMeter(canvasEl, [{ peak: 0, rms: 0 }], false);
    }
    // ---- Waveform peaks: 50 min/max buckets per second, cached on the asset (bounded: files up to 20 minutes / 120 MB) ----
    const PEAKS_PER_SEC = 50, peakQueue = [];
    let peakBusy = false, peakTimer = 0;
    function wantsWaveform(asset) { return !asset.text && asset.kind !== 'image' && asset.file instanceof Blob; }
    function ensurePeaks(asset) {
      if (!wantsWaveform(asset) || asset.peaks || asset.peaksState) return;
      if (asset.file.size > 120 * 1024 * 1024 || asset.length > 20 * 60) { asset.peaksState = 'skipped'; return; }
      asset.peaksState = 'queued'; peakQueue.push(asset);
      void pumpPeaks();
    }
    async function pumpPeaks() {
      if (peakBusy) return;
      peakBusy = true;
      try {
        while (peakQueue.length) {
          const asset = peakQueue.shift();
          try {
            const buffer = asset.audioBuffer ?? await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await asset.file.arrayBuffer());
            const rate = buffer.sampleRate, size = Math.max(1, Math.floor(rate / PEAKS_PER_SEC)), count = Math.ceil(buffer.length / size);
            const min = new Float32Array(count), max = new Float32Array(count);
            const planes = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
            let slice = performance.now();
            for (let b = 0; b < count; b++) {
              let lo = 1, hi = -1;
              const end = Math.min(buffer.length, (b + 1) * size);
              for (const plane of planes) for (let i = b * size; i < end; i++) { const v = plane[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
              if (hi < lo) { lo = 0; hi = 0; }
              min[b] = lo; max[b] = hi;
              if (performance.now() - slice > 12) { await new Promise(r => setTimeout(r, 0)); slice = performance.now(); }
            }
            asset.peaks = { min, max, count };
            asset.peaksState = 'ready';
          } catch { asset.peaksState = 'failed'; }
        }
      } finally { peakBusy = false; }
      clearTimeout(peakTimer);
      peakTimer = setTimeout(() => { if (dialog.open) { drawTimeline(); drawAssets(); } }, 80);
    }
    function waveCanvas(clip, rowH) {
      const asset = clip.asset;
      if (!wantsWaveform(asset) || !hasSound(clip)) return null;
      if (!asset.peaks) { ensurePeaks(asset); return null; }
      const boxPx = lengthOf(clip) * tl.pps;
      if (!(boxPx >= 4)) return null;
      const leftPx = clip.start * tl.pps, from = Math.max(0, tl.winFrom * tl.pps - leftPx), to = Math.min(boxPx, tl.winTo * tl.pps - leftPx, from + 6000);
      const width = Math.floor(to - from);
      if (width < 2) return null;
      const el = element('canvas', { className: 'ed-wave', width, height: Math.max(8, rowH - 8) });
      el.style.left = from + 'px'; el.style.width = width + 'px'; el.setAttribute('aria-hidden', 'true');
      const g = el.getContext('2d'), mid = el.height / 2, len = lengthOf(clip), peaks = asset.peaks;
      const gainScale = clamp(clip.volume * T.gainLinear(clip), 0, 1.5);
      g.fillStyle = kindOf(clip) === 'audio' ? '#e3c9f5' : '#b9cdf5';
      for (let x = 0; x < width; x++) {
        const t0 = clip.start + (from + x) / boxPx * len, t1 = clip.start + Math.min(len, (from + x + 1) / boxPx * len);
        let s0 = sourceTime(clip, t0), s1 = sourceTime(clip, Math.max(t0, t1 - 1e-6));
        if (s0 > s1) [s0, s1] = [s1, s0];
        const i0 = clamp(Math.floor(s0 * PEAKS_PER_SEC), 0, peaks.count - 1), i1 = clamp(Math.floor(s1 * PEAKS_PER_SEC), i0, peaks.count - 1);
        let lo = 1, hi = -1;
        for (let i = i0; i <= i1; i++) { if (peaks.min[i] < lo) lo = peaks.min[i]; if (peaks.max[i] > hi) hi = peaks.max[i]; }
        if (hi < lo) continue;
        const top = mid - Math.min(1, hi * gainScale) * mid, bottom = mid - Math.max(-1, lo * gainScale) * mid;
        g.fillRect(x, top, 1, Math.max(1, bottom - top));
      }
      return el;
    }
    // ---- Filmstrip: thumbnails along video clips (made lazily one frame at a time, kept in a small bounded memory cache) ----
    const FILM_W = 96, FILM_H = 54, FILM_BYTES = FILM_W * FILM_H * 4, FILM_BUDGET = 12 * 1024 * 1024, FILM_MAX_TILES = 200, FILM_STEPS = [0.25, 0.5, 1, 2, 5, 10, 30, 60];
    const filmCache = new Map(), filmLive = new Set(), filmQueue = [], filmQueued = new Set(), filmStats = { generated: 0, evicted: 0, failed: 0 };
    let filmBusy = false, filmVideo = null, filmVideoAsset = null;
    const filmStep = span => FILM_STEPS.find(step => step >= span / 2) || FILM_STEPS[FILM_STEPS.length - 1];
    function filmRelease() {
      filmQueue.length = 0; filmQueued.clear(); filmLive.clear(); filmCache.clear();
      if (filmVideo) { filmVideo.pause(); filmVideo.removeAttribute('src'); filmVideo.load(); }
      filmVideo = null; filmVideoAsset = null;
    }
    dialog.addEventListener('close', filmRelease);
    function paintFilm(entry) {
      const { el, clip, from, width, tile, boxPx } = entry, g = el.getContext('2d'), asset = clip.asset, len = lengthOf(clip);
      g.fillStyle = '#1b2438'; g.fillRect(0, 0, el.width, el.height);
      const step = filmStep(Math.abs(sourceTime(clip, clip.start + tile / boxPx * len) - sourceTime(clip, clip.start)) || 1);
      for (let x = 0, i = 0; x < width; x += tile, i++) {
        const mid = from + x + Math.min(tile, width - x) / 2;
        const t = clamp(sourceTime(clip, clip.start + Math.min(1, mid / boxPx) * len), 0, Math.max(0, (asset.length || 1) - 0.05));
        const bucket = Math.round(t / step), key = assetId(asset) + '|' + step + '|' + bucket;
        const frame = filmCache.get(key);
        if (frame) {
          filmCache.delete(key); filmCache.set(key, frame);
          const k = Math.max(tile / FILM_W, el.height / FILM_H), w = FILM_W * k, h = FILM_H * k;
          g.save(); g.beginPath(); g.rect(x, 0, tile, el.height); g.clip(); g.drawImage(frame, x + (tile - w) / 2, (el.height - h) / 2, w, h); g.restore();
        } else if (!filmQueued.has(key) && !asset.filmFailed) { filmQueued.add(key); filmQueue.push({ key, asset, time: Math.min(bucket * step, Math.max(0, (asset.length || 1) - 0.05)), entry }); }
      }
      if (filmQueue.length) setTimeout(filmPump, 0);
    }
    async function filmFrame(job) {
      const asset = job.asset;
      if (!filmVideo) { filmVideo = document.createElement('video'); filmVideo.muted = true; filmVideo.preload = 'auto'; filmVideo.playsInline = true; }
      const v = filmVideo;
      if (filmVideoAsset !== asset) {
        filmVideoAsset = null;
        v.src = asset.url;
        await withTimeout(new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('film')); }), 8000);
        filmVideoAsset = asset;
      }
      v.currentTime = job.time;
      await withTimeout(new Promise(res => { v.onseeked = res; }), 4000);
      const c = element('canvas', { width: FILM_W, height: FILM_H }), g = c.getContext('2d');
      const k = Math.max(FILM_W / (v.videoWidth || FILM_W), FILM_H / (v.videoHeight || FILM_H));
      g.drawImage(v, (FILM_W - v.videoWidth * k) / 2, (FILM_H - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
      return c;
    }
    async function filmPump() {
      if (filmBusy || !dialog.open) return;
      if (busy()) { setTimeout(filmPump, 700); return; }
      filmBusy = true;
      try {
        while (filmQueue.length && dialog.open) {
          // newest requests first: they belong to what is on screen now
          const job = filmQueue.pop(); filmQueued.delete(job.key);
          if (!job.entry.el.isConnected || filmCache.has(job.key)) continue;
          try {
            filmCache.set(job.key, await filmFrame(job)); filmStats.generated++;
            while (filmCache.size * FILM_BYTES > FILM_BUDGET) { filmCache.delete(filmCache.keys().next().value); filmStats.evicted++; }
          } catch { job.asset.filmFailed = true; filmStats.failed++; filmVideoAsset = null; filmQueue.length = 0; filmQueued.clear(); }
          for (const entry of filmLive) { if (!entry.el.isConnected) filmLive.delete(entry); else paintFilm(entry); }
          await new Promise(r => setTimeout(r, 20));
        }
      } finally { filmBusy = false; }
    }
    function filmCanvas(clip, rowH) {
      const asset = clip.asset;
      if (kindOf(clip) !== 'video' || asset.kind !== 'video' || asset.missing || asset.text || !(asset.file instanceof Blob) || asset.filmFailed) return null;
      const boxPx = lengthOf(clip) * tl.pps;
      if (!(boxPx >= 24)) return null;
      const leftPx = clip.start * tl.pps, from = Math.max(0, tl.winFrom * tl.pps - leftPx), to = Math.min(boxPx, tl.winTo * tl.pps - leftPx, from + 6000);
      const width = Math.floor(to - from);
      if (width < 8) return null;
      const height = Math.max(8, rowH - 8);
      const tile = Math.max(Math.round(height * 16 / 9), Math.ceil(width / FILM_MAX_TILES));
      const el = element('canvas', { className: 'ed-film', width, height });
      el.style.left = from + 'px'; el.style.width = width + 'px'; el.setAttribute('aria-hidden', 'true');
      const entry = { el, clip, from, width, tile, boxPx };
      filmLive.add(entry);
      queueMicrotask(() => { if (el.isConnected) paintFilm(entry); else filmLive.delete(entry); });
      return el;
    }
    globalThis.__HMP_EDITOR_TEST && Object.assign(globalThis.__edTest ??= {}, { filmCache, filmStats, filmLive });
    // ---- Track fader (dB) and Normalize track ----
    async function normalizeTrack(track) {
      if (busy()) return;
      const clips = project.clips.filter(c => c.track === track.id && hasSound(c));
      if (!clips.length) { setStatus('There is no sound on ' + track.name + ' to normalize.'); return; }
      const controller = task = new AbortController(), signal = controller.signal;
      ++previewEpoch; syncControls(); setStatus('Measuring ' + track.name + '…');
      try {
        const failed = await prepareAudio(signal);
        if (failed.length) throw new Error('Audio could not be decoded for ' + failed.join(', ') + '.');
        const from = Math.min(...clips.map(c => c.start)), to = Math.max(...clips.map(endOf));
        const meter = await measureMix(clips, from, to, signal);
        signal.throwIfAborted();
        const peak = meter.peakDb();
        if (!Number.isFinite(peak)) throw new Error(track.name + ' is silent, so there is nothing to normalize.');
        const target = -1, next = clamp(target - peak, -60, 12);
        task = null;
        if (Math.abs(next) < 0.005) delete track.gainDb; else track.gainDb = Math.round(next * 100) / 100;
        setStatus(track.name + ': loudest peak was ' + peak.toFixed(2) + ' dBFS. Fader set to ' + (next >= 0 ? '+' : '') + next.toFixed(2) + ' dB so the peak is now ' + (peak + next).toFixed(2) + ' dBFS.' +
          (peak + next > target + 0.05 ? ' The fader limit of +12 dB was reached.' : ''));
        refresh();
      } catch (error) {
        setStatus(error.name === 'AbortError' ? 'Normalize cancelled. Nothing was changed.' : error.message);
      } finally { task = null; syncControls(); }
    }
    function faderRow(track) {
      const out = element('output', { textContent: T.formatDb(track.gainDb ?? 0) });
      const slider = element('input', { type: 'range', min: -60, max: 12, step: 0.5, value: track.gainDb ?? 0, className: 'ed-track-fader' });
      slider.setAttribute('aria-label', 'Volume of ' + track.name + ' in decibels'); slider.title = 'Track volume in dB (double-click for 0 dB)';
      slider.oninput = () => { const v = slider.valueAsNumber; if (v === 0) delete track.gainDb; else track.gainDb = v; out.textContent = T.formatDb(v); };
      slider.onchange = () => { if (!busy()) refresh(); };
      slider.ondblclick = () => { if (busy()) return; delete track.gainDb; refresh(); };
      slider.disabled = busy();
      const norm = element('button', { type: 'button', className: 'ed-track-flag', textContent: 'Norm', title: 'Normalize ' + track.name + ': set the fader so its loudest peak is -1 dBFS' });
      norm.setAttribute('aria-label', 'Normalize ' + track.name);
      norm.onclick = () => { void normalizeTrack(track); };
      const meter = element('canvas', { className: 'ed-track-meter', width: 100, height: 6 });
      meter.dataset.track = track.id; meter.setAttribute('aria-hidden', 'true');
      queueMicrotask(() => paintMeter(meter, [{ peak: 0, rms: 0 }], false));
      return element('div', { className: 'ed-track-row ed-fader-row' }, slider, out, norm, meter);
    }
    {
      const bar = $('ed-play-inout').parentElement;
      const meter = element('canvas', { id: 'ed-master-meter', width: 240, height: 34 });
      meter.setAttribute('role', 'img'); meter.setAttribute('aria-label', 'Master level meter, left and right, in dBFS');
      const clip = element('button', { id: 'ed-meter-clip', type: 'button', textContent: 'CLIP', title: 'Lights up when the sound reached 0 dBFS during preview. Click to reset.' });
      clip.onclick = () => { meterState.clipped = false; clip.dataset.on = ''; };
      const readout = element('output', { id: 'ed-master-db', textContent: 'Levels show while the preview plays.' });
      bar.after(element('div', { className: 'ed-meter-row' }, meter, clip, readout));
      paintMeter(meter, [{ peak: 0, rms: 0 }, { peak: 0, rms: 0 }], true);
    }
    globalThis.__HMP_EDITOR_TEST && Object.assign(globalThis.__edTest ??= {}, { meterState, queueTracks, readLevel });

    // ================= Wave 3c: media bin (thumbnails cached in OPFS, search, info, drag and drop, safe delete) =================
    const THUMB_DIR = 'hmp-editor-thumbs', THUMB_MAX_FILES = 300, THUMB_MAX_BYTES = 12 * 1024 * 1024;
    const thumbUrls = new Map(), thumbStats = { generated: 0, cached: 0 };
    let thumbChain = Promise.resolve(), thumbDirPromise = null;
    const fnv = text => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
    const thumbName = asset => fnv([asset.file.name, asset.file.size, asset.file.lastModified, asset.kind, asset.length].join('|')) + '.jpg';
    function thumbDir() {
      thumbDirPromise ??= (async () => {
        try { const root = await navigator.storage?.getDirectory?.(); return root ? await root.getDirectoryHandle(THUMB_DIR, { create: true }) : null; } catch { return null; }
      })();
      return thumbDirPromise;
    }
    async function trimThumbs(dir) {
      const entries = [];
      for await (const [name, handle] of dir.entries()) { if (handle.kind !== 'file') continue; const f = await handle.getFile(); entries.push({ name, size: f.size, time: f.lastModified }); }
      entries.sort((a, b) => a.time - b.time);
      let total = entries.reduce((sum, e) => sum + e.size, 0), count = entries.length;
      for (const e of entries) { if (count <= THUMB_MAX_FILES && total <= THUMB_MAX_BYTES) break; await dir.removeEntry(e.name).catch(() => {}); total -= e.size; count--; }
    }
    const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
    async function renderThumb(asset) {
      const c = element('canvas', { width: 96, height: 54 }), g = c.getContext('2d');
      g.fillStyle = '#10141b'; g.fillRect(0, 0, 96, 54);
      const cover = (image, w, h) => { const k = Math.max(96 / w, 54 / h); g.drawImage(image, (96 - w * k) / 2, (54 - h * k) / 2, w * k, h * k); };
      if (asset.kind === 'image') { const bmp = await createImageBitmap(asset.file); cover(bmp, bmp.width, bmp.height); bmp.close?.(); }
      else if (asset.kind === 'video') {
        const v = document.createElement('video');
        v.muted = true; v.preload = 'auto'; v.src = URL.createObjectURL(asset.file);
        try {
          await withTimeout(new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video')); }), 8000);
          v.currentTime = Math.min(1, (v.duration || 1) * 0.1);
          await withTimeout(new Promise(res => { v.onseeked = res; if (!v.seeking) res(); }), 5000);
          cover(v, v.videoWidth, v.videoHeight);
        } finally { URL.revokeObjectURL(v.src); v.removeAttribute('src'); v.load(); }
      } else {
        ensurePeaks(asset);
        for (let i = 0; i < 200 && !asset.peaks && asset.peaksState !== 'failed' && asset.peaksState !== 'skipped'; i++) await new Promise(r => setTimeout(r, 100));
        const peaks = asset.peaks;
        g.fillStyle = '#e3c9f5';
        if (peaks) for (let x = 0; x < 96; x++) {
          const i0 = Math.floor(x / 96 * peaks.count), i1 = Math.max(i0, Math.floor((x + 1) / 96 * peaks.count) - 1);
          let lo = 0, hi = 0;
          for (let i = i0; i <= i1 && i < peaks.count; i++) { if (peaks.min[i] < lo) lo = peaks.min[i]; if (peaks.max[i] > hi) hi = peaks.max[i]; }
          g.fillRect(x, 27 - hi * 25, 1, Math.max(1, (hi - lo) * 25));
        }
      }
      return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('thumb')), 'image/jpeg', 0.7));
    }
    // One thumbnail at a time, looked up in OPFS first; generated only when missing and then stored (the store is size-bounded).
    function thumbFor(asset) {
      if (asset.text || !(asset.file instanceof Blob)) return Promise.resolve(null);
      if (thumbUrls.has(asset)) return Promise.resolve(thumbUrls.get(asset));
      if (asset.thumbPending) return asset.thumbPending;
      asset.thumbPending = (thumbChain = thumbChain.then(async () => {
        if (thumbUrls.has(asset)) return thumbUrls.get(asset);
        let blob = null;
        const dir = await thumbDir(), name = thumbName(asset);
        try { if (dir) blob = await (await dir.getFileHandle(name)).getFile(); if (blob) thumbStats.cached++; } catch { blob = null; }
        if (!blob) {
          try { blob = await renderThumb(asset); thumbStats.generated++; } catch { return null; }
          try {
            if (dir) { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(blob); await w.close(); await trimThumbs(dir); }
          } catch {}
        }
        const url = URL.createObjectURL(blob);
        thumbUrls.set(asset, url);
        return url;
      }).catch(() => null)).finally(() => { asset.thumbPending = null; });
      return asset.thumbPending;
    }
    function binInfo(asset) {
      const m = Math.floor(asset.length / 60), s = Math.floor(asset.length % 60);
      const time = asset.kind === 'image' ? '' : ' · ' + m + ':' + String(s).padStart(2, '0');
      if (asset.missing) return 'File not found \u00b7 use \u201cMissing files\u2026\u201d to locate it';
      return (asset.kind === 'video' ? 'Video' : asset.kind === 'audio' ? 'Audio' : 'Photo') + (asset.kind === 'audio' ? '' : ' · ' + asset.width + '×' + asset.height) + time;
    }
    let binFilter = { text: '', kind: 'all' }, armedDelete = null;
    function deleteAsset(asset) {
      if (busy()) return;
      const used = project.clips.filter(c => c.asset === asset);
      if (used.length && armedDelete !== asset) {
        armedDelete = asset;
        setStatus('"' + asset.file.name + '" is used by ' + used.length + ' clip' + (used.length === 1 ? '' : 's') + ' on the timeline. Press "Delete anyway" to remove the file and those clips (Undo brings them back).');
        drawAssets();
        return;
      }
      armedDelete = null;
      if (used.some(lockedClip)) { lockNote(); return; }
      for (const clip of used) { project.clips.splice(project.clips.indexOf(clip), 1); clip.gamma?.remove(); }
      project.assets = project.assets.filter(a => a !== asset);
      if (project.selectedAsset === asset) project.selectedAsset = null;
      if (project.selected && used.includes(project.selected)) project.selected = null;
      project.time = Math.min(project.time, duration());
      setStatus('Removed ' + asset.file.name + ' from the project' + (used.length ? ' together with ' + used.length + ' clip' + (used.length === 1 ? '' : 's') : '') + '.');
      refresh();
    }
    function dropAsset(asset, time, track) {
      if (busy()) return;
      const soundOnly = asset.kind === 'audio';
      if (soundOnly !== (track.kind === 'audio')) { setStatus(soundOnly ? 'Sound files go on an audio track. Drop it on a track named Audio.' : 'Pictures and videos go on a video track. Drop it on a track named Video.'); return; }
      if (track.locked) { lockNote(); return; }
      project.time = time; project.activeTrack = track.id; project.selectedAsset = asset;
      insertClip(asset);
    }
    function bindDrop(lane, trackEl, track) {
      lane.ondragover = event => {
        const types = event.dataTransfer?.types || [];
        if (types.includes('application/x-hmp-asset') || types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; lane.classList.add('ed-drop'); }
      };
      lane.ondragleave = () => lane.classList.remove('ed-drop');
      lane.ondrop = event => {
        event.preventDefault(); lane.classList.remove('ed-drop');
        if (busy()) return;
        const time = milliseconds(timeAt(event, trackEl)), id = event.dataTransfer.getData('application/x-hmp-asset');
        if (id) { const asset = allAssets().find(a => String(assetId(a)) === id); if (asset) dropAsset(asset, time, track); }
        else if (event.dataTransfer.files?.length) { if (track.locked) { lockNote(); return; } project.time = time; project.activeTrack = track.id; void addFiles([...event.dataTransfer.files]); }
      };
    }
    {
      const panel = $('ed-assets').closest('section');
      const search = element('input', { id: 'ed-bin-search', type: 'search', placeholder: 'Search media' });
      search.setAttribute('aria-label', 'Search the media files by name');
      const kind = element('select', { id: 'ed-bin-kind' }, element('option', { value: 'all', textContent: 'All types' }), element('option', { value: 'video', textContent: 'Videos' }),
        element('option', { value: 'audio', textContent: 'Sound' }), element('option', { value: 'image', textContent: 'Photos' }));
      kind.setAttribute('aria-label', 'Show only one type of media');
      search.oninput = () => { binFilter.text = search.value; drawAssets(); };
      kind.onchange = () => { binFilter.kind = kind.value; drawAssets(); };
      $('ed-assets').before(element('div', { className: 'ed-bin-tools' }, search, kind));
      panel.ondragover = event => { if ((event.dataTransfer?.types || []).includes('Files')) { event.preventDefault(); panel.classList.add('ed-drop'); } };
      panel.ondragleave = event => { if (!panel.contains(event.relatedTarget)) panel.classList.remove('ed-drop'); };
      panel.ondrop = event => { event.preventDefault(); panel.classList.remove('ed-drop'); const files = [...(event.dataTransfer?.files || [])]; if (files.length) void addFiles(files); };
      globalThis.__HMP_EDITOR_TEST && Object.assign(globalThis.__edTest ??= {}, { thumbStats, thumbFor, dropAsset });
    }

    let opening;
    // Timeline panel layout: one slim toolbar (Split, Delete, Undo, Redo, Snap, zoom) right above the timeline; every other tool sits in two collapsible groups below it.
    function tidyTimelinePanel() {
      const panel = timelineEl.closest('section'); if (!panel || panel.dataset.tidy) return; panel.dataset.tidy = '1';
      const zoomBar = panel.querySelector('.ed-zoom-bar'), tools = $('ed-range-tools'), snap = $('ed-snap')?.closest('label');
      const mirror = (button, source) => { const sync = () => { button.disabled = source.disabled; }; sync(); new MutationObserver(sync).observe(source, { attributes: true, attributeFilter: ['disabled'] }); };
      const mk = (id, text, title, run, source) => { const b = element('button', { type: 'button', id, textContent: text, title }); b.setAttribute('aria-label', title); b.onclick = run; if (source) mirror(b, source); return b; };
      const edit = element('div', { className: 'hmp-group' },
        mk('ed-tl-split', 'Split', 'Split the selected clip at the playhead (S)', () => { const b = $('ed-split'); if (b && !b.disabled) b.click(); }, $('ed-split')),
        mk('ed-tl-delete', 'Delete', 'Delete the selected range or clip (Delete key)', () => { if (validRange()) deleteRange(false); else removeClip(false); }),
        mk('ed-tl-undo', 'Undo', 'Undo (Ctrl+Z)', () => undo(), $('ed-undo')), mk('ed-tl-redo', 'Redo', 'Redo (Ctrl+Y)', () => redo(), $('ed-redo')));
      if (snap) edit.append(snap);
      const view = element('div', { className: 'hmp-group' }); if (zoomBar) view.append(zoomBar);
      const toolbar = element('div', { className: 'hmp-toolbar ed-tl-toolbar', role: 'toolbar' }, edit, view); toolbar.setAttribute('aria-label', 'Timeline');
      timelineEl.before(toolbar);
      const group = (title, ...nodes) => { const d = element('details', { className: 'hmp-section ed-tools-group' }, element('summary', { textContent: title }), ...nodes); return d; };
      const rest = [...panel.children].filter(c => ![panel.querySelector('.ed-panel-head'), $('ed-empty'), $('ed-trim-hint'), toolbar, timelineEl, tools].includes(c) && !c.matches('details.ed-tools-group'));
      for (const extra of ['ed-zoom-sel', 'ed-zoom-text']) { const e = $(extra); if (e) rest.push(e); }
      // Speed: a labelled control (replaces the old stretch square on the clip), first in the clip tools
      if (tools && $('ed-speed-factor')) {
        const sl = $('ed-speed-factor').closest('label'), sb = $('ed-speed-apply');
        if (sl.firstChild?.nodeType === 3) sl.firstChild.textContent = 'Speed (\u00d7 faster) ';
        sl.title = 'How much faster the selected clip or range plays than now: 2 = twice as fast (half as long), 0.5 = half speed. The clip\u2019s exact speed is also in the Selected clip panel (Stretch %).';
        sb.textContent = 'Change speed';
        const now = element('output', { id: 'ed-speed-now', className: 'ed-dim' });
        tools.querySelector('#ed-range-info')?.after((() => { const row = element('div', { className: 'ed-actions ed-tool-row ed-speed-row' }, sl, sb, now); row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Speed'); return row; })());
      }
      { const hint = $('ed-trim-hint');
        if (hint) {
          hint.title = 'Drag a clip to move it (up or down to change track). Drag either side grip to trim (Shift = ripple, Alt = slip; Ctrl = roll on the left grip), the white dots to fade. ' + STRETCH_KEY + '+drag the right grip to stretch the clip (change its speed); on a touch screen, long-press the right grip. S splits, Ctrl+D duplicates, M adds a marker, Delete removes the selected clip.';
          hint.textContent = 'Drag a clip to move it, its side grips to trim. ' + STRETCH_KEY + '+drag the right grip: stretch (change speed). Right-click a clip for more. S splits, Delete removes.';
        } }
      const g1 = tools ? group('Clip tools: speed, gain, fades and selection', tools) : null, g2 = group('Tracks, markers, subtitles and titles', ...rest);
      timelineEl.after(...(g1 ? [g1] : []), g2);
      // transport buttons (jump, frame step, shuttle) and the level meter: one folded group under the preview bar
      const tr = dialog.querySelector('.ed-transport'), meter = dialog.querySelector('.ed-meter-row');
      if (tr) { const t = group('More playback controls', tr, ...(meter ? [meter] : [])); dialog.querySelector('.ed-preview-bar').after(t); }
    }
    tidyTimelinePanel();
    { // toolbar icons (shared set, hmp-editor-icons.js): text stays from 450 px up, icon only below
      const I = globalThis.HmpEditorIcons;
      if (I) {
        I.applyAll(dialog, { 'ed-tl-split': 'split', 'ed-tl-delete': 'delete', 'ed-tl-undo': 'undo', 'ed-tl-redo': 'redo', 'ed-export': 'save', 'ed-add-marker': 'marker' }); I.applyLabel($('ed-snap')?.closest('label'), 'snap');
        I.apply($('ed-play'), text => /pause/i.test(text) ? 'pause' : 'play');
        I.apply($('ed-zoom-in'), 'zoomIn', { iconOnly: true, label: 'Zoom in' }); I.apply($('ed-zoom-out'), 'zoomOut', { iconOnly: true, label: 'Zoom out' });
        I.apply($('ed-zoom-fit'), 'fit', { label: 'Show the whole timeline' });
      }
    }

    return {
      open() {
        if (!workspaceReady) {
          opening ||= restoreWorkspace().catch(error => { opening = null; setStatus('Saved workspace could not be restored: ' + error.message); throw error; });
          return opening.then(() => refresh());
        }
        refresh();
        return Promise.resolve();
      },
      beforeClose,
      close() {
        ++previewEpoch; play?.abort(abortError()); imports?.abort(abortError());
        // Decoded audio can be hundreds of MB; it is decoded again when needed.
        for (const asset of allAssets()) asset.audioBuffer = null;
        for (const clip of project.clips) clip.renderedAudio = null;
      },
    };
  }

  let editor;
  globalThis.hmpTools.register('media-editor', {
    open(dialog) {
      editor ??= createEditor(dialog);
      pauseMainPlayer();
      const stage = document.getElementById('stage');
      const position = () => {
        if (!dialog.open) return;
        const rect = stage.getBoundingClientRect();
        Object.assign(dialog.style, { top: rect.top + 'px', left: rect.left + 'px',
          width: rect.width + 'px', height: rect.height + 'px', right: 'auto', bottom: 'auto' });
      };
      position();
      if (!dialog._stageObserver) {
        dialog._stageObserver = new ResizeObserver(position);
        dialog._stageObserver.observe(stage);
      }
      void editor.open().catch(() => {});
    },
    beforeClose(_dialog, options) { return editor?.beforeClose(options) ?? true; },
    close() { editor?.close(); },
  });
})();
