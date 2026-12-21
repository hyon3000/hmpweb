// HMP score model: the .hmpscore line format, pitch and duration helpers, state propagation and repeat expansion.
// MIT. No dependencies. See FORMAT.md for the file format.
export const FORMAT_VERSION = 2;       // v2 = v1 + registered extension kinds (see FORMAT.md); v1 files stay valid
export const TPQ_V1 = 960;            // files written before the long/short note range was extended (n=-3..12) have hdr.tpq 960 (or none): they are scaled on load, see upgradeLine
export const BLOCK = 64;              // keyframe spacing: every 64th measure carries the full state
export const TPQ = 15360;             // ticks per quarter note (= 1024 x 15: a 4096th note (n=12) is 15 ticks, triplets and quintuplets of it stay whole ticks)
export const WHOLE = TPQ * 4;
export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];   // pitch-class names with sharps: the one table (chords, piano input)
export const STEPS = 'CDEFGAB';
const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];
const ALTER_OF = { '': 0, n: 0, '#': 1, b: -1, x: 2, '##': 2, bb: -2 };
const ALTER_STR = ['bb', 'b', '', '#', 'x'];
export const CLEFS = { g: { top: 38, name: 'Treble' }, f: { top: 26, name: 'Bass' }, c: { top: 32, name: 'Alto' }, t: { top: 30, name: 'Tenor' }, p: { top: 38, name: 'Percussion' } };
export const DURATIONS = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096]; // d = 2^n: 0.125 = maxima (n=-3), 0.25 = longa, 0.5 = breve, 1 = whole ... 4096 = 4096th note (n=12)

export function parsePitch(s) {
  const m = /^([A-G])(bb|b|n|x|##|#)?(-?\d)$/.exec(s);
  if (!m) return { step: 0, alter: 0, oct: 4 };
  return { step: STEPS.indexOf(m[1]), alter: ALTER_OF[m[2] || ''], oct: +m[3] };
}
export const pitchStr = p => STEPS[p.step] + ALTER_STR[p.alter + 2] + p.oct;
export const midiOf = p => 12 * (p.oct + 1) + STEP_SEMI[p.step] + p.alter;
export const diaOf = p => p.oct * 7 + p.step;
// Spell a MIDI number for a key signature (fifths): sharps keys use sharps, flat keys use flats.
export function spellMidi(n, fifths = 0) {
  const pc = ((n % 12) + 12) % 12, oct = Math.floor(n / 12) - 1;
  const sharp = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0]];
  const flat = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
  const [step, alter] = (fifths < 0 ? flat : sharp)[pc];
  return { step, alter, oct };
}
// Key signature: alterations per step for `fifths` (-7..7).
export function keyAlters(fifths) {
  const a = [0, 0, 0, 0, 0, 0, 0];
  const sharps = [3, 0, 4, 1, 5, 2, 6], flats = [6, 2, 5, 1, 4, 0, 3];
  if (fifths > 0) for (let i = 0; i < fifths; i++) a[sharps[i]] = 1;
  else for (let i = 0; i < -fifths; i++) a[flats[i]] = -1;
  return a;
}
export function evTicks(e) {
  if (e.gr || e.k === 'x' || e.k === 'o') return 0;
  let t = WHOLE / (e.d || 4);
  const dots = e.dt || 0;
  t = t * (2 - 1 / (1 << dots));
  if (e.tp) t = t * e.tp[1] / e.tp[0];
  return Math.round(t);
}
export const voiceTicks = v => { let t = 0; for (const e of v) t += evTicks(e); return t; };
export const capacity = ts => Math.round(WHOLE * ts[0] / ts[1]);
export const evPitches = e => e.k === 'n' ? [e.p] : e.k === 'c' ? e.p : [];
export const newMeasure = (i = 0, nStaves = 1) => ({ m: i, v: Array.from({ length: nStaves }, () => [[]]) });
export const defaultStaff = (i = 0, o = {}) => ({ staff: i, name: o.name || 'Staff ' + (i + 1), clef: o.clef || 'g', prog: o.prog ?? 0, ch: o.ch ?? Math.min(i, 15), trans: o.trans || 0, vol: o.vol ?? 100, pan: o.pan ?? 64 });
export const defaultHeader = () => ({ hmpscore: FORMAT_VERSION, title: '', composer: '', tpq: TPQ, block: BLOCK, measures: 0, staves: 1, app: 'HMP Web' });

