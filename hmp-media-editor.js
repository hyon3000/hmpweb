/* Local browser media editor for HMP. */
(() => {
  'use strict';

  const RATE = 48000;
  const FPS = 30;
  const MAX_SIZE = 4096;
  const C = globalThis.HMPRecCommon;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const COLORS = globalThis.HMPVideoColor;
  const Curves = globalThis.HMPEditCurves;
  const kindOf = clip => clip.kind ?? clip.asset.kind;
  const hasSound = clip => kindOf(clip) !== 'image' && !clip.silent && !clip.fx?.mute &&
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
    const baseValue = (clip, key) => key === 'speed' ? 1 : (clip.color && Object.hasOwn(clip.color, key) ? clip.color[key] : clip[key]);
  const valueAt = (clip, key, time) => Curves.value(clip.curves?.[key], fraction(clip, time), baseValue(clip, key));
  function sourceTime(clip, time) {
    const speed = speedMap(clip);
    return clip.in + (clip.out - clip.in) * speed.at(fraction(clip, time)) / speed.mean;
  }
  function fadeAt(clip, time, visual = false) {
    const fade = clip.fade || {};
    const pos = time - clip.start + (fade.offset || 0);
    const remaining = (fade.length ?? lengthOf(clip)) - pos;
    const fadeOut = visual && fade.audioOut ? 0 : fade.out;
    return (fade.in ? clamp(pos / fade.in, 0, 1) : 1) * (fadeOut ? clamp(remaining / fadeOut, 0, 1) : 1);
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
    const gainAt = time => valueAt(clip, 'volume', time) * fadeAt(clip, time);
    param.setValueAtTime(gainAt(begin), clock);
    if (!clip.fade && !clip.curves?.volume?.length) return;
    const finish = begin + length;
    const fade = clip.fade || {};
    const origin = clip.start - (fade.offset || 0);
    const tail = origin + (fade.length ?? lengthOf(clip));
    const candidates = [origin, origin + (fade.in || 0), tail - (fade.out || 0), tail,
      ...(clip.curves?.volume || []).map(point => clip.start + point.x * lengthOf(clip))];
    const edges = [...new Set(candidates.filter(edge => edge > begin && edge < finish))].sort((a, b) => a - b);
    let from = begin;
    for (const to of [...edges, finish]) {
      // Sample the product of the fades and the piecewise linear volume envelope.
      for (let step = 1; step <= 12; step++) {
        const time = from + (to - from) * step / 12;
        param.linearRampToValueAtTime(gainAt(time), clock + time - begin);
      }
      from = to;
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
      if (!buffer || !hasSound(clip) || length <= 0 || from >= buffer.duration) continue;
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      const startAt = Math.max(0, clock + begin - start);
      setClipGain(gain.gain, clip, begin, length, startAt);
      source.connect(gain);
      audioRoute(context, gain, destination, clip.fx, Math.max(0, start - clock));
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
    const worker = new Worker('hmp-media-edit-stretch-worker.js');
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
    const project = { assets: [], clips: [], selectedAsset: null, selected: null, time: 0, nextId: 1 };
    const inputs = new Map(Array.from(dialog.querySelectorAll('[data-ed-field]'), el => [el.dataset.edField, el]));
    const status = $('ed-status');
    const colorInputs = new Map(Object.entries(COLORS.controls).map(([key, spec]) => {
      const input = element('input', { id: 'ed-color-' + key, type: 'range', min: spec.min, max: spec.max,
        step: spec.step, value: spec.value });
      input.dataset.edMutate = '';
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
    const setStatus = text => { status.textContent = text; };
    const duration = () => project.clips.reduce((max, clip) => Math.max(max, endOf(clip)), 0);
    const at = (clip, time) => time >= clip.start && time < endOf(clip);
    const visualClips = () => project.clips.filter(clip => kindOf(clip) !== 'audio');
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
        return { id: asset.persistId, name: asset.file?.name || 'Untitled', kind: asset.kind,
          width: asset.width, height: asset.height, length: asset.length, text: asset.text || null,
          type: asset.file?.type || '', lastModified: asset.file?.lastModified || 0 };
      });
      const clips = project.clips.map(clip => {
        const { asset, preview, gamma, renderedAudio, ...props } = clip;
        return { ...props, asset: assetIndex.get(asset) };
      });
      return { version: 1, width: canvas.width, height: canvas.height, time: project.time,
        nextId: project.nextId, selectedAsset: assetIndex.get(project.selectedAsset) ?? null,
        selectedClip: project.clips.indexOf(project.selected), assets, clips };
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
    async function materializeProject(snapshot, fileForAsset) {
      if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.assets) || !Array.isArray(snapshot.clips) ||
          snapshot.assets.length > 10000 || snapshot.clips.length > 50000)
        throw new Error('Workspace manifest has an unsupported or excessive item count.');
      const staged = [];
      try {
        for (const desc of snapshot.assets) {
          if (desc.text) { staged.push(projectAssetFromText(desc)); continue; }
          const file = await fileForAsset(desc);
          if (!(file instanceof Blob) || file.size !== desc.size && desc.size !== undefined)
            throw new Error('Project media is missing or incomplete: ' + desc.name);
          const restoredFile = new File([file], desc.name, { type: desc.type || file.type, lastModified: desc.lastModified || Date.now() });
          const asset = await mediaAsset(restoredFile, new AbortController().signal);
          asset.persistId = desc.id || crypto.randomUUID();
          staged.push(asset);
        }
        const clips = snapshot.clips.map(clip => {
          const asset = staged[clip.asset];
          if (!asset) throw new Error('Project references a missing media item.');
          const { asset: ignored, ...props } = clip;
          const restored = { ...props, asset, preview: asset.kind === 'video' ? videoElement(asset.url) : asset.media,
            gamma: null, renderedAudio: null };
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
      project.time = Number.isFinite(snapshot.time) ? snapshot.time : 0;
      project.nextId = project.clips.reduce((next, clip) => Math.max(next, Number(clip.id) + 1 || 1), Number(snapshot.nextId) || 1);
      canvas.width = Math.round(clamp(snapshot.width || 1280, 16, MAX_SIZE) / 2) * 2;
      canvas.height = Math.round(clamp(snapshot.height || 720, 16, MAX_SIZE) / 2) * 2;
      project.selectedAsset = staged.assets[snapshot.selectedAsset] || null;
      project.selected = project.clips[snapshot.selectedClip] || null;
      if (project.selected) project.selectedAsset = project.selected.asset;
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
        });
        installProject(snapshot, staged);
        for (const desc of snapshot.assets) if (!desc.text) persistedAssetIds.add(desc.id);
        workspaceReady = true;
        setStatus('Restored saved workspace.');
        return true;
      } finally { pendingImports = false; db.close(); syncControls(); }
    }
    async function writeProjectFile() {
      if (task || pendingImports) throw new Error('Wait for the current editor operation to finish before saving the workspace.');
      if (typeof globalThis.showSaveFilePicker !== 'function')
        throw new Error('This browser cannot write large .hmpeditor files directly. Use a browser with file save support.');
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
      if (options.portable !== false && allAssets().length) {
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
      if (!workspaceReady && (project.assets.length || project.clips.length)) {
        setStatus('Workspace storage is unavailable; save a .hmpeditor file before switching.');
        return false;
      }
      try { await flushWorkspaceSave(); return true; }
      catch (error) { setStatus('Could not save the workspace; it remains open. ' + error.message); return false; }
    }
    function beforeClose(options = {}) {
      if (!closePreparation) closePreparation = performBeforeClose(options).finally(() => { closePreparation = null; });
      return closePreparation;
    }

    const keyframes = {
      speed: ['Playback speed multiplier (×)', 0.25, 4, 'temporal'], pitch: ['Pitch (semitones)', -48, 48, 'temporal'],
      volume: ['Volume (×)', 0, 8, 'temporal'], x: ['Position X (px)', -8192, 8192, 'visual'],
      y: ['Position Y (px)', -8192, 8192, 'visual'], w: ['Width (px)', 1, 8192, 'visual'],
      h: ['Height (px)', 1, 8192, 'visual'], opacity: ['Opacity (0–1)', 0, 1, 'visual'],
      brightness: ['Brightness (%)', 0, 200, 'color'], contrast: ['Contrast (%)', 0, 200, 'color'],
      saturation: ['Saturation (%)', 0, 200, 'color'], gamma: ['Gamma', .2, 3, 'color'], hue: ['Hue (°)', -180, 180, 'color'],
    };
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
      const keys = Object.keys(keyframes).filter(key => keyframes[key][3] === (kind === 'audio' ? 'temporal' : 'visual') || (kind === 'video' && ['temporal', 'color', 'visual'].includes(keyframes[key][3])));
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
      if (kindOf(clip) === 'image') return;
      eqGraph.show({ xlabel: 'FFT EQ frequency (Hz)', ylabel: 'Gain (dB)', min: -24, max: 24, base: 0,
        position: 1 / 3, toDisplay: x => 20 * 1000 ** x, fromDisplay: hz => Math.log(Math.max(20, hz) / 20) / Math.log(1000),
      }, clip.fx?.eq, previousFxClip !== clip);
      previousFxClip = clip;
    }

    function openCurve(key) {
      const clip = project.selected;
      if (!clip || !keyframes[key] || (keyframes[key][3] === 'color' && kindOf(clip) !== 'video')) return;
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
      $('ed-crossfade').hidden = !clip || kindOf(clip) === 'audio';
      $('ed-split').disabled = locked || !clip || project.time - clip.start < 0.01 || endOf(clip) - project.time < 0.01;
      $('ed-play').disabled = !!task || pendingImports || !project.clips.length;
      $('ed-play').textContent = play ? 'Pause' : 'Play';
      $('ed-export').disabled = locked || !project.clips.length;
      $('ed-cancel').hidden = !task;
      $('ed-project-open').disabled = locked;
      $('ed-project-save').disabled = !!task || pendingImports;
      $('ed-project-file').disabled = locked;
      $('ed-close').disabled = !!task || pendingImports;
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
      $('ed-text-settings').hidden = !clip.asset.text;
      if (clip.asset.text) {
        $('ed-text').value = clip.asset.text.value;
        $('ed-text-size').value = clip.asset.text.size;
        $('ed-text-color').value = clip.asset.text.color;
      }
      for (const { key, input, initial } of effectControls) {
        if (initial === undefined) input.checked = !!clip.fx?.[key];
        else input.value = clip.fx?.[key] ?? initial;
      }
      showGraphs(clip);
      if (clip.color) for (const [key, { input, readout }] of colorInputs) {
        input.value = clip.color[key];
        readout.textContent = input.value;
      }
      const crop = clip.crop;
      const values = {
        start: clip.start, in: clip.in, out: clip.out, length: lengthOf(clip), volume: clip.volume,
        fadeIn: clip.fade?.in ?? 0, fadeOut: clip.fade?.out ?? 0, stretch: clip.stretch * 100, pitch: clip.pitch, x: clip.x, y: clip.y, w: clip.w, h: clip.h,
        cropLeft: crop?.x, cropTop: crop?.y, cropRight: crop ? clip.asset.width - crop.x - crop.w : undefined,
        cropBottom: crop ? clip.asset.height - crop.y - crop.h : undefined,
      };
      for (const [key, input] of inputs) if (values[key] !== undefined) input.value = Number(values[key].toFixed(3));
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
      for (const indicator of dialog.querySelectorAll('.ed-track i, .ed-ruler-playhead')) indicator.style.left = Math.min(100, 100 * project.time / scale) + '%';
    }

    function selectClip(clip) {
      if (project.selectedAsset !== clip.asset) $('ed-source-time').value = clip.in;
      project.selected = clip;
      project.selectedAsset = clip.asset;
      if (!at(clip, project.time)) project.time = clip.start;
    }

    function snapTime(clip, time, scale, width, matchEnd = false, playhead = project.time) {
      if (!$('ed-snap').checked || !width) return time;
      const targets = [0, playhead];
      for (const other of project.clips) if (clip !== other) targets.push(other.start, endOf(other));
      let best = time, distance = 8 * scale / width;
      for (const target of targets) for (const offset of matchEnd ? [0, lengthOf(clip)] : [0]) {
        const candidate = target - offset, gap = Math.abs(time - candidate);
        if (candidate >= 0 && gap < distance) { distance = gap; best = candidate; }
      }
      return best;
    }

    function setClipSection(clip, initial, from, to) {
      const length = lengthOf(initial);
      clip.start = initial.start + from * length;
      clip.in = sourceTime(initial, clip.start);
      clip.out = sourceTime(initial, initial.start + to * length);
      clip.curves = Object.fromEntries(Object.entries(initial.curves || {}).map(([key, points]) => [key, Curves.slice(points, from, to)]));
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
      setClipSection(clip, initial, edge === 'left' ? point : 0, edge === 'right' ? point : 1);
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
        const lower = Math.max(-initial.start / length, kindOf(clip) === 'image' ? -Infinity : initial.in / (factor * map.at(-1)));
        const upper = 1 + ((kindOf(clip) === 'image' ? 86400 : clip.asset.length) - initial.out) / (factor * (map.at(2) - map.mean));
        const from = edge === 'left' ? clamp(delta / length, lower, 1 - unit) : 0;
        const to = edge === 'right' ? clamp(1 + delta / length, unit, upper) : 1;
        setClipSection(clip, initial, from, to);
        project.time = edge === 'left' ? clip.start : Math.max(clip.start, endOf(clip) - 0.001);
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

    function resizeTime(clip, initialLength, delta) {
      setStretch(clip, clamp(milliseconds(initialLength + delta) * speedMap(clip).mean / (clip.out - clip.in), 0.2, 10));
      clip.renderedAudio = null;
      project.time = clamp(project.time, clip.start, Math.max(clip.start, endOf(clip) - 0.001));
    }

    function drawTimeline() {
      const scale = timelineScale(), timeline = $('ed-timeline');
      $('ed-scale').textContent = '0 – ' + displayTime(scale);
      const ruler = element('div', { className: 'ed-ruler' },
        element('span', { className: 'ed-ruler-label', textContent: 'Time' }),
        element('div', { className: 'ed-ruler-track' }));
      const rulerTrack = ruler.lastElementChild;
      timeline.replaceChildren(ruler, ...project.clips.map(clip => {
        const label = element('label', { textContent: clip.asset.file.name, title: clip.asset.file.name });
        const bar = element('button', { type: 'button', className: 'ed-clip-move', textContent: clip.asset.file.name });
        const box = element('div', { className: 'ed-clip-bar' });
        box.dataset.kind = kindOf(clip);
        bar.dataset.edClip = String(clip.id);
        bar.setAttribute('aria-pressed', clip === project.selected);
        const track = element('div', { className: 'ed-track' }, box, element('i'));
        const fitBar = () => {
          box.style.left = (clip.start / scale * 100) + '%';
          box.style.width = (lengthOf(clip) / scale * 100) + '%';
          bar.title = displayTime(clip.start) + ' – ' + displayTime(endOf(clip));
        };
        const handle = edge => {
          const resize = edge === 'resize';
          const title = resize ? 'Stretch clip duration' : 'Trim ' + edge + ' edge';
          const button = element('button', { type: 'button', className: resize ? 'ed-time-resize' : 'ed-trim',
            textContent: resize ? '' : '⋮', title });
          button.setAttribute('aria-label', title + ' of ' + clip.asset.file.name);
          if (resize) button.dataset.edTimeResize = '';
          else button.dataset.edTrim = edge;
          const adjust = (delta, initial) => {
            if (resize) resizeTime(clip, initial.length, delta);
            else changeTrim(clip, edge, delta, initial);
          };
          const snapshot = () => ({ ...clip, length: lengthOf(clip) });
          const handleSelector = resize ? '[data-ed-time-resize]' : '[data-ed-trim="' + edge + '"]';
          const restoreFocus = () => timeline.querySelector('[data-ed-clip="' + clip.id + '"]')?.parentElement
            .querySelector(handleSelector)?.focus({ preventScroll: true });
          button.onpointerdown = event => {
            if (event.button !== 0 || busy()) return;
            const playhead = project.time;
            selectClip(clip);
            const initial = snapshot();
            const width = track.clientWidth;
            button.setPointerCapture(event.pointerId);
            button.onpointermove = move => {
              if (move.pointerId !== event.pointerId || !width) return;
              const delta = (move.clientX - event.clientX) / width * scale;
              const edgeTime = edge === 'left' ? initial.start : endOf(initial);
              adjust(snapTime(clip, edgeTime + delta, scale, width, false, playhead) - edgeTime, initial);
              fitBar();
              showProperties();
              updateTimeDisplay(scale);
              void stillPreview();
            };
            button.onpointerup = button.onpointercancel = () => {
              button.onpointermove = button.onpointerup = button.onpointercancel = null;
              refresh();
              restoreFocus();
            };
          };
          button.onkeydown = event => {
            if (busy() || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            selectClip(clip);
            adjust((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.5 : 0.05), snapshot());
            refresh();
            restoreFocus();
          };
          return button;
        };
        const remove = element('button', { type: 'button', className: 'ed-lane-remove', textContent: '×',
          title: 'Delete clip', ariaLabel: 'Delete ' + clip.asset.file.name });
        remove.onpointerdown = event => event.stopPropagation();
        remove.onclick = event => {
          event.stopPropagation();
          if (!busy()) { selectClip(clip); removeClip(false); }
        };
        box.append(handle('left'), bar, handle('right'), remove);
        if (kindOf(clip) !== 'image') box.append(handle('resize'));
        fitBar();
        bar.onclick = event => {
          if (event.detail === 0 && !busy()) { selectClip(clip); refresh(); }
        };
        bar.onpointerdown = event => {
          if (event.button !== 0 || busy()) return;
          const x = event.clientX, initial = clip.start, width = track.clientWidth, playhead = project.time;
          selectClip(clip);
          bar.setPointerCapture(event.pointerId);
          bar.onpointermove = e => {
            if (e.pointerId !== event.pointerId) return;
            const target = snapTime(clip, initial + (e.clientX - x) / width * scale, scale, width, true, playhead);
            clip.start = milliseconds(clamp(target, 0, scale));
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
      const targetStep = scale * 80 / Math.max(1, rulerTrack.clientWidth), power = 10 ** Math.floor(Math.log10(Math.max(.01, targetStep)));
      const step = [1, 2, 5, 10].map(n => n * power).find(n => n >= targetStep) || 10 * power;
      for (let time = 0; time <= scale + step * 1e-6; time += step) {
        const tick = element('span', { className: 'ed-ruler-tick', textContent: displayTime(time) });
        tick.style.left = (100 * Math.min(scale, time) / scale) + '%';
        tick.dataset.edge = time <= 0 ? 'start' : time >= scale ? 'end' : '';
        rulerTrack.append(tick);
      }
      rulerTrack.append(element('i', { className: 'ed-ruler-playhead' }));
      $('ed-empty').hidden = project.clips.length > 0;
      $('ed-trim-hint').hidden = !project.clips.length;
      updateTimeDisplay();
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
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const clip of visualClips()) {
        const visible = at(clip, time);
        const media = clip.preview;
        if (updateVideo && media instanceof HTMLVideoElement) {
          if (!visible) {
            if (!media.paused) media.pause();
          } else if (media.readyState >= 2) {
            const target = sourceTime(clip, time);
            const rate = valueAt(clip, 'speed', time) / clip.stretch;
            if (rate < 0.0625 || rate > 16) {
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
        const r = clip.crop;
        const color = clip.color ? { ...clip.color } : null;
        if (color) for (const key of ['brightness', 'contrast', 'saturation', 'gamma', 'hue']) color[key] = valueAt(clip, key, time);
        ctx.filter = color ? COLORS.filter(color, clip.gamma) : (clip.colorFilter ?? 'none');
        ctx.globalAlpha = valueAt(clip, 'opacity', time) * fadeAt(clip, time, true);
        const bounds = ['x', 'y', 'w', 'h'].map(key => valueAt(clip, key, time));
        if (clip.imageFx && Object.values(clip.imageFx).some(Boolean)) drawImageEffects(image, r, bounds, clip.imageFx);
        else ctx.drawImage(image, r.x, r.y, r.w, r.h, ...bounds);
      }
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
      drawAssets();
      showProperties();
      drawTimeline();
      syncControls();
      void stillPreview();
      queueWorkspaceSave();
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
          setStatus(errors.length ? errors.join(' ') : added.length + ' clip(s) added.');
        }
        refresh();
      }
    }

    function insertClip(asset = project.selectedAsset) {
      if (!asset || busy()) return;
      const scale = Math.min(canvas.width / (asset.width || canvas.width), canvas.height / (asset.height || canvas.height));
      const w = Math.round((asset.width || canvas.width) * scale), h = Math.round((asset.height || canvas.height) * scale);
      const clip = { id: project.nextId++, asset, start: project.time, in: 0, out: asset.length, volume: 1,
        preview: asset.kind === 'video' ? videoElement(asset.url) : asset.media,
        x: Math.round((canvas.width - w) / 2), y: Math.round((canvas.height - h) / 2), w, h,
        crop: asset.kind !== 'audio' ? { x: 0, y: 0, w: asset.width, h: asset.height } : null,
        color: asset.kind === 'video' ? { ...COLORS.defaults } : null, stretch: 1, pitch: 0, opacity: 1 };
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
      const gap = Math.min(0.01, clip.asset.length, clip.out - clip.in);
      if (key === 'in') {
        trimBySource(clip, 'left', clamp(value, 0, clip.out - gap));
        $('ed-source-time').value = clip.in;
      } else if (key === 'out') trimBySource(clip, 'right', clamp(value, clip.in + gap, clip.asset.length));
      else if (key === 'length') clip.out = clip.in + clamp(value, 0.01, 86400);
      else if (key === 'start') { clip.start = clamp(value, 0, 86400); project.time = clip.start; }
      else if (key === 'fadeIn' || key === 'fadeOut') clip.fade = { in: clip.fade?.in ?? 0, out: clip.fade?.out ?? 0,
        [key === 'fadeIn' ? 'in' : 'out']: clamp(value, 0, lengthOf(clip)) };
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
        const current = point(event, rect, w, h);
        const dx = current.x - p.x, dy = current.y - p.y;
        if (isSource) {
          if (drag.edge) {
            const horizontal = drag.edge === 'left' || drag.edge === 'right';
            trimCrop(clip, drag.edge, horizontal ? current.x : current.y);
          } else {
            const x = clamp(Math.round(Math.min(p.x, current.x)), 0, w - 1);
            const y = clamp(Math.round(Math.min(p.y, current.y)), 0, h - 1);
            clip.crop = { x, y, w: clamp(Math.round(Math.abs(dx)), 1, w - x),
              h: clamp(Math.round(Math.abs(dy)), 1, h - y) };
          }
          drawSource();
        } else {
          Object.assign(clip, { x: initial.x, y: initial.y, w: initial.w, h: initial.h, curves: initial.curves });
          if (drag.edge) dragOutputCrop(drag, dx, dy);
          else if (drag.corner) dragOutputCorner(drag, dx, dy);
          else {
            if (dx) editGeometry(clip, 'x', drag.position, Math.round(bounds.x + dx));
            if (dy) editGeometry(clip, 'y', drag.position, Math.round(bounds.y + dy));
          }
        }
        drawScene(playableTime(project.time), true);
        showProperties();
      });
      const finish = event => {
        if (drag?.pointer !== event.pointerId) return;
        drag = null;
        if (!isSource) target.style.cursor = '';
      };
      target.addEventListener('pointerup', finish);
      target.addEventListener('pointercancel', finish);
      target.addEventListener('lostpointercapture', finish);
      if (!isSource) target.addEventListener('pointerleave', () => { if (!drag) target.style.cursor = ''; });
    }

    function pauseVideoElements() {
      for (const clip of visualClips()) if (clip.preview instanceof HTMLVideoElement) clip.preview.pause();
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
        const failed = await prepareAudio(controller.signal);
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
      if (!project.clips.some(clip => clip.asset.audioBuffer && hasSound(clip))) throw new Error('There is no decodable audio on the timeline.');
      await sink.write(wavHeader(frames));
      const block = 8 * RATE;
      for (let offset = 0; offset < frames; offset += block) {
        signal.throwIfAborted();
        const length = Math.min(block, frames - offset);
        const { buffer, preroll } = await renderAudioBlock(offset, length, signal);
        await sink.write(pcm16(buffer, preroll));
        setStatus('Saving WAV… ' + Math.floor(100 * (offset + length) / frames) + '%');
      }
    }

    async function renderAudioBlock(offset, length, signal) {
      signal.throwIfAborted();
      const preroll = project.clips.some(clip => clip.fx?.reverb || clip.fx?.chorus || clip.fx?.compressor ||
        clip.fx?.bass || clip.fx?.mid || clip.fx?.treble) ? Math.min(offset, 2 * RATE) : 0;
      const context = new OfflineAudioContext(2, length + preroll, RATE);
      queueAudio(context, context.destination, project.clips, (offset - preroll) / RATE, (offset + length) / RATE, 0);
      const buffer = await context.startRendering();
      signal.throwIfAborted();
      return { buffer, preroll };
    }

    async function exportVideo(sink, signal) {
      const visuals = visualClips();
      if (!visuals.length) throw new Error('Add a video or photo to export a video.');
      const videos = visuals.filter(clip => kindOf(clip) === 'video');
      const hasAudio = project.clips.some(clip => clip.asset.audioBuffer && hasSound(clip));
      pauseVideoElements();
      await HMPEditorWebM.encode({ sink, canvas, fps: FPS, duration: duration(), signal,
        async draw(time) {
          await Promise.all(videos.filter(clip => at(clip, time)).map(clip => frame(clip.preview, sourceTime(clip, time), signal, 0.000001)));
          signal.throwIfAborted();
          drawScene(time);
        },
        renderAudio: hasAudio ? async (offset, length) => {
          const { buffer, preroll } = await renderAudioBlock(offset, length, signal);
          return [buffer.getChannelData(0).subarray(preroll), buffer.getChannelData(1).subarray(preroll)];
        } : null,
        progress: value => setStatus('Exporting video… ' + Math.floor(100 * value) + '%'),
      });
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
    });
    $('ed-time').oninput = event => scrubTo(Number(event.target.value));
    $('ed-source-time').oninput = () => { if (!busy()) void stillPreview(); };
    $('ed-play').onclick = togglePlayback;
    $('ed-export').onclick = save;
    $('ed-cancel').onclick = () => task?.abort(abortError());
    function removeClip(ripple) {
      const clip = project.selected;
      if (!clip || busy()) return;
      const end = endOf(clip);
      project.clips.splice(project.clips.indexOf(clip), 1);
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

    let copiedClip = null;
    function copyClip(clip) {
      if (!clip) return;
      copiedClip = { ...clip,
        imageFx: clip.imageFx && { ...clip.imageFx }, crop: clip.crop && { ...clip.crop }, color: clip.color && { ...clip.color },
        fx: clip.fx && structuredClone(clip.fx), fade: clip.fade && { ...clip.fade },
        curves: clip.curves && Object.fromEntries(Object.entries(clip.curves).map(([key, points]) =>
          [key, points.map(point => ({ ...point }))])),
        gamma: null, preview: kindOf(clip) === 'video' ? null : clip.preview };
    }
    function pasteClip() {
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
      project.clips.push(clip);
      selectClip(clip);
      project.selectedAsset = clip.asset;
      refresh();
    }
    dialog.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) && event.key.toLowerCase() !== 'x') return;
      const target = event.target;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || target?.type === 'text') return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
        if (project.selected) { event.preventDefault(); copyClip(project.selected); }
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
        event.preventDefault(); pasteClip();
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'x') {
        if (project.selected && !busy()) { event.preventDefault(); removeClip(false); }
      }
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
      const clip = project.selected;
      if (!clip || busy() || $('ed-split').disabled) return;
      const time = project.time, part = fraction(clip, time);
      const right = { ...clip, id: project.nextId++, gamma: null, crop: clip.crop && { ...clip.crop },
        color: clip.color && { ...clip.color }, preview: kindOf(clip) === 'video' ? videoElement(clip.asset.url) : clip.preview };
      if (clip.asset.text) {
        right.asset = { ...clip.asset, text: { ...clip.asset.text }, media: element('canvas', { width: clip.asset.width, height: clip.asset.height }) };
        right.preview = right.asset.media;
        drawText(right.asset);
      }
      setClipSection(right, clip, part, 1);
      setClipSection(clip, { ...clip }, 0, part);
      // Splitting just the picture leaves the separated audio as an independent clip.
      delete clip.detachedAudioId;
      delete right.detachedAudioId;
      project.clips.splice(project.clips.indexOf(clip) + 1, 0, right);
      if (right.color) applyClipColor(right);
      selectClip(right);
      refresh();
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
        const audio = { ...clip, id: project.nextId++, kind: 'audio', preview: null, color: null, gamma: null, crop: null };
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
      if (!clip || busy() || kindOf(clip) === 'audio') return;
      const previous = visualClips().filter(other => other !== clip && !other.asset.text &&
        (other.start < clip.start || (other.start === clip.start && project.clips.indexOf(other) < project.clips.indexOf(clip))))
        .sort((a, b) => b.start - a.start || project.clips.indexOf(b) - project.clips.indexOf(a))[0];
      if (!previous) { setStatus('Add a preceding visual clip for the transition.'); return; }
      const requested = $('ed-transition-time').valueAsNumber || 0.5;
      const transition = clamp(requested, 0.01, Math.min(lengthOf(previous), lengthOf(clip)));
      const incomingAudio = alignedDetachedAudio(clip), outgoingAudio = alignedDetachedAudio(previous);
      const start = endOf(previous) - transition;
      for (const incoming of [clip, incomingAudio]) if (incoming) {
        incoming.start = start;
        incoming.fade = { in: transition, out: incoming.fade?.out ?? 0 };
      }
      for (const outgoing of [previous, outgoingAudio]) if (outgoing) {
        outgoing.fade = { in: outgoing.fade?.in ?? 0, out: transition, audioOut: true };
      }
      const index = project.clips.indexOf(clip), before = project.clips.indexOf(previous);
      if (index < before) { project.clips.splice(index, 1); project.clips.splice(before, 0, clip); }
      project.time = clip.start;
      refresh();
    };

    function drawText(asset) {
      const { media, text } = asset;
      const g = media.getContext('2d');
      g.clearRect(0, 0, media.width, media.height);
      g.font = `600 ${text.size}px sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = Math.max(2, text.size / 11);
      g.strokeStyle = '#000';
      g.fillStyle = text.color;
      const lines = text.value.split('\n');
      const height = text.size * 1.18;
      const top = text.subtitle ? media.height * 0.9 - (lines.length - 1) * height : (media.height - (lines.length - 1) * height) / 2;
      lines.forEach((line, index) => {
        const y = top + index * height;
        g.strokeText(line, media.width / 2, y, media.width * 0.94);
        g.fillText(line, media.width / 2, y, media.width * 0.94);
      });
    }

    function addText(subtitle) {
      if (busy()) return;
      const title = subtitle ? 'Subtitle' : 'Title', width = canvas.width, height = canvas.height;
      const asset = { kind: 'image', file: { name: title }, width, height, length: 3,
        text: { value: title, size: Math.round(clamp(height * (subtitle ? 0.05 : 0.1), 8, 300)), color: '#ffffff', subtitle },
        media: element('canvas', { width, height }) };
      drawText(asset);
      insertClip(asset);
      $('ed-text').focus();
      $('ed-text').select();
    }
    $('ed-add-title').onclick = () => addText(false);
    $('ed-add-subtitle').onclick = () => addText(true);
    for (const [id, key] of [['ed-text', 'value'], ['ed-text-size', 'size'], ['ed-text-color', 'color']]) {
      $(id).oninput = event => {
        const asset = project.selected?.asset;
        if (!asset?.text || busy()) return;
        const value = key === 'size' ? clamp(event.target.valueAsNumber, 8, 300) : event.target.value;
        if (key === 'size' && !Number.isFinite(value)) return;
        asset.text[key] = value;
        drawText(asset);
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
    let opening;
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
      close() { ++previewEpoch; play?.abort(abortError()); imports?.abort(abortError()); },
    };
  }

  let editor;
  globalThis.hmpTools.register('media-editor', {
    open(dialog) {
      editor ??= createEditor(dialog);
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
