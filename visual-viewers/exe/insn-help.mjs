// HMP executable viewer: short hover hints for instruction rows (MIT, original text).
// Hovering an instruction shows its format and a one-line description in the hint line under the viewer's toolbar (makeHintLine).
// The data tables are lazy modules (insn-x86.mjs, insn-arm.mjs, ...): nothing is loaded until the first hover.

const RX_IMM = /^[-+]?(?:0x[0-9a-f]+|\d+|\d*\.\d+)$/i;
const RX_PTR = /^(byte|word|dword|qword|tbyte|mmword|xmmword|ymmword|zmmword|fword|oword)\s+ptr\b/;
const PTR_BITS = { byte: 8, word: 16, dword: 32, qword: 64, tbyte: 80, mmword: 64, xmmword: 128, ymmword: 256, zmmword: 512, fword: 48, oword: 128 };
const RX_VEC = /^(?:xmm|ymm|zmm|mm|st|k)\d*(?:\(\d\))?$/;
const RX_SEG = /^(?:es|cs|ss|ds|fs|gs)$/;
const RX_NAME = /^\$?[a-z][a-z0-9_.]*!?$/i;
const RX_TOKI = /^(?:#|imm|rel|off|label|lbl|addr)/i;
const PREFIX = {
  lock: 'LOCK: the memory access is atomic.',
  rep: 'REP: repeat while RCX is not zero.',
  repe: 'REPE: repeat while equal and RCX is not zero.', repz: 'REPE: repeat while equal and RCX is not zero.',
  repne: 'REPNE: repeat while not equal and RCX is not zero.', repnz: 'REPNE: repeat while not equal and RCX is not zero.',
  notrack: 'NOTRACK: this indirect branch is not checked by CET.',
  xacquire: 'XACQUIRE: hardware lock elision hint.', xrelease: 'XRELEASE: hardware lock elision hint.',
  bnd: 'BND: legacy MPX prefix, no effect on current CPUs.',
};
const SILENT = new Set(['data16', 'data32', 'addr32', 'cs', 'ds', 'es', 'ss', 'fs', 'gs']);
// x86 general-purpose register names -> width in bits (used only for x86 operand sizes)
const GPR = new Map();
(function () {
  const add = (list, bits) => list.forEach(n => GPR.set(n, bits));
  add(['al', 'cl', 'dl', 'bl', 'ah', 'ch', 'dh', 'bh', 'spl', 'bpl', 'sil', 'dil'], 8);
  add(['ax', 'cx', 'dx', 'bx', 'sp', 'bp', 'si', 'di'], 16);
  add(['eax', 'ecx', 'edx', 'ebx', 'esp', 'ebp', 'esi', 'edi', 'eip'], 32);
  add(['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi', 'rip'], 64);
  for (let i = 8; i < 16; i++) { GPR.set('r' + i + 'b', 8); GPR.set('r' + i + 'w', 16); GPR.set('r' + i + 'd', 32); GPR.set('r' + i, 64); }
})();

// Split on commas that are not inside [], {} or ().
function splitTop(s) {
  s = s.trim(); if (!s) return [];
  const out = []; let d = 0, st = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 91 || c === 123 || c === 40) d++;
    else if (c === 93 || c === 125 || c === 41) d--;
    else if (c === 44 && d === 0) { out.push(s.slice(st, i).trim()); st = i + 1; }
  }
  out.push(s.slice(st).trim());
  return out;
}

// Parse one data set: "names|forms|description|flags" per line.
function parseSet(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    if (!line || line.charCodeAt(0) === 35) continue; // '#' comment
    const p = line.split('|');
    const ent = { f: p[1] ? p[1].split(';').map(x => splitTop(x)) : [], d: p[2] || '', g: p[3] || '' };
    for (const n of p[0].split(',')) {
      const k = n.trim(); if (!k) continue;
      const arr = map.get(k); if (arr) arr.push(ent); else map.set(k, [ent]);
    }
  }
  return map;
}