// ---- text lines <-> objects
export const lineOf = o => JSON.stringify(o);
export function parseLine(s) { s = s.trim(); if (!s || s[0] !== '{') return null; try { return JSON.parse(s); } catch { return null; } }
export function emptyScore() {
  const hdr = defaultHeader(); hdr.measures = 4;
  const staves = [defaultStaff(0)];
  const measures = [];
  for (let i = 0; i < 4; i++) measures.push(newMeasure(i, 1));
  measures[0].ts = [4, 4]; measures[0].ks = 0; measures[0].tmp = 120;
  return normalizeScore({ hdr, staves, measures });
}
// Make every measure indexed and every keyframe measure carry the full state. Returns the same object.
export function normalizeScore(sc) {
  const { staves, measures } = sc, n = staves.length;
  let ts = [4, 4], ks = 0, tmp = 120, cl = staves.map(s => s.clef || 'g'), ka = null, kt = null, km = null, kd = 0, tsd = null, tsa = null, open = [];
  const ps = {}, dy = {}, pd = {}; let nadj = 0;   // nadj: shift of the displayed measure numbers (nocnt / mno of earlier bars); written to keyframes only when not 0
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i]; m.m = i;
    if (m.sp && i % BLOCK !== 0) delete m.sp;
    else if (m.sp && i % BLOCK === 0 && i > 0) delete m.sp; // recomputed below
    while (m.v.length < n) m.v.push([[]]);
    if (m.v.length > n) m.v.length = n;
    for (const sv of m.v) if (!sv.length) sv.push([]);
    if (m.ts) ts = m.ts; if (m.ks != null) ks = m.ks; if (m.tmp) tmp = m.tmp;
    if (m.cl) for (const k in m.cl) cl[+k] = m.cl[k];
    if (m.ps) for (const k in m.ps) ps[+k] = Object.assign({}, ps[+k], m.ps[k]);
    if (m.ks != null && !m.kf) { ka = m.ka || null; kt = m.kt || null; km = m.km || null; } else { if (m.ka) ka = m.ka; if (m.kt) kt = m.kt; if (m.km) km = m.km; }
    if (m.kd !== undefined) kd = m.kd; if (m.tsd !== undefined) tsd = m.tsd; else if (m.ts && !m.kf) tsd = null; if (m.tsa) tsa = m.tsa; else if (m.ts && !m.kf) tsa = null;
    if (i % BLOCK === 0) {
      m.ts = ts.slice(); m.ks = ks; m.tmp = tmp; m.cl = Object.fromEntries(cl.map((c, j) => [j, c])); m.kf = 1;
      if (ka) m.ka = ka; else delete m.ka; if (kt) m.kt = kt; else delete m.kt; if (km) m.km = km; else delete m.km; if (kd) m.kd = kd;
      if (tsd) m.tsd = tsd; else delete m.tsd; if (tsa) m.tsa = tsa; else delete m.tsa;
      if (Object.keys(ps).length) m.ps = cloneJSON(ps); else delete m.ps;
      if (open.length) m.sp = cloneJSON(open); else delete m.sp;
      if (Object.keys(dy).length) m.dy = { ...dy }; else delete m.dy;
      if (Object.keys(pd).length) m.pd = { ...pd }; else delete m.pd;
      if (nadj) m.nadj = nadj; else delete m.nadj;
    } else { delete m.kf; if (m.sp) delete m.sp; delete m.nadj; }
    nadj += (m.mno || 0) - (m.nocnt ? 1 : 0);
    open = advanceSpans(m, open, ts, ps);
    scanState(m, dy, pd);
  }
  sc.hdr.measures = measures.length; sc.hdr.staves = n;
  return sc;
}
// ---- streaming normalisation (huge scores). Carries the running state between blocks so a file of any size can be rewritten
// block by block in O(1) memory. Produces exactly what normalizeScore produces on the whole score (covered by tests/stream.test.mjs).
export function newStreamState(staves, start = 0) {
  return { i: start, n: staves.length, ts: [4, 4], ks: 0, tmp: 120, cl: staves.map(s => s.clef || 'g'), ka: null, kt: null, km: null, kd: 0, tsd: null, tsa: null, open: [], ps: {}, dy: {}, pd: {}, nadj: 0 };
}
// State that a keyframe measure `m` (index multiple of BLOCK, carrying kf values) starts with. Used to resume in the middle of a file.
export function streamStateAt(m, staves) {
  const S = newStreamState(staves, m.m || 0);
  if (m.ts) S.ts = m.ts.slice(); if (m.ks != null) S.ks = m.ks; if (m.tmp) S.tmp = m.tmp;
  if (m.cl) for (const k in m.cl) S.cl[+k] = m.cl[k];
  S.ka = m.ka || null; S.kt = m.kt || null; S.km = m.km || null; S.kd = m.kd || 0; S.tsd = m.tsd || null; S.tsa = m.tsa || null;
  S.ps = m.ps ? cloneJSON(m.ps) : {}; S.dy = m.dy ? { ...m.dy } : {}; S.pd = m.pd ? { ...m.pd } : {}; S.open = m.sp ? cloneJSON(m.sp) : []; S.nadj = m.nadj || 0;
  return S;
}
const sameJ = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function dropSnapshot(S, m) {
  if (m.ts && sameJ(m.ts, S.ts)) delete m.ts; if (m.ks != null && m.ks === S.ks && sameJ(m.ka || null, S.ka) && sameJ(m.kt || null, S.kt) && sameJ(m.km || null, S.km)) { delete m.ks; delete m.ka; delete m.kt; delete m.km; }
  if (m.tmp === S.tmp) delete m.tmp;
  if (m.cl) { for (const k in m.cl) if (m.cl[k] === S.cl[+k]) delete m.cl[k]; if (!Object.keys(m.cl).length) delete m.cl; }
  if (m.tsd !== undefined && sameJ(m.tsd, S.tsd)) delete m.tsd; if (m.tsa && sameJ(m.tsa, S.tsa)) delete m.tsa; if (m.kd !== undefined && m.kd === S.kd) delete m.kd;
  if (m.ps) { for (const k in m.ps) if (sameJ(m.ps[k], S.ps[+k])) delete m.ps[k]; if (!Object.keys(m.ps).length) delete m.ps; }
  delete m.dy; delete m.pd; delete m.sp; delete m.kf; delete m.nadj;
}
export function normalizeStream(S, measures) {
  const n = S.n;
  for (const m of measures) {
    const i = S.i++; m.m = i;
    if (m.kf && i % BLOCK !== 0) dropSnapshot(S, m); // a former keyframe that is no longer on a block boundary: keep only what really changes the state
    while (m.v.length < n) m.v.push([[]]);
    if (m.v.length > n) m.v.length = n;
    for (const sv of m.v) if (!sv.length) sv.push([]);
    if (m.ts) S.ts = m.ts; if (m.ks != null) S.ks = m.ks; if (m.tmp) S.tmp = m.tmp;
    if (m.cl) for (const k in m.cl) S.cl[+k] = m.cl[k];
    if (m.ps) for (const k in m.ps) S.ps[+k] = Object.assign({}, S.ps[+k], m.ps[k]);
    if (m.ks != null && !m.kf) { S.ka = m.ka || null; S.kt = m.kt || null; S.km = m.km || null; } else { if (m.ka) S.ka = m.ka; if (m.kt) S.kt = m.kt; if (m.km) S.km = m.km; }
    if (m.kd !== undefined) S.kd = m.kd; if (m.tsd !== undefined) S.tsd = m.tsd; else if (m.ts && !m.kf) S.tsd = null; if (m.tsa) S.tsa = m.tsa; else if (m.ts && !m.kf) S.tsa = null;
    if (m.sp) delete m.sp;
    if (i % BLOCK === 0) {
      m.ts = S.ts.slice(); m.ks = S.ks; m.tmp = S.tmp; m.cl = Object.fromEntries(S.cl.map((c, j) => [j, c])); m.kf = 1;
      if (S.ka) m.ka = S.ka; else delete m.ka; if (S.kt) m.kt = S.kt; else delete m.kt; if (S.km) m.km = S.km; else delete m.km; if (S.kd) m.kd = S.kd;
      if (S.tsd) m.tsd = S.tsd; else delete m.tsd; if (S.tsa) m.tsa = S.tsa; else delete m.tsa;
      if (Object.keys(S.ps).length) m.ps = cloneJSON(S.ps); else delete m.ps;
      if (S.open.length) m.sp = cloneJSON(S.open); else delete m.sp;
      if (Object.keys(S.dy).length) m.dy = { ...S.dy }; else delete m.dy;
      if (Object.keys(S.pd).length) m.pd = { ...S.pd }; else delete m.pd;
      if (S.nadj) m.nadj = S.nadj; else delete m.nadj;
    } else { delete m.kf; delete m.nadj; }
    S.nadj = (S.nadj || 0) + (m.mno || 0) - (m.nocnt ? 1 : 0);
    S.open = advanceSpans(m, S.open, S.ts, S.ps);
    scanState(m, S.dy, S.pd);
  }
  return S;
}
// Resolve the running state for an array of measures that starts at a keyframe (or at measure 0).
export function resolveStates(measures, staves) {
  let ts = [4, 4], ks = 0, tmp = 120, cl = staves.map(s => s.clef || 'g');
  const out = [];
  for (const m of measures) {
    const prev = { ts, ks, cl: cl.slice() };
    if (m.ts) ts = m.ts; if (m.ks != null) ks = m.ks; if (m.tmp) tmp = m.tmp;
    if (m.cl) for (const k in m.cl) cl[+k] = m.cl[k];
    out.push({ ts, ks, tmp, clefs: cl.slice(), tsChanged: ts[0] !== prev.ts[0] || ts[1] !== prev.ts[1], ksChanged: ks !== prev.ks, clefChanged: cl.map((c, j) => c !== prev.cl[j]), tmpNew: !!m.tmp && (!out.length || m.tmp !== out[out.length - 1].tmp) });
  }
  return out;
}
// Actual length of a measure in ticks (capacity unless the content is longer or it is a pickup).
export function measureLen(m, ts) {
  let mx = 0; for (const sv of m.v) for (const v of sv) mx = Math.max(mx, voiceTicks(v));
  const cap = capacity(m.act || ts);   // act = irregular bar: actual duration [n,d] (Measure properties)
  return m.pick ? (mx || cap) : Math.max(cap, mx);
}
// Playback order with repeats and numbered endings. Returns measure indices.
export function expandRepeats(measures, limit = 1e6) {
  const order = []; let i = 0, start = 0, pass = 1, prevEnd = false, guard = 0, voltaMax = -1;
  while (i < measures.length && order.length < limit && guard++ < limit * 4) {
    const m = measures[i];
    if (m.end && !m.end.includes(pass)) { voltaMax = Math.max(voltaMax, i); i++; prevEnd = true; continue; }
    if (!m.end && prevEnd && i > voltaMax) { pass = 1; prevEnd = false; }
    if (m.rs) start = i;
    order.push(i);
    if (m.end) { prevEnd = true; voltaMax = Math.max(voltaMax, i); }
    if (m.bar === 'repend' || m.bar === 'repboth') {
      const times = m.rep || 2;
      if (pass < times) { pass++; i = start; continue; }
      pass = 1; start = i + 1;
    }
    i++;
  }
  return order;
}
export function guessKey(pitchClassCounts) {
  let best = 0, bestScore = -1;
  for (let f = -7; f <= 7; f++) {
    const alt = keyAlters(f); const inKey = new Set();
    for (let s = 0; s < 7; s++) inKey.add(((STEP_SEMI[s] + alt[s]) % 12 + 12) % 12);
    let sc = 0; for (let pc = 0; pc < 12; pc++) sc += (inKey.has(pc) ? 1 : -1) * pitchClassCounts[pc];
    sc -= Math.abs(f) * 0.001;
    if (sc > bestScore) { bestScore = sc; best = f; }
  }
  return best;
}
// Break a length (ticks) that starts at `pos` inside a measure into standard note values (largest aligned first).
const TK = TPQ / TPQ_V1;   // the value table below is written in 960-per-quarter ticks
const VALUES = [[3840, 1, 0], [2880, 2, 1], [1920, 2, 0], [1440, 4, 1], [960, 4, 0], [720, 8, 1], [480, 8, 0], [360, 16, 1], [240, 16, 0], [180, 32, 1], [120, 32, 0], [90, 64, 1], [60, 64, 0]].map(([t, d, dt]) => [t * TK, d, dt]);
// shorter values (128th .. 4096th, n = 5..12), plain and dotted where the dotted length is a whole number of ticks: without them a remainder below a 64th was dropped and the bar came out short
for (let d = 128; d <= 4096; d *= 2) { const t = WHOLE / d; VALUES.push([t * 1.5, d, 1].every(Number.isInteger) ? [t * 1.5, d, 1] : null, [t, d, 0]); }
for (let i = VALUES.length - 1; i >= 0; i--) if (!VALUES[i]) VALUES.splice(i, 1);
const MIN_TICKS = WHOLE / 4096;
export function splitLength(ticks, pos, beat = TPQ) {
  const out = [];
  while (ticks >= MIN_TICKS) {
    let pick = null;
    for (const [t, d, dt] of VALUES) {
      if (t > ticks) continue;
      const base = dt ? t * 2 / 3 : t;
      if (pos % Math.min(base, beat) !== 0) continue;
      pick = [t, d, dt]; break;
    }
    if (!pick) pick = VALUES.find(v => v[0] <= ticks) || VALUES[VALUES.length - 1];   // only for a start that is not on the 15-tick grid
    out.push({ d: pick[1], dt: pick[2], t: pick[0] }); ticks -= pick[0]; pos += pick[0];
  }
  return out;
}
export const beatTicks = ts => (ts[1] === 8 && ts[0] % 3 === 0 && ts[0] >= 6) ? TPQ * 3 / 2 : WHOLE / ts[1];
export const DYN_VEL = { ppp: 22, pp: 36, p: 49, mp: 64, mf: 80, f: 96, ff: 112, fff: 124, sf: 112, sfz: 112, fp: 96, rfz: 112 };
export const cloneJSON = o => JSON.parse(JSON.stringify(o));

