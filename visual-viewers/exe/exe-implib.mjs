// HMP executable viewer: import libraries (MIT). Parses only; nothing is run.
// Short import members (MS link.exe / GNU dlltool style, Sig1 0000 / Sig2 FFFF) and
// classic COFF import members (.idata$2..$7 sections) are read from their documented layouts.
import { cstr } from './exe-core.mjs?v=eb1f56c6';
export const IMP_TYPE = ['CODE', 'DATA', 'CONST'], IMP_NAME = ['ORDINAL', 'NAME', 'NAME_NOPREFIX', 'NAME_UNDECORATE'];
export const MACHINE = { 0: 'any', 0x14c: 'x86', 0x8664: 'x64', 0x1c0: 'ARM', 0x1c4: 'ARM Thumb-2', 0xaa64: 'ARM64', 0x166: 'MIPS', 0x1f0: 'PowerPC', 0x200: 'IA-64', 0x5064: 'RISC-V 64' };
export const machineName = m => MACHINE[m] || ('0x' + (m >>> 0).toString(16));
// Friendly decoded name for a symbol in an import library. Returns {display, note}.
export function undecorate(name) {
  let s = String(name || ''), notes = [];
  if (s.startsWith('__imp_')) { s = s.slice(6); notes.push('import thunk pointer (__imp_ prefix)'); }
  if (s.startsWith('?')) return { display: s, note: notes.concat('C++ decorated name (not decoded)').join('; ') };
  let m;
  if ((m = /^@(.+)@(\d+)$/.exec(s))) { s = m[1]; notes.push('fastcall, ' + m[2] + ' bytes of arguments'); }
  else if ((m = /^_(.+)@(\d+)$/.exec(s))) { s = m[1]; notes.push('stdcall, ' + m[2] + ' bytes of arguments'); }
  else if (s.startsWith('_') && s.length > 1) { s = s.slice(1); notes.push('cdecl (leading underscore removed)'); }
  return { display: s, note: notes.join('; ') };
}
function newIndex() { return { next: 0, done: false, entries: 0, dllIds: new Map(), dllNames: [], dll: [], sym: [], ord: [], kind: [], nt: [], mach: [], mem: [], libDll: '', support: 0, other: 0, order: null, cache: null, version: 0 }; }
// Read one member and classify it. Returns null (ordinary member) or {dll, sym, ord, kind, nt, mach, support}.
async function classify(src, M, i) {
  const mm = M.members, off = mm.dataOff[i], size = mm.size[i];
  if (size < 20) return { other: true };
  const b = await src.read(off, Math.min(size, 400)); if (b.length < 20) return { other: true };
  const D = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (D.getUint16(0, true) === 0 && D.getUint16(2, true) === 0xffff) {
    const sym = cstr(b, 20, 256); const dll = cstr(b, 20 + sym.length + 1, 256); const w = D.getUint16(18, true);
    return { dll, sym, ord: D.getUint16(16, true), kind: IMP_TYPE[w & 3] || 'CODE', nt: IMP_NAME[(w >> 2) & 7] || 'ORDINAL', mach: D.getUint16(6, true), short: true };
  }
  const mach = D.getUint16(0, true), nsec = D.getUint16(2, true);
  if (!(nsec > 0 && nsec < 512 && (MACHINE[mach] !== undefined))) return { other: true };
  const sh = await src.read(off + 20, Math.min(nsec, 512) * 40); const SD = new DataView(sh.buffer, sh.byteOffset, sh.byteLength);
  let idata = false, text = false, sym6 = null, dll7 = null;
  for (let k = 0; k * 40 + 40 <= sh.length; k++) {
    const nm = cstr(sh, k * 40, 8), raw = SD.getUint32(k * 40 + 16, true), ptr = SD.getUint32(k * 40 + 20, true);
    if (nm.startsWith('.idata')) idata = true; if (nm === '.text') text = true;
    if (nm === '.idata$6' && !sym6 && raw >= 3) { const d = await src.read(off + ptr, Math.min(raw, 512)); sym6 = { hint: d.length > 1 ? d[0] | d[1] << 8 : 0, name: cstr(d, 2, 500) }; }
    if (nm === '.idata$7' && !dll7 && raw > 0) { const d = await src.read(off + ptr, Math.min(raw, 260)); dll7 = cstr(d, 0, 260); }
  }
  if (!idata) return { other: true };
  if (sym6 && sym6.name) return { dll: dll7 || '', sym: sym6.name, ord: sym6.hint, kind: text ? 'CODE' : 'DATA', nt: 'NAME', mach, coff: true, dllMember: false };
  return { support: true, dll: dll7 || '', mach };
}
function addEntry(I, e, i) {
  if (I.entries >= 2000000) return; I.entries++;
  let id = -1; if (e.dll) { id = I.dllIds.get(e.dll.toLowerCase()); if (id === undefined) { id = I.dllNames.length; I.dllIds.set(e.dll.toLowerCase(), id); I.dllNames.push(e.dll); } }
  if (e.dll && !I.libDll) I.libDll = e.dll;
  I.dll.push(id); I.sym.push(e.sym); I.ord.push(e.ord >>> 0); I.kind.push(e.kind); I.nt.push(e.nt); I.mach.push(e.mach); I.mem.push(i); I.version++;
}
// Quick check at open: are the first members import members? Sets M.importLib.
export async function implibProbe(src, M) {
  const n = Math.min(M.members.n, 8); M.imp = M.imp || newIndex(); M.importLib = false;
  for (let i = 0; i < n; i++) { const c = await classify(src, M, i); if (c && c.sym) { M.importLib = true; break; } }
  return M.importLib;
}
// Progressive index of every member. Returns true when all members are indexed.
export async function implibStep(src, M, limitMs = 120) {
  const I = M.imp || (M.imp = newIndex()); const mm = M.members; const t0 = performance.now();
  while (I.next < mm.n) {
    const i = I.next++; let c = null; try { c = await classify(src, M, i); } catch (e) { c = { other: true }; }
    if (c && c.sym !== undefined && c.sym !== null && c.sym !== '') addEntry(I, c, i); else if (c && c.support) I.support++; else I.other++;
    if (performance.now() - t0 > limitMs) break;
  }
  I.done = !!M.done && I.next >= mm.n; return I.done;
}
function sortedOrder(I) {
  if (I.order && I.order.length === I.sym.length) return I.order;
  const n = I.sym.length, ord = new Uint32Array(n); for (let i = 0; i < n; i++) ord[i] = i;
  const dn = id => (id < 0 ? I.libDll : I.dllNames[id]) || '';
  const arr = Array.from(ord); arr.sort((a, b) => { const x = dn(I.dll[a]).toLowerCase(), y = dn(I.dll[b]).toLowerCase(); return x < y ? -1 : x > y ? 1 : (I.sym[a] < I.sym[b] ? -1 : I.sym[a] > I.sym[b] ? 1 : a - b); });
  I.order = Uint32Array.from(arr); return I.order;
}
// Filtered, sorted index list for the current query (cached per query + version).
function selection(I, q, dllF) {
  const key = (q || '') + '\u0001' + (dllF || '') + '\u0001' + I.version + '\u0001' + (I.done ? 1 : 0);
  if (I.cache && I.cache.key === key) return I.cache.list;
  const base = I.done ? sortedOrder(I) : Uint32Array.from({ length: I.sym.length }, (_, i) => i);
  const qq = (q || '').toLowerCase(), dq = (dllF || '').toLowerCase(); const dn = id => ((id < 0 ? I.libDll : I.dllNames[id]) || '');
  let list = base;
  if (qq || dq) { const out = []; for (let k = 0; k < base.length; k++) { const i = base[k]; const d = dn(I.dll[i]); if (dq && d.toLowerCase() !== dq) continue; if (qq && !(d + ' ' + I.sym[i]).toLowerCase().includes(qq)) continue; out.push(i); } list = Uint32Array.from(out); }
  I.cache = { key, list }; return list;
}
export function implibRows(M, from, count, q, dllF) {
  const I = M.imp || newIndex(); const list = selection(I, q, dllF); const rows = [];
  const mm = M.members;
  for (let k = from; k < Math.min(list.length, from + count); k++) { const i = list[k]; const id = I.dll[i];
    rows.push({ dll: (id < 0 ? I.libDll : I.dllNames[id]) || '(unknown DLL)', sym: I.sym[i], ord: I.ord[i], kind: I.kind[i], nt: I.nt[i], mach: machineName(I.mach[i]), mem: I.mem[i], memName: mm.name[I.mem[i]] || '', dec: undecorate(I.sym[i]).note }); }
  return { total: list.length, rows };
}
export function implibSummary(M) {
  const I = M.imp || newIndex(); const dllCount = new Map(), mach = new Map(), kinds = new Map();
  for (let i = 0; i < I.sym.length; i++) { const id = I.dll[i]; const d = (id < 0 ? I.libDll : I.dllNames[id]) || '(unknown DLL)'; dllCount.set(d, (dllCount.get(d) || 0) + 1); const m = machineName(I.mach[i]); mach.set(m, (mach.get(m) || 0) + 1); kinds.set(I.kind[i], (kinds.get(I.kind[i]) || 0) + 1); }
  const dlls = [...dllCount].sort((a, b) => a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1);
  return { done: !!I.done, members: M.members.n, indexed: I.next, entries: I.sym.length, capped: I.entries >= 2000000, dlls, machines: [...mach].sort((a, b) => b[1] - a[1]), kinds: [...kinds], support: I.support, other: I.other, libDll: I.libDll };
}
// Worker-side request handler (returns a reply object or null).
export async function implibHandle(m, W) {
  const M = W.M; if (!M || !M.importLib) return { ok: false, err: 'This file is not an import library.' };
  if (m.t === 'implibStep') { const done = await implibStep(M.origSrc, M, 150); return { ok: true, done, next: M.imp.next, total: M.members.n }; }
  if (m.t === 'implib') { const r = implibRows(M, m.from | 0, m.count | 0, m.q, m.dll); return { ok: true, ...r, done: !!M.imp.done }; }
  if (m.t === 'implibSum') { return { ok: true, ...implibSummary(M) }; }
  return null;
}
// Window helper for the viewer's own lists (fixed 20 px rows, scaled scrolling for huge lists).
export function winList(host, { head = '', fetch, render, onClick, onUpdate }) {
  host.classList.add('hxw'); host.innerHTML = ''; if (head) { const h = document.createElement('div'); h.className = 'hxe-r head'; h.innerHTML = head; host.append(h); }
  const vs = document.createElement('div'); vs.className = 'hxe-vs'; const sp = document.createElement('div'); const rows = document.createElement('div'); rows.className = 'rows'; vs.append(sp, rows); host.append(vs);
  const ROWH = 20, MAXH = 8e6; let total = 0, known = false, first = 0, seq = 0, last = [], raf = 0;
  const vis = () => Math.max(6, Math.ceil(vs.clientHeight / ROWH) + 2); const scaled = () => total * ROWH > MAXH;
  const idxAt = () => { if (!scaled()) return Math.floor(vs.scrollTop / ROWH); const mx = Math.max(1, vs.scrollHeight - vs.clientHeight); return Math.floor(vs.scrollTop / mx * Math.max(0, total - vis())); };
  async function refresh() {
    const my = ++seq; const v = vis(); first = known ? Math.max(0, Math.min(idxAt(), Math.max(0, total - 1))) : 0;
    const cnt = known ? Math.min(v, Math.max(0, total - first)) : v; if (known && cnt <= 0) { rows.innerHTML = ''; last = []; if (onUpdate) onUpdate(total, []); return; }
    let r; try { r = await fetch(first, cnt); } catch (e) { return; } if (my !== seq) return;
    if (r.total !== total || !known) { total = r.total; known = true; sp.style.height = Math.max(ROWH, Math.min(total * ROWH, MAXH)) + 'px'; }
    last = r.rows || []; rows.style.transform = 'translateY(' + (scaled() ? vs.scrollTop : first * ROWH) + 'px)';
    rows.innerHTML = last.map((x, i) => render(x, first + i)).join(''); if (onUpdate) onUpdate(total, last);
  }
  vs.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; refresh(); }); });
  if (onClick) vs.addEventListener('click', e => onClick(e, last, first));
  let ro = null; if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => refresh()); ro.observe(vs); }
  return { refresh, reset() { known = false; total = 0; refresh(); }, visible: () => last, get total() { return total; }, dispose() { if (ro) ro.disconnect(); seq++; } };
}
const CSS_IMP = '.hxi-chip{cursor:pointer}.hxi-chip.on{background:#3d6fb0}.hxi-cols{display:flex;gap:0;flex:none}';
let cssImp = false;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Main-thread panel for the Imports tab of an import library.
export async function buildImplibTab(p, ctx) {
  if (!cssImp) { const st = document.createElement('style'); st.textContent = CSS_IMP; document.head.append(st); cssImp = true; }
  p.innerHTML = '<div class="hxe-bar"><span class="chip ic"></span><span class="chip mch"></span><input class="iq" placeholder="Search symbol or DLL" style="width:220px" aria-label="Search import symbols"><button class="icopy" title="Copy the names in the visible rows">Copy visible names</button><span class="chip ist">Indexing...</span></div><div class="hxe-bar idlls" style="flex-wrap:wrap;max-height:76px;overflow:auto"></div><div class="ilist" style="flex:1;min-height:0;display:flex;flex-direction:column"></div>';
  const $ = s => p.querySelector(s); const ic = $('.ic'), mch = $('.mch'), st = $('.ist'), dl = $('.idlls'), holder = $('.ilist');
  let dllF = '', q = '', timer = 0;
  const cols = '<span style="width:200px;flex:none">DLL</span><span style="width:300px;flex:none">Symbol</span><span style="width:110px;flex:none">Ordinal / hint</span><span style="width:70px;flex:none">Kind</span><span style="width:150px;flex:none">Name type</span><span style="width:110px;flex:none">Machine</span><span style="flex:1">Member</span>';
  const list = winList(holder, { head: cols, fetch: async (f, c) => { const r = await ctx.ask('implib', { from: f, count: c, q, dll: dllF }); if (r.done === false) st.textContent = 'Indexing ' + (r.total || 0).toLocaleString() + ' entries...'; return { total: r.total, rows: r.rows }; },
    render: r => '<div class="hxe-r"><span style="width:200px;flex:none;overflow:hidden;color:#e5c07b" title="' + esc(r.dll) + '">' + esc(r.dll) + '</span><span style="width:300px;flex:none;overflow:hidden" class="m" title="' + esc(r.sym) + '">' + esc(r.sym) + '</span><span style="width:110px;flex:none">' + (r.nt === 'ORDINAL' ? 'ordinal ' : 'hint ') + r.ord + '</span><span style="width:70px;flex:none">' + esc(r.kind) + '</span><span style="width:150px;flex:none">' + esc(r.nt) + '</span><span style="width:110px;flex:none">' + esc(r.mach) + '</span><span class="c" style="flex:1;overflow:hidden">' + esc(r.memName) + (r.dec ? '  ; ' + esc(r.dec) : '') + '</span></div>',
    onUpdate: total => { ic.textContent = total.toLocaleString() + ' entries shown'; } });
  $('.icopy').onclick = async () => { const names = list.visible().map(x => x.sym).join('\n'); try { await navigator.clipboard.writeText(names); ctx.setStatus(list.visible().length + ' visible names copied.'); } catch (e) { ctx.setStatus('Copying is not available here. Select the names in the table instead.'); } };
  let qt = 0; $('.iq').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { q = e.target.value.trim(); list.reset(); }, 250); };
  async function summaryLoop() {
    if (!p.isConnected) return; const s = await ctx.ask('implibSum', {}); if (!p.isConnected) return;
    if (!s.done) { st.textContent = 'Indexing members ' + s.indexed.toLocaleString() + ' / ' + s.members.toLocaleString() + '...'; }
    else { st.textContent = (s.capped ? 'Capped at 2,000,000 entries. ' : '') + 'Done: ' + s.entries.toLocaleString() + ' imports, ' + s.dlls.length.toLocaleString() + ' DLLs.'; }
    mch.textContent = s.machines.map(([k, v]) => k + ': ' + v.toLocaleString()).join(' | ') || 'No machine data yet';
    dl.innerHTML = ''; const all = document.createElement('button'); all.className = 'hxi-chip' + (dllF ? '' : ' on'); all.textContent = 'All DLLs (' + s.entries.toLocaleString() + ')'; all.onclick = () => { dllF = ''; list.reset(); summaryLoop(); }; dl.append(all);
    for (const [name, n] of s.dlls.slice(0, 200)) { const b = document.createElement('button'); b.className = 'hxi-chip' + (dllF === name ? ' on' : ''); b.textContent = name + ' (' + n.toLocaleString() + ')'; b.onclick = () => { dllF = name; list.reset(); for (const x of dl.querySelectorAll('button')) x.classList.toggle('on', x === b); }; dl.append(b); }
    if (s.dlls.length > 200) { const n = document.createElement('span'); n.className = 'chip'; n.textContent = (s.dlls.length - 200) + ' more DLLs: use the search box'; dl.append(n); }
    if (!s.done) { timer = setTimeout(async () => { await ctx.ask('implibStep', {}); summaryLoop(); }, 350); } else list.reset();
  }
  await ctx.ask('implibStep', {}); summaryLoop();
  return () => { clearTimeout(timer); list.dispose(); };
}
