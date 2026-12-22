// User-placed control objects (pitch bend, tempo, time signature, key signature, barlines, voltas, navigation marks, hairpin levels)
// and the playback planner that honours repeats / voltas / D.C. / D.S. at any TIME position. MIT, no dependencies. See FORMAT.md "Controls".
// Everything here is pure (no DOM). Control objects are ordinary generic events {k:'o', t:<kind>, u:1, ...}; `u:1` marks "placed by the user":
// only such objects (and every object of a score whose header says bars:'manual') take part in the new planner, so older scores play exactly as before.
import { TPQ, WHOLE, evTicks, measureLen, splitLength, keyAlters, DYN_VEL, cloneJSON } from './score-model.mjs?v=ea6c3712';
import { bendOf } from './score-accidentals.mjs?v=d8381332';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (x, d = NaN) => { const n = typeof x === 'number' ? x : parseFloat(String(x).replace(',', '.')); return Number.isFinite(n) ? n : d; };

// ---------------------------------------------------------------- tempo
export const TEMPO_UNITS = [[4, 0, 'Quarter note'], [8, 0, 'Eighth note'], [4, 1, 'Dotted quarter'], [2, 0, 'Half note'], [2, 1, 'Dotted half'], [1, 0, 'Whole note'], [8, 1, 'Dotted eighth'], [16, 0, 'Sixteenth note']];
export const unitTicks = (d = 4, dt = 0) => WHOLE / d * (2 - 1 / (1 << dt));
export const toQuarterBpm = (n, d = 4, dt = 0) => n * unitTicks(d, dt) / TPQ;       // "n beats of unit d/dt per minute" -> quarter notes per minute
export const fromQuarterBpm = (q, d = 4, dt = 0) => q * TPQ / unitTicks(d, dt);
export const usPerQuarter = bpm => clamp(Math.round(60e6 / bpm), 1, 16777215);      // a MIDI tempo meta holds 24 bits: below 3.58 quarters/min it is clamped
// o: { bpm (in the chosen unit), d, dt, to (target bpm in the unit), len (ticks for the gradual change), txt }
export function makeTempo(o) {
  const d = o.d || 4, dt = o.dt || 0, b = num(o.bpm);
  if (!(b >= 0.1 && b <= 1000)) throw new Error('Tempo must be between 0.1 and 1000 beats per minute.');
  const e = { k: 'o', t: 'tempo', bpm: +toQuarterBpm(b, d, dt).toFixed(6), u: 1 };
  if (d !== 4) e.base = d; if (dt) e.bd = dt;
  const to = o.to === undefined || o.to === '' || o.to === null ? null : num(o.to);
  if (to !== null && o.len > 0) {
    if (!(to >= 0.1 && to <= 1000)) throw new Error('The target tempo must be between 0.1 and 1000.');
    if (!(o.len <= MAX_TEMPO_LEN)) throw new Error('The gradual tempo change is too long: use at most ' + MAX_TEMPO_LEN + ' ticks (' + TPQ + ' = one quarter note).');
    e.to = +toQuarterBpm(to, d, dt).toFixed(6); e.len = Math.round(o.len);
  }
  const txt = o.txt || (e.to ? (e.to > e.bpm ? 'accel.' : 'rit.') : '');
  if (txt) e.txt = txt;
  return e;
}
export const tempoLabel = e => { const d = e.base || 4, dt = e.bd || 0, f = x => String(+fromQuarterBpm(x, d, dt).toFixed(2)); return '= ' + f(e.bpm) + (e.to ? ' -> ' + f(e.to) : ''); };
// stepped tempo list for MIDI: [{t, bpm}] relative to the event position
export const MAX_TEMPO_LEN = TPQ * 4 * 1000, MAX_TEMPO_STEPS = 4096; // a gradual tempo change never allocates more than this many steps, whatever a file says
export function tempoSteps(e) {
  const out = [{ t: 0, bpm: e.bpm }];
  if (e.to > 0 && e.len > 0) { const n = Math.min(MAX_TEMPO_STEPS, Math.max(1, Math.ceil(e.len / (TPQ / 8)))); for (let k = 1; k <= n; k++) out.push({ t: Math.round(e.len * k / n), bpm: e.bpm + (e.to - e.bpm) * k / n }); }
  return out;
}

