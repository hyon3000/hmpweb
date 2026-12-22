/* HMP Save As glue for: PCB <-> Gerber, picture -> Gerber / SVG, SVG -> bitmap. MIT, own code.
   Small on purpose: the converters (hmp-pcb-gerber.js, hmp-gerber-pcb.js, hmp-trace.js, hmp-raster-svg.js) load only when used. */
(function (g) {
  'use strict';
  const bridge = (g.HMPConvertSaveAs = g.HMPConvertSaveAs || {});
  const GERB = new Set('gbr ger gm1 gko gtl gbl gts gbs gto gbo g2 g3 drl xln hmpgerber'.split(' '));
  const RASTER = new Set('png jpg jpeg webp gif bmp tif tiff'.split(' ')), VECTOR = new Set(['svg', 'svgz']), BITMAPS = ['png', 'jpg', 'webp', 'bmp'];
  const LABELS = { zip: 'Gerber (zip)', kicad_pcb: 'KiCad PCB (.kicad_pcb)', gbr: 'Gerber artwork (.gbr)' };
  const loaded = {};
  const loadScript = src => loaded[src] ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; s.remove(); rej(Error('Could not load ' + src)); }; document.head.append(s); });
  const fail = msg => { const e = Error(msg); e.hmpFriendly = true; return e; };
  const $ = id => document.getElementById(id);

  const previous = bridge.formatsFor;
  bridge.formatsFor = (kind, originalExt, list) => {
    let out = previous ? previous(kind, originalExt, list) : list;
    if (kind === 'cad' && originalExt === 'kicad_pcb') out = [...out, 'zip'];
    else if (kind === 'cad' && GERB.has(originalExt)) out = [...out, 'kicad_pcb'];
    else if (kind === 'image' && RASTER.has(originalExt)) out = [...out, 'svg', 'gbr'];
    else if ((kind === 'image' || kind === 'cad') && VECTOR.has(originalExt)) out = [...new Set([...out, ...BITMAPS])];
    return out;
  };
  // returns the conversion mode for this Save As choice, or null for every other case
  bridge.handlesPcb = (kind, ext, originalExt) => {
    if (kind === 'cad' && originalExt === 'kicad_pcb' && ext === 'zip') return 'pcb2gbr';
    if (kind === 'cad' && GERB.has(originalExt) && ext === 'kicad_pcb') return 'gbr2pcb';
    if (kind === 'image' && RASTER.has(originalExt) && ext === 'gbr') return 'img2gbr';
    if (kind === 'image' && RASTER.has(originalExt) && ext === 'svg') return 'img2svg';
    if ((kind === 'image' || kind === 'cad') && VECTOR.has(originalExt) && BITMAPS.includes(ext)) return 'svg2bmp';
    return null;
  };

  /* ---------- dialog options ---------- */
  const S = { file: null, kind: '', ext: '', prep: null, prepKey: '', opts: { threshold: 128, invert: false, widthMm: 50, mode: 'bw', colors: 8, smooth: 1, size: 'orig', width: 1000, dpi: 150, bg: 'white', color: '#ffffff', quality: 92, aa: true }, panel: null, svgDims: null, token: 0 };
  function css() {
    if (document.getElementById('hmp-pcb-css')) return;
    const st = document.createElement('style'); st.id = 'hmp-pcb-css';
    st.textContent = '#hmp-sa-opts{margin:6px 0}#hmp-sa-opts [hidden]{display:none!important}#hmp-sa-opts p{margin:4px 0;display:flex;flex-wrap:wrap;gap:6px;align-items:center}#hmp-sa-opts input[type=range]{flex:1 1 120px;min-width:90px}#hmp-sa-opts input[type=number]{width:84px}#hmp-sa-opts canvas{max-width:100%;border:1px solid #888;background:#fff}#hmp-sa-note{font-size:12px;opacity:.85;margin:4px 0}';
    document.head.append(st);
  }
  const html = {
    img: `<p id="o-mode-row"><label>Result <select id="o-mode"><option value="bw">Black &amp; white trace</option><option value="color">Color trace</option><option value="embed">SVG with embedded image</option></select></label></p>
<p id="o-th-row"><label>Threshold <input id="o-th" type="range" min="1" max="254" value="128"></label><span id="o-thv">128</span><label><input id="o-inv" type="checkbox"> Invert</label></p>
<p id="o-col-row"><label>Colors <input id="o-cols" type="range" min="2" max="16" value="8"></label><span id="o-colsv">8</span></p>
<p id="o-sm-row"><label>Smoothness <input id="o-sm" type="range" min="0" max="4" value="1"></label><span id="o-smv">1</span></p>
<p id="o-w-row"><label>Width in mm <input id="o-w" type="number" min="1" max="2000" value="50"></label><span id="o-h"></span></p>
<p><canvas id="o-prev" width="240" height="160" aria-label="Preview of the traced result"></canvas></p>`,
    vec: `<p><label>Size <select id="o-size"><option value="orig">Original</option><option value="width">Width in pixels</option><option value="dpi">DPI</option></select></label>
<input id="o-wpx" type="number" min="1" max="30000" value="1000" aria-label="Width in pixels"><select id="o-dpi" aria-label="DPI"><option>72</option><option selected>150</option><option>300</option><option>600</option></select></p>
<p id="o-pxinfo"></p>
<p><label>Background <select id="o-bg"><option value="transparent">Transparent (PNG, WebP)</option><option value="white" selected>White</option><option value="custom">Custom color</option></select></label><input id="o-bgc" type="color" value="#ffffff" aria-label="Background color"></p>
<p id="o-q-row"><label>Quality <input id="o-q" type="range" min="10" max="100" value="92"></label><span id="o-qv">92</span></p>
<p><label><input id="o-aa" type="checkbox" checked> Smooth edges (antialiasing)</label></p>`,
  };
  function panelFor(mode) {
    css(); let p = $('hmp-sa-opts');
    if (!p) { p = document.createElement('div'); p.id = 'hmp-sa-opts'; const n = document.createElement('div'); n.id = 'hmp-sa-note'; $('save-as-status').before(p, n); }
    return p;
  }
  function show(mode) {
    const p = panelFor(); const key = mode === 'svg2bmp' ? 'vec' : /^img2/.test(mode || '') ? 'img' : '';
    if (!key) { p.hidden = true; $('hmp-sa-note').textContent = ''; return; }
    p.hidden = false; if (p.dataset.k !== key) { p.innerHTML = html[key]; p.dataset.k = key; bind(key); }
    const gb = mode === 'img2gbr';
    if (key === 'img') {
      $('o-mode-row').hidden = gb; $('o-w-row').hidden = !gb; if (gb) $('o-mode').value = 'bw'; else S.opts.mode = $('o-mode').value;
      sync(); preview();
    } else syncVec();
    note(mode);
  }
  function note(mode) {
    const n = $('hmp-sa-note'); if (!n) return;
    n.textContent = mode === 'pcb2gbr' ? 'Writes one ZIP with a Gerber file for every copper, mask, silkscreen, paste and board-outline layer, plus drill files. Board texts use a simple built-in font; footprint 3D models and the netlist file are not included.'
      : mode === 'gbr2pcb' ? 'Builds an editable KiCad board from the Gerber and drill files. Connections are worked out from touching copper and plated holes; names are kept only if the files carry X2 attributes, otherwise nets are called Net-1, Net-2 and so on. Part values, footprint libraries and the schematic cannot be recovered.'
      : mode === 'img2gbr' ? 'Traces the dark parts of the picture into Gerber artwork (filled regions). Pictures larger than 4000 pixels are reduced first.'
      : mode === 'img2svg' ? 'Traces the picture into vector shapes. Tracing is an approximation: text and photographs become flat shapes. Pictures larger than 3000 pixels are reduced first.'
      : mode === 'svg2bmp' ? 'Draws the vector picture directly at the size you choose. JPG and BMP have no transparency, so they use a background color.' : '';
  }
  function sync() {
    const o = S.opts, mode = $('o-mode-row').hidden ? 'bw' : $('o-mode').value; o.mode = mode;
    $('o-th-row').hidden = mode === 'color' || mode === 'embed'; $('o-col-row').hidden = mode !== 'color'; $('o-sm-row').hidden = mode === 'embed' && !$('o-mode-row').hidden;
    $('o-prev').hidden = mode === 'embed';
  }
  async function ensurePrep(color) {
    const key = S.file ? S.file.name + S.file.size + (color ? 'c' : 'g') : ''; if (S.prep && S.prepKey === key) return S.prep;
    const t = ++S.token; await loadScript('hmp-trace.js'); $('hmp-sa-note').textContent = 'Reading the picture…';
    try { const P = await HMPTrace.prepare(S.file, { maxSide: 800, color }); if (t !== S.token) return null; S.prep = P; S.prepKey = key; note(S.mode); return P; } catch (e) { $('hmp-sa-note').textContent = e.hmpFriendly ? e.message : 'The picture could not be previewed.'; return null; }
  }
  async function preview() {
    const cv = $('o-prev'); if (!cv || cv.hidden) return; const o = S.opts, color = o.mode === 'color'; const P = await ensurePrep(color); if (!P || !$('o-prev')) return;
    const sc = Math.min(1, 240 / P.w), W = Math.max(1, Math.round(P.w * sc)), H = Math.max(1, Math.round(P.h * sc)); cv.width = W; cv.height = H; cv.style.cssText = 'display:block;position:static;width:' + W + 'px;height:' + H + 'px;max-width:100%;object-fit:contain';
    const ctx = cv.getContext('2d'), id = ctx.createImageData(W, H);
    let pal = null, idx = null; if (color && P.rgb) { const q = HMPTrace.quantize(P.rgb, P.w, P.h, o.colors); pal = q.pal; idx = q.idx; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = Math.min(P.w - 1, Math.floor(x / sc)), sy = Math.min(P.h - 1, Math.floor(y / sc)), i = sy * P.w + sx, k = (y * W + x) * 4; let r, gg, b; if (pal) [r, gg, b] = pal[idx[i]]; else { const on = (P.lum[i] < o.threshold) !== o.invert; r = gg = b = on ? 0 : 255; } id.data[k] = r; id.data[k + 1] = gg; id.data[k + 2] = b; id.data[k + 3] = 255; }
    ctx.putImageData(id, 0, 0);
    const wmm = o.widthMm || 50; if ($('o-h')) $('o-h').textContent = 'Height ' + (P.h * wmm / P.w).toFixed(1) + ' mm' + (P.srcW > 4000 || P.srcH > 4000 ? ' · reduced to 4000 px before tracing' : '');
    $('hmp-sa-note').textContent = P.srcW + ' x ' + P.srcH + ' px picture.' + ' ' + ($('hmp-sa-note').dataset.base || '');
    note(S.mode);
  }
  function bind(key) {
    const q = id => $(id), o = S.opts;
    if (key === 'img') {
      q('o-th').oninput = () => { o.threshold = +q('o-th').value; q('o-thv').textContent = o.threshold; preview(); };
      q('o-inv').onchange = () => { o.invert = q('o-inv').checked; preview(); };
      q('o-cols').oninput = () => { o.colors = +q('o-cols').value; q('o-colsv').textContent = o.colors; preview(); };
      q('o-sm').oninput = () => { o.smooth = +q('o-sm').value; q('o-smv').textContent = o.smooth; };
      q('o-w').oninput = () => { o.widthMm = Math.max(1, +q('o-w').value || 50); preview(); };
      q('o-mode').onchange = () => { sync(); preview(); };
    } else {
      const upd = () => { o.size = q('o-size').value; o.width = +q('o-wpx').value || 1000; o.dpi = +q('o-dpi').value; o.bg = q('o-bg').value; o.color = q('o-bgc').value; o.quality = +q('o-q').value; o.aa = q('o-aa').checked; q('o-qv').textContent = o.quality; syncVec(); };
      for (const id of ['o-size', 'o-wpx', 'o-dpi', 'o-bg', 'o-bgc', 'o-q', 'o-aa']) { q(id).oninput = upd; q(id).onchange = upd; }
    }
  }
  async function syncVec() {
    const o = S.opts, fmt = $('save-as-format').value; if (!$('o-size')) return;
    o.size = $('o-size').value; $('o-wpx').hidden = o.size !== 'width'; $('o-dpi').hidden = o.size !== 'dpi'; $('o-bgc').hidden = $('o-bg').value !== 'custom'; $('o-q-row').hidden = fmt !== 'jpg' && fmt !== 'webp';
    const tr = $('o-bg').querySelector('option[value=transparent]'); const noAlpha = fmt === 'jpg' || fmt === 'bmp'; tr.disabled = noAlpha; if (noAlpha && $('o-bg').value === 'transparent') { $('o-bg').value = 'white'; o.bg = 'white'; }
    if (!S.svgDims) { try { await loadScript('hmp-crc32.js?v=8886fe34'); await loadScript('hmp-raster-svg.js'); S.svgDims = await HMPRasterSvg.probe(S.file, S.ext); } catch (e) { $('o-pxinfo').textContent = e.hmpFriendly ? e.message : 'Could not measure this picture.'; return; } }
    const [W, H] = HMPRasterSvg.targetSize(S.svgDims.w, S.svgDims.h, { size: o.size, width: +$('o-wpx').value, dpi: +$('o-dpi').value }), mp = W * H / 1e6;
    $('o-pxinfo').textContent = 'Result: ' + W.toLocaleString() + ' x ' + H.toLocaleString() + ' px (' + mp.toFixed(1) + ' megapixels)' + (mp > 64 ? (fmt === 'png' || fmt === 'bmp' ? ' · saved in strips' : ' · too large for this format; choose PNG or BMP') : '') + (W > 30000 || H > 30000 || mp > 400 ? ' · over the limit (400 megapixels, 30000 px)' : '');
  }

  // called by index when the dialog opens
  let wired = false;
  bridge.pcbOpen = ({ file, kind, originalExt }) => {
    S.file = file; S.kind = kind; S.ext = originalExt; S.prep = null; S.svgDims = null; S.prepKey = '';
    const fmt = $('save-as-format'), name = $('save-as-name');
    S.base = name.value;
    for (const op of fmt.options) if (LABELS[op.value]) op.textContent = LABELS[op.value];
    for (const op of fmt.options) if (op.value === 'svg' && RASTER.has(originalExt)) op.textContent = 'SVG (traced vector)';
    if (!wired) { wired = true; fmt.addEventListener('change', () => bridge.pcbSync()); $('dlg-save-as').addEventListener('close', () => { S.prep = null; S.file = null; S.token++; }); }
    bridge.pcbSync();
  };
  bridge.pcbSync = () => {
    if (!S.file) return; const ext = $('save-as-format').value, mode = bridge.handlesPcb(S.kind, ext, S.ext), name = $('save-as-name');
    S.mode = mode; const base = S.base || name.value;
    if (mode === 'pcb2gbr') name.value = base.replace(/-gerbers$/i, '') + '-gerbers'; else name.value = base.replace(/-gerbers$/i, '');
    show(mode);
    const msg = $('save-as-status'); if (/^(pcb2gbr|gbr2pcb|img2gbr|img2svg|svg2bmp)$/.test(mode || '')) setTimeout(() => { if (msg.textContent && /^(Copies|Converts)/.test(msg.textContent)) msg.textContent = ''; }, 0);
  };

  /* ---------- running ---------- */
  function collector() { const parts = []; return { parts, write: async d => { parts.push(d); }, close: async () => {}, abort: async () => {} }; }
  bridge.pcbRun = async function ({ mode, file, ext, outName, signal, progress, check, openWritable }) {
    const raw = openWritable ? await openWritable() : collector(), te = new TextEncoder(), done0 = { v: false };
    const stream = { parts: raw.parts, write: d => raw.write(typeof d === 'string' ? te.encode(d) : d), close: () => raw.close(), abort: () => raw.abort?.() };
    let done = false, res;
    try {
      const o = { ...S.opts }; const base = outName.replace(/\.[^.]+$/, '');
      if (mode === 'pcb2gbr') { await loadScript('hmp-crc32.js?v=8886fe34'); await loadScript('hmp-pcb-gerber.js?v=262b0e42'); res = await HMPPcbGerber.pcbToGerberZip({ file, signal, progress, out: stream, name: base }); }
      else if (mode === 'gbr2pcb') {
        await Promise.all([loadScript('hmp-gerber-pcb.js')]); const set = (g.hmpGerberGroupOf?.(file) || [file]).slice(0, 128);
        res = await HMPGerberPcb.gerberToPcb({ files: set, signal, progress, out: stream, name: base });
        res.notes.unshift(set.length > 1 ? 'Converted ' + set.length + ' files of the open Gerber set.' : 'Converted the one open file.');
      } else if (mode === 'img2gbr') { await loadScript('hmp-trace.js'); res = await HMPTrace.toGerber({ file, opts: o, signal, progress, out: stream }); }
      else if (mode === 'img2svg') { await loadScript('hmp-trace.js'); res = await HMPTrace.toSvg({ file, opts: o, signal, progress, out: stream }); }
      else if (mode === 'svg2bmp') { await loadScript('hmp-crc32.js?v=8886fe34'); await loadScript('hmp-raster-svg.js'); res = await HMPRasterSvg.rasterize({ file, ext: S.ext, opts: { ...o, format: ext }, signal, progress, out: stream }); }
      else throw fail('This conversion is not available.');
      signal?.throwIfAborted(); check?.(); await stream.close(); done = true;
      const blob = openWritable ? null : new Blob(stream.parts, { type: 'application/octet-stream' });
      return { notes: res.notes || [], blob };
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw fail('Could not finish saving, and no partial file was kept. ' + (e?.hmpFriendly ? e.message : 'Something went wrong while converting; try another setting or a smaller file.'));
    } finally { if (!done) { try { await stream.abort(); } catch { /* already failing */ } } }
  };
})(globalThis);
