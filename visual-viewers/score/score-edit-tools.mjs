// Score edit tools (no DOM): add interval, explode / implode, retrograde, invert, reset positions, swap voices, force duration,
// repeat selection, selection filters, slash fill, transpose by interval. Every tool is ONE undoable step (it runs through ScoreEditor.edit).
// Tools work on the editor selection (ed.selected()) or, for measure-wide tools, on the cursor measure. MIT. No dependencies.
// Time is handled as a "stream": the events of one voice over a measure range with absolute tick positions, rewritten with bar lines and ties.
import { parsePitch, pitchStr, midiOf, diaOf, evTicks, capacity, keyAlters, newMeasure, cloneJSON, splitLength, beatTicks, measureLen, clefInfo, spellMidi, voiceTicks, TPQ } from './score-model.mjs?v=ea6c3712';

const isNote = e => e && (e.k === 'n' || e.k === 'c');
const isDur = e => e && (e.k === 'n' || e.k === 'c' || e.k === 'r') && !e.gr;
const restOf = (d, dt, tp) => ({ k: 'r', d, ...(dt ? { dt } : {}), ...(tp ? { tp } : {}) });
const ok = (extra = {}) => ({ ok: true, ...extra }), no = reason => ({ ok: false, reason });
const rangeOf = refs => [Math.min(...refs.map(r => r[0])), Math.max(...refs.map(r => r[0]))];
const mid = (a, b) => midiOf(parsePitch(a)) - midiOf(parsePitch(b));

// ---- heads of a note / chord as [{p, nd}] and back
export const headsOf = e => e.k === 'n' ? [{ p: e.p, nd: null }] : (e.p || []).map((p, i) => ({ p, nd: e.nd?.[i] || null }));
export function setHeads(e, hs) {
  hs = hs.slice().sort((a, b) => mid(a.p, b.p)); const seen = new Set(); hs = hs.filter(h => (seen.has(h.p) ? false : seen.add(h.p)));
  if (hs.length === 1) { e.k = 'n'; e.p = hs[0].p; delete e.nd; if (hs[0].nd) Object.assign(e, hs[0].nd); }
  else { e.k = 'c'; e.p = hs.map(h => h.p); if (hs.some(h => h.nd)) e.nd = hs.map(h => h.nd || {}); else delete e.nd; }
  return e;
}
const selRefs = ed => ed.selected().filter(r => { try { return !!ed.eventAt(r); } catch { return false; } });
const ksOf = (ed, m) => keyAlters(ed.state(m).ks);

