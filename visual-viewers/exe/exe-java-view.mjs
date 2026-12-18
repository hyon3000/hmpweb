// HMP Java class viewer (MIT). Shows a .class file read-only: class summary, constant pool, fields and methods,
// bytecode listing (javap -c style, with a Hex | Code split) and attributes. The file is never run.
const CSS = `
.jx-kv{border-collapse:collapse;margin:4px 0}.jx-kv td{padding:3px 10px;border-bottom:1px solid #263041;vertical-align:top}
.jx-kv td:first-child{color:#9fb3cf;width:190px;white-space:nowrap}
.jx-note{padding:6px 10px;background:#2a2433;color:#e5c07b;font-size:12.5px}
.jx-h{color:#e6c07b;font-weight:600;background:#182130}.jx-h .t{cursor:pointer;color:#7aa7e0}
.jx-ins .a{width:62px;flex:none;color:#8793a7;text-align:right}.jx-ins .ln{width:46px;flex:none;color:#6f7d93}
.jx-ins .m{width:112px;flex:none;color:#7ec0ee;font-weight:600}.jx-ins .ops{flex:none;min-width:200px;white-space:pre}
.jx-ins .c{color:#7fb98a;white-space:pre}.hxe-r.sel{background:#2a3d5c}
.jx-link{color:#e5c07b;cursor:pointer;text-decoration:underline;margin-right:6px}
.jx-x{color:#c678dd}.jx-n{color:#9fb0c6}.jx-det{padding:8px 10px;background:#1a2230;border-bottom:1px solid #2f3b50;font-size:12.5px;line-height:1.55}
.jx-det button{margin:4px 6px 0 0}.jx-chip{display:inline-block;background:#2b3648;border-radius:10px;padding:0 7px;margin-right:4px;font-size:11px}
`;
let cssDone = false;
const TABS = [['class', 'Class'], ['cp', 'Constant pool'], ['members', 'Fields and methods'], ['code', 'Code'], ['attrs', 'Attributes']];
const plural = (n, w, pl) => n + ' ' + (n === 1 ? w : (pl || w + 's'));

