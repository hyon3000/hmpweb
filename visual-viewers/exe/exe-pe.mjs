import { SV, u64, cstr, hex, ts } from './exe-core.mjs?v=eb1f56c6';
const MACH = { 0x14c: ['x86_32', 'x86 (i386)'], 0x8664: ['x86_64', 'x86-64 (AMD64)'], 0x1c0: ['arm', 'ARM'], 0x1c4: ['thumb', 'ARM Thumb-2 (ARMNT)'], 0xaa64: ['aarch64', 'ARM64'], 0x166: ['mips32', 'MIPS R4000'], 0x1f1: ['ppc32', 'PowerPC FP'], 0x1f0: ['ppc32', 'PowerPC'], 0x5032: ['riscv32', 'RISC-V 32'], 0x5064: ['riscv64', 'RISC-V 64'], 0xebc: [null, 'EFI byte code'], 0x200: [null, 'Itanium'], 0xa641: ['aarch64', 'ARM64EC'] };
const SUBSYS = { 1: 'Native', 2: 'Windows GUI', 3: 'Windows console', 5: 'OS/2 console', 7: 'POSIX console', 9: 'Windows CE', 10: 'EFI application', 11: 'EFI boot driver', 12: 'EFI runtime driver', 13: 'EFI ROM', 14: 'Xbox', 16: 'Windows boot application' };
const DIRS = ['Export', 'Import', 'Resource', 'Exception', 'Certificate (Authenticode)', 'Base relocation', 'Debug', 'Architecture', 'Global pointer', 'TLS', 'Load config', 'Bound import', 'IAT', 'Delay import', 'CLR runtime (.NET)', 'Reserved'];
const CHARS = [[1, 'relocs stripped'], [2, 'executable image'], [0x20, 'large address aware'], [0x100, '32-bit machine'], [0x2000, 'DLL'], [0x1000, 'system file']];
const DLLCH = [[0x40, 'dynamic base (ASLR)'], [0x20, 'high-entropy VA'], [0x100, 'NX compatible'], [0x400, 'no SEH'], [0x4000, 'control flow guard'], [0x8000, 'terminal server aware']];
const RT = { 1: 'CURSOR', 2: 'BITMAP', 3: 'ICON', 4: 'MENU', 5: 'DIALOG', 6: 'STRING', 9: 'ACCELERATOR', 10: 'RCDATA', 11: 'MESSAGETABLE', 12: 'GROUP_CURSOR', 14: 'GROUP_ICON', 16: 'VERSION', 24: 'MANIFEST' };
const TBL = ['Module', 'TypeRef', 'TypeDef', 'FieldPtr', 'Field', 'MethodPtr', 'MethodDef', 'ParamPtr', 'Param', 'InterfaceImpl', 'MemberRef', 'Constant', 'CustomAttribute', 'FieldMarshal', 'DeclSecurity', 'ClassLayout', 'FieldLayout', 'StandAloneSig', 'EventMap', 'EventPtr', 'Event', 'PropertyMap', 'PropertyPtr', 'Property', 'MethodSemantics', 'MethodImpl', 'ModuleRef', 'TypeSpec', 'ImplMap', 'FieldRVA', 'EncLog', 'EncMap', 'Assembly', 'AssemblyProcessor', 'AssemblyOS', 'AssemblyRef', 'AssemblyRefProcessor', 'AssemblyRefOS', 'File', 'ExportedType', 'ManifestResource', 'NestedClass', 'GenericParam', 'MethodSpec', 'GenericParamConstraint'];
const flagStr = (v, t) => t.filter(([b]) => v & b).map(x => x[1]).join(', ');
function wrapRva(M) {
  M.rvaToOff = rva => { for (const s of M.peSecs) { const sz = Math.max(s.vsize, s.rawSize); if (rva >= s.rva && rva < s.rva + sz) { const o = rva - s.rva; return o < s.rawSize ? s.off + o : -1; } } return rva < M.sizeOfHeaders ? rva : -1; };
}
export async function parsePE(src) {
  const h = await src.read(0, 64); const lf = new SV(h.buffer, h.byteOffset, h.byteLength).getUint32(60, true);
  const isMZ = h[0] === 77 && h[1] === 90;
  const base = isMZ ? lf : 0;
  const hd = await src.dv(base, 4096); const d = hd; const sigOff = isMZ ? 4 : 0;
  if (isMZ && d.getUint32(0, true) !== 0x4550) return null;
  const co = sigOff; const machine = d.getUint16(co, true), nsec = d.getUint16(co + 2, true), stamp = d.getUint32(co + 4, true), symPtr = d.getUint32(co + 8, true), nsym = d.getUint32(co + 12, true), optSize = d.getUint16(co + 16, true), chars = d.getUint16(co + 18, true);
  const mi = MACH[machine] || [null, 'machine 0x' + machine.toString(16)];
  const M = { format: 'PE', archKey: mi[0], sections: [], funcs: [], symbols: [], imports: [], exports: [], headers: [], gotMap: new Map(), info: [], le: true };
  M.chars = chars;
  if (!isMZ) return parseCOFFObj(src, M, d, mi, machine, nsec, stamp, symPtr, nsym);
  const oo = co + 20; const magic = optSize ? d.getUint16(oo, true) : 0; const pe64 = magic === 0x20b; M.bits = pe64 ? 64 : 32;
  M.fmtName = 'Windows PE ' + (pe64 ? 'PE32+ (64-bit)' : 'PE32 (32-bit)') + (chars & 0x2000 ? ' DLL' : ' executable');
  const entryRva = d.getUint32(oo + 16, true); const imageBase = pe64 ? u64(d, oo + 24, true) : d.getUint32(oo + 28, true); M.imageBase = imageBase;
  const o2 = oo + (pe64 ? 32 : 36); const secAlign = d.getUint32(o2, true), fileAlign = d.getUint32(o2 + 4, true), sizeOfImage = d.getUint32(oo + 56, true), sizeOfHeaders = d.getUint32(oo + 60, true), checksum = d.getUint32(oo + 64, true), subsys = d.getUint16(oo + 68, true), dllch = d.getUint16(oo + 70, true);
  M.sizeOfHeaders = sizeOfHeaders;
  const ndd = Math.min(d.getUint32(oo + (pe64 ? 108 : 92), true), 16), ddo = oo + (pe64 ? 112 : 96); const dd = [];
  for (let i = 0; i < ndd; i++) dd.push([d.getUint32(ddo + i * 8, true), d.getUint32(ddo + i * 8 + 4, true)]);
  const so = oo + optSize; const sb = await src.dv(base + so, Math.min(nsec, 96) * 40); M.peSecs = [];
  for (let i = 0; i < Math.min(nsec, 96, Math.floor(sb.byteLength / 40)); i++) { const o = i * 40; let name = cstr(new Uint8Array(sb.buffer, sb.byteOffset + o, 8), 0, 8); const vsize = sb.getUint32(o + 8, true), rva = sb.getUint32(o + 12, true), rawSize = sb.getUint32(o + 16, true), rawPtr = sb.getUint32(o + 20, true), fl = sb.getUint32(o + 36, true);
    if (/^\/\d+$/.test(name) && symPtr) { const lo = symPtr + nsym * 18 + parseInt(name.slice(1), 10); const nb = await src.read(lo, 64); if (nb.length) name = cstr(nb, 0, 64) || name; }
    M.peSecs.push({ name, vsize, rva, rawSize, off: rawPtr, fl });
    M.sections.push({ name, va: imageBase + rva, vsize, off: rawPtr, fsize: Math.min(rawSize, vsize || rawSize), r: !!(fl & 0x40000000), w: !!(fl & 0x80000000), x: !!(fl & 0x20000000) || !!(fl & 0x20), nobits: !rawSize, type: '0x' + fl.toString(16) }); }
  wrapRva(M);
  if (M.peSecs.some(s => s.rawSize && s.off + s.rawSize > src.size)) M.warn = (M.warn || '') + 'This file is cut short: some sections extend past its end, so only the part that is present is shown. ';
  M.entry = entryRva ? imageBase + entryRva : 0;
  if (entryRva) M.symbols.push({ va: M.entry, size: 0, name: chars & 0x2000 ? 'DllMain_entry' : 'entry', f: true });
  const rd = async (rva, n) => { const o = M.rvaToOff(rva); return o < 0 ? new Uint8Array(0) : src.read(o, n); };
  const ptr = pe64 ? 8 : 4;
  // exports
  try { if (dd[0] && dd[0][0]) { const eb = await rd(dd[0][0], 40); const E = new SV(eb.buffer, eb.byteOffset, eb.byteLength); const nameRva = E.getUint32(12, true), obase = E.getUint32(16, true), nf = Math.min(E.getUint32(20, true), 200000), nn = Math.min(E.getUint32(24, true), 200000), af = E.getUint32(28, true), an = E.getUint32(32, true), ao = E.getUint32(36, true);
    M.dllName = cstr(await rd(nameRva, 260), 0);
    const fa = await rd(af, nf * 4), na = await rd(an, nn * 4), oa = await rd(ao, nn * 2); const FA = new SV(fa.buffer, fa.byteOffset, fa.byteLength), NA = new SV(na.buffer, na.byteOffset, na.byteLength), OA = new SV(oa.buffer, oa.byteOffset, oa.byteLength);
    const named = new Map();
    for (let i = 0; i < nn && i * 4 + 4 <= na.length; i++) { const nm = cstr(await rd(NA.getUint32(i * 4, true), 300), 0); named.set(OA.getUint16(i * 2, true), nm); }
    for (let i = 0; i < nf && i * 4 + 4 <= fa.length; i++) { const r = FA.getUint32(i * 4, true); if (!r) continue; const fwd = r >= dd[0][0] && r < dd[0][0] + dd[0][1]; const nm = named.get(i) || ''; const e = { name: nm || '#' + (obase + i), ordinal: obase + i, va: imageBase + r, rva: r, fwd: fwd ? cstr(await rd(r, 300), 0) : '' };
      M.exports.push(e); if (!fwd && nm) M.symbols.push({ va: e.va, size: 0, name: nm, f: true }); } } } catch (e) { M.warn = (M.warn || '') + 'Export table could not be fully read. '; }
  // imports (normal + delay)
  const readImports = async (rva, delay) => {
    if (!rva) return; const es = delay ? 32 : 20; let count = 0;
    for (let i = 0; i < 4096; i++) { const b = await rd(rva + i * es, es); if (b.length < es) break; const D = new SV(b.buffer, b.byteOffset, b.byteLength);
      const ilt = delay ? D.getUint32(16, true) : (D.getUint32(0, true) || D.getUint32(16, true)), nm = D.getUint32(delay ? 4 : 12, true), iat = D.getUint32(delay ? 12 : 16, true); if (!nm && !iat) break;
      const lib = cstr(await rd(nm, 260), 0); const tb = ilt || iat; if (!tb) continue;
      const tbl = await rd(tb, 4096 * ptr); const T = new SV(tbl.buffer, tbl.byteOffset, tbl.byteLength);
      for (let k = 0; (k + 1) * ptr <= tbl.length && k < 4096; k++) { const v = pe64 ? u64(T, k * 8, true) : T.getUint32(k * 4, true); if (!v) break; const slot = imageBase + iat + k * ptr; let name, hint = 0, ord = 0;
        if (pe64 ? T.getUint32(k * 8 + 4, true) >= 0x80000000 : v & 0x80000000) { ord = pe64 ? T.getUint32(k * 8, true) & 0xffff : v & 0xffff; name = '#' + ord; } else { const nb = await rd(v, 258); hint = nb.length > 1 ? nb[0] | nb[1] << 8 : 0; name = cstr(nb, 2, 256); }
        M.imports.push({ lib, name, hint, ordinal: ord, va: slot, delay }); M.gotMap.set(slot, lib.replace(/\.dll$/i, '').toUpperCase() + '!' + name); if (++count > 150000) return; }
    } };
  try { if (dd[1]) await readImports(dd[1][0], false); if (dd[13]) await readImports(dd[13][0], true); } catch (e) { M.warn = (M.warn || '') + 'Import table could not be fully read. '; }
  // exception table (x64) -> function starts
  try { if (machine === 0x8664 && dd[3] && dd[3][0]) { const n = Math.min(Math.floor(dd[3][1] / 12), 300000); for (let base = 0; base < n; base += 20000) { const c = Math.min(20000, n - base); const b = await rd(dd[3][0] + base * 12, c * 12); const D = new SV(b.buffer, b.byteOffset, b.byteLength); for (let i = 0; i * 12 + 12 <= b.length; i++) { const s = D.getUint32(i * 12, true), e = D.getUint32(i * 12 + 4, true); if (s) M.symbols.push({ va: imageBase + s, size: e > s ? e - s : 0, name: '', f: true, unwind: true }); } } M.hasPdata = true; } } catch (e) { M.warn = (M.warn || '') + 'Exception table (function starts) could not be fully read. '; }
  // headers
  const dh = [['e_magic', 'MZ', 'DOS header'], ['e_lfanew', hex(lf), 'PE header offset']];
  M.headers.push({ title: 'DOS header', rows: dh });
  M.headers.push({ title: 'COFF file header', rows: [['Machine', hex(machine, 4), mi[1]], ['NumberOfSections', String(nsec), ''], ['TimeDateStamp', hex(stamp), ts(stamp)], ['SizeOfOptionalHeader', hex(optSize), ''], ['Characteristics', hex(chars, 4), flagStr(chars, CHARS)]] });
  M.headers.push({ title: 'Optional header', rows: [['Magic', hex(magic, 4), pe64 ? 'PE32+' : 'PE32'], ['AddressOfEntryPoint', hex(entryRva), 'RVA of entry'], ['ImageBase', hex(imageBase), ''], ['SectionAlignment', hex(secAlign), ''], ['FileAlignment', hex(fileAlign), ''], ['SizeOfImage', hex(sizeOfImage), ''], ['SizeOfHeaders', hex(sizeOfHeaders), ''], ['CheckSum', hex(checksum), ''], ['Subsystem', String(subsys), SUBSYS[subsys] || ''], ['DllCharacteristics', hex(dllch, 4), flagStr(dllch, DLLCH)]] });
  M.headers.push({ title: 'Data directories', cols: ['Directory', 'RVA', 'Size', 'Meaning'], rows: dd.map((x, i) => [DIRS[i] || '#' + i, hex(x[0]), hex(x[1]), x[0] ? 'present' : '-']) });
  const signed = dd[4] && dd[4][1] > 0;
  M.info = [['Format', M.fmtName], ['Architecture', mi[1] + (mi[0] ? '' : ' (not supported for disassembly)')], ['Entry point', hex(M.entry)], ['Image base', hex(imageBase)], ['Timestamp', ts(stamp)], ['Subsystem', SUBSYS[subsys] || String(subsys)], ['Signed', signed ? 'Yes (Authenticode signature present, not verified)' : 'No']];
  M.timestamp = stamp; M.subsystem = SUBSYS[subsys] || ''; M.signed = !!signed;
  // .NET
  try { if (dd[14] && dd[14][0]) { const cb = await rd(dd[14][0], 72); const C = new SV(cb.buffer, cb.byteOffset, cb.byteLength); const mdRva = C.getUint32(8, true), mdSize = C.getUint32(12, true), cflags = C.getUint32(16, true), tok = C.getUint32(20, true);
    const clr = { rows: [['cb', String(C.getUint32(0, true)), ''], ['Runtime version', C.getUint16(4, true) + '.' + C.getUint16(6, true), ''], ['MetaData', hex(mdRva) + ' size ' + hex(mdSize), ''], ['Flags', hex(cflags), (cflags & 1 ? 'IL only ' : '') + (cflags & 2 ? '32-bit required ' : '') + (cflags & 8 ? 'strong-name signed' : '')], ['EntryPointToken', hex(tok), '']] };
    const md = await rd(mdRva, 4096); const m = new SV(md.buffer, md.byteOffset, md.byteLength);
    if (m.getUint32(0, true) === 0x424a5342) { const vl = m.getUint32(12, true); const ver = cstr(md, 16, vl); let o = 16 + vl + 2; const ns = m.getUint16(o, true); o += 2; const streams = {}; const srows = [];
      for (let i = 0; i < ns && o + 8 < md.length; i++) { const so2 = m.getUint32(o, true), ss = m.getUint32(o + 4, true); const nm = cstr(md, o + 8, 32); streams[nm] = [so2, ss]; srows.push([nm, hex(so2), hex(ss)]); o += 8 + ((nm.length + 4) & ~3); }
      clr.rows.push(['Metadata version', ver, '']); M.headers.push({ title: '.NET CLR header', rows: clr.rows }); M.headers.push({ title: '.NET metadata streams', cols: ['Stream', 'Offset', 'Size'], rows: srows });
      const ts2 = streams['#~'] || streams['#-']; if (ts2) { const tb = await rd(mdRva + ts2[0], 4096); const T = new SV(tb.buffer, tb.byteOffset, tb.byteLength); const valid = u64(T, 8, true); const rows = []; let p = 24; for (let t = 0; t < 45; t++) { if (t < 32 ? (T.getUint32(8, true) >>> t) & 1 : (T.getUint32(12, true) >>> (t - 32)) & 1) { rows.push([TBL[t] || 'table ' + t, String(T.getUint32(p, true))]); p += 4; } } M.headers.push({ title: '.NET metadata tables (row counts)', cols: ['Table', 'Rows'], rows }); }
      M.info.push(['.NET', 'Managed assembly (CLR ' + ver + '). IL method bodies are not disassembled in this version; native stubs are.']); M.dotnet = true; } } } catch (e) { M.warn = (M.warn || '') + '.NET metadata could not be fully read. '; }
  M.resourceDir = dd[2] && dd[2][0] ? dd[2] : null;
  M.readRva = rd;
  return M;
}
export async function peResources(src, M) {
  if (!M.resourceDir) return { items: [] }; const [rva, size] = M.resourceDir; const out = []; let budget = 6000;
  const rd = M.readRva;
  async function dir(off, depth, path) {
    if (budget-- < 0 || depth > 2) return; const b = await rd(rva + off, 16); if (b.length < 16) return; const D = new SV(b.buffer, b.byteOffset, b.byteLength); const nn = D.getUint16(12, true), ni = D.getUint16(14, true); const ent = await rd(rva + off + 16, (nn + ni) * 8); const E = new SV(ent.buffer, ent.byteOffset, ent.byteLength);
    for (let i = 0; i < nn + ni && i * 8 + 8 <= ent.length; i++) { const id = E.getUint32(i * 8, true), tgt = E.getUint32(i * 8 + 4, true); let nm; if (id & 0x80000000) { const nb = await rd(rva + (id & 0x7fffffff), 2 + 200); const len = nb[0] | nb[1] << 8; nm = new TextDecoder('utf-16le').decode(nb.subarray(2, 2 + Math.min(len, 100) * 2)); } else nm = depth === 0 ? (RT[id] || 'type ' + id) : depth === 2 ? 'lang ' + id : '#' + id;
      const np = path.concat([nm]); if (tgt & 0x80000000) await dir(tgt & 0x7fffffff, depth + 1, np); else { const db = await rd(rva + tgt, 16); const DD = new SV(db.buffer, db.byteOffset, db.byteLength); out.push({ path: np, rva: DD.getUint32(0, true), size: DD.getUint32(4, true), type: np[0] }); } } }
  await dir(0, 0, []); return { items: out };
}
export async function peResourceText(src, M, item) {
  const n = Math.min(item.size, 65536); const b = await M.readRva(item.rva, n); if (item.type === 'MANIFEST') return new TextDecoder(b[0] === 0xff ? 'utf-16le' : 'utf-8').decode(b);
  if (item.type === 'VERSION') { const D = new SV(b.buffer, b.byteOffset, b.byteLength); const out = []; const al = o => (o + 3) & ~3;
    const key = o => { let t = ''; while (o + 1 < b.length && D.getUint16(o, true)) { t += String.fromCharCode(D.getUint16(o, true)); o += 2; } return [t, o + 2]; };
    const blk = (o, depth) => { if (o + 6 > b.length || depth > 4) return b.length; const len = D.getUint16(o, true), vl = D.getUint16(o + 2, true), ty = D.getUint16(o + 4, true); const [k, ko] = key(o + 6); const v = al(ko); const end = Math.min(o + (len || b.length), b.length);
      if (depth === 2 && ty === 1) out.push('-- ' + k + ' --'); if (depth === 3 && ty === 1) out.push(k + ': ' + new TextDecoder('utf-16le').decode(b.subarray(v, Math.min(b.length, v + vl * 2))).replace(/\0.*$/, ''));
      let c = al(v + (ty === 1 ? vl * 2 : vl)); let g = 0; while (c < end && g++ < 200) c = al(blk(c, depth + 1)); return end; };
    try { blk(0, 0); } catch (e) { } return out.join('\n') || '(no version strings)'; }
  return '';
}
async function parseCOFFObj(src, M, d, mi, machine, nsec, stamp, symPtr, nsym) {
  M.fmtName = 'COFF object file'; M.bits = machine === 0x8664 || machine === 0xaa64 ? 64 : 32; M.imageBase = 0; M.isObj = true; M.entry = 0;
  const sb = await src.dv(20, Math.min(nsec, 4000) * 40); let va = 0; const rels = [];
  for (let i = 0; i < Math.min(nsec, 4000, Math.floor(sb.byteLength / 40)); i++) { const o = i * 40; let name = cstr(new Uint8Array(sb.buffer, sb.byteOffset + o, 8), 0, 8); if (/^\/\d+$/.test(name) && symPtr) { const nb = await src.read(symPtr + nsym * 18 + parseInt(name.slice(1), 10), 64); if (nb.length) name = cstr(nb, 0, 64) || name; } const size = sb.getUint32(o + 16, true), ptr = sb.getUint32(o + 20, true), rp = sb.getUint32(o + 24, true), nr = sb.getUint16(o + 32, true), fl = sb.getUint32(o + 36, true);
    va = Math.ceil(va / 4096) * 4096; M.sections.push({ name, va, vsize: size, off: ptr, fsize: ptr ? size : 0, r: true, w: !!(fl & 0x80000000), x: !!(fl & 0x20000000), nobits: !ptr, type: '0x' + fl.toString(16), relPtr: rp, nrel: nr, shIdx: i + 1 }); va += size; }
  // symbols
  const strSize = nsym ? (await src.dv(symPtr + nsym * 18, 4)).getUint32(0, true) : 0; const strs = nsym ? await src.read(symPtr + nsym * 18, Math.min(strSize, 32 << 20)) : new Uint8Array(0);
  const syms = []; M.coffSym = syms;
  let skipAux = 0;
  for (let base = 0; base < Math.min(nsym, 400000); base += 20000) { const c = Math.min(20000, nsym - base); const b = await src.dv(symPtr + base * 18, c * 18);
    for (let i = 0; i < c; i++) { const o = i * 18; if (o + 18 > b.byteLength) break; if (skipAux > 0) { skipAux--; continue; } let name; if (b.getUint32(o, true) === 0) name = cstr(strs, b.getUint32(o + 4, true), 512); else name = cstr(new Uint8Array(b.buffer, b.byteOffset + o, 8), 0, 8);
      const value = b.getUint32(o + 8, true), sn = b.getInt16(o + 12, true), type = b.getUint16(o + 14, true), cls = b.getUint8(o + 16), aux = b.getUint8(o + 17); syms[base + i] = name; const sec = sn > 0 ? M.sections[sn - 1] : null;
      if (sec && (cls === 2 || cls === 3) && name) M.symbols.push({ va: sec.va + value, size: 0, name, f: (type >> 4) === 2 || sec.x && cls === 2 }); skipAux = aux; } }
  M.relocFor = async sec => { if (!sec.nrel) return null; if (sec._c) return sec._c; const b = await src.dv(sec.relPtr, sec.nrel * 10); const arr = []; for (let i = 0; i < Math.min(sec.nrel, Math.floor(b.byteLength / 10)); i++) { const o = i * 10; arr.push({ off: b.getUint32(o, true), sym: b.getUint32(o + 4, true), t: b.getUint16(o + 8, true), add: 0, name: syms[b.getUint32(o + 4, true)] || '' }); } arr.sort((a, b2) => a.off - b2.off); sec._c = arr; return arr; };
  const AMD = { 1: 'IMAGE_REL_AMD64_ADDR64', 2: 'IMAGE_REL_AMD64_ADDR32', 3: 'IMAGE_REL_AMD64_ADDR32NB', 4: 'IMAGE_REL_AMD64_REL32', 5: 'IMAGE_REL_AMD64_REL32_1', 10: 'IMAGE_REL_AMD64_SECTION', 11: 'IMAGE_REL_AMD64_SECREL' }, I386 = { 6: 'IMAGE_REL_I386_DIR32', 7: 'IMAGE_REL_I386_DIR32NB', 20: 'IMAGE_REL_I386_REL32' };
  M.relocTypeName = t => (machine === 0x8664 ? AMD : I386)[t] || 'IMAGE_REL_' + t;
  M.headers.push({ title: 'COFF file header', rows: [['Machine', hex(machine, 4), mi[1]], ['NumberOfSections', String(nsec), ''], ['TimeDateStamp', hex(stamp), ts(stamp)], ['PointerToSymbolTable', hex(symPtr), ''], ['NumberOfSymbols', String(nsym), '']] });
  M.info = [['Format', M.fmtName], ['Architecture', mi[1] + (mi[0] ? '' : ' (not supported for disassembly)')], ['Timestamp', ts(stamp)], ['Sections', String(nsec)], ['Symbols', String(nsym)]];
  return M;
}
