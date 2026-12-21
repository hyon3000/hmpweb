// Staff operations (add / delete / group / hide) and the "view transform" used by the score worker. MIT.
// No imports: runs on the main thread (editor, node tests) and inside the view worker.
//
// 1. Structural staff edits (addStaffAt, deleteStaffAt). The staff list lives in the header; per-measure lines are NOT rewritten.
//    Resident (loaded or edited) measures are patched in place through the editor's undo history. Measures that still live in the
//    read-only base file are re-mapped when they are read: `store.sx` = list "logical staff -> staff index inside the file" (-1 = new,
//    empty staff). A streamed save applies the same map, so deleted staves drop their events and new staves get empty measures.
// 2. Staff groups (staff field `ovg`): staves with the same name are drawn overlaid on one set of staff lines (viewPlan/viewMeasures).
// 3. Hidden objects (event field `hid`): 1 = hidden but still plays, 2 = hidden and silent. A hidden staff is `vis:0`.
//    Both are hidden in the normal view and drawn ghosted when "Show hidden" is on.

export const TINTS = ['#1d4fa8', '#b3261e', '#1b7a3a', '#7b3fa0', '#a86a10', '#0b7285'];
export const GHOST = '#a3a8ae';
const cl = o => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------------ staff maps
// map[newIndex] = oldIndex or -1. Returns a copy of measure `m` laid out for the new list of staves.
export function remapMeasure(m, map) {
  const o = { ...m }, inv = new Map(); map.forEach((k, j) => { if (k >= 0) inv.set(k, j); });
  o.v = map.map(k => (k >= 0 && m.v && m.v[k]) || [[]]);
  if (m.cl) { const c = {}; for (const k in m.cl) if (inv.has(+k)) c[inv.get(+k)] = m.cl[k]; o.cl = c; }
  if (m.nostaff) o.nostaff = m.nostaff.filter(k => inv.has(k)).map(k => inv.get(k));
  for (const f of ['ps', 'dy', 'pd']) if (m[f]) { const c = {}; for (const k in m[f]) if (inv.has(+k)) c[inv.get(+k)] = m[f][k]; o[f] = c; }
  if (m.sp) o.sp = m.sp.filter(x => inv.has(x.st)).map(x => ({ ...x, st: inv.get(x.st) }));
  return o;
}
const composeSx = (sx, map, n) => { const o = map.map(k => (k < 0 ? -1 : sx ? sx[k] : k)); return o.length === n && o.every((v, i) => v === i) ? null : o; };
export function noteCount(m, s) { let n = 0; const sv = m.v && m.v[s]; if (sv) for (const v of sv) for (const e of v) if (e.k === 'n' || e.k === 'c') n++; return n; }

function residentIndexes(store) { const a = []; store.pieces.forEach((p, pi) => { if (p.ms) for (let k = 0; k < p.ms.length; k++) a.push(store.starts[pi] + k); }); return a; }

