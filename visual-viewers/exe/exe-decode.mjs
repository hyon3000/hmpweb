// Disassembly windows, strings, entropy, listing. Runs inside the worker. Capstone (BSD-3) is loaded as WASM on demand.
import { ARCH, upperBound, hex, entropyOf } from './exe-core.mjs?v=eb1f56c6';
const wasmCache = {};
export async function loadDis(group) {
  if (!wasmCache[group]) wasmCache[group] = (async () => {
    const url = new URL('./hmp-dis-' + group + '.wasm', import.meta.url);
    let mem; const imp = { env: { emscripten_notify_memory_growth() { } } };
    const bytes = await (await fetch(url)).arrayBuffer(); const { instance } = await WebAssembly.instantiate(bytes, imp);
    const ex = instance.exports; if (ex._initialize) ex._initialize();
    return { ex, handles: {}, out: 0, outCap: 0, inp: 0, inCap: 0 };
  })();
  return wasmCache[group];
}
export class Dis {
  constructor(archKey) { this.key = archKey; this.a = ARCH[archKey]; }
  async init() { if (this.a.group === 'mcu') { const m = await import('./mcu/mcu-disasm.mjs?v=e3bf1730'); this.mcu = m.createDisassembler(this.a.mcu, this.a.mcu === 'avr' ? { ioNames: true } : {}); return this; }
    this.w = await loadDis(this.a.group); const k = this.key; if (!this.w.handles[k]) { this.w.handles[k] = this.w.ex.hmp_open(this.a.cs[0], this.a.cs[1]); } this.h = this.w.handles[k]; if (!this.h) throw new Error('cs_open'); return this; }
  // returns array of {a,size,m,o} ; bytes Uint8Array
  run(bytes, addr, maxn) {
    if (this.mcu) { const rows = []; let o = 0; const d = this.mcu; while (o < bytes.length && rows.length < maxn) { const r = d.disasm(bytes, o, addr + o); if (r.size <= 0) break; const t = r.targets && r.targets.find(x => x.kind === 'jump' || x.kind === 'call' || x.kind === 'branch'); const row = { a: addr + o, size: r.size, m: r.mnemonic, o: r.operands || '' }; if (t) row.mt = t.address; rows.push(row); o += r.size; } return rows; }
    const w = this.w, ex = w.ex; const need = bytes.length + 16, outNeed = Math.max(4096, maxn * 120);
    if (w.inCap < need) { if (w.inp) ex.hmp_free(w.inp); w.inp = ex.hmp_alloc(need); w.inCap = need; }
    if (w.outCap < outNeed) { if (w.out) ex.hmp_free(w.out); w.out = ex.hmp_alloc(outNeed); w.outCap = outNeed; }
    new Uint8Array(ex.memory.buffer, w.inp, bytes.length).set(bytes);
    const lo = addr % 4294967296 >>> 0, hi = Math.floor(addr / 4294967296) >>> 0;
    const nbytes = ex.hmp_disasm(this.h, w.inp, bytes.length, lo, hi, maxn, w.out, outNeed, this.a.step);
    const mem = new Uint8Array(ex.memory.buffer, w.out, nbytes), D = new DataView(ex.memory.buffer, w.out, nbytes); const rows = []; let o = 0; const dec = new TextDecoder();
    while (o + 11 <= nbytes) { const al = D.getUint32(o, true), ah = D.getUint32(o + 4, true), sz = mem[o + 8], ml = mem[o + 9], ol = mem[o + 10]; rows.push({ a: ah * 4294967296 + al, size: sz, m: dec.decode(mem.subarray(o + 11, o + 11 + ml)), o: dec.decode(mem.subarray(o + 11 + ml, o + 11 + ml + ol)) }); o += 11 + ml + ol; }
    return rows;
  }
}
const H2 = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const hx = (u, s, n) => { let r = ''; for (let i = 0; i < n; i++) r += (i ? ' ' : '') + H2[u[s + i]]; return r; };
export function prepare(M) {
  // sorted section lookups + function table
  M.exec = M.sections.filter(s => s.x && s.fsize > 0).sort((a, b) => a.va - b.va);
  M.mapped = M.sections.filter(s => (s.alloc !== false) && s.vsize > 0 && (s.va > 0 || M.isObj || M.format !== 'ELF' || true)).sort((a, b) => a.va - b.va);
  const map = new Map(); const fm = new Map();
  for (const s of M.symbols) { if (!s.name) continue; if (!map.has(s.va) || s.f) map.set(s.va, s.name); }
  const starts = new Map();
  for (const s of M.symbols) if (s.f) { const e = starts.get(s.va); if (!e || (!e.name && s.name) || (s.size > e.size)) starts.set(s.va, { va: s.va, size: s.size || (e && e.size) || 0, name: s.name || (e && e.name) || '' }); }
  if (M.entry && !starts.has(M.entry)) starts.set(M.entry, { va: M.entry, size: 0, name: 'entry' });
  for (const [va, e] of starts) if (!e.name) e.name = 'sub_' + va.toString(16);
  const list = [...starts.values()].filter(f => M.exec.some(r => f.va >= r.va && f.va < r.va + r.vsize)).sort((a, b) => a.va - b.va);
  M.fva = Float64Array.from(list.map(f => f.va)); M.fl = list; M.symMap = map; M.fcount = list.length;
  return M;
}
export function secAt(M, va) { const m = M.mapped; let lo = 0, hi = m.length - 1; // linear fallback for overlapping ELF sections
  for (const s of m) if (va >= s.va && va < s.va + s.vsize && (s.va || M.isObj || true)) { if (s.x === undefined) continue; return s; } return null; }
