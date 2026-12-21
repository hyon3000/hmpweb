// Deterministic mutation fuzzer for the executable viewer (drives the real worker, exe-worker.mjs, in node).
//   node visual-viewers/exe/tests/exe-fuzz.mjs run <corpusDir> <countPerFormat> [format ...]   (parent: restarts the child after a hang)
//   node visual-viewers/exe/tests/exe-fuzz.mjs child <corpusDir> <format> <startIdx> <count>   (one batch, used by the parent)
// Corpus: <corpusDir>/<format>/*  (small valid files). Formats: any directory name. Exit code 1 when a bug was found.
// A BUG is: a raw JS error (RangeError/TypeError/...) leaking out of the worker, a hang or an input slower than 2 s,
// an allocation above 256 MB, or NaN/undefined/Infinity in the display model.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2];

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const VALS = [0, 0xffffffff, 0x7fffffff, 0x80000000, 1, 2, 0xffff, 0x10000, 0xfffffff0, 0x40000000, 0x1000, 0xffffff00];
export function mutate(buf, R) {
  let b = Uint8Array.from(buf); const n0 = b.length; const rn = k => Math.floor(R() * k); const pick = a => a[rn(a.length)];
  const nops = 1 + rn(3);
  const pos = () => { const r = R(); return r < 0.55 ? rn(Math.min(b.length, 1024)) : r < 0.8 ? rn(Math.min(b.length, 65536)) : rn(b.length); };
  for (let k = 0; k < nops && b.length; k++) {
    const op = rn(9);
    if (op === 0) { const c = 1 + rn(8); for (let i = 0; i < c; i++) b[pos()] ^= 1 << rn(8); }
    else if (op === 1 || op === 2) { const w = pick([1, 2, 4, 4, 8]); const o = pos() & ~(w - 1); const v = R() < 0.7 ? pick(VALS) : (R() < 0.5 ? rn(256) : (b.length - rn(64))); for (let i = 0; i < w && o + i < b.length; i++) b[o + i] = i < 4 ? (v >>> (8 * i)) & 255 : (R() < 0.5 ? 0xff : 0); }
    else if (op === 3) { const cls = rn(5); const cut = cls === 0 ? rn(64) : cls === 1 ? rn(Math.min(b.length, 1024)) : cls === 2 ? rn(b.length) : cls === 3 ? b.length - 1 - rn(8) : (rn(b.length) & ~15) + 1; b = b.slice(0, Math.max(0, cut)); }
    else if (op === 4) { const len = 16 + rn(Math.min(4096, b.length)); const s = rn(b.length), d = rn(b.length); b.copyWithin(d, s, Math.min(b.length, s + len)); }
    else if (op === 5) { const len = 16 + rn(512); const s = rn(b.length), d = rn(b.length); const ins = b.slice(s, s + len); const nb = new Uint8Array(b.length + ins.length); nb.set(b.subarray(0, d)); nb.set(ins, d); nb.set(b.subarray(d), d + ins.length); b = nb; }
    else if (op === 6) { const o = pos() & ~3; if (o + 4 <= b.length) { const v = pick([o, o + 4, 0, 64, b.length]); for (let i = 0; i < 4; i++) b[o + i] = (v >>> (8 * i)) & 255; } }
    else if (op === 7) { // follow a pointer found in the header and damage what it points to
      const o = (rn(Math.min(b.length, 1024)) & ~3); if (o + 4 <= b.length) { const p = (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0; const be = (b[o + 3] | b[o + 2] << 8 | b[o + 1] << 16 | b[o] << 24) >>> 0; const t = pick([p, be]); if (t < b.length) { const q = t + rn(48); if (q < b.length) b[q] ^= 1 << rn(8); if (R() < 0.5 && q + 4 <= b.length) { const v = pick(VALS); for (let i = 0; i < 4; i++) b[q + i] = (v >>> (8 * i)) & 255; } } } }
    else { const o = rn(b.length), len = 1 + rn(32); for (let i = 0; i < len && o + i < b.length; i++) b[o + i] = rn(256); }
  }
  return b;
}

// ---- guards ----
const BIG = 256 * 1024 * 1024;
function installGuards() {
  const wrap = (name, bytes) => { const T = globalThis[name]; globalThis[name] = new Proxy(T, { construct(t, args, nt) { if (typeof args[0] === 'number' && args[0] * bytes > BIG) throw new Error('BIGALLOC ' + name + ' ' + args[0]); return Reflect.construct(t, args, nt); } }); };
  wrap('Uint8Array', 1); wrap('Int8Array', 1); wrap('Uint16Array', 2); wrap('Uint32Array', 4); wrap('Int32Array', 4); wrap('Float64Array', 8); wrap('Float32Array', 4);
  const A = globalThis.Array; globalThis.Array = new Proxy(A, { construct(t, args, nt) { if (args.length === 1 && typeof args[0] === 'number' && args[0] > 32e6) throw new Error('BIGALLOC Array ' + args[0]); return Reflect.construct(t, args, nt); }, apply(t, th, args) { if (args.length === 1 && typeof args[0] === 'number' && args[0] > 32e6) throw new Error('BIGALLOC Array ' + args[0]); return Reflect.apply(t, th, args); } });
}

// ---- the worker under test ----
let waiters = new Map(), nextId = 1, chunks = 0;
export async function loadWorker(which = 'exe') {
  globalThis.onmessage = null; globalThis.FileReaderSync = class { readAsArrayBuffer(b) { return Uint8Array.prototype.slice.call(b.u8).buffer; } };
  globalThis.postMessage = m => { if (m && (m.t === 'listChunk' || m.t === 'listHead') && which === 'pyc') return; if (m && m.id && waiters.has(m.id)) { const w = waiters.get(m.id); waiters.delete(m.id); w(m); } else if (m && m.t === 'listChunk') chunks += (m.text || '').length; };
  const wasmDir = path.join(HERE, '..');
  globalThis.fetch = async u => { const p = fileURLToPath(u instanceof URL ? u : new URL(String(u))); const b = fs.readFileSync(p); return { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  await import(pathToFileURL(path.join(wasmDir, which === 'pyc' ? 'exe-pyc-worker.mjs' : 'exe-worker.mjs')).href);
  const h = globalThis.onmessage;
  return (msg, ms = 6000) => new Promise((res, rej) => { const id = nextId++; const t = setTimeout(() => { waiters.delete(id); rej(new Error('TIMEOUT ' + msg.t)); }, ms); waiters.set(id, m => { clearTimeout(t); res(m); }); h({ data: { ...msg, id } }); });
}
// node's Blob keeps its bytes alive for a long time, which makes a 20,000-input run grow to GBs; this stand-in has the few Blob methods the worker uses
export class FakeBlob { constructor(u8, name) { this.u8 = new Uint8Array(u8.buffer, u8.byteOffset, u8.length); /* a node Buffer's slice() is a view of a shared pool */ this.size = u8.length; this.name = name; } slice(a = 0, b = this.size) { return new FakeBlob(this.u8.subarray(Math.max(0, a), Math.max(0, Math.min(b, this.size)))); }
  async arrayBuffer() { return this.u8.slice().buffer; } stream() { const u = this.u8; return { getReader() { let d = false; return { read: async () => d ? { done: true } : (d = true, { done: false, value: u }), cancel() { } }; } }; } }
const BADTXT = /\bNaN\b|undefined|\[object|Infinity|\bnull\b/;
function checkModel(sum, bugs, tag) {
  const walk = (v, p, inRows) => {
    if (typeof v === 'number') { if (!Number.isFinite(v)) bugs.push(tag + ' non-finite number at ' + p); }
    else if (typeof v === 'string') { if (inRows && BADTXT.test(v)) bugs.push(tag + ' bad text "' + v.slice(0, 60) + '" at ' + p); }
    else if (v == null) { if (inRows) bugs.push(tag + ' null/undefined at ' + p); }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '[' + i + ']', inRows));
    else if (typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], p + '.' + k, inRows);
  };
  walk(sum.info, 'info', true); walk(sum.headers, 'headers', true); walk(sum.sections, 'sections', false);
  for (const s of sum.sections || []) for (const k of ['va', 'vsize', 'off', 'fsize']) if (typeof s[k] !== 'number') bugs.push(tag + ' section ' + s.name + ' ' + k + ' is ' + s[k]);
}
const RAWERR = /RangeError|TypeError|ReferenceError|SyntaxError|BIGALLOC|is not a function|is not iterable|Cannot read|out of bounds|Offset is outside|Invalid (array|typed)/;
export async function exercise(call, bytes, name, expectFmt) {
  const bugs = []; const blob = new FakeBlob(bytes, name);
  const chk = (r, what) => { if (r && r.ok === false && r.raw && RAWERR.test(r.raw)) bugs.push(what + ': ' + String(r.raw).split('\n').slice(0, 2).join(' | ')); else if (r && r.ok === false && r.err && RAWERR.test(r.err)) bugs.push(what + ': ' + r.err); return r; };
  const o = chk(await call({ t: 'open', file: blob, opts: {} }), 'open');
  if (!o.ok) return bugs; const sum = o.sum; checkModel(sum, bugs, 'model');
  if (sum.parseFail) bugs.push('parser threw (file fell back to raw bytes): ' + sum.parseFail.split('\n').slice(0, 2).join(' | '));
  if (expectFmt && sum.format !== expectFmt) bugs.push('seed file no longer recognised: ' + sum.format + ' instead of ' + expectFmt);
  const pageChk = r => { for (const x of r.rows || []) { if (x.k === 'i') { if (!Number.isFinite(x.a) || typeof x.m !== 'string' || !(x.size > 0)) bugs.push('bad insn row ' + JSON.stringify(x).slice(0, 100)); } } };
  try {
    if (sum.isJava) {
      for (const q of [{ t: 'jclass' }, { t: 'jcp', from: 0, count: 50 }, { t: 'jmem', kind: 'method', from: 0, count: 50 }, { t: 'jmem', kind: 'field', from: 0, count: 50 }, { t: 'jattrs', scope: 'class', from: 0, count: 50 }, { t: 'jbsm', from: 0, count: 50 }, { t: 'jcount' }, { t: 'jrows', from: 0, count: 60 }, { t: 'jcp', q: 'a', from: 0, count: 20 }])
        chk(await call(q), q.t);
      const mm = await call({ t: 'jmem', kind: 'method', from: 0, count: 1 }); for (let i = 0; i < Math.min(mm.total || 0, 3); i++) { chk(await call({ t: 'jmethod', kind: 'method', i }), 'jmethod'); chk(await call({ t: 'jattrs', scope: 'method', i, from: 0, count: 50 }), 'jattrs method'); }
      chk(await call({ t: 'listing' }, 20000), 'listing'); return bugs;
    }
    if (sum.format === 'WASM') {
      for (const q of [{ op: 'info' }, { op: 'names' }, { op: 'secs', from: 0, count: 50 }, { op: 'types', from: 0, count: 50 }, { op: 'imports', from: 0, count: 50 }, { op: 'exports', from: 0, count: 50 }, { op: 'funcs', from: 0, count: 50 }, { op: 'code', fi: 0, from: 0, count: 100 }, { op: 'code', fi: 1, from: 0, count: 100 }, { op: 'glist', what: 'globals', from: 0, count: 50 }, { op: 'glist', what: 'data', from: 0, count: 50 }, { op: 'glist', what: 'elems', from: 0, count: 50 }, { op: 'glist', what: 'tables', from: 0, count: 50 }, { op: 'funcs', q: 'a', from: 0, count: 20 }])
        chk(await call({ t: 'wasm', ...q }), 'wasm ' + q.op);
      chk(await call({ t: 'listing' }, 20000), 'listing'); return bugs;
    }
    if (sum.isArchive) {
      chk(await call({ t: 'members', from: 0, count: 50, scan: true }), 'members'); chk(await call({ t: 'archsyms', from: 0, count: 50 }), 'archsyms');
      const mr = await call({ t: 'members', from: 0, count: 3 }); for (const r of (mr.rows || []).slice(0, 2)) { chk(await call({ t: 'openMember', i: r.i }), 'openMember'); chk(await call({ t: 'back' }), 'back'); }
      return bugs;
    }
    const start = sum.entry || (sum.sections.find(s => s.kind === 'code') || {}).va || 0;
    for (let i = 0; i < Math.min(sum.sections.length, 6); i++) { chk(await call({ t: 'hex', sec: i, from: 0, rows: 16 }), 'hex'); chk(await call({ t: 'entropy', sec: i }), 'entropy'); }
    chk(await call({ t: 'hexFile', from: 0, rows: 20 }), 'hexFile');
    for (const [addr, dir] of [[start, 'down'], [start + 40, 'up']]) pageChk(chk(await call({ t: 'page', addr, count: 40, dir }), 'page ' + dir));
    chk(await call({ t: 'where', addr: start }), 'where');
    for (const w of ['imports', 'exports', 'funcs']) { const r = chk(await call({ t: 'list', what: w, from: 0, count: 50 }), 'list ' + w); for (const x of r.rows || []) if (x && typeof x === 'object') for (const k of ['name', 'lib']) if (k in x && typeof x[k] !== 'string') bugs.push('list ' + w + ' ' + k + ' type ' + typeof x[k]); }
    chk(await call({ t: 'list', what: 'imports', q: 'a', from: 0, count: 10 }), 'list q'); chk(await call({ t: 'find', q: 'main' }), 'find');
    if (sum.hasRes) { const r = chk(await call({ t: 'resources' }), 'resources'); for (const it of (r.items || []).slice(0, 12)) chk(await call({ t: 'restext', item: it }), 'restext'); }
    chk(await call({ t: 'off2va', off: 0x200 }), 'off2va'); chk(await call({ t: 'va2sec', va: start }), 'va2sec'); chk(await call({ t: 'sizeEstimate' }), 'sizeEstimate');
    const ss = chk(await call({ t: 'strscan', q: '' }), 'strscan'); if (ss.n) chk(await call({ t: 'strrows', from: 0, count: 20 }), 'strrows');
    chk(await call({ t: 'strscan', q: 'a' }), 'strscan q');
    chk(await call({ t: 'listing' }, 20000), 'listing');
  } catch (e) { bugs.push('harness: ' + e.message); }
  return bugs;
}

export async function exercisePyc(call, bytes, name) {
  const bugs = []; const blob = new FakeBlob(bytes, name);
  const chk = (r, what) => { if (r && r.ok === false && r.raw && RAWERR.test(r.raw)) bugs.push(what + ': ' + String(r.raw).split('\n').slice(0, 2).join(' | ')); return r; };
  const o = chk(await call({ t: 'open', file: blob }), 'open'); if (!o.ok) return bugs; const sm = o.summary; walkNum(sm, bugs);
  try {
    const c = chk(await call({ t: 'codes', from: 0, count: 50 }), 'codes'); const ids = (c.rows || []).slice(0, 4).map(r => r.id);
    for (const id of ids) { chk(await call({ t: 'codeInfo', code: id }), 'codeInfo'); chk(await call({ t: 'consts', code: id, from: 0, count: 50 }), 'consts'); const d = chk(await call({ t: 'dis', code: id, from: 0, count: 80 }), 'dis'); for (const r of (d.rows || [])) if (typeof r.op !== 'string' || !Number.isFinite(r.off)) bugs.push('bad dis row ' + JSON.stringify(r).slice(0, 80)); chk(await call({ t: 'locate', code: id, off: 6 }), 'locate'); }
    chk(await call({ t: 'strs', q: '', from: 0, count: 30 }), 'strs'); chk(await call({ t: 'strs', q: 'a', from: 0, count: 30 }), 'strs q'); chk(await call({ t: 'sizeEstimate' }), 'sizeEstimate');
    chk(await call({ t: 'listing', code: null, name: name }, 20000), 'listing');
  } catch (e) { bugs.push('harness: ' + e.message); }
  return bugs;
}
function walkNum(v, bugs, p = '') { if (typeof v === 'number') { if (!Number.isFinite(v)) bugs.push('non-finite number at ' + p); } else if (v && typeof v === 'object') for (const k of Object.keys(v)) walkNum(v[k], bugs, p + '.' + k); }
// ---- child ----
async function child() {
  const [, , , dir, fmt, start0, count0] = process.argv; const start = +start0, count = +count0;
  installGuards();
  const EXP = { elf: 'ELF', pe: 'PE', coff: 'PE', macho: 'MachO', class: 'JAVA', wasm: 'WASM', ar: 'AR', omf: 'OMF' };
  const files = fs.readdirSync(path.join(dir, fmt)).sort().map(f => ({ f, b: fs.readFileSync(path.join(dir, fmt, f)), expect: /\.(o|obj)$/.test(f) && fmt === 'wasm' ? 'WASM' : EXP[fmt] }));
  const call = await loadWorker(fmt === 'pyc' ? 'pyc' : 'exe');
  for (let idx = start; idx < start + count; idx++) {
    const seed = files[idx % files.length]; const R = rng(0x9e3779b1 ^ Math.imul(idx + 1, 0x85ebca6b));
    const data = idx < files.length ? seed.b : mutate(seed.b, R);
    process.stdout.write('I ' + idx + '\n'); const t0 = performance.now(); let bugs;
    try { bugs = fmt === 'pyc' ? await exercisePyc(call, data, seed.f) : await exercise(call, data, seed.f, idx < files.length ? seed.expect : null); } catch (e) { bugs = ['exercise threw ' + e.message]; }
    const dt = performance.now() - t0; if (dt > 2000) bugs.push('SLOW ' + Math.round(dt) + ' ms');
    if (bugs.length) { const out = path.join(process.env.FUZZ_OUT || '.', `bug-${fmt}-${idx}${path.extname(seed.f)}`); fs.writeFileSync(out, data); process.stdout.write('BUG ' + idx + ' ' + JSON.stringify(bugs.slice(0, 3)) + '\n'); }
    if (idx % 200 === 0 && global.gc) global.gc();
    if (process.env.FUZZ_MEM) { const mu = process.memoryUsage(); process.stdout.write('M ' + idx + ' heap ' + Math.round(mu.heapUsed / 1e6) + ' MB rss ' + Math.round(mu.rss / 1e6) + ' MB ' + Math.round(dt) + ' ms ' + data.length + ' B\n'); }
  }
  process.stdout.write('DONE\n'); process.exit(0);
}

// ---- parent ----
async function run() {
  const [, , , dir, countS, ...fmts0] = process.argv; const count = +countS; const fmts = fmts0.length ? fmts0 : fs.readdirSync(dir).sort();
  let total = 0, nbugs = 0, hangs = 0; const seen = new Map();
  for (const fmt of fmts) {
    let idx = 0, nb = 0, nh = 0; const nfiles = fs.readdirSync(path.join(dir, fmt)).length; if (!nfiles) continue;
    while (idx < count) {
      const last = await new Promise(resolve => {
        const c = spawn(process.execPath, ['--expose-gc', '--max-old-space-size=1024', fileURLToPath(import.meta.url), 'child', dir, fmt, String(idx), String(count - idx)], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
        let cur = idx, buf = ''; let timer = setTimeout(kill, 8000); let finished = false;
        function kill() { if (finished) return; finished = true; nh++; hangs++; const msg = `HANG ${fmt} idx ${cur} (no progress for 8 s)`; console.log(msg); try { c.kill('SIGKILL'); } catch (e) { } resolve(cur + 1); }
        c.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const ln = buf.slice(0, i); buf = buf.slice(i + 1); clearTimeout(timer); timer = setTimeout(kill, 8000);
          if (ln.startsWith('I ')) cur = +ln.slice(2); else if (ln.startsWith('BUG ')) { nb++; nbugs++; const key = ln.replace(/^BUG \d+ /, '').replace(/\d+/g, 'N').slice(0, 160); const k = fmt + ' ' + key; seen.set(k, (seen.get(k) || 0) + 1); if (seen.get(k) <= 2) console.log(fmt + ' ' + ln); } }
        });
        c.on('exit', code => { if (finished) return; finished = true; clearTimeout(timer); if (code !== 0 && !buf.includes('DONE')) { console.log(`CRASH ${fmt} idx ${cur} exit ${code}`); nbugs++; resolve(cur + 1); } else resolve(count); });
      });
      idx = last;
    }
    total += count; console.log(`format ${fmt}: ${count} inputs, bugs ${nb}, hangs ${nh}`);
  }
  console.log(`TOTAL ${total} inputs, bug reports ${nbugs}, hangs ${hangs}, distinct signatures ${seen.size}`); for (const [k, v] of seen) console.log('  ' + v + 'x ' + k);
  process.exit(nbugs || hangs ? 1 : 0);
}
if (mode === 'child') child(); else if (mode === 'run') run();
