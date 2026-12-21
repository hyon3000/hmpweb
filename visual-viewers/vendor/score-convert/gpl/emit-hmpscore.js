// SPDX-License-Identifier: GPL-3.0-or-later
// Neutral items -> .hmpscore lines (line-oriented JSON; see visual-viewers/score/FORMAT.md for the schema this file targets).
// Self-contained on purpose: it does not import any file from outside this folder.
import { WHOLE, TPQ } from './common.js';
import { nwcHash } from './nwctxt.js';

export { TPQ };
export const BLOCK = 64, FORMAT_VERSION = 2;
const ALT = ['bb', 'b', '', '#', 'x'];
const TYPE_D = { whole: 1, half: 2, quarter: 4, eighth: 8, '16th': 16, '32nd': 32, '64th': 64, '128th': 128, '256th': 256, '512th': 512, '1024th': 1024, breve: 0.5, long: 0.25, maxima: 0.125 };
const AR = { staccato: 'stac', staccatissimo: 'stacc', accent: 'acc', tenuto: 'ten', marcato: 'marc', 'detached-legato': 'portato', fermata: 'fer', trill: 'trill', 'trill-mark': 'trill', mordent: 'mord', 'inverted-mordent': 'mord-inv', turn: 'turn', 'inverted-turn': 'turn-inv', 'delayed-turn': 'turn', tremolo: 'trem1', 'breath-mark': 'breath', caesura: 'caesura', arpeggiate: 'arp', 'non-arpeggiate': 'nonarp', 'up-bow': 'upbow', 'down-bow': 'downbow', 'open-string': 'open', stopped: 'stopped', 'snap-pizzicato': 'snap', harmonic: 'harm', plop: 'plop', doit: 'doit', falloff: 'fall', scoop: 'scoop', 'soft-accent': 'acc', 'strong-accent': 'marc', 'tremolo-1': 'trem1', 'tremolo-2': 'trem2', 'tremolo-3': 'trem3', 'tremolo-4': 'trem4', 'tremolo-5': 'trem5', 'stress': 'stress', 'unstress': 'unstress', 'spiccato': 'stacc', 'schleifer': 'trill', 'tap': 'tap', 'heel': 'heel', 'toe': 'toe', 'thumb-position': 'thumb', glissando: 'gliss', slide: 'slide-up' };
const AR_IDS = new Set(Object.values(AR));
export const mapArt = a => AR[a] || (AR_IDS.has(a) ? a : null);
const clefBaseChar = c => !c ? 'g' : c.sign === 'F' ? 'f' : c.sign === 'C' ? (c.line === 4 ? 't' : 'c') : c.sign === 'percussion' ? 'p' : c.sign === 'TAB' ? 'tab' : 'g';
// a full-bar rest (drawn centred) must last exactly the bar: in NWC files a bar shorter than 4/4 holds a whole rest that the bar grid must not stretch to 4 quarters
const fullRest = cap => { if (cap) for (const d of [1, 2, 4, 8, 16, 32]) for (const dt of [0, 1, 2]) if (Math.round(WHOLE / d * (2 - 1 / (1 << dt))) === cap) { const r = { k: 'r', d, full: 1 }; if (dt) r.dt = dt; return r; } return { k: 'r', d: 1, full: 1 }; };
const clefChar = c => { const b = clefBaseChar(c); if (!c || !c.oct || b === 'p' || b === 'tab') return b; const o = c.oct > 0 ? '+' : '-'; return b + o + (Math.abs(c.oct) >= 2 ? '15' : '8'); };