// archKey (from exe-core ARCH) -> [data set key, module path]
export function setFor(arch) {
  if (!arch) return null;
  if (arch.startsWith('x86_')) return ['x86', './insn-x86.mjs?v=3a716a79'];
  if (arch === 'arm' || arch === 'thumb') return ['arm', './insn-arm.mjs?v=1a2af282'];
  if (arch === 'aarch64') return ['a64', './insn-a64.mjs?v=1b67236f'];
  if (arch.startsWith('riscv')) return ['riscv', './insn-riscv.mjs?v=e52cf8c9'];
  if (arch.startsWith('mips')) return ['mips', './insn-mips.mjs?v=eba0c450'];
  if (arch.startsWith('ppc')) return ['ppc', './insn-mips.mjs?v=eba0c450'];
  if (arch.startsWith('pic')) return ['pic', './insn-mcu.mjs?v=e6847951'];
  if (arch === 'avr' || arch === 'i8051' || arch === 'z80' || arch === 'm6502') return [arch === 'i8051' ? '8051' : arch === 'm6502' ? '6502' : arch, './insn-mcu.mjs?v=e6847951'];
  return null;
}

const indexes = new Map(); // set key -> { map, fallback, cache }
const loading = new Map();
// Loads the table for an arch once. Resolves to the index, or null for unknown arches.
export function ensureSet(arch) {
  const s = setFor(arch); if (!s) return Promise.resolve(null);
  const key = s[0];
  if (indexes.has(key)) return Promise.resolve(indexes.get(key));
  if (!loading.has(key)) loading.set(key, import(s[1]).then(m => {
    const idx = { map: parseSet(m.sets[key] || ''), fallback: m.fallback, cache: new Map(), sized: key === 'x86' };
    indexes.set(key, idx); loading.delete(key); return idx;
  }, e => { loading.delete(key); throw e; }));
  return loading.get(key);
}

