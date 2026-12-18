// guessArch(bytes): heuristic only. Returns [{arch, score (0..1), reason}] sorted high to low.
const be = (b, i) => b[i] << 8 | b[i + 1];
const le = (b, i) => b[i] | b[i + 1] << 8;
export function guessArch(b) {
  const out = []; const n = b.length;
  const add = (arch, score, reason) => out.push({ arch, score: Math.max(0, Math.min(1, +score.toFixed(3))), reason });
  if (n < 8) return out;
  // Cortex-M
  const sp = (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0, rs = (b[4] | b[5] << 8 | b[6] << 16 | b[7] << 24) >>> 0;
  if ((sp >>> 24 === 0x20 || sp >>> 24 === 0x10 || sp >>> 24 === 0x30) && (rs & 1) && (rs >>> 24 === 0x08 || rs >>> 20 < 0x10 || rs >>> 24 === 0x60)) add('cortex-m', 0.95, 'SP in RAM and odd Thumb reset vector');
  // AVR: vectors at 0 as jmp (4 bytes) or rjmp (2 bytes)
  { let jm = 0, rj = 0; const nv = Math.min(26, n >> 2);
    for (let i = 0; i < nv; i++) { const w = le(b, i * 4); if ((w & 0xFE0E) === 0x940C) { const t = (((w >> 3) & 0x3E) | (w & 1)) * 65536 + le(b, i * 4 + 2); if (t * 2 < n + 65536) jm++; } }
    const nr = Math.min(26, n >> 1);
    for (let i = 0; i < nr; i++) { const w = le(b, i * 2); if ((w & 0xF000) === 0xC000 || w === 0x9518) rj++; }
    const s1 = jm / Math.max(nv, 1), s2 = rj / Math.max(nr, 1);
    add('avr', Math.max(s1 > 0.5 ? 0.6 + 0.4 * s1 : s1 * 0.8, s2 > 0.5 ? 0.45 + 0.4 * s2 : s2 * 0.4), jm >= rj ? 'vector table of jmp at 0' : 'vector table of rjmp at 0'); }
  // 8051
  { let s = 0; const v = [0x00, 0x03, 0x0B, 0x13, 0x1B, 0x23];
    if (b[0] === 0x02 && be(b, 1) < Math.max(n, 0x10000)) s += 0.45; else if (b[0] === 0x80 || b[0] === 0x01) s += 0.25;
    let k = 0; for (let i = 1; i < v.length && v[i] + 3 <= n; i++) { const c = b[v[i]]; if (c === 0x32 || c === 0x02 || c === 0x01 || c === 0x21 || c === 0x80 || c === 0x00 || c === 0xFF) k++; }
    s += 0.1 * k; add('8051', s, 'ljmp at 0 and vector slots 0x03/0x0B/0x13/0x1B/0x23'); }
  // PIC (little endian words)
  { const nw = Math.min(32, n >> 1); let ok14 = 0, ok12 = 0, ok16 = 0;
    for (let i = 0; i < nw; i++) { const w = le(b, i * 2); if (w < 0x4000) ok14++; if (w < 0x1000) ok12++; }
    const w0 = le(b, 0), w4 = n >= 10 ? le(b, 8) : 0;
    let s14 = ok14 / nw * 0.4; if ((w0 & 0xF800) === 0x2800) s14 += 0.35; if ((w0 & 0xFF80) === 0x0000 && w0 !== 0) s14 += 0.05; if (ok14 === nw && ((w4 & 0xF800) === 0x2800 || w4 === 0x0009 || w4 === 0)) s14 += 0.15;
    if (ok14 < nw) s14 *= 0.3;
    add('pic16', s14, '14-bit words, goto at reset vector');
    let s12 = ok12 / nw * 0.3; if ((w0 & 0xE00) === 0xA00) s12 += 0.2; if (ok12 < nw) s12 *= 0.2; add('pic12', s12 * 0.7, '12-bit words, goto/movlw at reset');
    let s18 = 0; const hi0 = w0 >> 8; if (hi0 === 0xEF || hi0 === 0xD0 || (hi0 >= 0xD0 && hi0 <= 0xD7)) s18 += 0.4; if (n >= 0x1A) { const a = le(b, 8) >> 8, c = le(b, 0x18) >> 8; if (a === 0xEF || a === 0xF0 || a === 0x00 || a === 0xFF) s18 += 0.1; if (c === 0xEF || c === 0xF0 || c === 0x00 || c === 0xFF) s18 += 0.1; }
    if (ok14 === nw) s18 *= 0.3;
    if (n >= 4 && (le(b, 2) >> 12) === 0xF && hi0 === 0xEF) s18 += 0.25;
    add('pic18', s18, 'goto/bra at reset, vectors at 0x08/0x18'); }
  // Z80
  { let s = 0; if (b[0] === 0xF3) s += 0.3; if (b[0] === 0xC3) s += 0.3; if (n > 0x39 && (b[0x38] === 0xC3 || b[0x38] === 0xFB || b[0x38] === 0xED || b[0x38] === 0xC9)) s += 0.2; if (n > 0x67 && (b[0x66] === 0xED || b[0x66] === 0xC3 || b[0x66] === 0xC9)) s += 0.15; add('z80', s, 'di/jp at 0, rst 38h / nmi 66h'); }
  // 6502: vectors at end of a 4/8/16/32 KB image
  { let s = 0; if (n >= 0x100) { const v = (i) => b[n - 6 + i] | b[n - 5 + i] << 8; const nmi = v(0), res = v(2), irq = v(4);
      const base = 0x10000 - n; const ok = (x) => x >= base && x < 0x10000; if (ok(res)) s += 0.3; if (ok(nmi)) s += 0.2; if (ok(irq)) s += 0.2; if (n >= 0x1000 && ok(res) && b[res - base] !== 0x00 && b[res - base] !== 0xFF) s += 0.1; }
    add('6502', s, 'NMI/RESET/IRQ vectors at end of image'); }
  out.sort((x, y) => y.score - x.score);
  return out;
}