// ---------------------------------------------------------------- time signature
export const DENOMS = [1, 2, 4, 8, 16, 32, 64];
// o: { num (1..99) or add:[3,2,3], den, sym: '' | 'c' | 'cut' | 'none' }
export function makeTimeSig(o) {
  const den = +o.den || 4; if (!DENOMS.includes(den)) throw new Error('The lower number must be 1, 2, 4, 8, 16, 32 or 64.');
  let add = Array.isArray(o.add) && o.add.length > 1 ? o.add.map(Number) : null;
  const n = add ? add.reduce((a, b) => a + b, 0) : +o.num;
  if (add && add.some(x => !(x >= 1 && x <= 99 && Number.isInteger(x)))) throw new Error('Each added number must be a whole number from 1 to 99.');
  if (!(n >= 1 && n <= 99 && Number.isInteger(n))) throw new Error('The upper number must be a whole number from 1 to 99.');
  const e = { k: 'o', t: 'time', ts: [n, den], u: 1 };
  if (add) { e.tsa = add; e.tsd = 'add'; } else if (o.sym === 'c' && n === 4 && den === 4) e.tsd = 'c'; else if (o.sym === 'cut' && n === 2 && den === 2) e.tsd = 'cut'; else if (o.sym === 'none') e.tsd = 'none';
  return e;
}
// "3+2+3/8", "7/8", "C", "cut", "none"
export function parseTimeSig(s) {
  s = String(s).trim().toLowerCase();
  if (s === 'c' || s === 'common') return makeTimeSig({ num: 4, den: 4, sym: 'c' });
  if (s === 'cut' || s === 'c|' || s === 'alla breve') return makeTimeSig({ num: 2, den: 2, sym: 'cut' });
  if (s === 'none' || s === 'free') return makeTimeSig({ num: 4, den: 4, sym: 'none' });
  const m = /^([\d+\s]+)\/(\d+)$/.exec(s); if (!m) throw new Error('Type a time signature like 3/4, 6/8 or 3+2+3/8.');
  const parts = m[1].split('+').map(x => +x.trim());
  return makeTimeSig({ num: parts.reduce((a, b) => a + b, 0), add: parts.length > 1 ? parts : null, den: +m[2] });
}
export const timeLabel = e => e.tsd === 'c' ? 'C' : e.tsd === 'cut' ? 'cut' : e.tsd === 'none' ? 'no time signature' : (e.tsa ? e.tsa.join('+') : e.ts[0]) + '/' + e.ts[1];

// ---------------------------------------------------------------- key signature
export const STEP_NAMES = 'CDEFGAB';
// alters: 7 values (C D E F G A B) in quarter tones (-6..6, 2 = sharp, -1 = half flat) -> event. Stored as semitone halves in `ka` (older readers see -1, 1 ...).
export function makeKeyCustom(altersQ, o = {}) {
  if (!Array.isArray(altersQ) || altersQ.length !== 7 || altersQ.some(q => !Number.isInteger(q) || q < -6 || q > 6 || Math.abs(q) === 5)) throw new Error('A key signature needs one sign for each of the seven note names.');
  const ka = altersQ.map(q => q / 2), f = fifthsOf(ka), e = { k: 'o', t: 'key', ks: f === null ? 0 : f, u: 1 };
  if (f === null) e.ka = ka;
  if (o.cancel === false) e.cn = 0;
  return e;
}
export function makeKeyStd(fifths, o = {}) {
  if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) throw new Error('A standard key has 0 to 7 sharps or flats.');
  const e = { k: 'o', t: 'key', ks: fifths, u: 1 }; if (o.cancel === false) e.cn = 0; return e;
}
export function fifthsOf(ka) { for (let f = -7; f <= 7; f++) if (keyAlters(f).every((a, i) => a === ka[i])) return f; return null; }
export const keyQ = e => (e.ka || keyAlters(e.ks || 0)).map(a => Math.round(a * 2));
export const isStdKey = e => !e.ka;
export function keyLabel(e) {
  if (!e.ka) { const n = e.ks || 0; return n === 0 ? 'no sharps or flats' : Math.abs(n) + (n > 0 ? ' sharp' : ' flat') + (Math.abs(n) > 1 ? 's' : ''); }
  const nm = { 1: 'half sharp', 2: 'sharp', 3: '3/4 sharp', 4: 'double sharp', '-1': 'half flat', '-2': 'flat', '-3': '3/4 flat', '-4': 'double flat' };
  return keyQ(e).map((q, i) => q ? STEP_NAMES[i] + ' ' + (nm[q] || q) : '').filter(Boolean).join(', ') || 'no sharps or flats';
}