// ---------------------------------------------------------------- transposition-like tools
// Add a note a 2nd..9th above or below to every selected note (diatonic, following the key signature). Single notes become chords.
export function addInterval(ed, n, dir = 1) {
  n = Math.max(2, Math.min(9, n | 0)); const refs = selRefs(ed).filter(r => isNote(ed.eventAt(r))); if (!refs.length) return no('select');
  ed.edit([...new Set(refs.map(r => r[0]))], () => {
    for (const r of refs) {
      const e = ed.touch(r[0]).v[r[1]][r[2]][r[3]], ka = ksOf(ed, r[0]), hs = headsOf(e), add = [];
      for (const h of hs) { const d = diaOf(parsePitch(h.p)) + (n - 1) * dir, st = ((d % 7) + 7) % 7; add.push({ p: pitchStr({ step: st, alter: ka[st], oct: Math.floor(d / 7) }), nd: null }); }
      setHeads(e, hs.concat(add));
    }
  });
  return ok({ n: refs.length });
}
// Transpose by a named interval with correct spelling. quality: 'P' perfect, 'M' major, 'm' minor, 'A' augmented, 'd' diminished; number 1..15.
const MAJ = [0, 2, 4, 5, 7, 9, 11];
export function intervalSemis(quality, number) {
  const oct = Math.floor((number - 1) / 7), k = (number - 1) % 7, perfect = k === 0 || k === 3 || k === 4; let s = MAJ[k];
  if (perfect) s += quality === 'A' ? 1 : quality === 'd' ? -1 : 0; else s += quality === 'm' ? -1 : quality === 'A' ? 1 : quality === 'd' ? -2 : 0;
  return s + 12 * oct;
}
export function transposeInterval(ed, quality, number, dir = 1) {
  const refs = selRefs(ed).filter(r => isNote(ed.eventAt(r))); if (!refs.length) return no('select'); const semis = intervalSemis(quality, number) * dir, steps = (number - 1) * dir;
  ed.edit([...new Set(refs.map(r => r[0]))], () => {
    for (const r of refs) {
      const e = ed.touch(r[0]).v[r[1]][r[2]][r[3]];
      const f = p => { const q = parsePitch(p), d = diaOf(q) + steps, st = ((d % 7) + 7) % 7, oct = Math.floor(d / 7), nat = 12 * (oct + 1) + MAJ[st], alter = midiOf(q) + semis - nat; if (Math.abs(alter) <= 2) return pitchStr({ step: st, alter, oct }); const sp = spellMidi(midiOf(q) + semis, 0); return pitchStr(sp); };
      if (e.k === 'n') e.p = f(e.p); else e.p = e.p.map(f);
    }
  });
  return ok({ n: refs.length });
}
// Mirror the selected pitches around the first selected note (diatonic mirror; chromatic deviations from the key are kept).
function invertCore(ed, refs) {
  const first = refs.find(r => isNote(ed.eventAt(r))); if (!first) return; const e0 = ed.eventAt(first), axis = diaOf(parsePitch(headsOf(e0)[0].p));
  for (const r of refs) {
    const e = ed.touch(r[0]).v[r[1]][r[2]][r[3]]; if (!isNote(e)) continue; const ka = ksOf(ed, r[0]);
    setHeads(e, headsOf(e).map(h => { const q = parsePitch(h.p), dev = q.alter - ka[q.step], d = 2 * axis - diaOf(q), st = ((d % 7) + 7) % 7; return { p: pitchStr({ step: st, alter: Math.max(-2, Math.min(2, ka[st] + dev)), oct: Math.floor(d / 7) }), nd: h.nd }; }));
  }
}
export function invert(ed) { const refs = selRefs(ed); if (!refs.length) return no('select'); ed.edit([...new Set(refs.map(r => r[0]))], () => invertCore(ed, refs)); return ok(); }

// ---------------------------------------------------------------- streams
// Layout of measures m1..m2: start tick and length of every measure (relative to the start of m1).
export function layoutOf(ed, m1, m2) {
  const starts = [], lens = []; let t = 0;
  for (let m = m1; m <= m2; m++) { const M = ed.M(m), len = measureLen(M, ed.state(m).ts); starts.push(t); lens.push(len); t += len; }
  return { m1, m2, starts, lens, total: t, beat: beatTicks(ed.state(m1).ts) };
}
const mIndex = (L, t) => { let j = L.starts.length - 1; while (j > 0 && L.starts[j] > t) j--; return j; };
export function readStream(ed, L, s, v) {
  const items = [];
  for (let m = L.m1; m <= L.m2; m++) { let t = L.starts[m - L.m1]; (ed.M(m).v[s]?.[v] || []).forEach((e, i) => { const l = evTicks(e); items.push({ e: cloneJSON(e), t, l, ref: [m, s, v, i] }); t += l; }); }
  return items;
}
// Split a length [t0,t1) into standard note values; the first piece keeps the event, the others are plain tied copies (notes) or rests.
const STRIP = ['ly', 'dyn', 'ar', 'cs', 'hp', 'hpl', 'fg', 'sn', 'sl', 'csg', 'fb', 'dv'];
function pieces(e, t0, t1, L, tieLast = false) {
  const j = mIndex(L, t0), out = []; let pos = t0 - L.starts[j]; const parts = splitLength(t1 - t0, pos, L.beat); let t = t0;
  parts.forEach((p, i) => {
    let x; if (e.k === 'r') x = restOf(p.d, p.dt); else { x = cloneJSON(e); delete x.tp; x.d = p.d; if (p.dt) x.dt = p.dt; else delete x.dt; if (i > 0) for (const k of STRIP) delete x[k]; if (i < parts.length - 1 || tieLast) x.tie = 1; else if (!e.tie) delete x.tie; if (i < parts.length - 1) delete x.sl; }
    out.push({ e: x, t, l: p.t }); t += p.t;
  });
  return out;
}
// Write the stream back. Events that cross a bar line are split into tied pieces. Zero-length events stay with the tick they have.
export function writeStream(ed, L, s, v, items) {
  const per = L.starts.map(() => []); items = items.map((x, i) => ({ ...x, _i: i })).sort((a, b) => a.t - b.t || a._i - b._i);
  for (const it of items) {
    const j = mIndex(L, it.t), end = L.starts[j] + L.lens[j];
    if (it.l > 0 && isDur(it.e) && !it.e.tp && it.t + it.l > end && it.t < end && j < L.lens.length - 1) {
      // bar by bar, so an event longer than a bar is cut at every bar line it crosses
      const total = it.t + it.l; let cur = it.t, first = true;
      while (cur < total) {
        const jj = mIndex(L, cur), segEnd = jj < L.lens.length - 1 ? Math.min(total, L.starts[jj] + L.lens[jj]) : total;
        for (const p of pieces(first ? it.e : { ...it.e, tie: it.e.tie }, cur, segEnd, L, segEnd < total && it.e.k !== 'r')) per[mIndex(L, p.t)].push(p.e);
        cur = segEnd; first = false;
      }
    } else per[j].push(it.e);
  }
  per.forEach((evs, j) => { const M = ed.touch(L.m1 + j); while (M.v[s].length <= v) M.v[s].push([]); M.v[s][v] = evs; });
}
// Remove the sounding content in [a,b) of a stream: partly covered events are shortened (notes) or turned into rests.
export function carve(items, a, b, L, dropZero = false) {
  const out = [];
  for (const it of items) {
    if (!(it.l > 0)) { if (dropZero && it.e.k === 'o' && it.t >= a && it.t < b) continue; out.push(it); continue; }
    const s = it.t, e = it.t + it.l; if (e <= a || s >= b) { out.push(it); continue; }
    if (s < a) out.push(...pieces(it.e, s, a, L, false).map((p, i, arr) => { if (i === arr.length - 1 && it.e.k !== 'r') delete p.e.tie; return p; }));
    if (e > b) for (const p of pieces(restOf(4), b, e, L)) out.push(p);
  }
  return out;
}
const restsFor = (t0, t1, L) => pieces(restOf(4), t0, t1, L);
// group refs by staff+voice
function groups(refs) { const g = new Map(); for (const r of refs) { const k = r[1] + ':' + r[2]; if (!g.has(k)) g.set(k, { s: r[1], v: r[2], refs: [] }); g.get(k).refs.push(r); } return [...g.values()]; }
const keyOf = r => r[0] + ':' + r[3];

