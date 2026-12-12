/* Local browser media editor for HMP. */
(() => {
  'use strict';

  const RATE = 48000;
  const FPS = 30;
  const MAX_SIZE = 4096;
  const C = globalThis.HMPRecCommon;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const endOf = clip => clip.start + clip.out - clip.in;
  const stamp = () => C.stamp();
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

  function wavHeader(frames) {
    const bytes = frames * 4;
    const header = new Uint8Array(44);
    const view = new DataView(header.buffer);
    for (const [index, text] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
      header.set(new TextEncoder().encode(text), index);
    }
    for (const [offset, value] of [[4, bytes + 36], [16, 16], [24, RATE], [28, RATE * 4], [40, bytes]]) {
      view.setUint32(offset, value, true);
    }
    for (const [offset, value] of [[20, 1], [22, 2], [32, 4], [34, 16]]) view.setUint16(offset, value, true);
    return header;
  }

  function pcm16(buffer) {
    const bytes = new Uint8Array(buffer.length * 4);
    const output = new DataView(bytes.buffer);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const sample = value => clamp(Math.round(value * 32768), -32768, 32767);
    for (let frame = 0; frame < buffer.length; frame++) {
      output.setInt16(frame * 4, sample(left[frame]), true);
      output.setInt16(frame * 4 + 2, sample(right[frame]), true);
    }
    return bytes;
  }

  function queueAudio(context, destination, clips, start, end, clock) {
    const sources = [];
    for (const clip of clips) {
      const buffer = clip.asset.audioBuffer;
      const begin = Math.max(start, clip.start);
      const from = clip.in + begin - clip.start;
      const length = Math.min(end, endOf(clip)) - begin;
      if (!buffer || !clip.volume || length <= 0 || from >= buffer.duration) continue;
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = clip.volume;
      source.connect(gain).connect(destination);
      source.start(clock + begin - start, from, Math.min(length, buffer.duration - from));
      sources.push(source);
    }
    return sources;
  }

  async function inspectAudioTracks(clips, signal) {
    const failed = [];
    const audio = [...new Set(clips.filter(c => c.volume && c.asset.kind !== 'image').map(c => c.asset))];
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

  function createEditor(dialog) {
    const $ = id => dialog.querySelector('#' + id);
    const canvas = $('ed-output'), source = $('ed-source'), ctx = canvas.getContext('2d'), srcCtx = source.getContext('2d');
    const project = { assets: [], clips: [], selectedAsset: null, selected: null, time: 0, nextId: 1 };
    const inputs = new Map(Array.from(dialog.querySelectorAll('[data-ed-field]'), el => [el.dataset.edField, el]));
    const status = $('ed-status');
    let play = null, task = null, imports = null, pendingImports = false, previewEpoch = 0;
    const setStatus = text => { status.textContent = text; };
    const duration = () => project.clips.reduce((max, clip) => Math.max(max, endOf(clip)), 0);
    const at = (clip, time) => time >= clip.start && time < endOf(clip);
    const visualClips = () => project.clips.filter(clip => clip.asset.kind !== 'audio');
    const playableTime = time => Math.max(0, Math.min(time, duration() - 0.0001));
    const busy = () => !!task || !!play || pendingImports;

    function syncControls() {
      const locked = busy();
      for (const el of dialog.querySelectorAll('[data-ed-mutate]')) el.disabled = locked;
      const clip = project.selected;
      $('ed-add').disabled = locked || !project.selectedAsset;
      for (const button of dialog.querySelectorAll('[data-ed-clip-action]')) button.disabled = locked || !clip;
      $('ed-play').disabled = !!task || pendingImports || !project.clips.length;
      $('ed-play').textContent = play ? 'Pause' : 'Play';
      $('ed-export').disabled = locked || !project.clips.length;
      $('ed-cancel').hidden = !task;
      $('ed-close').disabled = !!task;
    }

    function drawAssets() {
      const list = $('ed-assets');
      list.replaceChildren(...project.assets.map(asset => {
        const button = element('button', { type: 'button', textContent: asset.file.name, title: asset.file.name });
        button.setAttribute('aria-pressed', asset === project.selectedAsset);
        button.onclick = () => {
          if (busy()) return;
          project.selectedAsset = asset;
          if (project.selected?.asset !== asset) project.selected = null;
          refresh();
        };
        return button;
      }));
    }

    function showProperties() {
      const clip = project.selected;
      $('ed-clip-settings').hidden = !clip;
      $('ed-clip-name').textContent = clip?.asset.file.name ?? '';
      if (!clip) return;
      const visual = clip.asset.kind !== 'audio';
      const photo = clip.asset.kind === 'image';
      for (const node of dialog.querySelectorAll('[data-ed-visual]')) node.hidden = !visual;
      for (const node of dialog.querySelectorAll('[data-ed-temporal]')) node.hidden = photo;
      $('ed-photo-duration-label').hidden = !photo;
      $('ed-volume-label').hidden = photo;
      const values = {
        start: clip.start, in: clip.in, out: clip.out, length: clip.out - clip.in, volume: clip.volume * 100,
        x: clip.x, y: clip.y, w: clip.w, h: clip.h, cropX: clip.crop?.x, cropY: clip.crop?.y,
        cropW: clip.crop?.w, cropH: clip.crop?.h
      };
      for (const [key, input] of inputs) if (values[key] !== undefined) input.value = Number(values[key].toFixed(3));
      inputs.get('in').max = clip.asset.length;
      inputs.get('out').max = clip.asset.length;
    }

    function timelineScale() {
      return Math.max(1, Math.ceil(duration() * 1.15));
    }

    function updateTimeDisplay() {
      const total = duration();
      const scrub = $('ed-time');
      scrub.max = total || 1;
      scrub.value = project.time;
      $('ed-time-text').textContent = displayTime(project.time) + ' / ' + displayTime(total);
      for (const indicator of dialog.querySelectorAll('.ed-track i')) indicator.style.left = Math.min(100, 100 * project.time / timelineScale()) + '%';
    }

    function selectClip(clip) {
      if (project.selectedAsset !== clip.asset) $('ed-source-time').value = clip.in;
      project.selected = clip;
      project.selectedAsset = clip.asset;
      if (!at(clip, project.time)) project.time = clip.start;
    }

    function drawTimeline() {
      const scale = timelineScale(), timeline = $('ed-timeline');
      $('ed-scale').textContent = '0 – ' + displayTime(scale);
      timeline.replaceChildren(...project.clips.map(clip => {
        const label = element('label', { textContent: clip.asset.file.name, title: clip.asset.file.name });
        const bar = element('button', { type: 'button', textContent: clip.asset.file.name });
        bar.dataset.kind = clip.asset.kind;
        bar.dataset.edClip = String(clip.id);
        bar.setAttribute('aria-pressed', clip === project.selected);
        const track = element('div', { className: 'ed-track' }, bar, element('i'));
        const fitBar = () => {
          bar.style.left = (clip.start / scale * 100) + '%';
          bar.style.width = ((clip.out - clip.in) / scale * 100) + '%';
          bar.title = displayTime(clip.start) + ' – ' + displayTime(endOf(clip));
        };
        fitBar();
        bar.onclick = event => {
          if (event.detail === 0 && !busy()) { selectClip(clip); refresh(); }
        };
        bar.onpointerdown = event => {
          if (event.button !== 0 || busy()) return;
          const x = event.clientX, initial = clip.start, width = track.clientWidth;
          selectClip(clip);
          bar.setPointerCapture(event.pointerId);
          bar.onpointermove = e => {
            if (e.pointerId !== event.pointerId) return;
            clip.start = Math.round(clamp(initial + (e.clientX - x) / width * scale, 0, scale) * 1000) / 1000;
            project.time = clip.start;
            fitBar();
            showProperties();
          };
          const finish = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; refresh(); };
          bar.onpointerup = bar.onpointercancel = finish;
        };
        track.onclick = event => {
          if (event.target === track && !busy()) scrubTo((event.clientX - track.getBoundingClientRect().left) / track.clientWidth * scale);
        };
        return element('div', { className: 'ed-lane' }, label, track);
      }));
      $('ed-empty').hidden = project.clips.length > 0;
      updateTimeDisplay();
    }

    function frame(target, clipTime, signal) {
      if (!(target instanceof HTMLVideoElement)) return Promise.resolve();
      return (async () => {
        await waitFor(target, 'loadedmetadata', () => target.readyState >= 1, signal);
        const time = clamp(clipTime, 0, Math.max(0, target.duration - 0.002));
        if (Math.abs(target.currentTime - time) > 0.01) target.currentTime = time;
        if (target.seeking) await waitFor(target, 'seeked', () => !target.seeking, signal);
        await waitFor(target, 'loadeddata', () => target.readyState >= 2, signal);
      })();
    }

    function drawScene(time, editOverlay = false, updateVideo = false) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const clip of visualClips()) {
        const visible = at(clip, time);
        const media = clip.preview;
        if (updateVideo && media instanceof HTMLVideoElement) {
          if (!visible) {
            if (!media.paused) media.pause();
          } else if (media.readyState >= 2) {
            const target = clip.in + time - clip.start;
            if (!media.seeking && Math.abs(media.currentTime - target) > 0.3) media.currentTime = target;
            if (media.paused) media.play().catch(() => {});
          }
        }
        if (!visible || (media instanceof HTMLVideoElement && media.readyState < 2)) continue;
        const r = clip.crop;
        ctx.drawImage(media, r.x, r.y, r.w, r.h, clip.x, clip.y, clip.w, clip.h);
      }
      const clip = project.selected;
      if (editOverlay && clip && clip.crop) {
        ctx.strokeStyle = '#9cc7ff';
        ctx.lineWidth = Math.max(2, canvas.width / 450);
        ctx.strokeRect(clip.x, clip.y, clip.w, clip.h);
        ctx.fillStyle = '#9cc7ff';
        const handle = canvas.width / 80;
        ctx.fillRect(clip.x + clip.w - handle / 2, clip.y + clip.h - handle / 2, handle, handle);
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
        srcCtx.strokeRect(r.x * source.width / asset.width, r.y * source.height / asset.height,
          r.w * source.width / asset.width, r.h * source.height / asset.height);
      }
    }

    async function stillPreview() {
      const epoch = ++previewEpoch, time = playableTime(project.time);
      const asset = project.selectedAsset;
      const targets = visualClips().filter(clip => at(clip, time)).map(clip => frame(clip.preview, clip.in + time - clip.start));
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
      drawAssets();
      showProperties();
      drawTimeline();
      syncControls();
      void stillPreview();
    }

    function scrubTo(time) {
      if (busy()) return;
      project.time = clamp(time, 0, duration());
      updateTimeDisplay();
      void stillPreview();
    }

    async function addFiles(files) {
      if (busy() || !files.length) return;
      const controller = imports = new AbortController();
      pendingImports = true;
      syncControls();
      setStatus('Reading media files…');
      const errors = [];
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
            project.selectedAsset = asset;
            project.selected = null;
          } catch (error) {
            if (controller.signal.aborted) break;
            errors.push(file.name + ' — ' + error.message);
          }
        }
        if (!controller.signal.aborted)
          setStatus(errors.length ? errors.join(' ') : 'Select a file and choose Add at playhead.');
      } finally {
        pendingImports = false;
        imports = null;
        refresh();
      }
    }

    function insertClip() {
      const asset = project.selectedAsset;
      if (!asset || busy()) return;
      const scale = Math.min(canvas.width / (asset.width || canvas.width), canvas.height / (asset.height || canvas.height));
      const w = Math.round((asset.width || canvas.width) * scale), h = Math.round((asset.height || canvas.height) * scale);
      const clip = { id: project.nextId++, asset, start: project.time, in: 0, out: asset.length, volume: 1,
        preview: asset.kind === 'video' ? videoElement(asset.url) : asset.media,
        x: Math.round((canvas.width - w) / 2), y: Math.round((canvas.height - h) / 2), w, h,
        crop: asset.kind !== 'audio' ? { x: 0, y: 0, w: asset.width, h: asset.height } : null };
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
      const gap = Math.min(0.01, clip.asset.length);
      if (key === 'in') {
        clip.in = clamp(value, 0, clip.out - gap);
        $('ed-source-time').value = clip.in;
      } else if (key === 'out') clip.out = clamp(value, clip.in + gap, clip.asset.length);
      else if (key === 'length') clip.out = clamp(value, 0.01, 86400);
      else if (key === 'start') { clip.start = clamp(value, 0, 86400); project.time = clip.start; }
      else if (key === 'volume') clip.volume = clamp(value, 0, 200) / 100;
      else if (key.startsWith('crop') && clip.crop) {
        const r = clip.crop, asset = clip.asset, n = Math.round(value);
        if (key === 'cropX') r.x = clamp(n, 0, asset.width - r.w);
        if (key === 'cropY') r.y = clamp(n, 0, asset.height - r.h);
        if (key === 'cropW') r.w = clamp(n, 1, asset.width - r.x);
        if (key === 'cropH') r.h = clamp(n, 1, asset.height - r.y);
      } else if (key === 'x' || key === 'y') clip[key] = Math.round(clamp(value, -MAX_SIZE * 2, MAX_SIZE * 2));
      else if (key === 'w' || key === 'h') clip[key] = Math.round(clamp(value, 1, MAX_SIZE * 2));
      refresh();
    }

    function dragArea(target, isSource) {
      let drag = null;
      const point = (event, width, height) => {
        const rect = target.getBoundingClientRect();
        return { x: (event.clientX - rect.left) / rect.width * width, y: (event.clientY - rect.top) / rect.height * height };
      };
      target.addEventListener('pointerdown', event => {
        const clip = project.selected;
        if (event.button !== 0 || !clip?.crop || busy()) return;
        const w = isSource ? clip.asset.width : canvas.width, h = isSource ? clip.asset.height : canvas.height;
        const p = point(event, w, h);
        const handle = Math.max(12, canvas.width / 65);
        const resize = Math.abs(p.x - clip.x - clip.w) < handle && Math.abs(p.y - clip.y - clip.h) < handle;
        if (!isSource && !resize && (p.x < clip.x || p.y < clip.y || p.x > clip.x + clip.w || p.y > clip.y + clip.h)) return;
        drag = { clip, p, w, h, pointer: event.pointerId, resize, x: clip.x, y: clip.y, width: clip.w, height: clip.h };
        target.setPointerCapture(event.pointerId);
      });
      target.addEventListener('pointermove', event => {
        if (!drag || drag.pointer !== event.pointerId || busy()) return;
        const { clip, p, w, h } = drag;
        const current = point(event, w, h);
        if (isSource) {
          const x = clamp(Math.round(Math.min(p.x, current.x)), 0, w - 1);
          const y = clamp(Math.round(Math.min(p.y, current.y)), 0, h - 1);
          clip.crop = { x, y, w: clamp(Math.round(Math.abs(current.x - p.x)), 1, w - x),
            h: clamp(Math.round(Math.abs(current.y - p.y)), 1, h - y) };
          drawSource();
        } else if (drag.resize) {
          clip.w = clamp(Math.round(drag.width + current.x - p.x), 1, MAX_SIZE * 2);
          clip.h = clamp(Math.round(drag.height + current.y - p.y), 1, MAX_SIZE * 2);
        } else {
          clip.x = Math.round(drag.x + current.x - p.x);
          clip.y = Math.round(drag.y + current.y - p.y);
        }
        drawScene(playableTime(project.time), true);
        showProperties();
      });
      const finish = () => { drag = null; };
      target.addEventListener('pointerup', finish);
      target.addEventListener('pointercancel', finish);
      target.addEventListener('lostpointercapture', finish);
    }

    function pauseVideoElements() {
      for (const clip of visualClips()) if (clip.preview instanceof HTMLVideoElement) clip.preview.pause();
    }

    async function preparePictures(time, signal) {
      await Promise.all(visualClips().filter(clip => clip.asset.kind === 'video').map(clip =>
        frame(clip.preview, at(clip, time) ? clip.in + time - clip.start : clip.in, signal)));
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

    async function togglePlayback() {
      if (play) { play.abort(abortError()); return; }
      if (busy() || !duration()) return;
      const controller = play = new AbortController();
      ++previewEpoch;
      syncControls();
      setStatus('Preparing preview…');
      const ac = new AudioContext({ sampleRate: RATE });
      try {
        await ac.resume();
        const from = project.time >= duration() ? 0 : project.time;
        const failed = await inspectAudioTracks(project.clips, controller.signal);
        await preparePictures(from, controller.signal);
        const zero = ac.currentTime + 0.04;
        queueAudio(ac, ac.destination, project.clips, from, duration(), zero);
        setStatus(failed.length ? 'Audio could not be decoded for ' + failed.join(', ') + '.' : 'Playing preview.');
        await runScene({ from, until: duration(), clock: () => ac.currentTime, zero, signal: controller.signal, editing: true });
        setStatus('Preview finished.');
      } catch (error) {
        setStatus(error.name === 'AbortError' ? 'Preview paused.' : error.message);
      } finally {
        await ac.close().catch(() => {});
        play = null;
        syncControls();
        void stillPreview();
      }
    }

    async function exportWav(sink, signal) {
      const frames = Math.ceil(duration() * RATE);
      if (frames * 4 > 0xffffffff - 36) throw new Error('This timeline is too long for a single WAV file.');
      if (!project.clips.some(clip => clip.asset.audioBuffer && clip.volume)) throw new Error('There is no decodable audio on the timeline.');
      await sink.write(wavHeader(frames));
      const block = 8 * RATE;
      for (let offset = 0; offset < frames; offset += block) {
        signal.throwIfAborted();
        const length = Math.min(block, frames - offset), ac = new OfflineAudioContext(2, length, RATE);
        queueAudio(ac, ac.destination, project.clips, offset / RATE, (offset + length) / RATE, 0);
        const buffer = await ac.startRendering();
        signal.throwIfAborted();
        await sink.write(pcm16(buffer));
        setStatus('Saving WAV… ' + Math.floor(100 * (offset + length) / frames) + '%');
      }
    }

    async function exportVideo(sink, fmt, signal) {
      if (!visualClips().length) throw new Error('Add a video or photo to export a video.');
      if (!canvas.captureStream || !globalThis.MediaRecorder) throw new Error('Video export is unavailable in this browser.');
      const ac = new AudioContext({ sampleRate: RATE });
      let stream, recorder, stopped, write = Promise.resolve(), fault = null;
      const render = new AbortController();
      const abort = () => render.abort(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      try {
        await ac.resume();
        await preparePictures(0, render.signal);
        drawScene(0);
        stream = canvas.captureStream(FPS);
        const audio = ac.createMediaStreamDestination();
        if (project.clips.some(clip => clip.asset.audioBuffer && clip.volume)) stream.addTrack(audio.stream.getAudioTracks()[0]);
        recorder = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: 6000000 });
        stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
        recorder.ondataavailable = event => {
          if (event.data.size && !fault) write = write.then(() => sink.write(event.data)).catch(error => {
            fault = error;
            render.abort(error);
          });
        };
        recorder.onerror = event => {
          fault = event.error || new Error('Video encoder stopped.');
          render.abort(fault);
        };
        render.signal.throwIfAborted();
        recorder.start(500);
        // Repaint after attaching the recorder so the first frame isn't lost before capture starts.
        drawScene(0);
        const zero = ac.currentTime;
        queueAudio(ac, audio, project.clips, 0, duration(), zero);
        await runScene({ from: 0, until: duration(), clock: () => ac.currentTime, zero, signal: render.signal,
          onFrame: t => setStatus('Exporting video… ' + Math.floor(100 * t / duration()) + '%') });
      } finally {
        signal.removeEventListener('abort', abort);
        if (recorder?.state !== 'inactive' && recorder) recorder.stop();
        if (stopped) await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 2500))]);
        await write;
        C.stopStream(stream);
        await ac.close().catch(() => {});
      }
      if (fault) throw fault;
      signal.throwIfAborted();
    }

    async function save() {
      if (busy() || !project.clips.length) return;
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
          const mime = kind === 'audio' ? 'audio/wav' :
            C.pickMime(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']);
          if (!mime) throw new Error('This browser has no supported video encoder.');
          const base = mime.split(';')[0];
          const ext = kind === 'audio' ? 'wav' : base === 'video/mp4' ? 'mp4' : 'webm';
          sink = await C.createSink({ suggestedName: 'media-edit-' + stamp() + '.' + ext, mime: base, ext,
            description: kind === 'audio' ? 'WAV audio' : 'Edited video', onWarn: setStatus });
          const failed = await inspectAudioTracks(project.clips, signal);
          if (failed.length) throw new Error('Audio could not be decoded for ' + failed.join(', ') + '. Set its volume to 0 to export without it.');
          if (kind === 'audio') await exportWav(sink, signal);
          else await exportVideo(sink, { mime }, signal);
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

    $('ed-files').onchange = event => {
      const files = [...event.target.files];
      event.target.value = '';
      void addFiles(files);
    };
    $('ed-add').onclick = insertClip;
    $('ed-time').oninput = event => scrubTo(Number(event.target.value));
    $('ed-source-time').oninput = () => { if (!busy()) void stillPreview(); };
    $('ed-play').onclick = togglePlayback;
    $('ed-export').onclick = save;
    $('ed-cancel').onclick = () => task?.abort(abortError());
    $('ed-remove').onclick = () => {
      if (!project.selected || busy()) return;
      const clip = project.selected;
      project.clips.splice(project.clips.indexOf(clip), 1);
      if (clip.asset.kind === 'video') disposeMedia(clip.preview);
      project.selected = null;
      project.time = Math.min(project.time, duration());
      refresh();
    };
    for (const [id, direction] of [['ed-front', 1], ['ed-back', -1]]) {
      $(id).onclick = () => {
        if (busy() || !project.selected) return;
        const index = project.clips.indexOf(project.selected), to = index + direction;
        if (to < 0 || to >= project.clips.length) return;
        [project.clips[index], project.clips[to]] = [project.clips[to], project.clips[index]];
        refresh();
      };
    }
    $('ed-crop-reset').onclick = () => {
      const clip = project.selected;
      if (busy() || !clip?.crop) return;
      clip.crop = { x: 0, y: 0, w: clip.asset.width, h: clip.asset.height };
      refresh();
    };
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
      for (const clip of project.clips) if (clip.asset.kind === 'video') disposeMedia(clip.preview);
      for (const asset of project.assets) {
        disposeMedia(asset.media);
        URL.revokeObjectURL(asset.url);
      }
    });
    return { open: refresh, close() { ++previewEpoch; play?.abort(abortError()); imports?.abort(abortError()); } };
  }

  let editor;
  globalThis.hmpTools.register('media-editor', {
    open(dialog) { editor ??= createEditor(dialog); editor.open(); },
    close() { editor?.close(); },
  });
})();
