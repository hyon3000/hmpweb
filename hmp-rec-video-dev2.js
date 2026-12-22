/* HMP Web - "Record video" tool. Plain browser JavaScript, no modules, no build step.
 * SPDX-License-Identifier: MIT OR Beerware
 *
 * Records the camera, or the screen / a window / a tab, or only a rectangle of the screen, straight to a
 * LOCAL file while it records. Nothing is uploaded. Needs hmp-rec-common.js loaded first.
 * Registers with the shell as tool 'rec-video' (globalThis.hmpTools.register) and uses the dialog #dlg-rec-video.
 *
 * Control from outside (for a future native helper that talks to this page over WebSocket):
 *   HMPRecVideo.setRegion({x, y, w, h})  Rectangle in picture pixels of the shared screen. Turns
 *                                        "Record only a region" on. setRegion(null) turns it off.
 *                                        Returns the stored rectangle, or null.
 *   HMPRecVideo.start()                  Promise<boolean>. Same as the Start button.
 *   HMPRecVideo.stop()                   Promise<void>. Stops, saves and releases every device.
 *   HMPRecVideo.onHotkey()               Promise<void>. Same as F2: start when idle, stop when recording.
 *   HMPRecVideo.state()                  'idle' | 'starting' | 'recording' | 'paused' | 'saving'
 * Browsers only show the screen-share prompt and the save dialog after a click or key press in the page.
 * A start() from outside works when the screen is already shared (preview on); the file then goes to the
 * browser's download folder if the save dialog is not allowed.
 */
