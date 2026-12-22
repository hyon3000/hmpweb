/* HMP audio editors: compact spectrogram panel in the bottom-right corner (same time window as the waveform).
 * Windowed: only the visible time range is analysed, a few hundred short FFTs, read through host.read(start, count) -> Promise<Float32Array[]>.
 * Memory is a single small canvas, whatever the length of the sound. Colour map = the mp3 viewer's (hue 240 -> 0, dark to bright).
 *   const sp = HmpAudioSpec.attach({ dlg, grid, sr(), view() -> {start, spp, w}, frames(), nch(), read(a, n), sel() -> [a,b], cursor(), playAt() })
 *   sp.update()  -> re-render soon (after zoom/scroll/edit)      sp.paint()  -> cheap overlay refresh (cursor, selection, playhead) */
(() => {
  'use strict';
  const D = globalThis.HmpAudioDsp;
  const css = document.createElement('style');
  css.textContent = `.sp-panel{grid-area:2/1;justify-self:end;position:relative;box-sizing:border-box;background:#0b0d12;border:1px solid #3a4150;border-radius:4px 0 0 0;margin:0;display:flex;flex-direction:column;min-width:200px;max-width:100%;color:#cde;font-size:12px}
.sp-head{display:flex;align-items:center;gap:6px;padding:2px 6px;background:#262a31;min-height:22px;flex:none}.sp-head b{flex:1;font-weight:600}
.sp-head button{min-height:0!important;padding:0 6px!important;line-height:1.3;background:#3a4150;color:#fff;border:1px solid #556;border-radius:3px;cursor:pointer}
.sp-body{position:relative;flex:1;min-height:0}.sp-body canvas{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;display:block}
.sp-note{position:absolute;left:44px;right:6px;top:4px;color:#fc8;font-size:11px;pointer-events:none}
.sp-grip{position:absolute;left:0;top:0;width:14px;height:14px;cursor:nwse-resize;z-index:3;background:linear-gradient(135deg,#8ab 0 2px,transparent 2px 4px,#8ab 4px 6px,transparent 6px);opacity:.8;touch-action:none}
.sp-panel.collapsed{height:auto!important;min-width:0}.sp-panel.collapsed .sp-body,.sp-panel.collapsed .sp-grip{display:none}
@media (max-width:700px){.sp-panel{grid-area:auto;justify-self:stretch;width:auto!important;border-radius:0}}
.sp-inflow{flex:none;justify-self:stretch;width:100%!important;border-radius:4px}`;
  document.head.appendChild(css);
  // same colour map as the mp3 viewer (hmpSpecLUT): value 0..255 -> hue 240..4, lightness 0..0.55
  const LUT = (() => { const lut = new Uint32Array(256), le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1; for (let v = 0; v < 256; v++) { const h = 240 - v * .94, l = v / 255 * .55, a = Math.min(l, 1 - l), k = n => (n + h / 30) % 12, f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))), r = f(0), g = f(8), b = f(4); lut[v] = le ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0; } return lut; })();
  const LS = 'hmp-specpanel';
  function attach(host) {
    const st = (() => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch { return {}; } })();
    const save = () => { try { localStorage.setItem(LS, JSON.stringify(st)); } catch { } };
    const el = document.createElement('section'); el.className = 'sp-panel' + (host.mount ? ' sp-inflow' : ''); el.setAttribute('aria-label', 'Spectrogram of the visible part');
    el.innerHTML = '<div class="sp-head"><button type="button" class="sp-chev" aria-expanded="true" title="Show or hide the spectrogram" aria-label="Show or hide the spectrogram"></button><b>Spectrogram</b><span class="sp-info"></span></div><div class="sp-body"><canvas class="sp-cv"></canvas><div class="sp-note" hidden></div></div><div class="sp-grip" title="Drag to resize" aria-hidden="true"></div>';
    (host.mount || host.grid).append(el);
    const body = el.querySelector('.sp-body'), cv = el.querySelector('.sp-cv'), note = el.querySelector('.sp-note'), chev = el.querySelector('.sp-chev'), info = el.querySelector('.sp-info');
    const clampSize = () => { const gw = host.grid.clientWidth || 800; if (st.w) st.w = Math.max(200, Math.min(gw, st.w)); st.h = Math.max(100, Math.min(420, st.h || 140)); };
    if (st.c === undefined) st.c = true; // folded by default so the effect settings stay in reach; one click on the arrow opens it
    const apply = () => { clampSize(); el.style.width = st.w ? st.w + 'px' : '100%'; el.style.height = st.c ? 'auto' : st.h + 'px'; el.classList.toggle('collapsed', !!st.c); chev.textContent = st.c ? '▲' : '▼'; chev.setAttribute('aria-expanded', String(!st.c)); };
    chev.onclick = () => { st.c = !st.c; save(); apply(); host.relayout?.(); if (!st.c) sp.update(); };
    // resize by dragging the top-left corner (panel is right-aligned, so dragging left/up grows it)
    const grip = el.querySelector('.sp-grip'); let rs = null;
    grip.addEventListener('pointerdown', e => { rs = { x: e.clientX, y: e.clientY, w: st.w || el.clientWidth, h: st.h }; grip.setPointerCapture(e.pointerId); e.preventDefault(); });
    grip.addEventListener('pointermove', e => { if (!rs) return; st.w = rs.w + (rs.x - e.clientX); st.h = rs.h + (rs.y - e.clientY); apply(); });
    grip.addEventListener('pointerup', () => { if (!rs) return; rs = null; save(); host.relayout?.(); sp.update(); });
    apply();

    let img = null, tok = 0, timer = 0, slow = 0, last = null; // img: offscreen canvas of the analysed window; last: its time mapping
    const SIZE = 1024, win = D ? D.hannWindow(SIZE) : null, AXW = 40;
    const hzLabel = f => f >= 1000 ? (f / 1000) + 'k' : String(f);
    async function render() {
      if (st.c || !D || !host.frames()) return; const my = ++tok, sr = host.sr(), v = host.view(), W = Math.max(60, Math.floor(el.clientWidth - AXW)), H = Math.max(40, Math.floor(body.clientHeight || st.h - 22));
      if (!(W > 0) || !(H > 0)) return;
      const cols = Math.min(W, 260), rows = Math.min(H, 160), n = host.frames(), t0 = performance.now(), off = document.createElement('canvas'); off.width = cols; off.height = rows;
      const id = new ImageData(cols, rows), u = new Uint32Array(id.data.buffer); u.fill(LUT[0]); const re = new Float64Array(SIZE), im = new Float64Array(SIZE), nyq = sr / 2;
      const span = v.w * v.spp, start = v.start; let done = 0, drewAny = false;
      const BC = SIZE / 2 + 1, row = new Int32Array(rows); for (let r = 0; r < rows; r++) row[r] = Math.min(BC - 1, Math.round(Math.pow(BC, (rows - 1 - r) / rows) - 1)); // log frequency axis like the mp3 viewer
      for (let c = 0; c < cols; c++) {
        if (my !== tok) return;
        const center = Math.round(start + (c + .5) / cols * span); if (center < 0 || center >= n) continue;
        const a = Math.max(0, center - SIZE / 2), cnt = Math.min(SIZE, n - a); let chs; try { chs = await host.read(a, cnt); } catch { return; } if (my !== tok) return;
        re.fill(0); im.fill(0); const nch = chs.length; for (let i = 0; i < cnt; i++) { let s = 0; for (let k = 0; k < nch; k++) s += chs[k][i]; re[a - (center - SIZE / 2) + i] = s / nch * win[a - (center - SIZE / 2) + i]; }
        D.fft(re, im);
        for (let r = 0; r < rows; r++) { const k = row[r], m = Math.hypot(re[k], im[k]) * 4 / SIZE, db = D.lin2db(m + 1e-9), q = Math.max(0, Math.min(255, Math.round((db + 100) / 100 * 255))); u[r * cols + c] = LUT[q]; }
        if ((c & 15) === 15 || c === cols - 1) { off.getContext('2d').putImageData(id, 0, 0); img = off; last = { start, spp: v.spp, w: v.w, nyq }; paint(); await new Promise(r => setTimeout(r, 0)); }
        done++;
      }
      off.getContext('2d').putImageData(id, 0, 0); img = off; last = { start, spp: v.spp, w: v.w, nyq }; paint();
      const ms = performance.now() - t0; slow = ms > 1500 ? slow + 1 : 0;
      if (slow >= 2) { note.hidden = false; note.textContent = 'This device is a little slow, so the spectrogram is drawn with fewer details.'; } else note.hidden = true;
      info.textContent = '';
    }
    function paint() {
      if (st.c) return; const dpr = Math.min(2, devicePixelRatio || 1), w = Math.max(10, Math.floor(body.clientWidth)), h = Math.max(10, Math.floor(body.clientHeight));
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#080a12'; g.fillRect(0, 0, w, h);
      const pw = w - AXW; if (img) g.drawImage(img, AXW, 0, pw, h);
      const nyq = host.sr() / 2; g.font = '10px sans-serif'; g.fillStyle = '#8ab'; g.strokeStyle = 'rgba(255,255,255,.16)';
      const fs = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter(f => f < nyq), BC = SIZE / 2 + 1, lin = f => Math.log(f / nyq * (BC - 1) + 1) / Math.log(BC);
      let lastY = -1e9; for (const f of fs.slice().reverse()) { const y = h - lin(f) * h; if (y - lastY < 12) continue; lastY = y; g.fillText(hzLabel(f), 3, Math.max(9, y + 3)); g.beginPath(); g.moveTo(AXW - 4, y); g.lineTo(w, y); g.stroke(); }
      g.fillText('Hz', 3, h - 3);
      // overlays: selection, cursor, playhead (positions use the window that was analysed)
      const m = last || (() => { const v = host.view(); return { start: v.start, spp: v.spp, w: v.w }; })(), X = s => AXW + (s - m.start) / (m.w * m.spp) * pw, [sa, sb] = host.sel();
      if (sb > sa) { g.fillStyle = 'rgba(90,140,255,.28)'; g.fillRect(X(sa), 0, Math.max(1, X(sb) - X(sa)), h); }
      const hl = host.highlight?.(); if (hl) { g.fillStyle = 'rgba(255,215,64,.20)'; g.fillRect(X(hl[0]), 0, Math.max(2, X(hl[1]) - X(hl[0])), h); }
      g.fillStyle = '#fff'; g.fillRect(X(host.cursor()), 0, 1, h); const pa = host.playAt?.(); if (pa != null) { g.fillStyle = '#f55'; g.fillRect(X(pa), 0, 1.5, h); }
    }
    const sp = { el, paint, update() { clearTimeout(timer); timer = setTimeout(() => { void render(); }, 140); paint(); }, refreshLayout() { apply(); sp.update(); } };
    new ResizeObserver(() => { if (el.isConnected && el.clientWidth) sp.update(); }).observe(el);
    return sp;
  }
  globalThis.HmpAudioSpec = { attach, LUT };
})();
