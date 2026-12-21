// HMP score chord recognition (pure analysis, no DOM, no dependencies). MIT.
// It only READS a score: nothing here ever changes a file or adds chord symbols. See FEATURES.md (chord suggestion).
//   recognizeChord(pitches, opts)    -> ranked chord candidates for the notes that sound together
//   notesAt / notesOfRefs            -> the sounding notes at one point / of a selection (written -> sounding pitch)
//   createScanner / analyseWindow    -> streaming scan: chord per beat or bar, merged into segments (O(1) memory)
import { parsePitch, midiOf, evTicks, measureLen, beatTicks, keyAlters, STEPS } from './score-model.mjs?v=220';
import { qaOf } from './score-accidentals.mjs?v=220';

export const NAME_STYLES = ['standard', 'jazz', 'roman', 'nashville'];
const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const MIX = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const mod12 = n => ((n % 12) + 12) % 12;

// Note name of a pitch class for a key signature (fifths): scale notes of the key use the key's own spelling, others sharps (sharp keys / C) or flats.
export function spellPc(pc, fifths = 0) {
  pc = mod12(pc); const alt = keyAlters(fifths | 0);
  for (let s = 0; s < 7; s++) if (mod12(STEP_SEMI[s] + alt[s]) === pc) return STEPS[s] + (alt[s] > 0 ? '#' : alt[s] < 0 ? 'b' : '');
  const f = fifths | 0; return (f >= 3 ? SHARPS : f <= -2 ? FLATS : MIX)[pc];
}
export const tonicOf = (fifths = 0, minor = false) => mod12(7 * (fifths | 0) + (minor ? 9 : 0));

// [id, standard suffix, jazz suffix, intervals, flags]  flags: m = minor-like (lower-case Roman numeral), d = dominant, k = kind (t triad, s seventh, o other)
const T = (id, std, jz, iv, fl = '') => ({ id, std, jz, iv, minor: fl.includes('m'), dom: fl.includes('d'), kind: fl.includes('s') ? 's' : fl.includes('t') ? 't' : 'o' });
export const TEMPLATES = [
  T('maj', '', '', [0, 4, 7], 't'), T('min', 'm', '-', [0, 3, 7], 'tm'), T('dim', 'dim', '°', [0, 3, 6], 'tm'), T('aug', 'aug', '+', [0, 4, 8], 't'),
  T('sus2', 'sus2', 'sus2', [0, 2, 7]), T('sus4', 'sus4', 'sus4', [0, 5, 7]), T('5', '5', '5', [0, 7]),
  T('maj7', 'maj7', 'Δ7', [0, 4, 7, 11], 's'), T('m7', 'm7', '-7', [0, 3, 7, 10], 'sm'), T('7', '7', '7', [0, 4, 7, 10], 'sd'), T('dim7', 'dim7', '°7', [0, 3, 6, 9], 'sm'),
  T('m7b5', 'm7b5', 'ø7', [0, 3, 6, 10], 'sm'), T('mmaj7', 'mMaj7', '-Δ7', [0, 3, 7, 11], 'sm'), T('7sus4', '7sus4', '7sus4', [0, 5, 7, 10], 'd'),
  T('maj7#5', 'maj7#5', 'Δ7#5', [0, 4, 8, 11]), T('7#5', '7#5', '7#5', [0, 4, 8, 10], 'd'), T('7b5', '7b5', '7b5', [0, 4, 6, 10], 'd'),
  T('6', '6', '6', [0, 4, 7, 9]), T('m6', 'm6', '-6', [0, 3, 7, 9], 'm'), T('add9', 'add9', 'add9', [0, 2, 4, 7]), T('madd9', 'm add9', '-add9', [0, 2, 3, 7], 'm'), T('69', '6/9', '6/9', [0, 2, 4, 7, 9]),
  T('9', '9', '9', [0, 2, 4, 7, 10], 'd'), T('maj9', 'maj9', 'Δ9', [0, 2, 4, 7, 11]), T('m9', 'm9', '-9', [0, 2, 3, 7, 10], 'm'),
  T('11', '11', '11', [0, 2, 4, 5, 7, 10], 'd'), T('m11', 'm11', '-11', [0, 2, 3, 5, 7, 10], 'm'), T('13', '13', '13', [0, 2, 4, 7, 9, 10], 'd'), T('maj13', 'maj13', 'Δ13', [0, 2, 4, 7, 9, 11]), T('m13', 'm13', '-13', [0, 2, 3, 7, 9, 10], 'm'),
  T('7b9', '7b9', '7b9', [0, 1, 4, 7, 10], 'd'), T('7#9', '7#9', '7#9', [0, 3, 4, 7, 10], 'd'), T('7#11', '7#11', '7#11', [0, 4, 6, 7, 10], 'd'), T('7b13', '7b13', '7b13', [0, 4, 7, 8, 10], 'd'), T('maj7#11', 'maj7#11', 'Δ7#11', [0, 4, 6, 7, 11]),
];
const RN_X = { dim: '°', dim7: '°7', 'm7b5': 'ø7', aug: '+' };
const W_IV = { 0: 2, 1: 1.5, 2: 1.5, 3: 3, 4: 3, 5: 1.5, 6: 2, 7: 1, 8: 2, 9: 2.5, 10: 2.5, 11: 2.5 };
const weightOf = (t, iv) => (t.id.startsWith('sus') || t.id === '7sus4') && (iv === 2 || iv === 5) ? 3 : (iv === 9 && !['6', 'm6', '69', '13', 'm13', 'maj13', 'dim7'].includes(t.id) ? 1.5 : (t.iv.length > 4 && (iv === 9 || iv === 5 || iv === 2) ? 1.2 : W_IV[iv]));
const NEED5 = new Set(['6', 'm6', '69', 'add9', 'madd9']), NOROOT_OK = new Set(['7', 'maj7', 'm7', '9', 'm9', 'maj9', '13', '7b9', '7#9']);
for (const t of TEMPLATES) { t.fifthMiss = NEED5.has(t.id) ? 2.5 / 1 : t.id === '7sus4' ? 1 : t.id.startsWith('sus') ? 1.2 : 0.3; t.noRootOk = NOROOT_OK.has(t.id); t.w = t.iv.map(i => t.id === 'm7b5' && i === 6 ? 1.5 : weightOf(t, i)); t.total = t.w.reduce((a, b) => a + b, 0); }