function applyMap(ed, map, mkStaff, tag) {
  const st = ed.store, n0 = ed.staves.length, n1 = map.length, inv = new Map(); map.forEach((k, j) => { if (k >= 0) inv.set(k, j); });
  ed.edit([], () => {
    const old = ed.staves.slice(), next = map.map((k, j) => (k >= 0 ? old[k] : mkStaff(j)));
    ed.staves.splice(0, old.length, ...next); ed.staves.forEach((x, i) => { x.staff = i; }); ed.hdr.staves = n1;
    for (const g of ed.hdr.groups || []) g.staves = (g.staves || []).filter(k => inv.has(k)).map(k => inv.get(k));
    if (ed.hdr.groups) ed.hdr.groups = ed.hdr.groups.filter(g => g.staves.length);
    for (const p of ed.hdr.parts || []) if (p.staves) p.staves = p.staves.filter(k => inv.has(k)).map(k => inv.get(k));
    for (const i of residentIndexes(st)) {
      const m = ed.touch(i), o = remapMeasure(m, map);
      for (const k of Object.keys(m)) if (!(k in o)) delete m[k];
      Object.assign(m, o);
      if (m.kf) { m.cl = m.cl || {}; map.forEach((k, j) => { if (k < 0) m.cl[j] = ed.staves[j].clef || 'g'; }); }
    }
    if (st.base) {
      st.sxn ??= n0; st.sx = composeSx(st.sx, map, st.sxn); st.xf = !!st.sx;
      const nb = new Map(); for (const [i, fx] of st.bfx) { const f = { ...fx }; if (fx.cl) { f.cl = {}; for (const k in fx.cl) if (inv.has(+k)) f.cl[inv.get(+k)] = fx.cl[k]; } nb.set(i, f); }
      st.bfx = nb; st.bfxVer++; st.compact(0, 0);
    }
    ed.cur = { ...ed.cur, s: Math.max(0, Math.min(n1 - 1, tag.cur)), v: 0, i: 0 };
  }, { meta: true, bfx: true });
  ed.store.rev++;
  return true;
}
// Insert a new empty staff so that it becomes staff number `pos` (0 = top). props: name, clef, prog, ch, group ...
export function addStaffAt(ed, pos, props = {}, defaultStaff) {
  const n = ed.staves.length; pos = Math.max(0, Math.min(n, pos | 0));
  const map = []; for (let i = 0; i < pos; i++) map.push(i); map.push(-1); for (let i = pos; i < n; i++) map.push(i);
  const used = new Set(ed.staves.map(s => s.ch)); let ch = props.ch; if (ch == null) { ch = 0; while ((used.has(ch) || ch === 9) && ch < 15) ch++; }   // the drum channel 9 is never picked, and a taken channel 10 is skipped too
  const mk = () => {
    const s = { staff: pos, name: props.name || 'Staff ' + (n + 1), clef: props.clef || 'g', prog: props.prog ?? 0, ch, trans: 0, vol: 100, pan: 64 };
    if (props.group) s.ovg = props.group;
    if (props.clef === 'p') { s.kind = 'perc'; s.ch = 9; }
    void defaultStaff; return s;
  };
  return applyMap(ed, map, mk, { cur: pos });
}
export function deleteStaffAt(ed, s) {
  const n = ed.staves.length; if (n <= 1 || s < 0 || s >= n) return false;
  const map = []; for (let i = 0; i < n; i++) if (i !== s) map.push(i);
  return applyMap(ed, map, () => null, { cur: Math.min(s, n - 2) });
}
// How many notes a staff holds. Reads the file window by window (O(1) memory); stops at `limit` measures and says so.
export async function countStaffNotes(ed, s, limit = 40000) {
  const st = ed.store; let notes = 0, seen = 0, complete = true;
  const phys = st.sx ? st.sx[s] : s;
  for (let p = 0; p < st.pieces.length; p++) {
    const pc = st.pieces[p];
    if (pc.ms) { for (const m of pc.ms) { notes += noteCount(m, s); seen++; } continue; }
    for (let a = pc.b; a < pc.b + pc.n; a += 256) {
      if (seen >= limit) { complete = false; break; }
      if (phys < 0) { seen += Math.min(256, pc.b + pc.n - a); continue; }
      const ms = await st.base.readBase(a, Math.min(pc.b + pc.n, a + 256)); seen += ms.length;
      for (const m of ms) notes += noteCount(m, phys);
    }
    if (!complete) break;
  }
  return { notes, complete, measures: seen };
}

// ------------------------------------------------------------------ groups
export function groupNames(staves) { const o = []; for (const s of staves) if (s.ovg && !o.includes(s.ovg)) o.push(s.ovg); return o; }
export function groupMembers(staves, name) { const o = []; staves.forEach((s, i) => { if (s.ovg === name) o.push(i); }); return o; }
export function setGroup(ed, s, name) { ed.setStaff(s, { ovg: name || undefined }); }

// ------------------------------------------------------------------ hidden objects
export const isHidden = e => !!(e && e.hid);
export function hideEvents(ed, hid) { // hid: 0 = show again, 1 = hidden, 2 = hidden and silent
  return ed.patchSel({ hid: hid || undefined });
}
export function setStaffShown(ed, s, shown) { ed.setStaff(s, { vis: shown ? undefined : 0 }); }