// ---- tick resolution migration. Stored tick fields: `len` / `delay` / `ramp` on events, `ch` (pedal change positions), `ply.delay`, and `len` inside keyframe `sp`.
// Files with hdr.tpq missing or 960 are scaled to TPQ when read; everything downstream only ever sees TPQ.
const scT = (x, k) => (typeof x === 'number' && x > 0 ? Math.round(x * k) : x);
export function scaleMeasureTicks(m, k) {
  if (!m || k === 1) return m;
  if (Array.isArray(m.sp)) for (const s of m.sp) if (s) s.len = scT(s.len, k);
  for (const sv of m.v || []) for (const v of sv || []) for (const e of v || []) {
    if (!e) continue;
    if (e.k === 'o') { if (e.len !== undefined) e.len = scT(e.len, k); if (e.delay !== undefined) e.delay = scT(e.delay, k); if (e.ramp !== undefined) e.ramp = scT(e.ramp, k); if (e.t === 'pedal' && Array.isArray(e.ch)) e.ch = e.ch.map(c => scT(c, k)); }
    if (e.ply && typeof e.ply.delay === 'number') e.ply.delay = scT(e.ply.delay, k);
  }
  return m;
}
// Per-file upgrader: `const up = newUpgrader(); o = up(o)` for every parsed line in order. The header line sets the factor and is rewritten with tpq = TPQ.
export function newUpgrader() {
  let k = 1;
  const up = o => {
    if (!o || typeof o !== 'object') return o;
    if (o.hmpscore != null && o.m == null) { const t = +o.tpq > 0 ? +o.tpq : TPQ_V1; k = TPQ / t; o.tpq = TPQ; return o; }
    if (k !== 1 && o.m != null) scaleMeasureTicks(o, k);
    return o;
  };
  up.factor = () => k;
  return up;
}
// Whole in-memory score (hdr, staves, measures) from an older tick resolution -> current. Safe to call on a current score (no-op).
export function upgradeScore(sc) {
  const t = +(sc.hdr && sc.hdr.tpq) > 0 ? +sc.hdr.tpq : TPQ_V1, k = TPQ / t;
  if (sc.hdr) sc.hdr.tpq = TPQ;
  if (k !== 1) for (const m of sc.measures || []) scaleMeasureTicks(m, k);
  return sc;
}

