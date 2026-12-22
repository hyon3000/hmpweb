// HMP executable viewer worker (MIT). All file access is windowed through Blob.slice; nothing is ever executed.
import { Src, SV, damage, hex, ARCH, sectionKind, RAW_CHOICES, cstr } from './exe-core.mjs?v=eb1f56c6';
import { parseELF } from './exe-elf.mjs?v=07564f4f';
import { parsePE, peResources, peResourceText } from './exe-pe.mjs?v=a01aa901';
import { parseMachO, machoSniff } from './exe-macho.mjs?v=5dc612c5';
import { parseAR, arSymbols, arMemberInfo, arSniff } from './exe-ar.mjs?v=e92bd6b0';
import { sniffText, parseImageText, guessArch, rawModel } from './exe-raw.mjs?v=21aa1963';
import { omfSniffLib, omfSniffObj, parseOMFLib, parseOMFObj, omfMemberInfo, omfSummary, omfHandle } from './exe-omf.mjs?v=0c0af069';
import { implibProbe, implibHandle, undecorate } from './exe-implib.mjs?v=7172e319';
import { javaWanted, openJava, javaOp, javaListing, javaInfoRows } from './exe-java.mjs?v=67b9e750';
import { prepare, makeCtx, decodeForward, decodeBefore, enrich, hexRows, scanStrings, sampleEntropy, vaToOff, funcAt, funcEnd } from './exe-decode.mjs?v=ef2841bc';
class Fold { constructor() { this.all = false; this.set = new Set(); this.except = new Set(); } has(v) { return this.all ? !this.except.has(v) : this.set.has(v); } get size() { return this.all ? 0 : this.set.size; } [Symbol.iterator]() { return this.all ? [][Symbol.iterator]() : this.set[Symbol.iterator](); } }
let W = null, stack = [], strIdx = null, cancelFlag = { c: 0 }; const post = (m, t) => postMessage(m, t);
const friendly = e => 'This file could not be read as an executable (' + (e && e.message ? e.message : e) + ').';
async function cortexSetup(M, keepBase, src) {
  try {
    const mg = await import('./mcu/mcu-disasm.mjs?v=e3bf1730'); const sec0 = M.sections[0]; const head = await (M.srcOverride || src).read(sec0.off, 4096); const info = mg.cortexMInfo(head, { maxVectors: 128 }); if (!info || !info.valid) return;
    const base = keepBase ? sec0.va : (M.hexKind ? sec0.va : (info.flashBase || 0x08000000)); sec0.va = base; M.imageBase = base; M.cortexM = true;
    const vlen = Math.min(info.vectorCount * 4, sec0.fsize); const names = new Map(); let defName = false;
    for (const v of info.vectors) { if (v.index === 0 || !v.thumb || !v.value) continue; const a = v.value & ~1; if (names.has(a)) continue; let n = v.isDefault ? 'Default_Handler' : v.name.replace(/[^A-Za-z0-9]+/g, '_') + '_Handler'; if (v.isDefault && defName) continue; if (v.isDefault) defName = true; names.set(a, n); M.symbols.push({ va: a, size: 0, name: n, f: true }); }
    M.entry = info.resetHandler != null ? info.resetHandler & ~1 : base;
    if (vlen > 0 && vlen < sec0.fsize) { const rest = { ...sec0, name: '.text', va: base + vlen, vsize: sec0.fsize - vlen, off: sec0.off + vlen, fsize: sec0.fsize - vlen, x: true }; Object.assign(sec0, { name: '.isr_vector', vsize: vlen, fsize: vlen, x: false, type: 'vector table' }); M.sections.splice(1, 0, rest); }
    M.info = M.info.filter(x => x[0] !== 'Note').concat([['Cortex-M', 'Vector table: initial stack pointer ' + hex(info.spInitial) + ', reset handler ' + hex(M.entry) + (info.family === 'stm32' ? ' (looks like STM32)' : '') + '. Peripheral register names are shown in comments.']]);
    M.periph = a => { const r = mg.nameForAddress(a, 'f4'); return r ? r.text : null; };
    M.info = M.info.map(x => x[0] === 'Base address' ? ['Base address', hex(base)] : x);
  } catch (e) { }
}
// Java .class files (JVMS 4): a read-only model; the bytecode is decoded only when a method is selected.
function javaModel(J, src, name, size) { return { format: 'JAVA', fmtName: 'Java class file', isJava: true, J, archKey: null, bits: null, entry: 0, imageBase: 0, sections: [], exec: [], imports: [], exports: [], headers: [], info: javaInfoRows(J), fl: [], warn: J.damageText(), S: src, origSrc: src, fileName: name, fileSize: size, fat: null, members: null, isArchive: false }; }
// Architecture of a raw or Intel HEX / S-record image. The generic byte-pattern guess (exe-raw.mjs) is noisy (random bytes score as Thumb at about 20 per KB), so it counts as clear only for a Cortex-M vector table or dense code (25+ per KB). Otherwise the MCU guesser (mcu/) decides: a hint of 0.75+ always wins, a weak one (0.2+) only for 16-bit HEX/S-record images (addresses below 0x10000; AVR EEPROM/fuse areas at 0x800000+ are ignored).
const MCU_KEY = { avr: 'avr', '8051': 'i8051', pic12: 'pic12', pic16: 'pic16', pic18: 'pic18', z80: 'z80', '6502': 'm6502', 'cortex-m': 'thumb' };
async function pickImageArch(sample, hexSmall) {
  const G = guessArch(sample); const bv = G.scores[G.arch] || 0; const dens = bv / (Math.max(sample.length, 256) / 1024);
  const clear = G.arch === 'thumb' ? !!G.cortexM : (G.confident && dens >= 25);
  let top = null; try { const mg = await import('./mcu/mcu-disasm.mjs?v=e3bf1730'); const t = mg.guessArch(sample.subarray(0, 65536))[0]; if (t && MCU_KEY[t.arch]) top = { key: MCU_KEY[t.arch], score: t.score }; } catch (e) { }
  if (!clear && top) { if (top.score >= 0.75) return { key: top.key, probably: top.score < 0.9, conf: top.score >= 0.9 }; if (hexSmall && top.score >= 0.2) return { key: top.key, probably: true, conf: false }; }
  return { key: G.arch, probably: false, conf: !!G.confident };
}
const detectText = key => 'Detected: ' + ARCH[key].name.replace(/ \(.*\)$/, '') + ' (probably) - change in the Architecture menu';
async function build(file, opts, name) {
  const src = new Src(file); const head = await src.read(0, 4096); let M = null; damage.oob = 0; let failNote = '', failErr = null;
  try {
  if (javaWanted(head, name, file.size)) M = javaModel(await openJava(file, name), src, name, file.size);
  else if (await arSniff(src)) { M = await parseAR(src, null); if (M) await implibProbe(src, M); }
  else if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) M = await parseELF(src);
  else if (await machoSniff(src)) M = await parseMachO(src, opts);
  else if (await omfSniffLib(src, head)) M = await parseOMFLib(src);
  else if (await omfSniffObj(src, head)) M = await parseOMFObj(src, name);
  else if (head[0] === 0x4d && head[1] === 0x5a) { M = await parsePE(src); }
  else if (head[0] === 0 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d) { M = await (await import('./exe-wasm.mjs?v=6f5e041c')).parseWasm(src, name); }
  else {
    const tk = await sniffText(src);
    if (tk) { const r = await parseImageText(src, tk); if (r.error) { M = rawModel(src, 'x86_64', 0, { fmtName: 'Hex text file (shown as raw bytes)', note: r.error }); } else {
      const auto = !(opts.arch && opts.arch !== 'auto'); const sample = await new Src(r.blob).read(0, 262144); let a = auto ? null : opts.arch; let probably = false, conf = true;
      if (auto) { const hexSmall = r.sections.filter(s => s.va < 0x800000).every(s => s.va + s.vsize <= 0x10000); const p = await pickImageArch(sample, hexSmall); a = p.key; probably = p.probably; conf = p.conf; }
      M = rawModel(src, a, 0, { sections: r.sections, entry: r.entry != null ? r.entry : r.sections[0].va, auto, fmtName: tk === 'ihex' ? 'Intel HEX image' : 'Motorola S-record image', note: r.bad ? r.bad + ' damaged lines were skipped.' : '' });
      M.srcOverride = new Src(r.blob); M.hexKind = tk; M.rawChoice = true; M.archKey = a;
      if (auto) M.guess = { arch: a, confident: conf }; if (probably) M.warn = detectText(a);
    } }
    else {
      const dv = new SV(head.buffer, head.byteOffset, head.byteLength); const mc = dv.getUint16(0, true);
      if ([0x8664, 0x14c, 0xaa64, 0x1c4, 0x1c0].includes(mc) && dv.getUint16(2, true) > 0 && dv.getUint16(2, true) < 2000 && /\.(obj|o)$/i.test(name || '')) M = await parsePE(src);
    }
  }
  } catch (e) { M = null; failErr = e; failNote = 'The structure of this file is damaged and could not be read as an executable, so it is shown as raw bytes.'; }
  if (!M && !failNote) { const k = head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46 ? 'ELF' : head[0] === 0x4d && head[1] === 0x5a ? 'PE' : ''; if (k === 'ELF') failNote = 'The ELF header of this file is damaged or cut short, so it is shown as raw bytes.'; }
  if (!M) {
    const sample = await src.read(0, 262144); const guess = guessArch(sample); const auto = !(opts.arch && opts.arch !== 'auto'); let key = auto ? guess.arch : opts.arch; let probably = false, conf = guess.confident;
    if (auto) { const p = await pickImageArch(sample, false); key = p.key; probably = p.probably; conf = p.conf; }
    M = rawModel(src, key, opts.base != null ? opts.base : 0, { auto }); M.guess = { arch: key, confident: auto ? conf : (guess.confident || key !== guess.arch), mcu: key !== guess.arch };
    if (probably) M.warn = detectText(key);
    if (key === 'thumb') await cortexSetup(M, opts.base != null, src);
    if (failNote) M.warn = (M.warn ? M.warn + ' ' : '') + failNote; if (failErr) M.parseFail = String(failErr && failErr.stack || failErr);
  }
  if (M.hexKind && M.archKey === 'thumb') await cortexSetup(M, true, src);
  if (damage.oob > 0 && (M.format === 'ELF' || M.format === 'PE' || M.format === 'MachO' || M.format === 'AR')) M.warn = (M.warn ? M.warn + ' ' : '') + 'This file is cut short or damaged: some of its tables point past the end of the file, so only the readable part is shown.';
  M.fileName = name; M.fileSize = file.size; M.S = M.srcOverride || M.S || src; M.origSrc = src;
  if (!M.isArchive && !M.isJava && M.format !== 'WASM') { prepare(M); }
  return M;
}
function summary(M) {
  const sec = M.sections.map((s, i) => ({ i, name: s.name, va: s.va, vsize: s.vsize, off: s.off, fsize: s.fsize, r: s.r, w: s.w, x: s.x, nobits: s.nobits, kind: sectionKind(s), type: s.type, alloc: s.alloc !== false }));
  return { ...omfSummary(M), isJava: !!M.isJava, format: M.format, fmtName: M.fmtName, archKey: M.archKey, archName: M.archKey ? ARCH[M.archKey].name : (M.importLib ? 'Several machine types (see the Imports tab)' : '(not supported)'), bits: M.bits, entry: M.entry, imageBase: M.imageBase, size: M.fileSize, info: M.info, sections: sec, headers: M.headers, nImports: M.imports.length, nExports: M.exports.length, nFuncs: M.fcount || 0, isArchive: !!M.isArchive, rawChoice: !!M.rawChoice, warn: M.warn || '', parseFail: M.parseFail || '', hasRes: !!M.resourceDir, isObj: !!M.isObj, dotnet: !!M.dotnet, cortexM: !!M.cortexM, hexKind: M.hexKind || '', fat: M.fat ? M.fat.map((x, i) => ({ i, cpu: x.cpu, picked: i === M.fat.pick })) : null, timestamp: M.timestamp || 0, subsystem: M.subsystem || '', signed: !!M.signed, thin: !!M.thin, isCore: !!M.isCore, guess: M.guess ? { arch: M.guess.arch, confident: M.guess.confident } : null, firstExec: M.exec && M.exec[0] ? M.exec[0].va : null, inArchive: stack.length > 0 };
}
async function ensureCtx() { if (!W.ctx) W.ctx = await makeCtx(W.M, W.M.S); return W.ctx; }
const lists = {};
function flatImports(M) { return M.imports.slice().sort((a, b) => a.lib.localeCompare(b.lib) || (a.ordinal || 0) - (b.ordinal || 0) || a.name.localeCompare(b.name)); }
function listFor(what, q) {
  const M = W.M; const key = what + '|' + (q || ''); if (W.listCache && W.listCache.key === key) return W.listCache.rows; let rows;
  const qq = (q || '').toLowerCase();
  if (what === 'imports') rows = flatImports(M).filter(r => !qq || (r.lib + '!' + r.name).toLowerCase().includes(qq));
  else if (what === 'exports') rows = M.exports.filter(r => !qq || (r.name || '').toLowerCase().includes(qq));
  else if (what === 'funcs') rows = (M.fl || []).filter(r => !qq || r.name.toLowerCase().includes(qq) || r.va.toString(16).includes(qq.replace(/^0x/, '')));
  else rows = [];
  W.listCache = { key, rows }; return rows;
}
async function handle(m) {
  const id = m.id; const reply = (d, t) => post({ id, ...d }, t);
  try {
    switch (m.t) {
      case 'open': { stack = []; const M = await build(m.file, m.opts || {}, m.file.name); W = { M, file: m.file, ctx: null, opts: m.opts || {}, fold: new Fold() }; strIdx = null; W.listCache = null; reply({ ok: true, sum: summary(M) }); if (M.isArchive) archIndex(); break; }
      case 'openMember': { const P = W; const mm = P.M.members; const i = m.i; if (P.M.thin) throw new Error('This is a thin archive: its members are separate files.'); const blob = P.M.origSrc.blob.slice(mm.dataOff[i], mm.dataOff[i] + mm.size[i]); const info = await arMemberInfo(P.M.origSrc, P.M, i);
        const M = await build(blob, {}, mm.name[i]); stack.push(P); W = { M, file: blob, ctx: null, opts: {}, memberName: mm.name[i], fold: new Fold() }; M.fileName = mm.name[i]; strIdx = null; reply({ ok: true, sum: summary(M), member: mm.name[i], importInfo: info.imp || null }); break; }
      case 'back': { if (!stack.length) { reply({ ok: false, err: 'There is no archive to go back to.' }); break; } W = stack.pop(); strIdx = null; reply({ ok: true, sum: summary(W.M) }); break; }
      case 'page': {
        const ctx = await ensureCtx(); const M = W.M; let addr = m.addr, rows = [], next = addr; const collapsed = W.fold;
        if (!ctx.dis) { reply({ ok: true, rows: [{ k: 'n', text: 'This file uses an architecture that this viewer cannot disassemble yet.' }], next: addr }); break; }
        if (m.dir === 'up') { rows = await decodeBefore(ctx, addr, m.count, W.fold); await enrich(ctx, rows); reply({ ok: true, rows, first: rows.length ? rows[0].a : addr }); break; }
        const r = await decodeForward(ctx, addr, m.count, collapsed); await enrich(ctx, r.rows); reply({ ok: true, rows: r.rows, next: r.next }); break; }
      case 'fold': { const f = W.fold; if (m.all != null) { f.all = !!m.all; f.set.clear(); f.except.clear(); } else if (f.all) { if (m.on) f.except.delete(m.va); else f.except.add(m.va); } else if (m.on) f.set.add(m.va); else f.set.delete(m.va); reply({ ok: true }); break; }
      case 'where': { // which exec region / function contains addr; clamp
        const M = W.M; const r = M.exec.find(x => m.addr >= x.va && m.addr < x.va + x.fsize); const f = funcAt(M, m.addr); reply({ ok: true, inCode: !!r, func: f ? { va: f.va, name: f.name, end: funcEnd(M, f) } : null, nextCode: (M.exec.find(x => x.va > m.addr) || {}).va, regions: M.exec.map(x => [x.va, x.va + x.fsize, x.name]) }); break; }
      case 'hex': { const M = W.M; const s = M.sections[m.sec]; const rows = await hexRows(M.S, s.off + m.from * 16, m.rows, s.va + m.from * 16, s.nobits); reply({ ok: true, rows }); break; }
      case 'hexFile': { const rows = await hexRows(W.M.S, m.from * 16, m.rows, m.from * 16, false); reply({ ok: true, rows, total: Math.ceil(W.M.S.size / 16) }); break; }
      case 'entropy': { const s = W.M.sections[m.sec]; reply({ ok: true, v: await sampleEntropy(W.M.S, s) }); break; }
      case 'list': { const rows = listFor(m.what, m.q); reply({ ok: true, total: rows.length, rows: rows.slice(m.from, m.from + m.count).map(r => r) }); break; }
      case 'members': { const mm = W.M.members; if (!W.M.done && m.scan) await W.M.scan(100); const out = []; for (let i = m.from; i < Math.min(mm.n, m.from + m.count); i++) { const inf = W.M.omfLib ? await omfMemberInfo(W.M.origSrc, W.M, i) : await arMemberInfo(W.M.origSrc, W.M, i); out.push({ i, name: mm.name[i], size: mm.size[i], date: mm.date[i], off: mm.dataOff[i], kind: inf.kind, detail: inf.detail }); } reply({ ok: true, total: mm.n, done: W.M.done, rows: out }); break; }
      case 'archsyms': { const r = await arSymbols(W.M.origSrc, W.M, m.from, m.count); if (W.M.importLib) for (const x of r.rows) { const d = undecorate(x.name); x.note = d.note; x.display = d.display; } reply({ ok: true, ...r }); break; }
      case 'strscan': { cancelFlag = { c: 0 }; const my = cancelFlag; const r = await scanStrings(W.M.S, { filter: m.q || '', cap: 5e6 }, d => post(Object.assign({ id: 0 }, d)), () => my.c); strIdx = r; reply({ ok: true, n: r.n, capped: r.capped, cancelled: !!my.c }); break; }
      case 'strcancel': { cancelFlag.c = 1; reply({ ok: true }); break; }
      case 'strrows': { if (!strIdx) { reply({ ok: true, rows: [], total: 0 }); break; } const out = []; const S = W.M.S; for (let i = m.from; i < Math.min(strIdx.n, m.from + m.count); i++) { const l = strIdx.lens[i], wide = !!(l & 0x80000000), len = l & 0x7fffffff; const u = await S.read(strIdx.offs[i], Math.min(wide ? len * 2 : len, 400)); let t = ''; if (wide) for (let k = 0; k + 1 < u.length; k += 2) t += String.fromCharCode(u[k]); else for (let k = 0; k < u.length; k++) t += String.fromCharCode(u[k]); out.push({ off: strIdx.offs[i], t, wide, len }); } reply({ ok: true, rows: out, total: strIdx.n }); break; }
      case 'off2va': { const M = W.M; const off = m.off; const s = M.sections.find(x => x.fsize > 0 && x.alloc !== false && off >= x.off && off < x.off + x.fsize); reply({ ok: true, va: s ? s.va + (off - s.off) : null, sec: s ? M.sections.indexOf(s) : -1, secOff: s ? off - s.off : 0 }); break; }
      case 'va2sec': { const M = W.M; const loc = vaToOff(M, m.va); reply({ ok: true, sec: loc ? M.sections.indexOf(loc.sec) : -1, off: loc ? loc.off : null, secOff: loc ? loc.off - loc.sec.off : 0 }); break; }
      case 'find': { const M = W.M; const q = (m.q || '').trim(); const out = []; const lq = q.toLowerCase(); if (/^(0x)?[0-9a-f]+$/i.test(q)) { out.push({ va: parseInt(q.replace(/^0x/i, ''), 16), name: 'address' }); } for (const f of (M.fl || [])) { if (f.name.toLowerCase().includes(lq)) { out.push({ va: f.va, name: f.name }); if (out.length > 40) break; } } reply({ ok: true, rows: out }); break; }
      case 'resources': { const r = await peResources(W.M.S, W.M); reply({ ok: true, items: r.items }); break; }
      case 'restext': { reply({ ok: true, text: await peResourceText(W.M.S, W.M, m.item) }); break; }
      case 'listing': { cancelFlag = { c: 0 }; const my = cancelFlag; if (W.M.isJava) await javaSave(my, id); else if (W.M.format === 'WASM') await (await import('./exe-wasm.mjs?v=6f5e041c')).wasmListing(W.M, m, my, post, id); else await listing(m, my, id); break; }
      case 'wasm': { reply(await (await import('./exe-wasm.mjs?v=6f5e041c')).wasmRequest(W.M, m)); break; }
      case 'cancel': { cancelFlag.c = 1; reply({ ok: true }); break; }
      case 'jclass': case 'jcp': case 'jmem': case 'jmethod': case 'jattrs': case 'jbsm': case 'jcount': case 'jrows': case 'jfold': case 'jlocate': case 'jgo': {
        reply(await javaOp(W.M.J, m, pct => post({ id: 0, t: 'progress', what: 'jcount', pct }))); break; }
      case 'sizeEstimate': { const M = W.M; if (M.isJava) { reply({ ok: true, codeBytes: M.fileSize, estimate: M.fileSize * 6 }); break; } let bytes = 0; for (const s of M.exec) bytes += s.fsize; reply({ ok: true, codeBytes: bytes, estimate: bytes * 9 }); break; }
      default: { const r = (await omfHandle(m, W)) || (await implibHandle(m, W)); reply(r || { ok: false, err: 'unknown' }); }
    }
  } catch (e) { post({ id, ok: false, err: friendly(e), raw: String(e && e.stack || e) }); }
}
async function archIndex() { const M = W.M; try { let n = 0; while (!(await M.scan(120))) { post({ id: 0, t: 'progress', what: 'members', n: M.members.n, done: false }); await new Promise(r => setTimeout(r, 0)); if (W.M !== M) return; } post({ id: 0, t: 'progress', what: 'members', n: M.members.n, done: true }); } catch (e) { } }
// objdump-style listing, streamed section by section in text chunks
async function javaSave(my, id) { let total = 0; const ok = await javaListing(W.M.J, (t, pct) => { total += t.length; post({ id: 0, t: 'listChunk', text: t, pct }); }, () => my.c); post({ id, ok: true, total, cancelled: !ok }); }
async function listing(m, my, id) {
  const ctx = await ensureCtx(); const M = W.M; const secs = m.sec != null ? [M.exec[m.sec]] : M.exec; const CH = 2048; let total = 0;
  post({ id: 0, t: 'listHead', text: '; HMP executable listing\n; file: ' + M.fileName + '\n; format: ' + M.fmtName + '\n; architecture: ' + (M.archKey ? ARCH[M.archKey].name : '?') + '\n; entry: ' + hex(M.entry) + '\n\n' });
  for (const s of secs) { post({ id: 0, t: 'listChunk', text: '; Disassembly of section ' + s.name + '\n\n' }); let cur = s.va; const end = s.va + s.fsize;
    while (cur < end) { if (my.c) { post({ id, ok: true, cancelled: true }); return; }
      const r = await decodeForward(ctx, cur, 2000, null, end); await enrich(ctx, r.rows); let t = ''; for (const x of r.rows) { if (x.k === 'l') t += '\n' + x.a.toString(16).padStart(16, '0') + ' <' + x.name + '>:\n'; else if (x.k === 'i') t += '  ' + x.a.toString(16).padStart(8, ' ') + ':\t' + x.b.padEnd(24) + '\t' + x.m + (x.o ? ' ' + x.o : '') + (x.c ? '\t; ' + x.c : '') + '\n'; }
      total += r.rows.length; post({ id: 0, t: 'listChunk', text: t, pct: (cur - s.va) / s.fsize, secName: s.name }); if (r.next <= cur) break; cur = r.next; await new Promise(r2 => setTimeout(r2, 0)); }
    post({ id: 0, t: 'listChunk', text: '\n' }); }
  post({ id, ok: true, total });
}
onmessage = e => handle(e.data);