// ---------------------------------------------------------------- pitch bend
export const BEND_CENTER = 8192;
export const rawOfCents = bendOf;   // one cents -> 14-bit bend formula (score-accidentals.mjs, a leaf module the engraver also uses)
export const centsOfRaw = (r, rng = 2) => (r - BEND_CENTER) / BEND_CENTER * rng * 100;
// o: { cents | raw, range (semitones, 1..48), to (cents | raw like the start), len (ticks of the glide) }
export function makePitchBend(o) {
  const rng = o.range === undefined || o.range === '' || o.range === null ? 0 : num(o.range);
  if (rng && !(rng >= 1 && rng <= 48)) throw new Error('The bend range must be between 1 and 48 semitones.');
  const R = rng || 2, e = { k: 'o', t: 'pbend', u: 1 };
  const put = (v, isRaw, key, rkey) => {
    if (isRaw) { if (!(v >= 0 && v <= 16383)) throw new Error('A raw bend value is 0 to 16383 (8192 = no bend).'); e[rkey] = Math.round(v); }
    else { if (!(Math.abs(v) <= R * 100 + 1e-9)) throw new Error('This range allows bends of +-' + R * 100 + ' cents. Raise the bend range for more.'); e[key] = +v.toFixed(3); }
  };
  const raw = o.raw !== undefined && o.raw !== '' && o.raw !== null;
  if (raw) put(num(o.raw), true, 'c', 'r'); else put(num(o.cents, 0), false, 'c', 'r');
  if (rng) e.rng = rng;
  if (o.len > 0 && o.to !== undefined && o.to !== '' && o.to !== null) { put(num(o.to), raw, 'tc', 'tr'); e.len = Math.round(o.len); }
  return e;
}
export const bendRaw = e => e.r !== undefined ? e.r : rawOfCents(e.c || 0, e.rng || 2);
export const bendTargetRaw = e => e.tr !== undefined ? e.tr : e.tc !== undefined ? rawOfCents(e.tc, e.rng || 2) : null;
// "+50c", "-1.5 st", "raw 12000", "8192", "100"  -> opts for makePitchBend (a bare number is cents; 0..16383 words 'raw' mean the 14-bit value)
export function parseBendText(s) {
  s = String(s).trim().toLowerCase(); let m;
  if ((m = /^raw\s*(\d+)$/.exec(s)) || (m = /^(\d{4,5})$/.exec(s))) return { raw: +m[1] };
  if ((m = /^([+-]?[\d.,]+)\s*(c|cents?)?$/.exec(s))) return { cents: num(m[1]) };
  if ((m = /^([+-]?[\d.,]+)\s*(st|semitones?)$/.exec(s))) return { cents: num(m[1]) * 100 };
  throw new Error('Type a bend like +50c, -1.5 st, or raw 12000.');
}
export const bendLabel = e => 'bend ' + (e.r !== undefined ? 'raw ' + e.r : (e.c > 0 ? '+' : '') + +(e.c || 0).toFixed(1) + 'c') + (e.len ? ' ~> ' + (e.tr !== undefined ? 'raw ' + e.tr : (e.tc > 0 ? '+' : '') + +(e.tc || 0).toFixed(1) + 'c') : '');
// MIDI bytes. rpn range message pair + null RPN: used once before a bend whose range differs from the staff's current one.
export const rpnRange = (ch, st) => [[0xB0 | ch, 101, 0], [0xB0 | ch, 100, 0], [0xB0 | ch, 6, clamp(Math.floor(Math.round(st * 100) / 100), 0, 127)], [0xB0 | ch, 38, clamp(Math.round(st * 100) % 100, 0, 99)], [0xB0 | ch, 101, 127], [0xB0 | ch, 100, 127]];
export const bendBytes = (ch, raw) => { const x = clamp(Math.round(raw), 0, 16383); return [0xE0 | ch, x & 127, x >> 7]; };
// stream of [dt, raw] for a glide at <= 100 events per second at tempo `bpm` (quarters per minute)
export function bendStream(e, bpm = 120) {
  const a = bendRaw(e), b = bendTargetRaw(e), out = [[0, a]];
  if (b === null || !(e.len > 0)) return out;
  const step = Math.max(1, Math.ceil(bpm * TPQ / 60 / 100)), n = Math.max(1, Math.floor(e.len / step));
  for (let k = 1; k <= n; k++) out.push([Math.round(e.len * k / n), a + (b - a) * k / n]);
  return out;
}