// ---------------------------------------------------------------- retrograde
const tiesOf = e => ({ t: e.tie ? 1 : 0, h: (e.nd || []).map(x => (x && x.tie ? 1 : 0)) });
function setTies(e, T) { if (T.t) e.tie = 1; else delete e.tie; if (e.nd) e.nd.forEach((x, i) => { if (T.h[i]) x.tie = 1; else if (x) delete x.tie; }); }
function retroCore(ed, refs) {
  for (const g of groups(refs)) {
    const [m1, m2] = rangeOf(g.refs), L = layoutOf(ed, m1, m2), items = readStream(ed, L, g.s, g.v), sel = new Set(g.refs.map(keyOf));
    const idx = items.map((it, i) => (sel.has(keyOf(it.ref)) && isDur(it.e) ? i : -1)).filter(i => i >= 0); if (idx.length < 2) continue;
    const a = idx[0], b = idx[idx.length - 1], region = items.slice(a, b + 1), before = items.slice(0, a), after = items.slice(b + 1);
    const durs = region.filter(it => isDur(it.e)), T0 = durs[0].t, T1 = durs[durs.length - 1].t + durs[durs.length - 1].l;
    const units = []; let pre = [], statics = [];
    for (const it of region) { if (isDur(it.e)) { units.push({ pre, it }); pre = []; } else if (it.e.gr) pre.push(it); else statics.push(it); }
    const tie = units.map(u => tiesOf(u.it.e)), n = units.length, nu = [];
    for (let k = 0; k < n; k++) {
      const u = units[n - 1 - k], e = u.it.e, nt = k < n - 1 ? tie[n - 2 - k] : { t: 0, h: tie[0].h.map(() => 0) };
      setTies(e, nt); if (e.sl === 1) e.sl = -1; else if (e.sl === -1) e.sl = 1;
      const t = T0 + (T1 - (u.it.t + u.it.l)); for (const p of u.pre) nu.push({ ...p, t }); nu.push({ ...u.it, t });
    }
    for (let i = before.length - 1; i >= 0; i--) if (isDur(before[i].e)) { if (before[i].e.tie) delete before[i].e.tie; break; }
    writeStream(ed, L, g.s, g.v, [...before, ...statics, ...nu, ...after]);
  }
}
export function retrograde(ed, o = {}) {
  const refs = selRefs(ed).filter(r => ed.eventAt(r) && (isDur(ed.eventAt(r)) || ed.eventAt(r).gr)); if (refs.length < 2) return no('select');
  const [m1, m2] = rangeOf(refs); ed.edit(range(m1, Math.min(ed.count - 1, m2 + 1)), () => { if (o.invert) invertCore(ed, refs); retroCore(ed, refs); });
  return ok();
}
export const retroInvert = ed => retrograde(ed, { invert: true });
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };

