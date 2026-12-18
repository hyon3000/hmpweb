// HMP Python bytecode (.pyc) viewer UI (MIT). The file is only displayed and parsed as data; it is never run.
import { layoutFor, parseHeader } from './exe-pyc-core.mjs';

const CSS = `
.hxp{height:100%;flex:1;min-height:0;width:100%;display:flex;flex-direction:column;background:#141923;color:#e0e5ee;font:13px system-ui;overflow:hidden;position:relative}
.hxp *{box-sizing:border-box}
.hxp button,.hxp select,.hxp input{background:#2b3648;color:#e0e5ee;border:1px solid #475671;border-radius:4px;padding:3px 8px;font:inherit}
.hxp button{cursor:pointer}.hxp button:hover{background:#38465e}.hxp button[disabled]{opacity:.45;cursor:default}.hxp button.on{background:#3d6fb0;border-color:#7aa7e0}
.hxp-sum{display:flex;flex-wrap:wrap;gap:4px 16px;padding:6px 10px;background:#1d2633;border-bottom:1px solid #2f3b50}
.hxp-sum span b{color:#9fb3cf;font-weight:600;margin-right:4px}
.hxp-note{padding:3px 10px;background:#1a2230;color:#9fb0c6;font-size:12px}
.hxp-warn{padding:4px 10px;background:#33281a;color:#e6c07b;font-size:12px}
.hxp-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 8px;background:#242d3b}
.hxp-tabs{display:flex;gap:2px;padding:4px 8px 0;background:#242d3b;flex-wrap:wrap}
.hxp-tabs button{border-radius:5px 5px 0 0;border-bottom:0;background:#1d2633}.hxp-tabs button.on{background:#141923;color:#fff}
.hxp-body{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}
.hxp-pane{flex:1;min-height:0;display:none;flex-direction:column}.hxp-pane.on{display:flex}
.hxp-st{padding:3px 10px;color:#9fb0c6;min-height:22px;font-size:12px}
.hxp-vp{position:relative;flex:1;min-height:0;overflow:auto;overflow-anchor:none}
.hxp-sp{position:absolute;left:0;top:0;width:1px;height:0}
.hxp-rows{position:absolute;left:0;top:0;min-width:100%}
.hxp-r{height:20px;line-height:20px;white-space:pre;font:12.5px/20px ui-monospace,Consolas,monospace;display:flex;gap:12px;padding:0 8px;cursor:default}
.hxp-r:hover{background:#1f2a3a}.hxp-r.sel{background:#2a3d5c}.hxp-r.hl{background:#4a3b1f}.hxp-r.head{color:#9fb3cf;background:#1d2633;font-weight:600}
.hxp-r .a{color:#8793a7;flex:none}.hxp-r .ln{color:#e6c07b;width:46px;flex:none;text-align:right}.hxp-r .mk{color:#c678dd;width:18px;flex:none}
.hxp-r .op{color:#7ec0ee;width:230px;flex:none}.hxp-r .ag{color:#d19a66;width:70px;flex:none;text-align:right}.hxp-r .rp{color:#7fb98a;overflow:hidden;text-overflow:ellipsis}
.hxp-r.ext{opacity:.6}.hxp-r .lnk{color:#e5c07b;text-decoration:underline;cursor:pointer}
.hxp-hexb{color:#9fb3a0}.hxp-hexb .z{color:#5d6b82}.hxp-hexa{color:#8793a7}
.hxp-split{flex:1;min-height:0;display:flex}.hxp-split>div{min-width:0;min-height:0;display:flex;flex-direction:column}
.hxp-hexcol{width:46%}.hxp-div{flex:none;width:6px;background:#2f3b50}
.hxp-codes{display:flex;flex-direction:column;flex:1;min-height:0}
.hxp-tree{flex:1 1 55%;min-height:120px;display:flex;flex-direction:column}
.hxp-det{flex:1 1 45%;min-height:140px;overflow:auto;border-top:1px solid #2f3b50;padding:6px 10px;font-size:12.5px;line-height:1.5}
.hxp-det h3{margin:6px 0 4px;font-size:13px;color:#9fb3cf}
.hxp-det code{font:12px ui-monospace,Consolas,monospace;color:#cfd8e6;word-break:break-all}
.hxp-dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 14px}.hxp-dl span:nth-child(odd){color:#8fa3c0}
.hxp-cl{height:200px;display:flex;flex-direction:column;border:1px solid #2f3b50;border-radius:4px;margin-top:4px}
.hxp-hdr{padding:8px 12px;overflow:auto;flex:1}
.hxp-kv{display:grid;grid-template-columns:max-content 1fr;gap:4px 18px;max-width:900px}.hxp-kv span:nth-child(odd){color:#8fa3c0}
.hxp-kv span:nth-child(even){font-family:ui-monospace,Consolas,monospace;word-break:break-all}
.hxp-srch{display:flex;gap:6px;align-items:center;padding:6px 8px;background:#1d2633}
.hxp-srch input{width:260px}
@media(max-width:700px){.hxp-split{flex-direction:column}.hxp-hexcol{width:100%!important;height:40%;flex:none}.hxp-r .op{width:150px}.hxp-r .rp{display:none}.hxp-hexa{display:none}}
`;
let cssDone = false;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const hx = (n, w = 8) => '0x' + Math.max(0, n).toString(16).padStart(w, '0');
const fmtBytes = n => n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' bytes';
const fmtDate = t => t == null ? '(not stored)' : new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const TABS = [['hdr', 'Header'], ['codes', 'Code objects'], ['dis', 'Disassembly'], ['strs', 'Strings and names']];