// Operand classification: k = g (x86 GPR), m (memory), i (immediate or address), x (vector/x87/mask),
// sr (segment), L (register list), r (other register-like name), n (anything else).
function memBits(t) { const m = RX_PTR.exec(t); return m ? PTR_BITS[m[1]] : 0; }
function classify(t, sized) {
  if (!t) return { k: 'n', b: 0, t };
  if (t.charCodeAt(0) === 123) return { k: 'L', b: 0, t };
  if (t.charCodeAt(0) === 35 || RX_IMM.test(t)) return { k: 'i', b: 0, t };
  if (t.indexOf('[') >= 0 || (t.indexOf('(') > 0 && t.endsWith(')')) || (sized && /^[a-z]+:/.test(t)) || (!sized && t.charCodeAt(0) === 64)) return { k: 'm', b: memBits(t), t };
  if (sized) {
    const g = GPR.get(t); if (g) return { k: 'g', b: g, t };
    if (RX_VEC.test(t)) return { k: 'x', b: 0, t };
    if (RX_SEG.test(t)) return { k: 'sr', b: 0, t };
    return { k: 'n', b: 0, t };
  }
  if (!sized && /^a$/i.test(t)) return { k: 'A', b: 0, t };   // 8-bit accumulator (8051, Z80): only a literal 'a' form takes it
  if (!sized && /^(?:0x)?[0-9a-f]+\.[0-7]$/i.test(t)) return { k: 'b', b: 0, t };   // bit address such as 0x22.2 (8051)
  return { k: RX_NAME.test(t) ? 'r' : 'n', b: 0, t };
}
// Form token kind (same vocabulary as classify, plus rm = register or memory).
function tokKind(t, sized) {
  if (RX_TOKI.test(t)) return 'i';
  if (!sized) {
    if (t.charCodeAt(0) === 91 || t.indexOf('(') > 0 || t.charCodeAt(0) === 64) return 'm';
    if (t.charCodeAt(0) === 123) return 'L';
    if (/^a$/.test(t)) return 'A';
    if (/^\/?bit$/.test(t)) return 'b';
    return t && RX_NAME.test(t) ? 'r' : 'n';
  }
  if (t.indexOf('/m') > 0) return 'rm';
  if (t === '1' || GPR.has(t)) return t === '1' ? 'i' : 'g';
  if (t === 'm' || /^m\d/.test(t)) return 'm';
  if (t === 'r' || /^r\d/.test(t)) return 'g';
  if (RX_VEC.test(t)) return 'x';
  if (t === 'sreg') return 'sr';
  return 'n';
}
function compat(tk, ok) {
  if (ok === 'n' || tk === 'n') return true;
  switch (tk) {
    case 'i': return ok === 'i';
    case 'rm': return ok === 'g' || ok === 'm' || ok === 'x' || ok === 'r';
    case 'g': return ok === 'g' || ok === 'r';
    case 'r': return ok === 'r' || ok === 'g' || ok === 'x' || ok === 'A';
    case 'A': return ok === 'A';
    case 'b': return ok === 'b';
    default: return tk === ok;
  }
}
function pick(list, ops, sized) {
  let first = null;
  for (const e of list) for (const f of e.f) {
    if (f.length !== ops.length) continue;
    if (!first) first = { e, f };
    let ok = true;
    for (let i = 0; i < f.length && ok; i++) ok = (f[i] !== '1' || ops[i].t === '1') && compat(tokKind(f[i], sized), ops[i].k);
    if (ok) return { e, f };
  }
  if (first) return first;
  return { e: list[0], f: null };
}
// Operand text for x86: the form token decides the shape, the real operand decides the size.
function renderTok(tok, op, gbits) {
  if (!op) return tok;
  if (/^(?:imm|rel)/.test(tok) || GPR.has(tok) || tok === '1' || tok === 'cl' || !/^(?:r|m|xmm|ymm|zmm|mm|st|k|sreg)/.test(tok)) return tok;
  const digits = (tok.match(/\d+/) || [''])[0];
  if (op.k === 'm') return 'm' + (digits || op.b || (tok.indexOf('/') > 0 ? gbits : '') || '');
  if (op.k === 'g') return 'r' + (digits || op.b);
  if (op.k === 'x') return op.t.match(/^[a-z]+/)[0];
  if (op.k === 'sr') return 'sreg';
  return op.t;
}

function notesFor(words) {
  const notes = [];
  while (words.length > 1 && (PREFIX[words[0]] || SILENT.has(words[0]) || words[0].startsWith('rex'))) {
    const w = words.shift(); if (PREFIX[w]) notes.push(PREFIX[w]);
  }
  return notes;
}

// Text for one instruction: "FORMAT  ·  description  ·  Flags: ...". mnem/ops are the displayed strings.
export function describe(idx, mnemRaw, opsRaw, strict) {
  const ck = mnemRaw + '\u0001' + opsRaw + (strict ? '\u0002' : '');
  let hit = idx.cache.get(ck); if (hit !== undefined) return hit;
  const sized = idx.sized;
  const words = mnemRaw.trim().toLowerCase().split(/\s+/);
  const notes = sized ? notesFor(words) : [];
  const mnem = words[0] || '';
  const opsText = opsRaw.replace(/\s*→.*$/, '').trim();   // drop the viewer's "-> 0x..." helper text
  const ops = splitTop(opsText).map(t => classify(t, sized));
  const look = n => idx.map.get(n);
  let list = idx.map.get(mnem);
  const att = sized && opsText.indexOf('%') >= 0;   // AT&T syntax: size suffixes (movl, retq); movq with GPRs is integer MOV
  if (att) notes.push('AT&T order: operands are reversed (source first, destination last).');
  if (sized && /[bwlq]$/.test(mnem) && (!list || (att && !/xmm|ymm|zmm|mm/.test(opsText)))) { const b = look(mnem.slice(0, -1)); if (b && (!list || att)) list = b; }
  if (!list && idx.fallback) { const fb = idx.fallback(mnem, look); if (fb) list = [fb]; }
  if (!list && strict) return null;
  if (!list) list = [{ f: [], d: 'Instruction ' + mnem + '. No short description is available yet.', g: '' }];
  if (list.length > 1 && !ops.length) list = [list.find(e => !e.f.length) || list[0]];
  let head = mnem.toUpperCase();
  if (ops.length) {
    const sel = pick(list, ops, sized);
    let gbits = 0; for (const o of ops) if (o.k === 'g' && o.b > gbits) gbits = o.b;
    if (sel.f && sel.f.length === ops.length) {
      head += ' ' + (sized ? sel.f.map((t, i) => renderTok(t, ops[i], gbits)).join(', ') : sel.f.map(t => t.replace(/,/g, ', ')).join(', '));
    } else if (sized) {
      head += ' ' + ops.map(o => renderTok(o.k === 'm' ? 'm' : o.k === 'g' ? 'r' : o.k === 'x' ? 'xmm' : o.k === 'sr' ? 'sreg' : o.k === 'i' ? 'imm' : o.t, o, gbits)).join(', ');
    } else head += ' ' + opsText;
    const e = sel.e;
    return finish(idx, ck, head, e, notes);
  }
  return finish(idx, ck, head, list[0], notes);
}
function finish(idx, ck, head, e, notes) {
  let txt = head + '  ·  ' + (e.d || 'No description.');
  for (const n of notes) txt += '  ·  ' + n;
  if (e.g) txt += '  ·  Flags: ' + e.g;
  if (idx.cache.size > 4000) idx.cache.clear();
  idx.cache.set(ck, txt);
  return txt;
}