// ---------------------------------------------------------------- reset positions
const POS_KEYS = ['off', 'bsl'], POS_KEYS_O = ['off', 'x', 'y', 'dx', 'dy'];
// Clear manual offsets of the selected objects, or of every object of the cursor measure when nothing is selected. Also resets measure stretch.
export function resetPositions(ed) {
  let refs = selRefs(ed), n = 0, ms;
  if (!refs.length) { const m = ed.cur.m; ms = [m]; ed.M(m).v.forEach((sv, s) => sv.forEach((v, vi) => v.forEach((_, i) => refs.push([m, s, vi, i])))); } else ms = [...new Set(refs.map(r => r[0]))];
  ed.edit(ms, () => { for (const r of refs) { const e = ed.touch(r[0]).v[r[1]][r[2]][r[3]]; for (const k of e.k === 'o' ? POS_KEYS_O : POS_KEYS) if (e[k] !== undefined) { delete e[k]; n++; } } for (const m of ms) { const M = ed.touch(m); if (M.mst !== undefined) { delete M.mst; n++; } } });
  return ok({ n });
}

// ---------------------------------------------------------------- voices
const measureScope = ed => { const refs = selRefs(ed); if (refs.length) { const [a, b] = rangeOf(refs); return { a, b, staves: [...new Set(refs.map(r => r[1]))].sort((x, y) => x - y), refs }; } return { a: ed.cur.m, b: ed.cur.m, staves: [ed.cur.s], refs: [] }; };
// Swap two voices (0-based) over the selected measures (or the cursor measure) in the selected staves.
export function swapVoices(ed, va = 0, vb = 1) {
  if (va === vb) return no('same'); const sc = measureScope(ed);
  ed.edit(range(sc.a, sc.b), () => {
    for (let m = sc.a; m <= sc.b; m++) for (const s of sc.staves) {
      const M = ed.touch(m), sv = M.v[s]; while (sv.length <= Math.max(va, vb)) sv.push([]); const t = sv[va]; sv[va] = sv[vb]; sv[vb] = t;
      if (!sv[0].length) { const len = measureLen(M, ed.state(m).ts); sv[0] = splitLength(len, 0, beatTicks(ed.state(m).ts)).map(r => restOf(r.d, r.dt)); }
      while (sv.length > 1 && !sv[sv.length - 1].length) sv.pop();
    }
  });
  return ok();
}