// Virtual list: fixed-height rows loaded in pages through load(from, count) -> rows.
function makeList(host, { rowH = 20, load, draw, onClick }) {
  const vp = el('div', 'hxp-vp'); const sp = el('div', 'hxp-sp'); const rows = el('div', 'hxp-rows');
  vp.append(sp, rows); host.append(vp);
  const PAGE = 128, MAXH = 8e6; let total = 0, gen = 0; const pages = new Map(), busy = new Set();
  const scaled = () => total * rowH > MAXH;
  const cnt = () => Math.ceil(vp.clientHeight / rowH) + 2;
  const firstIdx = () => { if (!scaled()) return Math.floor(vp.scrollTop / rowH); const max = Math.max(1, sp.offsetHeight - vp.clientHeight); return Math.floor(vp.scrollTop / max * Math.max(0, total - cnt())); };
  const pageOf = i => pages.get(Math.floor(i / PAGE));
  async function fetchPage(p) {
    if (pages.has(p) || busy.has(p)) return; busy.add(p); const my = gen;
    try { const rowsP = await load(p * PAGE, PAGE); if (my === gen) { if (pages.size > 40) pages.delete(pages.keys().next().value); pages.set(p, rowsP); } }
    catch (e) { if (my === gen) pages.set(p, []); }
    finally { busy.delete(p); if (my === gen) draw_(); }
  }
  function draw_() {
    const f = Math.max(0, Math.min(Math.max(0, total - 1), firstIdx())); const n = Math.min(cnt(), Math.max(0, total - f));
    rows.style.top = (scaled() ? vp.scrollTop : f * rowH) + 'px';
    const frag = document.createDocumentFragment();
    for (let j = 0; j < n; j++) {
      const i = f + j; const pg = pageOf(i); const r = pg ? pg[i - Math.floor(i / PAGE) * PAGE] : undefined;
      if (!pg) fetchPage(Math.floor(i / PAGE));
      const row = el('div', 'hxp-r'); row.dataset.i = i; if (r) draw(row, r, i); else row.textContent = '...';
      frag.append(row);
    }
    rows.replaceChildren(frag);
  }
  let raf = 0; const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw_(); }); };
  vp.addEventListener('scroll', schedule);
  if (onClick) rows.addEventListener('click', e => { const row = e.target.closest('.hxp-r'); if (row && row.dataset.i != null) onClick(e, Number(row.dataset.i)); });
  new ResizeObserver(schedule).observe(vp);
  return {
    vp, rows,
    setTotal(t) { total = t; sp.style.height = Math.min(total * rowH, MAXH) + 'px'; gen++; pages.clear(); busy.clear(); draw_(); },
    reset() { gen++; pages.clear(); busy.clear(); draw_(); },
    refresh: draw_,
    goto(i, center = true) { const want = Math.max(0, Math.min(total - 1, i)); if (scaled()) { vp.scrollTop = total ? want / Math.max(1, total) * Math.max(1, sp.offsetHeight - vp.clientHeight) : 0; } else vp.scrollTop = Math.max(0, want * rowH - (center ? vp.clientHeight / 2 : 0)); draw_(); },
    get total() { return total; },
  };
}