(() => {
  'use strict';
  const C = globalThis.HMPRecCommon;
  if (!C) return;

  const TOOL_ID = 'rec-video', DIALOG_ID = 'dlg-rec-video', STYLE_ID = 'hmp-rec-video-style';
  const MIMES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4',
    'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const BITS_PER_PIXEL = { low: 0.03, medium: 0.08, high: 0.13, veryhigh: 0.26 };
  const AUDIO_BPS = 128000, TIMESLICE_MS = 1000, MIN_REGION = 16, SAVE_TIMEOUT_MS = 4000;
  // Bound Blobs retained behind a slow disk write. At the maximum configured
  // bitrate this permits several seconds of backlog before stopping capture.
  const MAX_PENDING_WRITE_BYTES = 32 * 1024 * 1024, MAX_PENDING_WRITE_CHUNKS = 64;
  const F2_HINT = 'F2 starts and stops recording while this page is focused';
  const WARN_SAME_TAB = 'You are sharing this page itself, which will show it inside the recording; choose another window or screen';
  const MSG_CAMERA_READY = 'Camera is on. Press Record when you are ready.';
  const MSG_SCREEN_READY = 'Choose Preview input to share a screen, window or tab and select an area.';
  const MSG_DRAG = 'Drag a box on the picture to choose the area to record, or press Full area. Then press Record.';
  const MSG_NO_RECORDER = 'This browser cannot record video here. Please use a recent Chrome, Edge or Firefox.';
  const MSG_CANCEL_SAVE = 'Saving was cancelled. Your recording is still here: choose Save again.';
  const MSG_GENERIC = 'Something went wrong. Please try again.';
  const CSS = `
.rv-body{margin:6px 0}
.rv-row{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;margin:6px 0}
.rv-field{white-space:nowrap}
.rv-stage{position:relative;overflow:hidden;background:#000;touch-action:none;user-select:none;-webkit-user-select:none;margin:6px 0}
.rv-stage video{display:block;width:100%;height:auto;min-height:160px;max-height:min(55vh,300px);object-fit:contain;background:#000}
.rv-box{position:absolute;box-sizing:border-box;border:2px dashed #fff;box-shadow:0 0 0 9999px rgba(0,0,0,.45);cursor:move}
.rv-h{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;background:#fff;border:1px solid #333;box-sizing:border-box}
.rv-h[data-c=nw]{left:0;top:0;cursor:nwse-resize}
.rv-h[data-c=ne]{left:100%;top:0;cursor:nesw-resize}
.rv-h[data-c=sw]{left:0;top:100%;cursor:nesw-resize}
.rv-h[data-c=se]{left:100%;top:100%;cursor:nwse-resize}
.rv-note{margin:4px 0}
.rv-warn{font-weight:bold}
.rv-result{margin:6px 0;padding:6px;border:1px solid #888}
[data-hmp-record-video] #stage > :not(.rv-stage){display:none!important}
[data-hmp-record-video] #stage .rv-stage{position:absolute;inset:0;margin:0}
[data-hmp-record-video] #stage .rv-stage video{width:100%;height:100%;max-height:none;object-fit:contain}
[data-hmp-record-video] footer > .transport{display:none!important}
.rv-player-controls{display:flex;align-items:center;gap:6px;padding:4px;flex-wrap:wrap}
.rv-player-controls [role=status]{flex:1;min-width:120px}`;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const mk = (tag, props, kids) => {
    const e = document.createElement(tag);
    for (const k in props || {}) { if (k in e) e[k] = props[k]; else e.setAttribute(k, props[k]); }
    for (const k of kids || []) e.append(k);
    return e;
  };
  const opt = (v, t) => mk('option', { value: v, textContent: t });

  // Work items run one after another, so a Stop never overlaps a Start. Errors are swallowed into a friendly line.
  let chain = Promise.resolve(), pendingScreen = null, hotkeyFeed = null, hotkeyReady = false;
  const serial = fn => {
    const p = chain.then(fn).catch(err => {
      console.warn('[rec-video]', err);
      say(MSG_GENERIC);
      if (state === 'starting' || state === 'saving') state = 'idle';
      updateUI();
    });
    chain = p;
    return p;
  };

  let ui = null, dlg = null, registered = false, closing = false, playerMode = false, applying = false;
  let state = 'idle';                  // idle | starting | recording | paused | saving
  let capStream = null, capKind = '', micStream = null, outStream = null, canvasStream = null, audioCtx = null;
  let cropCanvas = null, cropCtx = null, cropStop = null, cropTimer = 0, cropOn = false, cropLast = 0;
  let recorder = null, recStopped = null, sink = null, held = null, writeChain = Promise.resolve();
  let writeFailed = false, queueOverflow = false, pendingWriteBytes = 0, pendingWriteChunks = 0, failNote = '', lastResult = null, region = null;
  let accMs = 0, segT0 = 0, tickId = 0, drag = null;
  const ownHandle = 'hmp-rec-video-' + Math.random().toString(36).slice(2);

  // ---- small helpers --------------------------------------------------------------------------------
  const say = msg => { if (ui) ui.status.textContent = msg; };
  const isActive = () => state === 'recording' || state === 'paused';
  const srcKind = () => (ui && ui.src.value === 'screen') ? 'screen' : 'camera';
  const hasDisplay = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
  const canRecord = () => typeof MediaRecorder === 'function' && !!navigator.mediaDevices && !!navigator.mediaDevices.getUserMedia;
  const loopbackSelected = () => ui.micCb.checked && ui.micSel.value === 'hmp-loopback';
  const fpsVal = () => (ui && Number(ui.fps.value)) || 30;
  const micConstraint = () => { const id = ui.micSel.value; return id ? { deviceId: { ideal: id } } : true; };
  const pickFormat = () => {
    const mime = C.pickMime(MIMES);
    if (!mime) return null;
    const base = mime.split(';')[0];
    return { mime, base, ext: base === 'video/mp4' ? 'mp4' : 'webm', convert: base !== 'video/mp4' };
  };

  async function convertWebmToMp4(file) {
    if (!navigator.storage?.getDirectory)
      throw Error('MP4 conversion needs browser private file storage (OPFS).');
    const get = async (path, type, expected) => {
      const response = globalThis.hmpFetchAsset ? await hmpFetchAsset(path) : await fetch(globalThis.hmpAssetUrl ? hmpAssetUrl(path) : new URL(path, location.href));
      if (!response.ok) throw Error('FFmpeg file unavailable: ' + path);
      const bytes = await response.arrayBuffer();
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
      if (digest !== expected) throw Error('FFmpeg file integrity check failed: ' + path);
      return new Blob([bytes], { type });
    };
    const core = {
      js: await get('ffmpeg/ffmpeg-core.js', 'text/javascript', 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21'),
      wasm: await get('ffmpeg/ffmpeg-core.wasm', 'application/wasm', '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7'),
    };
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-save-as', { create: true });
    const name = 'stage-' + Date.now() + '-' + crypto.randomUUID() + '.mp4';
    const target = await dir.getFileHandle(name, { create: true });
    const worker = new Worker(new URL('hmp-save-as-worker.js', location.href));
    let completed = false;
    try {
      const meta = await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.needExtraCore ? (worker.postMessage({ extraAck: true }), (globalThis.hmpBundledExtraCore ? globalThis.hmpBundledExtraCore() : Promise.reject()).then(c => worker.postMessage({ extraCore: c }), () => worker.postMessage({ extraCore: null }))) : data.error ? reject(Error(data.error)) : data.size ? resolve(data) : data.stage && say(data.stage);
        worker.onerror = e => reject(Error(e.message || 'MP4 encoder failed.'));
        worker.postMessage({ file, kind: 'video', ext: 'mp4', core, target });
      });
      const converted = await target.getFile();
      if (converted.size !== meta.size || !converted.size) throw Error('MP4 output is incomplete.');
      const result = new File([converted], file.name.replace(/\.webm$/i, '.mp4'), { type: 'video/mp4' });
      completed = true;
      return result;
    } finally {
      worker.terminate();
      // Keep successful OPFS outputs alive: File snapshots feed downloads and the recording playlist.
      if (!completed) await dir.removeEntry(name).catch(() => {});
    }
  }
  // Friendly English text for a failed capture. what = 'camera' | 'microphone' | 'screen' (+ combined forms).
  function explain(e, what) {
    const n = (e && e.name) || '';
    if (what === 'screen' && (n === 'NotAllowedError' || n === 'AbortError')) return 'Screen sharing was not allowed. Pick a screen or window, then press Record again.';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Permission was not given for the ' + what + '. Allow it in the browser address bar, then try again.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No ' + what + ' was found. Connect one and try again.';
    return C.friendlyError(e, 'the ' + what);
  }
  const wrapWhat = (e, what) => { const w = new Error('capture failed'); w.name = (e && e.name) || 'Error'; w.what = what; return w; };
  const saveMsg = e => (e && e.name === 'AbortError') ? MSG_CANCEL_SAVE : C.friendlyError(e, 'the video file');

  // Largest even rectangle inside the picture (vw x vh), at least 2 px. Returns null if the picture size is unknown.
  function normRegion(r, vw, vh) {
    if (!r || !vw || !vh) return null;
    let w = Math.min(num(r.w), vw), h = Math.min(num(r.h), vh);
    w = Math.max(2, w - (w % 2)); h = Math.max(2, h - (h % 2));
    return { x: clamp(num(r.x), 0, Math.max(0, vw - w)), y: clamp(num(r.y), 0, Math.max(0, vh - h)), w, h };
  }
  function rectFrom(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
      w: Math.max(MIN_REGION, Math.abs(b.x - a.x)), h: Math.max(MIN_REGION, Math.abs(b.y - a.y)) };
  }
  // Where the picture sits inside the stage (object-fit: contain letterboxing). Null while no picture yet.
  function layout() {
    if (!ui || !capStream) return null;
    const vw = ui.video.videoWidth, vh = ui.video.videoHeight, W = ui.stage.clientWidth, H = ui.stage.clientHeight;
    if (!vw || !vh || !W || !H) return null;
    const s = Math.min(W / vw, H / vh);
    return { s, ox: (W - vw * s) / 2, oy: (H - vh * s) / 2, vw, vh };
  }

  // ---- UI -------------------------------------------------------------------------------------------
  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const s = mk('style', { id: STYLE_ID, textContent: CSS });
    document.head.append(s);
  }

  function buildUI(d) {
    if (ui) return ui;
    if (!d) return null;
    const q = id => d.querySelector('#' + id) || document.getElementById(id);
    const src = q('rec-video-source'), status = q('rec-video-status');
    if (!src || !status) return null;
    // Recording controls live in the main player after Apply; keep them detached in settings.
    const start = q('rec-video-start') || mk('button', { type: 'button', id: 'rec-video-start', textContent: 'Record', disabled: true });
    const pause = q('rec-video-pause') || mk('button', { type: 'button', id: 'rec-video-pause', textContent: 'Pause', disabled: true });
    const stop = q('rec-video-stop') || mk('button', { type: 'button', id: 'rec-video-stop', textContent: 'Stop', disabled: true });
    dlg = d;
    injectStyle();

    const camSel = q('rec-video-device') || mk('select', { id: 'rec-video-device', 'aria-label': 'Camera' });
    const micCb = q('rec-video-mic') || mk('input', { id: 'rec-video-mic', type: 'checkbox', checked: true });
    const micSel = q('rec-video-mic-device') || mk('select', { id: 'rec-video-mic-device', 'aria-label': 'Microphone' });
    const regionCb = q('rec-video-region') || mk('input', { id: 'rec-video-region', type: 'checkbox' });
    const fpsEl = q('rec-video-fps');
    const fps = fpsEl || mk('select', { id: 'rec-video-fps' }, [opt('15', '15'), opt('30', '30'), opt('60', '60')]);
    if (!fpsEl) fps.value = '30';
    const qEl = q('rec-video-quality');
    const quality = qEl || mk('select', { id: 'rec-video-quality' },
      [opt('low', 'Low'), opt('medium', 'Medium'), opt('high', 'High'), opt('veryhigh', 'Very high')]);
    if (!qEl) quality.value = 'medium';
    const video = q('rec-video-preview') || mk('video', { id: 'rec-video-preview', playsInline: true, muted: true, autoplay: true });
    video.muted = true; video.playsInline = true;
    const time = q('rec-video-time') || mk('span', { id: 'rec-video-time', textContent: '0:00' });

    const field = (text, ctl, check) => mk('label', { className: 'rv-field' }, check ? [ctl, ' ' + text] : [text + ' ', ctl]);
    const h = c => { const s = mk('span', { className: 'rv-h' }); s.dataset.c = c; return s; };
    const box = mk('div', { className: 'rv-box', hidden: true }, [h('nw'), h('ne'), h('sw'), h('se')]);
    const stage = mk('div', { className: 'rv-stage' }, [video, box]);
    const readout = mk('span', { className: 'rv-readout' });
    const fullBtn = mk('button', { type: 'button', id: 'rec-video-region-full', textContent: 'Full area' });
    const regionRow = mk('p', { className: 'rv-row', hidden: true }, [readout, ' ', fullBtn]);
    const camWrap = field('Camera', camSel, false);
    const micWrap = mk('span', {}, [field('Microphone', micCb, true), ' ', micSel]);

    const preview = mk('button', { type: 'button', id: 'rec-video-preview-source', textContent: 'Preview input' });
    const hotkey = mk('button', { type: 'button', id: 'rec-video-global-f2', textContent: 'Enable global F2', hidden: true });
    const regionWrap = mk('span', {}, [field('Record only a region', regionCb, true)]);
    const settings = mk('div', { className: 'rv-row' }, [camWrap, preview, micWrap, regionWrap, hotkey,
      field('Frame rate', fps, false), field('Quality', quality, false)]);
    const timeP = mk('p', { className: 'rv-note' }, ['Elapsed time: ', time]);
    const hint = mk('p', { className: 'rv-note', textContent: F2_HINT });
    const warn = mk('p', { className: 'rv-note rv-warn', hidden: true, role: 'alert' });
    const apply = mk('button', { type: 'button', id: 'rec-video-apply', textContent: 'Apply' });
    const body = mk('div', { id: 'rec-video-body', className: 'rv-body' }, [settings, stage, regionRow, timeP, hint, warn]);
    const resultText = mk('p', { className: 'rv-note' });
    const openBtn = mk('button', { type: 'button', id: 'rec-video-open', textContent: 'Open in player' });
    const againBtn = mk('button', { type: 'button', id: 'rec-video-again', textContent: 'Record again' });
    const result = mk('div', { id: 'rec-video-result', className: 'rv-result', hidden: true }, [resultText, ' ', openBtn, ' ', againBtn]);
    const saveAgainBtn = mk('button', { type: 'button', id: 'rec-video-save-again', textContent: 'Save again', hidden: true });
    status.before(body);
    status.after(apply);
    apply.addEventListener('click', applyPlayerMode);
    status.after(result, saveAgainBtn);

    // Screen sharing is hidden where the browser has no getDisplayMedia (phones, old browsers).
    if (!hasDisplay()) [...src.options].filter(o => o.value === 'screen').forEach(o => o.remove());
    else if (![...src.options].some(o => o.value === 'screen')) src.add(new Option('Screen, window or tab', 'screen'));

    ui = { src, start, pause, stop, status, camSel, micCb, micSel, regionCb, fps, quality, video, stage, box,
      readout, fullBtn, regionRow, regionWrap, micWrap, time, hint, warn, resultText, result, preview, hotkey,
      openBtn, againBtn, saveAgainBtn };

    src.addEventListener('change', onSourceChange);
    camSel.addEventListener('change', onDeviceChange);
    preview.addEventListener('click', previewInput);
    hotkey.addEventListener('click', toggleGlobalHotkey);
    micCb.addEventListener('change', onMicChange);
    micSel.addEventListener('change', onMicChange);
    regionCb.addEventListener('change', onRegionToggle);
    fullBtn.addEventListener('click', setFull);
    start.addEventListener('click', () => HMPRecVideo.start());
    pause.addEventListener('click', () => serial(doPause));
    stop.addEventListener('click', () => HMPRecVideo.stop());
    openBtn.addEventListener('click', openResult);
    againBtn.addEventListener('click', () => { resultRow(false); serial(recordAgain); });
    saveAgainBtn.addEventListener('click', () => serial(saveHeld));
    stage.addEventListener('pointerdown', onDown);
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onUp);
    stage.addEventListener('pointercancel', onUp);
    video.addEventListener('loadedmetadata', renderOverlay);
    d.addEventListener('close', () => { if (!playerMode) serial(teardown); });

    start.disabled = false;
    updateSourceUI();
    updateUI();
    return ui;
  }

  function updateSourceUI() {
    if (!ui) return;
    ui.hotkey.hidden = !globalThis.hmpRecordHotkeyURL;
    renderOverlay();
  }

  function updateUI() {
    if (!ui) return;
    const act = isActive(), busy = !!pendingScreen || state === 'starting' || state === 'saving', lock = act || busy;
    ui.start.disabled = lock;
    ui.preview.disabled = lock;
    ui.hotkey.disabled = busy;
    ui.pause.disabled = !act;
    ui.pause.textContent = state === 'paused' ? 'Resume' : 'Pause';
    ui.stop.disabled = !act;
    ui.src.disabled = lock; ui.camSel.disabled = lock; ui.micCb.disabled = lock;
    ui.micSel.disabled = lock || !ui.micCb.checked; ui.regionCb.disabled = lock;
    ui.fps.disabled = lock; ui.quality.disabled = lock; ui.againBtn.disabled = lock;
    ui.saveAgainBtn.hidden = !held; ui.saveAgainBtn.disabled = busy;
    renderOverlay();
  }

  function readoutText(L, on) {
    if (!on) return '';
    if (!capStream) return 'Choose Preview input to see the picture first.';
    if (!L) return 'Waiting for the picture...';
    if (!region) return 'No area yet. Drag a box on the picture, or press Full area.';
    return 'Area: x ' + region.x + ', y ' + region.y + ', width ' + region.w + ', height ' + region.h + ' (picture pixels)';
  }

  function renderOverlay() {
    if (!ui) return;
    const on = ui.regionCb.checked;
    const L = layout();
    if (L && on && region) region = normRegion(region, L.vw, L.vh);
    ui.regionRow.hidden = !on;
    const show = !!(L && on && region);
    ui.box.hidden = !show;
    if (show) {
      ui.box.style.left = (L.ox + region.x * L.s) + 'px';
      ui.box.style.top = (L.oy + region.y * L.s) + 'px';
      ui.box.style.width = (region.w * L.s) + 'px';
      ui.box.style.height = (region.h * L.s) + 'px';
    }
    ui.readout.textContent = readoutText(L, on);
    ui.fullBtn.disabled = !(L && on) || isActive() || state === 'starting' || state === 'saving';
  }

  // Region dragging: mouse and touch both arrive as pointer events. Coordinates are picture pixels.
  function toPicture(e) {
    const L = layout();
    if (!L) return null;
    const r = ui.stage.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left - L.ox) / L.s, 0, L.vw), y: clamp((e.clientY - r.top - L.oy) / L.s, 0, L.vh), L };
  }
  const editable = () => !!ui && !pendingScreen && !!capStream && state === 'idle' && !!layout();
  function onDown(e) {
    if (!editable() || e.button !== 0) return;
    ui.regionCb.checked = true;
    const p = toPicture(e);
    if (!p) return;
    const c = e.target && e.target.dataset ? e.target.dataset.c : '';
    if (c && region) {
      const anchor = {
        nw: { x: region.x + region.w, y: region.y + region.h }, ne: { x: region.x, y: region.y + region.h },
        sw: { x: region.x + region.w, y: region.y }, se: { x: region.x, y: region.y }
      }[c];
      drag = { mode: 'corner', a: anchor };
    } else if (region && e.target === ui.box && (region.w !== p.L.vw || region.h !== p.L.vh)) {
      drag = { mode: 'move', p0: { x: p.x, y: p.y }, orig: { ...region } };
    } else {
      drag = { mode: 'new', p0: { x: p.x, y: p.y } };
    }
    try { ui.stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers have no capture */ }
    e.preventDefault();
  }
  function onMove(e) {
    if (!drag) return;
    const p = toPicture(e);
    if (!p) return;
    let rect;
    if (drag.mode === 'move') rect = { x: drag.orig.x + p.x - drag.p0.x, y: drag.orig.y + p.y - drag.p0.y, w: drag.orig.w, h: drag.orig.h };
    else if (drag.mode === 'corner') rect = rectFrom(drag.a, p);
    else rect = rectFrom(drag.p0, p);
    region = normRegion(rect, p.L.vw, p.L.vh);
    renderOverlay();
  }
  function onUp() { drag = null; }

  function setFull() {
    const L = layout();
    if (!L) return;
    region = normRegion({ x: 0, y: 0, w: L.vw, h: L.vh }, L.vw, L.vh);
    renderOverlay();
  }

  // ---- devices and capture --------------------------------------------------------------------------
  function fillSelect(sel, devs, base, extra) {
    const prev = sel.value;
    sel.replaceChildren(new Option('Default ' + base.toLowerCase(), ''));
    devs.forEach((d, i) => { if (d.deviceId) sel.add(new Option(d.label || (base + ' ' + (i + 1)), d.deviceId)); });
    if (hasDisplay()) sel.add(new Option(extra.label, extra.value));
    if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  }
  async function refreshDevices() {
    if (!ui || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    let list = [];
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch (e) { list = []; }
    fillSelect(ui.camSel, list.filter(d => d.kind === 'videoinput'), 'Camera', { label: 'Screen, window or tab (loopback)', value: 'hmp-display' });
    fillSelect(ui.micSel, list.filter(d => d.kind === 'audioinput'), 'Microphone', { label: 'System audio (loopback)', value: 'hmp-loopback' });
    if (srcKind() === 'screen' && hasDisplay()) ui.camSel.value = 'hmp-display';
  }

  // The onended property (not addEventListener): every browser fires it when the user stops sharing or unplugs a device.
  function attachEnd(stream) {
    stream.getTracks().forEach(t => { t.onended = () => onTrackEnded(stream); });
  }
  function onTrackEnded(stream) {
    serial(async () => {
      if (!capStream || (stream !== capStream && stream !== micStream)) return;
      closeGlobalHotkey();
      if (isActive()) { await doStop('Recording stopped, because the camera, microphone or screen sharing was turned off.'); return; }
      releaseCapture();
      say('The camera or screen sharing was turned off. Press Record to begin again.');
      updateUI();
    });
  }
  function waitPicture() {
    const v = ui.video;
    return new Promise(res => {
      if (v.videoWidth) return res();
      const done = () => { clearTimeout(t); v.removeEventListener('loadedmetadata', done); res(); };
      const t = setTimeout(done, 4000);
      v.addEventListener('loadedmetadata', done);
    });
  }
  // Chrome/Edge can report the captured tab's handle; if it is this page's own handle, warn once.
  function warnIfThisPage(s) {
    let h = null;
    try { const t = s.getVideoTracks()[0]; h = t && typeof t.getCaptureHandle === 'function' ? t.getCaptureHandle() : null; } catch (e) { h = null; }
    if (h && h.handle === ownHandle) { ui.warn.textContent = WARN_SAME_TAB; ui.warn.hidden = false; }
  }
  function getMic() { return navigator.mediaDevices.getUserMedia({ audio: micConstraint() }); }

  // Opens the source. Camera: getUserMedia (+ mic in the same call). Screen: getDisplayMedia (+ mic separately).
  function requestDisplay(audioOnly = false) {
    return navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: fpsVal() } },
      // The synthetic hmp-loopback entry is not a getUserMedia audioinput.  It
      // means that the chooser must return the system-audio track from the
      // display stream.  Keep this boolean true even when the video is going
      // to come from a camera (camera video + display audio).
      audio: !!(audioOnly || loopbackSelected()),
      systemAudio: 'include',
      windowAudio: 'system'
    });
  }

  function liveAudioTracks(stream) {
    return stream?.getAudioTracks().filter(t => t.readyState !== 'ended') || [];
  }

  // Select the source explicitly.  In camera + loopback mode the display
  // stream is stored in micStream and its video track must never reach the
  // recorder; in screen mode the display stream is capStream.  For ordinary
  // microphone recording both streams may contribute audio.
  function recordingAudioTracks(kind) {
    const streams = loopbackSelected()
      ? (kind === 'screen' ? [capStream] : [micStream])
      : [capStream, micStream];
    const tracks = [];
    for (const stream of streams) for (const track of liveAudioTracks(stream)) {
      if (!tracks.includes(track)) tracks.push(track);
    }
    return tracks;
  }

  async function acquire(kind, screenRequest) {
    const fps = fpsVal();
    if (!navigator.mediaDevices) throw new TypeError('no mediaDevices');
    let s = null, m = null;
    if (kind === 'screen') {
      const result = await screenRequest;
      if (result?.error) throw result.error;
      s = result ? result.stream : await requestDisplay();
      if ((!dlg?.open && !playerMode) || srcKind() !== 'screen') {
        C.stopStream(s);
        throw new DOMException('Screen recording was cancelled.', 'AbortError');
      }
      if (ui.micCb.checked && !loopbackSelected()) {
        try { m = await getMic(); } catch (e) { C.stopStream(s); throw wrapWhat(e, 'microphone'); }
      }
    } else {
      const video = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: fps } };
      if (ui.camSel.value) video.deviceId = { ideal: ui.camSel.value };
      const mic = ui.micCb.checked && !loopbackSelected();
      const what = mic ? 'camera and microphone' : 'camera';
      try { s = await navigator.mediaDevices.getUserMedia({ video, audio: mic ? micConstraint() : false }); }
      catch (e) { throw wrapWhat(e, what); }
    }
    if (!s || !s.getVideoTracks().length) {
      C.stopStream(s); C.stopStream(m);
      const none = new Error('no picture'); none.name = 'NotFoundError'; none.what = kind;
      throw none;
    }
    capStream = s; micStream = m; capKind = kind;
    attachEnd(s);
    if (m) attachEnd(m);
    ui.video.srcObject = new MediaStream(s.getVideoTracks());
    ui.video.play().catch(() => {});
    await waitPicture();
    if (kind === 'screen') warnIfThisPage(s);
    refreshDevices();
    renderOverlay();
  }

  // Stops every device, the mixer and the crop loop. Safe to call at any time.
  function releaseRecording() {
    if (cropStop) { cropStop(); cropStop = null; }
    C.stopStream(canvasStream);
    canvasStream = outStream = null;
    cropCanvas = cropCtx = null;
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  }

  function releaseCapture() {
    releaseRecording();
    C.stopStream(capStream);
    C.stopStream(micStream);
    capStream = micStream = null;
    capKind = '';
    if (ui) { ui.video.srcObject = null; ui.warn.hidden = true; renderOverlay(); }
  }

  async function previewCamera(quiet) {
    if (state !== 'idle' || capStream || srcKind() !== 'camera') return;
    try {
      await acquire('camera');
      if (!quiet) say(MSG_CAMERA_READY);
    } catch (e) {
      releaseCapture();
      say(explain(e, e.what || 'camera'));
    }
  }

  // ---- crop path (region) ---------------------------------------------------------------------------
  // Draws the chosen rectangle of the live picture into a hidden canvas of exactly the region size.
  // Frames come from requestVideoFrameCallback (fallback: requestAnimationFrame), throttled to the frame rate,
  // with a timer that keeps the rate steady when the picture does not change. No per-frame allocations.
  function startCrop(r, fps) {
    const v = ui.video, interval = 1000 / fps;
    cropCanvas = mk('canvas', { width: r.w, height: r.h });
    cropCtx = cropCanvas.getContext('2d');
    cropOn = true; cropLast = 0;
    const draw = () => {
      if (!cropOn || state === 'paused' || v.readyState < 2) return;
      const now = performance.now();
      if (now - cropLast < interval * 0.9) return;
      cropLast = now;
      cropCtx.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    };
    const useVfc = typeof v.requestVideoFrameCallback === 'function';
    let vfcId = 0, rafId = 0;
    const onFrame = () => {
      if (!cropOn) return;
      draw();
      if (useVfc) vfcId = v.requestVideoFrameCallback(onFrame);
      else rafId = requestAnimationFrame(onFrame);
    };
    if (useVfc) vfcId = v.requestVideoFrameCallback(onFrame);
    else rafId = requestAnimationFrame(onFrame);
    cropTimer = setInterval(draw, Math.max(8, interval / 2));
    cropStop = () => {
      cropOn = false;
      clearInterval(cropTimer); cropTimer = 0;
      if (useVfc) { try { v.cancelVideoFrameCallback(vfcId); } catch (e) { /* gone */ } }
      else cancelAnimationFrame(rafId);
    };
    canvasStream = cropCanvas.captureStream(fps);
    draw();
    return canvasStream.getVideoTracks()[0];
  }

  // Two or more audio sources (computer audio + microphone) go through an AudioContext into one track.
  function mixAudio(tracks) {
    if (tracks.length < 2) return tracks[0] || null;
    if (!audioCtx) return tracks[0] || null;
    const dest = audioCtx.createMediaStreamDestination();
    tracks.forEach(t => audioCtx.createMediaStreamSource(new MediaStream([t])).connect(dest));
    return dest.stream.getAudioTracks()[0];
  }

  function makeRecorder(stream, mime, bps) {
    const o = { videoBitsPerSecond: bps, audioBitsPerSecond: AUDIO_BPS };
    if (mime) o.mimeType = mime;
    try { return new MediaRecorder(stream, o); } catch (e) { return new MediaRecorder(stream, { mimeType: mime }); }
  }

  function enqueue(blob) {
    if (writeFailed || queueOverflow || !sink) return;
    if (pendingWriteBytes + blob.size > MAX_PENDING_WRITE_BYTES || pendingWriteChunks + 1 > MAX_PENDING_WRITE_CHUNKS) {
      queueOverflow = true;
      failNote = 'Recording stopped because the save location could not keep up. The saved portion is being finalized.';
      say(failNote);
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) { /* finalize below */ }
      serial(() => doStop());
      return;
    }
    pendingWriteBytes += blob.size;
    pendingWriteChunks++;
    writeChain = writeChain.then(async () => {
      try {
        if (!writeFailed && sink) await sink.write(blob);
      } catch (e) {
        writeFailed = true;
        failNote = 'Recording stopped because writing failed. ' + C.friendlyError(e, 'the video file');
        say(failNote);
        try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (err) { /* stopping anyway */ }
        serial(() => doStop());
      } finally { pendingWriteBytes -= blob.size; pendingWriteChunks--; }
    });
  }

  // ---- start / stop / pause -------------------------------------------------------------------------
  function startVideo() {
    if (pendingScreen || state !== 'idle') return Promise.resolve(isActive());
    if (srcKind() !== 'screen' || capKind === 'screen' || !hasDisplay() || !canRecord() || held)
      return serial(doStart);

    // The chooser needs the original click even while the camera preview is pending.
    const request = pendingScreen = requestDisplay().then(stream => ({ stream }), error => ({ error }));
    updateUI();
    return serial(async () => {
      try {
        if ((!dlg?.open && !playerMode) || srcKind() !== 'screen') {
          C.stopStream((await request).stream);
          return false;
        }
        return await doStart(request);
      } finally { pendingScreen = null; updateUI(); }
    });
  }

  async function doStart(screenRequest, background = false) {
    const u = ui || buildUI(document.getElementById(DIALOG_ID));
    if (!u) return false;
    if (isActive()) return true;
    if (state !== 'idle') return false;
    if (!canRecord()) { say(MSG_NO_RECORDER); return false; }
    const kind = srcKind();
    if (kind === 'screen' && !hasDisplay()) { say('Screen recording is not available in this browser. Choose Camera instead.'); return false; }
    if (held) { try { await saveHeld(); } catch (e) { updateUI(); return false; } }

    if (screenRequest && capStream) releaseCapture();
    state = 'starting';
    ui.result.hidden = true;
    updateUI();
    // Created inside the click, so the browser allows audio. Closed again in releaseCapture().
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !audioCtx) { try { audioCtx = new AC(); } catch (e) { audioCtx = null; } }
    if (audioCtx) audioCtx.resume().catch(() => {});

    try {
      if (!capStream) await acquire(kind, screenRequest);
    } catch (e) {
      state = 'idle';
      releaseCapture();
      say(explain(e, e.what || kind));
      updateUI();
      return false;
    }

    const L = layout();
    let rect = null;
    if (ui.regionCb.checked) {
      if (!L) { state = 'idle'; say('Waiting for the picture. Try again in a moment.'); updateUI(); return false; }
      if (!region) { state = 'idle'; say(MSG_DRAG); updateUI(); return false; }
      rect = normRegion(region, L.vw, L.vh);
      if (rect.x === 0 && rect.y === 0 && rect.w === L.vw && rect.h === L.vh) rect = null;
    }

    if (loopbackSelected() && !recordingAudioTracks(kind).length) {
      state = 'idle';
      const recordSilent = window.confirm(
        'The selected screen share did not provide system audio.\n\n' +
        'Choose OK only if you explicitly want to record video without audio. ' +
        'Choose Cancel to stop and use Preview input to select a shared tab/window with audio enabled.'
      );
      if (!recordSilent) {
        say('Recording cancelled. Choose Preview input and enable audio in the sharing dialog, then try again.');
        updateUI();
        return false;
      }
      say('Recording video without audio, as requested.');
      state = 'starting';
    }

    const fmt = pickFormat();
    if (!fmt) { state = 'idle'; say(MSG_NO_RECORDER); updateUI(); return false; }
    try {
      sink = await C.createSink({ suggestedName: 'video-' + C.stamp() + '.' + fmt.ext, mime: fmt.base, ext: fmt.ext,
        description: 'Video recording', skipPicker: background || fmt.convert, requireStreaming: fmt.convert, deferDownload: fmt.convert, onWarn: say });
      if (fmt.convert) sink.convert = true;
    } catch (e) {
      state = 'idle';
      say(e && e.name === 'AbortError' ? 'No save location was chosen, so nothing was recorded. Press Record to try again.' : C.friendlyError(e, 'the video file'));
      updateUI();
      return false;
    }

    try {
      const vTrack = rect ? startCrop(rect, fpsVal()) : capStream.getVideoTracks()[0];
      const aTracks = recordingAudioTracks(kind);
      const aTrack = mixAudio(aTracks);
      outStream = new MediaStream(aTrack ? [vTrack, aTrack] : [vTrack]);
      if (loopbackSelected() && !outStream.getAudioTracks().length) {
        throw new Error('The selected display did not provide a live system-audio track.');
      }
      const W = rect ? rect.w : (L ? L.vw : 1280), H = rect ? rect.h : (L ? L.vh : 720);
      const bps = clamp(Math.round(W * H * fpsVal() * (BITS_PER_PIXEL[ui.quality.value] || 0.08)), 300000, 40000000);
      recorder = makeRecorder(outStream, fmt.mime, bps);
      writeFailed = false; queueOverflow = false; pendingWriteBytes = 0; pendingWriteChunks = 0; failNote = ''; writeChain = Promise.resolve();
      recStopped = new Promise(res => recorder.addEventListener('stop', res, { once: true }));
      recorder.addEventListener('dataavailable', e => { if (e.data && e.data.size) enqueue(e.data); });
      recorder.addEventListener('error', () => { failNote = 'Recording stopped unexpectedly.'; serial(() => doStop()); });
      recorder.start(TIMESLICE_MS);
    } catch (e) {
      try { if (sink) await sink.abort(); } catch (err) { /* nothing written yet */ }
      sink = null; recorder = null;
      releaseCapture();
      state = 'idle';
      say(C.friendlyError(e, 'the recording'));
      updateUI();
      return false;
    }

    accMs = 0; segT0 = performance.now();
    tickId = setInterval(showTime, 250);
    state = 'recording';
    showTime();
    say(fmt.ext === 'mp4' ? 'Recording MP4. Press Stop when you are finished.' :
      'Recording locally; MP4 will be prepared when you stop. Press Stop when you are finished.');
    updateUI();
    return true;
  }

  function showTime() {
    if (!ui) return;
    const ms = accMs + (state === 'recording' ? performance.now() - segT0 : 0);
    ui.time.textContent = C.fmtTime(ms / 1000);
  }
  function stopTick() { clearInterval(tickId); tickId = 0; }

  function doPause() {
    if (state === 'recording' && recorder && recorder.state === 'recording') {
      try { recorder.pause(); } catch (e) { say(C.friendlyError(e, 'the recording')); return; }
      accMs += performance.now() - segT0;
      state = 'paused';
      say('Paused. Press Resume to continue.');
    } else if (state === 'paused' && recorder && recorder.state === 'paused') {
      try { recorder.resume(); } catch (e) { say(C.friendlyError(e, 'the recording')); return; }
      segT0 = performance.now();
      state = 'recording';
      say('Recording. Press Stop when you are finished.');
    }
    updateUI();
  }

  async function doStop(note) {
    if (!isActive()) return;
    if (state === 'recording') accMs += performance.now() - segT0;
    state = 'saving';
    stopTick(); showTime(); updateUI();
    say('Saving. Please wait...');
    const rec = recorder;
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) { /* already stopping */ }
    if (recStopped) await Promise.race([recStopped, delay(SAVE_TIMEOUT_MS)]);
    recorder = null;
    if (hotkeyReady && !closing && !note) releaseRecording();
    else releaseCapture();
    await writeChain;                       // every chunk is on disk before the file is closed
    const s = sink;
    sink = null;
    if (s) await finishSink(s, note);
    state = 'idle';
    updateUI();
    if (!closing && (playerMode || (dlg && dlg.open)) && srcKind() === 'camera') await previewCamera(true);
    updateUI();
  }

  async function prepareRecordingResult(s, r) {
      if (s.convert) {
        try {
          say('Converting the recording to MP4 locally…');
          const mp4 = await convertWebmToMp4(r.file);
          C.download(mp4);
          try { await r.cleanup?.(); } catch { /* best-effort cleanup of the intermediate recording */ }
          r.file = mp4; r.name = mp4.name; r.size = mp4.size; r.where = 'download';
        } catch (error) {
          C.download(r.file);
          say('MP4 conversion failed; the original WebM was saved. ' + (error?.message || '') + (failNote ? ' ' + failNote : ''));
        }
      }
      return r;
  }

  async function finishSink(s, note) {
    try {
      const r = await prepareRecordingResult(s, await s.finish());
      held = null;
      lastResult = r;
      try { globalThis.HMPRecAudioHost?.addRecording(r.file); } catch (e) { console.warn('[rec-video] playlist', e); }
      showResult(r);
      const pre = failNote || note;
      if (!s.convert || r.file.type === 'video/mp4') say(pre ? pre + ' The part recorded so far is saved.' : 'Done. Your video is saved.');
    } catch (e) {
      if (e && e.name === 'AbortError') held = s;   // the user cancelled the picker: Save again can retry
      else { held = null; try { await s.abort(); } catch { /* an errored stream can never close */ } }
      say(saveMsg(e));
    }
    failNote = '';
  }

  // If saving was cancelled, the open sink is kept until the user chooses Save again or the dialog closes.
  async function saveHeld() {
    const s = held;
    if (!s) return;
    try {
      const r = await prepareRecordingResult(s, await s.finish());
      held = null;
      lastResult = r;
      try { globalThis.HMPRecAudioHost?.addRecording(r.file); } catch (e) { console.warn('[rec-video] playlist', e); }
      showResult(r);
      if (!s.convert || r.file.type === 'video/mp4') say('Saved. Your video is on this computer.');
    } catch (e) {
      say(saveMsg(e));
      throw e;
    }
    updateUI();
  }

  function showResult(r) {
    ui.resultText.textContent = 'Saved: ' + r.name + ' (' + C.fmtSize(r.size) + '). ' +
      (r.where === 'disk' ? 'It is on this computer, in the file you chose.' : 'It was downloaded to this computer (check your Downloads folder).');
    ui.result.hidden = false;
  }

  function resultRow(show) { if (ui) ui.result.hidden = !show; }
  function openResult() {
    const H = globalThis.hmpTools;
    const fail = () => say('Could not open the file in the player. It is still saved on this computer.');
    if (!lastResult || !H || typeof H.openFile !== 'function') { say('The player is not available here. Your video is still saved on this computer.'); return; }
    try { const r = H.openFile(lastResult.file); if (r && typeof r.catch === 'function') r.catch(fail); }
    catch (e) { fail(); }
  }

  async function recordAgain() {
    if (state !== 'idle') return;
    resultRow(false);
    if (srcKind() === 'camera' && !capStream) await previewCamera();
    else say(capStream ? MSG_CAMERA_READY : MSG_SCREEN_READY);
    updateUI();
  }

  // Closing the dialog (or leaving the page) stops a recording, keeps what was written, and releases devices.
  async function teardown() {
    closing = true;
    closeGlobalHotkey();
    try {
      if (isActive()) await doStop();
      if (held) await saveHeld().catch(() => {});
    } finally {
      releaseCapture();
      stopTick();
      state = 'idle';
      closing = false;
      updateUI();
    }
  }

  // ---- events -----------------------------------------------------------------------------------------
  function onSourceChange() {
    updateSourceUI();
    serial(async () => {
      if (state !== 'idle') return;
      releaseCapture();
      if (srcKind() === 'camera') await previewCamera();
      else say(MSG_SCREEN_READY);
      updateUI();
    });
  }
  function onDeviceChange() {
    ui.src.value = ui.camSel.value === 'hmp-display' ? 'screen' : 'camera';
    region = null;
    previewInput();
  }

  function previewInput() {
    if (state !== 'idle' || pendingScreen) return;
    closeGlobalHotkey();
    if (srcKind() === 'camera' && !loopbackSelected()) {
      return serial(async () => { releaseCapture(); await previewCamera(); updateUI(); });
    }
    const camera = srcKind() === 'camera';
    const request = pendingScreen = requestDisplay(camera).then(stream => ({ stream }), error => ({ error }));
    updateUI();
    return serial(async () => {
      let stream;
      try {
        const result = await request;
        stream = result.stream;
        if ((!dlg?.open && !playerMode) || camera !== (srcKind() === 'camera')) return;
        if (result.error) throw result.error;
        releaseCapture();
        if (camera) {
          await acquire('camera');
          micStream = stream;
          attachEnd(stream);
        } else {
          await acquire('screen', request);
        }
        stream = null;
        say(loopbackSelected() && !(camera ? micStream : capStream).getAudioTracks().length
          ? 'No system audio was shared. Choose Preview input and enable audio in the sharing dialog.'
          : 'Preview is ready. Enable Record only a region and drag a rectangle, or record the full picture.');
      } catch (e) {
        say(explain(e, camera ? 'system audio' : 'screen'));
      } finally {
        C.stopStream(stream);
        pendingScreen = null;
        updateUI();
      }
    });
  }
  function onMicChange() {
    updateUI();
    if (state === 'idle' && (capStream || loopbackSelected())) previewInput();
  }
  function onRegionToggle() {
    if (ui.regionCb.checked && capStream && !region) say(MSG_DRAG);
    renderOverlay();
    updateUI();
  }

  // F2 (page focused, dialog open) toggles; ignored while typing in a text field.
  function typing(t) {
    if (!t) return false;
    if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
    return t.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|file|color)$/i.test(t.type);
  }
  function onKey(e) {
    if (e.key !== 'F2' || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!dlg || (!dlg.open && !playerMode) || hotkeyReady || typing(e.target)) return;
    e.preventDefault();
    HMPRecVideo.onHotkey();
  }

  function closeGlobalHotkey() {
    hotkeyFeed?.close();
    hotkeyFeed = null;
    hotkeyReady = false;
    if (ui) ui.hotkey.textContent = 'Enable global F2';
  }

  function toggleGlobalHotkey() {
    if (hotkeyFeed) { closeGlobalHotkey(); return; }
    if (!capStream || !layout() || (ui.regionCb.checked && !region)) {
      say('Preview the input and choose the recording area before enabling global F2.');
      return;
    }
    const feed = hotkeyFeed = new EventSource(globalThis.hmpRecordHotkeyURL);
    ui.hotkey.textContent = 'Connecting global F2…';
    feed.onmessage = ({ data }) => {
      if (hotkeyFeed !== feed) return;
      if (data === 'ready') {
        hotkeyReady = true;
        ui.hotkey.textContent = 'Disable global F2';
        say('Global F2 is ready. It starts and stops recording even when this window is minimized.');
      } else if (data === 'unavailable') {
        closeGlobalHotkey();
        say('Windows could not register F2. It may be in use by another app.');
      } else if (data === 'toggle' && hotkeyReady && dlg?.open) {
        serial(() => {
          if (!hotkeyReady || !dlg?.open) return;
          if (isActive()) return doStop();
          if (state === 'idle' && capStream && !held) return doStart(undefined, true);
        });
      }
    };
    feed.onerror = () => {
      if (hotkeyFeed !== feed) return;
      closeGlobalHotkey();
      say('The desktop hotkey connection ended. Enable global F2 to reconnect.');
    };
  }

  function setCaptureHandle() {
    try {
      const md = navigator.mediaDevices;
      if (md && typeof md.setCaptureHandleConfig === 'function') md.setCaptureHandleConfig({ handle: ownHandle, permittedOrigins: [location.origin] });
    } catch (e) { /* optional browser feature */ }
  }

  // ---- public API (also the shell's hmpTools hooks) -----------------------------------------------------
  function setRegionApi(r) {
    const u = ui || buildUI(document.getElementById(DIALOG_ID));
    if (!u) return null;
    if (!r) { region = null; u.regionCb.checked = false; }
    else { region = { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) }; u.regionCb.checked = true; }
    const L = layout();
    if (region && L) region = normRegion(region, L.vw, L.vh);
    renderOverlay();
    updateUI();
    return region ? { ...region } : null;
  }

  const HMPRecVideo = {
    setRegion: setRegionApi,
    start: startVideo,
    stop: () => serial(() => doStop()),
    exit: async () => {
      if (isActive()) await serial(() => doStop());
      return await exitPlayerMode();
    },
    onHotkey: () => isActive() ? serial(doStop) : startVideo(),
    state: () => state
  };
  globalThis.HMPRecVideo = HMPRecVideo;

  let playerBar = null, original = null;
  async function applyPlayerMode() {
    if (applying || state !== 'idle') return;
    applying = true;
    try {
      if (!capStream || (srcKind() === 'screen' && capKind !== 'screen')) {
        await previewInput();
        if (!capStream) return;
      }
      const stage = document.getElementById('stage'), footer = document.querySelector('footer');
      if (!stage || !footer) { say('The main player is not available.'); return; }
      original = { stageParent: ui.stage.parentNode, stageNext: ui.stage.nextSibling,
        statusParent: ui.status.parentNode, statusNext: ui.status.nextSibling,
        resultParent: ui.result.parentNode, resultNext: ui.result.nextSibling,
        timeParent: ui.time.parentNode, timeNext: ui.time.nextSibling,
        saveParent: ui.saveAgainBtn.parentNode, saveNext: ui.saveAgainBtn.nextSibling,
        startParent: ui.start.parentNode, startNext: ui.start.nextSibling,
        pauseParent: ui.pause.parentNode, pauseNext: ui.pause.nextSibling,
        stopParent: ui.stop.parentNode, stopNext: ui.stop.nextSibling };
      globalThis.HMPRecVideoPausePlayer?.();
      playerMode = true;
      document.body.dataset.hmpRecordVideo = '';
      stage.append(ui.stage);
      playerBar = mk('div', { className: 'rv-player-controls' });
      const exit = mk('button', { type: 'button', textContent: 'Exit recording mode' });
      exit.addEventListener('click', exitPlayerMode);
      ui.start.textContent = 'Record';
      playerBar.append(exit, ui.start, ui.pause, ui.stop, ui.time, ui.status, ui.result, ui.saveAgainBtn);
      footer.prepend(playerBar);
      dlg.close();
      updateUI();
    } finally { applying = false; }
  }
  async function exitPlayerMode() {
    if (!playerMode) return true;
    await serial(teardown);
    if (held) return false;
    playerMode = false;
    delete document.body.dataset.hmpRecordVideo;
    const restore = (node, name) => {
      const parent = original[name + 'Parent'], next = original[name + 'Next'];
      if (parent) parent.insertBefore(node, next && next.parentNode === parent ? next : null);  // start/pause/stop were never in the dialog DOM
    };
    restore(ui.stage, 'stage'); restore(ui.status, 'status'); restore(ui.result, 'result');
    restore(ui.saveAgainBtn, 'save'); restore(ui.start, 'start'); restore(ui.pause, 'pause'); restore(ui.stop, 'stop');
    restore(ui.time, 'time');
    playerBar.remove(); playerBar = null; original = null;
    return true;
  }
  function openTool(d) {
    const u = buildUI(d || document.getElementById(DIALOG_ID));
    if (!u) return;
    closing = false;
    if (!dlg.open) { try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); } }
    updateSourceUI();
    updateUI();
    refreshDevices();
    if (srcKind() === 'camera') serial(() => previewCamera());
  }
  function closeTool() {
    if (playerMode) return;
    serial(teardown).then(() => { if (dlg && dlg.open) { try { dlg.close(); } catch (e) { /* closed */ } } });
  }

  function tryRegister() {
    if (registered) return true;
    const H = globalThis.hmpTools;
    if (!H || typeof H.register !== 'function') return false;
    registered = true;
    H.register(TOOL_ID, { open: d => openTool(d), close: () => closeTool() });
    return true;
  }

  function bindGlobal() {
    document.addEventListener('keydown', onKey);
    window.addEventListener('pagehide', () => { serial(teardown); });
    window.addEventListener('resize', renderOverlay);
    const md = navigator.mediaDevices;
    if (md && md.addEventListener) md.addEventListener('devicechange', () => { if (dlg && dlg.open) refreshDevices(); });
  }

  function boot() {
    bindGlobal();
    setCaptureHandle();
    const prep = () => { try { buildUI(document.getElementById(DIALOG_ID)); } catch (e) { console.warn('[rec-video]', e); } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', prep);
    else prep();
    if (tryRegister()) return;
    // The shell may load after this file: retry on DOMContentLoaded and on a short timer.
    document.addEventListener('DOMContentLoaded', tryRegister);
    let tries = 0;
    const iv = setInterval(() => { if (tryRegister() || ++tries > 100) clearInterval(iv); }, 200);
  }
  boot();
})();