// ---------------------------------------------------------------- barlines, voltas, navigation
export const USER_BARS = [['single', 'Single line'], ['double', 'Double line'], ['final', 'Final (thin + thick)'], ['repstart', 'Repeat start  |:'], ['repend', 'Repeat end  :|'], ['repboth', 'Repeat both  :|:']];
export function makeBarline(style = 'single', o = {}) {
  if (!USER_BARS.some(b => b[0] === style)) throw new Error('Unknown bar line type.');
  const e = { k: 'o', t: 'bar', style, u: 1 };
  if (style !== 'single') e.style = style; if (style === 'repend' || style === 'repboth') { const n = o.times === undefined ? 2 : Math.round(num(o.times)); if (!(n >= 2 && n <= 9)) throw new Error('A repeat plays 2 to 9 times.'); if (n !== 2) e.n = n; }
  if (o.all !== false) e.all = 1;
  return e;
}
// "1." "2." "1.-3." "1., 2." -> [numbers]; free text without digits -> []
export function voltaNums(txt) {
  const out = new Set(); const re = /(\d+)\s*\.?\s*(?:[-–]\s*(\d+))?/g; let m;
  while ((m = re.exec(String(txt || '')))) { const a = +m[1], b = m[2] ? +m[2] : a; if (b >= a && b - a < 64) for (let k = a; k <= b; k++) out.add(k); }
  return [...out].sort((x, y) => x - y);
}
export function makeVolta(o) {
  const len = Math.round(o.len); if (!(len > 0)) throw new Error('A volta bracket needs a length: drag across the notes it covers.');
  const e = { k: 'o', t: 'volta', len, txt: o.txt === undefined ? '1.' : String(o.txt), u: 1 };
  if (o.closed === false) e.endc = 1;
  return e;
}
export const NAV = [['dc', 'D.C.'], ['ds', 'D.S.'], ['dcalfine', 'D.C. al Fine'], ['dsalfine', 'D.S. al Fine'], ['dcalcoda', 'D.C. al Coda'], ['dsalcoda', 'D.S. al Coda'], ['tocoda', 'To Coda'], ['coda', 'Coda sign'], ['segno', 'Segno sign'], ['fine', 'Fine']];
export function makeNav(f, txt) {
  if (!NAV.some(n => n[0] === f)) throw new Error('Unknown navigation mark.');
  const e = { k: 'o', t: 'flow', f, u: 1 }; if (txt) e.txt = txt; return e;
}

// ---------------------------------------------------------------- dynamics: levels, reference table
export const DYN_NAMES = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
export const DYN_EXTRA = ['fp', 'sf', 'sfz', 'rfz'];
export const dynTable = hdr => Object.assign({}, DYN_VEL, hdr && hdr.dyn || {});
// name | 1..127 | "60%" -> {v, label} (v = MIDI velocity-like volume). Throws a friendly Error.
export function resolveLevel(x, table = DYN_VEL) {
  if (typeof x === 'number') { if (!(x >= 1 && x <= 127)) throw new Error('A volume is a number from 1 to 127.'); return { v: Math.round(x), label: String(Math.round(x)) }; }
  const s = String(x ?? '').trim().toLowerCase(); let m;
  if (table[s] !== undefined) return { v: table[s], label: s + ' (' + table[s] + ')' };
  if ((m = /^(\d+(?:[.,]\d+)?)\s*%$/.exec(s))) { const p = num(m[1]); if (!(p > 0 && p <= 100)) throw new Error('A percentage is 1% to 100%.'); const v = clamp(Math.round(p / 100 * 127), 1, 127); return { v, label: s + ' (' + v + ')' }; }
  if (/^\d+$/.test(s)) return resolveLevel(+s, table);
  throw new Error('Type a loudness like p, mf, fff, a number 1-127, or a percentage.');
}
// name of the louder / softer neighbour in the scale (steps >= 1)
export function stepDyn(name, steps, table = DYN_VEL) { const i = DYN_NAMES.indexOf(name); return DYN_NAMES[clamp((i < 0 ? 4 : i) + steps, 0, DYN_NAMES.length - 1)]; }
export function checkMonotone(table) { const bad = []; for (let i = 1; i < DYN_NAMES.length; i++) if (table[DYN_NAMES[i - 1]] > table[DYN_NAMES[i]]) bad.push(DYN_NAMES[i - 1] + ' is louder than ' + DYN_NAMES[i]); return bad; }
// hairpin level fields: o = {from, to} (anything resolveLevel accepts) -> {v0, v1, lf?, lt?} (names kept for display when given as names)
export function hairpinLevels(o, table) {
  const a = resolveLevel(o.from, table), b = resolveLevel(o.to, table), r = { v0: a.v, v1: b.v };
  if (typeof o.from === 'string' && table[String(o.from).toLowerCase()] !== undefined) r.lf = String(o.from).toLowerCase();   // lf / lt: the names the user typed (display only; `from`/`to` of a hairpin draw dynamic signs)
  if (typeof o.to === 'string' && table[String(o.to).toLowerCase()] !== undefined) r.lt = String(o.to).toLowerCase();
  return r;
}
export const levelsLabel = e => (e.lf || e.v0) + ' -> ' + (e.lt || e.v1);