const TK = TPQ / 960;   // the table below is in 960-per-quarter ticks
const VALUES = [[3840, 1, 0], [2880, 2, 1], [1920, 2, 0], [1440, 4, 1], [960, 4, 0], [720, 8, 1], [480, 8, 0], [360, 16, 1], [240, 16, 0], [180, 32, 1], [120, 32, 0], [90, 64, 1], [60, 64, 0]].map(([t, d, dt]) => [t * TK, d, dt]);
function splitLength(ticks, pos, beat = TPQ) {
  const out = [];
  while (ticks >= 60 * TK) {
    let pick = null;
    for (const [t, d, dt] of VALUES) {
      if (t > ticks) continue;
      const base = dt ? t * 2 / 3 : t;
      if (pos % Math.min(base, beat) !== 0) continue;
      pick = [t, d, dt]; break;
    }
    if (!pick) pick = [60 * TK, 64, 0];
    out.push({ d: pick[1], dt: pick[2] }); ticks -= pick[0]; pos += pick[0];
  }
  return out;
}
const evTicks = e => {
  if (e.gr || e.k === 'x' || e.k === 'o') return 0;
  let t = WHOLE / (e.d || 4); t = t * (2 - 1 / (1 << (e.dt || 0)));
  if (e.tp) t = t * e.tp[1] / e.tp[0];
  return Math.round(t);
};
const pitchStr = p => p.step + ALT[p.alt + 2] + p.oct;

export function headerLines(info, staves, nMeasures) {
  const lines = [];
  const hdr = { hmpscore: FORMAT_VERSION, title: info.title || '', composer: info.composer || '', tpq: TPQ, block: BLOCK, measures: nMeasures, staves: staves.length, app: 'HMP Web' };
  if (info.lyricist) hdr.lyricist = info.lyricist;
  if (info.copyright) hdr.copyright = info.copyright;
  if (info.x) Object.assign(hdr, info.x);
  if (hdr.page) hdr.page = Object.assign({ size: 'a4', orient: 'p' }, hdr.page);
  lines.push(JSON.stringify(hdr));
  let melodic = 0;
  staves.forEach((s, i) => {
    const perc = clefBaseChar(s.clef) === 'p';
    let ch = perc ? 9 : melodic++;
    if (!perc && ch >= 9) ch++;
    ch = Math.min(15, ch);
    const rec = { staff: i, name: s.name || 'Staff ' + (i + 1), clef: clefChar(s.clef), prog: s.patch | 0, ch, trans: s.transpose | 0, vol: 100, pan: 64 };
    if (s.brace) rec.brace = 1;
    if (perc) rec.kind = 'perc'; else if (clefBaseChar(s.clef) === 'tab') rec.kind = 'tab';
    if (s.x) for (const k in s.x) if (s.x[k] !== undefined) rec[k] = s.x[k];
    if (rec.vol > 127) rec.vol = 127;
    if (rec.nwc) { const { nwc, ...rest } = rec; rec.nwc = { ...nwc, h: nwcHash(JSON.parse(JSON.stringify(rest))) }; }
    lines.push(JSON.stringify(rec));
  });
  return lines;
}