// Row adapter for the assembly code viewer: one source line. Only lines whose operands look like x86 are hinted.
const X86_HINT = /%|\bptr\b|\[|\b(?:[re]?(?:ax|bx|cx|dx|si|di|bp|sp)|r(?:[89]|1[0-5])[dwb]?|[abcd][lhx]|[sd]il|[bs]pl|xmm\d+|ymm\d+|zmm\d+|k[0-7])\b/i;
export function codeRowParts(row) {
  const el = row.lastElementChild || row;
  // leave out the 'callers' chip (an inline button, not code)
  let raw = el.textContent;
  if (el.childNodes) { raw = ''; for (const n of el.childNodes) if (!(n.classList && n.classList.contains('asm-chip'))) raw += n.textContent; }
  let s = raw.replace(/^\s*[;#].*$/, '').replace(/\s[;#].*$/, '').trim();
  s = s.replace(/^[A-Za-z_.$?@][\w.$?@]*:\s*/, '');
  const m = /^([A-Za-z][A-Za-z0-9_]*(?:\.[a-z]+)?)(?:\s+(.*))?$/.exec(s); if (!m) return null;
  const ops = (m[2] || '').trim();
  if (ops && !X86_HINT.test(ops) && !(/^(?:call|jmp|j[a-z]+|loop[a-z]*)$/i.test(m[1]) && /^[\w.@$]+$/.test(ops))) return null;
  return [m[1], ops];
}

// Row adapter for the executable viewer: instruction rows carry .m (mnemonic) inside .ins.
export function exeRowParts(row) {
  const m = row.querySelector('.m'); if (!m) return null;
  const ins = row.querySelector('.ins');
  return [m.textContent, ins ? ins.textContent.slice(m.textContent.length) : ''];
}

// Idle text of the hint line (shown when no instruction is hovered).
const HINT_IDLE = 'Hover an instruction to see what it does.';
let hintCss = false;
// The dedicated hint line that sits directly under a viewer's toolbar: one line of fixed height (two lines at <= 600 px),
// textContent only, so showing or clearing a hint never changes the height of the toolbar or the list.
export function makeHintLine() {
  if (!hintCss) {
    hintCss = true;
    const css = document.createElement('style');
    css.textContent = '.insn-hint{flex:none;box-sizing:border-box;height:26px;padding:0 10px;line-height:25px;font:12px system-ui,sans-serif;color:#c3cedf;background:#242d3b;border-top:1px solid #2f3b50;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.insn-hint[hidden]{display:none}'
      + '@media (max-width:600px){.insn-hint{height:46px;padding:4px 10px 0;line-height:18px;white-space:normal;text-overflow:clip;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}}';
    document.head.append(css);
  }
  const el = document.createElement('div');
  el.className = 'insn-hint';
  el.textContent = HINT_IDLE;
  return el;
}
let current = null;
// Wires hover (mouse and pen), tap (touch) and arrow-key hints on a host that holds instruction rows.
// opts: { status (the hint line from makeHintLine), arch: () => archKey, rowSel, parts(row) -> [mnemonic, operands] | null, keys: bool }
export function attachInsnHelp(host, opts) {
  if (current) current.dispose();
  const status = opts.status, arch = opts.arch, rowSel = opts.rowSel || '.hxe-r[data-n]', parts = opts.parts || exeRowParts;
  let want = null, raf = 0, shownRow = null, touch = false;
  const rowOf = t => { const el = t && t.closest ? t.closest(rowSel) : null; return el && host.contains(el) ? el : null; };
  // status is the dedicated hint line (makeHintLine): only its text changes, so nothing moves on hover.
  const paintStatus = (txt) => { status.textContent = txt; status.title = txt; };
  const restore = () => {
    if (shownRow === null) return;
    status.textContent = HINT_IDLE; status.title = '';
    shownRow = null;
  };
  const show = row => {
    const p = parts(row); if (!p) { restore(); return; }
    const key = arch(); const s = key && ensureSetKey(key);
    if (!s) return;
    if (!s.ready) { s.p.then(() => { if (want === row) show(row); }, () => { }); return; }
    const txt = describe(s.ready, p[0], p[1], opts.strict);
    if (txt === null) { restore(); return; }
    paintStatus(txt); shownRow = row;
  };
  const frame = () => { raf = 0; if (want) show(want); };
  const onOver = e => {
    if (e.pointerType === 'touch') return;
    const row = rowOf(e.target);
    if (row === want) return;
    want = row;
    if (!row) { restore(); return; }
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const onLeave = () => { want = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } if (!touch) restore(); };
  const onDown = e => { touch = e.pointerType === 'touch'; };
  const onClick = e => { const row = rowOf(e.target); if (!row) return; want = row; show(row); };
  const onKey = e => {
    if (!opts.keys || e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    let cur = want && want.isConnected ? want : (host.querySelector(rowSel + '.sel') || host.querySelector(rowSel));
    if (!cur) return;
    let nx = cur;
    do { nx = e.key === 'ArrowDown' ? nx.nextElementSibling : nx.previousElementSibling; } while (nx && !nx.matches(rowSel));
    if (!nx) return;   // at the edge of the loaded rows: let the normal scroll happen
    e.preventDefault();
    nx.scrollIntoView({ block: 'nearest' });
    nx.click();   // the viewer's own click handler selects the row and syncs the hex pane
    want = nx; show(nx);
  };
  host.addEventListener('pointerover', onOver);
  host.addEventListener('pointerleave', onLeave);
  host.addEventListener('pointerdown', onDown);
  host.addEventListener('click', onClick);
  if (opts.keys) { host.tabIndex = 0; host.addEventListener('keydown', onKey); }
  const api = {
    dispose() {
      host.removeEventListener('pointerover', onOver); host.removeEventListener('pointerleave', onLeave);
      host.removeEventListener('pointerdown', onDown); host.removeEventListener('click', onClick);
      host.removeEventListener('keydown', onKey);
      if (raf) cancelAnimationFrame(raf); restore(); if (current === api) current = null;
    },
  };
  current = api;
  return api;
}
// Returns { p: Promise, ready: index|null } for the arch, starting the lazy load on first use.
const readyCache = new Map();
function ensureSetKey(arch) {
  const s = setFor(arch); if (!s) return null;
  if (indexes.has(s[0])) return { ready: indexes.get(s[0]), p: null };
  if (!readyCache.has(s[0])) readyCache.set(s[0], ensureSet(arch));
  return { ready: null, p: readyCache.get(s[0]) };
}