// ---------------------------------------------------------------- generic helpers
export const isCtl = e => e && e.k === 'o' && (e.t === 'pbend' || (e.u === 1 && (e.t === 'tempo' || e.t === 'time' || e.t === 'key' || e.t === 'bar' || e.t === 'volta' || e.t === 'flow')));
export function describeCtl(e) {
  switch (e.t) {
    case 'tempo': return 'Tempo ' + tempoLabel(e) + (e.txt ? ' ' + e.txt : '');
    case 'time': return 'Time signature ' + timeLabel(e);
    case 'key': return 'Key signature: ' + keyLabel(e);
    case 'pbend': return 'Pitch ' + bendLabel(e) + (e.rng ? ' (range +-' + e.rng + ' semitones)' : '');
    case 'bar': return 'Bar line: ' + ((USER_BARS.find(b => b[0] === (e.style || 'single')) || [0, e.style])[1]) + (e.n ? ' x' + e.n : '');
    case 'volta': return 'Volta "' + (e.txt || '') + '"' + (e.endc ? ' (open end)' : '');
    case 'flow': return 'Navigation: ' + ((NAV.find(n => n[0] === e.f) || [0, e.f])[1]) + (e.txt ? ' "' + e.txt + '"' : '');
    case 'hairpin': return (e.dir === '<' ? 'Crescendo' : 'Diminuendo') + (e.v0 ? ' ' + levelsLabel(e) : '');
    default: return e.t;
  }
}
// index in a voice at which a control placed at `tick` goes (before the first note/rest that starts at or after tick; after zero-length objects already there)
export function indexAtTick(voice, tick) {
  let t = 0, i = 0;
  for (; i < voice.length; i++) { const l = evTicks(voice[i]); if (t >= tick && l > 0) return i; if (t + l > tick && l > 0) return t === tick ? i : i + 1 > voice.length ? voice.length : i; t += l; }
  return voice.length;
}
// nearest event boundary (tick) of a voice to `tick` (used to snap controls so that no note is split)
export function snapTick(voice, tick) {
  let t = 0, best = 0, bd = Math.abs(tick);
  for (const e of voice) { const l = evTicks(e); if (l > 0) { t += l; const d = Math.abs(t - tick); if (d < bd) { bd = d; best = t; } } }
  return best;
}

