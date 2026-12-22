import { SV, u64, cstr, hex, ARCH } from './exe-core.mjs?v=eb1f56c6';
const EM = { 3: 'Intel 80386', 4: 'Motorola 68000', 8: 'MIPS', 20: 'PowerPC', 21: 'PowerPC64', 40: 'ARM', 62: 'x86-64', 183: 'AArch64', 243: 'RISC-V', 94: 'Xtensa', 247: 'eBPF', 0x53: 'AVR' };
const ET = { 0: 'NONE', 1: 'REL (relocatable object)', 2: 'EXEC (executable)', 3: 'DYN (shared object / PIE)', 4: 'CORE (core dump)' };
const PT = { 0: 'NULL', 1: 'LOAD', 2: 'DYNAMIC', 3: 'INTERP', 4: 'NOTE', 5: 'SHLIB', 6: 'PHDR', 7: 'TLS', 0x6474e550: 'GNU_EH_FRAME', 0x6474e551: 'GNU_STACK', 0x6474e552: 'GNU_RELRO', 0x6474e553: 'GNU_PROPERTY' };
const SHT = { 0: 'NULL', 1: 'PROGBITS', 2: 'SYMTAB', 3: 'STRTAB', 4: 'RELA', 5: 'HASH', 6: 'DYNAMIC', 7: 'NOTE', 8: 'NOBITS', 9: 'REL', 11: 'DYNSYM', 14: 'INIT_ARRAY', 15: 'FINI_ARRAY', 0x6ffffff6: 'GNU_HASH', 0x6ffffffd: 'VERDEF', 0x6ffffffe: 'VERNEED', 0x6fffffff: 'VERSYM' };
const DT = { 1: 'NEEDED', 2: 'PLTRELSZ', 3: 'PLTGOT', 4: 'HASH', 5: 'STRTAB', 6: 'SYMTAB', 7: 'RELA', 8: 'RELASZ', 9: 'RELAENT', 10: 'STRSZ', 11: 'SYMENT', 12: 'INIT', 13: 'FINI', 14: 'SONAME', 15: 'RPATH', 16: 'SYMBOLIC', 20: 'PLTREL', 23: 'JMPREL', 24: 'BIND_NOW', 25: 'INIT_ARRAY', 26: 'FINI_ARRAY', 29: 'RUNPATH', 30: 'FLAGS', 0x6ffffef5: 'GNU_HASH', 0x6ffffffe: 'VERNEED', 0x6fffffff: 'VERNEEDNUM', 0x6ffffff0: 'VERSYM', 0x6ffffffb: 'FLAGS_1' };
export const RELOC = {
  62: { 1: 'R_X86_64_64', 2: 'R_X86_64_PC32', 3: 'R_X86_64_GOT32', 4: 'R_X86_64_PLT32', 6: 'R_X86_64_GLOB_DAT', 7: 'R_X86_64_JUMP_SLOT', 8: 'R_X86_64_RELATIVE', 9: 'R_X86_64_GOTPCREL', 10: 'R_X86_64_32', 11: 'R_X86_64_32S', 41: 'R_X86_64_GOTPCRELX', 42: 'R_X86_64_REX_GOTPCRELX' },
  3: { 1: 'R_386_32', 2: 'R_386_PC32', 3: 'R_386_GOT32', 4: 'R_386_PLT32', 6: 'R_386_GLOB_DAT', 7: 'R_386_JMP_SLOT', 8: 'R_386_RELATIVE' },
  183: { 257: 'R_AARCH64_ABS64', 275: 'R_AARCH64_ADR_PREL_PG_HI21', 277: 'R_AARCH64_ADD_ABS_LO12_NC', 282: 'R_AARCH64_JUMP26', 283: 'R_AARCH64_CALL26', 1025: 'R_AARCH64_GLOB_DAT', 1026: 'R_AARCH64_JUMP_SLOT', 1027: 'R_AARCH64_RELATIVE' },
  40: { 2: 'R_ARM_ABS32', 10: 'R_ARM_THM_CALL', 28: 'R_ARM_CALL', 29: 'R_ARM_JUMP24', 21: 'R_ARM_GLOB_DAT', 22: 'R_ARM_JUMP_SLOT', 23: 'R_ARM_RELATIVE' },
  243: { 1: 'R_RISCV_32', 2: 'R_RISCV_64', 16: 'R_RISCV_BRANCH', 17: 'R_RISCV_JAL', 18: 'R_RISCV_CALL', 19: 'R_RISCV_CALL_PLT', 26: 'R_RISCV_PCREL_HI20', 27: 'R_RISCV_PCREL_LO12_I', 5: 'R_RISCV_JUMP_SLOT' },
};
function archFor(m, cls, le, flags, entry) {
  if (m === 62) return 'x86_64'; if (m === 3) return 'x86_32'; if (m === 183) return 'aarch64';
  if (m === 40) return (entry & 1) || (flags & 0x5000000) === 0x5000000 ? 'thumb' : 'arm';
  if (m === 8) return cls === 2 ? (le ? 'mips64' : 'mips64be') : le ? 'mips32' : 'mips32be';
  if (m === 20) return 'ppc32'; if (m === 21) return 'ppc64';
  if (m === 243) return cls === 2 ? 'riscv64' : 'riscv32';
  return null;
}
export async function parseELF(src) {
  const h = await src.read(0, 64); const cls = h[4], le = h[5] === 1;
  if ((cls !== 1 && cls !== 2) || h.length < (cls === 2 ? 64 : 52)) return null; /* not a usable ELF header: the caller shows the file as raw bytes with a note */ const d = new SV(h.buffer, h.byteOffset, h.byteLength);
  const U16 = o => d.getUint16(o, le), U32 = o => d.getUint32(o, le), W = o => cls === 2 ? u64(d, o, le) : d.getUint32(o, le);
  const type = U16(16), machine = U16(18); let entry = W(24);
  const p = cls === 2 ? { phoff: W(32), shoff: W(40), flags: U32(48), ehsize: U16(52), phentsize: U16(54), phnum: U16(56), shentsize: U16(58), shnum: U16(60), shstrndx: U16(62) }
    : { phoff: W(28), shoff: W(32), flags: U32(36), ehsize: U16(40), phentsize: U16(42), phnum: U16(44), shentsize: U16(46), shnum: U16(48), shstrndx: U16(50) };
  const archKey = archFor(machine, cls, le, p.flags, entry);
  const M = { format: 'ELF', fmtName: 'ELF ' + (cls === 2 ? '64' : '32') + '-bit ' + (le ? 'LE' : 'BE') + ' ' + (ET[type] || type), archKey, bits: cls === 2 ? 64 : 32, le, entry, imageBase: 0, type, machine, sections: [], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), relocs: null, info: [], isObj: type === 1, isCore: type === 4 };
  // program headers
  const segs = [];
  if (p.phnum && p.phoff && p.phentsize >= (cls === 2 ? 56 : 32) && p.phentsize <= 1024) {
    const pb = await src.dv(p.phoff, Math.min(p.phnum, 4096) * p.phentsize);
    for (let i = 0; i < Math.min(p.phnum, 4096); i++) { const o = i * p.phentsize; if (o + p.phentsize > pb.byteLength) break;
      const s = cls === 2 ? { type: pb.getUint32(o, le), flags: pb.getUint32(o + 4, le), off: u64(pb, o + 8, le), va: u64(pb, o + 16, le), pa: u64(pb, o + 24, le), fsz: u64(pb, o + 32, le), msz: u64(pb, o + 40, le), al: u64(pb, o + 48, le) }
        : { type: pb.getUint32(o, le), off: pb.getUint32(o + 4, le), va: pb.getUint32(o + 8, le), pa: pb.getUint32(o + 12, le), fsz: pb.getUint32(o + 16, le), msz: pb.getUint32(o + 20, le), flags: pb.getUint32(o + 24, le), al: pb.getUint32(o + 28, le) };
      segs.push(s); }
  }
  // section headers
  let shn = p.shnum; const sh = [];
  if (p.shoff && p.shentsize >= (cls === 2 ? 64 : 40) && p.shentsize <= 1024 && p.shoff < src.size) {
    if (!shn) { const f = await src.dv(p.shoff, p.shentsize); shn = cls === 2 ? u64(f, 32, le) : f.getUint32(20, le); }
    shn = Math.min(shn, 65535, Math.floor((8 << 20) / p.shentsize));
    const sb = await src.dv(p.shoff, shn * p.shentsize);
    for (let i = 0; i < shn; i++) { const o = i * p.shentsize; if (o + p.shentsize > sb.byteLength) break;
      sh.push(cls === 2 ? { nm: sb.getUint32(o, le), type: sb.getUint32(o + 4, le), flags: u64(sb, o + 8, le), addr: u64(sb, o + 16, le), off: u64(sb, o + 24, le), size: u64(sb, o + 32, le), link: sb.getUint32(o + 40, le), info: sb.getUint32(o + 44, le), align: u64(sb, o + 48, le), ent: u64(sb, o + 56, le) }
        : { nm: sb.getUint32(o, le), type: sb.getUint32(o + 4, le), flags: sb.getUint32(o + 8, le), addr: sb.getUint32(o + 12, le), off: sb.getUint32(o + 16, le), size: sb.getUint32(o + 20, le), link: sb.getUint32(o + 24, le), info: sb.getUint32(o + 28, le), align: sb.getUint32(o + 32, le), ent: sb.getUint32(o + 36, le) }); }
  }
  let shstr = new Uint8Array(0);
  if (p.shstrndx === 0xffff && sh[0]) p.shstrndx = sh[0].link; // SHN_XINDEX: the real index is in section 0
  if (sh[p.shstrndx]) shstr = await src.read(sh[p.shstrndx].off, Math.min(sh[p.shstrndx].size, 4 << 20));
  let rel = 0;
  sh.forEach((s, i) => { s.name = cstr(shstr, s.nm, 256); s.idx = i; });
  for (const s of sh) {
    if (!s.type) continue;
    const alloc = !!(s.flags & 2), nobits = s.type === 8;
    let va = s.addr;
    if (type === 1 && alloc) { rel = Math.ceil(rel / 4096) * 4096; va = rel; rel += s.size; s.addr = va; }
    M.sections.push({ name: s.name, va: alloc ? va : 0, vsize: s.size, off: s.off, fsize: nobits ? 0 : s.size, r: alloc, w: !!(s.flags & 1), x: !!(s.flags & 4), nobits, alloc, type: SHT[s.type] || '0x' + s.type.toString(16), shIdx: s.idx, link: s.link, info: s.info, ent: s.ent, shtype: s.type });
  }
  if (!M.sections.length && type !== 4) segs.forEach((s, i) => { if (s.type === 1) M.sections.push({ name: 'LOAD#' + i, va: s.va, vsize: s.msz, off: s.off, fsize: s.fsz, r: !!(s.flags & 4), w: !!(s.flags & 2), x: !!(s.flags & 1), nobits: false, alloc: true, type: 'PT_LOAD' }); });
  if (type === 4) segs.forEach((s, i) => { if (s.type === 1) M.sections.push({ name: 'CORE#' + i, va: s.va, vsize: s.msz, off: s.off, fsize: s.fsz, r: !!(s.flags & 4), w: !!(s.flags & 2), x: !!(s.flags & 1), nobits: false, alloc: true, type: 'PT_LOAD' }); });
  M.segments = segs;
  if (M.sections.some(s => !s.nobits && s.fsize && s.off + s.fsize > src.size)) M.warn = 'This file is cut short: some sections extend past its end, so only the part that is present is shown.';
  const byIdx = new Map(); for (const s of M.sections) if (s.shIdx !== undefined) byIdx.set(s.shIdx, s);
  const secByIdx = i => byIdx.get(i);
  // Dynamic section
  const dynSec = M.sections.find(s => s.shtype === 6);
  const dyn = [];
  if (dynSec) { const db = await src.dv(dynSec.off, Math.min(dynSec.vsize, 65536)); const es = cls === 2 ? 16 : 8;
    for (let o = 0; o + es <= db.byteLength; o += es) { const t = cls === 2 ? u64(db, o, le) : db.getUint32(o, le), v = cls === 2 ? u64(db, o + 8, le) : db.getUint32(o + 4, le); if (!t) break; dyn.push([t, v]); } }
  let dynstrSec = dynSec ? secByIdx(dynSec.link) : null, dynstr = dynstrSec ? await src.read(dynstrSec.off, Math.min(dynstrSec.vsize, 8 << 20)) : new Uint8Array(0);
  M.needed = dyn.filter(x => x[0] === 1).map(x => cstr(dynstr, x[1])); const so = dyn.find(x => x[0] === 14); M.soname = so ? cstr(dynstr, so[1]) : '';
  // version names
  const verNames = new Map();
  const vn = M.sections.find(s => s.shtype === 0x6ffffffe);
  if (vn && secByIdx(vn.link)) { const b = await src.read(vn.off, Math.min(vn.vsize, 4 << 20)); const D = new SV(b.buffer, b.byteOffset, b.byteLength); const str = await src.read(secByIdx(vn.link).off, Math.min(secByIdx(vn.link).vsize, 4 << 20));
    let o = 0; for (let n = 0; n < (vn.info || 0) && o + 16 <= b.length; n++) { const cnt = D.getUint16(o + 2, le), fname = cstr(str, D.getUint32(o + 4, le)), aux = D.getUint32(o + 8, le), nxt = D.getUint32(o + 12, le); let a = o + aux;
      for (let k = 0; k < cnt && a + 16 <= b.length; k++) { verNames.set(D.getUint16(a + 6, le) & 0x7fff, { lib: fname, ver: cstr(str, D.getUint32(a + 8, le)) }); const na = D.getUint32(a + 12, le); if (!na) break; a += na; }
      if (!nxt) break; o += nxt; } }
  const vd = M.sections.find(s => s.shtype === 0x6ffffffd);
  if (vd && secByIdx(vd.link)) { const b = await src.read(vd.off, Math.min(vd.vsize, 4 << 20)); const D = new SV(b.buffer, b.byteOffset, b.byteLength); const str = await src.read(secByIdx(vd.link).off, Math.min(secByIdx(vd.link).vsize, 4 << 20));
    let o = 0; for (let n = 0; n < (vd.info || 0) && o + 20 <= b.length; n++) { const ndx = D.getUint16(o + 4, le), aux = D.getUint32(o + 12, le), nxt = D.getUint32(o + 16, le); verNames.set(ndx & 0x7fff, { lib: '', ver: cstr(str, D.getUint32(o + aux, le)) }); if (!nxt) break; o += nxt; } }
  const versym = M.sections.find(s => s.shtype === 0x6fffffff); let vsb = null; if (versym) vsb = await src.dv(versym.off, Math.min(versym.vsize, 8 << 20));
  // symbols (capped)
  const CAP = 400000; const names = new Map();
  const symTabs = M.sections.filter(s => s.shtype === 2 || s.shtype === 11);
  const symAt = M.symAt = new Map(); // symtab idx -> {tab, nameOff}
  for (const st of symTabs) {
    const strS = secByIdx(st.link); if (!strS) continue; const strtab = await src.read(strS.off, Math.min(strS.vsize, 48 << 20));
    const es = cls === 2 ? 24 : 16, n = Math.max(0, Math.min(Math.floor(st.vsize / es), Math.floor((src.size - st.off) / es))); const dyns = st.shtype === 11; st.nsyms = n; st.strS = strS;
    for (let base = 0; base < n && M.symbols.length < CAP; base += 20000) {
      const cnt = Math.min(20000, n - base); const b = await src.dv(st.off + base * es, cnt * es);
      for (let i = 0; i < cnt; i++) { const o = i * es; if (o + es > b.byteLength) break;
        const nm = b.getUint32(o, le); let info, shndx, val, size;
        if (cls === 2) { info = b.getUint8(o + 4); shndx = b.getUint16(o + 6, le); val = u64(b, o + 8, le); size = u64(b, o + 16, le); } else { val = b.getUint32(o + 4, le); size = b.getUint32(o + 8, le); info = b.getUint8(o + 12); shndx = b.getUint16(o + 14, le); }
        const typ = info & 15, bind = info >> 4; if (!nm && !dyns) continue; if (typ === 3 || typ === 4) continue;
        const name = cstr(strtab, nm, 1024); const gi = base + i;
        if (dyns && shndx === 0) { if (!name) continue; let v = vsb && (gi * 2 + 2 <= vsb.byteLength) ? vsb.getUint16(gi * 2, le) : 0; const vi = verNames.get(v & 0x7fff);
          M.imports.push({ lib: vi && vi.lib ? vi.lib : '(dynamic)', name, ver: vi ? vi.ver : '', kind: typ === 2 ? 'func' : typ === 1 ? 'data' : '', idx: gi, va: 0 }); symAt.set('d' + gi, name); continue; }
        if (dyns) symAt.set('d' + gi, name); else symAt.set('s' + gi, name);
        if (shndx === 0 || shndx >= 0xff00) continue;
        const sec = secByIdx(shndx); if (type === 1 && sec) val += sec.va;
        const isF = typ === 2 || typ === 10 || (typ === 0 && sec && sec.x && name && bind !== 0);
        if (dyns && bind !== 0) { let v = vsb && (gi * 2 + 2 <= vsb.byteLength) ? vsb.getUint16(gi * 2, le) : 0; const vi = verNames.get(v & 0x7fff); M.exports.push({ name, va: val, size, kind: isF ? 'func' : 'data', ver: vi ? vi.ver : '' }); }
        if (!names.has(val) || isF) { names.set(val, 1); M.symbols.push({ va: val, size, name, f: isF }); }
      }
    }
  }
  // dedupe & sort funcs (prefer symtab over dynsym when same va)
  const seen = new Set(); const fl = [];
  for (const s of M.symbols) if (s.f && !seen.has(s.va + s.name)) { seen.add(s.va + s.name); fl.push(s); }
  M.funcsRaw = fl;
  // PLT/GOT map via relocation sections
  const relSecs = M.sections.filter(s => s.shtype === 4 || s.shtype === 9);
  M.relSecs = relSecs;
  if (type !== 1) for (const rs of relSecs) {
    if (rs.vsize > 48 << 20) continue; const dsym = secByIdx(rs.link); const isDyn = dsym && dsym.shtype === 11; const es = rs.shtype === 4 ? (cls === 2 ? 24 : 12) : (cls === 2 ? 16 : 8);
    const n = Math.max(0, Math.min(Math.floor(rs.vsize / es), 300000, Math.floor((src.size - rs.off) / es))); const b = await src.dv(rs.off, n * es);
    for (let i = 0; i < n; i++) { const o = i * es; let off, info; if (cls === 2) { off = u64(b, o, le); info = u64(b, o + 8, le); var sym = b.getUint32(o + (le ? 12 : 8), le), t = b.getUint32(o + (le ? 8 : 12), le); } else { off = b.getUint32(o, le); info = b.getUint32(o + 4, le); sym = info >> 8; t = info & 255; }
      if (!sym) continue; const nmv = symAt.get((isDyn ? 'd' : 's') + sym); if (nmv) M.gotMap.set(off, nmv); }
  }
  // Header tables
  const hv = [['e_type', hex(type), ET[type] || ''], ['e_machine', hex(machine), EM[machine] || ''], ['e_entry', hex(entry), 'entry point'], ['e_phoff', hex(p.phoff), 'program headers offset'], ['e_shoff', hex(p.shoff), 'section headers offset'], ['e_flags', hex(p.flags), ''], ['e_phnum', String(p.phnum), 'program headers'], ['e_shnum', String(p.shnum), 'sections'], ['e_shstrndx', String(p.shstrndx), 'section name table']];
  M.headers.push({ title: 'ELF header', rows: hv });
  if (segs.length) M.headers.push({ title: 'Program headers', cols: ['Type', 'Offset', 'Virtual address', 'File size', 'Memory size', 'Flags'], rows: segs.map(s => [PT[s.type] || hex(s.type), hex(s.off), hex(s.va), hex(s.fsz), hex(s.msz), (s.flags & 4 ? 'R' : '-') + (s.flags & 2 ? 'W' : '-') + (s.flags & 1 ? 'X' : '-')]) });
  if (dyn.length) M.headers.push({ title: 'Dynamic section', rows: dyn.map(([t, v]) => [DT[t] || hex(t), hex(v), t === 1 || t === 14 || t === 15 || t === 29 ? cstr(dynstr, v) : '']) });
  M.entryOdd = entry; if (archKey === 'thumb') M.entry = entry & ~1;
  M.info = [['Format', M.fmtName], ['Architecture', (EM[machine] || 'machine ' + machine) + (archKey ? '' : ' (not supported for disassembly)')], ['Entry point', hex(M.entry)], ['Sections', String(M.sections.length)]];
  if (M.soname) M.info.push(['Library name', M.soname]); if (M.needed.length) M.info.push(['Needs', M.needed.join(', ')]);
  const interp = segs.find(s => s.type === 3); if (interp) M.info.push(['Interpreter', cstr(await src.read(interp.off, Math.min(interp.fsz, 256)), 0)]);
  // object relocations for exec sections: sorted arrays loaded lazily
  M.relocFor = async (sec) => {
    if (type !== 1) return null; const rs = relSecs.find(r => r.info === sec.shIdx); if (!rs || rs.vsize > 32 << 20) return null; if (rs._c) return rs._c;
    const es = rs.shtype === 4 ? (cls === 2 ? 24 : 12) : (cls === 2 ? 16 : 8), n = Math.max(0, Math.min(Math.floor(rs.vsize / es), Math.floor((src.size - rs.off) / es))), b = await src.dv(rs.off, n * es), arr = [];
    const sname = rs.link; const st = M.sections.find(s => s.shIdx === sname);
    for (let i = 0; i < n; i++) { const o = i * es; let off, sym, t, add = 0; if (cls === 2) { off = u64(b, o, le); t = b.getUint32(o + (le ? 8 : 12), le); sym = b.getUint32(o + (le ? 12 : 8), le); if (es === 24) add = Number(b.getBigInt64(o + 16, le)); } else { off = b.getUint32(o, le); const inf = b.getUint32(o + 4, le); sym = inf >> 8; t = inf & 255; if (es === 12) add = b.getInt32(o + 8, le); }
      arr.push({ off, sym, t, add, name: M.symAt.get('s' + sym) || '' }); }
    // section-symbol names: resolve via section index lookup (STT_SECTION skipped above)
    arr.sort((a, b2) => a.off - b2.off); rs._c = arr; return arr;
  };
  M.relocTypeName = t => (RELOC[machine] && RELOC[machine][t]) || 'R_' + t;
  // section symbols (type 3) names: fill from section names for relocation display
  if (type === 1) { for (const st of symTabs) if (st.shtype === 2) { const es = cls === 2 ? 24 : 16; for (let base = 0; base < Math.min(st.nsyms || 0, 200000); base += 20000) { const cnt = Math.min(20000, st.nsyms - base); const b = await src.dv(st.off + base * es, cnt * es);
    for (let i = 0; i < cnt; i++) { const o = i * es, info = b.getUint8(o + (cls === 2 ? 4 : 12)); if ((info & 15) === 3) { const shndx = b.getUint16(o + (cls === 2 ? 6 : 14), le); const sc = secByIdx(shndx); if (sc && !M.symAt.has('s' + (base + i))) M.symAt.set('s' + (base + i), sc.name); } } } } }
  // fill reloc names lazily at use: handled in decode via M.symAt
  return M;
}
