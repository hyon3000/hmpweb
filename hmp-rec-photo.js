/* HMP Web - "Take photo" tool: camera or screen/window, PNG or JPEG, optional crop and countdown.
 * SPDX-License-Identifier: MIT OR Beerware
 * Everything stays on this computer: nothing is uploaded. The photo is saved to a local file (or downloaded).
 * Needs hmp-rec-common.js (globalThis.HMPRecCommon) loaded first. Registers itself as the 'photo' tool.
 */
(() => {
  'use strict';
  const MIN_FRAC = 0.02;       // smallest crop edge dragged with mouse or finger, as a share of the picture
  const FRAME_WAIT_MS = 4000;  // how long to wait for the first picture frame before giving up
  const FULL = { x: 0, y: 0, w: 1, h: 1 };
  const CSS = `
.hmp-ph{display:flex;flex-direction:column;gap:8px;width:100%;max-width:720px}
.hmp-ph [hidden]{display:none!important}
.hmp-ph-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.hmp-ph-note{font-size:.9em;opacity:.8}
.hmp-ph-num{display:inline-flex;gap:4px;align-items:center}
.hmp-ph-num input{width:6em}
.hmp-ph-stage{position:relative;width:100%;height:min(50vh,420px);background:#000;overflow:hidden}
.hmp-ph-content{position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;cursor:crosshair}
.hmp-ph-content video{display:block;width:100%;height:100%;object-fit:fill;pointer-events:none}
.hmp-ph-box{position:absolute;left:0;top:0;width:100%;height:100%;box-sizing:border-box;border:2px solid #fff;box-shadow:0 0 0 9999px rgba(0,0,0,.55);cursor:move}
.hmp-ph-box.hmp-ph-full{border-color:transparent;box-shadow:none}
.hmp-ph-full .hmp-ph-h{display:none}
.hmp-ph-h{position:absolute;width:18px;height:18px;margin:-9px 0 0 -9px;background:#fff;border:1px solid #333;box-sizing:border-box}
.hmp-ph-nw{left:0;top:0;cursor:nwse-resize}
.hmp-ph-ne{left:100%;top:0;cursor:nesw-resize}
.hmp-ph-sw{left:0;top:100%;cursor:nesw-resize}
.hmp-ph-se{left:100%;top:100%;cursor:nwse-resize}
.hmp-ph-warn{margin:0;font-weight:bold;color:#b00020}
.hmp-ph-hint{position:absolute;inset:0;margin:0;display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;color:#eee;pointer-events:none}
.hmp-ph-result{display:flex;flex-direction:column;gap:4px}
.hmp-ph-result canvas{display:block;max-width:100%;max-height:35vh;width:auto;height:auto;border:1px solid #888;background:#222}
`;

  const S = {
    dlg: null, ui: null, registered: false,
    source: 'camera', deviceId: '', stream: null, streamSource: '', startPromise: null, gen: 0,
    region: { ...FULL }, hasPhoto: false, countdown: 0, busy: false, saving: false,
    sameTabWarned: false, captureToken: '', drag: null
  };
  const $ = id => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const H = () => globalThis.HMPRecCommon;
  const isFull = r => r.w >= 0.9999 && r.h >= 0.9999;

  function make(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const k of Object.keys(attrs || {})) {
      if (k === 'text') el.textContent = attrs[k];
      else el.setAttribute(k, attrs[k]);
    }
    el.append(...kids);
    return el;
  }
  const lbl = (text, forId) => make('label', { for: forId, text });
  const say = msg => { if (S.ui) S.ui.status.textContent = msg; };

  // Friendly English text only. Raw error messages are never shown.
  function friendly(e, source) {
    const n = (e && e.name) || '';
    if (source === 'screen' && (n === 'NotAllowedError' || n === 'AbortError')) {
      return 'Screen capture was cancelled or not allowed. Press Take photo to choose a window or screen again.';
    }
    if (n === 'NotFoundError' || n === 'OverconstrainedError') {
      return source === 'screen' ? 'No window or screen was found to capture. Try again.' : 'No camera was found. Connect one and try again.';
    }
    return H().friendlyError(e, source === 'screen' ? 'screen sharing' : 'the camera');
  }

  // ---------- UI (built once per dialog; existing shell elements are reused, missing ones are created) ----------
  function ensureUI(dlg) {
    if (S.ui && S.dlg === dlg) return S.ui;
    S.dlg = dlg;
    if (!$('hmp-ph-css')) document.head.append(make('style', { id: 'hmp-ph-css', text: CSS }));
    const topIn = n => { while (n && n.parentElement && n.parentElement !== dlg) n = n.parentElement; return n && n.parentElement === dlg ? n : null; };
    const take = $('photo-take') || make('button', { id: 'photo-take', type: 'button', text: 'Take photo' });
    const save = $('photo-save') || make('button', { id: 'photo-save', type: 'button', text: 'Save' });
    const status = $('photo-status') || make('p', { id: 'photo-status', role: 'status' });
    // The tool is inserted above the shell's buttons: a placeholder keeps that spot while the buttons are moved.
    const ref = topIn(take) || topIn(status);
    const mark = document.createComment('hmp-photo');
    if (ref) ref.before(mark); else dlg.append(mark);

    const source = $('photo-source') || make('select', { id: 'photo-source' },
      make('option', { value: 'camera', text: 'Camera' }), make('option', { value: 'screen', text: 'Screen or window' }));
    if (!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) {
      const opt = source.querySelector('option[value="screen"]');
      if (opt) opt.remove(); // e.g. phones: no screen capture
    }

    const video = $('photo-preview') || make('video', { id: 'photo-preview', 'aria-label': 'Live preview' });
    video.setAttribute('playsinline', '');
    video.setAttribute('autoplay', '');
    video.muted = true;
    const handles = ['nw', 'ne', 'sw', 'se'].map(h => make('span', { class: 'hmp-ph-h hmp-ph-' + h, 'data-h': h }));
    const box = make('div', { class: 'hmp-ph-box', 'data-h': 'move' }, ...handles);
    const content = make('div', { class: 'hmp-ph-content' }, video, box);
    const hint = make('p', { class: 'hmp-ph-hint' });
    const stage = make('div', { class: 'hmp-ph-stage' }, content, hint);

    const device = $('photo-device') || make('select', { id: 'photo-device', 'aria-label': 'Camera' });
    const deviceRow = make('div', { class: 'hmp-ph-row' }, lbl('Camera:', 'photo-device'), device);
    const format = $('photo-format') || make('select', { id: 'photo-format' },
      make('option', { value: 'png', text: 'PNG (lossless, larger file)' }), make('option', { value: 'jpg', text: 'JPEG (smaller file)' }));
    const quality = $('photo-quality') || make('input', { id: 'photo-quality', type: 'range', min: '0.5', max: '1', step: '0.05', value: '0.9', 'aria-label': 'JPEG quality' });
    const qualityOut = make('output', { id: 'photo-quality-out', for: 'photo-quality' });
    const timer = $('photo-timer') || make('select', { id: 'photo-timer' },
      make('option', { value: '0', text: 'Off' }), make('option', { value: '3', text: '3 s' }), make('option', { value: '10', text: '10 s' }));
    const optRow = make('div', { class: 'hmp-ph-row' }, lbl('Format:', 'photo-format'), format,
      lbl('Quality:', 'photo-quality'), quality, qualityOut, lbl('Timer:', 'photo-timer'), timer);

    const full = $('photo-full') || make('button', { id: 'photo-full', type: 'button', text: 'Full area' });
    const num = {};
    const numBox = (k, text) => {
      num[k] = $('photo-r' + k) || make('input', { id: 'photo-r' + k, type: 'number', min: '0', step: '1', 'aria-label': 'Crop ' + text });
      return make('label', { class: 'hmp-ph-num' }, text + ' ', num[k]);
    };
    const warn = $('photo-warn') || make('p', { id: 'photo-warn', class: 'hmp-ph-warn', role: 'alert', hidden: '' });
    const cropRow = make('div', { class: 'hmp-ph-row' }, full, numBox('x', 'X'), numBox('y', 'Y'), numBox('w', 'Width'), numBox('h', 'Height'),
      make('span', { class: 'hmp-ph-note', text: 'Drag on the picture to choose the area to keep. Drag the corners to resize it.' }));

    const canvas = $('photo-canvas') || make('canvas', { id: 'photo-canvas', 'aria-label': 'Photo taken' });
    const result = make('div', { class: 'hmp-ph-result', hidden: '' }, canvas);
    const open = $('photo-open') || make('button', { id: 'photo-open', type: 'button', text: 'Open in player' });
    const retake = $('photo-retake') || make('button', { id: 'photo-retake', type: 'button', text: 'Retake' });
    const actions = make('div', { class: 'hmp-ph-row' }, take, save, open, retake);
    if (source.closest('p')) source.closest('p').hidden = true;
    const preview = make('button', { id: 'photo-preview-source', type: 'button', text: 'Preview input' });
    deviceRow.append(preview);
    const wrap = make('div', { class: 'hmp-ph', id: 'photo-tool' }, deviceRow, optRow, stage, warn, cropRow, result, actions);
    mark.replaceWith(wrap);
    if (!status.isConnected) dlg.append(status);
    take.disabled = false;
    save.disabled = true;  // Save needs a taken photo

    const ui = { source, device, deviceRow, format, quality, qualityOut, timer, full, num, stage, content, video, box, hint,
      warn, canvas, result, take, save, open, retake, status };
    S.ui = ui;
    source.addEventListener('change', onSourceChange);
    device.addEventListener('change', onDeviceChange);
    preview.addEventListener('click', () => beginStart(S.source));
    format.addEventListener('change', syncFormat);
    quality.addEventListener('input', syncFormat);
    take.addEventListener('click', takePhoto);
    save.addEventListener('click', savePhoto);
    open.addEventListener('click', openInPlayer);
    retake.addEventListener('click', retakePhoto);
    full.addEventListener('click', () => setRegion(FULL));
    Object.keys(num).forEach(k => num[k].addEventListener('change', onNumChange));
    content.addEventListener('pointerdown', onDown);
    content.addEventListener('pointermove', onMove);
    content.addEventListener('pointerup', onUp);
    content.addEventListener('pointercancel', onUp);
    video.addEventListener('loadedmetadata', layoutStage);
    video.addEventListener('resize', layoutStage);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => layoutStage()).observe(stage);
    dlg.addEventListener('close', cleanup);
    syncFormat();
    updateHint();
    return ui;
  }

  function syncFormat() {
    const ui = S.ui, jpg = ui.format.value === 'jpg';
    ui.quality.disabled = !jpg;
    ui.qualityOut.textContent = jpg ? Math.round(Number(ui.quality.value) * 100) + '%' : '';
  }

  function updateHint() {
    const ui = S.ui;
    if (!ui) return;
    ui.hint.textContent = S.source === 'screen'
      ? 'Choose Preview input to share a screen, window or tab.'
      : 'Your camera picture will appear here.';
    ui.hint.hidden = !!S.stream;
  }

  // Puts the live picture (object-fit: contain look) into the stage and keeps the crop box on it.
  function layoutStage() {
    const ui = S.ui;
    if (!ui) return;
    const sw = ui.stage.clientWidth, sh = ui.stage.clientHeight, vw = ui.video.videoWidth, vh = ui.video.videoHeight;
    let w = sw, h = sh, l = 0, t = 0;
    if (sw && sh && vw && vh) {
      const k = Math.min(sw / vw, sh / vh);
      w = Math.round(vw * k); h = Math.round(vh * k);
      l = Math.round((sw - w) / 2); t = Math.round((sh - h) / 2);
    }
    const st = ui.content.style;
    st.left = l + 'px'; st.top = t + 'px'; st.width = w + 'px'; st.height = h + 'px';
    drawBox();
    syncReadout();
  }

  // ---------- Crop area (stored as fractions of the picture, so it survives resolution changes) ----------
  function normRegion(r, mw = MIN_FRAC, mh = MIN_FRAC) {
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite)) return { ...FULL };
    const w = clamp(r.w, mw, 1), h = clamp(r.h, mh, 1);
    return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
  }
  function setRegion(r, mw, mh) {
    S.region = normRegion(r, mw, mh);
    drawBox();
    syncReadout();
  }
  function drawBox() {
    const ui = S.ui, r = S.region, b = ui.box.style;
    b.left = (r.x * 100) + '%'; b.top = (r.y * 100) + '%';
    b.width = (r.w * 100) + '%'; b.height = (r.h * 100) + '%';
    ui.box.classList.toggle('hmp-ph-full', isFull(r));
  }
  function syncReadout() {
    const ui = S.ui;
    if (!ui) return;
    const vw = ui.video.videoWidth || 0, vh = ui.video.videoHeight || 0, r = S.region;
    const vals = { x: r.x * vw, y: r.y * vh, w: r.w * vw, h: r.h * vh };
    for (const k of Object.keys(ui.num)) {
      ui.num[k].disabled = !vw;
      ui.num[k].value = vw ? Math.round(vals[k]) : '';
    }
  }
  function onNumChange() {
    const ui = S.ui, vw = ui.video.videoWidth, vh = ui.video.videoHeight;
    if (!vw || !vh) { syncReadout(); return; }
    const n = {};
    for (const k of ['x', 'y', 'w', 'h']) n[k] = Number(ui.num[k].value);
    if (!Object.values(n).every(Number.isFinite)) { syncReadout(); return; }
    // Keep the typed value; the size shrinks to fit inside the picture instead of moving the typed edge.
    const x = clamp(Math.round(n.x), 0, vw - 1), y = clamp(Math.round(n.y), 0, vh - 1);
    const w = clamp(Math.round(n.w), 1, vw - x), h = clamp(Math.round(n.h), 1, vh - y);
    setRegion({ x: x / vw, y: y / vh, w: w / vw, h: h / vh }, 1 / vw, 1 / vh);
  }
  // Source pixel rectangle for the current crop. Full area = the whole frame.
  function cropRect(vw, vh) {
    const r = S.region;
    const sx = clamp(Math.round(r.x * vw), 0, vw - 1), sy = clamp(Math.round(r.y * vh), 0, vh - 1);
    const sw = clamp(Math.round(r.w * vw), 1, vw - sx), sh = clamp(Math.round(r.h * vh), 1, vh - sy);
    return { sx, sy, sw, sh };
  }

  // Mouse and touch both arrive as pointer events. Pointer position as a fraction of the picture on screen.
  function fracOf(ev) {
    const r = S.ui.content.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { fx: clamp((ev.clientX - r.left) / r.width, 0, 1), fy: clamp((ev.clientY - r.top) / r.height, 0, 1) };
  }
  function onDown(ev) {
    if (!S.stream || !S.ui.video.videoWidth || ev.button > 0) return;
    const p = fracOf(ev);
    if (!p) return;
    let mode = (ev.target.getAttribute && ev.target.getAttribute('data-h')) || 'new';
    if (mode === 'move' && isFull(S.region)) mode = 'new'; // dragging on the full picture starts a new area
    ev.preventDefault();
    S.drag = { mode, pid: ev.pointerId, ax: p.fx, ay: p.fy, orig: { ...S.region }, last: null };
    try { S.ui.content.setPointerCapture(ev.pointerId); } catch { /* synthetic or unsupported: fine */ }
  }
  function onMove(ev) {
    const d = S.drag;
    if (!d || ev.pointerId !== d.pid) return;
    const p = fracOf(ev);
    if (!p) return;
    const o = d.orig;
    let r;
    if (d.mode === 'new') {
      r = { x: Math.min(d.ax, p.fx), y: Math.min(d.ay, p.fy), w: Math.abs(p.fx - d.ax), h: Math.abs(p.fy - d.ay) };
    } else if (d.mode === 'move') {
      r = { x: o.x + (p.fx - d.ax), y: o.y + (p.fy - d.ay), w: o.w, h: o.h };
    } else { // corner handle: nw, ne, sw or se
      const e = { l: o.x, t: o.y, r: o.x + o.w, b: o.y + o.h };
      if (d.mode.includes('w')) e.l = p.fx; else e.r = p.fx;
      if (d.mode.includes('n')) e.t = p.fy; else e.b = p.fy;
      if (e.r - e.l < MIN_FRAC) { if (d.mode.includes('w')) e.l = e.r - MIN_FRAC; else e.r = e.l + MIN_FRAC; }
      if (e.b - e.t < MIN_FRAC) { if (d.mode.includes('n')) e.t = e.b - MIN_FRAC; else e.b = e.t + MIN_FRAC; }
      r = { x: e.l, y: e.t, w: e.r - e.l, h: e.b - e.t };
    }
    d.last = r;
    setRegion(r);
  }
  function onUp(ev) {
    const d = S.drag;
    if (!d || ev.pointerId !== d.pid) return;
    S.drag = null;
    try { S.ui.content.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    const tiny = !d.last || d.last.w < MIN_FRAC || d.last.h < MIN_FRAC;
    if (d.mode === 'new' && tiny) setRegion(d.orig); // a plain tap keeps the previous area
  }

  // ---------- Source: camera or screen/window ----------
  function stopCurrent() {
    cancelCountdown();
    if (S.stream) H().stopStream(S.stream);
    S.stream = null;
    S.streamSource = '';
    if (S.ui) {
      S.ui.video.srcObject = null;
      S.ui.warn.hidden = true;
      layoutStage();
      updateHint();
    }
  }
  function onEnded(stream) {
    if (stream !== S.stream) return;
    const was = S.streamSource;
    stopCurrent();
    say(was === 'screen'
      ? 'Screen sharing stopped. Press Take photo to choose again.'
      : 'The camera was stopped or unplugged. Press Take photo to start it again.');
  }
  // Starts the chosen source. Runs synchronously up to the browser call, so the click's user activation still applies.
  async function startSource(source) {
    const my = ++S.gen;
    stopCurrent();
    say(source === 'screen' ? 'Choose a window or screen to capture in the picker.' : 'Starting the camera...');
    let stream;
    try {
      if (source === 'screen') {
        S.captureToken = 'hmp-photo-' + Math.random().toString(36).slice(2);
        try {
          navigator.mediaDevices.setCaptureHandleConfig({ handle: S.captureToken, exposeOrigin: false, permittedOrigins: [location.origin] });
        } catch { /* not supported here: the same-tab check is skipped */ }
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } else {
        const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
        if (S.deviceId) video.deviceId = S.deviceId;
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      }
    } catch (e) {
      if (my === S.gen) { say(friendly(e, source)); updateHint(); }
      return null;
    }
    if (my !== S.gen) { H().stopStream(stream); return null; } // superseded or closed while the prompt was open
    S.stream = stream;
    S.streamSource = source;
    S.region = { ...FULL };
    const v = S.ui.video;
    v.srcObject = stream;
    v.play().catch(() => {});
    stream.getTracks().forEach(t => t.addEventListener('ended', () => onEnded(stream)));
    const track = stream.getVideoTracks()[0];
    if (source === 'camera') {
      S.deviceId = (track && track.getSettings().deviceId) || S.deviceId;
      refreshDevices();
    }
    layoutStage();
    updateHint();
    say(source === 'screen' ? 'Screen preview is on. Press Take photo to capture.' : 'Camera is on. Press Take photo when you are ready.');
    if (source === 'screen' && track) checkSameTab(track);
    return stream;
  }
  function beginStart(source) {
    const p = startSource(source);
    S.startPromise = p;
    p.finally(() => { if (S.startPromise === p) S.startPromise = null; });
    return p;
  }
  function ensureStream() {
    if (S.stream) return Promise.resolve(S.stream);
    return S.startPromise || beginStart(S.source);
  }
  // Warns once per page session if the chosen window is this very page (Capture Handle API, Chromium-based browsers).
  function checkSameTab(track) {
    if (S.sameTabWarned || !S.captureToken || typeof track.getCaptureHandle !== 'function') return;
    let ch = null;
    try { ch = track.getCaptureHandle(); } catch { ch = null; }
    if (ch && ch.handle === S.captureToken) {
      S.sameTabWarned = true;
      S.ui.warn.textContent = 'You are sharing this page itself; choose another window or screen';
      S.ui.warn.hidden = false;
    }
  }
  async function refreshDevices() {
    const sel = S.ui.device;
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    let cams = [];
    try { cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch {}
    sel.replaceChildren(new Option('Default camera', ''));
    cams.forEach((d, i) => { if (d.deviceId) sel.add(new Option(d.label || 'Camera ' + (i + 1), d.deviceId)); });
    if (navigator.mediaDevices.getDisplayMedia) sel.add(new Option('Screen, window or tab (loopback)', 'hmp-display'));
    const value = S.source === 'screen' ? 'hmp-display' : S.deviceId;
    if ([...sel.options].some(o => o.value === value)) sel.value = value;
  }
  function onSourceChange() {
    S.source = S.ui.source.value === 'screen' ? 'screen' : 'camera';
    S.gen++;
    S.startPromise = null;
    stopCurrent();
    if (S.source === 'camera' && S.dlg.open) beginStart('camera');
    else say(S.source === 'screen' ? 'Press Take photo to choose a window or screen to capture.' : 'Press Take photo to start the camera.');
  }
  function onDeviceChange() {
    const id = S.ui.device.value;
    S.source = id === 'hmp-display' ? 'screen' : 'camera';
    S.ui.source.value = S.source;
    if (S.source === 'camera') S.deviceId = id;
    clearPhoto();
    if (S.dlg.open) beginStart(S.source);
  }

  // ---------- Taking the photo ----------
  function waitForFrames(video) {
    return new Promise(resolve => {
      const t0 = Date.now();
      const tick = () => {
        if (!S.stream) return resolve(false);
        if (video.videoWidth && video.readyState >= 2) return resolve(true);
        if (Date.now() - t0 > FRAME_WAIT_MS) return resolve(false);
        setTimeout(tick, 50);
      };
      tick();
    });
  }
  // Take photo (button, F2, or Space on the focused button). Starts the source first if it is off.
  async function takePhoto() {
    try {
      if (S.countdown) { cancelCountdown(); say('Countdown cancelled. Press Take photo to start again.'); return; }
      if (S.busy) return;
      S.busy = true;
      let ready = false;
      try {
        const stream = await ensureStream();
        if (!stream) return;
        ready = await waitForFrames(S.ui.video);
      } finally { S.busy = false; }
      if (!ready) { if (S.stream) say('The picture is not ready yet. Please wait a moment and press Take photo again.'); return; }
      const secs = Number(S.ui.timer.value) || 0;
      if (secs > 0) startCountdown(secs); else capture();
    } catch (e) {
      say(friendly(e, S.source));
    }
  }
  function startCountdown(secs) {
    let left = secs;
    say('Photo in ' + left + ' s. Press Take photo again to cancel.');
    S.countdown = setInterval(() => {
      left -= 1;
      if (left > 0) { say('Photo in ' + left + ' s. Press Take photo again to cancel.'); return; }
      cancelCountdown();
      if (S.stream) capture();
      else say('The camera or screen stopped before the photo was taken.');
    }, 1000);
  }
  function cancelCountdown() {
    if (S.countdown) { clearInterval(S.countdown); S.countdown = 0; }
  }
  function capture() {
    const v = S.ui.video;
    if (!v.videoWidth || !v.videoHeight) { say('The picture is not ready yet. Please try again.'); return; }
    const cr = cropRect(v.videoWidth, v.videoHeight);
    const c = S.ui.canvas;
    c.width = cr.sw;
    c.height = cr.sh;
    c.getContext('2d').drawImage(v, cr.sx, cr.sy, cr.sw, cr.sh, 0, 0, cr.sw, cr.sh);
    S.hasPhoto = true;
    S.ui.save.disabled = false;
    S.ui.result.hidden = false;
    const cropped = cr.sw !== v.videoWidth || cr.sh !== v.videoHeight;
    say('Photo taken: ' + cr.sw + ' x ' + cr.sh + ' pixels' + (cropped ? ' (cropped area)' : '') + '. Choose Save, Open in player or Retake.');
  }
  function clearPhoto() {
    S.hasPhoto = false;
    if (S.ui) { S.ui.save.disabled = true; S.ui.canvas.width = 0; S.ui.canvas.height = 0; S.ui.result.hidden = true; }
  }
  function retakePhoto() { clearPhoto(); return takePhoto(); }

  // ---------- Saving and opening ----------
  function encodeCurrent() {
    const jpg = S.ui.format.value === 'jpg';
    const mime = jpg ? 'image/jpeg' : 'image/png';
    const q = jpg ? Number(S.ui.quality.value) : undefined;
    return new Promise(resolve => S.ui.canvas.toBlob(resolve, mime, q))
      .then(blob => (blob ? { blob, mime, ext: jpg ? 'jpg' : 'png' } : null));
  }
  async function saveEncoded(enc) {
    const res = await H().saveBlob(enc.blob, 'photo-' + H().stamp() + '.' + enc.ext, enc.ext, 'Photo');
    let text = 'Saving was cancelled. Choose Save again to keep the photo.';
    if (res) {
      text = 'Saved: ' + res.name + ' (' + H().fmtSize(res.size) + ')';
      if (res.where === 'download') text += '. Your browser saved it to its downloads folder.';
    }
    say(text);
    return text;
  }
  async function savePhoto() {
    if (S.saving) return;
    if (!S.hasPhoto) { say('Take a photo first, then press Save.'); return; }
    S.saving = true;
    try {
      const enc = await encodeCurrent();
      if (!enc) { say('Something went wrong while preparing the photo. Please try again.'); return; }
      await saveEncoded(enc);
    } catch (e) {
      say(H().friendlyError(e, 'the photo'));
    } finally { S.saving = false; }
  }
  async function openInPlayer() {
    if (S.saving) return;
    if (!S.hasPhoto) { say('Take a photo first, then press Open in player.'); return; }
    S.saving = true;
    try {
      const enc = await encodeCurrent();
      if (!enc) { say('Something went wrong while preparing the photo. Please try again.'); return; }
      const hmp = globalThis.hmpTools;
      if (hmp && typeof hmp.openFile === 'function') {
        const file = new File([enc.blob], 'photo-' + H().stamp() + '.' + enc.ext, { type: enc.mime });
        try { await hmp.openFile(file); say('Opened in the player.'); const d = document.getElementById('dlg-photo'); if (d && d.open) d.close(); return; } catch { /* fall back to saving below */ }
      }
      const text = await saveEncoded(enc);
      say('The player is not available right now. ' + text);
    } catch (e) {
      say(H().friendlyError(e, 'the photo'));
    } finally { S.saving = false; }
  }

  // ---------- Keyboard, close, registration ----------
  function inTextField(el) {
    if (!el || !el.tagName) return false;
    if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].includes((el.type || '').toLowerCase());
    return false;
  }
  // Space on the focused Take button already works through the browser's button activation.
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'F2' || ev.repeat || !S.dlg || !S.dlg.open || inTextField(ev.target)) return;
    ev.preventDefault();
    takePhoto();
  });

  // Stops the camera or screen, cancels a countdown, and frees the photo. Safe to call more than once.
  function cleanup() {
    S.gen++;
    S.startPromise = null;
    S.busy = false;
    stopCurrent();
    clearPhoto();
    if (S.ui) say('');
  }
  window.addEventListener('pagehide', cleanup);

  function open(dlg) {
    const dialog = dlg || $('dlg-photo');
    if (!dialog) return;
    const ui = ensureUI(dialog);
    if (!dialog.open && typeof dialog.showModal === 'function') { try { dialog.showModal(); } catch { /* already open */ } }
    S.source = ui.source.value === 'screen' ? 'screen' : 'camera';
    refreshDevices();
    updateHint();
    if (S.source === 'camera') { if (!S.stream) beginStart('camera'); }
    else say('Choose Preview input to share a screen, window or tab.');
  }

  function init() {
    if (S.registered) return true;
    const hmp = globalThis.hmpTools;
    if (!H() || !hmp || typeof hmp.register !== 'function') return false;
    const dlg = $('dlg-photo');
    if (dlg) ensureUI(dlg);
    hmp.register('photo', { open: d => open(d), close: () => cleanup() });
    S.registered = true;
    return true;
  }
  if (!init()) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    let tries = 0;
    const timer = setInterval(() => { if (init() || ++tries > 100) clearInterval(timer); }, 100);
  }
})();