// ---------------------------------------------------------------- planner: repeats / voltas / navigation at time positions
// Marks: {pos, kind: 'rs' | 're' | 'v' | 'nav', f, times, nums, b}. Time is in absolute ticks from the start of the score.
const PRI = { re: 0, fine: 1, tocoda: 1, dc: 2, ds: 2, rs: 3, v: 4, coda: 5, segno: 5 };
const navClass = f => /^dc/.test(f) ? 'dc' : /^ds/.test(f) ? 'ds' : f;
// walk the measures once; return {marks, total, starts}. legacy:true also reads the measure-level fields (rs, bar, rep, end, fl, fl2) and non-user flow events.
export function collectMarks(measures, o = {}) {
  const marks = [], seen = new Set(); let ts = [4, 4], T = 0; const starts = [];
  const add = m => { const key = m.kind + '|' + m.pos + '|' + (m.f || '') + '|' + (m.b || ''); if (seen.has(key)) return; seen.add(key); marks.push(m); };
  let vg = null;                                                       // consecutive measures with the same `end` form one legacy volta
  const flushV = () => { if (vg) { add({ kind: 'v', pos: vg.a, b: vg.b, nums: vg.nums }); vg = null; } };
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i]; if (m.ts) ts = m.ts; const len = measureLen(m, ts), A = T, B = T + len; starts.push(A);
    if (o.legacy !== false) {
      if (m.rs) add({ kind: 'rs', pos: A });
      if (m.bar === 'repend' || m.bar === 'repboth') { add({ kind: 're', pos: B, times: m.rep || 2 }); if (m.bar === 'repboth') add({ kind: 'rs', pos: B }); }
      if (m.end) { const key = m.end.join(); if (vg && vg.key === key && vg.b === A) vg.b = B; else { flushV(); vg = { a: A, b: B, key, nums: m.end.slice() }; } } else flushV();
      for (const f of m.fl || []) add({ kind: navClass(f), f, pos: A });
      for (const f of m.fl2 || []) add({ kind: navClass(f), f, pos: B });
    }
    for (const sv of m.v || []) for (const voice of sv) { let t = 0; for (const e of voice) {
      if (e.k === 'o') {
        const user = e.u === 1;
        if (e.t === 'bar' && user && (e.style === 'repstart' || e.style === 'repend' || e.style === 'repboth')) {
          if (e.style === 'repend' || e.style === 'repboth') add({ kind: 're', pos: A + t, times: e.n || 2 });
          if (e.style === 'repstart' || e.style === 'repboth') add({ kind: 'rs', pos: A + t });
        } else if (e.t === 'volta' && user && e.len > 0) add({ kind: 'v', pos: A + t, b: A + t + e.len, nums: voltaNums(e.txt) });
        else if (e.t === 'flow' && (user || o.legacy !== false)) add({ kind: navClass(e.f), f: e.f, pos: user ? A + t : B });
      }
      t += evTicks(e);
    } }
    T = B;
  }
  flushV();
  return { marks, total: T, starts };
}
export const hasUserPlan = measures => { for (const m of measures) for (const sv of m.v || []) for (const v of sv) for (const e of v) if (e.k === 'o' && e.u === 1 && (e.t === 'volta' || e.t === 'flow' || (e.t === 'bar' && /^rep/.test(e.style || '')))) return true; return false; };

