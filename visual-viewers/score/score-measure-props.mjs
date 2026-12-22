// Measure properties and measure/time insertion tools (no DOM). Every function is ONE undoable step on a ScoreEditor. MIT.
// New measure fields (see FORMAT.md "Measure properties"): act [n,d] actual duration (irregular bar), nocnt:1 not counted in the measure numbers,
// mno N shifts the displayed number, mst stretch factor (1 = normal), mmb:1 break a multi-measure rest before this bar, plus the existing rep, sb, pb.
import { capacity, evTicks, newMeasure, splitLength, beatTicks, measureLen, cloneJSON, WHOLE, TPQ, BLOCK } from './score-model.mjs?v=ea6c3712';

const restOf = (d, dt) => ({ k: 'r', d, ...(dt ? { dt } : {}) });
const no = reason => ({ ok: false, reason }), ok = (x = {}) => ({ ok: true, ...x });
const STATE_KEYS = ['ts', 'ks', 'tmp', 'cl', 'ka', 'kt', 'km', 'kd', 'tsd', 'tsa', 'kf'];
export const MEASURE_PROP_FIELDS = [
  { sec: 'Length of this bar' }, { k: 'act', l: 'Actual length (e.g. 3/4; empty = the time signature)', t: 'ts', h: 'For an irregular bar. Missing beats are filled with rests.' },
  { sec: 'Numbering' }, { k: 'nocnt', l: 'Do not count this bar', t: 'check', h: 'The next bar gets the same number.' }, { k: 'mno', l: 'Shift the number by', t: 'number', min: -999, max: 999, step: 1 },
  { sec: 'Spacing and layout' }, { k: 'mst', l: 'Stretch (1 = normal, 2 = twice as wide)', t: 'number', min: 0.2, max: 5, step: 0.05 },
  { k: 'sb', l: 'Start a new line here', t: 'check' }, { k: 'pb', l: 'Start a new page here', t: 'check' }, { k: 'mmb', l: 'Break a multi-measure rest here', t: 'check' },
  { sec: 'Repeats' }, { k: 'rep', l: 'Play this many times (repeat end bar)', t: 'number', min: 2, max: 20, step: 1 },
];
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };
function trimVoice(v, newLen) { // returns false when a note would be cut
  let t = 0; const out = [];
  for (const e of v) { const l = evTicks(e); if (l > 0 && t >= newLen) { if (e.k !== 'r') return null; t += l; continue; } if (l > 0 && t + l > newLen) { if (e.k !== 'r') return null; for (const r of splitLength(newLen - t, t, TPQ)) out.push(restOf(r.d, r.dt)); t += l; continue; } out.push(e); t += l; }
  return out;
}
// Set measure properties on measures a..b. patch: {act, nocnt, mno, mst, mmb, rep, sb, pb}; null/undefined/false removes the field.
export function setMeasureProps(ed, a, b, patch) {
  const p = { ...patch };
  if ('act' in p && p.act) { if (!(p.act[0] > 0 && p.act[1] > 0 && Number.isInteger(p.act[0]) && [1, 2, 4, 8, 16, 32, 64].includes(p.act[1]))) return no('badact'); }
  if (p.mst !== undefined && p.mst !== null && !(p.mst > 0)) return no('badstretch');
  for (const k of ['nocnt', 'mmb', 'sb', 'pb']) if (k in p) p[k] = p[k] ? 1 : null;
  if ('mno' in p && !p.mno) p.mno = null; if ('mst' in p && p.mst === 1) p.mst = null; if ('rep' in p && p.rep === 2) p.rep = null;
  if ('act' in p && p.act) { let same = true; for (const m of range(a, b)) { const ts = ed.state(m).ts; if (p.act[0] * ts[1] !== ts[0] * p.act[1]) same = false; } if (same) p.act = null; }
  const trims = new Map();
  if ('act' in p) for (const m of range(a, b)) {
    const M = ed.M(m), ts = ed.state(m).ts, cap = p.act ? capacity(p.act) : capacity(ts); if (M.pick) continue;
    M.v.forEach((sv, s) => sv.forEach((v, vi) => { let tot = 0; for (const e of v) tot += evTicks(e); if (tot > cap) { const t = trimVoice(v, cap); if (!t) trims.set('x', 1); else trims.set(m + ':' + s + ':' + vi, t); } }));
  }
  if (trims.has('x')) return no('notes');
  ed.edit(range(a, b), () => {
    for (const m of range(a, b)) {
      const M = ed.touch(m), ts = ed.state(m).ts;
      for (const k of Object.keys(p)) if (p[k] === null || p[k] === undefined) delete M[k]; else M[k] = Array.isArray(p[k]) ? p[k].slice() : p[k];
      if ('act' in p && !M.pick) {
        const cap = M.act ? capacity(M.act) : capacity(ts), beat = beatTicks(ts);
        M.v.forEach((sv, s) => sv.forEach((v, vi) => {
          const t = trims.get(m + ':' + s + ':' + vi); if (t) sv[vi] = v = t;
          let tot = 0; for (const e of v) tot += evTicks(e); if (tot < cap && (vi === 0 || v.some(e => evTicks(e) > 0))) for (const r of splitLength(cap - tot, tot, beat)) v.push(restOf(r.d, r.dt));
        }));
      }
    }
    if (('nocnt' in p || 'mno' in p) && !ed.store.huge) refreshNumbering(ed);
  });
  return ok();
}
// The keyframes (every BLOCK-th bar) keep the shift of the measure numbers (nadj) so a block can be numbered without reading the bars before it.
export function refreshNumbering(ed) {
  let adj = 0;
  for (let i = 0; i < ed.count; i++) {
    const M = ed.M(i);
    // every aligned keyframe, and any moved keyframe (kf) or stale nadj left behind by an insert / delete, must carry the running shift
    if ((i % BLOCK === 0 || M.kf || M.nadj) && (M.nadj || 0) !== adj) { const T = ed.touch(i); if (adj) T.nadj = adj; else delete T.nadj; }
    adj += (M.mno || 0) - (M.nocnt ? 1 : 0);
  }
}
// Insert n empty measures after measure `after` (-1 = at the very start; the key, time, tempo and clefs then move to the new first bar).
export function insertMeasures(ed, n, after = ed.cur.m) {
  n = Math.max(1, Math.min(999, n | 0)); after = Math.max(-1, Math.min(ed.count - 1, after));
  ed.edit([], () => {
    const ms = Array.from({ length: n }, () => newMeasure(0, ed.staves.length));
    if (after < 0) { const first = ed.touch(0); for (const k of STATE_KEYS) if (first[k] !== undefined) { ms[0][k] = cloneJSON(first[k]); if (k !== 'kf') delete first[k]; } }
    ed.splice(after + 1, 0, ms);
  });
  return ok();
}
// Insert time: a new bar of `ticks` length (an irregular bar with that actual length) after measure `after`.
export function insertTime(ed, beats, unit = 4, after = ed.cur.m) {
  const ticks = Math.round(WHOLE * beats / unit); if (!(ticks >= TPQ / 16) || ticks > WHOLE * 64) return no('badlen');
  const g = [ticks, 1]; let den = unit, num = Math.round(beats); if (Math.abs(num - beats) > 1e-9) { den = unit * 2; num = Math.round(beats * 2); } void g;
  if (!Number.isInteger(num) || ![1, 2, 4, 8, 16, 32, 64].includes(den)) return no('badlen');
  after = Math.max(0, Math.min(ed.count - 1, after));
  ed.edit([], () => {
    const M = newMeasure(0, ed.staves.length); M.act = [num, den];
    const beat = beatTicks(ed.state(after).ts); M.v.forEach(sv => { sv[0] = splitLength(ticks, 0, beat).map(r => restOf(r.d, r.dt)); });
    ed.splice(after + 1, 0, [M]);
  });
  return ok();
}
// Delete time: cut `ticks` off the end of measure m (only rests may be cut; the bar becomes an irregular bar). Notes in the way stop it.
export function deleteTime(ed, beats, unit = 4, m = ed.cur.m) {
  const ticks = Math.round(WHOLE * beats / unit), len = measureLen(ed.M(m), ed.state(m).ts), nl = len - ticks; if (!(ticks > 0) || nl < TPQ / 16) return no('badlen');
  let num = Math.round(nl / (WHOLE / 64)), den = 64; while (num % 2 === 0 && den > 1) { num /= 2; den /= 2; }
  return setMeasureProps(ed, m, m, { act: [num, den] });
}
// Delete measures a..b as one step; key, time, tempo and clef changes they carried are handed on (like ScoreEditor.removeMeasure).
export async function deleteMeasures(ed, a, b) {
  a = Math.max(0, a); b = Math.min(ed.count - 1, b); const n = b - a + 1; if (n < 1 || n >= ed.count) return no('all');
  await ed.focus(a, a, b + 3);
  const before = a > 0 ? ed.state(a - 1) : null, gone = ed.state(b), same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  await ed.editAsync([], async () => {
    ed.splice(a, n, []); ed.cur = { m: Math.min(a, ed.count - 1), s: ed.cur.s, v: 0, i: 0 };
    const to = before || { ts: [4, 4], ks: 0, tmp: 120, clefs: ed.staves.map(s => s.clef || 'g') }, hold = ed.M(ed.cur.m), touch = i => ed.touch(i);
    for (const [attr, x, y] of [['ts', gone.ts, to.ts], ['ks', gone.ks, to.ks], ['tmp', gone.tmp, to.tmp]]) if (!same(x, y) && (hold[attr] === undefined || hold.kf)) await ed.store.carry(ed.cur.m, attr, x, y, undefined, touch);
    for (let s = 0; s < ed.staves.length; s++) if (gone.clefs[s] !== to.clefs[s] && (hold.cl?.[s] === undefined || hold.kf)) await ed.store.carry(ed.cur.m, 'cl', gone.clefs[s], to.clefs[s], s, touch);
    if (ed.cur.m === 0) { const h = ed.touch(0); h.ts ??= to.ts.slice(); h.ks ??= to.ks; h.tmp ??= to.tmp; }
  }, { bfx: true });
  return ok({ n });
}