export function mountJavaUi(ctx) {
  const { root, sum, ask, setStatus, sumEl, barEl, tabsEl, body, vlist, makeHexPane, esc, sizeStr, listeners, cleanup } = ctx;
  if (!cssDone) { const st = document.createElement('style'); st.textContent = CSS; document.head.append(st); cssDone = true; }
  const panes = {}, tabBtn = {}, built = {}; let cur = 'class';
  let cpVl = null, cpTotal = 0, cpQ = '', memVl = null, memKind = 'method', memQ = '', attrVl = null, attrScope = 'class', attrMode = 'attrs';
  let codeVl = null, hexApi = null, split = false, hexHost = null, hexDiv = null, splitBtn = null, pendingGoto = null, selKey = null;
  const hist = [], fwd = [];
  let selMember = null; // { kind, i }
  const tool = (el, tab) => { el.dataset.jt = tab; barEl.append(el); return el; };
  const btn = (label, fn, title, tab) => { const b = document.createElement('button'); b.textContent = label; if (title) b.title = title; b.onclick = fn; return tool(b, tab); };
  const input = (ph, tab, fn) => { const i = document.createElement('input'); i.placeholder = ph; i.style.width = '200px'; i.setAttribute('aria-label', ph); let t; i.oninput = () => { clearTimeout(t); t = setTimeout(() => fn(i.value), 300); }; return tool(i, tab); };

  // ---- summary bar ----
  sumEl.innerHTML = '';
  const add = (k, v) => { const s = document.createElement('span'); s.innerHTML = '<b>' + esc(k) + '</b>' + esc(v); sumEl.append(s); };
  for (const [k, v] of (sum.info || [])) add(k, v);
  add('Size', sizeStr(sum.size));
  barEl.innerHTML = ''; tabsEl.innerHTML = ''; body.innerHTML = '';

  // ---- toolbar (items show only on their tab) ----
  splitBtn = btn('Hex | Code split', () => toggleSplit(), 'Show the raw class file bytes next to the bytecode', 'code');
  btn('Back', () => navHist(-1), 'Alt+Left', 'code'); btn('Forward', () => navHist(1), 'Alt+Right', 'code');
  btn('Collapse all', () => foldAll(false), 'Fold every method', 'code'); btn('Expand all', () => foldAll(true), 'Open every method', 'code');
  input('Filter by text or #number', 'cp', v => { cpQ = v.trim(); if (cpVl) { cpVl.setTotal(1); refreshCp(); } });
  input('Filter by name or descriptor', 'members', v => { memQ = v.trim(); if (memVl) { memVl.setTotal(1); memVl.refresh(); } });
  btn('Fields', () => switchMem('field'), 'Show fields', 'members'); btn('Methods', () => switchMem('method'), 'Show methods', 'members');
  const scopeSel = document.createElement('select'); scopeSel.setAttribute('aria-label', 'Attribute owner'); scopeSel.innerHTML = '<option value="class">Class</option><option value="method">Selected method</option><option value="field">Selected field</option>';
  scopeSel.onchange = () => { attrScope = scopeSel.value; renderAttrs(); }; tool(scopeSel, 'attrs');
  btn('Attributes', () => { attrMode = 'attrs'; renderAttrs(); }, 'Raw attribute list', 'attrs');
  btn('BootstrapMethods', () => { attrMode = 'bsm'; renderAttrs(); }, 'Bootstrap methods used by invokedynamic', 'attrs');

  // ---- tabs ----
  for (const [k, t] of TABS) {
    const b = document.createElement('button'); b.textContent = t; b.dataset.tab = k; b.onclick = () => showTab(k); tabsEl.append(b); tabBtn[k] = b;
    const p = document.createElement('div'); p.className = 'hxe-pane'; body.append(p); panes[k] = p;
  }
  root.addEventListener('keydown', e => { if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); navHist(-1); } else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); navHist(1); } });
  root.tabIndex = 0;
  const BUILD = { class: buildClass, cp: buildCp, members: buildMembers, code: buildCode, attrs: renderAttrs };
  function showTab(k) {
    cur = k; for (const [t, b] of Object.entries(tabBtn)) b.classList.toggle('on', t === k);
    for (const p in panes) panes[p].classList.toggle('on', p === k);
    barEl.querySelectorAll('[data-jt]').forEach(el => { el.style.display = el.dataset.jt === k ? '' : 'none'; });
    if (!built[k]) { built[k] = true; Promise.resolve(BUILD[k]()).catch(e => setStatus('This part could not be shown: ' + e.message)); }
  }
  const listOf = (arr, n) => (arr && arr.length ? arr.join(', ') : '(none)') + (n > (arr || []).length ? ' ... and ' + (n - arr.length) + ' more' : '');

  // ---- Class tab ----
  async function buildClass() {
    const p = panes.class; p.innerHTML = '<div class="scr" style="padding:8px 10px">Reading the class header...</div>';
    const r = await ask('jclass'); const I = r.info;
    const rows = [
      ['Version', I.version + ' (' + I.release + ')' + (I.preview ? ', preview features enabled' : '')],
      ['Access flags', (I.flags || []).join(' ') || '(none)'],
      ['This class', I.thisName || '(unknown)'], ['Superclass', I.superName || '(none)'],
      ['Interfaces', listOf(I.ifaces, I.nIfaces)], ['Source file', I.sourceFile || '(not recorded)'], ['Signature', I.signature || '(none)'],
      ['Deprecated', I.deprecated ? 'Yes' : 'No'], ['Synthetic', I.synthetic ? 'Yes' : 'No'], ['Enclosing method', I.enclosing || '(none)'],
      ['Nest host', I.nest || '(none)'], ['Nest members', plural(I.nestMembersN, 'class', 'classes') + (I.nestMembersN ? ': ' + listOf(I.nestMembers, I.nestMembersN) : '')],
      ['Permitted subclasses', plural(I.permittedN, 'class', 'classes') + (I.permittedN ? ': ' + listOf(I.permitted, I.permittedN) : '')],
      ['Record components', plural(I.recordN, 'component', 'components') + (I.recordN ? ': ' + I.record.map(x => x.type + ' ' + x.name).join(', ') : '')],
      ['Module', I.module ? I.module.name + ' ' + I.module.version + ' (' + I.module.requires + ' requires, ' + I.module.exports + ' exports, ' + I.module.opens + ' opens, ' + I.module.uses + ' uses, ' + I.module.provides + ' provides)' : '(not a module)'],
      ['Annotations', plural(I.annotationsN, 'annotation') + (I.annotations.length ? ': ' + I.annotations.join(' ') : '')],
      ['Bootstrap methods', String(I.bootstrapN)], ['Constant pool', plural(Math.max(0, I.cpCount - 1), 'entry', 'entries')],
      ['Fields and methods', plural(I.nFields, 'field') + ', ' + plural(I.nMethods, 'method')],
    ];
    let html = (I.damage ? '<div class="jx-note">' + esc(I.damage) + '</div>' : '') + '<div class="scr"><table class="jx-kv"><tbody>' + rows.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</tbody></table>';
    if (I.inner && I.inner.length) html += '<h3>Inner classes (' + I.innerN + ')</h3><table><thead><tr><th>Inner class</th><th>Outer class</th><th>Simple name</th><th>Flags</th></tr></thead><tbody>' + I.inner.map(x => '<tr><td>' + esc(x.inner) + '</td><td>' + esc(x.outer) + '</td><td>' + esc(x.name) + '</td><td>' + esc(x.flags) + '</td></tr>').join('') + '</tbody></table>';
    html += '</div>';
    p.innerHTML = html;
    if (I.damage) setStatus(I.damage); else setStatus('Class file opened. Use the tabs to see the constant pool, members and bytecode.');
  }

  // ---- Constant pool tab ----
  function buildCp() {
    const p = panes.cp; p.innerHTML = '<div class="hxe-bar" style="padding:0"></div><div class="cph" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>';
    const hold = p.querySelector('.cph');
    cpVl = vlist(hold, {
      head: '<span style="width:80px;flex:none">Index</span><span style="width:170px;flex:none">Tag</span><span style="flex:1;overflow:hidden">Resolved value</span><span style="width:230px;flex:none">References</span>',
      fetch: async (f, c) => { const r = await ask('jcp', { from: f, count: c, q: cpQ }); if (r.total !== cpTotal || cpVl.n !== r.total) { cpTotal = r.total; cpVl.setTotal(Math.max(1, r.total)); } return r.rows; },
      render: r => r ? '<div class="hxe-r"><span style="width:80px;flex:none;color:#8793a7">#' + r.i + '</span><span style="width:170px;flex:none;color:#9fb3cf">' + esc(r.tname) + '</span><span style="flex:1;overflow:hidden;white-space:pre">' + esc(r.text) + '</span><span style="width:230px;flex:none">' + (r.refs || []).map(x => '<a class="jx-link" data-cpjump="' + x + '">#' + x + '</a>').join('') + '</span></div>' : '',
      onClick: e => { const a = e.target.closest('[data-cpjump]'); if (a) jumpCp(+a.dataset.cpjump); },
    });
    refreshCp();
  }
  async function refreshCp() { if (!cpVl) return; const r = await ask('jcp', { from: 0, count: 0, q: cpQ }); cpTotal = r.total; cpVl.setTotal(Math.max(1, r.total)); }
  async function jumpCp(i) {
    if (cpQ) { cpQ = ''; const inp = barEl.querySelector('input[placeholder="Filter by text or #number"]'); if (inp) inp.value = ''; }
    showTab('cp'); const r = await ask('jcp', { from: 0, count: 0, q: '' }); cpTotal = r.total; cpVl.setTotal(Math.max(1, r.total)); cpVl.goto(Math.max(0, i - 1), true);
  }

  // ---- Fields and methods ----
  function buildMembers() {
    const p = panes.members; p.innerHTML = '<div class="jx-det" style="display:none"></div><div class="mh" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>';
    const hold = p.querySelector('.mh');
    memVl = vlist(hold, {
      head: '<span style="width:560px;flex:none">Declaration</span><span style="width:170px;flex:none">Flags</span><span>Details</span>',
      fetch: async (f, c) => { const r = await ask('jmem', { kind: memKind, from: f, count: c, q: memQ }); if (memVl.n !== r.total) memVl.setTotal(Math.max(1, r.total)); return r.rows; },
      render: r => '<div class="hxe-r go" data-i="' + r.i + '" title="' + esc(r.desc) + '"><span style="width:560px;flex:none;overflow:hidden;white-space:pre">' + esc(r.decl) + '</span><span style="width:170px;flex:none;color:#9fb3cf">' + esc(r.flags || '(none)') + '</span><span>' + (memKind === 'method' ? (r.hasCode ? esc(r.codeLen + ' bytes of code') : 'no code (abstract or native)') : esc(plural(r.attrs, 'attribute'))) + '</span></div>',
      onClick: async e => { const row = e.target.closest('[data-i]'); if (!row) return; selMember = { kind: memKind, i: +row.dataset.i }; await showDetail(); },
    });
    memVl.setTotal(1); memVl.refresh();
    ask('jmem', { kind: memKind, from: 0, count: 0, q: '' }).then(r => memVl.setTotal(Math.max(1, r.total)));
  }
  function switchMem(kind) { memKind = kind; selMember = null; const d = panes.members.querySelector('.jx-det'); if (d) d.style.display = 'none'; memVl.setTotal(1); ask('jmem', { kind, from: 0, count: 0, q: memQ }).then(r => memVl.setTotal(Math.max(1, r.total))); }
  async function showDetail() {
    const box = panes.members.querySelector('.jx-det'); if (!box || !selMember) return;
    const r = await ask('jmethod', { kind: selMember.kind, i: selMember.i }); const d = r.det; box.style.display = 'block'; box.innerHTML = '';
    const t = document.createElement('div'); t.innerHTML = '<b>' + esc(d.row.decl) + '</b> ' + (d.row.flags ? '<span class="jx-chip">' + esc(d.row.flags) + '</span>' : ''); box.append(t);
    const desc = document.createElement('div'); desc.innerHTML = 'Descriptor: <span title="The raw JVM descriptor">' + esc(d.row.desc) + '</span>'; box.append(desc);
    if (d.code) { const c = document.createElement('div'); c.innerHTML = 'Code: ' + esc(d.code.codeLen + ' bytes, ' + d.code.ins + ' instructions, max_stack ' + d.code.stack + ', max_locals ' + d.code.locals + ', ' + d.code.ex + ' exception handler(s), ' + d.code.lnt + ' line entries, ' + d.code.lvt + ' local variable entries' + (d.code.smt ? ', ' + d.code.smt.total + ' stack map frames' : '')) + (d.code.note ? '<br><span style="color:#e5c07b">' + esc(d.code.note) + '</span>' : ''); box.append(c); }
    const at = document.createElement('div'); at.textContent = 'Attributes (' + d.attrsN + '): ' + (d.attrs.map(a => a.name + ' (' + a.len + ' bytes)').join(', ') || 'none') ; box.append(at);
    if (selMember.kind === 'method' && d.code) box.append(mkBtn('Show bytecode', () => openMethod(selMember.i)));
    box.append(mkBtn('Show attributes', () => { attrScope = selMember.kind; scopeSel.value = attrScope; showTab('attrs'); renderAttrs(); }));
    setStatus('Selected: ' + d.row.decl);
  }
  const mkBtn = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; return b; };

  // ---- Code tab: fold list of methods, expandable, with Hex | Code split ----
  async function buildCode() {
    const p = panes.code;
    p.innerHTML = '<div class="hxe-split"><div class="hxe-hexcol" style="display:none"></div><div class="hxe-div" style="display:none"></div><div class="hxe-codecol" style="flex:1;min-height:0;display:flex;flex-direction:column"></div></div>';
    hexHost = p.querySelector('.hxe-hexcol'); hexDiv = p.querySelector('.hxe-div'); const codecol = p.querySelector('.hxe-codecol');
    const lis = m => { if (m.t === 'progress' && m.what === 'jcount') setStatus('Preparing the bytecode listing: ' + Math.round(m.pct * 100) + '%'); };
    listeners.add(lis);
    let total = 1;
    try { const c = await ask('jcount'); total = c.total; } finally { listeners.delete(lis); }
    codeVl = vlist(codecol, {
      cls: 'jx-code', head: '',
      fetch: async (f, c) => { const r = await ask('jrows', { from: f, count: c }); if (codeVl && codeVl.n !== r.total) codeVl.setTotal(Math.max(1, r.total)); return r.rows; },
      render: r => codeRowHtml(r),
      onClick: codeClick,
    });
    codeVl.setTotal(Math.max(1, total));
    if (pendingGoto) { codeVl.setTotal(Math.max(1, pendingGoto.total)); codeVl.goto(pendingGoto.row, false); pendingGoto = null; }
    else if (sum.warn) setStatus(sum.warn);
    else setStatus(total > 0 ? 'Bytecode listing ready. Click a method to open it.' : 'This class has no methods.');
  }
  function codeRowHtml(r) {
    const sel = selKey && r.k === 'i' && r.m === selKey.m && r.pc === selKey.pc ? ' sel' : '';
    if (r.k === 'h') return '<div class="hxe-r jx-h" data-open="' + r.open + '"><span class="t" data-fold="' + r.m + '" style="width:18px;flex:none">' + (r.open ? '▼' : '▶') + '</span><span style="white-space:pre">' + esc(r.t) + '</span>' + (r.s ? '<span class="c" style="margin-left:14px;color:#7fb98a">; ' + esc(r.s) + '</span>' : '') + '</div>';
    if (r.k === 'i') {
      const ops = r.segs.map(s => typeof s === 'string' ? esc(s) : s.g != null ? '<a data-jgo="1" data-m="' + r.m + '" data-pc="' + s.g + '">' + s.g + '</a>' : '<a data-cp="' + s.cp + '">#' + s.cp + '</a>').join('');
      return '<div class="hxe-r jx-ins' + sel + '" data-off="' + r.off + '" data-n="' + r.n + '" data-m="' + r.m + '" data-pc="' + r.pc + '"><span class="a">' + r.pc + ':</span><span class="ln">' + (r.line >= 0 ? 'L' + r.line : '') + '</span><span class="m">' + esc(r.mn) + '</span><span class="ops">' + ops + '</span>' + (r.c ? '<span class="c">// ' + esc(r.c) + '</span>' : '') + '</div>';
    }
    if (r.k === 'x') return '<div class="hxe-r jx-x"><span>' + esc(r.t) + '  <a class="jx-link" data-jgo="1" data-m="' + r.m + '" data-pc="' + r.go + '">go to handler</a></span></div>';
    if (r.k === 'n') return '<div class="hxe-r jx-n"><span>' + esc(r.t) + '</span></div>';
    return '<div class="hxe-r"></div>';
  }
  async function codeClick(e) {
    const f = e.target.closest('[data-fold]');
    if (f) { const m = +f.dataset.fold; const row = f.closest('[data-open]'); const on = !(row && row.dataset.open === '1'); const r = await ask('jfold', { m, on: on ? 1 : 0 }); codeVl.setTotal(Math.max(1, r.total)); codeVl.goto(r.row, false); return; }
    const g = e.target.closest('[data-jgo]');
    if (g) { const r = await ask('jgo', { m: +g.dataset.m, pc: +g.dataset.pc }); if (r.row >= 0) { codeVl.setTotal(Math.max(1, r.total)); pushHist(); codeVl.goto(r.row, true); selKey = { m: +g.dataset.m, pc: +g.dataset.pc }; codeVl.refresh(); } return; }
    const c = e.target.closest('[data-cp]');
    if (c) { jumpCp(+c.dataset.cp); return; }
    const ins = e.target.closest('.jx-ins');
    if (ins) { selKey = { m: +ins.dataset.m, pc: +ins.dataset.pc }; codeVl.refresh(); if (hexApi && split) hexApi.show(+ins.dataset.off, +ins.dataset.n || 1, false); }
  }
  function pushHist() { if (codeVl) { hist.push(codeVl.first); fwd.length = 0; } }
  function navHist(d) {
    if (!codeVl) return;
    if (d < 0 && hist.length) { fwd.push(codeVl.first); codeVl.goto(hist.pop(), true); }
    else if (d > 0 && fwd.length) { hist.push(codeVl.first); codeVl.goto(fwd.pop(), true); }
    showTab('code');
  }
  async function foldAll(open) { showTab('code'); if (!codeVl) return; const r = await ask('jfold', { all: open ? 1 : 0 }); codeVl.setTotal(Math.max(1, r.total)); codeVl.goto(0, false); setStatus(open ? 'Every method is open. Click a triangle to fold one.' : 'Every method is folded. Click a triangle to open one.'); }
  async function openMethod(m) {
    showTab('code');
    const r = await ask('jfold', { m, on: 1 });
    if (codeVl) { pushHist(); codeVl.setTotal(Math.max(1, r.total)); codeVl.goto(r.row, false); codeVl.refresh(); }
    else pendingGoto = { row: r.row, total: r.total };
  }
  function toggleSplit() {
    split = !split; splitBtn.classList.toggle('on', split);
    if (!hexHost) return;
    hexHost.style.display = hexDiv.style.display = split ? 'flex' : 'none';
    if (split) ensureHex();
  }
  function ensureHex() {
    if (!hexApi) { hexApi = makeHexPane(hexHost); hexApi.onPick = pickHex; }
    return hexApi;
  }
  async function pickHex(off) {
    const r = await ask('jlocate', { off });
    if (r.kind === 'insn') { codeVl.setTotal(Math.max(1, r.total)); pushHist(); codeVl.goto(r.row, true); selKey = { m: r.m, pc: r.pc }; codeVl.refresh(); }
    else if (r.kind === 'cp') jumpCp(r.i);
    else setStatus(r.text || 'That byte is not part of a method body.');
  }
  function showBytes(off, n) {
    showTab('code');
    if (!split) { split = true; splitBtn.classList.add('on'); }
    if (hexHost) { hexHost.style.display = hexDiv.style.display = 'flex'; ensureHex().show(off, Math.max(1, Math.min(n, 4096)), false); }
  }

  // ---- Attributes tab (class, selected method or selected field; BootstrapMethods) ----
  function renderAttrs() {
    showTab('attrs');
    const p = panes.attrs; p.innerHTML = '<div class="hxe-st jx-scope"></div><div class="ah" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>';
    const sel = selMember && attrScope !== 'class' ? selMember.i : -1;
    p.querySelector('.jx-scope').textContent = attrMode === 'bsm' ? 'BootstrapMethods of this class (used by invokedynamic)' : 'Attributes of: ' + (attrScope === 'class' ? 'this class' : sel < 0 ? 'nothing selected (choose a ' + attrScope + ' in Fields and methods)' : (attrScope + ' ' + selMember.i));
    if (attrScope !== 'class' && sel < 0) { attrVl = null; return; }
    const isBsm = attrMode === 'bsm';
    attrVl = vlist(p.querySelector('.ah'), {
      head: isBsm ? '<span style="width:80px;flex:none">Index</span><span style="width:480px;flex:none">Handle</span><span>Arguments</span>' : '<span style="width:300px;flex:none">Name</span><span style="width:110px;flex:none">Length</span><span style="width:120px;flex:none">Offset</span><span>Summary</span>',
      fetch: async (f, c) => { const r = await ask(isBsm ? 'jbsm' : 'jattrs', isBsm ? { from: f, count: c } : { scope: attrScope, i: sel, from: f, count: c }); if (attrVl && attrVl.n !== r.total) attrVl.setTotal(Math.max(1, r.total)); return r.rows; },
      render: r => isBsm ? '<div class="hxe-r"><span style="width:80px;flex:none">#' + r.i + '</span><span style="width:480px;flex:none;overflow:hidden">' + esc(r.handle) + '</span><span style="white-space:pre;overflow:hidden">' + esc(r.args.join(' , ')) + (r.nargs > r.args.length ? ' ...' : '') + '</span></div>' : '<div class="hxe-r go" data-off="' + r.off + '" data-len="' + (r.len + 6) + '"><span style="width:300px;flex:none">' + esc(r.name) + '</span><span style="width:110px;flex:none">' + r.len + '</span><span style="width:120px;flex:none;color:#8793a7">' + r.off.toString(16).padStart(8, '0') + '</span><span>' + esc(r.sum || '') + '  <a class="jx-link" data-show="1">show bytes</a></span></div>',
      onClick: e => { const row = e.target.closest('[data-off]'); if (row) showBytes(+row.dataset.off, +row.dataset.len); },
    });
    attrVl.setTotal(1); attrVl.refresh();
    const first = isBsm ? ask('jbsm', { from: 0, count: 0 }) : ask('jattrs', { scope: attrScope, i: sel, from: 0, count: 0 });
    first.then(r => { if (attrVl) attrVl.setTotal(Math.max(1, r.total)); }).catch(() => { });
  }

  // Start on the class summary.
  showTab('class');
  return {
    get tab() { return cur; },
    openMethod, showBytes, jumpCp,
  };
}