// ---- naming
const RN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'], NS = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];
const qualSuffix = (t, style) => style === 'jazz' ? t.jz : t.std;
const romanSuffix = t => RN_X[t.std] ?? (t.minor ? t.std.replace(/^m(?!aj)/i, '').replace(/^ /, '') : t.std);
function romanOf(root, t, bass, tonic) {
  const d = mod12(root - tonic); let r = RN[d]; if (t.minor) r = r.toLowerCase();
  let s = r + romanSuffix(t), b = mod12(bass - root);
  if (bass !== root) {
    const k = t.iv.indexOf(b), fig = t.kind === 't' ? { 1: '6', 2: '64' }[k] : t.kind === 's' ? { 1: '65', 2: '43', 3: '42' }[k] : undefined;
    if (fig && t.kind === 't') s = r + romanSuffix(t) + fig; else if (fig) s = r + romanSuffix(t).replace(/7$/, '') + fig; else s += '/' + RN[mod12(bass - tonic)].replace(/^b/, '♭').replace(/^#/, '♯');
  }
  return s;
}
function funcOf(root, t, tonic, fifths, minor) {
  const d = mod12(root - tonic), of = ' of ' + spellPc(tonic, fifths) + (minor ? 'm' : '');
  if (t.dom && d !== 7) { const tg = mod12(root + 5 - tonic), nm = { 2: 'ii', 4: 'iii', 5: 'IV', 7: 'V', 9: 'vi' }[tg]; if (nm && tg !== 0) return 'V' + romanSuffix(t).replace(/^$/, '') + '/' + nm + of; }
  return RN[d].replace(/^b/, '♭').replace(/^#/, '♯') === RN[d] && !t.minor ? romanOf(root, t, root, tonic) + of : romanOf(root, t, root, tonic) + of;
}
const sup = s => s.replace(/^\d+/, d => d.replace(/\d/g, c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c]));
export function chordName(root, t, bass, style, fifths = 0, opts = {}) {
  const sp = opts.spell || (pc => spellPc(pc, fifths)), tonic = opts.tonic ?? tonicOf(fifths, opts.minor);
  if (style === 'roman') return romanOf(root, t, bass, tonic);
  if (style === 'nashville') return NS[mod12(root - tonic)] + sup(qualSuffix(t, 'standard')) + (bass !== root ? '/' + NS[mod12(bass - tonic)] : '');
  return sp(root) + qualSuffix(t, style) + (bass !== root ? '/' + sp(bass) : '');
}

// ---- recognition
// pitches: MIDI numbers, or { m: midi (nearest semitone), w?: weight (0..1, e.g. share of the time it sounds), micro?: true quarter tone, name?: written note name }
export function recognizeChord(pitches, opts = {}) {
  const fifths = opts.fifths | 0, style = NAME_STYLES.includes(opts.style) ? opts.style : 'standard', maxC = opts.max || 3;
  const byM = new Map(); let micro = false;
  for (const p of pitches || []) {
    const o = typeof p === 'number' ? { m: p } : p; if (!o || !Number.isFinite(o.m)) continue;
    const w = o.w === undefined ? 1 : o.w; if (w <= 0) continue; if (o.micro) micro = true;
    const c = byM.get(o.m); if (c) { c.w += w; if (!c.name && o.name) c.name = o.name; } else byM.set(o.m, { m: o.m, w, name: o.name });
  }
  const list = [...byM.values()].sort((a, b) => a.m - b.m);
  if (!list.length) return { empty: true, message: 'No notes here', candidates: [], notes: [], noteText: '' };
  const spell = new Map(); for (const n of list) if (n.name && !spell.has(mod12(n.m))) spell.set(mod12(n.m), n.name.replace(/\d+$/, ''));
  const sp = pc => spell.get(pc) ?? spellPc(pc, fifths);
  const notes = list.map(n => spell.get(mod12(n.m)) ?? spellPc(n.m, fifths)), seen = new Set(), notesU = notes.filter(n => !seen.has(n) && seen.add(n));
  const maxW = Math.max(...list.map(n => n.w)), P = new Float64Array(12); for (const n of list) P[mod12(n.m)] += n.w / maxW;
  const pcs = []; for (let i = 0; i < 12; i++) if (P[i] > 0) pcs.push(i);
  const bassNote = list.find(n => n.w >= 0.3 * maxW) || list[0], bass = mod12(bassNote.m);
  const base = { empty: false, notes: notesU, noteText: notesU.join(' '), microtonal: micro, approx: micro, bass: sp(bass) };
  const tonic = opts.tonic ?? tonicOf(fifths, opts.minor), nameOpts = { spell: sp, tonic, minor: opts.minor };
  if (pcs.length === 1) {
    const n = sp(pcs[0]); return { ...base, single: true, name: n, candidates: [{ name: n, root: n, quality: 'note', score: 0, confidence: 0.3, level: 'low', label: 'Single note ' + n }], confidence: 0.3, level: 'low', message: 'Only one note (' + n + ')' };
  }
  const total = pcs.reduce((a, p) => a + P[p], 0), cands = [];
  for (const t of TEMPLATES) for (let r = 0; r < 12; r++) {
    let matched = 0, miss = 0, tone = 0, missN = 0, hasRoot = P[r] > 0; const inT = new Set();
    for (let k = 0; k < t.iv.length; k++) {
      const pc = (r + t.iv[k]) % 12, wt = t.w[k], p = Math.min(1, P[pc]); inT.add(pc);
      matched += wt * p; tone += wt * p; if (p < 0.5 && t.iv[k] !== 7 && t.iv[k] !== 0) missN++; miss += wt * (1 - p) * (t.iv[k] === 7 ? t.fifthMiss : t.iv[k] === 0 ? 1 : 0.8);
    }
    if (!hasRoot && (!t.noRootOk || pcs.length < 3)) continue;
    let extra = 0, expl = 0; for (const pc of pcs) if (inT.has(pc)) expl += P[pc]; else extra += 1.6 * P[pc];
    if (matched < 0.45 * t.total || expl < 0.5 * total) continue;
    let bb = 0; if (bass === r) bb = 1; else { const k = t.iv.indexOf(mod12(bass - r)); if (k >= 0) bb = t.iv[k] === 7 ? 0.25 : t.iv[k] === 3 || t.iv[k] === 4 ? 0.3 : 0.1; }
    const score = matched - miss - extra + bb - 0.25 * Math.max(0, t.iv.length - 3) - (hasRoot ? 0 : 0.2) + (t.id === '5' && pcs.length === 2 ? 1 : 0);
    cands.push({ t, r, score, missN, cover: expl / total, comp: tone / t.total, noRoot: !hasRoot });
  }
  cands.sort((a, b) => b.score - a.score || a.t.iv.length - b.t.iv.length);
  const out = [], names = new Set();
  for (const c of cands) {
    if (out.length && c.missN) continue; // alternatives must not invent notes that are not there (only the fifth may be left out)
    let name = chordName(c.r, c.t, bass, style, fifths, nameOpts); if (c.noRoot) name += ' (no root)';
    if (names.has(name)) continue; names.add(name);
    const o = { name, root: sp(c.r), quality: c.t.id, bass: sp(bass), score: +c.score.toFixed(3), _c: c };
    out.push(o); if (out.length >= maxC) break;
  }
  if (!out.length) { return { ...base, name: notesU.join(' '), unclear: true, candidates: [{ name: notesU.join(' '), root: '', quality: 'unclear', score: 0, confidence: 0.1, level: 'low' }], confidence: 0.1, level: 'low', message: 'No clear chord' }; }
  const best = out[0], gap = out.length > 1 ? Math.max(0, best.score - out[1].score) / Math.max(1, best.score) : 1;
  const conf = c => { const x = c._c, g = c === best ? gap : 0.3; let v = (0.6 * x.cover + 0.4 * x.comp) * (0.7 + 0.3 * Math.min(1, g * 3)); if (pcs.length < 3) v = Math.min(v, 0.6); if (micro) v = Math.min(v, 0.75); return +Math.max(0, Math.min(1, v)).toFixed(2); };
  const lvl = v => v >= 0.8 ? 'high' : v >= 0.55 ? 'medium' : 'low';
  for (const o of out) { const x = o._c; o.confidence = conf(o); o.level = lvl(o.confidence); o.noRoot = x.noRoot; o.roman = romanOf(x.r, x.t, bass, tonic); o.nashville = NS[mod12(x.r - tonic)] + x.t.std + (bass !== x.r ? '/' + NS[mod12(bass - tonic)] : ''); delete o._c; }
  const r = { ...base, name: best.name, candidates: out, confidence: best.confidence, level: best.level };
  if (opts.withFunction) { const x = cands[0]; r.function = funcOf(x.r, x.t, tonic, fifths, !!opts.minor); }
  return r;
}

// ---- reading sounding notes from the score (written -> sounding pitch)
const isPerc = s => !!s && (s.kind === 'perc' || s.kind === 'chordchart' || s.clef === 'p');
// Notes of event e on a staff with transposition `trans` semitones. Skips muted (hid 2), play-muted, cue and grace notes. Pushes { m, micro, name }.
export function eventNotes(e, trans, out, w = 1) {
  if (!e || (e.k !== 'n' && e.k !== 'c') || e.gr || e.hid === 2 || e.cue || (e.ply && e.ply.mute)) return out;
  const ps = e.k === 'n' ? [e.p] : e.p;
  for (let k = 0; k < ps.length; k++) {
    if (e.k === 'c' && e.nd && e.nd[k] && (e.nd[k].mute || e.nd[k].cue)) continue;
    const p = parsePitch(ps[k]), q = qaOf(e, k), nat = midiOf(p) - p.alter, micro = (q & 1) !== 0, m = nat + Math.trunc(q / 2) + trans;
    out.push({ m, w, micro, name: trans === 0 && !micro ? ps[k] : undefined });
  }
  return out;
}
// Running context while moving through measures: key, time signature and the transposition of every staff.
export function newCtx(staves, o = {}) { return { fifths: o.fifths | 0, ts: o.ts ? o.ts.slice() : [4, 4], trans: staves.map((s, i) => (o.trans && o.trans[i] !== undefined) ? o.trans[i] : (s.trans | 0)), staves }; }
export function advanceCtx(ctx, m) {
  if (m.ts) ctx.ts = m.ts; if (m.ks != null) ctx.fifths = m.ks;
  if (m.ps) for (const k in m.ps) if (m.ps[k] && m.ps[k].trans !== undefined) ctx.trans[+k] = m.ps[k].trans | 0;
  return ctx;
}
// Notes of measure m that sound in [t0, t1) (ticks from the measure start), weighted by the share of that span they sound.
export function notesAt(m, ctx, t0, t1 = t0 + 1) {
  const acc = []; const span = Math.max(1, t1 - t0);
  (m.v || []).forEach((sv, si) => {
    if (isPerc(ctx.staves[si])) return;
    for (const v of sv) { let t = 0; for (const e of v) { const d = evTicks(e); if (d > 0 && (e.k === 'n' || e.k === 'c')) { const a = Math.max(t, t0), b = Math.min(t + d, t1); if (b > a) eventNotes(e, ctx.trans[si] | 0, acc, (b - a) / span); } t += d; if (t >= t1) break; } }
  });
  return acc;
}
// Notes of a list of events refs [{ e, trans }] (a selection).
export function notesOfEvents(list) { const acc = []; for (const x of list) eventNotes(x.e, x.trans | 0, acc, 1); return acc; }
// Cursor position -> tick in the voice (the note just before the cursor counts as "at the cursor")
export function cursorTick(voice, i) {
  const prev = voice[i - 1]; let t = 0; const upto = prev && (prev.k === 'n' || prev.k === 'c') && evTicks(prev) > 0 ? i - 1 : i;
  for (let k = 0; k < Math.min(upto, voice.length); k++) t += evTicks(voice[k]); return t;
}

// ---- streaming scan
function grainTicks(grain, ts, len) { const bt = beatTicks(ts); return grain === 'bar' ? len : grain === 'half' ? Math.min(len, bt * 2) : (Number.isFinite(+grain) && +grain > 0) ? +grain : bt; }
export function createScanner(staves, o = {}) {
  const ctx = newCtx(staves, o), style = o.style || 'standard', grain = o.grain || 'beat', minor = !!o.minor;
  let open = null, beats = 0;
  const finish = () => { const s = open; open = null; return s; };
  function unit(m, t0, t1, idx) {
    const r = recognizeChord(notesAt(m, ctx, t0, t1), { fifths: ctx.fifths, style, minor, max: o.max || 3 });
    const name = r.empty ? null : r.name;
    return { r, name, idx };
  }
  const api = {
    ctx,
    skip(m) { advanceCtx(ctx, m); },
    // analyse one measure; returns the segments that were completed by it
    push(m) {
      advanceCtx(ctx, m); const out = [], len = measureLen(m, ctx.ts), g = Math.max(1, grainTicks(grain, ctx.ts, len)), bt = beatTicks(ctx.ts);
      for (let t0 = 0, b = 0; t0 < len; t0 += g, b++) {
        const t1 = Math.min(len, t0 + g), u = unit(m, t0, t1, b); beats += (t1 - t0) / bt;
        if (open && open.name === u.name) { open.m1 = m.m; open.t1 = t1; open.len += t1 - t0; open.beats += (t1 - t0) / bt; continue; }
        if (open) out.push(finish());
        const r = u.r; open = { m0: m.m, t0, m1: m.m, t1, len: t1 - t0, beat: +(t0 / bt + 1).toFixed(2), beats: (t1 - t0) / bt, name: u.name, notes: r.noteText || '', confidence: r.empty ? 0 : r.confidence, level: r.empty ? 'none' : r.level, alt: r.candidates ? r.candidates.slice(1).map(c => c.name) : [], roman: r.candidates && r.candidates[0] ? r.candidates[0].roman : undefined, fifths: ctx.fifths };
      }
      return out;
    },
    flush() { return open ? [finish()] : []; },
    get beats() { return beats; },
  };
  return api;
}
// Scan an iterable of measures (array or generator). opts.scanner continues an earlier chunk (then the open segment is kept unless opts.final).
// opts.maxBeats stops after that many beats (at a measure end); the result tells how many measures were used (`used`) and whether all were (`done`).
export function analyseWindow(measures, opts = {}) {
  const own = !opts.scanner, sc = opts.scanner || createScanner(opts.staves || [], opts), segs = []; let used = 0, done = true, b0 = sc.beats;
  for (const m of measures) {
    if (opts.maxBeats && sc.beats - b0 >= opts.maxBeats) { done = false; break; }
    if (opts.skipBefore !== undefined && m.m < opts.skipBefore) sc.skip(m); else segs.push(...sc.push(m));
    used++;
  }
  if (own || opts.final) segs.push(...sc.flush());
  return { segments: segs, used, done, next: done ? null : used };
}
