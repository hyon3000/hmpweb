import { SV, u64, cstr, hex } from './exe-core.mjs?v=eb1f56c6';
const CPU = { 7: 'x86_32', 0x01000007: 'x86_64', 12: 'arm', 0x0100000c: 'aarch64', 18: 'ppc32', 0x01000012: 'ppc64' };
const CPUN = { 7: 'i386', 0x01000007: 'x86_64', 12: 'ARM', 0x0100000c: 'ARM64', 18: 'PowerPC', 0x01000012: 'PowerPC64', 0x0200000c: 'ARM64_32' };
const FT = { 1: 'OBJECT', 2: 'EXECUTE', 3: 'FVMLIB', 4: 'CORE', 5: 'PRELOAD', 6: 'DYLIB', 7: 'DYLINKER', 8: 'BUNDLE', 9: 'DYLIB_STUB', 10: 'DSYM', 11: 'KEXT_BUNDLE' };
const LC = { 1: 'SEGMENT', 2: 'SYMTAB', 3: 'SYMSEG', 4: 'THREAD', 5: 'UNIXTHREAD', 0xb: 'DYSYMTAB', 0xc: 'LOAD_DYLIB', 0xd: 'ID_DYLIB', 0xe: 'LOAD_DYLINKER', 0x1b: 'UUID', 0x19: 'SEGMENT_64', 0x1d: 'CODE_SIGNATURE', 0x26: 'FUNCTION_STARTS', 0x2a: 'SOURCE_VERSION', 0x32: 'BUILD_VERSION', 0x24: 'VERSION_MIN_MACOSX', 0x25: 'VERSION_MIN_IPHONEOS', 0x80000018: 'LOAD_WEAK_DYLIB', 0x8000001c: 'RPATH', 0x80000022: 'DYLD_INFO_ONLY', 0x80000028: 'MAIN', 0x8000001f: 'REEXPORT_DYLIB', 0x80000033: 'DYLD_EXPORTS_TRIE', 0x80000034: 'DYLD_CHAINED_FIXUPS', 0x1e: 'SEGMENT_SPLIT_INFO', 0x29: 'DATA_IN_CODE', 0x2b: 'DYLIB_CODE_SIGN_DRS', 0x2d: 'LINKER_OPTION', 0x2e: 'LINKER_OPTIMIZATION_HINT', 0x2f: 'VERSION_MIN_TVOS', 0x30: 'VERSION_MIN_WATCHOS', 0x31: 'NOTE', 0x80000023: 'LOAD_UPWARD_DYLIB' };
export async function machoSniff(src) {
  const m = await src.read(0, 8); if (m.length < 8) return null; const D = new SV(m.buffer, m.byteOffset, m.byteLength); const be = D.getUint32(0, false);
  if (be === 0xcafebabe || be === 0xcafebabf) { const n = D.getUint32(4, false); return n >= 1 && n <= 40 ? 'fat' + (be & 1 ? '64' : '') : null; }
  const le = D.getUint32(0, true); if (le === 0xfeedface || le === 0xfeedfacf || be === 0xfeedface || be === 0xfeedfacf) return 'thin'; return null;
}
export async function parseMachO(src, opts = {}) {
  const kind = await machoSniff(src); if (!kind) return null;
  let fat = null, base = 0, bsrc = src;
  if (kind.startsWith('fat')) { const f64 = kind === 'fat64'; const n = (await src.dv(4, 4)).getUint32(0, false); const b = await src.dv(8, n * (f64 ? 32 : 20)); fat = [];
    for (let i = 0; i < n && (i + 1) * (f64 ? 32 : 20) <= b.byteLength; i++) { const o = i * (f64 ? 32 : 20); fat.push({ cpu: b.getUint32(o, false), sub: b.getUint32(o + 4, false), off: f64 ? u64(b, o + 8, false) : b.getUint32(o + 8, false), size: f64 ? u64(b, o + 16, false) : b.getUint32(o + 12, false) }); }
    let pick = opts.slice != null && fat[opts.slice] ? opts.slice : fat.findIndex(x => (x.cpu & 0xffffff) === 7 && x.cpu & 0x01000000); if (pick < 0) pick = fat.findIndex(x => x.cpu === 0x0100000c); if (pick < 0) pick = 0;
    if (!fat.length) return null; base = fat[pick].off; bsrc = src.sub(base, fat[pick].size); fat.pick = pick; }
  const h = await bsrc.read(0, 32); if (h.length < 28) return null; const D = new SV(h.buffer, h.byteOffset, h.byteLength); const le = D.getUint32(0, true) === 0xfeedface || D.getUint32(0, true) === 0xfeedfacf; const U = o => D.getUint32(o, le);
  const is64 = (le ? D.getUint32(0, true) : D.getUint32(0, false)) === 0xfeedfacf; const cpu = U(4), ft = U(12), ncmds = U(16), szcmds = U(20), flags = U(24);
  const M = { format: 'MachO', fmtName: 'Mach-O ' + (is64 ? '64' : '32') + '-bit ' + (FT[ft] || ft), archKey: CPU[cpu] || null, bits: is64 ? 64 : 32, le, sections: [], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), info: [], isObj: ft === 1, fat, imageBase: 0, entry: 0, srcOverride: bsrc };
  const cmds = await bsrc.read(is64 ? 32 : 28, Math.min(szcmds, 4 << 20)); const C = new SV(cmds.buffer, cmds.byteOffset, cmds.byteLength); const dylibs = [];
  let o = 0, symtab = null, dysym = null, fstarts = null, mainOff = null, textVm = null; const rows = []; const segRows = [];
  for (let i = 0; i < Math.min(ncmds, 5000) && o + 8 <= cmds.length; i++) { const cmd = C.getUint32(o, le), sz = C.getUint32(o + 4, le); if (sz < 8) break; let note = ''; const o0 = o;
    try {
    if (o + sz > cmds.length) { note = '(command is cut off by the end of the file)'; M.warn = (M.warn || '') + 'A load command extends past the end of the file; it is shown as far as it could be read. '; }
    if (cmd === 1 || cmd === 0x19) { const s64 = cmd === 0x19; const seg = cstr(cmds, o + 8, 16); const vm = s64 ? u64(C, o + 24, le) : C.getUint32(o + 24, le), vsz = s64 ? u64(C, o + 32, le) : C.getUint32(o + 28, le), fo = s64 ? u64(C, o + 40, le) : C.getUint32(o + 32, le), fsz = s64 ? u64(C, o + 48, le) : C.getUint32(o + 36, le); const nsects = C.getUint32(o + (s64 ? 64 : 48), le); const initprot = C.getUint32(o + (s64 ? 60 : 44), le);
      note = seg + ' ' + hex(vm) + '+' + hex(vsz); if (seg === '__TEXT' && textVm == null) textVm = vm; if (seg === '__PAGEZERO') { } else segRows.push([seg, hex(vm), hex(vsz), hex(fo), hex(fsz), (initprot & 1 ? 'R' : '-') + (initprot & 2 ? 'W' : '-') + (initprot & 4 ? 'X' : '-')]);
      let so = o + (s64 ? 72 : 56); const sl = s64 ? 80 : 68;
      for (let k = 0; k < nsects && so + sl <= cmds.length; k++, so += sl) { const sn = cstr(cmds, so, 16), sg = cstr(cmds, so + 16, 16); const addr = s64 ? u64(C, so + 32, le) : C.getUint32(so + 32, le), size = s64 ? u64(C, so + 40, le) : C.getUint32(so + 36, le), off = C.getUint32(so + (s64 ? 48 : 40), le), reloff = C.getUint32(so + (s64 ? 56 : 48), le), nreloc = C.getUint32(so + (s64 ? 60 : 52), le), fl = C.getUint32(so + (s64 ? 64 : 56), le), r1 = C.getUint32(so + (s64 ? 68 : 60), le), r2 = C.getUint32(so + (s64 ? 72 : 64), le);
        const ty = fl & 0xff; const code = !!(fl & 0x80000000) || !!(fl & 0x400); M.sections.push({ name: sg + ',' + sn, va: addr, vsize: size, off, fsize: (ty === 1 || ty === 12 || ty === 0xc || ty === 0x1) && ty !== 0 && off === 0 ? 0 : (off ? size : 0), r: !!(initprot & 1), w: !!(initprot & 2), x: code || (!!(initprot & 4) && sn === '__text'), nobits: !off, type: 'flags ' + hex(fl), secType: ty, r1, r2, reloff, nreloc, segname: sg }); } }
    else if (cmd === 2) { symtab = { symoff: C.getUint32(o + 8, le), nsyms: C.getUint32(o + 12, le), stroff: C.getUint32(o + 16, le), strsize: C.getUint32(o + 20, le) }; note = 'symbols ' + symtab.nsyms; }
    else if (cmd === 0xb) { dysym = { indirectoff: C.getUint32(o + 56, le), nind: C.getUint32(o + 60, le) }; }
    else if (cmd === 0xc || cmd === 0x80000018 || cmd === 0x8000001f || cmd === 0x80000023 || cmd === 0xd) { const nm = cstr(cmds, o + C.getUint32(o + 8, le), 400); if (cmd !== 0xd) dylibs.push(nm); note = nm; if (cmd === 0xd) M.soname = nm; }
    else if (cmd === 0x26) { fstarts = [C.getUint32(o + 8, le), C.getUint32(o + 12, le)]; }
    else if (cmd === 0x80000028) { mainOff = u64(C, o + 8, le); note = 'entryoff ' + hex(mainOff); }
    else if (cmd === 0x1b) { note = [...cmds.subarray(o + 8, o + 24)].map(x => x.toString(16).padStart(2, '0')).join('').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5'); }
    else if (cmd === 5 || cmd === 4) { /* thread state: try x86_64 rip / arm64 pc */ const fl2 = C.getUint32(o + 8, le); if (M.archKey === 'x86_64' && sz >= 8 + 8 + 16 * 8 + 8) M.entryThread = u64(C, o + 16 + 16 * 8, le); else if (M.archKey === 'aarch64' && sz >= 16 + 32 * 8 + 8) M.entryThread = u64(C, o + 16 + 32 * 8, le); }
    } catch (e) { note = '(damaged load command)'; }
    rows.push([LC[cmd] || hex(cmd), hex(sz), note]); o = o0 + sz; }
  M.dylibs = dylibs;
  if (M.sections.some(s => s.fsize && s.off + s.fsize > bsrc.size)) M.warn = (M.warn || '') + 'This file is cut short: some sections extend past its end, so only the part that is present is shown. ';
  if (mainOff != null && textVm != null) M.entry = textVm + mainOff; else if (M.entryThread) M.entry = M.entryThread;
  M.imageBase = textVm || 0;
  const secOfAddr = a => M.sections.find(s => a >= s.va && a < s.va + s.vsize);
  // symbols
  const secsByNo = M.sections;
  if (symtab && symtab.nsyms) {
    const strtab = await bsrc.read(symtab.stroff, Math.min(symtab.strsize, 48 << 20)); const es = is64 ? 16 : 12; const n = Math.min(symtab.nsyms, 400000); M.symTotal = symtab.nsyms; const names = []; M.machoSyms = names;
    for (let base = 0; base < n; base += 20000) { const c = Math.min(20000, n - base); const b = await bsrc.dv(symtab.symoff + base * es, c * es);
      for (let i = 0; i < c; i++) { const q = i * es; if (q + es > b.byteLength) break; const strx = b.getUint32(q, le), type = b.getUint8(q + 4), nsect = b.getUint8(q + 5), desc = b.getUint16(q + 6, le), val = is64 ? u64(b, q + 8, le) : b.getUint32(q + 8, le);
        const name = cstr(strtab, strx, 512); names[base + i] = name; if (type & 0xe0) continue;
        if ((type & 0xe) === 0 && (type & 1) && name) { const ord = (desc >> 8) & 0xff; M.imports.push({ lib: ord >= 1 && ord <= dylibs.length ? dylibs[ord - 1] : ord === 0xfe ? '(flat namespace)' : '(dynamic)', name, idx: base + i, va: 0, kind: '' }); }
        else if ((type & 0xe) === 0xe && name) { const sec = secsByNo[nsect - 1]; const f = !!(sec && sec.x); M.symbols.push({ va: val, size: 0, name, f }); if (type & 1) M.exports.push({ name, va: val, kind: f ? 'func' : 'data' }); } } }
    // stubs / pointers via indirect table
    if (dysym && dysym.nind) { const ib = await bsrc.dv(dysym.indirectoff, Math.min(dysym.nind, 200000) * 4);
      for (const s of M.sections) { const ty = s.secType; if (ty === 8 && s.r2) { const cnt = Math.floor(s.vsize / s.r2); for (let k = 0; k < cnt; k++) { const ix = s.r1 + k; if (ix * 4 + 4 > ib.byteLength) break; const si = ib.getUint32(ix * 4, le); if (si < names.length && names[si]) M.gotMap.set(s.va + k * s.r2, names[si]); } M.stubSecs = (M.stubSecs || []).concat([s.name]); }
        else if (ty === 6 || ty === 7) { const ps = is64 ? 8 : 4, cnt = Math.floor(s.vsize / ps); for (let k = 0; k < cnt; k++) { const ix = s.r1 + k; if (ix * 4 + 4 > ib.byteLength) break; const si = ib.getUint32(ix * 4, le); if (si < names.length && names[si]) M.gotMap.set(s.va + k * ps, names[si]); } } } }
  }
  // function starts
  if (fstarts && fstarts[1]) { const b = await bsrc.read(fstarts[0], Math.min(fstarts[1], 16 << 20)); let a = textVm || 0, i = 0; const exist = new Set(M.symbols.map(s => s.va)); let cnt = 0;
    while (i < b.length && cnt < 400000) { let v = 0, sh = 0, x; do { x = b[i++]; v += (x & 0x7f) * 2 ** sh; sh += 7; } while (x & 0x80 && i < b.length); if (!v || !(a + v <= Number.MAX_SAFE_INTEGER)) break; a += v; cnt++; if (!exist.has(a)) M.symbols.push({ va: a, size: 0, name: '', f: true, unwind: true }); } }
  M.sectionNames = true;
  M.headers.push({ title: 'Mach-O header', rows: [['cputype', hex(cpu), CPUN[cpu] || ''], ['filetype', String(ft), FT[ft] || ''], ['ncmds', String(ncmds), ''], ['sizeofcmds', hex(szcmds), ''], ['flags', hex(flags), '']] });
  if (segRows.length) M.headers.push({ title: 'Segments', cols: ['Name', 'VM address', 'VM size', 'File offset', 'File size', 'Prot'], rows: segRows });
  M.headers.push({ title: 'Load commands', cols: ['Command', 'Size', 'Detail'], rows });
  if (fat) M.headers.push({ title: 'Universal (fat) slices', cols: ['Slice', 'CPU', 'Offset', 'Size'], rows: fat.map((x, i) => [(i === fat.pick ? '* ' : '') + i, CPUN[x.cpu] || hex(x.cpu), hex(x.off), hex(x.size)]) });
  M.info = [['Format', M.fmtName + (fat ? ' (universal: ' + fat.map(x => CPUN[x.cpu] || x.cpu).join(', ') + ')' : '')], ['Architecture', (CPUN[cpu] || hex(cpu)) + (M.archKey ? '' : ' (not supported for disassembly)')], ['Entry point', M.entry ? hex(M.entry) : '(none)'], ['Libraries', String(dylibs.length)]];
  if (M.soname) M.info.push(['Install name', M.soname]);
  M.relocFor = async sec => { if (!M.isObj || !sec.nreloc) return null; if (sec._c) return sec._c; const b = await bsrc.dv(sec.reloff, Math.min(sec.nreloc, 200000) * 8); const arr = []; for (let i = 0; i < b.byteLength / 8; i++) { const a = b.getInt32(i * 8, le), w = b.getUint32(i * 8 + 4, le); const sym = le ? w & 0xffffff : w >>> 8, ext = le ? (w >>> 27) & 1 : (w >>> 4) & 1, t = le ? w >>> 28 : w & 15; arr.push({ off: a, sym, t, add: 0, name: ext ? (M.machoSyms && M.machoSyms[sym]) || '' : 'section ' + sym }); } arr.sort((x, y) => x.off - y.off); sec._c = arr; return arr; };
  M.relocTypeName = t => 'MACHO_RELOC_' + t;
  return M;
}
