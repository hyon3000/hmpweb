/* HMP long-audio editor panel: sound of any length (hours) on disk via hmp-audio-store-worker.js (piece table + OPFS).
 * Opened automatically by the audio editor for big WAV files, or: hmpAudioLong.open(file). Also exports HmpAudioEnv (mouse-drawn volume
 * envelope helper) and HmpAudioMeter (live spectrum meter) which the normal audio editor uses too. */
(() => {
  'use strict';
  const D = globalThis.HmpAudioDsp; if (!D) return;
  const LONG_FX = ['amplify', 'normalize', 'fadeIn', 'fadeOut', 'envelope', 'dc', 'invert', 'reverse', 'pan', 'swap', 'stereoWidth', 'filter', 'geq', 'peq', 'hum', 'compressor', 'multiband', 'limiter', 'gate', 'duck', 'distortion', 'noiseReduce', 'declip', 'declick', 'spectralEdit', 'pitch', 'tempo', 'echo', 'reverb', 'chorus', 'flanger', 'vibrato', 'tremolo', 'phaser', 'wah', 'toMono', 'toStereo', 'resample'];
  const fmtT = s => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + (s % 60).toFixed(3).padStart(6, '0'); };

  // ---------------------------------------------------------------- live spectrum meter (shared)
  const HmpAudioMeter = {
    start(canvas, analyser) {
      let on = true; const g = canvas.getContext('2d'), bins = new Uint8Array(analyser.frequencyBinCount), sr = analyser.context.sampleRate;
      const loop = () => {
        if (!on) return; analyser.getByteFrequencyData(bins); const w = canvas.width, h = canvas.height; g.fillStyle = '#0d0f12'; g.fillRect(0, 0, w, h);
        const bars = 48; for (let i = 0; i < bars; i++) { const f0 = 30 * Math.pow(18000 / 30, i / bars), f1 = 30 * Math.pow(18000 / 30, (i + 1) / bars), k0 = Math.floor(f0 / (sr / 2) * bins.length), k1 = Math.max(k0 + 1, Math.ceil(f1 / (sr / 2) * bins.length)); let m = 0; for (let k = k0; k < k1 && k < bins.length; k++) m = Math.max(m, bins[k]);
          const bh = m / 255 * h; g.fillStyle = m > 230 ? '#e55' : m > 170 ? '#ec5' : '#58d68d'; g.fillRect(i * w / bars + 1, h - bh, w / bars - 2, bh); }
        requestAnimationFrame(loop);
      };
      loop(); return () => { on = false; g.fillStyle = '#0d0f12'; g.fillRect(0, 0, canvas.width, canvas.height); };
    },
  };

  // ---------------------------------------------------------------- mouse-drawn volume envelope (shared)
  // ctl: {active():bool, range():[a,b], view():{start,spp,sr,rulerH,w,h}, getText():string, setText(str), redraw()}
  const DB_MIN = -60, DB_MAX = 12;
  const HmpAudioEnv = {
    points(ctl) { try { return D.parseEnvelope(ctl.getText()).map(p => [p[0], Math.max(DB_MIN, p[1])]); } catch { return []; } },
    toX(ctl, t) { const v = ctl.view(), [a] = ctl.range(); return (a + t * v.sr - v.start) / v.spp; },
    toY(ctl, db) { const v = ctl.view(); return v.rulerH + (v.h - v.rulerH) * (1 - (db - DB_MIN) / (DB_MAX - DB_MIN)); },
    draw(g, ctl) {
      if (!ctl.active()) return; const pts = this.points(ctl), v = ctl.view(); g.save(); g.strokeStyle = '#fc4'; g.fillStyle = '#fc4'; g.lineWidth = 1.5;
      const y0 = this.toY(ctl, 0); g.globalAlpha = .35; g.fillRect(0, y0, v.w, 1); g.globalAlpha = 1;
      if (pts.length) { g.beginPath(); pts.forEach((p, i) => { const x = this.toX(ctl, p[0]), y = this.toY(ctl, p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); pts.forEach(p => { g.beginPath(); g.arc(this.toX(ctl, p[0]), this.toY(ctl, p[1]), 4, 0, 7); g.fill(); }); }
      g.restore();
    },
    install(cv, ctl) {
      const write = pts => { pts.sort((a, b) => a[0] - b[0]); ctl.setText(pts.map(p => (+p[0].toFixed(3)) + ' = ' + (+p[1].toFixed(1))).join(', ')); ctl.redraw(); };
      let drag = -1;
      const pos = e => { const r = cv.getBoundingClientRect(), v = ctl.view(), [a] = ctl.range(); return { x: e.clientX - r.left, y: e.clientY - r.top, t: Math.max(0, (v.start + (e.clientX - r.left) * v.spp - a) / v.sr), db: Math.max(DB_MIN, Math.min(DB_MAX, DB_MAX - (e.clientY - r.top - v.rulerH) / (v.h - v.rulerH) * (DB_MAX - DB_MIN))) }; };
      cv.addEventListener('pointerdown', e => {
        if (!ctl.active()) return; e.stopImmediatePropagation(); e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch { } const p = pos(e), pts = this.points(ctl);
        let hit = pts.findIndex(q => Math.hypot(this.toX(ctl, q[0]) - p.x, this.toY(ctl, q[1]) - p.y) < 9);
        if (e.button === 2 || e.altKey) { if (hit >= 0) { pts.splice(hit, 1); write(pts); } return; }
        if (hit < 0) { pts.push([p.t, p.db]); pts.sort((a, b) => a[0] - b[0]); hit = pts.findIndex(q => q[0] === p.t); write(pts); }
        drag = hit;
      }, true);
      cv.addEventListener('pointermove', e => { if (drag < 0 || !ctl.active()) return; e.stopImmediatePropagation(); const p = pos(e), pts = this.points(ctl); if (!pts[drag]) return; pts[drag] = [p.t, p.db]; write(pts); }, true);
      cv.addEventListener('pointerup', e => { if (drag >= 0) { e.stopImmediatePropagation(); drag = -1; } }, true);
      cv.addEventListener('contextmenu', e => { if (ctl.active()) e.preventDefault(); });
    },
  };
  globalThis.HmpAudioMeter = HmpAudioMeter; globalThis.HmpAudioEnv = HmpAudioEnv;

  // ---------------------------------------------------------------- panel
  const css = document.createElement('style');
  css.textContent = `#dlg-audio-long{padding:0;border:1px solid #666;background:#1b1d22;color:#e6e6e6;width:min(1100px,96vw);height:min(92vh,880px);max-width:none}
#dlg-audio-long[open]{display:flex;flex-direction:column;position:fixed;inset:32px 0 70px;margin:0;width:100%;height:auto;max-width:none;max-height:none;border-radius:0;border-width:1px 0;z-index:85;overflow:hidden}
#dlg-audio-long .al-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 8px;background:#262a31}
#dlg-audio-long h2{margin:0 auto 0 0;font-size:16px}
#dlg-audio-long button,#dlg-audio-long select,#dlg-audio-long input{font:inherit}
#dlg-audio-long button{padding:3px 9px;background:#3a4150;color:#fff;border:1px solid #556;border-radius:3px;cursor:pointer}
#dlg-audio-long button:disabled{opacity:.45;cursor:default}
#dlg-audio-long .al-main{flex:1;min-height:0;overflow:auto;padding:6px 8px;display:flex;flex-direction:column;gap:6px}
#dlg-audio-long select,#dlg-audio-long input[type=number],#dlg-audio-long input[type=text]{background:#2b303a;color:#eee;border:1px solid #556;border-radius:3px}
#dlg-audio-long [hidden]{display:none!important}
#dlg-audio-long canvas{position:static;inset:auto;flex:none;width:100%;display:block;background:#0d0f12;touch-action:none;outline:none}
#dlg-audio-long .al-params{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:4px 12px;margin:6px 0}
#dlg-audio-long .al-params label{display:flex;gap:6px;align-items:center;font-size:13px}
#dlg-audio-long .al-params input[type=range]{flex:1;min-width:60px}#dlg-audio-long .al-params input[type=number]{width:72px}
#dlg-audio-long .al-dim{color:#9aa;font-size:12px}#dlg-audio-long .al-status{padding:3px 8px;background:#14161a;font-size:13px;min-height:18px}
#dlg-audio-long details{background:#22262d;border-radius:4px;padding:4px 8px}#dlg-audio-long summary{cursor:pointer;font-weight:600}
#dlg-audio-long pre{margin:4px 0;font-size:12px;white-space:pre-wrap}`;
  document.head.appendChild(css);
  const dlg = document.createElement('dialog'); dlg.id = 'dlg-audio-long'; dlg.setAttribute('aria-labelledby', 'al-title');
  dlg.innerHTML = `<div class="al-bar"><h2 id="al-title">Long audio editor</h2><button id="al-open">Open sound file…</button><input id="al-file" type="file" accept="audio/*,video/*,.wav,.flac,.ogg,.opus,.mp3,.m4a,.aac,.wma,.aif,.aiff,.mp4,.mkv,.webm,.mov" hidden>
<button id="al-undo" disabled>Undo</button><button id="al-redo" disabled>Redo</button><button id="al-save" disabled>Save…</button><button id="al-close">Close</button></div>
<div class="al-bar"><button id="al-play" disabled>Play</button><button id="al-stop" disabled>Stop</button><button id="al-cut" disabled>Cut</button><button id="al-copy" disabled>Copy</button><button id="al-paste" disabled>Paste</button><button id="al-del" disabled>Delete</button><button id="al-crop" disabled>Keep only selection</button><button id="al-sil" disabled>Make silent</button>
<label class="al-dim">Add silence (s) <input id="al-silen" type="number" min="0.01" max="3600" step="0.1" value="1" style="width:60px"></label><button id="al-inssil" disabled>Insert silence</button><button id="al-all" disabled>Select all</button>
<button id="al-zin">Zoom in</button><button id="al-zout">Zoom out</button><button id="al-zfit">Show all</button><button id="al-zsel">Zoom to selection</button><span class="al-dim" id="al-pos"></span></div>
<div class="al-main"><canvas id="al-canvas" tabindex="0" height="300" aria-label="Waveform of the long sound. Drag to select. Arrow keys move, plus and minus zoom."></canvas>
<input id="al-scroll" type="range" min="0" max="1000" value="0" style="width:100%" aria-label="Scroll position"><div class="al-bar" style="background:none;padding:0"><span class="al-dim">Live spectrum while playing:</span><canvas id="al-meter" width="480" height="40" style="width:480px;height:40px"></canvas></div>
<details open><summary>Effects (processed in pieces, so any length works)</summary><div class="al-bar" style="background:none;padding:2px 0"><select id="al-fx" aria-label="Effect"></select><button id="al-fx-apply" disabled>Apply to selection (or all)</button><button id="al-fx-learn" hidden disabled>Learn noise from selection</button><button id="al-fx-cancel" hidden>Cancel</button><progress id="al-prog" max="1" value="0" hidden></progress></div>
<p class="al-dim" id="al-fx-desc"></p><div class="al-params" id="al-params"></div></details>
<details><summary>Analyze (levels and loudness)</summary><div class="al-bar" style="background:none"><button id="al-an-run" disabled>Analyze selection (or all)</button></div><pre id="al-an-out">Not measured yet.</pre></details>
<details><summary>Markers, regions, loop and splitting</summary><div class="al-bar" style="background:none"><button id="al-mk-add" disabled>Add marker at cursor</button><button id="al-rg-add" disabled>Make region from selection</button><button id="al-lp-set" disabled>Set loop from selection</button><button id="al-mk-clear" disabled>Remove all</button></div>
<div class="al-bar" style="background:none"><label class="al-dim">Quiet below (dB) <input id="al-sp-thr" type="number" value="-50" min="-90" max="-10" style="width:60px"></label><label class="al-dim">for at least (ms) <input id="al-sp-min" type="number" value="1000" min="50" max="20000" style="width:70px"></label><button id="al-sp-mark" disabled>Mark silences</button><button id="al-sp-trunc" disabled>Shorten silences</button><button id="al-sp-split" disabled>Split into separate files…</button></div><p class="al-dim" id="al-mk-list">No markers.</p></details>
<details><summary>Save options</summary><div class="al-params"><label>File type <select id="al-fmt"><option value="wav">WAV (any length; over 4 GB it is saved as RF64)</option><option value="flac">FLAC (lossless, smaller)</option><option value="mp3">MP3</option><option value="opus">Opus</option><option value="ogg">OGG Vorbis</option></select></label><label>Quality <select id="al-q"></select></label><label>Bit depth <select id="al-bits"><option value="16">16-bit</option><option value="24">24-bit</option><option value="32">32-bit float</option><option value="8">8-bit</option></select></label><label>Dither <select id="al-dither"><option value="">None</option><option value="tpdf" selected>Standard (TPDF)</option><option value="shaped">Noise-shaped (quieter in the mid range)</option></select></label></div></details></div>
<div class="al-status" id="al-status" role="status" aria-live="polite">Open a sound or video file of any length (WAV, MP3, FLAC, OGG, Opus, M4A, AAC, WMA, AIFF, video soundtracks). Big files stay on disk, so memory use stays small.</div>`;
  document.body.appendChild(dlg);
  const $ = id => dlg.querySelector('#' + id), say = t => { $('al-status').textContent = t; };
  const S = { nch: 0, sr: 48000, frames: 0, name: 'audio', sel: [0, 0], cursor: 0, start: 0, spp: 1000, markers: [], regions: [], loop: null, clipFrames: 0, busy: false, canUndo: false, canRedo: false, profile: null, peaks: null, peakReq: 0, play: null, dirty: false, hist: { u: [], r: [] } };
  let worker = null, rid = 0; const pend = new Map(), progCb = new Map();

  function startWorker() {
    if (worker) return worker; worker = new Worker('hmp-audio-store-worker.js?v=203');
    worker.onmessage = e => { const m = e.data; if (m.type === 'progress') { progCb.get(m.id)?.(m); return; } if (m.type === 'opening') { progCb.get(m.id)?.(m); return; } const p = pend.get(m.id); if (!p) return; pend.delete(m.id); progCb.delete(m.id); m.type === 'error' ? p.rej(new Error(m.message)) : p.res(m); };
    worker.onerror = () => { for (const p of pend.values()) p.rej(new Error('The long-sound engine stopped. Please reopen the file.')); pend.clear(); worker = null; };
    return worker;
  }
  const call = (msg, onProg, transfer) => new Promise((res, rej) => { const id = ++rid; pend.set(id, { res, rej }); if (onProg) progCb.set(id, onProg); startWorker().postMessage({ ...msg, id }, transfer || []); });
  const len = () => S.frames, hasSel = () => S.sel[1] > S.sel[0], range = () => hasSel() ? [S.sel[0], S.sel[1]] : [0, len()], W = () => $('al-canvas').clientWidth || 800;
  const friendly = m => /^Cancelled/i.test(m) ? 'Cancelled. Nothing was changed.' : /LONG_UNSUPPORTED/.test(m) ? 'This effect is not available for very long sounds. Select a shorter part, or use another effect.' : /NOT_WAV/.test(m) ? 'This file could not be opened as sound.' : /NO_AUDIO/.test(m) ? 'This file has no sound track.' : /CODEC_LOAD/.test(m) ? 'The sound decoder could not be loaded. It needs an internet connection the first time. Please check the connection and try again.' : /FFmpeg|ffprobe|Unknown duration|No playable|Requested audio/i.test(m) ? 'This file could not be decoded. It may be damaged or in a format this browser cannot read.' : /UNSUPPORTED/.test(m) ? 'This kind of WAV (for example compressed) is not supported here. Convert it to a normal WAV first.' : /quota|storage|space/i.test(m) ? 'There is not enough free disk space in the browser storage for this step. Close other tabs or free some space.' : m.length < 160 ? m : 'That step could not be completed.';

  // ---------------------------------------------------------------- drawing
  let peakBusy = false, wantDraw = false;
  async function refreshPeaks() {
    if (peakBusy) { wantDraw = true; return; } if (!S.frames) { S.peaks = null; draw(); return; }
    peakBusy = true; wantDraw = false; const w = Math.max(100, W()), a = Math.max(0, Math.floor(S.start)), b = Math.min(S.frames, Math.ceil(S.start + w * S.spp));
    try {
      if (S.spp < 1) { const r = await call({ type: 'read', a, n: b - a }); S.peaks = { a, spp: S.spp, raw: r.chs }; }
      else { const r = await call({ type: 'peaks', a, b: a + w * S.spp, px: w }); S.peaks = { a, spp: S.spp, mn: r.mn, mx: r.mx }; }
    } catch { }
    peakBusy = false; draw(); if (wantDraw) refreshPeaks();
  }
  function draw() {
    const cv = $('al-canvas'); if (!dlg.open) return; const dpr = Math.min(2, devicePixelRatio || 1), w = Math.max(100, cv.clientWidth), h = 300;
    if (cv.width !== Math.round(w * dpr) || cv.height !== h * dpr) { cv.width = Math.round(w * dpr); cv.height = h * dpr; cv.style.height = h + 'px'; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0d0f12'; g.fillRect(0, 0, w, h);
    if (!S.frames) { g.fillStyle = '#789'; g.font = '14px sans-serif'; g.fillText('No sound loaded', 12, 24); return; }
    const rulerH = 18, spp = S.spp, x0 = S.start, nch = S.nch, laneH = (h - rulerH) / nch, sx = s => (s - x0) / spp;
    g.fillStyle = '#1a1d22'; g.fillRect(0, 0, w, rulerH); g.fillStyle = '#9ab'; g.font = '11px sans-serif';
    const steps = [0.001, 0.01, 0.1, 0.5, 1, 5, 10, 30, 60, 300, 600, 1800, 3600]; const stp = steps.find(s => s * S.sr / spp >= 80) || 3600;
    for (let t = Math.ceil(x0 / S.sr / stp) * stp; t * S.sr < x0 + w * spp; t += stp) { const x = sx(t * S.sr); g.fillRect(x, 10, 1, 8); g.fillText(fmtT(t).replace(/\.?0+$/, ''), x + 3, 10); }
    const pk = S.peaks;
    for (let c = 0; c < nch; c++) {
      const top = rulerH + c * laneH, mid = top + laneH / 2, amp = laneH / 2 - 2; g.fillStyle = '#10131a'; g.fillRect(0, top, w, laneH - 1); g.fillStyle = '#2a3140'; g.fillRect(0, mid, w, 1); g.fillStyle = g.strokeStyle = '#58d68d';
      if (!pk) continue;
      const off = (pk.a - x0) / spp;
      if (pk.raw) { g.beginPath(); const x = pk.raw[c]; for (let i = 0; i < x.length; i++) { const px = sx(pk.a + i), py = mid - Math.max(-1, Math.min(1, x[i])) * amp; i ? g.lineTo(px, py) : g.moveTo(px, py); } g.stroke(); if (1 / spp >= 6) for (let i = 0; i < x.length; i++) { g.beginPath(); g.arc(sx(pk.a + i), mid - Math.max(-1, Math.min(1, x[i])) * amp, 2.5, 0, 7); g.fill(); } }
      else for (let px = 0; px < pk.mn[c].length; px++) { const lo = Math.max(-1, pk.mn[c][px]), hi = Math.min(1, pk.mx[c][px]); g.fillRect(px + off, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp)); }
    }
    if (hasSel()) { g.fillStyle = 'rgba(90,140,255,.30)'; const a = sx(S.sel[0]), b = sx(S.sel[1]); g.fillRect(a, rulerH, b - a, h - rulerH); }
    for (const r of S.regions) { g.fillStyle = 'rgba(255,170,0,.16)'; g.fillRect(sx(r.start), rulerH, sx(r.end) - sx(r.start), h - rulerH); g.fillStyle = '#fa0'; g.fillText(r.label, sx(r.start) + 3, rulerH + 22); }
    if (S.loop) { g.fillStyle = 'rgba(80,220,120,.18)'; g.fillRect(sx(S.loop.start), rulerH, sx(S.loop.end) - sx(S.loop.start), 6); }
    for (const m of S.markers) { const x = sx(m.pos); if (x < -5 || x > w + 5) continue; g.fillStyle = '#f90'; g.fillRect(x, rulerH, 1, h - rulerH); g.fillText(m.label, x + 3, rulerH + 11); }
    g.fillStyle = '#fff'; g.fillRect(sx(S.cursor), rulerH, 1, h - rulerH); if (S.play) { g.fillStyle = '#f55'; g.fillRect(sx(S.play.at()), rulerH, 1.5, h - rulerH); }
    HmpAudioEnv.draw(g, envCtl);
    $('al-pos').textContent = (hasSel() ? 'Selection ' + fmtT(S.sel[0] / S.sr) + ' – ' + fmtT(S.sel[1] / S.sr) + ' (' + fmtT((S.sel[1] - S.sel[0]) / S.sr) + ')' : 'Cursor ' + fmtT(S.cursor / S.sr)) + '  |  length ' + fmtT(S.frames / S.sr) + '  |  ' + S.sr + ' Hz, ' + S.nch + ' ch';
    const sc = $('al-scroll'), maxStart = Math.max(0, S.frames - w * spp); sc.disabled = maxStart <= 0; sc.value = maxStart > 0 ? Math.round(1000 * S.start / maxStart) : 0;
  }
  const minSpp = 1 / 32, fitSpp = () => Math.max(minSpp, S.frames / W());
  function clampView() { const w = W(); S.spp = Math.min(Math.max(minSpp, S.spp), fitSpp()); S.start = Math.max(0, Math.min(S.start, Math.max(0, S.frames - w * S.spp))); }
  const view = () => { clampView(); void refreshPeaks(); draw(); };
  function zoomAt(f, c) { const w = W(), cc = c ?? (S.start + w * S.spp / 2), px = (cc - S.start) / S.spp; S.spp *= f; clampView(); S.start = cc - px * S.spp; view(); }
  const sampleAtX = x => Math.max(0, Math.min(S.frames, Math.round(S.start + x * S.spp)));
  const envCtl = { active: () => curId === 'envelope' && !!S.frames, range, view: () => ({ start: S.start, spp: S.spp, sr: S.sr, rulerH: 18, w: W(), h: 300 }), getText: () => curParams.points || '', setText: t => { curParams.points = t; const inp = $('al-params').querySelector('input[type=text]'); if (inp) inp.value = t; }, redraw: draw };
  HmpAudioEnv.install($('al-canvas'), envCtl);

  // ---------------------------------------------------------------- state sync
  function syncButtons() {
    const has = S.frames > 0, sel = has && hasSel(), busy = S.busy;
    for (const id of ['al-play', 'al-all', 'al-sil', 'al-inssil', 'al-save', 'al-an-run', 'al-mk-add', 'al-fx-apply', 'al-fx-learn', 'al-sp-mark', 'al-sp-trunc', 'al-sp-split']) $(id).disabled = !has || busy;
    for (const id of ['al-cut', 'al-copy', 'al-del', 'al-crop', 'al-rg-add', 'al-lp-set']) $(id).disabled = !sel || busy;
    $('al-paste').disabled = !has || !S.clipFrames || busy; $('al-undo').disabled = !S.canUndo || busy; $('al-redo').disabled = !S.canRedo || busy; $('al-stop').disabled = !S.play;
    $('al-fx-cancel').hidden = !busy; $('al-prog').hidden = !busy; $('al-mk-clear').disabled = !(S.markers.length + S.regions.length) && !S.loop; $('al-open').disabled = busy; exprPanel?.sync();
    $('al-mk-list').textContent = (S.markers.length ? S.markers.length + ' marker(s). ' : '') + (S.regions.length ? S.regions.length + ' region(s). ' : '') + (S.loop ? 'Loop ' + fmtT(S.loop.start / S.sr) + ' – ' + fmtT(S.loop.end / S.sr) + '.' : '') || 'No markers.';
  }
  const dock = () => { const st = document.getElementById('stage'); if (!st || !dlg.open) return; const b = st.getBoundingClientRect(); if (b.height < 120) return; dlg.style.inset = b.top + 'px auto auto 0'; dlg.style.width = document.documentElement.clientWidth + 'px'; dlg.style.height = b.height + 'px'; }; // fill the stage area between the menu bar and the transport bar, like the media editor
  const refreshAll = () => { dock(); clampView(); syncButtons(); void refreshPeaks(); draw(); };
  // Markers, regions and the loop are saved with every undo step (S.hist mirrors the engine's undo/redo stacks) and restored on undo/redo.
  const snap = () => JSON.parse(JSON.stringify({ markers: S.markers, regions: S.regions, loop: S.loop }));
  const restoreSnap = s => { S.markers = s.markers; S.regions = s.regions; S.loop = s.loop; };
  function applyResult(r, pre) {
    if (pre) { S.hist.u.push(pre); S.hist.r = []; }
    if (r.undoN != null) S.hist.u = S.hist.u.slice(Math.max(0, S.hist.u.length - r.undoN)); if (r.redoN != null) S.hist.r = S.hist.r.slice(Math.max(0, S.hist.r.length - r.redoN));
    if (r.frames != null) S.frames = r.frames; if (r.canUndo != null) { S.canUndo = r.canUndo; S.canRedo = r.canRedo; } if (r.clipFrames != null) S.clipFrames = r.clipFrames;
    if (r.nch) S.nch = r.nch; if (r.sr) { S.sr = r.sr; } if (r.layout) { S.nch = r.layout.nch; S.sr = r.layout.sr; }
    const e = r.edit; if (e) {
      const sh = p => e.crop ? (p >= e.crop[0] && p < e.crop[1] ? p - e.crop[0] : -1) : e.cuts ? p - e.cuts.reduce((s, [a, b]) => s + (p >= b ? b - a : p > a ? p - a : 0), 0) : p >= e.at + e.removed ? p + e.added - e.removed : p > e.at ? e.at : p;
      S.markers = S.markers.map(m => ({ ...m, pos: sh(m.pos) })).filter(m => m.pos >= 0); S.regions = S.regions.map(x => ({ ...x, start: sh(x.start), end: sh(x.end) })).filter(x => x.start >= 0 && x.end > x.start); if (S.loop) { const a = sh(S.loop.start), b = sh(S.loop.end); S.loop = a >= 0 && b > a ? { start: a, end: b } : null; }
      if (e.crop) { S.start = 0; S.cursor = 0; }
    }
    if (r.trimmed) say('The undo history got full, so the oldest steps were removed to save disk space.');
    S.sel = [0, 0]; S.cursor = Math.min(S.cursor, S.frames); S.dirty = true; refreshAll();
  }
  const busyRun = async (label, fn, prog) => {
    if (S.busy) return null; S.busy = true; syncButtons(); say(label + '…'); $('al-prog').value = 0;
    try { return await fn(m => { if (m.f != null) { $('al-prog').value = m.f; if (m.phase) say(m.phase + ' ' + Math.round(m.f * 100) + ' %'); } }); }
    catch (e) { say(friendly(e.message)); return null; } finally { S.busy = false; syncButtons(); }
  };

  // ---------------------------------------------------------------- open
  function adopt(r, how) {
    Object.assign(S, { nch: r.nch, sr: r.sr, frames: r.frames, name: r.name, markers: r.markers || [], regions: r.regions || [], loop: r.loop, sel: [0, 0], cursor: 0, start: 0, canUndo: false, canRedo: false, clipFrames: 0, dirty: false, profile: null, hist: { u: [], r: [] } });
    S.spp = fitSpp(); $('al-title').textContent = 'Long audio editor — ' + r.name; refreshAll();
    say('Opened ' + r.name + ': ' + fmtT(r.frames / r.sr) + ', ' + r.sr + ' Hz, ' + r.nch + ' channel(s)' + (how || '') + '. ' + (r.backend === 'opfs' ? 'Kept on disk, memory use stays small.' : 'Browser storage is not available, so this sound is kept in memory.'));
  }
  let decodeCancel = null;
  const resetDoc = () => { Object.assign(S, { nch: 0, frames: 0, sel: [0, 0], cursor: 0, start: 0, canUndo: false, canRedo: false, clipFrames: 0, dirty: false, peaks: null, markers: [], regions: [], loop: null, hist: { u: [], r: [] } }); $('al-title').textContent = 'Long audio editor'; refreshAll(); };
  async function openFile(file) {
    if (S.busy) return; if (S.dirty && S.frames && !confirm('You have unsaved changes. Open another file anyway?')) return;
    stopPlay(); let first = true;
    let wav = false; try { const h = new Uint8Array(await file.slice(0, 12).arrayBuffer()), t = String.fromCharCode(...h.subarray(0, 4)), w = String.fromCharCode(...h.subarray(8, 12)); wav = (t === 'RIFF' || t === 'RF64') && w === 'WAVE'; } catch { }
    if (!wav) return streamImport(file);
    const r = await busyRun('Reading ' + file.name, async onP => {
      try { return await call({ type: 'open', file }, m => { onP(m); if (m.type === 'opening') { Object.assign(S, { nch: m.nch, sr: m.sr, name: m.name }); } else if (m.frames && first) { first = false; S.frames = m.frames; S.start = 0; S.spp = Math.max(minSpp, m.frames / W() * 1); } if (m.frames) { S.frames = m.frames; S.spp = fitSpp(); S.start = 0; void refreshPeaks(); } }); }
      catch (e) { if (/UNSUPPORTED|NOT_WAV/.test(e.message)) return 'stream'; throw e; }
    });
    if (r === 'stream') return streamImport(file);
    if (!r) { const m = $('al-status').textContent; resetDoc(); say(m); return; }
    adopt(r);
  }
  // mp3 / flac / ogg / opus / m4a / aac / wma / aiff / video soundtracks: one streaming FFmpeg decode straight into the disk store
  async function streamImport(file) {
    const r = await busyRun('Decoding ' + file.name, async onP => {
      let ff = null, timer = 0, mc = null, cur = null, endP = null;
      const kill = () => { try { ff?.terminate(); } catch { } ff = null; };
      const fcall = (msg, transfer, onPr) => new Promise((res, rej) => {
        const id = ++rid; cur = { id, rej };
        ff.onmessage = e => { const m = e.data; if (m.id !== id) return; if (m.progress !== undefined) { onPr?.(m.progress); return; } if (m.error) rej(new Error(m.error)); else if (m.result !== undefined) res(m.result); };
        ff.onerror = e => rej(new Error('FFmpeg worker failed: ' + (e.message || '')));
        ff.postMessage({ ...msg, id }, transfer || []);
      });
      decodeCancel = () => { cur?.rej(new Error('Cancelled')); kill(); void call({ type: 'streamAbort' }).catch(() => { }); };
      try {
        let core; try { core = await globalThis.hmpBundledCodecCore?.(); } catch (e) { if (e && e.name === 'AbortError') throw e; throw new Error('CODEC_LOAD'); }
        say('Loading the sound decoder…'); ff = new Worker('hmp-ffmpeg-worker.js');
        const info = await fcall({ op: 'open', file, core }); if (!info.audio) throw new Error('NO_AUDIO');
        const rate = Math.round(info.rate) || 48000, nch = Math.max(1, Math.min(2, info.channels || 2)), expect = Math.ceil(info.duration * rate), fmt = expect * nch * 4 > 2.2e9 ? 'i16' : 'f32';
        let direct = false;
        for (let attempt = 0; attempt < 2; attempt++) { // 1st: FFmpeg writes straight into browser disk storage; 2nd (only if that is refused): blocks go through memory
          mc = new MessageChannel();
          const begun = await call({ type: 'streamBegin', port: mc.port1, nch, sr: rate, name: file.name, expect, fmt, direct: attempt === 0 }, null, [mc.port1]); direct = !!begun.handle;
          if (!direct) { endP = call({ type: 'streamEnd' }); endP.catch(() => { }); }
          const poll = async () => { try { const st = await call({ type: 'status' }); if (st.frames && st.frames !== S.frames) { S.frames = st.frames; S.nch = st.nch; S.sr = st.sr; S.spp = fitSpp(); S.start = 0; void refreshPeaks(); } } catch { } };
          if (!direct) timer = setInterval(poll, 700); say('Decoding ' + file.name + '…');
          try { await fcall({ op: 'stream', port: direct ? null : mc.port2, outputHandle: direct ? begun.handle : null, fmt, rate, channels: nch }, direct ? [] : [mc.port2], f => onP({ f: f * (direct ? 0.85 : 1), phase: 'Decoding' })); break; }
          catch (e) { if (direct && attempt === 0 && /OPFS sync handle|createSyncAccessHandle|NoModificationAllowed|NotAllowed/i.test(e.message)) { await call({ type: 'streamAbort' }).catch(() => { }); continue; } throw e; }
        }
        kill(); if (direct) { endP = call({ type: 'streamEnd' }, m => onP({ f: 0.85 + 0.15 * (m.f || 0), phase: m.phase })); } const res = await endP; return { ...res, fmt, downmixed: (info.channels || 2) > 2 };
      } catch (e) { kill(); void call({ type: 'streamAbort' }).catch(() => { }); if (endP) await endP.catch(() => { }); throw e; }
      finally { clearInterval(timer); decodeCancel = null; }
    });
    if (!r) { const m = $('al-status').textContent; resetDoc(); say(m); return; }
    adopt(r, r.downmixed ? ' (mixed down to stereo)' : '');
  }

  // ---------------------------------------------------------------- edit commands
  async function edit(op, extra, label) { const pre = snap(), r = await busyRun(label, () => call({ type: 'edit', op, ...extra })); if (r) { applyResult(r, pre); return r; } return null; }
  const doCut = async () => { if (!hasSel()) return; const [a, b] = S.sel; if (await edit('cut', { a, b }, 'Cutting')) { S.cursor = a; draw(); say('Cut. Undo is available.'); } };
  const doCopy = async () => { if (!hasSel()) return; const [a, b] = S.sel, r = await busyRun('Copying', () => call({ type: 'edit', op: 'copy', a, b })); if (r) { S.clipFrames = r.clipFrames; S.sel = [a, b]; syncButtons(); say('Copied ' + fmtT((b - a) / S.sr) + '.'); } };
  const doDelete = async () => { if (!hasSel()) return; const [a, b] = S.sel; if (await edit('delete', { a, b }, 'Deleting')) { S.cursor = a; draw(); say('Deleted. Undo is available.'); } };
  const doPaste = async () => { const a = hasSel() ? S.sel[0] : S.cursor, b = hasSel() ? S.sel[1] : S.cursor; if (await edit('paste', { a, b }, 'Pasting')) { S.sel = [a, a + S.clipFrames]; draw(); say('Pasted. Undo is available.'); } };
  const doSilence = async () => { if (hasSel()) { const [a, b] = S.sel; if (await edit('silence', { a, b }, 'Silencing')) { S.sel = [a, b]; draw(); } } };
  const doInsSil = async () => { const n = Math.round(Math.max(0.01, Math.min(3600, +$('al-silen').value || 1)) * S.sr), a = hasSel() ? S.sel[0] : S.cursor; if (await edit('insertSilence', { a, b: a, n }, 'Inserting')) { S.sel = [a, a + n]; draw(); } };
  const doCrop = async () => { if (hasSel()) { const [a, b] = S.sel; if (await edit('crop', { a, b }, 'Cropping')) { S.spp = fitSpp(); view(); } } };
  async function undoRedo(redo) { if (S.busy) return; const r = await busyRun(redo ? 'Redoing' : 'Undoing', () => call({ type: redo ? 'redo' : 'undo' })); if (r) { const cur = snap(); if (redo) { const nx = S.hist.r.pop(); S.hist.u.push(cur); if (nx) restoreSnap(nx); } else { const pv = S.hist.u.pop(); S.hist.r.push(cur); if (pv) restoreSnap(pv); } applyResult({ ...r, edit: null }); say(redo ? 'Redone.' : 'Undone.'); } }

  // ---------------------------------------------------------------- effects
  let curParams = {}, curId = 'amplify';
  for (const id of LONG_FX) { const f = D.EFFECTS[id]; if (!f) continue; let og = [...$('al-fx').children].find(o => o.label === f.group); if (!og) { og = document.createElement('optgroup'); og.label = f.group; $('al-fx').append(og); } og.append(new Option(f.name, id)); }
  function controls(container, params, values) {
    container.textContent = '';
    for (const q of params) {
      const l = document.createElement('label'); l.title = q.hint || ''; l.append(q.label + ' '); let el;
      if (q.type === 'num') { const r = document.createElement('input'); r.type = 'range'; r.min = q.min; r.max = q.max; r.step = q.step; r.value = values[q.id]; el = document.createElement('input'); el.type = 'number'; el.min = q.min; el.max = q.max; el.step = q.step; el.value = values[q.id];
        r.oninput = () => { el.value = r.value; values[q.id] = +r.value; }; el.onchange = () => { let v = +el.value; if (!isFinite(v)) v = q.def; v = Math.min(q.max, Math.max(q.min, v)); el.value = v; r.value = v; values[q.id] = v; }; l.append(r, el); }
      else if (q.type === 'sel') { el = document.createElement('select'); for (const [v, t] of q.options) el.append(new Option(t, v)); el.value = values[q.id]; el.onchange = () => { values[q.id] = el.value; }; l.append(el); }
      else if (q.type === 'bool') { el = document.createElement('input'); el.type = 'checkbox'; el.checked = !!values[q.id]; el.onchange = () => { values[q.id] = el.checked; }; l.append(el); }
      else { el = document.createElement('input'); el.type = 'text'; el.value = values[q.id]; el.style.flex = '1'; el.onchange = () => { values[q.id] = el.value; draw(); }; l.append(el); }
      container.append(l);
    }
  }
  function showFx(id) { curId = id; const fx = D.EFFECTS[id]; curParams = D.defaultsOf(id); $('al-fx-desc').textContent = fx.desc + (id === 'envelope' ? ' Click on the wave to add points, drag to move them, right-click (or Alt+click) a point to remove it.' : ''); controls($('al-params'), fx.params, curParams); $('al-fx-learn').hidden = id !== 'noiseReduce'; draw(); }
  async function applyFx() {
    const [a, b] = range(), whole = ['toMono', 'toStereo', 'resample'].includes(curId), pre = snap(), r = await busyRun(D.EFFECTS[curId].name, onP => call({ type: 'effect', effect: curId, params: { ...curParams }, a: whole ? 0 : a, b: whole ? S.frames : b, profile: S.profile }, onP));
    if (r) { applyResult({ ...r, edit: r.edit || null }, pre); S.sel = [a, r.edit && r.edit.added != null ? a + r.edit.added : b]; if (whole) { S.sel = [0, 0]; S.spp = fitSpp(); view(); } say(D.EFFECTS[curId].name + ' done. Undo is available.'); }
  }

  // ---------------------------------------------------------------- analysis, silences, export
  async function analyze() {
    const [a, b] = range(), r = await busyRun('Measuring', onP => call({ type: 'analyze', a, b }, onP)); if (!r) return; const f = v => isFinite(v) ? v.toFixed(2) : '-∞';
    let t = 'Range: ' + fmtT(a / S.sr) + ' – ' + fmtT(b / S.sr) + ' (' + (b - a) + ' samples), ' + S.sr + ' Hz, ' + S.nch + ' ch\n';
    r.stats.forEach((s, i) => { t += 'Channel ' + (i + 1) + ': peak ' + f(s.peakDb) + ' dB at ' + fmtT((a + s.peakAt) / S.sr) + ', RMS ' + f(s.rmsDb) + ' dB, DC offset ' + (s.dc * 100).toFixed(3) + ' %, clipped samples ' + s.clipped + '\n'; });
    t += 'Loudness: integrated ' + f(r.loud.lufs) + ' LUFS, loudest 0.4 s ' + f(r.loud.momentaryMax) + ' LUFS, loudest 3 s ' + f(r.loud.shortTermMax) + ' LUFS, range ' + f(r.loud.lra) + ' LU'; $('al-an-out').textContent = t; say('Measured.');
  }
  const download = (file, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 600000); };
  const safe = s => s.replace(/[\\/:*?"<>|]/g, '_');
  async function exportRange(a, b, fileName, onP) {
    const shift = p => p - a, mk = S.markers.filter(m => m.pos >= a && m.pos < b).map(m => ({ ...m, pos: shift(m.pos) })), rg = S.regions.filter(x => x.start >= a && x.end <= b).map(x => ({ ...x, start: shift(x.start), end: shift(x.end) })), lp = S.loop && S.loop.start >= a && S.loop.end <= b ? { start: shift(S.loop.start), end: shift(S.loop.end) } : null;
    return call({ type: 'export', a, b, bits: +$('al-bits').value, dither: $('al-dither').value || false, fileName, markers: mk, regions: rg, loop: lp }, onP);
  }
  // ---- save: WAV is written straight from the store; FLAC / MP3 / Opus / OGG are encoded by FFmpeg from a temporary WAV, streaming in and out of browser disk storage
  const FMT = { flac: { ext: 'flac', mime: 'audio/flac', muxer: 'flac', q: [['', 'Smallest lossless']], codec: () => ['-c:a', 'flac', '-compression_level', '5'], bits: 24 },
    mp3: { ext: 'mp3', mime: 'audio/mpeg', muxer: 'mp3', q: [['128', '128 kbit/s'], ['192', '192 kbit/s (good)'], ['256', '256 kbit/s'], ['320', '320 kbit/s (best)']], def: '192', codec: q => ['-c:a', 'libmp3lame', '-b:a', q + 'k', '-id3v2_version', '0', '-write_id3v1', '0'], bits: 16 },
    opus: { ext: 'opus', mime: 'audio/ogg', muxer: 'opus', q: [['96', '96 kbit/s'], ['128', '128 kbit/s (good)'], ['192', '192 kbit/s (best)']], def: '128', codec: q => ['-c:a', 'libopus', '-b:a', q + 'k', '-compression_level', '4', '-ar', '48000'], bits: 16 },
    ogg: { ext: 'ogg', mime: 'audio/ogg', muxer: 'ogg', q: [['3', 'Small'], ['5', 'Good'], ['7', 'Best']], def: '5', codec: q => ['-c:a', 'libvorbis', '-q:a', q], bits: 16 } };
  const fillQ = () => { const f = FMT[$('al-fmt').value], q = $('al-q'); q.textContent = ''; for (const [v, t] of (f ? f.q : [['', 'Not used for WAV']])) q.append(new Option(t, v)); if (f?.def) q.value = f.def; q.disabled = !f || f.q.length < 2; $('al-bits').disabled = $('al-dither').disabled = !!f; };
  $('al-fmt').onchange = fillQ; fillQ();
  let outFiles = [];
  async function opfsOut() { try { const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('hmp-audio-long', { create: true }), name = 'out-' + Date.now(), fh = await dir.getFileHandle(name, { create: true }); outFiles.push({ dir, name }); return fh; } catch { return null; } }
  async function cleanOut() { for (const o of outFiles.splice(0)) await o.dir.removeEntry(o.name).catch(() => { }); }
  async function encodeFile(wav, spec, q, onP, wantRam) {
    let core; try { core = await globalThis.hmpBundledCodecCore?.(); } catch (e) { throw new Error('CODEC_LOAD'); }
    const ff = new Worker('hmp-ffmpeg-worker.js'); let rejEnc = null; encCancel = () => { try { ff.terminate(); } catch { } rejEnc?.(new Error('Cancelled')); }; const id = ++rid;
    try {
      let fh = wantRam ? null : await opfsOut(), parts = null, mc = null, done = null;
      if (!fh) { mc = new MessageChannel(); parts = { buf: new Uint8Array(1 << 20), size: 0 }; mc.port1.onmessage = e => { const d = e.data; if (!d.data) return; const u = new Uint8Array(d.data), end = d.at + u.length; if (end > parts.buf.length) { const nb = new Uint8Array(Math.max(end, parts.buf.length * 2)); nb.set(parts.buf.subarray(0, parts.size)); parts.buf = nb; } parts.buf.set(u, d.at); parts.size = Math.max(parts.size, end); }; }
      const res = await new Promise((res2, rej) => { rejEnc = rej; ff.onmessage = e => { const m = e.data; if (m.id !== id) return; if (m.progress !== undefined) onP({ f: m.progress, phase: 'Encoding ' + spec.ext.toUpperCase() }); else if (m.error) rej(new Error(m.error)); else if (m.result) res2(m.result); }; ff.onerror = e => rej(new Error('FFmpeg worker failed: ' + (e.message || ''))); ff.postMessage({ op: 'encode-audio', id, file: wav, core, outputHandle: fh, port: mc ? mc.port2 : null, codec: spec.codec(q), muxer: spec.muxer }, mc ? [mc.port2] : []); });
      if (fh) return await fh.getFile(); await new Promise(r => setTimeout(r, 50)); return new Blob([parts.buf.subarray(0, parts.size)], { type: spec.mime });
    } finally { try { ff.terminate(); } catch { } encCancel = null; }
  }
  let encCancel = null;
  async function save() {
    const fmt = $('al-fmt').value, spec = FMT[fmt], base = safe(S.name) + '-edited';
    if (!spec) { const name = base + '.wav', r = await busyRun('Saving', async onP => { await call({ type: 'cleanExports' }); return exportRange(0, S.frames, name, onP); }); if (r) { download(r.file, name); S.dirty = false; say('Saved ' + name + ' (' + (r.bytes / 1048576).toFixed(1) + ' MB)' + (r.rf64 ? ', RF64 format for files over 4 GB.' : '.')); } return; }
    const name = base + '.' + spec.ext, r = await busyRun('Saving', async onP => {
      await call({ type: 'cleanExports' }); await cleanOut(); const st = await call({ type: 'status' });
      const w = await call({ type: 'export', a: 0, b: S.frames, bits: spec.bits, dither: fmt === 'flac' ? false : 'tpdf', fileName: base + '.tmp.wav', markers: [], regions: [], loop: null }, m => onP({ f: (m.f || 0) * 0.3, phase: 'Preparing' }));
      const out = await encodeFile(w.file, spec, $('al-q').value, m => onP({ f: 0.3 + 0.7 * m.f, phase: m.phase }), st.backend !== 'opfs');
      await call({ type: 'cleanExports' }); return out;
    });
    if (r) { download(new File([r], name, { type: spec.mime }), name); S.dirty = false; say('Saved ' + name + ' (' + (r.size / 1048576).toFixed(1) + ' MB).'); }
  }
  async function silences(kind) {
    const thr = +$('al-sp-thr').value, minlen = +$('al-sp-min').value, [a, b] = range(), pre = snap();
    const r = await busyRun('Looking for silence', onP => call({ type: 'silences', a, b, threshold: thr, minlen, truncate: kind === 'trunc', keep: 200 }, onP)); if (!r) return;
    if (kind === 'trunc') { applyResult(r, r.regions ? pre : null); say(r.regions ? 'Shortened ' + r.regions + ' silences (removed ' + fmtT(r.removed / S.sr) + '). Undo is available.' : 'No silences that long were found.'); return; }
    if (kind === 'mark') { await markerStep(() => r.spans.forEach(([x, y], i) => S.markers.push({ pos: Math.round((x + y) / 2), label: 'Silence ' + (i + 1) }))); say('Added ' + r.spans.length + ' marker(s).'); return; }
    if (!r.spans.length) { say('No silences found, so nothing to split. Try a higher dB value or a shorter time.'); return; }
    const cuts = [a, ...r.spans.map(([x, y]) => Math.round((x + y) / 2)), b], parts = []; for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i + 1] - cuts[i] > S.sr * 0.3) parts.push([cuts[i], cuts[i + 1]]);
    if (!confirm('This will save ' + parts.length + ' separate WAV files, one after the other. Your browser may ask to allow multiple downloads. Continue?')) return;
    await busyRun('Splitting', async onP => { await call({ type: 'cleanExports' }); for (let i = 0; i < parts.length; i++) { const nm = safe(S.name) + '-part' + String(i + 1).padStart(3, '0') + '.wav', x = await exportRange(parts[i][0], parts[i][1], nm, m => onP({ f: (i + m.f) / parts.length, phase: 'Saving part ' + (i + 1) + ' of ' + parts.length })); download(x.file, nm); await new Promise(r2 => setTimeout(r2, 700)); } say('Saved ' + parts.length + ' files.'); });
  }

  // ---------------------------------------------------------------- playback (streamed from the store)
  function stopPlay() { const p = S.play; if (!p) return; p.stopped = true; try { p.stopMeter?.(); } catch { } for (const s of p.srcs) { try { s.stop(); } catch { } } try { p.ctx.close(); } catch { } S.play = null; syncButtons(); draw(); }
  async function play() {
    if (S.play) { stopPlay(); return; } if (!S.frames) return; globalThis.HmpAudioExpr?.pauseMain();
    let [a, b] = hasSel() ? S.sel : [S.cursor >= S.frames ? 0 : S.cursor, S.frames]; if (b <= a) { say('Nothing to play here.'); return; }
    let ctx; try { ctx = new AudioContext({ sampleRate: S.sr }); } catch { say('Sound playback is not available in this browser.'); return; }
    const an = ctx.createAnalyser(); an.fftSize = 2048; an.connect(ctx.destination); const rec = { ctx, srcs: [], stopped: false, t0: ctx.currentTime, at: () => Math.min(b, a + Math.max(0, ctx.currentTime - rec.t0) * S.sr), stopMeter: HmpAudioMeter.start($('al-meter'), an) };
    S.play = rec; syncButtons(); try { await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); } catch { }
    rec.t0 = ctx.currentTime + 0.1; const tick = () => { if (S.play === rec) { draw(); requestAnimationFrame(tick); } }; tick();
    const CH = Math.round(S.sr * 2); let pos = a, tNext = rec.t0;
    try {
      while (pos < b && !rec.stopped) {
        while (!rec.stopped && tNext - ctx.currentTime > 6) await new Promise(r => setTimeout(r, 200));
        if (rec.stopped) break; const n = Math.min(CH, b - pos), r = await call({ type: 'read', a: pos, n }), ab = ctx.createBuffer(r.chs.length, n, S.sr); r.chs.forEach((x, c) => ab.copyToChannel(x, c));
        const src = ctx.createBufferSource(); src.buffer = ab; src.connect(an); src.start(Math.max(tNext, ctx.currentTime)); rec.srcs.push(src); if (rec.srcs.length > 8) rec.srcs.shift(); tNext = Math.max(tNext, ctx.currentTime) + n / S.sr; pos += n;
      }
      while (!rec.stopped && tNext > ctx.currentTime) await new Promise(r => setTimeout(r, 100));
    } catch { say('Playback stopped.'); }
    if (S.play === rec) stopPlay();
  }

  // ---------------------------------------------------------------- events
  const cv = $('al-canvas'); let drag = null;
  cv.addEventListener('pointerdown', e => { if (!S.frames) return; cv.focus(); try { cv.setPointerCapture(e.pointerId); } catch { } const r = cv.getBoundingClientRect(), s = sampleAtX(e.clientX - r.left); if (e.shiftKey && (hasSel() || S.cursor !== s)) { const anchor = hasSel() ? (Math.abs(s - S.sel[0]) < Math.abs(s - S.sel[1]) ? S.sel[1] : S.sel[0]) : S.cursor; drag = { anchor }; S.sel = [Math.min(anchor, s), Math.max(anchor, s)]; } else { drag = { anchor: s }; S.sel = [0, 0]; S.cursor = s; } draw(); });
  cv.addEventListener('pointermove', e => { if (!drag) return; const r = cv.getBoundingClientRect(), s = sampleAtX(e.clientX - r.left); if (Math.abs(s - drag.anchor) >= 1) { S.sel = [Math.min(drag.anchor, s), Math.max(drag.anchor, s)]; S.cursor = S.sel[0]; } draw(); syncButtons(); });
  cv.addEventListener('pointerup', () => { drag = null; syncButtons(); });
  cv.addEventListener('wheel', e => { if (!S.frames) return; e.preventDefault(); const r = cv.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) zoomAt(e.deltaY < 0 ? 0.7 : 1 / 0.7, S.start + (e.clientX - r.left) * S.spp); else { S.start += Math.sign(e.deltaY || e.deltaX) * W() * S.spp * 0.15; view(); } }, { passive: false });
  $('al-scroll').oninput = e => { S.start = Math.max(0, S.frames - W() * S.spp) * e.target.value / 1000; view(); };
  cv.addEventListener('keydown', e => {
    if (!S.frames) return; const k = e.key, ctrl = e.ctrlKey || e.metaKey; let used = true;
    if (ctrl && k.toLowerCase() === 'z') void undoRedo(e.shiftKey); else if (ctrl && k.toLowerCase() === 'y') void undoRedo(true); else if (ctrl && k.toLowerCase() === 'x') void doCut(); else if (ctrl && k.toLowerCase() === 'c') void doCopy(); else if (ctrl && k.toLowerCase() === 'v') void doPaste(); else if (ctrl && k.toLowerCase() === 'a') { S.sel = [0, S.frames]; syncButtons(); draw(); }
    else if (k === 'Delete' || k === 'Backspace') void doDelete(); else if (k === ' ') void play(); else if (k === '+' || k === '=') zoomAt(0.5); else if (k === '-') zoomAt(2);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { const step = Math.max(1, Math.round(S.spp * 10)) * (k === 'ArrowLeft' ? -1 : 1), np = Math.max(0, Math.min(S.frames, S.cursor + step)); if (e.shiftKey) { const anchor = hasSel() ? (S.cursor === S.sel[0] ? S.sel[1] : S.sel[0]) : S.cursor; S.sel = [Math.min(anchor, np), Math.max(anchor, np)]; S.cursor = np; } else { S.sel = [0, 0]; S.cursor = np; } if (S.cursor < S.start || S.cursor > S.start + W() * S.spp) S.start = Math.max(0, S.cursor - W() * S.spp / 2); view(); syncButtons(); }
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  });
  $('al-open').onclick = () => $('al-file').click(); $('al-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) void openFile(f); };
  $('al-undo').onclick = () => undoRedo(false); $('al-redo').onclick = () => undoRedo(true); $('al-play').onclick = () => void play(); $('al-stop').onclick = stopPlay;
  $('al-cut').onclick = doCut; $('al-copy').onclick = doCopy; $('al-paste').onclick = doPaste; $('al-del').onclick = doDelete; $('al-crop').onclick = doCrop; $('al-sil').onclick = doSilence; $('al-inssil').onclick = doInsSil;
  $('al-all').onclick = () => { S.sel = [0, S.frames]; syncButtons(); draw(); }; $('al-zin').onclick = () => zoomAt(0.5); $('al-zout').onclick = () => zoomAt(2); $('al-zfit').onclick = () => { S.spp = fitSpp(); S.start = 0; view(); };
  $('al-zsel').onclick = () => { if (hasSel()) { S.spp = Math.max(minSpp, (S.sel[1] - S.sel[0]) / W()); S.start = S.sel[0]; view(); } };
  $('al-fx').onchange = () => { const v = $('al-fx').value; if (v === '__expr') { $('al-fx').value = curId; exprPanel?.focus('fx'); return; } showFx(v); }; $('al-fx-apply').onclick = applyFx; $('al-fx-cancel').onclick = () => { worker?.postMessage({ type: 'cancel' }); decodeCancel?.(); encCancel?.(); say('Cancelling…'); };
  $('al-fx-learn').onclick = async () => { if (!hasSel()) { say('Select a quiet part that contains only the noise first.'); return; } const r = await busyRun('Learning noise', () => call({ type: 'learn', a: S.sel[0], b: S.sel[1] })); if (r) { S.profile = r.profile; say('Noise learned. Now select the sound (or nothing for all) and press Apply.'); } };
  $('al-an-run').onclick = analyze; $('al-save').onclick = save;
  async function markerStep(fn) { if (!S.frames) return; const pre = snap(); try { const r = await call({ type: 'edit', op: 'noop' }); S.hist.u.push(pre); S.hist.r = []; S.canUndo = r.canUndo; S.canRedo = false; if (r.undoN != null) S.hist.u = S.hist.u.slice(Math.max(0, S.hist.u.length - r.undoN)); } catch { return; } fn(); S.dirty = true; syncButtons(); draw(); }
  $('al-mk-add').onclick = () => markerStep(() => S.markers.push({ pos: S.cursor, label: 'Marker ' + (S.markers.length + 1) }));
  $('al-rg-add').onclick = () => { const s0 = S.sel[0], s1 = S.sel[1]; void markerStep(() => S.regions.push({ start: s0, end: s1, label: 'Region ' + (S.regions.length + 1) })); };
  $('al-lp-set').onclick = () => { const s0 = S.sel[0], s1 = S.sel[1]; void markerStep(() => { S.loop = { start: s0, end: s1 }; }); };
  $('al-mk-clear').onclick = () => markerStep(() => { S.markers = []; S.regions = []; S.loop = null; });
  $('al-sp-mark').onclick = () => silences('mark'); $('al-sp-trunc').onclick = () => silences('trunc'); $('al-sp-split').onclick = () => silences('split');
  $('al-close').onclick = () => { if (!S.dirty || confirm('You have unsaved changes. Close anyway?')) dlg.close(); };
  // Non-modal panel like the media editor: Escape closes it (asking first when there are unsaved edits); in a field it only leaves the field.
  const requestClose = () => { if (!S.dirty || confirm('You have unsaved changes. Close anyway?')) dlg.close(); };
  dlg.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.defaultPrevented) return; e.preventDefault(); if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.target.blur(); return; } requestClose(); });
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.defaultPrevented || !dlg.open || dlg.contains(e.target) || e.target.closest?.('dialog')) return; e.preventDefault(); requestClose(); });
  dlg.addEventListener('cancel', e => { if (S.dirty && !confirm('You have unsaved changes. Close anyway?')) e.preventDefault(); });
  dlg.addEventListener('close', () => { stopPlay(); exprPanel?.stop(); if (S.busy) worker?.postMessage({ type: 'cancel' }); void call({ type: 'cleanExports' }).catch(() => { }); void cleanOut(); });
  window.addEventListener('resize', () => { if (dlg.open) refreshAll(); });
  // ---------------------------------------------------------------- Expression panel (formula effects and generator, see hmp-audio-expr.js)
  let exprPanel = null;
  if (globalThis.HmpAudioExpr) {
    const prm = j => ({ expr: j.expr, gainDb: j.gainDb, seed: j.seed, clamp: j.clamp });
    let pv = null;
    const oneShot = (msg, transfer) => new Promise((res, rej) => { const w = new Worker('hmp-audio-edit-worker.js?v=203'); pv = { w, rej }; w.onmessage = e => { const m = e.data; if (m.type === 'progress') return; w.terminate(); pv = null; m.type === 'error' ? rej(new Error(m.message)) : res(m); }; w.onerror = () => { w.terminate(); pv = null; rej(new Error('The preview could not run in this browser.')); }; w.postMessage(msg, transfer || []); });
    const exprHost = {
      id: 'al', say, hasDoc: () => S.frames > 0, busy: () => S.busy,
      cancel() { if (pv) { pv.w.terminate(); pv.rej(Object.assign(new Error('Cancelled.'), { cancelled: true })); pv = null; return; } worker?.postMessage({ type: 'cancel' }); say('Cancelling…'); },
      async run(j, onProg) {
        if (!S.frames) { say('Open a sound first. (To start from nothing, use the normal audio editor: Tools > Audio editor.)'); return { ok: false }; }
        const pre = snap(), prog = onP => m => { onP(m); onProg?.(m.f); };
        if (j.mode === 'fx') {
          const [a, b] = range(), r = await busyRun('Expression', onP => call({ type: 'effect', effect: 'expr', params: prm(j), a, b }, prog(onP)));
          if (!r) return { ok: false }; applyResult({ ...r, edit: r.edit || null }, pre); S.sel = [a, b]; draw(); say('Expression applied' + (r.bad ? ' (' + r.bad + ' invalid values were replaced by silence)' : '') + '. Undo is available.'); return { ok: true, bad: r.bad };
        }
        let n = Math.round(j.dur * S.sr); const a = hasSel() ? S.sel[0] : Math.min(S.cursor, S.frames); if (hasSel() && j.place !== 'insert') n = S.sel[1] - S.sel[0];
        const r = await busyRun('Making sound', onP => call({ type: 'generate', a, n, place: j.place, removeN: n, params: prm(j) }, prog(onP)));
        if (!r) return { ok: false }; applyResult({ ...r, edit: r.edit || null }, pre); S.sel = [a, a + n]; draw();
        say((j.place === 'mix' ? 'Mixed in ' : j.place === 'replace' ? 'Replaced with ' : 'Inserted ') + fmtT(n / S.sr) + ' of sound from the formula' + (r.bad ? ' (' + r.bad + ' invalid values were replaced by silence)' : '') + '. Undo is available.'); return { ok: true, bad: r.bad };
      },
      async preview(j) {
        if (!S.frames) { say('Open a sound first.'); return null; }
        if (j.mode === 'gen') { const r = await oneShot({ type: 'gen', ...prm(j), sr: S.sr, nch: S.nch, n: Math.round(Math.min(2, j.dur) * S.sr) }); return { chs: r.chs, sr: S.sr }; }
        const [a, b0] = range(), b = Math.min(b0, a + Math.round(S.sr * 2)), d = await call({ type: 'read', a, n: b - a }), r = await oneShot({ type: 'run', effect: 'expr', params: { ...D.defaultsOf('expr'), ...prm(j) }, sr: S.sr, chs: d.chs, total: b0 - a, offset: 0 }, d.chs.map(x => x.buffer));
        return { chs: r.chs, sr: S.sr };
      },
    };
    exprPanel = globalThis.HmpAudioExpr.mount((() => { const h = document.createElement('div'); $('al-an-run').closest('details').before(h); return h; })(), exprHost);
    { const og = document.createElement('optgroup'); og.label = 'Formula'; og.append(new Option('Expression… (change the sound with a formula)', '__expr')); $('al-fx').append(og); }
  }
  showFx('amplify');
  globalThis.hmpTools?.register('audio-long', { open() { refreshAll(); }, close() { stopPlay(); } });
  globalThis.hmpAudioLong = {
    open(file) { if (!dlg.open) dlg.show(); if (file) return openFile(file); refreshAll(); }, call, state: S, refresh: refreshAll, undoRedo, draw,
    shouldHandle: file => { const n = file.name || '', big = file.size; return /\.(wav|aiff?|w64|caf)$/i.test(n) ? big > 150e6 : /\.(flac|wma)$/i.test(n) ? big > 100e6 : /\.(mp3|ogg|oga|opus|m4a|aac|mp4|mkv|webm|mov)$/i.test(n) ? big > 40e6 : false; },
  };
})();