// ---------------------------------------------------------------- explode / implode
const STRUCT = ['d', 'dt', 'tp', 'tie', 'col'];
// Explode: the notes of every chord in voice 1 of the selected staff go to separate staves below (highest note stays, next one goes one staff down ...).
// The staves below must hold only rests in those measures; if there are none and the staff is the last one, staves are added.
export function explode(ed, parts = 0) {
  const sc = measureScope(ed), s = sc.staves[0], L0 = sc.a, L1 = sc.b; let need = 0;
  for (let m = L0; m <= L1; m++) for (const e of ed.M(m).v[s][0] || []) if (isNote(e)) need = Math.max(need, headsOf(e).length);
  if (parts) need = Math.min(need, parts); if (need < 2) return no('nochords');
  const below = ed.staves.length - 1 - s;
  if (below < need - 1 && s !== ed.staves.length - 1) return no('staves');
  for (let t = 1; t < need && t <= below; t++) for (let m = L0; m <= L1; m++) for (const v of ed.M(m).v[s + t]) for (const e of v) if (e.k !== 'r') return no('notempty');
  if (below < need - 1 && ed.store.huge) return no('staves');
  ed.edit([], () => {
    for (let m = L0; m <= L1; m++) ed.touch(m);
    if (ed.staves.length - 1 - s < need - 1) for (let k = ed.staves.length - 1 - s; k < need - 1; k++) { ed.addStaff(ed.staves[s].clef || 'g'); const st = ed.staves[ed.staves.length - 1]; if (ed.staves[s].prog) st.prog = ed.staves[s].prog; }
    const L = layoutOf(ed, L0, L1), src = readStream(ed, L, s, 0);
    for (let t = 0; t < need; t++) {
      const tgt = s + t, out = [];
      for (const it of src) {
        const e = it.e;
        if (isDur(e) && isNote(e)) {
          const hs = headsOf(e).sort((a, b) => mid(b.p, a.p)), h = hs[t];
          if (t === 0) { const c = cloneJSON(e); setHeads(c, [hs[0]]); out.push({ ...it, e: c }); continue; }
          if (!h) { out.push({ ...it, e: restOf(e.d, e.dt, e.tp) }); continue; }
          const x = { k: 'n', p: h.p }; for (const k of STRUCT) if (e[k] !== undefined) x[k] = e[k]; if (h.nd) Object.assign(x, h.nd); out.push({ ...it, e: x });
        } else if (t === 0) out.push(it); else if (isDur(e)) out.push({ ...it, e: restOf(e.d, e.dt, e.tp) });
      }
      if (t === 0) { writeStream(ed, L, tgt, 0, out); continue; }
      const keep = readStream(ed, L, tgt, 0).filter(it => it.e.k === 'o'); writeStream(ed, L, tgt, 0, [...keep, ...out]);
    }
  }, { meta: ed.staves.length - 1 - s < need - 1 });
  return ok({ staves: need });
}
// merge durational events of `src` into `dst` where onset and length are equal; returns {merged, left, items} (src with merged events turned into rests)
function mergeStreams(dst, src) {
  let merged = 0, left = 0; const at = new Map(); for (const it of dst) if (isDur(it.e)) at.set(it.t + ':' + it.l, it);
  const rest = src.map(it => {
    if (!isDur(it.e) || it.e.k === 'r') return it; const tg = at.get(it.t + ':' + it.l);
    if (!tg) { left++; return it; }
    if (tg.e.k === 'r') { const keep = { ...it.e }; tg.e = cloneJSON(keep); } else setHeads(tg.e, headsOf(tg.e).concat(headsOf(it.e)));
    merged++; return { ...it, e: restOf(it.e.d, it.e.dt, it.e.tp) };
  });
  return { merged, left, items: rest };
}
// Implode: merge the selected staves into the top selected staff (chords), or, with one staff, merge its other voices into voice 1.
export function implode(ed) {
  const sc = measureScope(ed); if (!sc.refs.length && sc.staves.length < 2) { /* cursor measure: voices of the staff */ }
  let merged = 0, left = 0;
  ed.edit(range(sc.a, sc.b), () => {
    const L = layoutOf(ed, sc.a, sc.b);
    if (sc.staves.length > 1) {
      const s = sc.staves[0], dst = readStream(ed, L, s, 0);
      for (const t of sc.staves.slice(1)) { const r = mergeStreams(dst, readStream(ed, L, t, 0)); merged += r.merged; left += r.left; writeStream(ed, L, t, 0, r.items); }
      writeStream(ed, L, s, 0, dst);
    } else {
      const s = sc.staves[0]; let nv = 1; for (let m = sc.a; m <= sc.b; m++) nv = Math.max(nv, ed.M(m).v[s].length);
      const dst = readStream(ed, L, s, 0);
      for (let v = 1; v < nv; v++) { const r = mergeStreams(dst, readStream(ed, L, s, v)); merged += r.merged; left += r.left; writeStream(ed, L, s, v, r.items); }
      writeStream(ed, L, s, 0, dst);
      for (let m = sc.a; m <= sc.b; m++) { const sv = ed.touch(m).v[s]; for (let v = sv.length - 1; v >= 1; v--) if (sv[v].every(e => e.k === 'r' || (e.k === 'o' && !evTicks(e) && false))) sv.splice(v, 1); }
    }
  });
  return merged ? ok({ merged, left }) : no('nomatch');
}

