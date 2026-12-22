// Playback extras for the score player and the MIDI export: metronome, count-in, loop range, speed, swing, humanize, fermata factor,
// tempo words (rit. / accel. / a tempo), dynamic words (cresc. / dim.), glissando, pedal / instrument-change switches, and the
// "Playback" settings popup. MIT, no dependencies. Settings live in localStorage ('hmp.score.playback'), they are a user preference
// and never change the score file. With every option at its default nothing here touches the output, so old scores export identically.
// Hooks: score-midi.mjs calls applyPlayback() on its options and installPlaybackExt() on the exporter class; score-play.mjs reads
// loop / speed; score-panel-ctl.mjs mounts the button.
import { dialogKeys, shut } from './score-dialog-keys.mjs';
import { TPQ, WHOLE, measureLen, evTicks, parsePitch, midiOf } from './score-model.mjs?v=ea6c3712';
import { usPerQuarter, rpnRange, bendBytes } from './score-controls.mjs?v=132fbd1f';

export const KEY = 'hmp.score.playback';
export const DEFAULTS = Object.freeze({
  metro: 0, metroVol: 90, metroSound: 'wood',      // click while playing, click velocity, sound
  countIn: 0, countInExport: 0,                    // bars (0-2) of clicks before the music; also put them into an exported file
  loop: 0, loopFrom: 1, loopTo: 1,                 // repeat measures loopFrom..loopTo while playing
  speed: 100,                                      // percent, 50..200 (tempo only, pitch never changes)
  swing: 50, swingUnit: 0,                         // 50 = straight .. 75 (percent of the pair given to the first note); unit 0 = 8ths and 16ths, 8, 16
  human: 0, humanVel: 0,                           // percent 0..100 of timing / velocity looseness (seeded: same result every time)
  fermata: 1, fermataFactor: 2,                    // hold the note, how many times longer
  tempoWords: 0, ritAmount: 25, ritBars: 1,        // rit. / accel. / a tempo as stepped tempo events
  dynWords: 0,                                     // cresc. / dim. words become volume ramps
  ornaments: 1, gliss: 0, pedal: 1, instr: 1,      // switches (ornaments, pitch-bend glissando, sustain pedal, mid-staff sound changes)
  graceTicks: 60,                                  // length of one grace note in 1/960 of a quarter (stored settings keep this unit; scaled by K = TPQ / 960 when applied)
  trillSpeed: 8, trillUpper: 0, arpSpread: 0,       // trill notes per quarter, start on the upper note, arpeggio spread in ms (0 = automatic)
  bendDepth: 3,                                    // semitones of a fall / doit / scoop / plop
  graceApp: 1, graceBefore: 0,                     // appoggiatura takes half the main note (0 = short like an acciaccatura); 1 = grace notes sound before the beat
});
export const SOUNDS = { wood: [76, 77, 'Wood block'], stick: [37, 37, 'Side stick'], claves: [75, 75, 'Claves'], cow: [56, 56, 'Cowbell'], hat: [42, 42, 'Closed hi-hat'] };
const RANGE = { metroVol: [1, 127], countIn: [0, 2], loopFrom: [1, 1e7], loopTo: [1, 1e7], speed: [50, 200], swing: [50, 75], human: [0, 100], humanVel: [0, 100], fermataFactor: [1, 4], ritAmount: [5, 60], ritBars: [1, 4], graceTicks: [10, 240], trillSpeed: [4, 16], arpSpread: [0, 200], bendDepth: [1, 12] };
export function normalize(s) {
  const o = { ...DEFAULTS }; s = s && typeof s === 'object' ? s : {};
  for (const k in DEFAULTS) {
    const d = DEFAULTS[k], v = s[k]; if (v === undefined || v === null) continue;
    if (k === 'metroSound') o[k] = SOUNDS[v] ? v : d;
    else if (k === 'swingUnit') o[k] = v === 8 || v === 16 ? v : 0;
    else if (typeof d === 'number') { const n = +v; if (!Number.isFinite(n)) continue; const r = RANGE[k]; o[k] = r ? Math.max(r[0], Math.min(r[1], Math.round(n * 100) / 100)) : (n ? 1 : 0); }
  }
  if (o.loopTo < o.loopFrom) o.loopTo = o.loopFrom;
  return o;
}
export function load() { try { return normalize(JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null')); } catch { return { ...DEFAULTS }; } }
export function save(s) { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(normalize(s))); } catch { /* storage may be blocked */ } }
export const settings = () => load();

// loop range for a play that starts at measure `from` of a score with `count` measures -> {a, b} (0-based, inclusive) or null
export function loopRange(s, count, from) {
  if (!s.loop || !count) return null;
  const a = Math.min(count - 1, s.loopFrom - 1), b = Math.min(count - 1, s.loopTo - 1);
  return from <= b ? { a, b } : null;
}

// Turns the settings into exporter options. playback:true (the player) also enables metronome / count-in / speed.
// Anything the score or the caller already decided is kept. Returns { hdr, opts }; with all defaults the same objects come back.
export function applyPlayback(hdr, opts) {
  if (opts.pbOff) return { hdr, opts };
  // A score file means the same thing everywhere: only the player (playback:true) or an explicit pbPrefs:true (export dialog: 'include my playback options') read the user's saved prefs; every other export (Save as MIDI, MCP, audio/page export) uses the fixed defaults.
  const s = normalize(opts.pbSettings !== undefined ? opts.pbSettings : (opts.playback || opts.pbPrefs) ? load() : DEFAULTS); let h = hdr || {}; const o = { ...opts }; let used = false;
  const set = (k, v) => { if (o[k] === undefined) { o[k] = v; used = true; } };
  if (s.swing > 50 && !h.swing) { h = { ...h, swing: s.swing / 100 }; used = true; if (s.swingUnit) set('swingUnit', s.swingUnit); }
  if ((s.human > 0 || s.humanVel > 0) && !h.human) { h = { ...h, human: { t: Math.round(s.human * 0.6), v: Math.round(s.humanVel * 0.2) } }; used = true; }
  if (!s.fermata) set('fermata', false); else if (s.fermataFactor !== 2) set('fermataFactor', s.fermataFactor);
  if (!s.ornaments) set('orn', false);
  if (!s.pedal) set('pedal', false);
  if (!s.instr) set('noInstr', true);
  if (s.gliss) set('gliss', true);
  if (s.graceTicks !== 60) set('graceTicks', s.graceTicks * K);
  if (s.trillSpeed !== 8) set('trillTicks', Math.round(TPQ / s.trillSpeed)); if (s.trillUpper) set('trillUpper', 1); if (s.arpSpread) set('arpTicks', Math.round(s.arpSpread * 1.92 * K));
  if (s.bendDepth !== 3) set('bendDepth', s.bendDepth);
  if (!s.graceApp) set('graceApp', 0); if (s.graceBefore) set('graceBefore', 1);
  if (s.tempoWords) set('tempoWords', { amount: s.ritAmount / 100, bars: s.ritBars });
  if (s.dynWords) set('dynWords', true);
  const play = !!opts.playback, bars = play ? (opts.pbChain ? 0 : s.countIn) : (s.countInExport ? s.countIn : 0);
  if (play && s.speed !== 100) set('speed', s.speed / 100);
  if ((play && s.metro) || bars) { const [hi, lo] = SOUNDS[s.metroSound]; set('click', { on: play && s.metro ? 1 : 0, vol: s.metroVol, hi, lo }); }
  if (bars) set('countBars', bars);
  return used ? { hdr: h, opts: o } : { hdr, opts };
}

// ---------------------------------------------------------------- exporter hooks
const K = TPQ / 960;   // tick constants of this file are written for 960 per quarter
const CLICK_LEN = 60 * K;
const beatOf = ts => { const [n, d] = ts, u = WHOLE / d; return d >= 8 && n > 3 && n % 3 === 0 ? 3 * u : u; };   // 6/8, 9/8, 12/8 click on the dotted quarter
function clicks(ex, T, len, ts, c, ctl) {
  const b = beatOf(ts); let k = 0;
  for (let t = 0; t < len; t += b, k++) {
    const note = k === 0 ? c.hi : c.lo, vel = Math.max(1, Math.min(127, k === 0 ? c.vol : Math.round(c.vol * 0.7)));
    ex.cond.add(T + t, 2, [0x99, note, vel]); ex.cond.add(T + t + CLICK_LEN, 0, [0x89, note, 0]);
  }
  void ctl;
}
const RIT = /^\s*(rit(ard(ando)?)?|rall(entando)?|ritenuto|accel(erando)?)\.?\s*$/i, ACCEL = /^\s*accel/i, ATEMPO = /^\s*(a tempo|tempo primo|tempo i)\.?\s*$/i;
const CRESC = /^\s*cresc(endo)?\.?\s*$/i, DIM = /^\s*(dim(inuendo)?|decresc(endo)?)\.?\s*$/i;

export function installPlaybackExt(Cls) {
  const P = Cls.prototype, oMeasure = P.measure, oObject = P.object, oOrn = P.orn, oTempo = P.emitTempo, oReset = P.resetOutput;
  P.measure = function (m, st, idx) {
    const o = this.opts;
    if (o.click && !this.dry) {
      if (o.countBars && this.played === 0 && this.T === 0) {   // count-in: whole bars of clicks, the music starts after them
        const ts = st.ts, bar = ts[0] * WHOLE / ts[1], bpm = st.tmp * (o.speed || 1), n = o.countBars;
        this.start();
        this.cond.add(0, 0.5, [0xFF, 0x51, 3, usPerQuarter(bpm) >> 16 & 255, usPerQuarter(bpm) >> 8 & 255, usPerQuarter(bpm) & 255]);
        this.cond.add(0, 0.5, [0xFF, 0x58, 4, ts[0], Math.round(Math.log2(ts[1])), 24, 8]); this.lastTs = ts.slice();
        for (let k = 0; k < n; k++) clicks(this, k * bar, bar, ts, { ...o.click, vol: Math.max(o.click.vol, 70) });
        this.T = n * bar; this.lastBpmEff = bpm; this.lastTickT = 0; this.sec = 0; this.countSec = n * bar * 60 / (bpm * TPQ);
      }
      if (o.click.on) clicks(this, this.T, measureLen(m, st.ts), st.ts, o.click);
    }
    return oMeasure.call(this, m, st, idx);
  };
  P.resetOutput = function () { this.pbRit = null; return oReset.call(this); };
  P.orn = function (...a) {
    if (this.opts.orn === false) return null;
    const ar = a[0]; if (ar.length && !this.dry && !a[9]) for (const g of ar) if (g === 'fall' || g === 'doit' || g === 'scoop' || g === 'plop') { this.pbJazz(g, a[3], a[4], a[6], a[1] !== undefined ? a[2] : 0, a[5]); break; }
    return oOrn.apply(this, a);
  };
  // fall / doit / scoop / plop as pitch-bend gestures on the staff's channel; the bend is back at the centre when the note ends. a: on, len are measure-relative, T absolute
  P.pbJazz = function (g, on, len, s, nn, T) {
    const S = this.S[s], ch = S.ps.ch & 15, tk = this.trk[s]; if (!tk || S.perc || !(len > 1)) return;
    const depth = this.opts.bendDepth || 3, rng = Math.max(2, depth), so = S.off | 0, at = (t, v) => tk.add(T + so + t, 1, bendBytes(ch, Math.max(0, Math.min(16383, Math.round(v))))), per = 8191 / rng;
    if (rng !== (S.bendRng || 2)) { for (const b of rpnRange(ch, rng)) tk.add(T + so + on, 1, b); S.bendRng = rng; }
    const steps = 6;
    if (g === 'fall' || g === 'doit') { const t0 = on + Math.floor(len * 0.5), sgn = g === 'fall' ? -1 : 1; for (let k = 1; k <= steps; k++) at(t0 + Math.round((len - 1 - (t0 - on)) * k / steps), 8192 + sgn * depth * per * k / steps); }
    else { const span = Math.max(1, Math.floor(len * (g === 'scoop' ? 0.25 : 0.2))), sgn = g === 'scoop' ? -1 : 1; at(on, 8192 + sgn * depth * per); for (let k = 1; k <= steps; k++) at(on + Math.round(span * k / steps), 8192 + sgn * depth * per * (1 - k / steps)); }
    at(on + len, 8192);
  };
  P.object = function (e, s, T, pos, cap, tl, voice, i, emit, setDyn, ferm, len) {
    const o = this.opts, t = e.t;
    if (o.pedal === false && (t === 'pedal' || t === 'pedalpt')) return pos;
    if (o.noInstr && t === 'instr') return pos;
    const r = oObject.call(this, e, s, T, pos, cap, tl, voice, i, emit, setDyn, ferm, len);
    if ((t === 'text' || t === 'expr') && e.txt && (o.tempoWords || o.dynWords)) this.pbWord(String(e.txt), s, T, pos, tl, voice, i, len);
    else if (t === 'gliss' && o.gliss) this.pbGliss(e, s, pos, voice, i, emit);
    return r;
  };
  P.pbWord = function (txt, s, T, pos, tl, voice, i, len) {
    const o = this.opts, S = this.S[s], tw = o.tempoWords;
    if (tw) {
      if (RIT.test(txt)) { const b0 = tl[tl.length - 1].bpm, b1 = b0 * (ACCEL.test(txt) ? 1 + tw.amount : 1 - tw.amount); this.pbPre = b0; this.pbRit = { t0: T + pos, t1: T + pos + len * tw.bars, b0, b1, cur: b0 }; return; }
      if (ATEMPO.test(txt)) { this.pbRit = null; if (this.pbPre > 0) tl.push({ t: pos, bpm: this.pbPre, pb: true }); return; }
    }
    if (o.dynWords && (CRESC.test(txt) || DIM.test(txt)) && !(S.ramp && S.ramp.t1 > T + pos)) this.startRamp(s, T + pos, CRESC.test(txt) ? '<' : '>', voice, i, len - pos, T, 0);
  };
  // glissando between this note and the next one of the voice as a pitch bend over the first note's length
  P.pbGliss = function (e, s, pos, voice, i, emit) {
    const S = this.S[s], ch = S.ps.ch & 15, ns = []; for (let j = i + 1; j < voice.length && ns.length < 2; j++) { const x = voice[j]; if ((x.k === 'n' || x.k === 'c') && !x.gr) ns.push(x); }
    if (ns.length < 2 || S.perc) return;
    const pm = x => midiOf(parsePitch(x.k === 'n' ? x.p : x.p[0])), d = pm(ns[1]) - pm(ns[0]); if (!d || Math.abs(d) > 24) return;
    const D = e.len > 0 ? e.len : evTicks(ns[0]), want = Math.max(2, Math.abs(d)), n = Math.max(2, Math.min(24, Math.ceil(D / (60 * K))));
    if (want !== (S.bendRng || 2)) { for (const b of rpnRange(ch, want)) emit(pos, 1, b); S.bendRng = want; }
    for (let k = 1; k <= n; k++) emit(pos + Math.round(D * k / n) - (k === n ? 1 : 0), 1, bendBytes(ch, 8192 + 8191 * (d * k / n) / want));
    emit(pos + D, 1, bendBytes(ch, 8192));
  };
  // rit. / accel. continuation: stepped tempo events across the measures the change covers
  P.emitTempo = function (T, tl, ferm, len, idx) {
    const R = this.pbRit;
    if (R) {
      if (tl.slice(1).some(x => !x.pb) || (T > R.t0 && Math.abs(tl[0].bpm - R.cur) > 1e-9)) this.pbRit = null;
      else {
        const span = Math.max(1, R.t1 - R.t0), n = Math.max(1, Math.ceil(span / (240 * K)));
        for (let k = 1; k <= n; k++) { const t0 = R.t0 + Math.round(span * (k - 1) / n); if (t0 < T || t0 >= T + len) continue; R.cur = R.b0 + (R.b1 - R.b0) * k / n; tl.push({ t: t0 - T, bpm: R.cur, pb: true }); }
      }
    }
    const r = oTempo.call(this, T, tl, ferm, len, idx), R2 = this.pbRit;
    if (R2 && R2.t1 <= T + len) { this.base = R2.b1; this.pbRit = null; }
    return r;
  };
}

// ---------------------------------------------------------------- settings popup
const CSS = '.pbx{border:1px solid #888;border-radius:6px;padding:10px 14px;max-width:480px;font:13px sans-serif}.pbx h2{margin:0 0 6px;font-size:16px}.pbx h3{margin:10px 0 2px;font-size:13px;border-bottom:1px solid #ccc}.pbx label{display:flex;gap:8px;align-items:center;margin:3px 0}.pbx label>span{flex:1}.pbx input[type=range]{width:140px}.pbx output{width:44px;text-align:right}.pbx .bar{display:flex;gap:8px;margin-top:10px;justify-content:flex-end}.pbx small{color:#666}';
const ROWS = [
  ['h', 'Metronome and count-in'],
  ['c', 'metro', 'Click while playing'], ['r', 'metroVol', 'Click volume', 1, 127, 1, ''], ['s', 'metroSound', 'Click sound', Object.entries(SOUNDS).map(([k, v]) => [k, v[2]])],
  ['r', 'countIn', 'Count-in bars before the music (0 = none)', 0, 2, 1, ''], ['c', 'countInExport', 'Also put the count-in into exported MIDI files'],
  ['h', 'Speed and loop'],
  ['r', 'speed', 'Speed (pitch stays the same)', 50, 200, 5, '%'],
  ['c', 'loop', 'Repeat a range of measures while playing'], ['n', 'loopFrom', 'First measure of the loop'], ['n', 'loopTo', 'Last measure of the loop'], ['b', 'sel', 'Use the selected measures for the loop'],
  ['h', 'Feel'],
  ['r', 'swing', 'Swing (50 = straight)', 50, 75, 1, '%'], ['s', 'swingUnit', 'Swing applies to', [[0, 'Eighths and sixteenths'], [8, 'Eighths only'], [16, 'Sixteenths only']]],
  ['r', 'human', 'Humanize timing', 0, 100, 1, '%'], ['r', 'humanVel', 'Humanize loudness', 0, 100, 1, '%'],
  ['h', 'Expression'],
  ['c', 'fermata', 'Hold fermatas'], ['r', 'fermataFactor', 'Fermata length (times longer)', 1, 4, 0.25, 'x'],
  ['c', 'tempoWords', 'Follow rit., accel. and a tempo words'], ['r', 'ritAmount', 'How much rit. / accel. changes the tempo', 5, 60, 5, '%'], ['r', 'ritBars', 'Over how many measures', 1, 4, 1, ''],
  ['c', 'dynWords', 'Follow cresc. and dim. words'],
  ['c', 'ornaments', 'Play trills, mordents, turns and tremolos'], ['c', 'gliss', 'Play glissandos (pitch bend)'], ['c', 'pedal', 'Play sustain pedal'], ['c', 'instr', 'Play sound changes inside a staff'],
  ['h', 'Ornaments and grace notes'],
  ['r', 'trillSpeed', 'Trill speed (notes per quarter note)', 4, 16, 1, ''], ['s', 'trillUpper', 'A trill starts on', [[0, 'The written note'], [1, 'The upper note']]],
  ['r', 'arpSpread', 'Arpeggio spread (ms between notes, 0 = automatic, at 120 bpm)', 0, 200, 5, ' ms'],
  ['r', 'bendDepth', 'Fall / doit / scoop / plop depth (semitones)', 1, 12, 1, ''],
  ['r', 'graceTicks', 'Grace note length (1/960 of a quarter note)', 10, 240, 10, ''],
  ['s', 'graceApp', 'Appoggiatura (unslashed grace note) plays', [[1, 'Half as long as its main note'], [0, 'As short as a slashed one']]],
  ['s', 'graceBefore', 'Grace notes sound', [[0, 'On the beat, stealing time from the main note'], [1, 'Just before the beat']]],
];
// X: { ed?: () => editor, say? } ; opens a modal dialog, changes are saved at once
export function openPlaybackDialog(X = {}) {
  let cur = load(); const d = document.createElement('dialog'); d.className = 'pbx'; const st = document.createElement('style'); st.textContent = CSS; d.append(st);
  const h = document.createElement('h2'); h.textContent = 'Playback'; d.append(h);
  const note = document.createElement('small'); note.textContent = 'Swing, humanize, fermata, ornaments and tempo words are also used when you export MIDI. Metronome, loop and speed only affect playing.'; d.append(note);
  const ctl = {}, set = (k, v) => { cur = normalize({ ...cur, [k]: v }); save(cur); refresh(); };
  const refresh = () => { for (const k in ctl) { const c = ctl[k]; if (c.type === 'checkbox') c.checked = !!cur[k]; else c.value = cur[k]; if (c.out) c.out.textContent = cur[k] + (c.unit || ''); } };
  for (const r of ROWS) {
    if (r[0] === 'h') { const e = document.createElement('h3'); e.textContent = r[1]; d.append(e); continue; }
    const lab = document.createElement('label'); const sp = document.createElement('span'); sp.textContent = r[2]; lab.append(sp);
    if (r[0] === 'b') { const b = document.createElement('button'); b.textContent = 'Use selection'; b.onclick = () => { const ed = X.ed?.(); let ms = []; try { ms = (ed?.selected?.() || []).map(x => x[0]).filter(Number.isFinite); } catch { /* no selection */ } if (!ms.length && ed?.cur) ms = [ed.cur.m]; if (!ms.length) { X.say?.('Select some measures first.'); return; } cur = normalize({ ...cur, loop: 1, loopFrom: Math.min(...ms) + 1, loopTo: Math.max(...ms) + 1 }); save(cur); refresh(); }; lab.append(b); d.append(lab); continue; }
    const k = r[1]; let el;
    if (r[0] === 'c') { el = document.createElement('input'); el.type = 'checkbox'; el.onchange = () => set(k, el.checked ? 1 : 0); }
    else if (r[0] === 's') { el = document.createElement('select'); for (const [v, n] of r[3]) { const o = document.createElement('option'); o.value = String(v); o.textContent = n; el.append(o); } el.onchange = () => set(k, isNaN(+el.value) ? el.value : +el.value); }
    else if (r[0] === 'n') { el = document.createElement('input'); el.type = 'number'; el.min = 1; el.onchange = () => set(k, +el.value); }
    else { el = document.createElement('input'); el.type = 'range'; el.min = r[3]; el.max = r[4]; el.step = r[5]; const out = document.createElement('output'); el.unit = r[6]; el.out = out; el.oninput = () => set(k, +el.value); lab.append(el, out); ctl[k] = el; d.append(lab); continue; }
    el.dataset.k = k; ctl[k] = el; lab.append(el); d.append(lab);
  }
  const bar = document.createElement('div'); bar.className = 'bar';
  const rs = document.createElement('button'); rs.textContent = 'Reset to defaults'; rs.onclick = () => { cur = { ...DEFAULTS }; save(cur); refresh(); };
  const cl = document.createElement('button'); cl.textContent = 'Close'; cl.onclick = () => shut(d);
  bar.append(rs, cl); d.append(bar); refresh();
  d.addEventListener('cancel', e => { e.preventDefault(); shut(d); });   // Esc closes it, never leave old ones in the page, focus back on the staff
  (X.host || document.body).append(d); dialogKeys(d, { ok: cl, canvas: X.canvas?.() }); d.showModal(); (d.querySelector('input:not([type=checkbox]),select') || cl).focus(); return d;
}
// adds a "Playback…" button next to the Play button of the panel toolbar
export function mountPlaybackButton(X) {
  const play = X.$?.('se-play'); if (!play || X.$('se-playback')) return;
  const b = document.createElement('button'); b.id = 'se-playback'; b.textContent = 'Playback…'; b.title = 'Metronome, count-in, loop, speed, swing, humanize and more';
  b.onclick = () => openPlaybackDialog(X); play.parentNode.insertBefore(b, X.$('se-stop')?.nextSibling || null);
}
