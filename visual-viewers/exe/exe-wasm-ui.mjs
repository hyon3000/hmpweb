// HMP WebAssembly viewer: tabs, windowed lists and the Hex | Code split view (MIT). Built by exe-view.mjs for
// WebAssembly files. Text is always set with textContent. Every list is windowed: rows come from the worker in pages.
const CSS = `
.wsm-kv{display:grid;grid-template-columns:max-content 1fr;gap:3px 14px;padding:8px 10px;max-width:980px}
.wsm-kv b{color:#9fb3cf;font-weight:600}
.wsm-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 8px;background:#242d3b}
.wsm-note{padding:5px 10px;color:#f0c674;font-size:12px}.wsm-bad{color:#e06c75}
.wsm-r{display:flex;gap:12px;align-items:center;white-space:pre;overflow:hidden;font:12.5px/20px ui-monospace,Consolas,monospace;height:20px;padding:0 8px}
.wsm-r.h{color:#9fb3cf;background:#1d2633;position:sticky;top:0;z-index:2}
.wsm-r.go{cursor:pointer}.wsm-r.go:hover{background:#1f2a3a}.wsm-r.sel{background:#2a3d5c}
.wsm-c{flex:none;overflow:hidden;text-overflow:ellipsis}
.wsm-lnk{color:#e5c07b;text-decoration:underline;cursor:pointer;flex:none}
.wsm-n{color:#7ec0ee;font-weight:600}.wsm-i{color:#d19a66}.wsm-m{color:#8793a7;font-style:italic}
.wsm-hx .b{display:inline-block;width:22px;text-align:center;cursor:pointer}.wsm-hx .b.hl{background:#3d6fb0;color:#fff}
.wsm-hx .o{color:#8793a7;width:84px;flex:none}.wsm-hx .t{color:#9fb3a0;overflow:hidden}
.wsm-sec{flex:1;min-height:0;display:flex;flex-direction:column}
.wsm-scroll{overflow:auto;padding-bottom:12px}
.wsm-scroll h3{margin:12px 10px 6px;font-size:13px;color:#9fb3cf}
.wsm-kvrow{display:flex;gap:10px;padding:2px 10px;font:12.5px/1.5 ui-monospace,Consolas,monospace}
.wsm-kvrow span:first-child{color:#9fb3cf;min-width:220px}
`;
let cssDone = false;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const hx = (n) => '0x' + Math.floor(n).toString(16).padStart(8, '0');
const sizeStr = n => n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' bytes';
const num = n => Number(n).toLocaleString('en-US');
const ROWH = 20, MAXH = 8e6;
// Windowed list. fetch(first, count) -> rows; render(row, index) -> element. dispose() stops observing.
function vlist(host, { fetch, render, head, fail }) {
  host.textContent = '';
  if (head) { const h = el('div', 'wsm-r h'); for (const [t, w] of head) { const c = el('span', 'wsm-c', t); if (w) c.style.width = w; h.append(c); } host.append(h); }
  const vs = el('div', 'hxe-vs'), sp = el('div'), rows = el('div', 'rows'); vs.append(sp, rows); host.append(vs);
  let n = 0, seq = 0, dead = false;
  const vis = () => Math.max(10, Math.ceil(vs.clientHeight / ROWH) + 2);
  const scaled = () => n * ROWH > MAXH;
  const sizeSp = () => { sp.style.height = Math.max(2, Math.min(n * ROWH, MAXH) + ROWH * 2) + 'px'; };
  const firstRow = () => { if (!scaled()) return Math.floor(vs.scrollTop / ROWH); const mx = Math.max(1, vs.scrollHeight - vs.clientHeight); return Math.floor(vs.scrollTop / mx * Math.max(0, n - vis())); };
  async function refresh() {
    if (dead) return; const my = ++seq; const f = firstRow(); const cnt = Math.min(vis(), Math.max(0, n - f));
    if (cnt <= 0) { rows.textContent = ''; return; }
    let data; try { data = await fetch(f, cnt); } catch (e) { if (fail && my === seq) fail(e); return; }
    if (dead || my !== seq) return;
    rows.style.transform = 'translateY(' + (scaled() ? vs.scrollTop : f * ROWH) + 'px)';
    rows.replaceChildren(...data.map((r, i) => render(r, f + i)));
  }
  let raf = 0; const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); }); };
  vs.addEventListener('scroll', onScroll);
  const ro = new ResizeObserver(() => refresh()); ro.observe(vs);
  return {
    vs, refresh, get n() { return n; },
    setTotal(t) { n = t; sizeSp(); refresh(); },
    goto(i) { i = Math.max(0, Math.min(n - 1, i)); vs.scrollTop = scaled() ? i / Math.max(1, n - vis()) * Math.max(1, vs.scrollHeight - vs.clientHeight) : i * ROWH; refresh(); },
    dispose() { dead = true; ro.disconnect(); vs.removeEventListener('scroll', onScroll); },
  };
}
function filterBox(placeholder, onChange) {
  const inp = el('input'); inp.placeholder = placeholder; inp.style.width = '220px'; inp.setAttribute('aria-label', placeholder);
  let t = 0; inp.oninput = () => { clearTimeout(t); t = setTimeout(() => onChange(inp.value.trim()), 300); };
  return inp;
}
const cell = (text, w) => { const c = el('span', 'wsm-c', text); if (w) c.style.width = w; return c; };
function renderHexRow(r, sel) {
  const w = el('div', 'hxe-r hxh wsm-hx');
  const o = el('span', 'o', r.o.toString(16).padStart(8, '0')); const b = el('span', 'h');
  for (const h of (r.h || '').trim().split(/\s+/)) { if (!h) continue; const off = r.o + b.childNodes.length; const c = el('span', 'b', h); c.dataset.o = String(off); if (sel && off >= sel[0] && off < sel[0] + sel[1]) c.classList.add('hl'); b.append(c); }
  w.append(o, b, el('span', 't', r.t));
  return w;
}

