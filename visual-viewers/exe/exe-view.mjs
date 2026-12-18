// HMP executable viewer UI (MIT). The file is only displayed and parsed as data; it is never run.
import { RAW_CHOICES, ARCH, hex } from './exe-core.mjs';
import { attachInsnHelp, makeHintLine } from './insn-help.mjs?v=204';
import { extraTabList, isExtraTab, extraBuild } from './exe-omf.mjs';
const CSS = `
.hxe{height:100%;min-height:0;width:100%;display:flex;flex-direction:column;background:#141923;color:#e0e5ee;font:13px system-ui;overflow:hidden;position:relative}
.hxe *{box-sizing:border-box}.hxe button,.hxe select,.hxe input{background:#2b3648;color:#e0e5ee;border:1px solid #475671;border-radius:4px;padding:3px 8px;font:inherit}
.hxe button:hover{background:#38465e}.hxe button[disabled]{opacity:.45}.hxe button.on{background:#3d6fb0;border-color:#7aa7e0}
.hxe-sum{display:flex;flex-wrap:wrap;gap:4px 16px;padding:6px 10px;background:#1d2633;border-bottom:1px solid #2f3b50}
.hxe-sum span b{color:#9fb3cf;font-weight:600;margin-right:4px}.hxe-note{padding:3px 10px;background:#1a2230;color:#9fb0c6;font-size:12px}
.hxe-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 8px;background:#242d3b}
.hxe-tabs{display:flex;gap:2px;padding:4px 8px 0;background:#242d3b;flex-wrap:wrap}.hxe-tabs button{border-radius:5px 5px 0 0;border-bottom:0;background:#1d2633}
.hxe-body{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}.hxe-pane{flex:1;min-height:0;display:none;flex-direction:column}.hxe-pane.on{display:flex}
.hxe-split{flex:1;min-height:0;display:flex}.hxe-split>div{min-width:0;min-height:0;display:flex;flex-direction:column}
.hxe-hexcol{width:46%}.hxe-div{flex:none;width:6px;cursor:col-resize;background:#2f3b50}.hxe-div:hover{background:#5b7aa6}
@media(max-width:700px){.hxe-split{flex-direction:column}.hxe-hexcol{width:100%!important;height:40%;flex:none}.hxd .b{display:none}.hxd .a{width:74px}.hxh .h{width:auto}.hxh .t{display:none}.hxe-div{width:auto;height:6px;cursor:row-resize}.hxe-sum{gap:2px 10px;font-size:12px}}
.hxe-vs{position:relative;flex:1;min-height:0;overflow:auto;overflow-anchor:none}.hxe-vs .rows{position:absolute;left:0;top:0;min-width:100%}
.hxe-r{height:20px;line-height:20px;white-space:pre;font:12.5px/20px ui-monospace,Consolas,monospace;display:flex;gap:12px;padding:0 8px}
.hxw .rows{width:100%}.hxw .hxe-r>span{flex-shrink:1!important;min-width:36px!important;overflow:hidden;text-overflow:ellipsis}.hxw .hxe-r>span:first-child{min-width:96px!important}@media(max-width:700px){.hxw .hxe-r{gap:8px}}.hxe-r:hover{background:#1f2a3a}.hxe-r.sel{background:#2a3d5c}.hxe-r.head{color:#9fb3cf;background:#1d2633;position:sticky;top:0;z-index:2}
.hxd{flex:1;min-height:0;overflow:auto;overflow-anchor:none;position:relative}.hxd .l{color:#e6c07b;font-weight:600;background:#182130;cursor:default}
.hxd .l .t{cursor:pointer;color:#7aa7e0;width:14px;display:inline-block}.hxd .a{color:#8793a7;width:var(--aw,86px);flex:none}.hxd .b{color:#6f7d93;width:225px;flex:none;overflow:hidden}
.hxd .m{color:#7ec0ee;font-weight:600}.hxd .c{color:#7fb98a}.hxd .n{color:#d19a66;padding-left:30px}.hxd a{color:#e5c07b;text-decoration:underline;cursor:pointer}.hxd .g,.hxd .e{color:#8793a7;font-style:italic}
.hxd .ins{min-width:230px;flex:none}.hxd .rel{color:#c678dd}
.hxh .o{color:#8793a7;width:84px;flex:none}.hxh .h{width:392px;flex:none}.hxh .h b{font-weight:400;cursor:pointer;padding:0 2px;margin:0 -1px;display:inline-block;width:24px}.hxh .h b.hl{background:#3d6fb0;color:#fff}.hxh .t{color:#9fb3a0}
.hxe table{border-collapse:collapse;width:100%}.hxe th,.hxe td{text-align:left;padding:3px 10px;border-bottom:1px solid #263041;white-space:nowrap}.hxe th{color:#9fb3cf;position:sticky;top:0;background:#1d2633}
.hxe .scr{flex:1;min-height:0;overflow:auto;padding:0 0 12px}.hxe h3{margin:14px 10px 6px;font-size:13px;color:#9fb3cf}
.hxe .mono{font-family:ui-monospace,Consolas,monospace}.hxe-prog{height:3px;background:#2b3648}.hxe-prog i{display:block;height:100%;background:#5b9bd5;width:0}
.hxe-st{padding:3px 10px;color:#9fb0c6;min-height:22px;font-size:12px}.hxe .chip{background:#2b3648;border-radius:10px;padding:1px 8px;font-size:11px;color:#b9c3d2}
.hxe pre{margin:0;padding:8px 10px;white-space:pre-wrap;font:12px/1.5 ui-monospace,Consolas,monospace}.hxe .rw{color:#9fb3a0}.hxe .go{cursor:pointer}.hxe .go:hover{background:#1f2a3a}
`;
let cssDone = false;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let addrW = 8; const h8 = n => n.toString(16).padStart(addrW, '0');
const sizeStr = n => n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' bytes';
export async function mountExeFile(file, container, { signal } = {}) {
  // Python bytecode (.pyc/.pyo, or a file whose header is a Python magic number) has its own viewer.
  if (/\.py[co]$/i.test(file.name || '') || await (await import('./exe-pyc.mjs')).sniffPyc(file)) return (await import('./exe-pyc.mjs')).mountPycFile(file, container, { signal });
  if (!cssDone) { const st = document.createElement('style'); st.textContent = CSS; document.head.append(st); cssDone = true; }
  const root = document.createElement('section'); root.className = 'hxe'; container.append(root);
  root.innerHTML = '<div class="hxe-sum"></div><div class="hxe-note">This file is only displayed. It is never run.</div><div class="hxe-bar"></div><div class="hxe-tabs"></div><div class="hxe-prog"><i></i></div><div class="hxe-body"></div><div class="hxe-st"></div>';
  const $ = s => root.querySelector(s); const sumEl = $('.hxe-sum'), barEl = $('.hxe-bar'), tabsEl = $('.hxe-tabs'), body = $('.hxe-body'), st = $('.hxe-st'), prog = $('.hxe-prog i');
  const hintEl = makeHintLine(); hintEl.hidden = true; barEl.after(hintEl);
  let worker = new Worker(new URL('./exe-worker.mjs?v=202', import.meta.url), { type: 'module' }); let seq = 0; const pend = new Map(); const listeners = new Set(); let closed = false;
  worker.onmessage = e => { const m = e.data; if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.ok === false ? p.rej(new Error(m.err)) : p.res(m); } else for (const l of listeners) l(m); };
  worker.onerror = e => { setStatus('The viewer helper stopped unexpectedly. Please reopen the file.'); };
  const ask = (t, o = {}, tr) => new Promise((res, rej) => { const id = ++seq; pend.set(id, { res, rej }); worker.postMessage({ id, t, ...o }, tr); });
  const setStatus = t => { st.textContent = t; };
  let built0 = false; let sum = null, cur = { tab: 'dis' }; const panes = {}; let disView = null, hexPane = null, split = false, histBack = [], histFwd = [];
  const key = 'hmpExe:' + file.name + ':' + file.size; let choice = {}; try { choice = JSON.parse(localStorage.getItem(key) || '{}'); } catch { }
  signal?.addEventListener('abort', () => cleanup());
  function cleanup() { if (closed) return; closed = true; try { worker.terminate(); } catch { } root.remove(); }
  async function open(opts) {
    setStatus('Reading the file header...'); const t0 = performance.now();
    try { const r = await ask('open', { file, opts }); sum = r.sum; } catch (e) { setStatus(e.message); throw e; }
    window.__hmpExeOpenMs = performance.now() - t0; build(); return sum;
  }
  function build() {
    if (sum.isJava) { buildJava(); return; }
    if (sum.format === 'WASM') { import('./exe-wasm-ui.mjs').then(W => { if (!closed) W.buildWasm({ root, sumEl, barEl, tabsEl, body, setStatus, ask, isClosed: () => closed }, sum); }).catch(() => setStatus('The WebAssembly viewer could not be loaded. The file is not changed.')); return; }
    addrW = sum.sections.some(x => x.va + x.vsize > 0xffffffff) || sum.entry > 0xffffffff ? 16 : 8; root.style.setProperty('--aw', (addrW * 7.6 + 6) + 'px');
    sumEl.innerHTML = ''; const add = (k, v) => { const s = document.createElement('span'); s.innerHTML = '<b>' + esc(k) + '</b>' + esc(v); sumEl.append(s); };
    add('Format', sum.fmtName); add('Architecture', sum.archName + (sum.bits ? ' / ' + sum.bits + '-bit' : '')); if (sum.entry) add('Entry', hex(sum.entry)); if (sum.imageBase) add('Image base', hex(sum.imageBase)); add('Size', sizeStr(sum.size));
    if (sum.timestamp) add('Timestamp', new Date(sum.timestamp * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'); if (sum.subsystem) add('Subsystem', sum.subsystem); if (sum.format === 'PE') add('Signed', sum.signed ? 'Yes (not verified)' : 'No'); if (sum.nFuncs) add('Functions', String(sum.nFuncs));
    if (sum.warn) add('Note', sum.warn);
    barEl.innerHTML = ''; hintEl.hidden = true; body.innerHTML = ''; tabsEl.innerHTML = ''; for (const k in panes) delete panes[k]; disView = null; hexPane = null;
    let tgt = barEl; const btn = (t, fn, title) => { const b = document.createElement('button'); b.textContent = t; if (title) b.title = title; b.onclick = fn; tgt.append(b); return b; };
    if (sum.inArchive) btn('Back to archive', async () => { const r = await ask('back'); sum = r.sum; build(); });
    if (sum.fat) { const sel = document.createElement('select'); sel.title = 'Choose which architecture of this universal file to show'; sel.innerHTML = sum.fat.map(f => '<option value="' + f.i + '"' + (f.picked ? ' selected' : '') + '>Slice ' + f.i + '</option>').join(''); sel.onchange = () => open({ slice: +sel.value }); barEl.append(sel); }
    if (sum.rawChoice) rawControls(btn);
    if (!sum.isArchive) {
      const disBox = document.createElement('span'); disBox.className = 'dis-only'; disBox.style.cssText = 'display:contents'; barEl.append(disBox); tgt = disBox;
      const sp = btn('Hex | Code split', () => { split = !split; sp.classList.toggle('on', split); layoutDis(); }, 'Show the raw bytes next to the assembly'); sp.classList.toggle('on', split);
      btn('Back', () => navHist(-1), 'Alt+Left'); btn('Forward', () => navHist(1), 'Alt+Right');
      const go = document.createElement('input'); go.placeholder = 'Go to address or name'; go.style.width = '170px'; go.setAttribute('list', 'hxe-dl'); go.setAttribute('aria-label', 'Go to address or symbol'); const dl = document.createElement('datalist'); dl.id = 'hxe-dl'; tgt.append(go, dl);
      go.onkeydown = e => { if (e.key === 'Enter') { dl.innerHTML = ''; goQuery(go.value); } }; let tmr; go.oninput = () => { clearTimeout(tmr); tmr = setTimeout(async () => { if (go.value.length < 2) return; const r = await ask('find', { q: go.value }); dl.innerHTML = r.rows.filter(x => x.name !== 'address').slice(0, 30).map(x => '<option value="' + esc(x.name) + '">' + h8(x.va) + '</option>').join(''); }, 200); };
      btn('Collapse all', () => foldAll(true), 'Fold every function body'); btn('Expand all', () => foldAll(false));
      const slider = document.createElement('input'); slider.type = 'range'; slider.min = 0; slider.max = 1000; slider.value = 0; slider.title = 'Drag to move through the code'; slider.style.width = '120px'; tgt.append(slider); barEl.slider = slider;
    }
    const tabs = extraTabList(sum) || (sum.isArchive ? [['members', 'Members'], ['asyms', 'Symbols'], ['hdr', 'Info']] : [['dis', 'Disassembly'], ['data', 'Data'], ['sec', 'Sections'], ['imp', 'Imports / Exports'], ['hdr', 'Headers']].concat(sum.hasRes ? [['res', 'Resources']] : []));
    for (const [k, t] of tabs) { const b = document.createElement('button'); b.textContent = t; b.dataset.tab = k; b.onclick = () => showTab(k); tabsEl.append(b); const p = document.createElement('div'); p.className = 'hxe-pane'; body.append(p); panes[k] = p; }
    showTab(sum.isArchive ? 'members' : 'dis'); setStatus(sum.warn || ('Opened in ' + Math.round(window.__hmpExeOpenMs || 0) + ' ms.'));
    if (!sum.isArchive) setTimeout(() => { if (!closed) startStrings(''); }, 500);
  }
  // Java .class files: the class viewer (exe-java-view.mjs) builds its own tabs on the same worker and panes.
  function buildJava() {
    import('./exe-java-view.mjs').then(J => { if (!closed) J.mountJavaUi({ root, sum, file, ask, setStatus, sumEl, barEl, tabsEl, body, vlist, makeHexPane, esc, sizeStr, listeners, cleanup, goHexPane: () => hexPane }); }).catch(e => setStatus('The class viewer could not be loaded. The file is not changed.'));
  }
  function rawControls(btn) {
    const sel = document.createElement('select'); sel.title = 'Architecture used to disassemble this raw image'; sel.setAttribute('aria-label', 'Architecture');
    sel.innerHTML = '<option value="auto">Auto-detect</option>' + RAW_CHOICES.map(k => '<option value="' + k + '">' + esc(ARCH[k].name) + '</option>').join('') ;
    sel.value = choice.arch || 'auto'; const base = document.createElement('input'); base.style.width = '110px'; base.placeholder = 'Base address (hex)'; base.title = 'Address where the first byte is loaded (hex). STM32 firmware usually starts at 08000000.'; base.value = choice.base != null ? choice.base : (sum.imageBase ? sum.imageBase.toString(16) : '0');
    const apply = () => { choice = { arch: sel.value, base: base.value }; try { localStorage.setItem(key, JSON.stringify(choice)); } catch { } open({ arch: sel.value, base: parseInt(base.value || '0', 16) || 0 }); };
    sel.onchange = apply; base.onchange = apply; const l = document.createElement('span'); l.textContent = 'Raw image:'; barEl.append(l, sel, document.createTextNode('Base'), base);
    if (sum.guess) { const c = document.createElement('span'); c.className = 'chip'; c.textContent = 'Guess: ' + (ARCH[sum.guess.arch] || {}).name + (sum.guess.confident ? '' : ' (low confidence)'); barEl.append(c); }
  }
  // ---------- generic virtual list ----------
  function vlist(host, { total, fetch, render, cls = '', rowH = 20, onClick, head }) {
    host.innerHTML = ''; const vs = document.createElement('div'); vs.className = 'hxe-vs ' + cls; const sp = document.createElement('div'); const rows = document.createElement('div'); rows.className = 'rows'; vs.append(sp, rows); if (head) { const h = document.createElement('div'); h.className = 'hxe-r head'; h.innerHTML = head; host.append(h); } host.append(vs);
    const MAXH = 8e6; let n = 0, first = 0, seqN = 0, scaled = false, last = [];
    const vis = () => Math.max(10, Math.ceil(vs.clientHeight / rowH) + 2);
    const setTotal = t => { n = t; const h = Math.min(t * rowH, MAXH) + (vis() * rowH) * 0; scaled = t * rowH > MAXH; sp.style.height = Math.max(h + rowH * 2, 1) + 'px'; };
    const idxFromScroll = () => { if (!scaled) return Math.floor(vs.scrollTop / rowH); const mx = Math.max(1, vs.scrollHeight - vs.clientHeight); return Math.floor(vs.scrollTop / mx * Math.max(0, n - vis())); };
    async function refresh() { if (closed) return; const my = ++seqN; first = idxFromScroll(); const cnt = Math.min(vis(), Math.max(0, n - first)); if (cnt <= 0) { rows.innerHTML = ''; return; } let data; try { data = await fetch(first, cnt); } catch (e) { return; } if (my !== seqN) return; last = data; rows.style.transform = 'translateY(' + (scaled ? vs.scrollTop : first * rowH) + 'px)'; rows.innerHTML = data.map((r, i) => render(r, first + i)).join(''); }
    let raf = 0; vs.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); }); });
    vs.addEventListener('click', e => onClick && onClick(e, last, first));
    const api = { vs, setTotal(t) { setTotal(t); refresh(); }, goto(i, center) { i = Math.max(0, Math.min(n - 1, i)); if (center) i = Math.max(0, i - 4); vs.scrollTop = scaled ? i / Math.max(1, n - vis()) * (vs.scrollHeight - vs.clientHeight) : i * rowH; refresh(); }, refresh, get first() { return first; }, get n() { return n; } };
    new ResizeObserver(() => refresh()).observe(vs); return api;
  }
  // ---------- tabs ----------
  const shown = new Set();
  function showTab(k) {
    cur.tab = k; barEl.querySelectorAll('.dis-only').forEach(x => x.style.display = k === 'dis' ? 'contents' : 'none'); barEl.style.display = (k === 'dis' || barEl.querySelector(':scope > :not(.dis-only)')) ? '' : 'none'; for (const b of tabsEl.children) b.classList.toggle('on', b.dataset.tab === k); for (const p in panes) panes[p].classList.toggle('on', p === k);
    if (!shown.has(sum.fmtName + k + (sum.inArchive ? 'm' : '') + sum.size)) { shown.add(sum.fmtName + k + (sum.inArchive ? 'm' : '') + sum.size); }
    if (!panes[k].dataset.built) { panes[k].dataset.built = '1'; if (isExtraTab(k)) extraBuild(k, panes[k], { ask, setStatus }); else ({ dis: buildDis, data: buildData, sec: buildSec, imp: buildImp, hdr: buildHdr, res: buildRes, members: buildMembers, asyms: buildAsyms })[k](panes[k]); }
    else if (k === 'dis' && disView) disView.relayout();
  }
  // ---------- Disassembly ----------
  function layoutDis() { if (!disView) return; disView.setSplit(split); }
  async function buildDis(p) {
    p.innerHTML = '<div class="hxe-split"><div class="hxe-hexcol" style="display:none"></div><div class="hxe-div" style="display:none"></div><div class="hxe-codecol" style="flex:1"></div></div>';
    const hexcol = p.querySelector('.hxe-hexcol'), div = p.querySelector('.hxe-div'), codecol = p.querySelector('.hxe-codecol');
    const dv = document.createElement('div'); dv.className = 'hxd'; codecol.append(dv);
    let items = [], topNext = 0, loading = false, regions = [], selAddr = null; const ROWH = 20;
    const hexBytes = { off: 0, len: 0 };
    const rowHtml = r => {
      if (r.k === 'l') return '<div class="hxe-r l" data-a="' + r.a + '" data-end="' + (r.end || 0) + '"><span class="t" data-fold="' + r.a + '">' + (r.folded ? '▶' : (r.end ? '▼' : '·')) + '</span><span class="a">' + h8(r.a) + '</span><span>' + esc(r.name) + ':' + (r.folded ? '  <span class="c">; ' + (r.end - r.a) + ' bytes folded</span>' : '') + '</span></div>';
      if (r.k === 'g') return '<div class="hxe-r g"><span>... gap before ' + esc(r.name) + ' ...</span></div>';
      if (r.k === 'e') return '<div class="hxe-r e"><span>' + (r.text || 'End of code') + '</span></div>';
      if (r.k === 'n') return '<div class="hxe-r n"><span>' + esc(r.text) + '</span></div>';
      let o = esc(r.o); if (r.t != null) { const hx = '0x' + r.t.toString(16); let hit = false; o = o.replace(/0x[0-9a-fA-F]+/g, m => { if (!hit && parseInt(m, 16) === r.t) { hit = true; return '<a data-go="' + r.t + '" title="Go to ' + hx + '">' + m + '</a>'; } return m; }); if (!hit) o += ' <a data-go="' + r.t + '" title="Go to ' + hx + '">\u2192 ' + hx + '</a>'; }
      return '<div class="hxe-r' + (selAddr === r.a ? ' sel' : '') + '" data-a="' + r.a + '" data-n="' + r.size + '"><span class="a">' + h8(r.a) + '</span><span class="b">' + r.b + '</span><span class="ins"><span class="m">' + esc(r.m) + '</span> ' + o + '</span>' + (r.c ? '<span class="' + (r.rel ? 'rel' : 'c') + '">; ' + esc(r.c) + '</span>' : '') + '</div>';
    };
    const itemStart = r => r.a, itemEnd = r => r.k === 'i' ? r.a + r.size : r.a;
    function render() { dv.innerHTML = items.map(rowHtml).join(''); }
    async function loadDown() { if (loading || !items.length) return; loading = true; try { const r = await ask('page', { addr: topNext, count: 64, dir: 'down' }); if (!r.rows.length || (r.rows.length === 1 && r.rows[0].k === 'e')) { if (!items.length || items[items.length - 1].k !== 'e') appendRows(r.rows.length ? r.rows : []); topNext = r.next; loading = 'end'; return; } appendRows(r.rows); topNext = r.next; } finally { if (loading !== 'end') loading = false; } }
    function appendRows(rows) { const html = rows.map(rowHtml).join(''); dv.insertAdjacentHTML('beforeend', html); items.push(...rows); if (items.length > 500) { const cut = items.length - 400; dv.scrollTop -= cut * ROWH; for (let i = 0; i < cut; i++) dv.firstChild.remove(); items.splice(0, cut); } }
    async function loadUp() { if (loading || !items.length) return; const first = items.find(x => x.k === 'i'); if (!first || atStart) return; loading = true; try { const r = await ask('page', { addr: first.a, count: 48, dir: 'up' }); if (!r.rows.length) { atStart = true; return; } const html = r.rows.map(rowHtml).join(''); const before = dv.scrollHeight; dv.insertAdjacentHTML('afterbegin', html); dv.scrollTop += r.rows.length * ROWH; items.unshift(...r.rows); if (items.length > 500) { const cut = items.length - 400; for (let i = 0; i < cut; i++) dv.lastChild.remove(); items.splice(items.length - cut, cut); const last = [...items].reverse().find(x => x.k === 'i'); if (last) topNext = last.a + last.size; loading = false; } } finally { if (loading === true) loading = false; } }
    let atStart = false;
    async function showAt(addr, pushHist = true, flash = true) {
      loading = true; atStart = false; try {
        const [a, b] = await Promise.all([ask('page', { addr, count: 64, dir: 'down' }), ask('page', { addr, count: 40, dir: 'up' })]);
        items = b.rows.concat(a.rows); topNext = a.next; selAddr = addr; render(); dv.scrollTop = b.rows.length * ROWH; if (!b.rows.length) atStart = true;
        selAddr = addr; const el = dv.querySelector('[data-a="' + addr + '"]:not(.l)'); if (el) { el.classList.add('sel'); } if (pushHist) { histBack.push(addr); histFwd = []; }
        syncHex(addr); loading = false;
      } finally { if (loading === true) loading = false; }
    }
    async function jump(addr) { // jump with smooth scroll when already present
      const el = dv.querySelector('[data-a="' + addr + '"]'); if (el && !el.classList.contains('l') || el && el.classList.contains('l')) { const lab = el.classList.contains('l') ? el : el; dv.querySelectorAll('.sel').forEach(x => x.classList.remove('sel')); const target = el.classList.contains('l') && el.nextSibling ? el : el; target.classList.add('sel'); selAddr = addr; dv.scrollTo({ top: Math.max(0, target.offsetTop - 60), behavior: 'smooth' }); histBack.push(addr); histFwd = []; syncHex(addr); return; }
      await showAt(addr, true);
    }
    window.__hmpExeJump = jump;
    disView = {
      async init(addr) { await showAt(addr, false); }, jump, showAt, relayout() { }, items: () => items,
      setSplit(on) {
        hexcol.style.display = div.style.display = on ? 'flex' : 'none'; if (on && !hexPane) { hexPane = makeHexPane(hexcol); } if (on) { syncHex(selAddr != null ? selAddr : (items.find(x => x.k === 'i') || {}).a); }
      }, foldAllReset() { }, async reloadFrom(addr) { const i = items.findIndex(x => x.a === addr && x.k === 'l'); if (i < 0) return; const rm = items.length - i; for (let k = 0; k < rm; k++) dv.lastChild.remove(); items.splice(i); topNext = addr; loading = false; await loadDown(); }, get selAddr() { return selAddr; }, setSel(a, n) { selAddr = a; dv.querySelectorAll('.sel').forEach(x => x.classList.remove('sel')); const el = dv.querySelector('[data-a="' + a + '"]:not(.l)'); if (el) el.classList.add('sel'); }
    };
    // divider drag
    let drag = false; div.onpointerdown = e => { drag = true; div.setPointerCapture(e.pointerId); }; div.onpointermove = e => { if (!drag) return; const r = p.querySelector('.hxe-split').getBoundingClientRect(); const narrow = getComputedStyle(p.querySelector('.hxe-split')).flexDirection === 'column'; if (narrow) hexcol.style.height = Math.max(60, Math.min(r.height - 80, e.clientY - r.top)) + 'px', hexcol.style.width = 'auto', hexcol.style.flex = 'none'; else hexcol.style.width = Math.max(120, Math.min(r.width - 150, e.clientX - r.left)) + 'px'; }; div.onpointerup = () => { drag = false; };
    dv.addEventListener('scroll', () => { if (loading) return; if (dv.scrollTop + dv.clientHeight > dv.scrollHeight - 500) loadDown(); else if (dv.scrollTop < 400) loadUp(); const idx = Math.floor(dv.scrollTop / ROWH); const it = items[Math.min(items.length - 1, idx + 1)]; if (it && it.k === 'i') updSlider(it.a); if (split && hexPane && it && it.k === 'i' && !hexPane.pinned) syncHex(it.a, true); });
    dv.addEventListener('click', async e => {
      const f = e.target.closest('[data-fold]'); if (f) { const va = +f.dataset.fold; const lab = items.find(x => x.k === 'l' && x.a === va); const on = !(lab && lab.folded); await ask('fold', { va, on }); await disView.reloadFrom(va); return; }
      const a = e.target.closest('a[data-go]'); if (a) { e.preventDefault(); goAddr(+a.dataset.go); return; }
      const r = e.target.closest('.hxe-r[data-n]'); if (r) { disView.setSel(+r.dataset.a); syncHex(+r.dataset.a, false, +r.dataset.n); }
    });
    hintEl.hidden = false; attachInsnHelp(dv, { status: hintEl, arch: () => (sum && sum.archKey) || null, keys: true });
    const info = await ask('where', { addr: 0 }); regions = info.regions; const tot = regions.reduce((s, r) => s + (r[1] - r[0]), 0);
    function updSlider(a) { const sl = barEl.slider; if (!sl || !tot) return; let acc = 0; for (const r of regions) { if (a >= r[0] && a < r[1]) { sl.value = Math.round((acc + a - r[0]) / tot * 1000); return; } acc += r[1] - r[0]; } }
    if (barEl.slider) barEl.slider.oninput = () => { let t = barEl.slider.value / 1000 * tot, acc = 0; for (const r of regions) { if (t < acc + r[1] - r[0]) { showAt(Math.floor(r[0] + t - acc), false); return; } acc += r[1] - r[0]; } };
    disView.regions = regions;
    const start = sum.entry && regions.some(r => sum.entry >= r[0] && sum.entry < r[1]) ? sum.entry : (sum.firstExec != null ? sum.firstExec : (regions[0] ? regions[0][0] : null));
    if (start == null) { dv.innerHTML = '<div class="hxe-r n"><span>This file has no code section that can be disassembled. Use the Data tab to see the stored bytes.</span></div>'; return; }
    const t0 = performance.now(); await showAt(start, true); window.__hmpExeFirstDisMs = performance.now() - t0;
    if (sum.cortexM || split) { }
    const onKey = e => { if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); navHist(-1); } else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); navHist(1); } }; root.addEventListener('keydown', onKey); root.tabIndex = 0;
    if (!built0) { built0 = true; split = !!(sum.format === 'RAW' || sum.isObj || sum.cortexM || sum.hexKind); } if (split) { barEl.querySelectorAll('button').forEach(b => { if (b.textContent.startsWith('Hex |')) b.classList.add('on'); }); disView.setSplit(true); }
  }
  async function syncHex(addr, soft, n) { if (!hexPane || addr == null) return; const r = await ask('va2sec', { va: addr }); if (r.off != null) hexPane.show(r.off, n || 1, soft); }
  function navHist(d) { if (!disView) return; if (d < 0 && histBack.length > 1) { histFwd.push(histBack.pop()); disView.showAt(histBack[histBack.length - 1], false); } else if (d > 0 && histFwd.length) { const a = histFwd.pop(); histBack.push(a); disView.showAt(a, false); } showTab('dis'); }
  async function goAddr(a) { showTab('dis'); if (!disView) await new Promise(r => setTimeout(r, 50)); const w = await ask('where', { addr: a }); if (!w.inCode) { const nx = w.nextCode; if (nx == null) { setStatus('That address is not inside code. Use the Data tab for stored data.'); const sec = await ask('va2sec', { va: a }); if (sec.sec >= 0) openData(sec.sec, a); return; } const sec = await ask('va2sec', { va: a }); if (sec.sec >= 0) { openData(sec.sec, a); return; } a = nx; } await disView.jump(a); }
  async function goQuery(q) { q = q.trim(); if (!q) return; const r = await ask('find', { q }); const hit = /^(0x)?[0-9a-f]+$/i.test(q) && r.rows[0] && r.rows[0].name === 'address' ? r.rows[0] : r.rows.find(x => x.name.toLowerCase() === q.toLowerCase()) || r.rows[0]; if (!hit) { setStatus('Nothing found for "' + q + '".'); return; } goAddr(hit.va); }
  async function foldAll(on) { await ask('fold', { all: on }); if (disView) { const it = disView.items().find(x => x.k === 'i' || x.k === 'l'); if (it) { const w = await ask('where', { addr: it.a }); await disView.showAt(w.func ? w.func.va : it.a, false); } } setStatus(on ? 'All functions are folded. Click a triangle to open one.' : 'All functions are expanded.'); }
  // ---------- Hex pane (file offsets) ----------
  function makeHexPane(host) {
    host.innerHTML = '<div class="hxe-r head hxh"><span class="o">file offset</span><span class="h">00 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f</span><span class="t">text</span></div>'; const holder = document.createElement('div'); holder.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column'; host.append(holder);
    let hl = null; const api = { pinned: false };
    const vl = vlist(holder, { cls: 'hxh', total: 0, fetch: (f, c) => ask('hexFile', { from: f, rows: c }).then(r => r.rows), render: r => { let h = ''; for (let i = 0; i < 16; i++) { const o = r.o + i; const on = hl && o >= hl[0] && o < hl[0] + hl[1]; h += '<b data-o="' + o + '"' + (on ? ' class="hl"' : '') + '>' + (r.h.substr(i * 3, 2).trim() || '') + '</b>'; } return '<div class="hxe-r hxh"><span class="o">' + r.o.toString(16).padStart(8, '0') + '</span><span class="h">' + h + '</span><span class="t">' + esc(r.t) + '</span></div>'; }, onClick: async e => { const b = e.target.closest('b[data-o]'); if (!b) return; const o = +b.dataset.o; if (api.onPick) { api.onPick(o); return; } api.pinned = true; setTimeout(() => api.pinned = false, 800); const r = await ask('off2va', { off: o }); if (r.va != null) { goAddr(r.va); hl = [o, 1]; vl.refresh(); } } });
    vl.setTotal(Math.ceil(sum.size / 16) || 1);
    api.show = (off, n, soft) => { hl = [off, n]; const row = Math.floor(off / 16); const f = vl.first; if (!soft || row < f || row > f + 30) vl.goto(row, true); else vl.refresh(); };
    return api;
  }
  // ---------- Data ----------
  async function buildData(p) {
    p.innerHTML = '<div class="hxe-bar"><select class="dsel" aria-label="Data section"></select><button class="bhex on">Hex dump</button><button class="bstr">Strings</button><button class="bsave">Save hex dump (.txt)</button><span class="chip dnote"></span></div><div class="dhex hxe-pane on" style="display:flex"></div><div class="dstr hxe-pane"></div>';
    const sel = p.querySelector('.dsel'); const cand = sum.sections.filter(s => !s.x && s.alloc !== false || s.fsize > 0); sel.innerHTML = '<option value="-1">Whole file (by offset)</option>' + sum.sections.map(s => '<option value="' + s.i + '">' + esc(s.name || '(unnamed)') + ' (' + s.kind + ', ' + sizeStr(s.vsize) + ')</option>').join('');
    const dh = p.querySelector('.dhex'), ds = p.querySelector('.dstr'), note = p.querySelector('.dnote'); let vl = null; let curSec = -1;
    const mk = (secIdx, goOff) => { curSec = secIdx; api.curSec = secIdx; dh.innerHTML = ''; const s = secIdx >= 0 ? sum.sections[secIdx] : null; note.textContent = s ? (s.nobits || !s.fsize ? 'Zero-initialised section: it has no stored bytes in the file (shown as zeros).' : 'Address ' + hex(s.va) + ', file offset ' + hex(s.off)) : '';
      const tot = s ? Math.ceil((s.vsize || s.fsize) / 16) : Math.ceil(sum.size / 16); const head = document.createElement('div'); head.className = 'hxe-r head hxh'; head.innerHTML = '<span class="o">' + (s ? 'address' : 'file offset') + '</span><span class="h">00 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f</span><span class="t">text</span>'; const hold = document.createElement('div'); hold.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column'; dh.append(head, hold);
      vl = vlist(hold, { cls: 'hxh', fetch: (f, c) => s ? ask('hex', { sec: secIdx, from: f, rows: Math.min(c, Math.max(0, tot - f)) }).then(r => r.rows) : ask('hexFile', { from: f, rows: c }).then(r => r.rows), render: r => { let h = ''; for (let i = 0; i < 16; i++) h += '<b>' + (r.h.substr(i * 3, 2).trim() || '') + '</b>'; return '<div class="hxe-r hxh"><span class="o">' + (s ? r.a : r.o).toString(16).padStart(8, '0') + '</span><span class="h">' + h + '</span><span class="t">' + esc(r.t) + '</span></div>'; } }); vl.setTotal(tot || 1); if (goOff != null) vl.goto(Math.floor(goOff / 16), true); };
    sel.onchange = () => mk(+sel.value); const first = sum.sections.find(s => /^\.?(data|__data)$/.test(s.name.replace(/^.*,/, '')) && s.fsize) || sum.sections.find(s => s.kind === 'rodata' && s.fsize) || sum.sections.find(s => s.kind === 'data' && s.fsize); sel.value = first ? first.i : -1; mk(+sel.value);
    p.querySelector('.bhex').onclick = () => { dh.style.display = 'flex'; ds.style.display = 'none'; p.querySelector('.bhex').classList.add('on'); p.querySelector('.bstr').classList.remove('on'); };
    p.querySelector('.bstr').onclick = () => showStrings();
    p.querySelector('.bsave').onclick = () => saveHex(curSec);
    p._open = (si, goOff) => { sel.value = si; mk(si, goOff); p.querySelector('.bhex').onclick(); };
    p._strHost = ds; buildStrings(ds); function showStrings() { dh.style.display = 'none'; ds.style.display = 'flex'; p.querySelector('.bstr').classList.add('on'); p.querySelector('.bhex').classList.remove('on'); }
    p._showStrings = showStrings; p._backTo = null;
  }
  function openData(si, va) { showTab('data'); const p = panes.data; const s = sum.sections[si]; p._open(si, va != null && s ? va - s.va : null); }
  let strVl = null, strTotal = 0, strQuery = '', strScanning = false;
  function buildStrings(ds) {
    ds.innerHTML = '<div class="hxe-bar"><input class="sq" placeholder="Search strings" style="width:220px" aria-label="Search strings"><button class="sstop">Stop</button><span class="chip sinfo">Not scanned yet</span><button class="sback" style="display:none">Back to strings</button></div><div class="slist" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>'; ds.style.display = 'none'; ds.style.flexDirection = 'column';
    const q = ds.querySelector('.sq'); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => startStrings(q.value), 450); }; ds.querySelector('.sstop').onclick = () => ask('strcancel');
    const hold = ds.querySelector('.slist'); strVl = vlist(hold, { fetch: (f, c) => ask('strrows', { from: f, count: c }).then(r => r.rows), render: (r, i) => '<div class="hxe-r go" data-off="' + r.off + '"><span class="o a" style="width:96px;flex:none">' + r.off.toString(16).padStart(8, '0') + '</span><span style="width:40px;flex:none;color:#8793a7">' + (r.wide ? 'UTF-16' : 'ASCII') + '</span><span>' + esc(r.t) + '</span></div>', onClick: async e => { const r = e.target.closest('[data-off]'); if (!r) return; const off = +r.dataset.off; const dp = panes.data; dp.querySelector('.dsel').value = '-1'; dp._open(-1, off); const b = dp.querySelector('.hxe-bar'); setStatus('Showing the hex bytes at file offset ' + hex(off) + '. Use "Strings" to go back.'); } }); strVl.setTotal(0);
  }
  async function startStrings(q) {
    if (closed || sum.isArchive) return; strQuery = q; const info = panes.data && panes.data.querySelector('.sinfo'); if (!panes.data) { panes.data = panes.data; } await Promise.resolve();
    const dp = panes.data; if (!dp) return; if (!dp.dataset.built) { dp.dataset.built = '1'; buildData(dp); }
    const inf = dp.querySelector('.sinfo'); inf.textContent = 'Scanning...'; const un = e => { }; const lis = m => { if (m.t === 'progress' && m.what === 'strings') { inf.textContent = 'Scanning ' + Math.round(m.pct * 100) + '%  (' + m.n.toLocaleString() + ' found)'; prog.style.width = Math.round(m.pct * 100) + '%'; } }; listeners.add(lis);
    try { const r = await ask('strscan', { q }); inf.textContent = r.n.toLocaleString() + ' strings' + (r.capped ? ' (stopped at the limit of 5 million)' : '') + (r.cancelled ? ' (stopped)' : ''); strVl.setTotal(r.n); } catch (e) { inf.textContent = 'Strings could not be listed.'; } finally { listeners.delete(lis); prog.style.width = '0'; }
  }
  // ---------- Sections ----------
  async function buildSec(p) {
    const spark = v => { if (!v || !v.length) return ''; const w = 90, h = 16; const pts = v.map((e, i) => (v.length === 1 ? 0 : i / (v.length - 1) * w).toFixed(1) + ',' + (h - e / 8 * h).toFixed(1)).join(' '); const avg = v.reduce((a, b) => a + b, 0) / v.length; return '<svg width="' + w + '" height="' + h + '" style="vertical-align:middle"><polyline fill="none" stroke="' + (avg > 7.2 ? '#e06c75' : '#61afef') + '" points="' + pts + '"/></svg> ' + avg.toFixed(2); };
    p.innerHTML = '<div class="scr"><table><thead><tr><th>#</th><th>Name</th><th>Virtual address</th><th>Virtual size</th><th>Raw offset</th><th>Raw size</th><th>Flags</th><th>Kind</th><th>Entropy (64 KB samples)</th></tr></thead><tbody>' + sum.sections.map(s => '<tr class="go" data-i="' + s.i + '"><td>' + s.i + '</td><td class="mono">' + esc(s.name || '(unnamed)') + '</td><td class="mono">' + hex(s.va) + '</td><td class="mono">' + hex(s.vsize) + '</td><td class="mono">' + hex(s.off) + '</td><td class="mono">' + hex(s.fsize) + '</td><td>' + (s.r ? 'R' : '-') + (s.w ? 'W' : '-') + (s.x ? 'X' : '-') + '</td><td>' + s.kind + (s.nobits ? ' (zero-size on disk)' : '') + '</td><td class="ent" data-e="' + s.i + '"></td></tr>').join('') + '</tbody></table></div>';
    p.querySelector('tbody').onclick = e => { const tr = e.target.closest('tr'); if (!tr) return; const s = sum.sections[+tr.dataset.i]; if (s.x) goAddr(s.va); else openData(s.i); };
    for (const s of sum.sections) { if (closed) return; if (!s.fsize) continue; try { const r = await ask('entropy', { sec: s.i }); const td = p.querySelector('[data-e="' + s.i + '"]'); if (td) td.innerHTML = spark(r.v); } catch { } }
  }
  // ---------- Imports / Exports ----------
  function buildImp(p) {
    p.innerHTML = '<div class="hxe-bar"><button data-w="imports" class="on">Imports</button><button data-w="exports">Exports</button><button data-w="funcs">Functions</button><input class="q" placeholder="Filter" style="width:200px"><span class="chip cnt"></span></div><div class="lh" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>';
    let what = 'imports', q = ''; const hold = p.querySelector('.lh'), cnt = p.querySelector('.cnt'); let vl; let lastLib = '';
    const heads = { imports: 'Library / Function', exports: 'Export', funcs: 'Function' };
    const mkv = () => { hold.innerHTML = ''; vl = vlist(hold, { fetch: async (f, c) => { const r = await ask('list', { what, q, from: f, count: c }); cnt.textContent = r.total.toLocaleString() + ' entries'; vl.__total = r.total; return r.rows; }, render: (r, i) => what === 'imports' ? '<div class="hxe-r go" data-va="' + (r.va || 0) + '"><span style="width:200px;flex:none;color:#e5c07b;overflow:hidden">' + esc(r.lib) + '</span><span style="width:340px;flex:none;overflow:hidden" class="m">' + esc(r.name) + '</span><span class="a">' + (r.ordinal ? 'ordinal ' + r.ordinal : r.hint ? 'hint ' + r.hint : '') + '</span><span class="c">' + (r.ver ? esc(r.ver) + ' ' : '') + (r.va ? 'IAT ' + h8(r.va) : '') + '</span></div>' : what === 'exports' ? '<div class="hxe-r go" data-va="' + r.va + '"><span class="a">' + h8(r.va) + '</span><span style="width:380px;flex:none;overflow:hidden" class="m">' + esc(r.name) + '</span><span class="c">' + (r.ordinal ? 'ordinal ' + r.ordinal + ' ' : '') + (r.ver ? esc(r.ver) + ' ' : '') + (r.fwd ? 'forwarded to ' + esc(r.fwd) : '') + '</span></div>' : '<div class="hxe-r go" data-va="' + r.va + '"><span class="a">' + h8(r.va) + '</span><span class="m" style="width:380px;flex:none;overflow:hidden">' + esc(r.name) + '</span><span class="c">' + (r.size ? r.size + ' bytes' : '') + '</span></div>', onClick: e => { const r = e.target.closest('[data-va]'); if (!r) return; const va = +r.dataset.va; if (!va) { setStatus('This import is resolved when the program loads; it has no address in the file.'); return; } if (what === 'imports') { ask('va2sec', { va }).then(x => { if (x.sec >= 0) openData(x.sec, va); }); } else goAddr(va); } }); vl.setTotal(1e9 ? 0 : 0); ask('list', { what, q, from: 0, count: 1 }).then(r => { cnt.textContent = r.total.toLocaleString() + ' entries'; vl.setTotal(r.total); }); };
    p.querySelectorAll('button[data-w]').forEach(b => b.onclick = () => { what = b.dataset.w; p.querySelectorAll('button[data-w]').forEach(x => x.classList.toggle('on', x === b)); mkv(); });
    let t; p.querySelector('.q').oninput = e => { clearTimeout(t); t = setTimeout(() => { q = e.target.value; mkv(); }, 250); }; mkv();
  }
  // ---------- Headers ----------
  function buildHdr(p) {
    const tb = (t) => '<h3>' + esc(t.title) + '</h3><table><thead><tr>' + (t.cols || ['Field', 'Raw value', 'Meaning']).map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' + t.rows.map(r => '<tr>' + r.map((c, i) => '<td class="mono">' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    p.innerHTML = '<div class="scr"><h3>Summary</h3><table><tbody>' + sum.info.map(([k, v]) => '<tr><td><b>' + esc(k) + '</b></td><td>' + esc(v) + '</td></tr>').join('') + '</tbody></table>' + sum.headers.map(tb).join('') + '</div>';
  }
  // ---------- Resources ----------
  async function buildRes(p) {
    p.innerHTML = '<div class="hxe-st">Reading resources...</div>'; const r = await ask('resources'); const items = r.items;
    p.innerHTML = '<div class="scr"><table><thead><tr><th>Type</th><th>Name</th><th>Language</th><th>Size</th></tr></thead><tbody>' + items.map((x, i) => '<tr class="go" data-i="' + i + '"><td>' + esc(x.path[0]) + '</td><td>' + esc(x.path[1] || '') + '</td><td>' + esc(x.path[2] || '') + '</td><td>' + x.size + '</td></tr>').join('') + '</tbody></table><pre class="rt"></pre><div class="chip" style="margin:8px 10px">Click MANIFEST or VERSION to read it. Icons and images are not previewed in this version.</div></div>';
    p.querySelector('tbody').onclick = async e => { const tr = e.target.closest('tr'); if (!tr) return; const it = items[+tr.dataset.i]; const pre = p.querySelector('.rt'); if (it.type === 'MANIFEST' || it.type === 'VERSION') { const t = await ask('restext', { item: it }); pre.textContent = t.text || '(empty)'; } else pre.textContent = it.type + ' resource, ' + it.size + ' bytes.'; };
  }
  // ---------- Archive members ----------
  function buildMembers(p) {
    p.innerHTML = '<div class="hxe-bar"><span class="chip mc"></span><span class="chip ms"></span></div><div class="mh" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>'; const hold = p.querySelector('.mh'), mc = p.querySelector('.mc'); hold.classList.add('hxw');
    let vl; const fmt = d => d ? new Date(d * 1000).toISOString().slice(0, 10) : '';
    vl = vlist(hold, { head: '<span style="width:360px;flex:none">Name</span><span style="width:90px;flex:none">Size</span><span style="width:90px;flex:none">Date</span><span style="width:110px;flex:none">Type</span><span>Details</span>', fetch: async (f, c) => { const r = await ask('members', { from: f, count: c }); if (r.total !== vl.n && r.total) { vl.setTotal(r.total); } mc.textContent = r.total.toLocaleString() + ' members' + (r.done ? '' : ' (indexing...)'); return r.rows; }, render: r => '<div class="hxe-r go" data-i="' + r.i + '"><span style="width:360px;flex:none;overflow:hidden" class="m">' + esc(r.name) + '</span><span style="width:90px;flex:none">' + r.size + '</span><span style="width:90px;flex:none">' + fmt(r.date) + '</span><span style="width:110px;flex:none">' + esc(r.kind) + '</span><span class="c">' + esc(r.detail) + '</span></div>', onClick: async e => { const r = e.target.closest('[data-i]'); if (!r) return; try { setStatus('Opening member...'); const x = await ask('openMember', { i: +r.dataset.i }); sum = x.sum; shown.clear(); build(); } catch (er) { setStatus(er.message); } } });
    vl.setTotal(1); const lis = m => { if (m.t === 'progress' && m.what === 'members') { vl.setTotal(m.n || 1); mc.textContent = m.n.toLocaleString() + ' members' + (m.done ? '' : ' (indexing...)'); prog.style.width = m.done ? '0' : '50%'; } }; listeners.add(lis);
    ask('members', { from: 0, count: 1 }).then(r => vl.setTotal(Math.max(1, r.total)));
  }
  function buildAsyms(p) {
    p.innerHTML = '<div class="hxe-bar"><span class="chip sc"></span></div><div class="mh" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>'; const hold = p.querySelector('.mh'); let vl;
    vl = vlist(hold, { head: '<span style="width:420px;flex:none">Symbol</span><span>Defined in member</span>', fetch: async (f, c) => { const r = await ask('archsyms', { from: f, count: c }); if (r.total !== vl.n) vl.setTotal(Math.max(1, r.total)); p.querySelector('.sc').textContent = r.total.toLocaleString() + ' symbols'; return r.rows; }, render: r => '<div class="hxe-r go" data-i="' + r.member + '"><span style="width:420px;flex:none;overflow:hidden" class="m">' + esc(r.display || r.name) + '</span><span class="c">' + (r.display && r.display !== r.name ? 'raw ' + esc(r.name) + '   ' : '') + esc(r.memberName) + (r.note ? '   ; ' + esc(r.note) : '') + '</span></div>', onClick: async e => { const r = e.target.closest('[data-i]'); if (!r || +r.dataset.i < 0) return; const x = await ask('openMember', { i: +r.dataset.i }); sum = x.sum; shown.clear(); build(); } });
    ask('archsyms', { from: 0, count: 1 }).then(r => vl.setTotal(Math.max(1, r.total)));
  }
  // ---------- Save helpers (also used by the Save As dialog) ----------
  async function saveHex(secIdx, name) { if (secIdx == null) secIdx = api.curSec != null ? api.curSec : -1; setStatus('Saving hex dump...'); const parts = []; const s = secIdx >= 0 ? sum.sections[secIdx] : null; const tot = s ? Math.ceil(s.fsize / 16) : Math.ceil(sum.size / 16); const cap = Math.min(tot, 8e6); for (let f = 0; f < cap; f += 4096) { const r = s ? await ask('hex', { sec: secIdx, from: f, rows: Math.min(4096, cap - f) }) : await ask('hexFile', { from: f, rows: Math.min(4096, cap - f) }); parts.push(r.rows.map(x => (s ? x.a : x.o).toString(16).padStart(8, '0') + '  ' + x.h + ' ' + x.t + '\n').join('')); }
    const blob = new Blob(parts, { type: 'text/plain' }); dl(blob, name || (file.name + (s ? '.' + (s.name || 'section').replace(/[^\w.-]/g, '_') : '') + '.hex.txt')); setStatus('Hex dump saved.' + (tot > cap ? ' Only the first 128 MB of hex rows were included.' : '')); }
  function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
  const api = {
    sum: () => sum, ask, saveHex, cleanup, goAddr, open,
    // Streams an objdump-style listing. Calls sink(text) per chunk; returns {cancelled,total}. Used by Save As.
    async listing(sink, onProgress, secIdx) { let cancelled = false; const lis = m => { if (m.t === 'listHead' || m.t === 'listChunk') { sink(m.text); if (m.pct != null && onProgress) onProgress(m.pct, m.secName); } }; listeners.add(lis); api._cancel = () => { cancelled = true; worker.postMessage({ id: 0, t: 'cancel' }); }; try { const r = await ask('listing', { sec: secIdx }); return { cancelled: !!r.cancelled, total: r.total }; } finally { listeners.delete(lis); } },
    cancel() { api._cancel && api._cancel(); },
  };
  root.__hmpExe = api; container.__hmpExe = api;
  await open({ arch: choice.arch, base: choice.base != null ? parseInt(choice.base, 16) : undefined });
  const fn = () => cleanup(); fn.api = api; return fn;
}