// ---------------------------------------------------------------- force duration
const ticksOf = (d, dt) => evTicks({ d, dt });
// Give every selected note/rest the length d (+dots). Shorter: the rest of the old length becomes rests. Longer: the following content of the same bar is overwritten.
export function forceDuration(ed, d, dt = 0) {
  const refs = selRefs(ed).filter(r => isDur(ed.eventAt(r))); if (!refs.length) return no('select'); let done = 0, skipped = 0;
  ed.edit(range(...rangeOf(refs)), () => {
    for (const g of groups(refs)) {
      const [m1, m2] = rangeOf(g.refs), L = layoutOf(ed, m1, m2); let items = readStream(ed, L, g.s, g.v); const sel = new Set(g.refs.map(keyOf));
      const picks = items.filter(it => sel.has(keyOf(it.ref)) && isDur(it.e)).map(it => it.ref);
      for (const ref of picks) {
        const cur = items.find(it => it.ref === ref); if (!cur) continue; const nl = ticksOf(d, dt), old = cur.l, j = mIndex(L, cur.t), end = L.starts[j] + L.lens[j];
        if (cur.t + nl > end) { skipped++; continue; }
        const was = cur.e; delete was.tp; was.d = d; if (dt) was.dt = dt; else delete was.dt; cur.l = nl; done++;
        if (nl < old) items.push(...restsFor(cur.t + nl, cur.t + old, L)); else if (nl > old) items = carve(items.filter(x => x !== cur), cur.t + old, cur.t + nl, L).concat([cur]);
      }
      writeStream(ed, L, g.s, g.v, items.map(x => ({ ...x, ref: undefined })));
    }
  });
  return ok({ n: done, skipped });
}

// ---------------------------------------------------------------- repeat selection
// Paste N copies of the selection right behind it (overwriting what is there). New measures are added at the end when needed.
export function repeatSelection(ed, times = 1) {
  const refs = selRefs(ed).filter(r => ed.eventAt(r)); if (!refs.length) return no('select'); times = Math.max(1, Math.min(64, times | 0));
  const [m1, m2] = rangeOf(refs); let added = 0;
  ed.edit(range(m1, ed.count - 1 > m2 + 8 ? m2 + 8 : ed.count - 1), () => {
    for (const g of groups(refs)) {
      let hi = m2, L = layoutOf(ed, m1, hi), items = readStream(ed, L, g.s, g.v); const sel = new Set(g.refs.map(keyOf));
      const idx = items.map((it, i) => (sel.has(keyOf(it.ref)) ? i : -1)).filter(i => i >= 0), a = idx[0], b = idx[idx.length - 1];
      const region = items.slice(a, b + 1); const durs = region.filter(it => it.l > 0); if (!durs.length) continue;
      const t1 = durs[0].t, t2 = durs[durs.length - 1].t + durs[durs.length - 1].l, D = t2 - t1, tEnd = t2 + times * D;
      const copy = region.filter(it => it.t >= t1 && it.t <= t2 && !(it.l === 0 && it.t === t2 && it.e.k === 'o'));
      for (;;) { const need = tEnd - L.total; if (need <= 0) break; if (hi + 1 >= ed.count) { ed.splice(ed.count, 0, [newMeasure(ed.count, ed.staves.length)]); added++; } hi++; L = layoutOf(ed, m1, hi); items = readStream(ed, L, g.s, g.v); }
      if (L.total < tEnd) continue;
      items = carve(items, t2, tEnd, L, true);
      for (let k = 1; k <= times; k++) for (const it of copy) items.push({ e: cloneJSON(it.e), t: it.t + k * D, l: it.l });
      writeStream(ed, L, g.s, g.v, items.map(x => ({ ...x, ref: undefined })));
    }
  });
  return ok({ added });
}