export function buildWasm(ctx, sum) {
  if (!cssDone) { const st = document.createElement('style'); st.textContent = CSS; document.head.append(st); cssDone = true; }
  const { sumEl, barEl, tabsEl, body, setStatus, ask } = ctx;
  const closed = () => ctx.isClosed();
  sumEl.textContent = ''; barEl.textContent = ''; barEl.style.display = 'none'; tabsEl.textContent = ''; body.textContent = '';
  const add = (k, v) => { const s = el('span'); s.append(el('b', null, k), document.createTextNode(v)); sumEl.append(s); };
  add('Format', 'WebAssembly module'); add('Size', sizeStr(sum.size)); add('Sections', String(sum.sections.length));
  const req = (op, o = {}) => ask('wasm', { op, ...o });
  const stat = m => setStatus(m);
  const panes = {}, builders = {}, tabBtn = {};
  let curFn = -1, codeInfo = null, codeVl = null, hexVl = null, selRange = null, splitOn = true, fnHist = [], fnHistAt = -1;
  let hexHost = null, codeInfoEl = null, codeInput = null, splitWrap = null, splitDiv = null;
  const lists = {}; // one live list per pane, disposed when replaced
  const swap = (key, fn) => { if (lists[key]) lists[key].dispose(); const l = fn(); lists[key] = l; return l; };

  const TABS = [['module', 'Module'], ['types', 'Types'], ['ie', 'Imports / Exports'], ['funcs', 'Functions'], ['code', 'Code'], ['data', 'Data / Elements'], ['misc', 'Globals / Tables / Memories / Tags']];
  function show(k) {
    for (const [key] of TABS) { panes[key].classList.toggle('on', key === k); tabBtn[key].classList.toggle('on', key === k); }
    if (!panes[k].dataset.built) { panes[k].dataset.built = '1'; builders[k](panes[k]); }
  }
  for (const [k, t] of TABS) {
    const b = el('button', null, t); b.dataset.tab = k; b.onclick = () => show(k); tabsEl.append(b); tabBtn[k] = b;
    const p = el('div', 'hxe-pane'); body.append(p); panes[k] = p;
  }
  const fail = (box) => (e) => { box.prepend(el('div', 'wsm-note wsm-bad', e.message || 'This part of the file could not be read.')); };

  // ----- Module -----
  builders.module = async (p) => {
    const holder = el('div', 'wsm-scroll'); p.append(holder);
    holder.append(el('div', 'hxe-st', 'Reading the module header...'));
    let info; try { info = await req('info'); } catch (e) { holder.textContent = ''; holder.append(el('div', 'wsm-note wsm-bad', e.message)); return; }
    if (closed()) return;
    holder.textContent = '';
    if (info.damaged) holder.append(el('div', 'wsm-note wsm-bad', info.damaged));
    if (info.warn) holder.append(el('div', 'wsm-note', info.warn));
    const kv = el('div', 'wsm-kv'); const c = info.counts || {};
    const row = (k, v) => kv.append(el('b', null, k), el('span', null, v));
    row('Version', String(info.version));
    row('File size', sizeStr(info.size));
    row('Sections', num(info.nSecs));
    row('Functions defined', num(c.function || 0));
    row('Types', num(c.type || 0));
    row('Imports', num(c.import || 0));
    row('Exports', num(c.export || 0));
    row('Start function', info.start ? 'function ' + info.start.fi : 'none');
    row('Data segments', num(c.data || 0) + (info.dataCount != null ? ' (data count section says ' + num(info.dataCount) + ')' : ''));
    row('Element segments', num(c.element || 0));
    row('Globals', num(c.global || 0));
    row('Tables', info.tables.length ? info.tables.map(t => t.rt + ' ' + (t.l.max != null ? 'min ' + t.l.min + ', max ' + t.l.max : 'min ' + t.l.min)).join('; ') + (c.table > info.tables.length ? ' (+ more)' : '') : num(c.table || 0));
    row('Memories', info.mems.length ? info.mems.map(m => 'min ' + m.min + ' pages' + (m.max != null ? ', max ' + m.max + ' pages' : ', no max') + (m.i64 ? ', 64-bit' : '') + (m.shared ? ', shared' : '') + ' (page = 64 KB)').join('; ') : 'none');
    row('Tags', num(c.tag || 0));
    row('64-bit memory', info.mem64 ? 'yes' : 'no');
    const nm = el('span', null, info.hasNames ? 'name section present (not counted yet)' : 'no name section');
    kv.append(el('b', null, 'Names'), nm);
    if (info.hasNames) { const cb = el('button', null, 'Count names'); cb.onclick = async () => { try { const r = await req('names'); nm.textContent = (r.mod ? 'module "' + r.mod + '", ' : '') + num(r.counts.fn) + ' function names, ' + num(r.counts.ln) + ' local names, ' + num(r.counts.gl) + ' global names'; cb.remove(); } catch (e) { nm.textContent = e.message; } }; kv.append(el('span'), cb); }
    holder.append(kv);
    holder.append(el('h3', null, 'Sections'));
    const secBox = el('div', 'wsm-sec'); secBox.style.height = '260px'; secBox.style.flex = 'none'; holder.append(secBox);
    swap('module', () => vlist(secBox, { head: [['#', '48px'], ['Id', '44px'], ['Name', '300px'], ['Offset', '110px'], ['Size', '120px'], ['Note', '']],
      fetch: async (f, n) => (await req('secs', { from: f, count: n })).rows,
      render: r => { const w = el('div', 'wsm-r'); w.append(cell(String(r.i), '48px'), cell(String(r.id), '44px'), cell(r.name, '300px'), cell(hx(r.off), '110px'), cell(sizeStr(r.size), '120px'), cell(r.cut ? 'cut short' : (r.known ? '' : 'unknown section id'))); return w; },
      fail: fail(holder) })).setTotal(info.nSecs);
    holder.append(el('h3', null, 'Custom sections'));
    if (!info.customs.length) holder.append(el('div', 'wsm-kvrow', 'No custom sections.'));
    for (const cs of info.customs) {
      const head = el('div', 'wsm-kvrow'); head.append(el('span', null, cs.name || '(no name)'), el('span', null, sizeStr(cs.size))); holder.append(head);
      if (cs.detail) { for (const [k, v] of cs.detail) { const r = el('div', 'wsm-kvrow'); r.style.paddingLeft = '28px'; r.append(el('span', null, k), el('span', null, v)); holder.append(r); } }
      else {
        const r = el('div', 'wsm-kvrow'); r.style.paddingLeft = '28px'; r.append(el('span', null, 'Not summarised (large or unknown). First 256 bytes:')); holder.append(r);
        const hb = el('div', 'wsm-hx'); hb.style.maxHeight = '180px'; hb.style.overflow = 'auto'; hb.style.padding = '0 10px 6px'; holder.append(hb);
        hexPreview(hb, cs.off || 0, 256).catch(() => { });
      }
    }
    stat(info.damaged || info.warn || 'Opened as a WebAssembly module with ' + num(info.nSecs) + ' sections. The module is never run.');
  };
  async function hexPreview(host, off, n) {
    const r = await ask('hexFile', { from: Math.floor(off / 16), rows: Math.ceil(n / 16) + 1 });
    host.textContent = '';
    for (const x of r.rows) { if (x.o >= off + n) break; const line = renderHexRow(x, [off, n]); host.append(line); }
  }

  // ----- Types -----
  builders.types = (p) => {
    const box = el('div', 'wsm-sec'); p.append(box);
    swap('types', () => vlist(box, { head: [['#', '90px'], ['Kind', '90px'], ['Signature / definition', '']],
      fetch: async (f, n) => { const r = await req('types', { from: f, count: n }); if (r.damaged) stat(r.damaged); if (r.total !== lists.types.n) lists.types.setTotal(r.total); return r.rows; },
      render: r => { const w = el('div', 'wsm-r'); w.append(cell(String(r.i), '90px'), cell(r.kind, '90px'), cell(r.text)); return w; },
      fail: fail(p) })).setTotal(0);
    req('types', { from: 0, count: 1 }).then(r => lists.types.setTotal(r.total)).catch(fail(p));
  };

  // ----- Imports / Exports -----
  builders.ie = (p) => {
    const bar = el('div', 'wsm-bar'); p.append(bar);
    const bi = el('button', 'on', 'Imports'), be = el('button', null, 'Exports'), cnt = el('span', 'chip');
    let what = 'imports', filter = '';
    const box = el('div', 'wsm-sec'); p.append(box);
    const setCount = t => { cnt.textContent = t; };
    const fresh = () => {
      const heads = what === 'imports' ? [['#', '70px'], ['Module', '200px'], ['Name', '300px'], ['Kind', '70px'], ['Type / limits', '']] : [['#', '70px'], ['Name', '300px'], ['Kind', '70px'], ['Type / index', '']];
      const l = swap('ie', () => vlist(box, { head: heads,
        fetch: async (f, n) => { const r = await req(what, { q: filter, from: f, count: n }); setCount(num(r.total) + ' entries' + (filter ? ' matching' : '')); if (r.total !== l.n) l.setTotal(r.total); return r.rows; },
        render: r => {
          const w = el('div', 'wsm-r' + (r.fi >= 0 ? ' go' : ''));
          w.append(cell(String(r.i), '70px'));
          if (what === 'imports') w.append(cell(r.mod, '200px'), cell(r.name, '300px'), cell(r.kind, '70px'), cell(r.text));
          else w.append(cell(r.name, '300px'), cell(r.kind, '70px'), cell(r.kind === 'func' ? r.text + ' (function ' + r.idx + ')' : 'index ' + r.idx));
          if (r.fi >= 0) w.onclick = () => openCode(r.fi);
          return w;
        }, fail: fail(box) }));
      req(what, { q: filter, from: 0, count: 1 }).then(r => { setCount(num(r.total) + ' entries' + (filter ? ' matching' : '')); l.setTotal(r.total); }).catch(fail(box));
    };
    const q = filterBox('Filter by name', v => { filter = v; fresh(); });
    bar.append(bi, be, q, cnt);
    bi.onclick = () => { if (what !== 'imports') { what = 'imports'; bi.classList.add('on'); be.classList.remove('on'); fresh(); } };
    be.onclick = () => { if (what !== 'exports') { what = 'exports'; be.classList.add('on'); bi.classList.remove('on'); fresh(); } };
    fresh();
  };

  // ----- Functions -----
  builders.funcs = (p) => {
    const bar = el('div', 'wsm-bar'); p.append(bar); const cnt = el('span', 'chip'); let filter = '';
    const box = el('div', 'wsm-sec'); p.append(box);
    let capNote = null;
    const reload = async () => {
      const r = await req('funcs', { q: filter, from: 0, count: 1 });
      cnt.textContent = num(r.total) + ' functions' + (filter ? ' matching' : '');
      if (r.capped && !capNote) { capNote = el('div', 'wsm-note', 'This module has more than 1,000,000 functions. Only the first 1,000,000 are listed.'); p.insertBefore(capNote, box); }
      lists.funcs.setTotal(r.total);
    };
    swap('funcs', () => vlist(box, { head: [['#', '90px'], ['Name', '360px'], ['Type', '340px'], ['Body', '110px'], ['Locals', '']],
      fetch: async (f, n) => { const r = await req('funcs', { q: filter, from: f, count: n }); if (r.total !== lists.funcs.n) { cnt.textContent = num(r.total) + ' functions' + (filter ? ' matching' : ''); lists.funcs.setTotal(r.total); } return r.rows; },
      render: r => { const w = el('div', 'wsm-r go' + (r.fi === curFn ? ' sel' : '')); w.append(cell(String(r.fi), '90px'), cell(r.name, '360px'), cell(r.sig, '340px'), cell(r.imported ? 'imported' : sizeStr(r.size), '110px'), cell(r.imported ? '' : (r.nloc == null ? '?' : String(r.nloc)))); w.onclick = () => openCode(r.fi); return w; },
      fail: fail(box) }));
    const q = filterBox('Search function names', v => { filter = v; reload().catch(fail(box)); });
    bar.append(q, cnt);
    reload().catch(fail(box));
  };

  // ----- Code: Hex | Code split -----
  function openCode(fi) {
    if (fi !== curFn) { if (fnHistAt < fnHist.length - 1) fnHist.length = fnHistAt + 1; fnHist.push(fi); fnHistAt = fnHist.length - 1; }
    show('code'); loadFn(fi);
  }
  builders.code = (p) => {
    const bar = el('div', 'wsm-bar'); p.append(bar);
    const back = el('button', null, 'Back'), fwd = el('button', null, 'Forward');
    codeInput = el('input'); codeInput.placeholder = 'Function number or name'; codeInput.style.width = '200px'; codeInput.setAttribute('aria-label', 'Function number or name');
    const go = el('button', null, 'Go');
    const at = el('input'); at.placeholder = 'File offset (hex)'; at.style.width = '130px'; at.setAttribute('aria-label', 'File offset in hex');
    const atGo = el('button', null, 'Go to offset');
    const sp = el('button', splitOn ? 'on' : null, 'Hex | Code split'); sp.title = 'Show the raw bytes next to the decoded instructions';
    bar.append(back, fwd, codeInput, go, at, atGo, sp);
    sp.onclick = () => { splitOn = !splitOn; sp.classList.toggle('on', splitOn); applySplit(); };
    back.onclick = () => { if (fnHistAt > 0) { fnHistAt--; loadFn(fnHist[fnHistAt]); } };
    fwd.onclick = () => { if (fnHistAt < fnHist.length - 1) { fnHistAt++; loadFn(fnHist[fnHistAt]); } };
    const pick = async () => {
      const v = codeInput.value.trim(); if (!v) return;
      if (/^\d+$/.test(v)) return openCode(+v);
      const r = await req('funcs', { q: v, from: 0, count: 1 }).catch(() => null);
      if (r && r.rows && r.rows.length) openCode(r.rows[0].fi); else stat('No function matches "' + v + '".');
    };
    go.onclick = pick; codeInput.onkeydown = e => { if (e.key === 'Enter') pick(); };
    atGo.onclick = async () => {
      const v = at.value.trim().replace(/^0x/i, '');
      if (!/^[0-9a-f]+$/i.test(v) || !codeInfo) { stat('Type a hexadecimal file offset inside the function.'); return; }
      const r = await req('findpos', { fi: curFn, pos: parseInt(v, 16) }).catch(() => ({ i: -1 }));
      if (r.i >= 0) codeVl.goto(r.i); else stat('That offset is not inside this function body.');
    };
    codeInfoEl = el('div', 'hxe-st'); codeInfoEl.style.whiteSpace = 'pre-wrap'; p.append(codeInfoEl);
    splitWrap = el('div', 'wsm-cols'); splitWrap.style.cssText = 'flex:1;min-height:0;display:flex;align-items:stretch;gap:0'; p.append(splitWrap);
    hexHost = el('div', 'wsm-sec'); hexHost.style.cssText = 'width:44%;flex:none;min-height:0;display:flex;flex-direction:column';
    splitDiv = el('div', 'hxe-div'); splitDiv.style.cssText = 'flex:none;width:6px;cursor:col-resize;background:#2f3b50';
    const codeCol = el('div', 'wsm-sec'); codeCol.style.cssText = 'flex:1;min-width:0;min-height:0;display:flex;flex-direction:column';
    splitWrap.append(hexHost, splitDiv, codeCol);
    codeVl = swap('code', () => vlist(codeCol, { head: [['Offset', '84px'], ['Size', '40px'], ['Instruction', '380px'], ['Comment / link', '']],
      fetch: async (f, n) => { const fi = curFn; const r = await req('code', { fi, from: f, count: n }); if (fi !== curFn) return []; if (r.total !== codeVl.n) codeVl.setTotal(r.total); return r.rows; },
      render: (r) => renderCodeRow(r), fail: fail(codeCol) }));
    // divider drag: resize the hex column
    splitDiv.onpointerdown = e => { splitDiv.setPointerCapture(e.pointerId); splitDiv.dataset.drag = '1'; };
    splitDiv.onpointermove = e => { if (splitDiv.dataset.drag !== '1') return; const r = splitWrap.getBoundingClientRect(); hexHost.style.width = Math.max(120, Math.min(r.width - 150, e.clientX - r.left)) + 'px'; };
    splitDiv.onpointerup = () => { splitDiv.dataset.drag = ''; };
    applySplit();
    if (curFn < 0) codeInfoEl.textContent = 'Choose a function on the Functions tab, or type its number above.';
    else loadFn(curFn);
  };
  function applySplit() {
    if (!hexHost) return;
    hexHost.style.display = splitOn ? 'flex' : 'none'; splitDiv.style.display = splitOn ? '' : 'none';
    if (splitOn && codeInfo && !codeInfo.imported && !hexVl) buildHex();
  }
  function renderCodeRow(r) {
    const w = el('div', 'wsm-r' + (selRange && r.p === selRange[0] ? ' sel' : '') + (r.bad ? ' wsm-bad' : ''));
    const ins = el('span', 'wsm-c'); ins.style.cssText = 'width:380px;flex:none;overflow:hidden';
    ins.style.paddingLeft = (r.ind * 14) + 'px';
    ins.append(el('span', 'wsm-n', r.name));
    if (r.imm) { ins.append(document.createTextNode(' ')); ins.append(el('span', 'wsm-i', r.imm)); }
    const cmt = el('span', 'wsm-c'); cmt.style.cssText = 'flex:1;min-width:0;overflow:hidden';
    if (r.links && r.links.length) {
      r.links.forEach((l, k) => {
        if (k) cmt.append(document.createTextNode(' '));
        if (l.fn != null) { const a = el('span', 'wsm-lnk', l.t); a.title = 'Open function ' + l.fn; a.onclick = e => { e.stopPropagation(); openCode(l.fn); }; cmt.append(a); }
        else { const a = el('span', 'wsm-lnk', '-> ' + l.t); a.title = 'Go to this branch target'; a.onclick = e => { e.stopPropagation(); jumpPos(l.pc); }; cmt.append(a); }
      });
    } else if (r.cmt) cmt.append(el('span', 'wsm-m', r.cmt));
    w.append(cell(hx(r.p), '84px'), cell(r.n ? String(r.n) : '', '40px'), ins, cmt);
    w.onclick = () => { selRange = [r.p, r.n || 1]; for (const x of codeVl.vs.querySelectorAll('.sel')) x.classList.remove('sel'); w.classList.add('sel'); if (hexVl && codeInfo) hexVl.goto(Math.floor(r.p / 16) - Math.floor(codeInfo.bodyPos / 16)); if (hexVl) hexVl.refresh(); };
    return w;
  }
  function jumpPos(pc) { req('findpos', { fi: curFn, pos: pc }).then(r => { if (r.i >= 0) codeVl.goto(r.i); }).catch(() => { }); }
  async function loadFn(fi) {
    if (fi < 0) return; curFn = fi; selRange = null;
    if (codeInput) codeInput.value = String(fi);
    if (codeInfoEl) codeInfoEl.textContent = 'Decoding function ' + fi + '...';
    let r; try { r = await req('code', { fi, from: 0, count: 1 }); } catch (e) { if (codeInfoEl) codeInfoEl.textContent = e.message; return; }
    if (fi !== curFn || closed()) return;
    codeInfo = r;
    if (r.imported) { if (codeInfoEl) codeInfoEl.textContent = 'Function ' + fi + ' (' + r.name + ') ' + r.sig + '. ' + r.text; codeVl.setTotal(0); if (hexVl) { hexVl.dispose(); hexVl = null; } if (hexHost) hexHost.textContent = ''; return; }
    const locals = r.locals.length ? r.locals.join(', ') : 'none';
    if (codeInfoEl) codeInfoEl.textContent = 'Function ' + fi + ': ' + r.name + '   ' + r.sig + (r.bodySize ? '   body at ' + hx(r.bodyPos) + ', ' + sizeStr(r.bodySize) + ', ' : '   ') + num(r.total) + ' instructions, locals: ' + locals + (r.err ? '   [' + r.err + ']' : '');
    codeVl.setTotal(r.total);
    if (hexVl) { hexVl.dispose(); hexVl = null; }
    applySplit();
    stat(r.err ? r.err : 'Function ' + fi + ' decoded: ' + num(r.total) + ' instructions.');
  }
  function buildHex() {
    if (hexVl) { hexVl.dispose(); hexVl = null; }
    if (hexHost) hexHost.textContent = '';
    if (!codeInfo || codeInfo.imported || !codeInfo.bodySize) return; // missing or imported: nothing to show in bytes
    const base = Math.floor(codeInfo.bodyPos / 16); const total = Math.max(1, Math.ceil((codeInfo.bodyPos + codeInfo.bodySize) / 16) - base);
    hexVl = vlist(hexHost, { head: [['File offset', '84px'], ['Bytes', '380px'], ['Text', '']],
      fetch: async (f, n) => (await ask('hexFile', { from: base + f, rows: n })).rows,
      render: r => renderHexRow(r, selRange), fail: fail(hexHost) });
    hexVl.setTotal(total);
    hexVl.vs.addEventListener('click', async e => {
      const b = e.target.closest('.b[data-o]'); if (!b || !codeInfo) return;
      const r = await req('findpos', { fi: curFn, pos: +b.dataset.o }).catch(() => ({ i: -1 }));
      if (r.i >= 0) codeVl.goto(r.i);
    });
  }

  // ----- Data / Elements -----
  builders.data = (p) => {
    const bar = el('div', 'wsm-bar'); p.append(bar);
    const bd = el('button', 'on', 'Data segments'), be = el('button', null, 'Element segments'), cnt = el('span', 'chip');
    bar.append(bd, be, cnt);
    const box = el('div', 'wsm-sec'); p.append(box);
    const dbox = el('div', 'wsm-sec'); dbox.style.cssText = 'flex:0 0 260px;min-height:0;display:flex;flex-direction:column;border-top:1px solid #2f3b50';
    p.append(dbox);
    let what = 'data';
    const fresh = () => {
      dbox.textContent = '';
      const isData = what === 'data';
      const heads = isData ? [['#', '60px'], ['Mode', '80px'], ['Memory', '70px'], ['Offset', '260px'], ['Size', '110px'], ['Preview', '']] : [['#', '60px'], ['Mode', '90px'], ['Table', '70px'], ['Offset', '260px'], ['Type', '90px'], ['Items', '']];
      const l = swap('data', () => vlist(box, { head: heads,
        fetch: async (f, n) => { const r = await req('glist', { what: isData ? 'data' : 'elems', from: f, count: n }); cnt.textContent = num(r.total) + (isData ? ' data segments' : ' element segments'); if (r.total !== l.n) l.setTotal(r.total); return r.rows; },
        render: r => {
          const w = el('div', 'wsm-r go');
          if (isData) { const pv = r.preview ? (r.preview.text != null ? '"' + r.preview.text.slice(0, 80) + '"' : r.preview.hex) : ''; w.append(cell(String(r.i), '60px'), cell(r.mode, '80px'), cell(String(r.mem), '70px'), cell(r.off || '(none)', '260px'), cell(sizeStr(r.size), '110px'), cell(pv)); w.onclick = () => showSeg(r); }
          else w.append(cell(String(r.i), '60px'), cell(r.mode, '90px'), cell(String(r.table), '70px'), cell(r.off || '(none)', '260px'), cell(r.rt, '90px'), cell(num(r.count) + ' items: ' + (r.items || []).join(', ')));
          return w;
        }, fail: fail(box) }));
      req('glist', { what: isData ? 'data' : 'elems', from: 0, count: 1 }).then(r => l.setTotal(r.total)).catch(fail(box));
    };
    const showSeg = async (r) => {
      dbox.textContent = '';
      dbox.append(el('div', 'hxe-st', 'Data segment ' + r.i + ': ' + sizeStr(r.size) + ' at file offset ' + hx(r.at) + (r.mode === 'passive' ? ' (passive)' : ' (memory ' + r.mem + ', offset ' + r.off + ')')));
      if (!r.size) return;
      const shown = Math.min(r.size, 4 << 20); const base = Math.floor(r.at / 16); const total = Math.ceil((r.at + shown) / 16) - base;
      const sel = [r.at, shown];
      const hv = vlist(dbox, { head: [['File offset', '84px'], ['Bytes', '380px'], ['Text', '']], fetch: async (f, n) => (await ask('hexFile', { from: base + f, rows: n })).rows, render: x => renderHexRow(x, sel), fail: fail(dbox) });
      hv.setTotal(total);
      if (r.size > shown) dbox.prepend(el('div', 'wsm-note', 'Showing the first 4 MB of this segment.'));
    };
    bd.onclick = () => { if (what !== 'data') { what = 'data'; bd.classList.add('on'); be.classList.remove('on'); fresh(); } };
    be.onclick = () => { if (what !== 'elems') { what = 'elems'; be.classList.add('on'); bd.classList.remove('on'); fresh(); } };
    fresh();
  };

  // ----- Globals / Tables / Memories / Tags -----
  builders.misc = (p) => {
    const bar = el('div', 'wsm-bar'); p.append(bar); const cnt = el('span', 'chip');
    const kinds = [['globals', 'Globals'], ['tables', 'Tables'], ['memories', 'Memories'], ['tags', 'Tags']]; const btns = {};
    let what = 'globals';
    const box = el('div', 'wsm-sec'); p.append(box);
    const fresh = () => {
      const l = swap('misc', () => vlist(box, { head: [['#', '70px'], ['Defined in / import', '260px'], ['Type / limits / initial value', '']],
        fetch: async (f, n) => { const r = await req('glist', { what, from: f, count: n }); cnt.textContent = num(r.total) + ' ' + what; if (r.total !== l.n) l.setTotal(r.total); return r.rows; },
        render: r => { const w = el('div', 'wsm-r'); w.append(cell(String(r.i), '70px'), cell(r.src, '260px'), cell(r.text)); return w; }, fail: fail(box) }));
      req('glist', { what, from: 0, count: 1 }).then(r => { cnt.textContent = num(r.total) + ' ' + what; l.setTotal(r.total); }).catch(fail(box));
    };
    for (const [k, t] of kinds) { const b = el('button', k === what ? 'on' : null, t); b.onclick = () => { what = k; for (const [kk] of kinds) btns[kk].classList.toggle('on', kk === k); fresh(); }; btns[k] = b; bar.append(b); }
    bar.append(cnt);
    fresh();
  };
  show('module');
}
