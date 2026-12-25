// Boykov-Kolmogorov max-flow / min-cut on a W x H pixel grid with 8 neighbours.
// Nodes are the pixels (the grid is padded by one empty pixel on each side so every neighbour index exists).
// cap(s->p) = src[p] (cost of labelling p background), cap(p->t) = snk[p] (cost of labelling p foreground).
// nlink(p, k) gives the symmetric capacity between p and its neighbour in direction k (0..7, see DIRS). Returns Uint8Array(W*H): 1 = source side (foreground).
import { check } from './util.mjs?v=f3f2b050';

export const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [-1, 1], [1, -1]];   // k and k^1 are opposite
const NONE = -1, TERM = -2, ORPH = -3;

export function minCut(W, H, src, snk, wf, opts) {
  // wf: Float32Array(W*H*4) forward weights for dirs 0 (E), 2 (S), 4 (SE), 6 (SW) of each pixel
  const PW = W + 2, PH = H + 2, N = PW * PH, off = DIRS.map(([dx, dy]) => dx + dy * PW);
  const r = new Float64Array(N * 8), tr = new Float64Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, q = (y + 1) * PW + x + 1;
    tr[q] = src[p] - snk[p];
    for (let j = 0; j < 4; j++) {
      const k = j * 2, w = wf[p * 4 + j]; if (w <= 0) continue;
      const nx = x + DIRS[k][0], ny = y + DIRS[k][1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      r[q * 8 + k] = w; r[(q + off[k]) * 8 + (k ^ 1)] = w;
    }
  }
  const parent = new Int32Array(N).fill(NONE), isSink = new Uint8Array(N), TS = new Int32Array(N), DIST = new Int32Array(N), inQ = new Uint8Array(N);
  const queue = new Int32Array(N + 1); let qh = 0, qt = 0;
  const setActive = i => { if (!inQ[i]) { inQ[i] = 1; queue[qt] = i; qt = qt + 1 > N ? 0 : qt + 1; } };
  const orph = new Int32Array(N + 2); let oh = 0, ot = 0, oc = 0; const OC = N + 2;
  const orphanFront = i => { parent[i] = ORPH; oh = oh === 0 ? OC - 1 : oh - 1; orph[oh] = i; oc++; };
  const orphanRear = i => { parent[i] = ORPH; orph[ot] = i; ot = ot + 1 === OC ? 0 : ot + 1; oc++; };
  let time = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = (y + 1) * PW + x + 1;
    if (tr[q] > 0) { isSink[q] = 0; parent[q] = TERM; DIST[q] = 1; setActive(q); } else if (tr[q] < 0) { isSink[q] = 1; parent[q] = TERM; DIST[q] = 1; setActive(q); }
  }
  const nodeOf = a => a >> 3, headOf = a => (a >> 3) + off[a & 7], sister = a => headOf(a) * 8 + ((a & 7) ^ 1);
  function augment(from, to, arc) {
    let b = r[arc];
    for (let i = from; ;) { const a = parent[i]; if (a === TERM) { if (tr[i] < b) b = tr[i]; break; } const s = sister(a); if (r[s] < b) b = r[s]; i = headOf(a); }
    for (let i = to; ;) { const a = parent[i]; if (a === TERM) { if (-tr[i] < b) b = -tr[i]; break; } if (r[a] < b) b = r[a]; i = headOf(a); }
    r[arc] -= b; r[(to) * 8 + ((arc & 7) ^ 1)] += b;
    for (let i = from; ;) {
      const a = parent[i];
      if (a === TERM) { tr[i] -= b; if (tr[i] <= 0) orphanFront(i); break; }
      const s = sister(a); r[s] -= b; r[a] += b; const nxt = headOf(a);
      if (r[s] <= 0) orphanFront(i);
      i = nxt;
    }
    for (let i = to; ;) {
      const a = parent[i];
      if (a === TERM) { tr[i] += b; if (tr[i] >= 0) orphanFront(i); break; }
      const s = sister(a); r[a] -= b; r[s] += b; const nxt = headOf(a);
      if (r[a] <= 0) orphanFront(i);
      i = nxt;
    }
  }
  function adoptSource(i) {
    let dMin = 1 << 30, a0min = NONE;
    for (let k = 0; k < 8; k++) {
      const a0 = i * 8 + k;
      if (r[sister(a0)] > 0) {
        let j = headOf(a0);
        if (!isSink[j] && parent[j] !== NONE) {
          let d = 0;
          for (;;) {
            if (TS[j] === time) { d += DIST[j]; break; }
            const a = parent[j]; d++;
            if (a === TERM) { TS[j] = time; DIST[j] = 1; break; }
            if (a === ORPH) { d = 1 << 30; break; }
            j = headOf(a);
          }
          if (d < (1 << 30)) {
            if (d < dMin) { a0min = a0; dMin = d; }
            for (let jj = headOf(a0); TS[jj] !== time; jj = headOf(parent[jj])) { TS[jj] = time; DIST[jj] = d--; }
          }
        }
      }
    }
    if ((parent[i] = a0min) !== NONE) { TS[i] = time; DIST[i] = dMin + 1; }
    else {
      TS[i] = 0;
      for (let k = 0; k < 8; k++) {
        const a0 = i * 8 + k, j = headOf(a0);
        if (!isSink[j] && parent[j] !== NONE) {
          const a = parent[j];
          if (r[sister(a0)] > 0) setActive(j);
          if (a !== TERM && a !== ORPH && headOf(a) === i) orphanRear(j);
        }
      }
    }
  }
  function adoptSink(i) {
    let dMin = 1 << 30, a0min = NONE;
    for (let k = 0; k < 8; k++) {
      const a0 = i * 8 + k;
      if (r[a0] > 0) {
        let j = headOf(a0);
        if (isSink[j] && parent[j] !== NONE) {
          let d = 0;
          for (;;) {
            if (TS[j] === time) { d += DIST[j]; break; }
            const a = parent[j]; d++;
            if (a === TERM) { TS[j] = time; DIST[j] = 1; break; }
            if (a === ORPH) { d = 1 << 30; break; }
            j = headOf(a);
          }
          if (d < (1 << 30)) {
            if (d < dMin) { a0min = a0; dMin = d; }
            for (let jj = headOf(a0); TS[jj] !== time; jj = headOf(parent[jj])) { TS[jj] = time; DIST[jj] = d--; }
          }
        }
      }
    }
    if ((parent[i] = a0min) !== NONE) { TS[i] = time; DIST[i] = dMin + 1; }
    else {
      TS[i] = 0;
      for (let k = 0; k < 8; k++) {
        const a0 = i * 8 + k, j = headOf(a0);
        if (isSink[j] && parent[j] !== NONE) {
          const a = parent[j];
          if (r[a0] > 0) setActive(j);
          if (a !== TERM && a !== ORPH && headOf(a) === i) orphanRear(j);
        }
      }
    }
  }
  let cur = -1, iter = 0;
  for (;;) {
    if ((++iter & 0x3fff) === 0) check(opts);
    let i = cur;
    if (i >= 0) { inQ[i] = 0; if (parent[i] === NONE) i = -1; }
    if (i < 0) {
      for (;;) { if (qh === qt) { i = -1; break; } i = queue[qh]; qh = qh + 1 > N ? 0 : qh + 1; inQ[i] = 0; if (parent[i] !== NONE) break; }
      if (i < 0) break;
    }
    let from = -1, to = -1, arc = -1;
    if (!isSink[i]) {
      for (let k = 0; k < 8; k++) {
        const a = i * 8 + k; if (r[a] <= 0) continue;
        const j = i + off[k];
        if (parent[j] === NONE) { isSink[j] = 0; parent[j] = j * 8 + (k ^ 1); TS[j] = TS[i]; DIST[j] = DIST[i] + 1; setActive(j); }
        else if (isSink[j]) { from = i; to = j; arc = a; break; }
        else if (TS[j] <= TS[i] && DIST[j] > DIST[i]) { parent[j] = j * 8 + (k ^ 1); TS[j] = TS[i]; DIST[j] = DIST[i] + 1; }
      }
    } else {
      for (let k = 0; k < 8; k++) {
        const j = i + off[k], a = j * 8 + (k ^ 1); if (r[a] <= 0) continue;         // arc j -> i
        if (parent[j] === NONE) { isSink[j] = 1; parent[j] = a; TS[j] = TS[i]; DIST[j] = DIST[i] + 1; setActive(j); }
        else if (!isSink[j]) { from = j; to = i; arc = a; break; }
        else if (TS[j] <= TS[i] && DIST[j] > DIST[i]) { parent[j] = a; TS[j] = TS[i]; DIST[j] = DIST[i] + 1; }
      }
    }
    time++;
    if (arc >= 0) {
      inQ[i] = 1; cur = i;                                                          // i stays active
      augment(from, to, arc);
      while (oc > 0) {
        const o = orph[oh]; oh = oh + 1 === OC ? 0 : oh + 1; oc--;
        if (isSink[o]) adoptSink(o); else adoptSource(o);
      }
    } else cur = -1;
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = (y + 1) * PW + x + 1; out[y * W + x] = parent[q] !== NONE ? (isSink[q] ? 0 : 1) : 2; }   // 2 = free (either side)
  void nodeOf;
  return out;
}
