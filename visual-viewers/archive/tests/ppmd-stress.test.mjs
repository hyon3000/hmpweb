// Stress test of the PPMd var.H model (rar3-ppmd.mjs): a small test-only encoder drives the same model code, then the decoder must reproduce the input.
// It forces model restarts, free-block gluing and rescaling with tiny memory sizes. (The model itself is verified against real RAR data by archive.test.mjs.)
// Run: node visual-viewers/archive/tests/ppmd-stress.test.mjs
import { Ppmd7 } from '../rar3-ppmd.mjs?v=1';
const NS2BSx = ns => (ns - 1 === 0 ? 0 : ns - 1 === 1 ? 2 : ns - 1 < 11 ? 4 : 6);
class Enc {
  constructor() { this.low = 0; this.range = 0xffffffff; this.out = []; }
  put(start, size, total) { this.range = Math.floor(this.range / total); this.low = (this.low + this.range * start) >>> 0; this.range = (this.range * size) >>> 0; this.norm(); }
  norm() { for (;;) { if (((this.low ^ ((this.low + this.range) >>> 0)) >>> 0) >= 0x1000000) { if (this.range >= 0x8000) break; this.range = (-this.low >>> 0) & 0x7fff; } this.out.push(this.low >>> 24); this.range = (this.range << 8) >>> 0; this.low = (this.low << 8) >>> 0; } }
  flush() { for (let i = 0; i < 4; i++) { this.out.push(this.low >>> 24); this.low = (this.low << 8) >>> 0; } }
}
function encodeSymbol(P, E, sym) {
  const h = P.h, w = P.w, d = P.d, mask = P.mask; let mc = P.minCtx;
  if (w[mc >> 1] !== 1) {
    let s = d[(mc + 4) >> 2]; const sfq = w[(mc + 2) >> 1]; let hi = h[s + 1];
    if (h[s] === sym) { E.put(0, h[s + 1], sfq); P.found = s; P.update1_0(); return; }
    P.prevSuccess = 0; let i = w[mc >> 1] - 1;
    do { s += 6; if (h[s] === sym) { E.put(hi, h[s + 1], sfq); P.found = s; P.update1(); return; } hi += h[s + 1]; } while (--i);
    P.hiBits = h[P.found] < 0x40 ? 0 : 8; E.put(hi, sfq - hi, sfq);
    mask.fill(255); mask[h[s]] = 0; i = w[mc >> 1] - 1; do { s -= 6; mask[h[s]] = 0; } while (--i);
  } else {
    const os = mc + 2; P.hiBits = h[P.found] < 0x40 ? 0 : 8;
    const bi = (h[os + 1] - 1) * 64 + P.prevSuccess + NS2BSx(w[d[(mc + 8) >> 2] >> 1]) + P.hiBits + 2 * (h[os] < 0x40 ? 0 : 8) + ((P.runLength >> 26) & 0x20);
    const prob = P.binSumm[bi];
    if (h[os] === sym) { E.put(0, prob, 1 << 14); P.binSumm[bi] = prob + 128 - ((prob + 32) >> 7); P.found = os; P.updateBin(); return; }
    E.put(prob, (1 << 14) - prob, 1 << 14); const np = prob - ((prob + 32) >> 7); P.binSumm[bi] = np; P.initEsc = [25, 14, 9, 7, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 2][np >> 10];
    mask.fill(255); mask[h[os]] = 0; P.prevSuccess = 0;
  }
  const ps = P.ps;
  for (;;) {
    const numMasked = w[P.minCtx >> 1];
    do { P.orderFall++; if (!d[(P.minCtx + 8) >> 2]) throw new Error('no suffix'); P.minCtx = d[(P.minCtx + 8) >> 2]; } while (w[P.minCtx >> 1] === numMasked);
    mc = P.minCtx; let hi = 0, s = d[(mc + 4) >> 2], i = 0; const num = w[mc >> 1] - numMasked;
    do { if (mask[h[s]]) { hi += h[s + 1]; ps[i++] = s; } s += 6; } while (i !== num);
    const see = P.makeEsc(numMasked), freqSum = P.escFreq + hi;
    let acc = 0, hit = -1; for (let k = 0; k < i; k++) { if (h[ps[k]] === sym) { hit = k; break; } acc += h[ps[k] + 1]; }
    if (hit >= 0) {
      s = ps[hit]; E.put(acc, h[s + 1], freqSum);
      if (P.seeShift[see] < 7 && --P.seeCount[see] === 0) { P.seeSumm[see] <<= 1; P.seeCount[see] = 3 << P.seeShift[see]++; }
      P.found = s; P.update2(); return;
    }
    E.put(hi, freqSum - hi, freqSum); P.seeSumm[see] += freqSum;
    do { mask[h[ps[--i]]] = 0; } while (i !== 0);
  }
}
let seed = 1; const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8);
const words = []; for (let i = 0; i < 400; i++) { let w = ''; for (let k = 3 + (rnd() % 7); k > 0; k--) w += String.fromCharCode(97 + (rnd() % 26)); words.push(w); }
let fails = 0;
for (const [kind, size, order] of [['text', 1 << 16, 6], ['text', 1 << 18, 16], ['bin', 1 << 17, 8], ['text', 1 << 20, 30], ['text', 1 << 17, 64], ['bin', 1 << 19, 3]]) {
  const n = 600000, data = new Uint8Array(n); let p = 0;
  if (kind === 'text') while (p < n) { const w = words[(rnd() % 400) * (rnd() % 3 === 0 ? 1 : 0) + (rnd() % 40)] + ' '; for (let i = 0; i < w.length && p < n; i++) data[p++] = w.charCodeAt(i); }
  else for (; p < n; p++) data[p] = rnd() % 5 === 0 ? rnd() & 255 : (p * 7) & 255;
  const c = { glue: 0, restart: 0, rescale: 0 }, orig = {}; for (const m of Object.keys(c)) { const o = orig[m] = Ppmd7.prototype[m]; Ppmd7.prototype[m] = function (...a) { c[m]++; return o.apply(this, a); }; }
  const P = new Ppmd7(size, order), E = new Enc(); for (const x of data) encodeSymbol(P, E, x); E.flush();
  const Q = new Ppmd7(size, order); Q.init(Uint8Array.from(E.out), 0); let ok = true;
  for (let i = 0; i < n; i++) if (Q.decodeSymbol() !== data[i]) { ok = false; console.log('  first mismatch at', i); break; }
  for (const m of Object.keys(c)) Ppmd7.prototype[m] = orig[m];
  console.log((ok ? 'PASS ' : 'FAIL ') + `ppmd ${kind} mem=${size} order=${order} ${n} bytes -> ${E.out.length}`, JSON.stringify(c)); if (!ok) fails++;
}
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