// ---------------------------------------------------------------- slash fill
export function middlePitch(clef) { const d = clefInfo(clef || 'g').mid; return pitchStr({ step: ((d % 7) + 7) % 7, alter: 0, oct: Math.floor(d / 7) }); }
// Fill the measures (selection range or cursor measure) of the staff with one slash per beat. Controls stay.
export function fillSlash(ed) {
  const sc = measureScope(ed), s = sc.staves[0];
  ed.edit(range(sc.a, sc.b), () => {
    const L = layoutOf(ed, sc.a, sc.b); let items = carve(readStream(ed, L, s, 0), 0, L.total, L, true);
    for (let m = sc.a; m <= sc.b; m++) {
      const j = m - sc.a, st = ed.state(m), beat = beatTicks(st.ts), p = middlePitch(st.clefs[s]); let t = L.starts[j]; const end = t + L.lens[j];
      while (t < end) { const len = Math.min(beat, end - t); for (const q of splitLength(len, t - L.starts[j], beat)) { items.push({ e: { k: 'n', p, d: q.d, ...(q.dt ? { dt: q.dt } : {}), hd: 'slash' }, t, l: q.t }); t += q.t; } if (len < TPQ / 16) break; }
    }
    writeStream(ed, L, s, 0, items.map(x => ({ ...x, ref: undefined })));
  });
  return ok();
}
// Rhythm slashes: turn the selected notes and chords into slash noteheads on the middle line (rhythm stays).
export function rhythmSlashes(ed) {
  const refs = selRefs(ed).filter(r => isNote(ed.eventAt(r))); if (!refs.length) return no('select');
  ed.edit([...new Set(refs.map(r => r[0]))], () => { for (const r of refs) { const e = ed.touch(r[0]).v[r[1]][r[2]][r[3]]; e.k = 'n'; e.p = middlePitch(ed.state(r[0]).clefs[r[1]]); delete e.nd; e.hd = 'slash'; } });
  return ok({ n: refs.length });
}

// ---------------------------------------------------------------- selection filters (do not change the score, no undo step)
const evKinds = e => {
  const k = []; if (isNote(e)) k.push('notes'); else if (e.k === 'r') k.push('rests');
  if (e.dyn || (e.k === 'o' && e.t === 'dyn')) k.push('dynamics'); if (e.ar?.length) k.push('articulations');
  if (e.k === 'x' || (e.k === 'o' && ['text', 'expr', 'rehearsal', 'pstyle', 'tempo'].includes(e.t) && (e.txt || e.t === 'text'))) k.push('text');
  if (e.ly?.length) k.push('lyrics'); if (e.k === 'o' && !k.length) k.push('other'); return k;
};
export const FILTER_KINDS = [['notes', 'Notes and chords'], ['rests', 'Rests'], ['dynamics', 'Dynamics'], ['articulations', 'Notes with articulations'], ['text', 'Text and tempo words'], ['lyrics', 'Notes with lyrics'], ['other', 'Other marks']];
const resident = ed => { const o = []; for (let m = 0; m < ed.count; m++) if (ed.store.has(m)) o.push(m); return o; };
function allRefs(ed, ms) { const out = []; for (const m of ms) ed.M(m).v.forEach((sv, s) => sv.forEach((v, vi) => v.forEach((e, i) => out.push([m, s, vi, i, e])))); return out; }
// f = {voices:[0..3], kinds:[...], staff: null|index}. Narrows the current selection, or picks from the loaded measures when nothing is selected.
export function filterSelection(ed, f) {
  const voices = new Set(f.voices || [0, 1, 2, 3]), kinds = new Set(f.kinds || FILTER_KINDS.map(k => k[0]));
  const base = selRefs(ed).length ? selRefs(ed).map(r => [...r, ed.eventAt(r)]) : allRefs(ed, resident(ed));
  const keep = base.filter(r => voices.has(r[2]) && (f.staff == null || r[1] === f.staff) && evKinds(r[4]).some(k => kinds.has(k)));
  ed.select(keep.map(r => ed.keyOf(r[0], r[1], r[2], r[3])), false); return keep.length;
}
// what: 'pitch' | 'length' | 'voice' | 'kind'. scope: 'all' (loaded measures) | 'staff' (the staff of the first selected object).
export function selectSimilar(ed, what, scope = 'all') {
  const refs = selRefs(ed); if (!refs.length) return 0; const r0 = refs[0], e0 = ed.eventAt(r0);
  const pset = new Set(isNote(e0) ? headsOf(e0).map(h => h.p) : []), lenKey = e => e.d + ':' + (e.dt || 0) + ':' + (e.tp ? e.tp.join('/') : '');
  const same = (r, e) => {
    if (scope === 'staff' && r[1] !== r0[1]) return false;
    if (what === 'pitch') return isNote(e) && headsOf(e).some(h => pset.has(h.p));
    if (what === 'length') return isDur(e) && isDur(e0) && lenKey(e) === lenKey(e0);
    if (what === 'voice') return r[2] === r0[2] && r[1] === r0[1];
    return e.k === e0.k && (e.k !== 'o' || e.t === e0.t);
  };
  const out = allRefs(ed, resident(ed)).filter(r => same(r, r[4])); ed.select(out.map(r => ed.keyOf(r[0], r[1], r[2], r[3])), false); return out.length;
}