export function vaToOff(M, va) { for (const s of M.sections) if (s.fsize > 0 && s.alloc !== false && va >= s.va && va < s.va + s.fsize) return { off: s.off + (va - s.va), sec: s, avail: s.fsize - (va - s.va) }; return null; }
export function funcAt(M, va) { const i = upperBound(M.fva, va) - 1; if (i < 0) return null; const f = M.fl[i]; return f; }
export function funcEnd(M, f, i) { if (f.size) return f.va + f.size; const j = (i != null ? i : upperBound(M.fva, f.va) - 1) + 1; const reg = M.exec.find(r => f.va >= r.va && f.va < r.va + r.vsize); const re = reg ? reg.va + reg.fsize : f.va + 16; return j < M.fl.length ? Math.min(M.fl[j].va, re) : re; }
const BR_X86 = /^(call|jmp|j[a-z]+|loop[a-z]*|xbegin)$/;
const BR_OTHER = /^(?:c\.)?(?:b|j|cb|tb|bl|blx|bal|jal)[a-z0-9.]*$/i;
const NOT_BR = /^(bic|bics|bfi|bfc|bfx|bfxil|bkpt|bxj|bsl|brk|bti|bfm|blt\.s|bext|bset|bclr|binv|bmask|bswap|brev|bcnt)/i;
const RIP = /\[rip ([+-]) 0x([0-9a-f]+)\]/, ABSM = /\[0x([0-9a-f]+)\]/;
const HEXN = /0x([0-9a-f]{3,16})\b/g;
function annotate(M, r, bytesOffInfo) {
  if (M.rx === 'mcu') { r.t = r.mt != null ? r.mt : null; r.ref = []; return r; }
  const base = r.m.replace(/^(bnd|notrack|rep\w*|lock|data16|cs|ds)\s+/, ''); const x86 = M.rx === 'x86';
  const o = r.o; let br = null, ref = [];
  if (x86) {
    const mr = RIP.exec(o); if (mr) ref.push(r.a + r.size + (mr[1] === '-' ? -1 : 1) * parseInt(mr[2], 16));
    else { const ma = ABSM.exec(o); if (ma) ref.push(parseInt(ma[1], 16)); }
    if (BR_X86.test(base) && /^0x[0-9a-f]+$/.test(o)) br = parseInt(o, 16);
  } else if (M.rx === 'riscv') {
    if (/^(?:c\.)?(?:j|jal|b[a-z]+)$/.test(base) && !o.includes('(')) { const m = /(?:^|[ ,])(-?(?:0x[0-9a-f]+|\d+))$/.exec(o); if (m) br = r.a + Number(m[1]); }
  } else {
    if (BR_OTHER.test(base) && !NOT_BR.test(base) && !o.includes('[')) { const m = /(?:^|[ ,#])0x([0-9a-f]+)$/.exec(o); if (m) br = parseInt(m[1], 16); }
  }
  if (br == null) { HEXN.lastIndex = 0; let m, k = 0; while ((m = HEXN.exec(o)) && k++ < 3) { const v = parseInt(m[1], 16); if (v >= 0x1000 && !ref.includes(v)) ref.push(v); } }
  r.t = br; r.ref = ref; return r;
}
async function resolveRef(M, S, ctx, v, wantStr) {
  const g = M.gotMap.get(v); if (g) return g;
  if (M.periph && v >= 0x40000000) { const pn = M.periph(v); if (pn) return pn; }
  const sym = M.symMap.get(v); if (sym) return sym;
  const sec = ctx.secOf(v); if (!sec) return null;
  if (sec.x) { if (/plt|stub|\.iplt/i.test(sec.name)) { const n = await resolveStub(M, S, ctx, v); if (n) return n + '@plt'; } const f = funcAt(M, v); if (f && (f.size ? v < f.va + f.size : v - f.va < 0x400)) return v === f.va ? f.name : f.name + '+' + hex(v - f.va); return null; }
  if (!wantStr || sec.nobits) return null;
  const loc = vaToOff(M, v); if (!loc) return null; const u = await S.read(loc.off, Math.min(80, loc.avail));
  let i = 0; while (i < u.length && u[i] >= 32 && u[i] < 127) i++; if (i >= 4 && (i === u.length || u[i] === 0 || u[i] === 10)) return '"' + String.fromCharCode(...u.subarray(0, Math.min(i, 60))).replace(/"/g, '\\"') + (i > 60 ? '..."' : '"');
  let j = 0; while (j + 1 < u.length && u[j + 1] === 0 && u[j] >= 32 && u[j] < 127) j += 2; if (j >= 8) return 'L"' + String.fromCharCode(...Array.from({ length: Math.min(j / 2, 40) }, (_, k) => u[k * 2])) + '"';
  return null;
}
async function resolveStub(M, S, ctx, va) {
  if (ctx.stubCache.has(va)) return ctx.stubCache.get(va); const loc = vaToOff(M, va); let name = null;
  if (loc) { const u = await S.read(loc.off, Math.min(32, loc.avail)); const rows = ctx.dis.run(u, va, 4); for (const r of rows) { const mr = RIP.exec(r.o); if (mr) { const slot = r.a + r.size + (mr[1] === '-' ? -1 : 1) * parseInt(mr[2], 16); name = M.gotMap.get(slot) || null; if (name) break; } const ma = ABSM.exec(r.o); if (ma) { name = M.gotMap.get(parseInt(ma[1], 16)) || null; if (name) break; } } }
  ctx.stubCache.set(va, name); return name;
}
export async function makeCtx(M, S) {
  const dis = M.archKey ? await new Dis(M.archKey).init() : null; M.rx = M.archKey ? ARCH[M.archKey].rx : '';
  return { M, S, dis, stubCache: new Map(), secOf: v => secAt(M, v) };
}
const PROLOGUE_X86 = /^(endbr64|endbr32|push (rbp|ebp)|sub (rsp|esp), |mov edi, edi|push r1[2-5]|push (rbx|rsi|edi|esi|ebx))/;
export async function decodeForward(ctx, addr, count, collapsed, stopAt = Infinity) {
  const { M, S, dis } = ctx; const rows = []; let cur = addr; const maxI = M.archKey && ARCH[M.archKey].rx === 'x86' ? 15 : 4; let guard = 0;
  const fmapHas = va => { const i = upperBound(M.fva, va) - 1; return i >= 0 && M.fva[i] === va ? M.fl[i] : null; };
  let prevTerm = false;
  while (rows.length < count && cur < stopAt && guard++ < 400) {
    const reg = M.exec.find(r => cur >= r.va && cur < r.va + r.fsize);
    if (!reg) { const nx = M.exec.find(r => r.va > cur); if (!nx) { rows.push({ k: 'e', a: cur }); break; } rows.push({ k: 'g', a: cur, name: nx.name }); cur = nx.va; continue; }
    const f0 = fmapHas(cur);
    if (f0 && collapsed && collapsed.has(f0.va)) { const end = funcEnd(M, f0); rows.push({ k: 'l', a: f0.va, name: f0.name, end, folded: true }); cur = Math.max(end, cur + 1); continue; }
    const regEnd = reg.va + reg.fsize; const fi = upperBound(M.fva, cur); let nb = Math.min(regEnd, stopAt); if (fi < M.fva.length && M.fva[fi] < nb) nb = M.fva[fi];
    if (collapsed && collapsed.size) { for (const c of collapsed) if (c > cur && c < nb) nb = c; }
    const need = count - rows.length; const len = Math.min(regEnd - cur, need * maxI + 16, Math.max(nb - cur + maxI, 1)); const off = reg.off + (cur - reg.va);
    const u = await S.read(off, len); const ins = dis ? dis.run(u, cur, need + 2) : [];
    if (!ins.length) { rows.push({ k: 'e', a: cur }); break; }
    let last = cur; let any = false;
    for (const r of ins) {
      if (r.a >= nb) break; if (r.a + r.size > nb && r.a < nb && nb < regEnd && nb !== stopAt) break;
      if (rows.length >= count) break;
      const f = fmapHas(r.a); if (f && !(rows.length && rows[rows.length - 1].k === 'l' && rows[rows.length - 1].a === r.a)) rows.push({ k: 'l', a: f.va, name: f.name, end: funcEnd(M, f) });
      else if (!f && M.rx === 'x86' && (prevTerm || !rows.length) && PROLOGUE_X86.test(r.m + ' ' + r.o) && (r.m !== 'push' || /^(rbp|ebp)$/.test(r.o) || prevTerm)) { if (prevTerm || /^(endbr)/.test(r.m)) rows.push({ k: 'l', a: r.a, name: 'sub_' + r.a.toString(16), heur: true }); }
      r.k = 'i'; r.b = hx(u, r.a - cur, r.size); annotate(M, r, 0); rows.push(r); last = r.a + r.size; any = true;
      prevTerm = /^(ret|retn|retf|iret\w*|jmp|ud2|int3|hlt|b|bx|br|ret\w*|eret|j|jr)$/.test(r.m.replace(/^(bnd|notrack)\s+/, '')) || (r.m === 'int3' && prevTerm);
      if (r.m === 'nop' || r.m.startsWith('nop') || r.m === 'int3' || r.m === 'xchg' && r.o === 'ax, ax') { /* keep prevTerm */ }
    }
    if (!any) { cur = Math.max(nb, cur + (ARCH[M.archKey].step || 1)); } else cur = last > cur ? last : cur + 1; if (cur < nb && any && ins[ins.length - 1].a + ins[ins.length - 1].size >= nb) cur = nb;
  }
  return { rows, next: cur };
}
export async function decodeBefore(ctx, addr, count, fold) {
  const { M } = ctx; const reg = M.exec.find(r => addr > r.va && addr <= r.va + r.fsize); if (!reg) return [];
  const step = ARCH[M.archKey].step; const back = count * (step === 1 ? 6 : step) + 64; let s = Math.max(reg.va, addr - back);
  const fi = upperBound(M.fva, s) - 1; if (fi >= 0 && M.fva[fi] >= reg.va && s - M.fva[fi] < 8192) s = M.fva[fi];
  if (step > 1) s -= (s - reg.va) % step;
  const { rows } = await decodeForward(ctx, s, 100000, fold || null, addr);
  const out = []; for (let i = rows.length - 1; i >= 0 && out.length < count; i--) out.unshift(rows[i]);
  // keep label directly above first instruction
  return out;
}
export async function enrich(ctx, rows) {
  const { M, S } = ctx; const todo = [];
  for (const r of rows) {
    if (r.k !== 'i') continue; const parts = [];
    if (r.t != null) { const q = r.t; todo.push(resolveRef(M, S, ctx, q, false).then(n => { if (n) parts.push(n); })); }
    else for (const v of (r.ref || []).slice(0, 2)) todo.push(resolveRef(M, S, ctx, v, true).then(n => { if (n) parts.push(n); }));
    r._parts = parts;
    if (M.relocs) { }
  }
  await Promise.all(todo);
  // relocations (object files)
  if (M.relocFor) { const sec = rows.find(r => r.k === 'i') && M.exec.find(s => rows.find(r => r.k === 'i').a >= s.va && rows.find(r => r.k === 'i').a < s.va + s.fsize);
    if (sec) { const rel = await M.relocFor(sec); if (rel && rel.length) for (const r of rows) { if (r.k !== 'i') continue; const lo = r.a - sec.va, hi = lo + r.size; let a = 0, b = rel.length; while (a < b) { const m = (a + b) >> 1; if (rel[m].off < lo) a = m + 1; else b = m; } for (let i = a; i < rel.length && rel[i].off < hi; i++) { const x = rel[i]; r._parts.unshift(M.relocTypeName(x.t) + ' ' + (x.name || '?') + (x.add ? (x.add < 0 ? '-' : '+') + hex(Math.abs(x.add)) : '')); r.rel = true; } } } }
  for (const r of rows) if (r.k === 'i') { r.c = (r._parts || []).join('  ;  '); delete r._parts; delete r.ref; }
  return rows;
}
// ---- hex rows for a region of the file (offset based) ----
export async function hexRows(S, off, nrows, startAddr, nobits) {
  const u = nobits ? new Uint8Array(0) : await S.read(off, nrows * 16); const rows = [];
  for (let i = 0; i < nrows; i++) { const s = i * 16; if (s >= u.length && !nobits) break; const n = Math.min(16, Math.max(0, u.length - s)); let h = '', a = ''; for (let k = 0; k < 16; k++) { if (k < n) { const b = u[s + k]; h += H2[b] + ' '; a += b >= 32 && b < 127 ? String.fromCharCode(b) : '.'; } else if (nobits) { h += '00 '; a += '.'; } else h += '   '; } rows.push({ o: off + s, a: startAddr + s, h, t: a }); }
  return rows;
}
// ---- strings scan ----
export async function scanStrings(S, opts, post, isCancelled) {
  const CH = 8 << 20, min = opts.min || 5, cap = opts.cap || 5e6, filter = opts.filter ? opts.filter.toLowerCase() : null; const flt16 = filter ? filter : null;
  let offs = new Float64Array(1 << 16), lens = new Uint32Array(1 << 16), n = 0; const push = (o, l, w) => { if (n >= cap) return false; if (n === offs.length) { const a = new Float64Array(n * 2); a.set(offs); offs = a; const b = new Uint32Array(n * 2); b.set(lens); lens = b; } offs[n] = o; lens[n] = l | (w ? 0x80000000 : 0); n++; return true; };
  const ok = new Uint8Array(256); for (let i = 32; i < 127; i++) ok[i] = 1; ok[9] = 1;
  let runStart = -1, runLen = 0, wStart = -1, wLen = 0, wPhase = 0; let carry = null; const size = S.size; let capped = false;
  const matchF = async (o, len, wide) => { if (!filter) return true; // 64 KB pieces: one huge printable run must not become one huge read, nor a giant argument list for fromCharCode
    const keep = Math.max(0, filter.length - 1); let tail = ''; for (let q = 0; q < len; q += 65536) { const n = Math.min(65536, len - q); const u = await S.read(o + (wide ? q * 2 : q), wide ? n * 2 : n); let t = ''; if (wide) for (let i = 0; i < n; i++) t += String.fromCharCode(u[i * 2]); else for (let i = 0; i < u.length; i++) t += String.fromCharCode(u[i]); const all = (tail + t).toLowerCase(); if (all.includes(flt16)) return true; tail = keep ? all.slice(-keep) : ''; } return false; };
  // ASCII pass and UTF-16LE pass in one sweep
  let aStart = -1, aLen = 0, wS = -1, wL = 0;
  for (let gb = 0; gb < size && !capped; gb += CH) {
    if (isCancelled()) break; const rd = S.blob.slice(gb, Math.min(size, gb + CH)).stream().getReader(); let pos = gb;
    for (; ;) { const rr = await rd.read(); if (rr.done) break; const u = rr.value, base = pos, L = u.length; pos += L;
    for (let i = 0; i < L; i++) {
      const c = u[i];
      if (ok[c]) { if (aStart < 0) aStart = base + i; aLen++; } else { if (aLen >= min) { if (await matchF(aStart, aLen, false)) { if (!push(aStart, aLen, false)) { capped = true; break; } } } aStart = -1; aLen = 0; }
      // utf16le: char,0 pairs
      { const p0 = base + i; let ended = false;
        if (wS >= 0) { if (((p0 - wS) & 1) === 0) { if (!ok[c]) ended = true; } else { if (c === 0) wL++; else ended = true; } }
        if (ended) { if (wL >= min && await matchF(wS, wL, true)) { if (!push(wS, wL, true)) { capped = true; break; } } wS = -1; wL = 0; }
        if (wS < 0 && ok[c]) { wS = p0; wL = 0; } }
    }
    if (capped) { try { rd.cancel(); } catch (e) { } break; } }
    post({ t: 'progress', what: 'strings', pct: Math.min(1, (gb + CH) / size), n });
    await new Promise(r => setTimeout(r, 0));
  }
  if (aLen >= min && !capped && await matchF(aStart, aLen, false)) push(aStart, aLen, false);
  return { offs: offs.subarray(0, n), lens: lens.subarray(0, n), n, capped };
}
export async function sampleEntropy(S, sec, nsamp = 32) {
  const out = []; if (!sec.fsize) return out; const W = 65536; const total = sec.fsize; const wins = Math.max(1, Math.ceil(total / W)); const k = Math.min(nsamp, wins);
  for (let i = 0; i < k; i++) { const w = k === 1 ? 0 : Math.floor(i * (wins - 1) / (k - 1)); const o = sec.off + w * W; const u = await S.read(o, Math.min(W, sec.off + total - o)); out.push(+(entropyOf(u)).toFixed(2)); }
  return out;
}