// Build the voices of one staff-measure from neutral events (which carry absolute `at` ticks).
function buildVoices(m, cap, n) {
  const byVoice = new Map();
  for (const e of m.events) {
    if (e.k === 'dyn' || e.k === 'text' || e.k === 'o') continue;
    const v = e.voice || 1;
    if (!byVoice.has(v)) byVoice.set(v, []);
    byVoice.get(v).push(e);
  }
  const marks = m.events.filter(e => e.k === 'dyn' || e.k === 'text' || e.k === 'o');
  const lanes = []; // each lane: {end, evs}
  for (const key of [...byVoice.keys()].sort((a, b) => a - b)) {
    const evs = byVoice.get(key).slice().sort((a, b) => a.at - b.at);
    let lane = { end: 0, evs: [], key };
    lanes.push(lane);
    for (const e of evs) {
      if (e.at < lane.end && !e.grace) { // overlap inside one voice: move to an extra lane
        let alt = lanes.find(l => l.key === key + 0.5 && l.end <= e.at);
        if (!alt) { alt = { end: 0, evs: [], key: key + 0.5 }; lanes.push(alt); }
        alt.evs.push(e); alt.end = e.at + e.dur; continue;
      }
      lane.evs.push(e); lane.end = Math.max(lane.end, e.at + e.dur);
    }
  }
  if (!lanes.length) lanes.push({ end: 0, evs: [], key: 1 });
  lanes.sort((a, b) => a.key - b.key);
  const out = [];
  let maxEnd = 0;
  for (const l of lanes.slice(0, 8)) {
    const seq = []; let cur = 0;
    const beat = TPQ;
    const restTo = to => { for (const r of splitLength(to - cur, cur, beat)) { const e = { k: 'r', d: r.d }; if (r.dt) e.dt = 1; seq.push(e); } cur = to; };
    for (const e of l.evs) {
      if (e.at > cur && !e.grace) restTo(e.at);
      seq.push(mapEvent(e));
      if (!e.grace) cur = Math.max(cur, e.at + e.dur);
    }
    maxEnd = Math.max(maxEnd, cur);
    out.push({ seq, end: cur, lane: l });
  }
  const lane0 = out[0];
  // pad the first voice to the measure capacity (a whole-measure rest if nothing at all)
  if (!lane0.seq.length || lane0.seq.every(e => e.k === 'r')) {
    if (!lane0.seq.length || (lane0.end >= cap && !(m.nw && !(lane0.seq.length === 1 && lane0.seq[0].d === 1 && !lane0.seq[0].dt)))) { lane0.seq.length = 0; lane0.seq.push(fullRest(m.nw ? cap : 0)); lane0.end = cap; }
  }
  if (lane0.end < cap && !(n === 0 && lane0.end > 0)) {
    for (const r of splitLength(cap - lane0.end, lane0.end, TPQ)) { const e = { k: 'r', d: r.d }; if (r.dt) e.dt = 1; if (m.nw) e.np = 1; lane0.seq.push(e); }
    lane0.end = cap;
  }
  if (m.nw && m.nw.em) for (const e of lane0.seq) if (e.k === 'r' && e.full) e.np = 1;   // a bar without any note or rest has no length in NWC: pad for the bar grid only
  // dynamics and texts: attach to the event at (or after) their position in the first voice
  if (marks.length) {
    const pos = []; let c = 0;
    for (const e of lane0.seq) { pos.push(c); c += evTicks(e); }
    for (const mk of marks) {
      if (mk.k === 'dyn') {
        let i = pos.findIndex((p, k) => p >= mk.at && lane0.seq[k].k !== 'r' && lane0.seq[k].k !== 'o' && lane0.seq[k].k !== 'x' && !lane0.seq[k].gr); if (i < 0) i = pos.findIndex(p => p >= mk.at);
        if (i >= 0 && !lane0.seq[i].dyn) { lane0.seq[i].dyn = mk.v; if (mk.x) Object.assign(lane0.seq[i], mk.x); }
        else { let j = pos.findIndex(p => p >= mk.at); if (j < 0) j = lane0.seq.length; lane0.seq.splice(j, 0, { k: 'o', t: 'dyn', v: mk.v, ...(mk.x || {}) }); pos.splice(j, 0, mk.at); }
      } else if (mk.k === 'text') {
        let i = pos.findIndex(p => p >= mk.at); if (i < 0) i = lane0.seq.length;
        const x = mk.x || {}; const ev = { k: 'x', txt: mk.v, pos: x.y < 0 ? 'b' : 'a' };
        for (const k in x) if (x[k] !== undefined && k !== 'y') ev[k] = x[k]; if (x.y !== undefined && x.y !== 0) ev.y = x.y;
        lane0.seq.splice(i, 0, ev); pos.splice(i, 0, mk.at);
      } else if (mk.k === 'o') {
        let i = pos.findIndex(p => p >= mk.at); if (i < 0) i = lane0.seq.length;
        lane0.seq.splice(i, 0, { k: 'o', ...mk.o, ...(mk.o.t === 'clef' && mk.o.c && typeof mk.o.c === 'object' ? { c: clefChar(mk.o.c) } : {}) }); pos.splice(i, 0, mk.at);   // mid-bar clef: the model wants a clef id ('f-8'), not the {sign,line,oct} object
      }
    }
  }
  return { voices: out.map(o => o.seq), maxEnd: Math.max(maxEnd, lane0.end) };
}

