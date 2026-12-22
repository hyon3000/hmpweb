// MIT License. Copyright (c) HMP Web contributors.
// PPMd variant H (the text model of RAR 2.9 / 3.x / 4.x) with RAR's carry-less range decoder. Written from the public description of the
// algorithm (D. Shkarin, "PPMd var.H", 2001; the model is public knowledge and widely documented). All model memory is one byte heap
// addressed by 32-bit offsets, as the format's memory limit (1..256 MB, chosen by the archive) expects.
const MAX_O = 64, UNIT = 12, MAX_FREQ = 124, INT_BITS = 7, PERIOD_BITS = 7, BIN_SCALE = 1 << 14, NIDX = 38;
const INIT_BIN_ESC = [0x3CDD, 0x1F3F, 0x59BF, 0x48F3, 0x64A1, 0x5ABC, 0x6632, 0x6051], EXP_ESC = [25, 14, 9, 7, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 2];
const I2U = new Uint8Array(NIDX), U2I = new Uint8Array(128), NS2BS = new Uint8Array(256), NS2I = new Uint8Array(256), HB2F = new Uint8Array(256);
(() => {
  let k = 0; for (let i = 0; i < NIDX; i++) { let step = i >= 12 ? 4 : (i >> 2) + 1; do { U2I[k++] = i; } while (--step); I2U[i] = k; }
  NS2BS[0] = 0; NS2BS[1] = 2; NS2BS.fill(4, 2, 11); NS2BS.fill(6, 11, 256);
  let i = 0; for (; i < 3; i++) NS2I[i] = i; for (let m = i, kk = 1; i < 256; i++) { NS2I[i] = m; if (--kk === 0) kk = (++m) - 2; }
  HB2F.fill(8, 0x40, 0x100);
})();
export class PpmdError extends Error {}
export class Ppmd7 {
  // size in bytes (a multiple of 1 MB in RAR), maxOrder 2..64
  constructor(size, maxOrder) {
    this.size = size; this.maxOrder = maxOrder; this.align = 4 - (size & 3);
    const total = (this.align + size + UNIT + 3) & ~3; this.h = new Uint8Array(total);
    this.w = new Uint16Array(this.h.buffer); this.d = new Uint32Array(this.h.buffer);
    this.free = new Uint32Array(NIDX); this.binSumm = new Uint16Array(128 * 64);
    this.seeSumm = new Uint16Array(25 * 16 + 1); this.seeShift = new Uint8Array(25 * 16 + 1); this.seeCount = new Uint8Array(25 * 16 + 1);
    this.mask = new Uint8Array(256); this.ps = new Uint32Array(256); this.cps = new Uint32Array(MAX_O + 1);
    this.restart(); this.seeShift[400] = PERIOD_BITS; this.seeSumm[400] = 0; this.seeCount[400] = 64;
    this.initEsc = 0; this.hiBits = 0;
  }
  // ---- field helpers (offsets) ----
  ns(c) { return this.w[c >> 1]; } sf(c) { return this.w[(c + 2) >> 1]; } stats(c) { return this.d[(c + 4) >> 2]; } suffix(c) { return this.d[(c + 8) >> 2]; }
  succ(s) { return (this.w[(s + 2) >> 1] | (this.w[(s + 4) >> 1] << 16)) >>> 0; }
  setSucc(s, v) { this.w[(s + 2) >> 1] = v & 0xffff; this.w[(s + 4) >> 1] = v >>> 16; }
  // ---- allocator ----
  insertNode(n, i) { this.d[n >> 2] = this.free[i]; this.free[i] = n; }
  removeNode(i) { const n = this.free[i]; this.free[i] = this.d[n >> 2]; return n; }
  splitBlock(ptr, oldI, newI) {
    const nu = I2U[oldI] - I2U[newI]; ptr += I2U[newI] * UNIT; let i = U2I[nu - 1];
    if (I2U[i] !== nu) { const k = I2U[--i]; this.insertNode(ptr + k * UNIT, nu - k - 1); }
    this.insertNode(ptr, i);
  }
  glue() {
    const w = this.w, d = this.d, head = this.align + this.size; let n = head; this.glueCount = 255;
    // node: Stamp u16 @0, NU u16 @2, Next u32 @4, Prev u32 @8
    for (let i = 0; i < NIDX; i++) {
      const nu = I2U[i]; let next = this.free[i]; this.free[i] = 0;
      while (next !== 0) { const node = next; d[(node + 4) >> 2] = n; d[(n + 8) >> 2] = node; n = node; next = d[node >> 2]; w[node >> 1] = 0; w[(node + 2) >> 1] = nu; }
    }
    w[head >> 1] = 1; d[(head + 4) >> 2] = n; d[(n + 8) >> 2] = head;
    if (this.loUnit !== this.hiUnit) w[this.loUnit >> 1] = 1;
    while (n !== head) {
      const node = n; let nu = w[(node + 2) >> 1];
      for (;;) {
        const n2 = node + nu * UNIT; nu += w[(n2 + 2) >> 1];
        if (w[n2 >> 1] !== 0 || nu >= 0x10000) break;
        d[(d[(n2 + 8) >> 2] + 4) >> 2] = d[(n2 + 4) >> 2]; d[(d[(n2 + 4) >> 2] + 8) >> 2] = d[(n2 + 8) >> 2];
        w[(node + 2) >> 1] = nu;
      }
      n = d[(node + 4) >> 2];
    }
    for (n = d[(head + 4) >> 2]; n !== head;) {
      let node = n; const next = d[(node + 4) >> 2]; let nu = w[(node + 2) >> 1];
      for (; nu > 128; nu -= 128, node += 128 * UNIT) this.insertNode(node, NIDX - 1);
      let i = U2I[nu - 1]; if (I2U[i] !== nu) { const k = I2U[--i]; this.insertNode(node + k * UNIT, nu - k - 1); }
      this.insertNode(node, i); n = next;
    }
  }
  allocRare(indx) {
    if (this.glueCount === 0) { this.glue(); if (this.free[indx] !== 0) return this.removeNode(indx); }
    let i = indx;
    do { if (++i === NIDX) { const nb = I2U[indx] * UNIT; this.glueCount--; return (this.unitsStart - this.text) > nb ? (this.unitsStart -= nb) : 0; } } while (this.free[i] === 0);
    const r = this.removeNode(i); this.splitBlock(r, i, indx); return r;
  }
  allocUnits(indx) {
    if (this.free[indx] !== 0) return this.removeNode(indx);
    const nb = I2U[indx] * UNIT; if (nb <= this.hiUnit - this.loUnit) { const r = this.loUnit; this.loUnit += nb; return r; }
    return this.allocRare(indx);
  }
  shrinkUnits(old, oldNU, newNU) {
    const i0 = U2I[oldNU - 1], i1 = U2I[newNU - 1]; if (i0 === i1) return old;
    if (this.free[i1] !== 0) { const p = this.removeNode(i1); this.h.copyWithin(p, old, old + newNU * UNIT); this.insertNode(old, i0); return p; }
    this.splitBlock(old, i0, i1); return old;
  }
  // ---- model ----
  restart() {
    const h = this.h, w = this.w, d = this.d; this.free.fill(0);
    this.text = this.align; this.hiUnit = this.text + this.size;
    this.loUnit = this.unitsStart = this.hiUnit - Math.floor(this.size / 8 / UNIT) * 7 * UNIT; this.glueCount = 0;
    this.orderFall = this.maxOrder; this.runLength = this.initRL = -(this.maxOrder < 12 ? this.maxOrder : 12) - 1; this.prevSuccess = 0;
    this.hiUnit -= UNIT; const c = this.minCtx = this.maxCtx = this.hiUnit;
    d[(c + 8) >> 2] = 0; w[c >> 1] = 256; w[(c + 2) >> 1] = 257;
    this.found = this.loUnit; this.loUnit += 128 * UNIT; d[(c + 4) >> 2] = this.found;
    for (let i = 0; i < 256; i++) { const s = this.found + i * 6; h[s] = i; h[s + 1] = 1; this.setSucc(s, 0); }
    for (let i = 0; i < 128; i++) for (let k = 0; k < 8; k++) { const v = BIN_SCALE - Math.floor(INIT_BIN_ESC[k] / (i + 2)); for (let m = 0; m < 64; m += 8) this.binSumm[i * 64 + k + m] = v; }
    for (let i = 0; i < 25; i++) for (let k = 0; k < 16; k++) { const x = i * 16 + k; this.seeShift[x] = PERIOD_BITS - 4; this.seeSumm[x] = (5 * i + 10) << (PERIOD_BITS - 4); this.seeCount[x] = 4; }
  }
  createSuccessors(skip) {
    const h = this.h, w = this.w, d = this.d, ps = this.cps; let c = this.minCtx, np = 0; const fs = this.found, upBranch = this.succ(fs), fsym = h[fs];
    if (!skip) ps[np++] = fs;
    while (d[(c + 8) >> 2]) {
      c = d[(c + 8) >> 2]; let s;
      if (w[c >> 1] !== 1) { s = d[(c + 4) >> 2]; while (h[s] !== fsym) s += 6; } else s = c + 2;
      const sc = this.succ(s);
      if (sc !== upBranch) { c = sc; if (np === 0) return c; break; }
      ps[np++] = s;
    }
    const upSym = h[upBranch]; let upFreq; const upSucc = upBranch + 1;
    if (w[c >> 1] === 1) upFreq = h[c + 3];
    else {
      let s = d[(c + 4) >> 2]; while (h[s] !== upSym) s += 6;
      const cf = h[s + 1] - 1, s0 = w[(c + 2) >> 1] - w[c >> 1] - cf;
      upFreq = 1 + ((2 * cf <= s0) ? (5 * cf > s0 ? 1 : 0) : Math.floor((2 * cf + 3 * s0 - 1) / (2 * s0)));
    }
    do {
      let c1;
      if (this.hiUnit !== this.loUnit) c1 = (this.hiUnit -= UNIT);
      else if (this.free[0] !== 0) c1 = this.removeNode(0);
      else { c1 = this.allocRare(0); if (!c1) return 0; }
      w[c1 >> 1] = 1; h[c1 + 2] = upSym; h[c1 + 3] = upFreq & 255; this.setSucc(c1 + 2, upSucc); d[(c1 + 8) >> 2] = c;
      this.setSucc(ps[--np], c1); c = c1;
    } while (np !== 0);
    return c;
  }
  swap(a, b) { const h = this.h; for (let i = 0; i < 6; i++) { const t = h[a + i]; h[a + i] = h[b + i]; h[b + i] = t; } }
  updateModel() {
    const h = this.h, w = this.w, d = this.d, fs = this.found, fsym = h[fs], ffreq = h[fs + 1]; let fSucc = this.succ(fs);
    if (ffreq < MAX_FREQ / 4 && d[(this.minCtx + 8) >> 2] !== 0) {
      const c = d[(this.minCtx + 8) >> 2];
      if (w[c >> 1] === 1) { const s = c + 2; if (h[s + 1] < 32) h[s + 1]++; }
      else {
        let s = d[(c + 4) >> 2];
        if (h[s] !== fsym) { do { s += 6; } while (h[s] !== fsym); if (h[s + 1] >= h[s - 6 + 1]) { this.swap(s, s - 6); s -= 6; } }
        if (h[s + 1] < MAX_FREQ - 9) { h[s + 1] += 2; w[(c + 2) >> 1] += 2; }
      }
    }
    if (this.orderFall === 0) {
      this.minCtx = this.maxCtx = this.createSuccessors(true);
      if (this.minCtx === 0) { this.restart(); return; }
      this.setSucc(this.found, this.minCtx); return;
    }
    h[this.text++] = fsym; let successor = this.text;
    if (this.text >= this.unitsStart) { this.restart(); return; }
    if (fSucc) {
      if (fSucc <= successor) { const cs = this.createSuccessors(false); if (cs === 0) { this.restart(); return; } fSucc = cs; }
      if (--this.orderFall === 0) { successor = fSucc; this.text -= (this.maxCtx !== this.minCtx) ? 1 : 0; }
    } else { this.setSucc(this.found, successor); fSucc = this.minCtx; }
    const ns = w[this.minCtx >> 1], ffr = h[this.found + 1], s0 = w[(this.minCtx + 2) >> 1] - ns - (ffr - 1);
    for (let c = this.maxCtx; c !== this.minCtx; c = d[(c + 8) >> 2]) {
      const ns1 = w[c >> 1]; let cf, sfq;
      if (ns1 !== 1) {
        if ((ns1 & 1) === 0) {
          const oldNU = ns1 >> 1, i = U2I[oldNU - 1];
          if (i !== U2I[oldNU]) {
            const ptr = this.allocUnits(i + 1); if (!ptr) { this.restart(); return; }
            const old = d[(c + 4) >> 2]; h.copyWithin(ptr, old, old + oldNU * UNIT); this.insertNode(old, i); d[(c + 4) >> 2] = ptr;
          }
        }
        const sfv = w[(c + 2) >> 1]; w[(c + 2) >> 1] = sfv + (2 * ns1 < ns ? 1 : 0) + 2 * ((4 * ns1 <= ns ? 1 : 0) & (sfv <= 8 * ns1 ? 1 : 0));
      } else {
        const s = this.allocUnits(0); if (!s) { this.restart(); return; }
        h.copyWithin(s, c + 2, c + 8); d[(c + 4) >> 2] = s;
        if (h[s + 1] < MAX_FREQ / 4 - 1) h[s + 1] <<= 1; else h[s + 1] = MAX_FREQ - 4;
        w[(c + 2) >> 1] = h[s + 1] + this.initEsc + (ns > 3 ? 1 : 0);
      }
      const csf = w[(c + 2) >> 1]; cf = 2 * ffr * (csf + 6); sfq = s0 + csf;
      if (cf < 6 * sfq) { cf = 1 + (cf > sfq ? 1 : 0) + (cf >= 4 * sfq ? 1 : 0); w[(c + 2) >> 1] = csf + 3; }
      else { cf = 4 + (cf >= 9 * sfq ? 1 : 0) + (cf >= 12 * sfq ? 1 : 0) + (cf >= 15 * sfq ? 1 : 0); w[(c + 2) >> 1] = csf + cf; }
      const s = d[(c + 4) >> 2] + ns1 * 6; this.setSucc(s, successor); h[s] = fsym; h[s + 1] = cf; w[c >> 1] = ns1 + 1;
    }
    this.maxCtx = this.minCtx = fSucc;
  }
  rescale() {
    const h = this.h, w = this.w, mc = this.minCtx, stats = this.d[(mc + 4) >> 2]; let s = this.found; const tmp = new Uint8Array(6);
    if (s !== stats) { tmp.set(h.subarray(s, s + 6)); do { h.copyWithin(s, s - 6, s); s -= 6; } while (s !== stats); h.set(tmp, s); }
    let esc = w[(mc + 2) >> 1] - h[s + 1]; h[s + 1] += 4; const adder = this.orderFall !== 0 ? 1 : 0;
    h[s + 1] = (h[s + 1] + adder) >> 1; let sum = h[s + 1], i = w[mc >> 1] - 1;
    do {
      s += 6; esc -= h[s + 1]; h[s + 1] = (h[s + 1] + adder) >> 1; sum += h[s + 1];
      if (h[s + 1] > h[s - 6 + 1]) {
        let s1 = s; tmp.set(h.subarray(s1, s1 + 6));
        do { h.copyWithin(s1, s1 - 6, s1); s1 -= 6; } while (s1 !== stats && tmp[1] > h[s1 - 6 + 1]);
        h.set(tmp, s1);
      }
    } while (--i);
    if (h[s + 1] === 0) {
      const numStats = w[mc >> 1]; do { i++; s -= 6; } while (h[s + 1] === 0);
      esc += i; w[mc >> 1] = numStats - i;
      if (w[mc >> 1] === 1) {
        tmp.set(h.subarray(stats, stats + 6));
        do { tmp[1] -= tmp[1] >> 1; esc >>= 1; } while (esc > 1);
        this.insertNode(stats, U2I[((numStats + 1) >> 1) - 1]); this.found = mc + 2; h.set(tmp, mc + 2); return;
      }
      const n0 = (numStats + 1) >> 1, n1 = (w[mc >> 1] + 1) >> 1;
      if (n0 !== n1) this.d[(mc + 4) >> 2] = this.shrinkUnits(stats, n0, n1);
    }
    w[(mc + 2) >> 1] = sum + esc - (esc >> 1); this.found = this.d[(mc + 4) >> 2];
  }
  nextContext() {
    const c = this.succ(this.found);
    if (this.orderFall === 0 && c > this.text) this.minCtx = this.maxCtx = c; else this.updateModel();
  }
  update1() {
    const h = this.h; let s = this.found; h[s + 1] += 4; this.w[(this.minCtx + 2) >> 1] += 4;
    if (h[s + 1] > h[s - 6 + 1]) { this.swap(s, s - 6); this.found = s -= 6; if (h[s + 1] > MAX_FREQ) this.rescale(); }
    this.nextContext();
  }
  update1_0() {
    const h = this.h, f = this.found; this.prevSuccess = (2 * h[f + 1] > this.w[(this.minCtx + 2) >> 1]) ? 1 : 0; this.runLength += this.prevSuccess;
    this.w[(this.minCtx + 2) >> 1] += 4; h[f + 1] += 4; if (h[f + 1] > MAX_FREQ) this.rescale();
    this.nextContext();
  }
  update2() {
    const h = this.h, f = this.found; this.w[(this.minCtx + 2) >> 1] += 4; h[f + 1] += 4; if (h[f + 1] > MAX_FREQ) this.rescale();
    this.runLength = this.initRL; this.updateModel();
  }
  updateBin() { const h = this.h, f = this.found; h[f + 1] += h[f + 1] < 128 ? 1 : 0; this.prevSuccess = 1; this.runLength++; this.nextContext(); }
  makeEsc(numMasked) {
    const w = this.w, mc = this.minCtx, ns = w[mc >> 1], non = ns - numMasked;
    if (ns !== 256) {
      const sfx = this.d[(mc + 8) >> 2];
      const see = NS2I[non - 1] * 16 + (non < w[sfx >> 1] - ns ? 1 : 0) + 2 * (w[(mc + 2) >> 1] < 11 * ns ? 1 : 0) + 4 * (numMasked > non ? 1 : 0) + this.hiBits;
      const r = this.seeSumm[see] >> this.seeShift[see]; this.seeSumm[see] -= r; this.escFreq = r + (r === 0 ? 1 : 0); return see;
    }
    this.escFreq = 1; return 400;
  }
  // ---- range decoder (carry-less, as RAR uses) ----
  init(src, pos) { this.src = src; this.pos = pos; this.low = 0; this.range = 0xffffffff; this.code = 0; for (let i = 0; i < 4; i++) this.code = ((this.code << 8) | this.byte()) >>> 0; }
  byte() { return this.pos < this.src.length ? this.src[this.pos++] : (this.pos++, 0); }
  thresh(total) { this.range = Math.floor(this.range / total); return Math.floor(((this.code - this.low) >>> 0) / this.range); }
  dec(start, size) { this.low = (this.low + this.range * start) >>> 0; this.range = (this.range * size) >>> 0; this.norm(); }
  norm() {
    for (;;) {
      if (((this.low ^ ((this.low + this.range) >>> 0)) >>> 0) >= 0x1000000) { if (this.range >= 0x8000) break; this.range = (-this.low >>> 0) & 0x7fff; }
      this.code = ((this.code << 8) | this.byte()) >>> 0; this.range = (this.range << 8) >>> 0; this.low = (this.low << 8) >>> 0;
    }
  }
  // returns 0..255, or -1 (end marker / stream end) or -2 (data error)
  decodeSymbol() {
    const h = this.h, w = this.w, d = this.d, mask = this.mask; let mc = this.minCtx;
    if (w[mc >> 1] !== 1) {
      let s = d[(mc + 4) >> 2]; const sfq = w[(mc + 2) >> 1], count = this.thresh(sfq); let hi = h[s + 1];
      if (count < hi) { this.dec(0, h[s + 1]); this.found = s; const sym = h[s]; this.update1_0(); return sym; }
      this.prevSuccess = 0; let i = w[mc >> 1] - 1;
      do { s += 6; hi += h[s + 1]; if (hi > count) { this.dec(hi - h[s + 1], h[s + 1]); this.found = s; const sym = h[s]; this.update1(); return sym; } } while (--i);
      if (count >= sfq) return -2;
      this.hiBits = HB2F[h[this.found]]; this.dec(hi, sfq - hi);
      mask.fill(255); mask[h[s]] = 0; i = w[mc >> 1] - 1; do { s -= 6; mask[h[s]] = 0; } while (--i);
    } else {
      const os = mc + 2; this.hiBits = HB2F[h[this.found]];
      const bi = (h[os + 1] - 1) * 64 + this.prevSuccess + NS2BS[w[d[(mc + 8) >> 2] >> 1] - 1] + this.hiBits + 2 * HB2F[h[os]] + ((this.runLength >> 26) & 0x20);
      const prob = this.binSumm[bi]; const cnt = this.thresh(BIN_SCALE);
      if (cnt < prob) { this.dec(0, prob); this.binSumm[bi] = prob + (1 << INT_BITS) - ((prob + 32) >> 7); this.found = os; const sym = h[os]; this.updateBin(); return sym; }
      this.dec(prob, BIN_SCALE - prob); const np = prob - ((prob + 32) >> 7); this.binSumm[bi] = np; this.initEsc = EXP_ESC[np >> 10];
      mask.fill(255); mask[h[os]] = 0; this.prevSuccess = 0;
    }
    const ps = this.ps;
    for (;;) {
      const numMasked = w[this.minCtx >> 1];
      do { this.orderFall++; if (!d[(this.minCtx + 8) >> 2]) return -1; this.minCtx = d[(this.minCtx + 8) >> 2]; } while (w[this.minCtx >> 1] === numMasked);
      mc = this.minCtx; let hi = 0, s = d[(mc + 4) >> 2], i = 0; const num = w[mc >> 1] - numMasked;
      do { if (mask[h[s]]) { hi += h[s + 1]; ps[i++] = s; } s += 6; } while (i !== num);
      const see = this.makeEsc(numMasked); const freqSum = this.escFreq + hi, count = this.thresh(freqSum);
      if (count < hi) {
        let k = 0, acc = 0; for (;; k++) { acc += h[ps[k] + 1]; if (acc > count) break; }
        s = ps[k]; this.dec(acc - h[s + 1], h[s + 1]);
        if (this.seeShift[see] < PERIOD_BITS && --this.seeCount[see] === 0) { this.seeSumm[see] <<= 1; this.seeCount[see] = 3 << this.seeShift[see]++; }
        this.found = s; const sym = h[s]; this.update2(); return sym;
      }
      if (count >= freqSum) return -2;
      this.dec(hi, freqSum - hi); this.seeSumm[see] += freqSum;
      do { mask[h[ps[--i]]] = 0; } while (i !== 0);
    }
  }
}