// -> { segs: [{a, b}] (ticks, in playing order), errors: [friendly strings] }
export function planSegments(marks, total, o = {}) {
  const M = marks.slice().sort((x, y) => x.pos - y.pos || (PRI[x.kind] ?? 9) - (PRI[y.kind] ?? 9));
  const errors = [], segs = [], limit = o.limit || total * 64 + 1e6; let played = 0;
  const emit = (a, b) => { if (b > a) { const l = segs[segs.length - 1]; if (l && l.b === a) l.b = b; else segs.push({ a, b }); played += b - a; } };
  const lower = pos => { let j = M.findIndex(x => x.pos >= pos); return j < 0 ? M.length : j; };
  let i = 0, segStart = 0, pass = 1, maxPass = 1, lastStart = 0, jumped = false, jmark = null, repsOn = true, chainEnd = null, guard = 0;
  const cnt = new Map(), done = new Set(), err = t => { if (!errors.includes(t)) errors.push(t); };
  while (true) {
    if (++guard > 400000 || played > limit) { err('This score is too long or too tangled to play in full; playback was cut short.'); break; }
    const m = M[i]; if (!m) { emit(segStart, total); break; }
    if (chainEnd !== null && m.pos >= chainEnd && !(m.kind === 'v' && m.pos === chainEnd)) { pass = jumped && !repsOn ? pass : 1; chainEnd = null; }
    if (m.kind === 'rs') { if (repsOn) lastStart = m.pos; i++; continue; }
    if (m.kind === 're') {
      if (!repsOn) { i++; continue; }
      const times = m.times || 2, c = (cnt.get(m) || 0) + 1;
      if (c < times) { cnt.set(m, c); pass = c + 1; if (pass > maxPass) maxPass = pass; emit(segStart, m.pos); segStart = lastStart; i = lower(lastStart); }
      else { cnt.delete(m); lastStart = m.pos; if (!M.some(x => x.kind === 'v' && x.pos === m.pos)) pass = 1; i++; }
      continue;
    }
    if (m.kind === 'v') {
      if (m.nums.length && !m.nums.includes(pass)) { emit(segStart, m.pos); segStart = m.b; i = M.findIndex((x, j) => j > i && (x.pos > m.b || (x.pos === m.b && x.kind !== 're'))); if (i < 0) i = M.length; }
      else { chainEnd = m.b; i++; }
      continue;
    }
    if (m.kind === 'dc' || m.kind === 'ds') {
      if (done.has(m)) { if (jumped && jmark === m && !/al/.test(m.f)) { emit(segStart, m.pos); return fin(); } i++; continue; }
      done.add(m); if (jumped) { i++; continue; }
      const name = m.kind === 'dc' ? 'D.C.' : 'D.S.', alF = /alfine/.test(m.f), alC = /alcoda/.test(m.f);
      let target = 0;
      if (m.kind === 'ds') { const sg = M.filter(x => x.kind === 'segno' && x.pos <= m.pos).pop(); if (!sg) { err('D.S. has no Segno before it, so it is ignored.'); i++; continue; } target = sg.pos; }
      if (alF && !M.some(x => x.kind === 'fine' && x.pos >= target && x.pos < m.pos + (1e12))) { err(name + ' al Fine needs a Fine sign, so it is ignored.'); i++; continue; }
      if (alC) {
        const tc = M.find(x => x.kind === 'tocoda' && x.pos >= target); const cd = tc && M.find(x => x.kind === 'coda' && x.pos >= tc.pos);
        if (!tc) { err(name + ' al Coda needs a To Coda sign, so it is ignored.'); i++; continue; }
        if (!cd) { err('There is no Coda sign after To Coda, so ' + name + ' al Coda is ignored.'); i++; continue; }
      }
      emit(segStart, m.pos); jumped = true; jmark = m; repsOn = !!o.repeatsOnJump; pass = repsOn ? 1 : maxPass; if (repsOn) cnt.clear(); lastStart = target; segStart = target; i = lower(target); chainEnd = null;
      continue;
    }
    if (m.kind === 'fine') { if (jumped && /alfine/.test(jmark.f)) { emit(segStart, m.pos); return fin(); } i++; continue; }
    if (m.kind === 'tocoda') {
      if (jumped && /alcoda/.test(jmark.f) && !done.has(m)) { done.add(m); const cd = M.find(x => x.kind === 'coda' && x.pos >= m.pos); emit(segStart, m.pos); if (cd) { segStart = cd.pos; i = M.indexOf(cd) + 1; } else { i = M.length; segStart = total; } continue; }
      i++; continue;
    }
    i++;
  }
  return fin();
  function fin() { return { segs, errors }; }
}
// whole-score plan from measures. opts: {repeatsOnJump}
export function planScore(measures, o = {}) { const { marks, total } = collectMarks(measures, o); const r = planSegments(marks, total, o); r.total = total; return r; }