function mapEvent(e) {
  const d = TYPE_D[e.type] || 4;
  let o;
  if (e.k === 'rest') o = { k: 'r', d };
  else {
    const ps = e.pitches.slice().sort((a, b) => b.midi - a.midi);
    o = ps.length > 1 ? { k: 'c', p: ps.map(pitchStr), d } : { k: 'n', p: pitchStr(ps[0]), d };
    const nTie = ps.filter(p => p.tie & 1).length; if (nTie && (nTie === ps.length || !ps.some(p => p.pt))) o.tie = 1;
    const partTie = nTie && nTie < ps.length && ps.some(p => p.pt);
    const extra = p => { const q = {}; if (partTie && (p.tie & 1)) q.tie = 1; if (p.qa) q.qa = p.qa; if (p.hd) q.hd = p.hd; if (p.str) q.str = p.str; if (p.fret !== undefined) q.fret = p.fret; if (p.ghost) q.ghost = 1; if (p.bend) q.bend = 1; if (p.harm) q.harm = 1; return q; };
    if (ps.some(p => Object.keys(extra(p)).length)) { if (ps.length > 1) o.nd = ps.map(extra); else Object.assign(o, extra(ps[0])); }
  }
  if (e.dots) o.dt = Math.min(3, e.dots);
  if (e.tuplet) o.tp = e.tuplet;
  if (e.grace) o.gr = 1;
  if (e.slurS) o.sl = 1; else if (e.slurE) o.sl = -1;
  if (e.art) { const a = [...new Set(e.art.map(mapArt).filter(Boolean))]; if (a.length) o.ar = a; }
  if (e.x) for (const k in e.x) if (e.x[k] !== undefined) o[k] = e.x[k];
  if (e.cue) o.cue = 1;
  if (e.gtype) o.gt = e.gtype;
  if (e.lyrics) {
    const by = []; for (const l of e.lyrics) by[l.v - 1] = (l.text) + (l.syl === 'begin' || l.syl === 'middle' ? '-' : l.ext ? '_' : '');
    const arr = []; for (let i = 0; i < by.length; i++) arr.push(by[i] || '');
    o.ly = arr.length === 1 ? arr[0] : arr;
  }
  return o;
}

// Running state for keyframes (every BLOCK-th measure carries the full state).
const state = new WeakMap();
const BARS = { double: 'double', final: 'final', 'repeat-end': 'repend', section: 'double', dashed: 'dashed', invisible: 'invisible', none: 'none' };