export async function sniffPyc(file) {
  if (!file || file.size < 8) return false;
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (b[2] !== 0x0d || b[3] !== 0x0a) return false;
  const L = layoutFor(b[0] | (b[1] << 8));
  return !!(L.known || L.approx);
}

export async function mountPycFile(file, container, { signal } = {}) {
  if (!cssDone) { const st = document.createElement('style'); st.textContent = CSS; document.head.append(st); cssDone = true; }
  const root = el('section', 'hxe hxp'); container.append(root);
  root.innerHTML = '<div class="hxp-sum"></div><div class="hxp-note">This file is only displayed. It is never run.</div><div class="hxp-warn" hidden></div><div class="hxp-bar"></div><div class="hxp-tabs"></div><div class="hxp-body"></div><div class="hxp-st"></div>';
  const $ = s => root.querySelector(s);
  const sumEl = $('.hxp-sum'), warnEl = $('.hxp-warn'), barEl = $('.hxp-bar'), tabsEl = $('.hxp-tabs'), body = $('.hxp-body'), st = $('.hxp-st');
  const setStatus = t => { st.textContent = t; };
  let closed = false, S = null, cur = { code: 0 }, split = false, treePos = 0, hexHL = null;
  const worker = new Worker(new URL('./exe-pyc-worker.mjs', import.meta.url), { type: 'module' });
  let seq = 0; const pend = new Map(); const listeners = new Set();
  worker.onmessage = e => { const m = e.data; if (m.id && pend.has(m.id) && m.ok !== undefined) { const p = pend.get(m.id); pend.delete(m.id); m.ok === false ? p.rej(new Error(m.err)) : p.res(m); } else for (const l of listeners) l(m); };
  worker.onerror = () => setStatus('The viewer helper stopped unexpectedly. Please reopen the file.');
  const ask = (t, o = {}, tr) => new Promise((res, rej) => { const id = ++seq; pend.set(id, { res, rej }); worker.postMessage({ ...o, id, t }, tr); });
  function cleanup() { if (closed) return; closed = true; try { worker.terminate(); } catch { } root.remove(); }
  signal?.addEventListener('abort', cleanup);

  setStatus('Reading the file header...'); const t0 = performance.now();
  let r;
  try { r = await ask('open', { file }); } catch (e) { setStatus('This file could not be read as a Python .pyc file.'); throw e; }
  S = r.summary; window.__hmpExeOpenMs = performance.now() - t0;
  const H = S.header; const verText = H.ver ? 'Python ' + H.ver + (H.verified ? '' : ' (magic number from the published list)') : (H.approx ? 'About Python ' + H.approx + ' (unlisted magic number ' + H.magic + ')' : 'Unknown Python version (magic number ' + H.magic + ')');
  // summary bar
  const add = (k, v) => { const s = el('span'); const b = el('b', null, k); s.append(b, document.createTextNode(v)); sumEl.append(s); };
  add('Format', S.notPyc ? 'Not a Python .pyc file (raw bytes only)' : 'Python bytecode (.pyc)'); add('Version', S.notPyc ? 'unknown' : (H.ver ? 'Python ' + H.ver : verText)); add('Size', fmtBytes(H.size));
  add('Code objects', String(S.codes)); add('Objects', String(S.objs));
  add('Parsed', S.stop || S.err ? 'partly' : (S.end === S.size ? 'complete' : 'to ' + S.end + ' of ' + S.size + ' bytes'));
  const notes = [];
  if (!S.supported && !S.notPyc) notes.push('Opcode names are not available for ' + (H.ver ? 'Python ' + H.ver : 'this Python version') + ' in this viewer, so the disassembly shows raw bytes. The header and code objects are still shown.');
  if (S.notPyc) notes.push('This file does not start with a Python magic number, so it is not a .pyc file. Only the raw bytes are shown, in the hex view.');
  if (S.big) notes.push(S.stop);
  if (S.stop && !S.big) notes.push(S.stop); if (S.err) notes.push('The file is damaged or unusual after this point: ' + S.err + ' Everything before this point is shown.');
  if (H.truncated) notes.push('The file ends before the header is complete.');
  if (!S.codes && !S.notPyc && !S.big) notes.push('No Python code object was found, so the file does not look like compiled Python. The header and the raw bytes are shown.');
  if (S.codes && !S.rootIsCode && !S.stop && !S.err) notes.push('The top-level object is not a code object.');
  if (S.size - S.end > 0 && S.end) notes.push((S.size - S.end) + ' bytes after the last object were ignored.');
  if (notes.length) { warnEl.hidden = false; warnEl.textContent = notes.join(' '); }
  const mkBtn = (t, fn, title) => { const b = el('button', null, t); if (title) b.title = title; b.onclick = fn; return b; };
  const splitBtn = mkBtn('Hex | Code split', () => { split = !split; splitBtn.classList.toggle('on', split); layoutDis(); }, 'Show the raw bytes next to the disassembly');
  const navPrev = mkBtn('Previous code', () => stepCode(-1), 'Previous code object in the list'), navNext = mkBtn('Next code', () => stepCode(1), 'Next code object in the list');
  const codeLbl = el('span', 'chip'); codeLbl.style.cssText = 'font-size:12px';
  barEl.append(navPrev, navNext, codeLbl, splitBtn);
  const tabBtns = {};
  for (const [k, t] of TABS) { const b = el('button', null, t); b.dataset.tab = k; b.onclick = () => showTab(k); tabsEl.append(b); tabBtns[k] = b; }
  const panes = {};
  for (const [k] of TABS) { const p = el('div', 'hxp-pane'); p.dataset.pane = k; body.append(p); panes[k] = p; }
  const showTab = (k) => {
    for (const [kk] of TABS) { tabBtns[kk].classList.toggle('on', kk === k); panes[kk].classList.toggle('on', kk === k); }
    if (!panes[k].dataset.built) { panes[k].dataset.built = '1'; ({ hdr: buildHdr, codes: buildCodes, dis: buildDis, strs: buildStrs })[k](panes[k]); }
    if (k === 'dis') { disList && disList.refresh(); hexList && hexList.refresh(); }
  };

  // ----- Header -----
  function buildHdr(p) {
    const w = el('div', 'hxp-hdr'); const kv = el('div', 'hxp-kv'); w.append(kv); p.append(w);
    const row = (k, v) => { kv.append(el('span', null, k), el('span', null, v)); };
    row('File name', file.name || '(unnamed)'); row('File size', fmtBytes(H.size) + ' (' + H.size.toLocaleString() + ' bytes)');
    row('Magic number', H.magic + ' (' + hx(H.magic, 4) + ', bytes ' + hx(H.magic & 255, 2) + ' ' + hx(H.magic >> 8, 2) + ' 0d 0a)');
    row('Python version', verText);
    row('Header format', H.hdrLen === 16 ? '16 bytes (Python 3.7 and later)' : H.hdrLen === 12 ? '12 bytes (Python 3.3 to 3.6)' : '8 bytes (older Python)');
    row('Invalidation', H.hashBased ? 'Hash based (source hash' + (H.checkSource ? ', checked at import' : ', not checked at import') + ')' : 'Timestamp based (source modification time)');
    if (H.hashBased) row('Source hash (8 bytes)', H.srcHash || '(none)'); else { row('Source modified', fmtDate(H.mtime)); row('Source size', H.srcSize == null ? '(not stored)' : H.srcSize.toLocaleString() + ' bytes'); }
    row('Flags (raw)', H.flags == null ? '(not stored)' : hx(H.flags, 8));
    row('Marshal data starts at', hx(H.hdrLen) + ' (byte ' + H.hdrLen + ')');
    row('Code objects', String(S.codes)); row('Objects read', String(S.objs) + (S.objs >= 5000000 ? ' (limit reached)' : '')); row('Deepest nesting', String(S.depthMax));
    row('Parse status', S.stop ? 'Stopped early: ' + S.stop : S.err ? 'Stopped at a damaged part: ' + S.err : 'Complete');
    row('Opcode table', S.supported ? 'Available for Python ' + H.ver : 'Not available for this version (raw bytes shown)');
  }
  // ----- Code objects -----
  let codeList = null, detTop = null, constList = null;
  function buildCodes(p) {
    const wrap = el('div', 'hxp-codes'); const tree = el('div', 'hxp-tree'); const det = el('div', 'hxp-det');
    wrap.append(tree, det); p.append(wrap); detTop = det;
    const drawRow = (row, r, i) => {
      row.append(el('span', 'a', hx(r.off, 8)));
      const txt = '  '.repeat(Math.min(r.depth, 30)) + (r.orphan ? '(not nested) ' : '') + r.name + (r.qual && r.qual !== r.name ? '   ' + r.qual : '');
      row.append(el('span', null, txt)); row.lastChild.style.flex = '1'; row.lastChild.style.overflow = 'hidden';
      row.append(el('span', 'a', 'line ' + r.first)); row.append(el('span', 'a', r.codeLen + ' bytes code'));
      if (r.id === cur.code) row.classList.add('sel');
    };
    codeList = makeList(tree, { load: async (from, count) => (await ask('codes', { from, count })).rows, draw: drawRow });
    codeList.rows.addEventListener('click', async e => { const row = e.target.closest('.hxp-r'); if (!row || row.dataset.i == null) return; const x = await ask('codes', { from: Number(row.dataset.i), count: 1 }); const r = x.rows[0]; if (r) selectCode(r.id); });
    ask('codes', { from: 0, count: 1 }).then(x => codeList.setTotal(x.total));
    selectCode(cur.code == null ? 0 : cur.code, true);
  }
  async function selectCode(id, quiet) {
    if (!S.codes) return;
    cur.code = id; treePos = id; codeLbl.textContent = 'Code object ' + id;
    if (!panes.codes.dataset.built) return;
    const x = await ask('codeInfo', { code: id }); const i = x.info; if (!detTop) return;
    detTop.replaceChildren();
    const dl = el('div', 'hxp-dl');
    const row = (k, v) => { dl.append(el('span', null, k), el('span', null, v)); };
    row('Name', i.name || (S.stop ? '(not read: the file was cut short)' : '(none)')); if (i.qual) row('Qualified name', i.qual); row('File', i.file || '(not stored)'); row('First line', String(i.first));
    row('Arguments', i.argc + ' positional, ' + i.posonly + ' positional-only, ' + i.kwonly + ' keyword-only');
    row('Local variables', String(i.nlocals == null ? '(not stored)' : i.nlocals)); row('Stack size', String(i.stack));
    row('Flags', hx(i.flags, 4) + (i.flagNames.length ? ' ' + i.flagNames.join(', ') : ''));
    row('Bytecode', i.codeLen + ' bytes at file offset ' + hx(i.codeOff)); row('Constants', String(i.nConsts)); row('Names', String(i.nNames));
    const listOf = a => a.length ? a.join(', ') : '(none)';
    row('Local names', listOf(i.varnames)); row('Free variables', listOf(i.freevars)); row('Cell variables', listOf(i.cellvars));
    detTop.append(el('h3', null, 'Details'), dl);
    if (i.partial) detTop.append(el('div', 'hxp-warn', 'This code object is incomplete because the file ends early or is damaged.'));
    if (i.exc && i.exc.length) detTop.append(el('h3', null, 'Exception table (' + i.exc.length + (i.exc.length >= 200 ? '+' : '') + ' entries)'), el('div', null, i.exc.slice(0, 12).map(e => hx(e.start, 4) + '..' + hx(e.end, 4) + ' -> ' + hx(e.target, 4) + ' depth ' + e.depth + (e.lasti ? ' lasti' : '')).join('\n')));
    const goDis = mkBtn('Show disassembly of this code object', () => { showTab('dis'); selectCodeDis(id); }, 'Open the disassembly');
    detTop.append(el('div', null, ''), goDis);
    detTop.append(el('h3', null, 'Constants and marshal objects (type and file offset)'));
    const cl = el('div', 'hxp-cl'); detTop.append(cl);
    constList = makeList(cl, { load: async (from, count) => (await ask('consts', { code: id, from, count })).rows, draw: (row, r) => {
      row.append(el('span', 'a', hx(r.o, 8))); row.append(el('span', 'mk', r.tc)); row.lastChild.style.width = '18px';
      row.append(el('span', 'op', r.k)); row.lastChild.style.width = '90px';
      const rp = el('span', 'rp', r.r); if (r.code != null) { rp.classList.add('lnk'); rp.onclick = (ev) => { ev.stopPropagation(); selectCode(r.code); }; }
      row.append(rp);
    } });
    constList.setTotal(i.nConsts);
    if (!quiet && codeList) codeList.refresh();
  }
  // ----- Disassembly -----
  let disList = null, hexList = null, disTotal = 0, rawMode = false, dCode = 0, dCodeInfo = null, hexDiv = null, hexCol = null, disCol = null;
  function buildDis(p) {
    const split2 = el('div', 'hxp-split'); hexCol = el('div', 'hxp-hexcol'); hexDiv = el('div', 'hxp-div'); disCol = el('div', 'hxp-dis'); disCol.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;min-height:0';
    split2.append(hexCol, hexDiv, disCol); p.append(split2);
    hexDiv.style.display = 'none'; hexCol.style.display = 'none';
    hexList = null; const hexLoad = async (from, count) => hexRows(from, count);
    const hexHost = el('div', 'hxp-hexhost'); hexHost.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column';
    hexCol.append(hexHost);
    hexList = makeList(hexHost, { load: hexLoad, draw: (row, r) => drawHex(row, r), onClick: () => {} });
    hexList.setTotal(Math.ceil(H.size / 16));
    const dis = el('div', 'hxp-dis-inner'); dis.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column';
    disCol.append(dis);
    const exc = el('div', 'hxp-note'); exc.id = 'hxp-dis-note'; exc.style.display = 'none'; disCol.prepend(exc);
    disList = makeList(dis, { load: async (from, count) => { if (!dCodeInfo || !dCodeInfo.supported || rawMode) return rawCode(from, count); const x = await ask('dis', { code: dCode, from, count }); if (x.raw) { rawMode = true; return rawCode(from, count); } disTotal = x.total; return x.rows; }, draw: (row, r) => drawIns(row, r), onClick: onDisClick });
    selectCodeDis(cur.code || 0);
  }
  function layoutDis() { hexCol.style.display = hexDiv.style.display = split ? 'flex' : 'none'; if (split) { hexList && hexList.refresh(); if (hexList && hexList.total === 0) hexList.setTotal(Math.ceil(H.size / 16)); if (hexList && !hexList.started) { hexList.started = true; const c = dCodeInfo && dCodeInfo.codeOff; if (c) hexList.goto(Math.floor(c / 16), false); } } }
  async function selectCodeDis(id) {
    if (!S.codes) { codeLbl.textContent = 'No code objects'; disList.setTotal(0); split = true; splitBtn.classList.add('on'); splitBtn.disabled = true; layoutDis(); if (hexList) hexList.reset(); return; }
    dCode = id; cur.code = id; codeLbl.textContent = 'Code object ' + id;
    const x = await ask('codeInfo', { code: id }); dCodeInfo = x.info; rawMode = !x.info.supported;
    const note = document.getElementById('hxp-dis-note');
    const parts = [dCodeInfo.name + ' (code object at ' + hx(dCodeInfo.off) + ', ' + dCodeInfo.codeLen + ' bytes)'];
    if (!dCodeInfo.supported) parts.push('Opcode names are not available for ' + (H.ver ? 'Python ' + H.ver : 'this Python version') + ' in this viewer. Raw bytes are shown.');
    if (dCodeInfo.hasCache) parts.push('Inline cache entries are hidden.');
    if (note) { note.style.display = 'block'; note.textContent = parts.join(' '); }
    disTotal = 0; disList.reset(); disList.setTotal(0);
    if (!dCodeInfo.supported) { rawMode = true; disTotal = Math.ceil(dCodeInfo.codeLen / 16); disList.setTotal(disTotal); }
    else { const d = await ask('dis', { code: id, from: 0, count: 1 }); if (d.raw) { rawMode = true; disTotal = Math.ceil(dCodeInfo.codeLen / 16); } else { rawMode = false; disTotal = d.total; } disList.setTotal(disTotal); }
    if (codeList) codeList.refresh();
  }
  async function rawCode(from, count) {
    if (!dCodeInfo) return [];
    const base = dCodeInfo.codeOff, len = dCodeInfo.codeLen; const start = from * 16; const end = Math.min(len, start + count * 16); if (start >= end) return [];
    const u = new Uint8Array(await file.slice(base + start, base + end).arrayBuffer()); const out = [];
    for (let k = 0; k < u.length; k += 16) out.push({ raw: true, o: start + k, b: u.subarray(k, Math.min(u.length, k + 16)) });
    return out;
  }
  async function stepCode(dir) {
    if (!S.codes) return;
    const cur2 = dCode == null ? 0 : dCode;
    const x = await ask('codes', { from: 0, count: 0 }); const total = x.total;
    const pos = await findPos(cur2); const np = pos + dir; if (np < 0 || np >= total) return;
    const r = await ask('codes', { from: np, count: 1 }); const row = r.rows[0]; if (!row) return;
    await selectCodeDis(row.id);
  }
  async function findPos(id) { let lo = 0, hi = 2000000; const t = await ask('codes', { from: 0, count: 0 }); const tot = t.total; for (let i = 0; i < tot; i += 4096) { const x = await ask('codes', { from: i, count: 4096 }); const k = x.rows.findIndex(r => r.id === id); if (k >= 0) return i + k; } return 0; }
  function drawIns(row, r) {
    if (r.raw) { drawHex(row, r, true); return; }
    row.classList.toggle('ext', !!r.ext);
    row.append(el('span', 'ln', r.ls && r.line != null ? String(r.line) : ''));
    row.append(el('span', 'mk', r.mark ? '>>' : ''));
    row.append(el('span', 'a', hx(r.off, 6).replace('0x', '')));
    row.append(el('span', 'op', r.op));
    row.append(el('span', 'ag', r.arg === null ? '' : String(r.arg)));
    const rp = el('span', 'rp', r.rep ? (r.tgt != null ? 'to ' + r.tgt : '(' + r.rep + ')') : '');
    if (r.tgt != null) { rp.classList.add('lnk'); rp.dataset.tgt = String(r.tgt); }
    row.append(rp);
    if (r.off === (hexHL && hexHL.inst)) row.classList.add('sel');
  }
  async function onDisClick(e, i) {
    const row = e.target.closest('.hxp-r'); if (!row) return;
    if (e.target.dataset && e.target.dataset.tgt) { const off = Number(e.target.dataset.tgt); const loc = await ask('locate', { code: dCode, off }); disList.goto(loc.i); return; }
    const r = await ask('dis', { code: dCode, from: i, count: 1 }); const d = r.rows && r.rows[0]; if (!d) return;
    if (!dCodeInfo) return;
    const fileOff = dCodeInfo.codeOff + d.off; hexHL = { inst: d.off, a: fileOff, b: fileOff + 2 };
    disList.refresh();
    if (split) { hexList.goto(Math.floor(fileOff / 16)); hexList.refresh(); }
  }
  function drawHex(row, r, codeOnly) {
    const hl = !codeOnly && hexHL && r.o < (hexHL.b || 0) + 16 && r.o + 16 > (hexHL.a || -1) ? true : false;
    row.classList.toggle('hl', hl);
    row.append(el('span', 'a', hx(r.o, 8)));
    const bytes = el('span', 'hxp-hexb'); let s = '';
    for (let k = 0; k < 16; k++) { if (k === 8) s += ' '; s += k < r.b.length ? r.b[k].toString(16).padStart(2, '0') + ' ' : '   '; }
    bytes.textContent = ' ' + s;
    row.append(bytes);
    let asc = ''; for (let k = 0; k < r.b.length; k++) asc += r.b[k] >= 0x20 && r.b[k] < 0x7f ? String.fromCharCode(r.b[k]) : '.';
    row.append(el('span', 'hxp-hexa', asc));
  }
  async function hexRows(from, count) {
    const start = from * 16; const end = Math.min(H.size, start + count * 16); if (start >= end) return [];
    const u = new Uint8Array(await file.slice(start, end).arrayBuffer()); const out = [];
    for (let k = 0; k < u.length; k += 16) out.push({ o: start + k, b: u.subarray(k, Math.min(u.length, k + 16)) });
    return out;
  }
  // ----- Strings and names -----
  function buildStrs(p) {
    const bar = el('div', 'hxp-srch'); const inp = el('input'); inp.placeholder = 'Search names and strings'; inp.setAttribute('aria-label', 'Search names and strings');
    const cnt = el('span', 'chip'); cnt.style.cssText = 'font-size:12px'; bar.append(inp, cnt); p.append(bar);
    const host = el('div', 'hxp-strhost'); host.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column'; p.append(host);
    let q = ''; let tmr = 0;
    const list = makeList(host, { load: async (from, count) => { const x = await ask('strs', { q, from, count }); cnt.textContent = x.total.toLocaleString() + ' found' + (x.capped ? ' (list capped at 5 million)' : ''); return x.rows; }, draw: (row, r) => {
      row.append(el('span', 'op', r.kind === 'name' ? 'name' : r.kind === 'local' ? 'local' : 'string'));
      row.lastChild.style.width = '70px';
      row.append(el('span', 'rp', r.t)); row.lastChild.style.flex = '1'; row.lastChild.style.width = 'auto';
      row.append(el('span', 'a', r.cn || ''));
    } });
    inp.oninput = () => { clearTimeout(tmr); tmr = setTimeout(() => { q = inp.value.trim(); list.reset(); ask('strs', { q, from: 0, count: 1 }).then(x => list.setTotal(x.total)); }, 250); };
    ask('strs', { q: '', from: 0, count: 1 }).then(x => { list.setTotal(x.total); cnt.textContent = x.total.toLocaleString() + ' found'; });
  }

  showTab('hdr');
  setStatus(S.stop || S.err ? 'Opened partly. Some parts of this file could not be read.' : 'Opened in ' + Math.round(window.__hmpExeOpenMs || 0) + ' ms.');
  // Save helpers (used by the Save As dialog, like the executable viewer).
  async function saveHex(_sec, name) {
    setStatus('Saving hex dump...'); const parts = []; const tot = Math.ceil(H.size / 16); const cap = Math.min(tot, 4e6);
    for (let f = 0; f < cap; f += 4096) { const rows = await hexRows(f, Math.min(4096, cap - f)); parts.push(rows.map(x => x.o.toString(16).padStart(8, '0') + '  ' + Array.from(x.b, v => v.toString(16).padStart(2, '0')).join(' ') + '  ' + Array.from(x.b, v => v >= 0x20 && v < 0x7f ? String.fromCharCode(v) : '.').join('') + '\n').join('')); }
    const blob = new Blob(parts, { type: 'text/plain' }); dl(blob, name || (file.name + '.hex.txt')); setStatus('Hex dump saved.' + (tot > cap ? ' Only the first 64 MB were included.' : ''));
  }
  function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
  async function listing(sink, onProgress) {
    let cancelled = false;
    const lis = m => { if (m.t === 'listHead' || m.t === 'listChunk') { sink(m.text); if (m.pct != null && onProgress) onProgress(m.pct, m.secName); } };
    listeners.add(lis); api._cancel = () => { cancelled = true; worker.postMessage({ id: 0, t: 'cancel' }); };
    try { const r = await ask('listing', { name: file.name, code: null }); return { cancelled: !!r.cancelled || cancelled, total: r.total }; }
    finally { listeners.delete(lis); api._cancel = null; }
  }
  const api = {
    pyc: true, sum: () => ({ ...S, format: 'PYC' }), ask, saveHex, cleanup, listing, cancel: () => { if (api._cancel) api._cancel(); },
    goCode: id => selectCode(id),
  };
  root.__hmpExe = api; container.__hmpExe = api;
  const fn = () => cleanup(); fn.api = api; return fn;
}