// ------------------------------------------------------------------ view plan (worker)
export const hiddenKeys = new Set();
export function clearViewCache() { hiddenKeys.clear(); }
// o: {fold:boolean (default true), showHidden:boolean}
export function viewPlan(staves, hdr, o = {}) {
  const fold = o.fold !== false, show = !!o.showHidden, n = staves.length, groups = new Map();
  if (fold) staves.forEach((s, i) => { if (s.ovg && (s.vis !== 0 || show)) { if (!groups.has(s.ovg)) groups.set(s.ovg, []); groups.get(s.ovg).push(i); } });
  const vs = [], members = [], ofReal = new Array(n).fill(0), slotOf = new Array(n).fill(0), done = new Set(); let changed = show;
  staves.forEach((s, i) => {
    const g = s.ovg && groups.get(s.ovg);
    if (g && g.length > 1) {
      if (done.has(s.ovg)) { ofReal[i] = ofReal[g[0]]; slotOf[i] = g.indexOf(i); return; }
      done.add(s.ovg); changed = true;
      const v = { ...staves[g[0]], vis: undefined, name: g.map(k => staves[k].name).filter(Boolean).join(' / '), abbr: g.map(k => staves[k].abbr).filter(Boolean).join(' / '), ovGroup: g.length };
      delete v.vis; vs.push(v); members.push(g.slice()); ofReal[i] = vs.length - 1; slotOf[i] = 0; return;
    }
    let v = s; if (s.vis === 0 && show) { v = { ...s, color: GHOST }; delete v.vis; }
    vs.push(v); members.push([i]); ofReal[i] = vs.length - 1;
  });
  let h = hdr;
  if (!show && hdr && hdr.groups && hdr.groups.some(g => g.hid)) { h = { ...hdr, groups: hdr.groups.map(g => (g.hid ? { ...g, style: 'none' } : g)) }; changed = true; }
  if (changed && o.part == null && hdr && hdr.groups && hdr.groups.length) h = { ...hdr, groups: h.groups.map(g => ({ ...g, staves: [...new Set((g.staves || []).map(k => ofReal[k]).filter(k => k != null))] })) };
  return { n, staves: vs, hdr: h, members, ofReal, slotOf, show, fold: changed && members.some(m => m.length > 1), map: members.map(m => m[0]) };
}
const hasHid = voice => { for (let i = 0; i < voice.length; i++) { const e = voice[i]; if (e.hid || e.hx || (e.nd && e.nd.some(d => d && d.hid))) return true; } return false; };
// Parts of a note that can be hidden on their own (event `hx` = list of keys): the fields removed from the VIEW copy; playback still reads the real event.
export const HX_FIELDS = { dyn: ['dyn', 'dv'], slur: ['sl', 'sl2', 'sld', 'slp'], marks: ['ar'], lyrics: ['ly'], chord: ['cs', 'csg'] };
// Per-head hiding (`nd[k].hid`, chords): hidden = notehead not drawn; shown in edit mode = ghost grey.
function headView(e, show) {
  let o = e;
  if (e.hx && !show) { o = { ...o }; for (const k of e.hx) for (const f of HX_FIELDS[k] || []) delete o[f]; }
  if (e.k === 'c' && e.nd && e.nd.some(d => d && d.hid)) { if (o === e) o = { ...o }; o.nd = e.nd.map(d => (d && d.hid ? (show ? { ...d, col: GHOST } : { ...d, hd: 'none' }) : d)); }
  return o;
}
function placeholder(e) {
  if (e.k === 'o' && e.t === 'bar') return { ...e, style: 'invisible' };   // a hidden bar line still resets accidentals exactly like the stored one
  if ((e.k === 'n' || e.k === 'c' || e.k === 'r') && !e.gr) { const r = { k: 'r', d: e.d, ghostr: 1 }; if (e.dt) r.dt = e.dt; if (e.tp) { r.tp = e.tp; r.tb = 'x'; } if (e.tg) r.tg = e.tg; if (e.full) r.full = 1; return r; }
  return { k: 'o', t: 'unk' };
}
function voiceView(voice, plan, tint, key) {
  const hid = hasHid(voice); if (!hid && !tint) return voice;
  return voice.map((e, i) => {
    if (e.hid) { if (!plan.show) { if (hiddenKeys.size > 50000) hiddenKeys.clear(); hiddenKeys.add(key(i)); return placeholder(e); } return { ...e, col: GHOST }; }
    if (e.hx || e.nd) { const h = headView(e, plan.show); if (h !== e) return tint && !h.col ? { ...h, col: tint } : h; }
    if (tint && !e.col && (e.k === 'n' || e.k === 'c' || e.k === 'r' || e.k === 'x')) return { ...e, col: tint };
    return e;
  });
}
// Apply the plan to measures (copies only what changes).
// Measure attributes hidden in the view (`hv`: 'k' key signature, 't' time signature, 'p' tempo mark); the stored values still drive layout and playback.
const HV = { k: { kh: 1 }, t: { tsd: 'none' }, p: { tmpv: 0 } };
export function viewMeasures(ms, plan) {
  const identity = plan.members.length === plan.n && plan.members.every((m, i) => m[0] === i);
  return ms.map(m => {
    let o = identity ? m : remapMeasure(m, plan.map), nv = null;
    if (m.hv && !plan.show) { if (o === m) o = { ...m }; for (const k of m.hv) Object.assign(o, HV[k] || {}); }
    else if (m.hv && m.hv.length) { if (o === m) o = { ...m }; o.ghv = m.hv; }   // edit mode with Show hidden: the engraver draws these marks grey
    plan.members.forEach((mem, vs) => {
      const G = mem.length; let sv = null, changed = G > 1;
      const parts = [];
      mem.forEach((r, j) => {
        const src = (m.v && m.v[r]) || [[]], tint = G > 1 ? (plan.staves[vs].color || TINTS[j % TINTS.length]) : null;
        src.forEach((voice, vi) => { const out = voiceView(voice, plan, tint, i => m.m + ':' + r + ':' + vi + ':' + i); if (out !== voice) changed = true; parts.push([vi * G + j, out]); });
      });
      if (!changed) return;
      sv = []; for (const [slot, out] of parts) sv[slot] = out; for (let q = 0; q < sv.length; q++) if (!sv[q]) sv[q] = [];
      if (!nv) nv = o.v.slice(); nv[vs] = sv;
    });
    if (nv) { if (o === m) o = { ...m }; o.v = nv; }
    return o;
  });
}
// ------------------------------------------------------------------ real <-> view coordinates
const vslot = (plan, s, v) => v * plan.members[plan.ofReal[s]].length + plan.slotOf[s];
export function cursorToView(cur, plan) { if (!cur || !plan.fold) return cur; return { ...cur, s: plan.ofReal[cur.s] ?? cur.s, v: vslot(plan, cur.s, cur.v) }; }
export function selToView(sel, plan) {
  if (!sel || !plan.fold) return sel;
  return sel.map(k => { const [m, s, v, i] = String(k).split(':').map(Number); return Number.isFinite(s) && plan.ofReal[s] != null ? m + ':' + plan.ofReal[s] + ':' + vslot(plan, s, v) + ':' + i : k; });
}
// Rewrite hit rectangles produced by the engraver (view coordinates) into real staff/voice coordinates. `cur` = current cursor (real).
export function hitsToReal(hits, plan, cur) {
  if (!hits) return hits;
  const toReal = h => {   // events, graces and marks (ornament / trill / gliss spans) all carry view-space s / v / key
    const mem = plan.members[h.s]; if (!mem) return h; const G = mem.length, r = mem[h.v % G], vi = Math.floor(h.v / G), key = h.m + ':' + r + ':' + vi + ':' + h.i;
    if (!plan.show && hiddenKeys.has(key)) return null;
    return { ...h, s: r, v: vi, key };
  };
  hits.events = hits.events.map(toReal).filter(Boolean);
  if (hits.graces) hits.graces = hits.graces.map(toReal).filter(Boolean);
  if (hits.marks) hits.marks = hits.marks.map(toReal).filter(Boolean);
  if (plan.fold && hits.measures) for (const hm of hits.measures) if (hm.staffs) {
    const real = new Array(plan.n); plan.members.forEach((mem, vs) => mem.forEach((r, j) => { real[r] = hm.staffs[vs] + (cur && r === cur.s ? 0 : 0.01 * (j + 1)); }));
    hm.vstaffs = hm.staffs; hm.staffs = real;
  }
  return hits;
}
export { cl as cloneJson };