export function measureLine(n, ids, row, staves) {
  let st = state.get(ids);
  if (!st) { st = { ts: [4, 4], ks: 0, tmp: 120, cl: ids.map(i => clefChar(staves.get(i).clef)), ka: null, dy: {}, pd: {}, ps: {}, sp: [] }; state.set(ids, st); }
  const out = { m: n };
  let ts = null, ks = null, tmp = null; const cl = {};
  let bar = null, rs = false, end = null, rep = 0; const xm = {};
  const vs = new Array(ids.length);
  // pass 1: state changes (the first staff that states a change wins; they normally agree)
  for (let k = 0; k < ids.length; k++) {
    const m = row[k]; if (!m) continue;
    if (m.time && !ts) ts = m.time;
    if (m.key !== null && m.key !== undefined && ks === null) ks = Math.max(-7, Math.min(7, m.key));
    if (m.tempo && !tmp) { const dq = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 }[m.tempo.base] || 1; tmp = Math.round(m.tempo.bpm * dq * (m.tempo.dots ? 1.5 : 1)); }
    if (m.clef) cl[k] = clefChar(m.clef);
    if (m.bar && !bar) bar = BARS[m.bar] || null;
    if (m.rep > 2 && !rep) rep = m.rep;
    if (m.barL === 'repeat-start') rs = true;
    if (m.x) for (const key in m.x) if (!(key in xm)) xm[key] = m.x[key];
    if (m.ending && !end) { const nums = String(m.ending).match(/\d+/g); if (nums) end = nums.map(Number); }
  }
  const nwcm = {};
  if (ts) { st.ts = ts; out.ts = ts; }
  if (ks !== null) { st.ks = ks; out.ks = ks; }
  if (tmp) { st.tmp = tmp; out.tmp = tmp; }
  for (const k in cl) { st.cl[k] = cl[k]; }
  if (Object.keys(cl).length) out.cl = cl;
  for (let k = 0; k < ids.length; k++) if (row[k] && row[k].nw && Object.keys(row[k].nw).length) { const e = { ...row[k].nw }; if (e.k) e.k = { ...e.k, g: st.ks }; if (e.b) e.b = { ...e.b, g: bar || null }; nwcm[k] = e; }
  if (Object.keys(nwcm).length) out.nwc = nwcm;
  let cap = Math.round(WHOLE * st.ts[0] / st.ts[1]);
  // .nwctxt-derived scores: a bar that is shorter than the time signature stays short (NWC does not pad it; `act` = irregular bar, see FORMAT.md)
  if (n > 0 && row.some(r => r && r.nw)) {
    let ce = 0; for (const r of row) if (r) for (const e of r.events) if (e.k === 'note' || e.k === 'rest') ce = Math.max(ce, e.at + e.dur);
    if (ce > 0 && ce < cap) { const gcd = (a, b) => b ? gcd(b, a % b) : a, g = gcd(ce, WHOLE); out.act = [ce / g, WHOLE / g]; cap = ce; }
  }
  let longest = 0, anyContent = false;
  for (let k = 0; k < ids.length; k++) {
    const m = row[k];
    if (!m) { vs[k] = [[{ ...fullRest(row.some(r => r && r.nw) ? cap : 0), ...(row.some(r => r && r.nw) ? { np: 1 } : {}) }]]; continue; }
    const b = buildVoices(m, cap, n);
    vs[k] = b.voices; longest = Math.max(longest, b.maxEnd); anyContent = true;
  }
  out.v = vs;
  // v2 measure props (key tonic/alterations, time display, tempo display, break flags...) from the neutral `x`
  for (const key in xm) if (xm[key] !== undefined && key !== 'master') out[key] = xm[key];
  if (ks !== null) { st.ka = out.ka || null; st.kt = out.kt || null; } else { if (out.ka) st.ka = out.ka; if (out.kt) st.kt = out.kt; }
  if (ts) { st.tsd = out.tsd || null; st.tsa = out.tsa || null; } else { if (out.tsd) st.tsd = out.tsd; if (out.tsa) st.tsa = out.tsa; }
  const pre = n % BLOCK === 0 ? JSON.parse(JSON.stringify({ dy: st.dy, pd: st.pd, ps: st.ps, sp: st.sp })) : null;
  // running state for keyframes: dynamics, pedal, open-ended spans, instrument changes
  vs.forEach((sv, si) => sv.forEach((voice, vi) => { for (const e of voice) {
    if (e.dyn) st.dy[si] = e.dyn;
    if (e.k === 'o') {
      if (e.t === 'dyn' && e.v) st.dy[si] = e.v;
      else if (e.t === 'pedalpt') { if (e.s === 'up') delete st.pd[si]; else st.pd[si] = 1; }
      else if (e.t === 'instr') { const p = {}; for (const k of ['prog', 'bank', 'ch', 'vol', 'pan', 'trans']) if (e[k] !== undefined) p[k] = e[k]; st.ps[si] = Object.assign(st.ps[si] || {}, p); }
      else if (e.t === 'end') { const i = st.sp.findIndex(o => o.st === si && o.t === e.of); if (i >= 0) st.sp.splice(i, 1); }
      else if (e.len < 0) { const { k, ...rest } = e; st.sp.push({ st: si, v: vi, ...rest }); }
    }
  } }));
  if (bar) out.bar = bar;
  if (rs) out.rs = 1;
  if (rep && bar === 'repend') out.rep = rep;
  if (end) out.end = end;
  if (n === 0 && longest > 0 && longest < cap) out.pick = 1;
  if (n % BLOCK === 0) { out.ts = st.ts.slice(); out.ks = st.ks; out.tmp = st.tmp; out.cl = Object.fromEntries(st.cl.map((c, j) => [j, c])); out.kf = 1;
    if (st.ka) out.ka = st.ka; if (st.kt) out.kt = st.kt; if (st.tsd) out.tsd = st.tsd; if (st.tsa) out.tsa = st.tsa;
    if (Object.keys(pre.dy).length) out.dy = pre.dy; if (Object.keys(pre.pd).length) out.pd = pre.pd;
    if (Object.keys(pre.ps).length) out.ps = pre.ps; if (pre.sp.length) out.sp = pre.sp;
  }
  return JSON.stringify(out);
}