// Split measures at the segment boundaries so that playback can start and stop inside a measure.
// -> { pm: playback measures (originals where nothing is cut), orig: original index per pm entry, order: pm indices in playing order, errors }
export function playbackFromPlan(measures, plan) {
  const { starts } = collectMarks(measures, { legacy: false });
  const total = plan.total ?? 0, cuts = new Set(); for (const s of plan.segs) { cuts.add(s.a); cuts.add(s.b); }
  const pm = [], orig = [], pa = [], pb = []; let ts = [4, 4];
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i]; if (m.ts) ts = m.ts; const A = starts[i], len = measureLen(m, ts), B = A + len;
    const inner = [...cuts].filter(c => c > A && c < B).sort((x, y) => x - y);
    if (!inner.length) { pm.push(m); orig.push(i); pa.push(A); pb.push(B); continue; }
    const edges = [A, ...inner, B];
    for (let k = 0; k + 1 < edges.length; k++) {
      const a = edges[k] - A, b = edges[k + 1] - A, first = k === 0, piece = { m: m.m ?? i, v: [], pick: 1 };
      if (first) for (const key of Object.keys(m)) if (key !== 'v' && key !== 'pick') piece[key] = cloneJSON(m[key]);
      m.v.forEach((sv, si) => piece.v.push(sv.map((voice, vi) => {
        const out = []; let pos = 0, tot = 0;
        for (const e of voice) { const l = evTicks(e); if (pos >= a && pos < b) { out.push(e); tot += l; } pos += l; }
        if (si === 0 && vi === 0 && tot < b - a) for (const r of splitLength(b - a - tot, a + tot)) out.push({ k: 'r', d: r.d, dt: r.dt });
        return out;
      })));
      pm.push(piece); orig.push(i); pa.push(A + a); pb.push(A + b);
    }
  }
  // running tempo (quarter notes per minute) in the linear order, so that a jump target starts at the right speed
  let tmp = 120;
  for (let j = 0; j < pm.length; j++) {
    const m = pm[j]; if (m.tmp) tmp = m.tmp; const start = tmp;
    for (const sv of m.v) for (const voice of sv) for (const e of voice) if (e.k === 'o' && e.t === 'tempo' && e.bpm > 0) tmp = e.to > 0 && e.len > 0 ? e.to : e.bpm;
    if (!m.tmp || m.tmp !== start) { pm[j] = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { tmp: start }); }
  }
  const byStart = new Map(); pa.forEach((a, j) => { if (!byStart.has(a)) byStart.set(a, j); });
  const order = [];
  for (const s of plan.segs) { let j = byStart.get(s.a); if (j === undefined) continue; while (j < pm.length && pb[j] <= s.b) { order.push(j); j++; } }
  void total;
  return { pm, orig, order, errors: plan.errors || [] };
}
// one call for exporters: null when the score has no user playback marks (use the old expandJumps path)
export function userPlayback(measures, hdr = {}, o = {}) {
  if (!hasUserPlan(measures)) return null;
  const plan = planScore(measures, { repeatsOnJump: !!(hdr && hdr.rj) || !!o.repeatsOnJump });
  return playbackFromPlan(measures, plan);
}

// ---------------------------------------------------------------- engraving helpers
// widths (staff spaces) of a key mark drawn in the middle of a staff: naturals that cancel the old key + the new signs
export function keyMarkCounts(e, prevAlters) {
  const na = e.ka || keyAlters(e.ks || 0), oa = prevAlters || [0, 0, 0, 0, 0, 0, 0];
  let nat = 0; if (e.cn !== 0) for (let i = 0; i < 7; i++) if (oa[i] && (!na[i] || Math.sign(na[i]) !== Math.sign(oa[i]))) nat++;
  return { nat, add: na.filter(Boolean).length };
}
export const keyMarkWidth = (e, prev) => { const c = keyMarkCounts(e, prev); return (c.nat + c.add) * 1.3 + 0.8; };
// text drawn for user control marks (small, above the staff)
export const ctlText = e => e.t === 'pbend' ? bendLabel(e) : '';

// ---------------------------------------------------------------- headless insertion (mcp.js, tests): same rules as the editor, on plain measure arrays
// Insert control event `ev` into measures[mi] staff si voice 0 at `tick` (snapped to a note boundary). Returns the voice index.
export function insertControlAt(measures, ev, mi, si, tick = 0) {
  const voice = measures[mi].v[si][0]; const i = indexAtTick(voice, snapTick(voice, tick)); voice.splice(i, 0, cloneJSON(ev)); return i;
}
// Make a time / key signature the attribute of measure mi and let the later keyframes (every 64th measure) follow. Returns the indexes of measures changed.
export function setMeasureAttr(measures, mi, ev) {
  const keys = ev.t === 'time' ? ['ts', 'tsd', 'tsa'] : ['ks', 'ka'], touched = [mi], vals = ev.t === 'time' ? { ts: ev.ts.slice(), tsd: ev.tsd, tsa: ev.tsa && ev.tsa.slice() } : { ks: ev.ks, ka: ev.ka && ev.ka.slice() };
  const put = m => { for (const k of keys) { if (vals[k] === undefined) delete m[k]; else m[k] = cloneJSON(vals[k]); } };
  put(measures[mi]);
  for (let j = mi + 1; j < measures.length; j++) {
    const m = measures[j];
    if (!m.kf) { if (ev.t === 'time' ? m.ts : m.ks != null) break; continue; }
    put(m); touched.push(j);
  }
  return touched;
}