// =====================================================================================================
// v2: extension kinds, spanners, validation. Everything below is additive; v1 files never use it.
// =====================================================================================================

// ---- generic extensible event: {"k":"o","t":"<kind>", ...props}. Zero duration unless `len` is given for spanners.
// Registry: kind -> { span: spans time (has len ticks), staff: whole-staff state, req: required props, doc }.
export const KINDS = {
  // spanners (carry `len` = length in ticks from the event position; open ones are repeated in keyframe `sp`)
  ottava:   { span: 1, req: ['n'], doc: 'octave line; n = 8|15|22|-8|-15|-22 (positive = sounds higher, drawn above)' },
  hairpin:  { span: 1, req: ['dir'], doc: 'dir "<" crescendo or ">" diminuendo; opt from/to dynamic strings, niente' },
  trill:    { span: 1, doc: 'trill line "tr~~~"; opt acc (accidental above), vib:1 = vibrato (wavy line without tr)' },
  pedal:    { span: 1, doc: 'sustain pedal line; opt style "ped"|"line"|"bracket"; opt ch (changes at ticks array)' },
  gliss:    { span: 1, doc: 'glissando/portamento line; opt wavy:1, txt (e.g. gliss.)' },
  tremolo:  { span: 1, req: ['n'], doc: 'n = strokes 1..5; len>0 = between two notes, 0 = single note (on the note itself prefer ar:"trem1".."trem5")' },
  bracket:  { span: 1, doc: 'text bracket / phrase / 8va-like line; opt txt, hooks' },
  volta:    { span: 1, doc: 'ending bracket drawn as spanner (measure `end` is the playback truth); opt txt' },
  slurx:    { span: 1, doc: 'extra slur/phrase mark independent of sl (phrase:1), supports cross-voice/staff slurs; opt up' },
  lyricx:   { span: 1, doc: 'melisma line' },
  // point events
  clef:     { req: ['c'], doc: 'mid-measure clef change; c like measure cl value (g, f, g+8, ...)' },
  key:      { doc: 'mid-measure key change: ks fifths, or ka 7 alters, kn tonic' },
  time:     { req: ['ts'], doc: 'mid-measure time signature (rare; also used for courtesy)' },
  tempo:    { doc: 'tempo mark/change: bpm, base (d value), bd dots, txt, var rit|accel|a-tempo|fermata-delay (+ delay ticks), vis' },
  dyn:      { doc: 'standalone dynamic: v (pp,p,mf,... sfz, rfz, fp, or custom word), pos a|b, vel (override velocity)' },
  text:     { doc: 'text: txt, pos a|b, font style key (see header fonts), x/y offsets, wrap, just l|c|r, frame, vis' },
  expr:     { doc: 'expression/performance style word: txt, style (ensemble, legato, staccato...), perf (playback hint)' },
  pstyle:   { doc: 'NWC PerformanceStyle: style string (Ensemble|Legato|Marcato|Rubato|Staccato|Swing|...)' },
  rehearsal:{ doc: 'rehearsal mark: txt (A, B, 1...), box|circle' },
  flow:     { req: ['f'], doc: 'f = coda|segno|tocoda|fine|dc|ds|dcalfine|dsalfine|dcalcoda|dsalcoda|capo|segnoVar|codaVar|ptp; opt txt' },
  chord:    { doc: 'chord symbol: s text ("Cm7/E") and/or r root, q quality, b bass, alt; gd = guitar diagram {fr,frets[],fingers[],barre}' },
  fb:       { doc: 'figured bass: f array of strings per level' },
  breath:   { doc: 'breath mark: style comma|tick|salzedo' },
  caesura:  { doc: 'caesura "//"' },
  fermata:  { doc: 'fermata as free mark: style short|normal|long; hold multiplier for playback' },
  mpc:      { doc: 'MIDI controller: cc 0-127 (or "pb" pitch bend, "pc" program, "at" aftertouch), val, opt ramp ticks' },
  instr:    { doc: 'instrument change: prog, bank, name, ch, vol, pan, trans' },
  sysex:    { doc: 'raw MIDI bytes hex string `hex`, played at that point' },
  swing:    { doc: 'swing ratio r 0.5..0.8 (0.5 = straight), base d (8 or 16)' },
  human:    { doc: 'humanize amount ms/ticks: t timing, v velocity' },
  pedalpt:  { req: ['s'], doc: 'sustain pedal point event: s = down|up|change (NWC Sustain Pedal)' },
  bar:      { doc: 'mid-measure barline: style (single|double|dashed|dotted|heavy|tick|short|none|repstart|repend|repboth)' },
  break:    { doc: 'layout break at this point: sys|page|nosys|nopage' },
  fingering:{ doc: 'free fingering text: f array' },
  string:   { doc: 'string number marker(s)' },
  bend:     { doc: 'guitar bend: pts [[pos0..1,semi],...], release:1' },
  harm:     { doc: 'harmonic: nat|art|pinch|tap with fret/pitch' },
  cue:      { doc: 'cue label (instrument name) before cue notes' },
  fmark:    { doc: 'free text/graphic mark with registered id (generic fallback for unmapped format objects): src, name, fields' },
  end:      { req: ['of'], doc: 'closes the nearest open spanner of kind `of` (spanner started with len:-1 = open ended, used by converters that only know start and stop markers); opt n for ottava' },
  unk:      { doc: 'losslessly preserved unknown source object: src ("nwctxt"|"musicxml"|...), raw string' },
};
// Articulation / ornament ids for `ar`. First group existed in v1.
export const ARTICS = [
  'stac', 'acc', 'ten', 'marc', 'fer',                                   // v1
  'stacc', 'portato', 'fer-short', 'fer-long', 'fer-below', 'breath', 'caesura', 'sfz-mark',
  'trill', 'trill-flat', 'trill-sharp', 'trill-nat', 'mord', 'mord-inv', 'turn', 'turn-inv', 'turn-slash', 'prall',
  'trem1', 'trem2', 'trem3', 'trem4', 'trem5', 'trem-z',                  // tremolo strokes, z = buzz roll
  'arp', 'arp-up', 'arp-down', 'nonarp', 'gliss', 'slide-up', 'slide-down', 'fall', 'doit', 'scoop', 'plop', 'bend', 'release',
  'upbow', 'downbow', 'open', 'stopped', 'snap', 'harm', 'harm-art', 'harm-pinch', 'harm-tap', 'tap', 'slap', 'pop',
  'pm', 'let-ring', 'dead', 'vib', 'vib-wide', 'sawtooth', 'dive', 'whammy', 'tongue-double', 'tongue-triple',
  'sul-pont', 'sul-tasto', 'toe', 'heel', 'ghost', 'unstress', 'stress', 'tap-hand', 'thumb', 'dbl-bend',
];
export const HEADS = ['normal', 'x', 'diamond', 'diamond-open', 'tri-up', 'tri-down', 'slash', 'square', 'circle-x', 'plus', 'cross-circle', 'back-slash', 'cue', 'slashed', 'none', 'harmonic'];
export const BARS = ['single', 'double', 'final', 'repend', 'repboth', 'dashed', 'dotted', 'heavy', 'heavy-heavy', 'tick', 'short', 'none', 'light-heavy', 'invisible'];
export const STAFF_KINDS = ['std', 'perc', 'tab', 'rhythm', 'chordchart'];
export const DYNAMICS = ['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'sffz', 'sfp', 'sfpp', 'fp', 'fz', 'rf', 'rfz', 'pf', 'n'];

// ---- clefs: 'g' 'f' 'c' 't' 'p' as in v1, plus octave suffix ('g+8' sounds/reads an octave higher, 'g-8' = 8vb, 'g-15'), 'tab', 'n' (none), 'c1'..'c5' (C clef on that line), 'f3','f5','g1' etc.
export function clefInfo(c) {
  const m = /^(g|f|c|t|p|tab|n)([1-5])?([+-](?:8|15))?$/.exec(c || 'g') || [0, 'g'];
  const raw = m[1], oct = m[3] ? +m[3] : 0, line = m[2] ? +m[2] : { g: 2, f: 4, c: 3, t: 4, p: 3, tab: 3, n: 3 }[raw];
  const base = raw === 't' ? 'c' : raw;
  const sign = { g: 32, f: 24, c: 28 }[base];                     // diatonic number (octave*7+step) of G4, F3, C4
  const noPitch = base === 'p' || base === 'tab' || base === 'n';
  const shift = oct === 8 ? 7 : oct === -8 ? -7 : oct === 15 ? 14 : oct === -15 ? -14 : 0;
  // diatonic number of the middle staff line; the line the clef sits on is `line` (1 = bottom)
  const mid = noPitch ? 34 : sign + (3 - (raw === 't' && !m[2] ? 4 : line)) * 2 + shift;
  return { base, raw: c || 'g', line: raw === 't' && !m[2] ? 4 : line, oct, shift, mid };
}
export const clefBase = c => clefInfo(c).base;
// Register every clef id (octave variants, explicit lines) in CLEFS so older code that does CLEFS[id].top keeps working.
for (const b of ['g', 'f', 'c', 't']) for (const l of ['', '1', '2', '3', '4', '5']) for (const o of ['', '+8', '-8', '+15', '-15']) {
  const id = b + l + o; if (!CLEFS[id]) CLEFS[id] = { top: clefInfo(id).mid + 4, name: id };
}
for (const o of ['', '+8', '-8']) CLEFS['p' + o] = CLEFS['p' + o] || CLEFS.p;
CLEFS.tab = CLEFS.tab || { top: 38, name: 'Tab' }; CLEFS.n = CLEFS.n || { top: 38, name: 'None' };

// ---- header / staff / measure field defaults and documentation of the v2 additions (see FORMAT.md for the full list)
export const PAGE_DEFAULT = { size: 'a4', orient: 'p', mt: 15, mb: 15, ml: 15, mr: 15, staff: 7, scale: 100, just: 1 };
export function pageOf(h) { return Object.assign({}, PAGE_DEFAULT, h && h.page); }

// Playback-relevant staff state at any point: `ps` per staff {prog,bank,ch,vol,pan,mute,trans}. Staff record gives the initial values.
export const staffInit = s => ({ prog: s.prog | 0, bank: s.bank | 0, ch: s.ch | 0, vol: s.vol ?? 100, pan: s.pan ?? 64, mute: s.mute ? 1 : 0, trans: s.trans | 0 });

// Track the last dynamic and pedal state per staff (for keyframes `dy` and `pd`).
function scanState(m, dy, pd) {
  m.v.forEach((sv, si) => { for (const v of sv) for (const e of v) {
    if (e.dyn) dy[si] = e.dyn;
    else if (e.k === 'o' && e.t === 'dyn' && e.v) dy[si] = e.v;
    else if (e.k === 'o' && e.t === 'pedalpt') pd[si] = e.s === 'up' ? 0 : 1;
  } });
  for (const k of Object.keys(pd)) if (!pd[k]) delete pd[k];
}
// ---- spanner bookkeeping for keyframes. A span is an event {k:'o', len:>0}. `open` entries: {st, v, t, ...props, len: remainingTicks}.
export function advanceSpans(m, open, ts, ps) {
  const cap = capacity(m.act || ts);
  let mx = 0; for (const sv of m.v) for (const v of sv) mx = Math.max(mx, voiceTicks(v));
  const L = m.pick ? (mx || cap) : Math.max(cap, mx);
  // spans open at the start of this measure; len < 0 = open ended (until an `end` event), others consume L ticks
  let next = [];
  for (const o of open) { if (o.len < 0) next.push(o); else { const rem = o.len - L; if (rem > 0) next.push({ ...o, len: rem }); } }
  m.v.forEach((sv, si) => sv.forEach((v, vi) => {
    let pos = 0;
    for (const e of v) {
      if (e.k === 'o' && e.t === 'end') {
        const i = next.findIndex(o => o.st === si && o.t === e.of); if (i >= 0) next.splice(i, 1);
      } else if (e.k === 'o' && KINDS[e.t] && KINDS[e.t].span && e.len !== undefined) {
        const { k, ...rest } = e;
        if (e.len < 0) next.push({ st: si, v: vi, ...rest });
        else { const rem = pos + e.len - L; if (rem > 0) next.push({ st: si, v: vi, ...rest, len: rem }); }
      }
      pos += evTicks(e);
    }
  }));
  return next;
}

// ---- validation. Returns an array of problem strings (empty = ok). Never throws. Unknown kinds/fields are allowed (forward compatible) but reported at level 'warn' when strict.
export function validateEvent(e, strict = false) {
  const bad = [];
  if (!e || typeof e !== 'object') return ['event is not an object'];
  switch (e.k) {
    case 'n': if (typeof e.p !== 'string' || !/^[A-G](bb|b|n|x|##|#)?-?\d$/.test(e.p)) bad.push('note pitch'); break;
    case 'c': if (!Array.isArray(e.p) || !e.p.length || e.p.some(p => !/^[A-G](bb|b|n|x|##|#)?-?\d$/.test(p))) bad.push('chord pitches'); break;
    case 'r': break;
    case 'x': if (typeof e.txt !== 'string') bad.push('text'); break;
    case 'o': {
      const kd = KINDS[e.t];
      if (!kd) { if (strict) bad.push('unknown kind ' + e.t); break; }
      for (const r of kd.req || []) if (e[r] === undefined) bad.push(e.t + ' needs ' + r);
      if (e.len !== undefined && !(e.len >= 0)) bad.push('len');
      break;
    }
    default: if (strict) bad.push('unknown event type ' + e.k);
  }
  if (e.k === 'n' || e.k === 'c' || e.k === 'r') {
    if (e.d !== undefined && !DURATIONS.includes(e.d)) bad.push('duration ' + e.d);
    if (e.dt !== undefined && !(e.dt >= 0 && e.dt <= 4)) bad.push('dots');
    if (e.tp !== undefined && !(Array.isArray(e.tp) && e.tp[0] > 0 && e.tp[1] > 0)) bad.push('tuplet');
    if (e.ar !== undefined && !Array.isArray(e.ar)) bad.push('ar must be a list');
    if (e.nd !== undefined && !(Array.isArray(e.nd) && e.k === 'c' && e.nd.length === e.p.length)) bad.push('nd must match chord pitches');
  }
  return bad;
}
export function validateMeasure(m, nStaves, strict = false) {
  const bad = [];
  if (!m || !Array.isArray(m.v)) return ['measure has no v'];
  if (nStaves && m.v.length !== nStaves) bad.push('staff count ' + m.v.length);
  if (m.ts && !(m.ts[0] > 0 && m.ts[1] > 0)) bad.push('ts');
  if (m.bar !== undefined && strict && !BARS.includes(m.bar)) bad.push('bar ' + m.bar);
  if (m.end !== undefined && !Array.isArray(m.end)) bad.push('end');
  for (const sv of m.v) { if (!Array.isArray(sv) || !sv.length) { bad.push('empty voice list'); continue; } for (const v of sv) for (const e of v) bad.push(...validateEvent(e, strict)); }
  return bad;
}
export function validateScore(sc, strict = false) {
  const bad = [];
  if (!sc.hdr || !(sc.hdr.hmpscore >= 1)) bad.push('header');
  if (!sc.staves || !sc.staves.length) bad.push('no staves');
  sc.measures.forEach((m, i) => { for (const b of validateMeasure(m, sc.staves.length, strict)) bad.push('m' + i + ': ' + b); });
  return bad;
}
// Helpers for the generic kind. `o('ottava', {n:8, len:1920})` -> {k:'o', t:'ottava', n:8, len:1920}
export const o = (t, props = {}) => ({ k: 'o', t, ...props });
export const isSpan = e => e && e.k === 'o' && !!(KINDS[e.t] && KINDS[e.t].span);
// Effective duration of a note that carries ornament-affecting playback info (fermata hold, grace steal). Returns ticks.
export function playTicks(e) {
  let t = evTicks(e);
  if (e.ar && (e.ar.includes('fer') || e.ar.includes('fer-long'))) t = Math.round(t * (e.ar.includes('fer-long') ? 2.5 : e.ar.includes('fer-short') ? 1.5 : 2));
  return t;
}
// Pitch of a note after the staff transposition and clef/ottava shift, for playback. `oct8` = active ottava amount (8, -8, 15...).
export const ottavaSemis = n => (n < 0 ? -1 : 1) * ({ 8: 12, 15: 24, 22: 36 }[Math.abs(n)] || 0);
export const soundMidi = (pitch, trans = 0, oct8 = 0) => midiOf(parsePitch(pitch)) + trans + ottavaSemis(oct8);

// Playback order including repeats, endings AND flow marks (D.C., D.S., al Coda, al Fine, Fine, To Coda, Capo).
// Marks come from measure `fl` (start of measure) / `fl2` (end of measure) lists and from `flow` events.
// Returns measure indices. Repeats are not taken during a D.C./D.S. return unless the repeat was never played (standard convention).
export function expandJumps(measures, limit = 1e6) {
  const marks = measures.map(m => { const a = [...(m.fl || []).map(f => [f, 0]), ...(m.fl2 || []).map(f => [f, 1])]; for (const sv of m.v || []) for (const v of sv) for (const e of v) if (e.k === 'o' && e.t === 'flow') a.push([e.f, 1]); return a; });
  const find = (name, from = 0) => marks.findIndex((a, i) => i >= from && a.some(x => x[0] === name));
  const hasJump = marks.some(a => a.some(x => /^(dc|ds)/.test(x[0])));
  if (!hasJump && !marks.some(a => a.some(x => x[0] === 'fine'))) return expandRepeats(measures, limit);
  const order = []; let jumped = null, i = 0, guard = 0;
  // segments: play [from..to] with repeats using expandRepeats on the slice
  const seg = (from, to, noRepeat) => { const sl = measures.slice(from, to + 1).map(m => noRepeat ? { ...m, bar: m.bar === 'repend' || m.bar === 'repboth' ? 'single' : m.bar, rs: 0, end: undefined } : m); for (const k of expandRepeats(sl, limit)) order.push(from + k); };
  let pos = 0; void i;
  while (pos < measures.length && order.length < limit && guard++ < 8) {
    // find the next jump instruction at or after pos
    let jIdx = -1, jName = null;
    for (let k = pos; k < measures.length; k++) { const j = marks[k].find(x => /^(dc|ds)/.test(x[0])); if (j) { jIdx = k; jName = j[0]; break; } }
    if (jIdx < 0) { seg(pos, measures.length - 1, false); break; }
    seg(pos, jIdx, !!jumped);
    const target = jName.startsWith('dc') ? 0 : Math.max(0, find('segno'));
    const toCoda = /alcoda/i.test(jName), toFine = /alfine/i.test(jName);
    // play from the target to Fine / To Coda / the jump point, without repeats
    const fineAt = find('fine', target), codaFrom = find('tocoda', target);
    const stop = toFine && fineAt >= 0 ? fineAt : toCoda && codaFrom >= 0 ? codaFrom : jIdx;
    seg(target, stop, true);
    if (toCoda && codaFrom >= 0) { const c = find('coda', stop + 1); pos = c >= 0 ? c : jIdx + 1; jumped = 1; seg(pos, measures.length - 1, true); break; }
    break;
  }
  return order;
}
