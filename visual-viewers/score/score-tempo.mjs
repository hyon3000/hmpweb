// Tempo marks are stored once for the whole score: as {k:'o', t:'tempo', bpm, ...} events of staff 0, voice 0. `at` (ticks from the start of the bar)
// is only written when the mark does not sit exactly on a note boundary of that voice (the exporter and the engraver use it for the exact time).
// Older files kept a copy per staff: migrateTempo moves those marks to staff 0 without losing any (identical ones at the same time become one). MIT.
import { evTicks } from './score-model.mjs?v=ea6c3712';

const isTempo = e => e && e.k === 'o' && e.t === 'tempo';
const same = (a, b) => a.bpm === b.bpm && (a.txt || '') === (b.txt || '') && (a.var || '') === (b.var || '') && (a.base || 0) === (b.base || 0) && (a.to || 0) === (b.to || 0);
// start time (ticks) of the tempo events of a voice
export function tempoTimes(v) { const out = []; let t = 0; for (const e of v) { if (isTempo(e)) out.push([e, e.at ?? t]); t += evTicks(e); } return out; }
// m = a measure object (changed in place). Returns how many marks were moved.
export function migrateTempo(m) {
  if (!m || !Array.isArray(m.v)) return 0;
  const moved = []; 
  for (let s = 0; s < m.v.length; s++) for (let vi = 0; vi < (m.v[s] || []).length; vi++) {
    if (s === 0 && vi === 0) continue; const v = m.v[s][vi]; if (!v.some(isTempo)) continue;
    let t = 0; const keep = [];
    for (const e of v) { if (isTempo(e)) moved.push({ e, t: e.at ?? t }); else keep.push(e); t += evTicks(e); }
    v.length = 0; v.push(...keep);
  }
  if (!moved.length) return 0;
  if (!m.v[0]) m.v[0] = [[]]; if (!m.v[0][0]) m.v[0][0] = [];
  const dst = m.v[0][0]; let n = 0;
  moved.sort((a, b) => a.t - b.t);
  for (const { e, t } of moved) {
    if (tempoTimes(dst).some(([q, qt]) => qt === t && same(q, e))) continue;
    let acc = 0, at = dst.length; for (let i = 0; i < dst.length; i++) { if (acc >= t && evTicks(dst[i]) > 0) { at = i; break; } acc += evTicks(dst[i]); }
    const x = { ...e }; delete x.at; if (acc !== t) x.at = t;
    dst.splice(at, 0, x); n++;
  }
  return n;
}
// start time (ticks) of the tempo event at index i of voice v
export function tempoAt(v, i) { if (v[i].at != null) return v[i].at; let t = 0; for (let k = 0; k < i; k++) t += evTicks(v[k]); return t; }
