// Score editor UI for user control objects: the "Controls" palette (pitch bend, tempo, time signature, key signature, bar lines, voltas,
// navigation marks), click-to-place tools with a ghost preview, drag to move, double-click to edit, and the hairpin / dynamics dialogs. MIT.
import { openForm } from './score-dialogs.mjs?v=6ef28ca9';
import { QA_INFO } from './score-accidentals.mjs?v=d8381332';
import { TEMPO_UNITS, fromQuarterBpm, makeTempo, makeTimeSig, parseTimeSig, makeKeyStd, makeKeyCustom, keyQ, makePitchBend, parseBendText, makeBarline, makeVolta, makeNav, USER_BARS, NAV, STEP_NAMES, describeCtl, isCtl,
  DYN_NAMES, DYN_EXTRA, dynTable, resolveLevel, stepDyn, hairpinLevels, checkMonotone, levelsLabel } from './score-controls.mjs?v=132fbd1f';
import { DYN_VEL, TPQ, WHOLE } from './score-model.mjs?v=ea6c3712';
import { previewSvg, svgUrl } from './score-preview.mjs?v=b8dfccbd';
import { mountPlaybackButton } from './score-playback-ext.mjs?v=cd337aef';

const KEY_NAMES = ['C major / A minor', 'G major', 'D major', 'A major', 'E major', 'B major', 'F# major', 'C# major'];
const stdKeyOpts = [...Array(15)].map((_, i) => { const f = i - 7; return [f, f === 0 ? 'No sharps or flats' : Math.abs(f) + (f > 0 ? ' sharp' : ' flat') + (Math.abs(f) > 1 ? 's' : '') + ' (' + (f > 0 ? KEY_NAMES[f] : ['', 'F major', 'B♭ major', 'E♭ major', 'A♭ major', 'D♭ major', 'G♭ major', 'C♭ major'][-f]) + ')']; });
const SIGN_OPTS = [0, 2, -2, 4, -4, 1, -1, 3, -3].map(q => [q, q === 0 ? 'None (natural)' : QA_INFO[q].name]);

// ---- one spec per kind: dialog fields, values <-> event
const SPECS = {
  tempo: {
    title: 'Tempo', tip: 'Change the speed from this point. Beats per minute can have decimals, and it can speed up or slow down gradually.',
    fields: [{ k: 'bpm', l: 'Beats per minute', t: 'number', min: 0.1, max: 1000, step: 0.1 }, { k: 'unit', l: 'One beat is a', t: 'select', opts: TEMPO_UNITS.map(([d, dt, n]) => [d + ':' + dt, n]) }, { k: 'txt', l: 'Words (optional, e.g. Allegro)' },
      { k: 'to', l: 'Gradually change to this tempo (optional)', t: 'number', min: 0.1, max: 1000, step: 0.1 }, { k: 'len', l: '... over this many beats', t: 'number', min: 0.25, max: 256, step: 0.25 }],
    def: { bpm: 120, unit: '4:0' },
    toEvent: v => { const [d, dt] = String(v.unit || '4:0').split(':').map(Number); return makeTempo({ bpm: v.bpm, d, dt, to: v.to, len: (+v.len || 0) * TPQ, txt: v.txt }); },
    toValues: e => { const d = e.base || 4, dt = e.bd || 0, f = x => +fromQuarterBpm(x, d, dt).toFixed(3); return { bpm: f(e.bpm), unit: d + ':' + dt, txt: e.txt && !/^(rit|accel)\.$/.test(e.txt) ? e.txt : undefined, to: e.to ? f(e.to) : undefined, len: e.len ? e.len / TPQ : undefined }; },
    ctx: { at: 1 },
  },
  time: {
    title: 'Time signature', tip: 'Change the time signature from this point: any numbers, added groups like 3+2+3/8, common time, cut time, or none.',
    fields: [{ k: 'time', l: 'Time signature (e.g. 3/4, 6/8, 3+2+3/8, 5/16)' }, { k: 'sym', l: 'Looks like', t: 'select', opts: [['', 'Numbers'], ['c', 'Common time (C)'], ['cut', 'Cut time'], ['none', 'Hidden (free time)']] }],
    def: { time: '3/4', sym: '' },
    toEvent: v => { if (v.sym === 'c') return parseTimeSig('C'); if (v.sym === 'cut') return parseTimeSig('cut'); const e = parseTimeSig(v.time || '4/4'); if (v.sym === 'none') { e.tsd = 'none'; } return e; },
    toValues: e => ({ time: e.tsa ? e.tsa.join('+') + '/' + e.ts[1] : e.ts.join('/'), sym: e.tsd === 'c' || e.tsd === 'cut' || e.tsd === 'none' ? e.tsd : '' }),
    ctx: { at: 1 },
  },
  key: {
    title: 'Key signature', tip: 'Change the key signature from this point: a standard key, or your own signs (even quarter tones) on any note names.',
    fields: [{ k: 'mode', l: 'Kind', t: 'select', opts: [['std', 'Standard key'], ['custom', 'My own signs']] }, { k: 'fifths', l: 'Standard key', t: 'select', opts: stdKeyOpts },
      ...STEP_NAMES.split('').map((n, i) => ({ k: 'q' + i, l: 'Own signs: ' + n, t: 'select', opts: SIGN_OPTS })), { k: 'cancel', l: 'Cancel the old signs with natural signs', t: 'check' }],
    def: { mode: 'std', fifths: 0, q0: 0, q1: 0, q2: 0, q3: 2, q4: 0, q5: 0, q6: -2, cancel: 1 },
    toEvent: v => v.mode === 'custom' ? makeKeyCustom(STEP_NAMES.split('').map((_, i) => +v['q' + i] || 0), { cancel: v.cancel ? undefined : false }) : makeKeyStd(+v.fifths || 0, { cancel: v.cancel ? undefined : false }),
    toValues: e => { const q = keyQ(e), o = { mode: e.ka ? 'custom' : 'std', fifths: e.ks || 0, cancel: e.cn === 0 ? undefined : 1 }; q.forEach((x, i) => { o['q' + i] = x; }); return o; },
    ctx: { at: 1 },
  },
  pbend: {
    title: 'Pitch bend', tip: 'Bend the pitch of this staff from this point. Type cents (+50c), semitones (-1.5 st) or the raw MIDI value (raw 12000). 0c is back to normal.',
    fields: [{ k: 'val', l: 'Bend (e.g. +50c, -1.5 st, or raw 12000; 0c = no bend)' }, { k: 'range', l: 'Bend range in semitones (empty = 2, the usual default; up to 48)', t: 'number', min: 1, max: 48, step: 1 }, { k: 'to', l: 'Glide to this bend (optional, same kind of value)' }, { k: 'len', l: '... over this many beats', t: 'number', min: 0.125, max: 256, step: 0.125 }],
    def: { val: '+50c' },
    toEvent: v => { const o = parseBendText(v.val || '0c'), t = v.to ? parseBendText(v.to) : null; return makePitchBend({ cents: o.cents, raw: o.raw, range: v.range, to: t ? (o.raw !== undefined ? t.raw : t.cents) : undefined, len: (+v.len || 0) * TPQ }); },
    toValues: e => ({ val: e.r !== undefined ? 'raw ' + e.r : (e.c > 0 ? '+' : '') + e.c + 'c', range: e.rng, to: e.len ? (e.tr !== undefined ? 'raw ' + e.tr : (e.tc > 0 ? '+' : '') + e.tc + 'c') : undefined, len: e.len ? e.len / TPQ : undefined }),
    ctx: { at: 1 },
  },
  bar: {
    title: 'Bar line', tip: 'A bar line you place yourself, anywhere.',
    fields: [{ k: 'style', l: 'Kind', t: 'select', opts: USER_BARS }, { k: 'times', l: 'A repeat plays this many times (2-9)', t: 'number', min: 2, max: 9 }, { k: 'all', l: 'Draw through all staves of the group', t: 'check' }],
    def: { style: 'single', times: 2, all: 1 },
    toEvent: v => makeBarline(v.style || 'single', { times: v.times, all: !!v.all }),
    toValues: e => ({ style: e.style || 'single', times: e.n || 2, all: e.all ? 1 : undefined }),
    ctx: { at: 1 },
  },
  volta: {
    title: 'Volta bracket (ending)', tip: 'First / second ending bracket: drag across the notes it covers.',
    fields: [{ k: 'txt', l: 'Text (1.  2.  1.-3.  1., 2. ; free text is shown but not used for playing)' }, { k: 'closed', l: 'Closed at the right end (hook down)', t: 'check' }, { k: 'beats', l: 'Covers this many beats', t: 'number', min: 0.25, max: 4096, step: 0.25 }],
    def: { txt: '1.', closed: 1 },
    toEvent: v => makeVolta({ len: Math.round((+v.beats || 4) * TPQ), txt: v.txt, closed: !!v.closed }),
    toValues: e => ({ txt: e.txt, closed: e.endc ? undefined : 1, beats: e.len / TPQ }),
    ctx: { at: 0 },
  },
  flow: {
    title: 'Navigation mark', tip: 'D.C., D.S., Coda, Segno, Fine, To Coda: placed anywhere, and played that way.',
    fields: [{ k: 'f', l: 'Mark', t: 'select', opts: NAV }, { k: 'txt', l: 'Words shown (empty = standard words)' }],
    def: { f: 'dc' },
    toEvent: v => makeNav(v.f, v.txt),
    toValues: e => ({ f: e.f, txt: e.txt }),
    ctx: { at: 1 },
  },
};
const kindOf = e => e.t === 'pbend' ? 'pbend' : e.t === 'tempo' ? 'tempo' : e.t === 'time' ? 'time' : e.t === 'key' ? 'key' : e.t === 'bar' ? 'bar' : e.t === 'volta' ? 'volta' : e.t === 'flow' ? 'flow' : null;
const VISIBLE = { k: 'vis', l: 'Visible', t: 'check', h: 'Unchecked: hidden when you read or print the score, still shown in grey while you edit.' };
const ctlMark = e => e && e.k === 'o' && (e.t === 'pbend' || (e.u === 1 && kindOf(e)));

export function mountControlsUi(X) {
  const { dlg, $ } = X;
  let tool = null, drag = null, ghost = null, bound = false, toolBtn = null;
  const ed = () => X.ed();
  mountPlaybackButton(X);
  // ------------------------------------------------------------------ dialogs with a live engraved preview
  async function dialog(kind, values, { ok = 'OK', title, visible = false } = {}) {
    const spec = SPECS[kind]; let cur = { ...spec.def, ...values };
    const prev = document.createElement('div'); prev.style.cssText = 'margin:6px 10px;min-height:60px;background:#fff;border:1px solid #ccc;border-radius:4px;overflow:hidden';
    const img = document.createElement('img'); img.style.cssText = 'display:block;max-width:100%'; img.alt = 'Preview of the result'; const msg = document.createElement('div'); msg.style.cssText = 'font:12px system-ui,sans-serif;color:#555;padding:4px 8px'; prev.append(img, msg);
    let seq = 0;
    const draw = async v => {
      const my = ++seq;
      try {
        const ev = spec.toEvent(v), items = kind === 'volta' ? [{ ...ev, len: Math.min(ev.len, WHOLE), at: 1 }] : kind === 'bar' ? [{ ...ev, at: 2 }] : [{ ...ev, at: 2 }];
        const svg = await previewSvg(items, { fontUrl: X.fontUrl, ts: kind === 'time' ? undefined : undefined, width: 560 }); if (my !== seq) return;
        img.src = svgUrl(svg); msg.textContent = describeCtl(ev) + '.';
      } catch (e) { if (my === seq) { img.removeAttribute('src'); msg.textContent = e && e.message ? e.message : 'Check the values.'; } }
    };
    const p = openForm(dlg, { title: title || spec.title, fields: visible ? [...spec.fields, VISIBLE] : spec.fields, values: cur, ok, note: spec.tip, live: patch => { if (patch) { cur = { ...cur, ...patch }; void draw(cur); } } });
    const d = dlg.querySelector('dialog.se-dlg:last-of-type'); if (d) { d.querySelector('.se-dlg-body')?.after(prev); void draw(cur); }
    const r = await p; if (r === null) return null; return { ...cur, ...r };
  }
  async function askEvent(kind, values, o) {
    for (;;) {
      const v = await dialog(kind, values, o); if (!v) return null;
      try { const ev = SPECS[kind].toEvent(v); if (o && o.visible && !v.vis) ev.hid = (o.hid || 1); return ev; } catch (e) { X.say(e.message || 'Please check the values.'); values = v; }
    }
  }
  // ------------------------------------------------------------------ tools
  function paintTool() {
    for (const b of dlg.querySelectorAll('[data-ctl]')) b.classList.toggle('armed', !!tool && b.dataset.ctl === tool.id);
    const h = $('se-arm-hint'); if (h) { h.hidden = !tool; if (tool) h.textContent = tool.hint; }
    const c = X.canvas(); if (c) c.style.cursor = tool ? 'crosshair' : '';
  }
  function disarm() { tool = null; drag = null; hideGhost(); paintTool(); }
  function arm(id, make, o = {}) { tool = { id, make, hint: o.hint || 'Click on the staff where it should go (Enter puts it at the cursor, Esc stops). Right-click a mark to remove it.', range: !!o.range, kind: o.kind }; ensureBound(); paintTool(); X.canvas()?.focus(); }
  function hideGhost() { if (ghost) ghost.hidden = true; }
  function showGhost(loc, label, range) {
    const sp = X.sp(); if (!ghost) { ghost = document.createElement('div'); ghost.style.cssText = 'position:absolute;pointer-events:none;z-index:4;left:0;top:0'; X.wrap.append(ghost); }
    if (!loc) { ghost.hidden = true; return; }
    const col = 'rgba(30,110,230,.8)', st = loc.hm.staffs, y0 = loc.top - 1 * sp, y1 = (tool && tool.kind === 'bar' && !tool.thisStaff ? st[st.length - 1] + 4 * sp : loc.top + 4 * sp) + 1 * sp;
    let h = '';
    if (range && drag && drag.loc) { const a = drag.loc, x0 = Math.min(a.gx, loc.gx), x1 = Math.max(a.gx, loc.gx); h += `<div style="position:absolute;left:${x0}px;top:${loc.top - 3.4 * sp}px;width:${Math.max(2, x1 - x0)}px;height:${1.3 * sp}px;border:2px solid ${col};border-bottom:none"></div>`; }
    else if (tool && tool.kind === 'bar') h += `<div style="position:absolute;left:${loc.gx}px;top:${y0 + sp}px;width:3px;height:${y1 - y0 - sp}px;background:${col}"></div>`;
    else h += `<div style="position:absolute;left:${loc.gx}px;top:${loc.top - 3.4 * sp}px;width:2px;height:${7.4 * sp}px;background:${col}"></div>`;
    if (label) h += `<div style="position:absolute;left:${loc.gx + 6}px;top:${loc.top - 3.2 * sp}px;font:11px system-ui,sans-serif;color:#1e6ee6;white-space:nowrap">${label}</div>`;
    ghost.innerHTML = h; ghost.hidden = false;
  }
  // staff, measure and tick under (x, y): the nearest note boundary
  function locate(x, y) {
    const e = ed(), H = X.hits(), sp = X.sp(); if (!e || !H.measures.length) return null; let best = null;
    for (const hm of H.measures) { if (x < hm.x0 || x >= hm.x1) continue; hm.staffs.forEach((t, s) => { const dd = Math.abs(y - (t + 2 * sp)); if (dd <= 9 * sp && (!best || dd < best.dd)) best = { hm, s, dd }; }); }
    if (!best || !e.store.has(best.hm.m)) return null;
    const { hm, s } = best, len = e.ctlLength(hm.m), cands = hm.on.map(o => ({ t: o.t, x: o.x - 1.0 * sp }));
    if (!hm.on.some(o => o.t === 0)) cands.unshift({ t: 0, x: hm.cx });
    if (!hm.on.some(o => o.t >= len)) cands.push({ t: len, x: hm.x1 - 1.4 * sp });
    let c = cands[0]; for (const k of cands) if (Math.abs(k.x - x) < Math.abs(c.x - x)) c = k;
    return { m: hm.m, s, tick: c.t, gx: Math.max(hm.x0 + 2, c.x), top: hm.staffs[s], hm };
  }
  const markAt = (x, y) => { const e = ed(); for (const q of (X.hits().marks || [])) if (x >= q.x - 3 && x <= q.x + q.w && y >= q.y0 && y <= q.y1) { const ev = e.eventAt([q.m, q.s, q.v, q.i]); if (ev && (ctlMark(ev) || (ev.k === 'o' && ev.t === 'hairpin'))) return { ...q, ev, ref: [q.m, q.s, q.v, q.i] }; } return null; };
  function place(loc, ev) { const e = ed(); const made = ev || tool.make(); if (!made) return; X.run(() => e.placeControl(made, loc.m, loc.s, loc.tick)).then(() => X.say(describeCtl(made) + ' placed. Drag it to move it, double-click to change it, Delete removes it.')); }
  async function editMark(mk) {
    const e = ed(), ev = mk.ev, kind = kindOf(ev);
    if (ev.t === 'hairpin') { await hairpinDialog(mk.ref); return; }
    if (!kind) return; const nv = await askEvent(kind, { ...SPECS[kind].toValues(ev), vis: ev.hid ? undefined : 1 }, { ok: 'Change', title: SPECS[kind].title + ' (change)', visible: true, hid: ev.hid }); if (!nv) return;
    if (kind === 'volta' && nv.len === undefined) return;
    X.run(() => { e.setControl(mk.ref, { ...nv }); });
  }
  // ------------------------------------------------------------------ pointer handling (capture phase: wins over the note-entry handlers)
  function ensureBound() {
    if (bound) return; bound = true; const w = X.wrap, cap = { capture: true };
    w.addEventListener('pointerdown', e => {
      const c = X.canvas(), e2 = ed(); if (!c || !e2 || e.button !== 0 || e.target !== c) return;
      const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, mk = markAt(x, y);
      if (tool) {
        e.stopPropagation(); e.preventDefault(); if (mk && tool.kind && kindOf(mk.ev) === tool.kind) { void editMark(mk); return; }
        const loc = locate(x, y); if (!loc) return; if (tool.range) { drag = { loc, id: e.pointerId }; try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ } } else place(loc); return;
      }
      if (mk && (ctlMark(mk.ev))) { e.stopPropagation(); e2.select([mk.key]); drag = { mk, x0: x, y0: y, id: e.pointerId, move: false }; X.schedule(); try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ } X.say(describeCtl(mk.ev) + '. Drag to move it to another note position (Esc cancels), double-click to change, Delete to remove, arrow keys to step.'); }
    }, cap);
    w.addEventListener('pointermove', e => {
      const c = X.canvas(); if (!c || e.target !== c) return; const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (tool) { e.stopPropagation(); if (!drag || e.pointerId === drag.id) showGhost(locate(x, y), tool.ghost || '', tool.range && !!drag); return; }
      if (drag && drag.mk && e.pointerId === drag.id) { e.stopPropagation(); if (Math.hypot(x - drag.x0, y - drag.y0) > 5) { drag.move = true; tool = null; showGhost(locate(x, y), '', false); } }
    }, cap);
    const up = async e => {
      const c = X.canvas(); if (!c || !drag || e.pointerId !== drag.id) return; const d = drag; drag = null; const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (d.mk) { e.stopPropagation(); hideGhost(); if (d.move) { const loc = locate(x, y); if (loc) X.run(() => ed().moveControl(d.mk.ref, loc.m, loc.tick)).then(() => X.say('Moved.')); } return; }
      if (tool && tool.range) { e.stopPropagation(); hideGhost(); const loc = locate(x, y) || d.loc; const a = d.loc; let [m1, t1, m2, t2] = [a.m, a.tick, loc.m, loc.tick]; if (m2 < m1 || (m2 === m1 && t2 < t1)) [m1, t1, m2, t2] = [m2, t2, m1, t1]; if (m1 === m2 && t1 === t2) { X.say('Drag across the notes the bracket should cover.'); return; }
        const next = (ed().measures || []).length ? '' : ''; void next;
        const nv = await askEvent('volta', { txt: tool.nextText(), closed: 1, beats: Math.round(ed().ticksBetween(m1, t1, m2, t2) / TPQ * 4) / 4 }, { ok: 'Place' }); if (!nv) return;
        tool.lastText = nv.txt; const exact = ed().ticksBetween(m1, t1, m2, t2); if (Math.abs(nv.len - exact) < TPQ / 4) nv.len = exact;
        X.run(() => ed().placeControl(nv, m1, a.s, t1, { snap: false })); }
    };
    w.addEventListener('pointerup', up, cap);
    w.addEventListener('contextmenu', e => { const c = X.canvas(); if (!tool || !c || e.target !== c) return; const r = c.getBoundingClientRect(), mk = markAt(e.clientX - r.left, e.clientY - r.top); if (mk && ctlMark(mk.ev)) { e.preventDefault(); e.stopPropagation(); ed().select([mk.key]); X.run(() => ed().deleteSelection()); } }, cap);
    w.addEventListener('dblclick', e => { const c = X.canvas(); if (!c || e.target !== c || !ed()) return; const r = c.getBoundingClientRect(), mk = markAt(e.clientX - r.left, e.clientY - r.top); if (mk) { e.stopPropagation(); e.preventDefault(); void editMark(mk); } }, cap);
    w.addEventListener('keydown', e => {
      const e2 = ed(); if (!e2) return;
      if (e.key === 'Escape' && drag && drag.mk) { e.stopPropagation(); try { X.canvas()?.releasePointerCapture(drag.id); } catch { /* ignore */ } drag = null; hideGhost(); X.say('Drag cancelled, nothing changed.'); return; }   // same as notes: Esc cancels a drag
      if (tool) { if (e.key === 'Escape') { e.stopPropagation(); disarm(); return; } if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); if (!tool.range) place({ m: e2.cur.m, s: e2.cur.s, tick: e2.tickOf(e2.cur.m, e2.cur.s, e2.cur.v, e2.cur.i) }); return; } }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e2.sel.size === 1 && !e.ctrlKey && !e.shiftKey) { const ref = e2.selected()[0], ev = e2.eventAt(ref); if (ev && ctlMark(ev) && (ev.t === 'bar' || ev.t === 'tempo' || ev.t === 'pbend' || ev.t === 'flow')) { e.stopPropagation(); e.preventDefault(); const keys = [...e2.sel]; X.run(() => e2.nudgeControl(ref, e.key === 'ArrowRight' ? 1 : -1)).then(() => { const k = keys[0].split(':').map(Number); void k; }); } }
    }, cap);
  }
  // ------------------------------------------------------------------ hairpin popup / levels
  async function askHairpin(dir, ctx) {
    const e = ed(), table = dynTable(e.hdr), from = ctx.dyn && table[ctx.dyn] !== undefined ? ctx.dyn : 'mf'; let values = { from, to: stepDyn(from, dir === '<' ? 2 : -2) };
    return levelsDialog(dir === '<' ? 'Crescendo' : 'Diminuendo', values, table);
  }
  async function levelsDialog(title, values, table, visible = false) {
    for (;;) {
      const hint = document.createElement('p'); hint.className = 'se-dim'; hint.style.cssText = 'margin:4px 12px;font-weight:600';
      const show = v => { try { const a = resolveLevel(v.from, table), b = resolveLevel(v.to, table); hint.textContent = a.label + ' -> ' + b.label; } catch (err) { hint.textContent = err.message; } };
      let cur = { ...values }; show(cur);
      const p = openForm(dlg, { title, fields: [{ k: 'from', l: 'Start volume (a name like p or mf, a number 1-127, or a percentage like 60%)' }, { k: 'to', l: 'End volume (same kinds of value)' }, { k: 'lv', l: 'Show the levels as text above the hairpin', t: 'check' }, ...(visible ? [VISIBLE] : [])], values: cur, ok: 'OK', note: 'How loud the hairpin starts and ends. Playback follows these levels.', live: patch => { if (patch) { cur = { ...cur, ...patch }; show(cur); } } });
      dlg.querySelector('dialog.se-dlg:last-of-type .se-dlg-body')?.after(hint);
      const r = await p; if (r === null) return null; const v = { ...cur, ...r };
      try { const lv = hairpinLevels(v, table); if (v.lv) lv.lv = 1; if (visible) lv.vis = v.vis ? 1 : 0; return lv; } catch (err) { X.say(err.message); values = v; }
    }
  }
  async function hairpinDialog(ref) {
    const e = ed(); const ev = ref ? e.eventAt(ref) : null; if (!ev || ev.t !== 'hairpin') { X.say('Select a crescendo or diminuendo first (click it, or drag a box around it).'); return; }
    const table = dynTable(e.hdr), lv = await levelsDialog(ev.dir === '<' ? 'Crescendo levels' : 'Diminuendo levels', { from: ev.lf || ev.v0 || e.dynAt(ref[0], ref[1], 0), to: ev.lt || ev.v1 || stepDyn(e.dynAt(ref[0], ref[1], 0), ev.dir === '<' ? 2 : -2), lv: ev.lv, vis: ev.hid ? undefined : 1 }, table, true); if (!lv) return;
    X.run(() => e.edit([ref[0]], () => { e.setHairpinLevels(ref, { from: lv.lf || lv.v0, to: lv.lt || lv.v1 }, !!lv.lv); if (!!lv.vis === !!ev.hid) e.setObjVisible(ref, lv.vis ? 0 : (ev.hid || 1)); }));
  }
  // ------------------------------------------------------------------ dynamics reference table
  function dynamicsDialog() {
    const e = ed(); if (!e) return; const d = document.createElement('dialog'); d.className = 'se-dlg'; const t0 = dynTable(e.hdr), cur = { ...t0 };
    d.innerHTML = '<h2>Dynamics</h2><p class="se-dim">How loud each dynamic mark plays (1 = very soft, 127 = loudest). Hairpins and playback use this table.</p><div class="se-dlg-body"><table style="border-collapse:collapse"></table></div><p class="se-dim" id="dyn-warn" style="color:#b35"></p><div class="se-bar"><button id="dyn-ok">OK</button><button id="dyn-reset">Reset to defaults</button><button id="dyn-cancel">Cancel</button></div>';
    const tb = d.querySelector('table'), warn = d.querySelector('#dyn-warn'), inputs = {};
    const refresh = () => { const w = checkMonotone(cur); warn.textContent = w.length ? 'Heads up: ' + w.join('; ') + '. You can keep it, but the order of loudness will sound odd.' : ''; };
    for (const n of [...DYN_NAMES, ...DYN_EXTRA]) {
      const tr = document.createElement('tr'); tr.innerHTML = `<td style="padding:2px 8px;font:italic bold 15px Georgia,serif">${n}</td><td><input type="number" min="1" max="127" style="width:64px" aria-label="Volume of ${n}"></td><td><button type="button" title="Play a note at this volume">Play</button></td>`;
      const inp = tr.querySelector('input'); inp.value = cur[n]; inputs[n] = inp;
      inp.oninput = () => { const v = Math.round(+inp.value); if (v >= 1 && v <= 127) cur[n] = v; refresh(); };
      tr.querySelector('button').onclick = () => X.previewVel(cur[n]);
      tb.append(tr);
    }
    refresh();
    d.querySelector('#dyn-reset').onclick = () => { for (const n of Object.keys(inputs)) { cur[n] = DYN_VEL[n]; inputs[n].value = DYN_VEL[n]; } refresh(); };
    const close = () => { d.close(); d.remove(); };
    d.querySelector('#dyn-cancel').onclick = close; d.addEventListener('cancel', ev => { ev.preventDefault(); close(); }); d.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' && /^(INPUT|SELECT)$/.test(ev.target.tagName) && ev.target.type !== 'checkbox' && ev.target.type !== 'button') { ev.preventDefault(); d.querySelector('#dyn-ok').click(); } });
    d.querySelector('#dyn-ok').onclick = () => { close(); X.run(() => { const w = e.setDynTable(cur); X.say(w.length ? 'Saved. Note: ' + w[0] + '.' : 'Saved. Playback uses the new volumes.'); }); };
    dlg.append(d); d.showModal();
  }
  // ------------------------------------------------------------------ palette
  function palette(p) {
    const mkBtn = (label, id, fn, tip) => { const b = document.createElement('button'); b.textContent = label; b.dataset.ctl = id; if (tip) b.title = tip; b.onclick = () => { fn(); X.canvas()?.focus(); }; return b; };
    const lab = t => Object.assign(document.createElement('span'), { className: 'se-dim', textContent: t });
    const kindBtn = (kind, label) => mkBtn(label, kind, async () => {
      const sp = SPECS[kind]; if (tool && tool.id === kind) { disarm(); return; }
      let init = {}; const e = ed(); if (!e) return;
      const ev = await askEvent(kind, init, { ok: 'Next: click where it goes' }); if (!ev) return;
      arm(kind, () => JSON.parse(JSON.stringify(ev)), { kind, ghost: describeCtl(ev) }); X.say(describeCtl(ev) + '. Click on the staff where it should go, or press Enter to put it at the cursor.');
    }, SPECS[kind].tip);
    p.append(lab('Place:'), kindBtn('pbend', 'Pitch bend…'), kindBtn('tempo', 'Tempo…'), kindBtn('time', 'Time signature…'), kindBtn('key', 'Key signature…'));
    // bar lines
    const times = Object.assign(document.createElement('select'), { title: 'How many times a repeat plays' }); for (let i = 2; i <= 9; i++) times.append(new Option(i + (i === 2 ? ' (usual)' : ''), i));
    const only = Object.assign(document.createElement('input'), { type: 'checkbox' }); const onlyL = Object.assign(document.createElement('label'), { className: 'se-dim', title: 'Draw the bar line on this staff only, not through the whole group' }); onlyL.append(only, ' this staff only');
    const timesL = Object.assign(document.createElement('label'), { className: 'se-dim' }); timesL.append('Repeat plays ', times);
    p.append(document.createElement('br'), lab('Bar lines:'));
    for (const [st, name, tip] of [['single', 'Single', 'A plain bar line'], ['double', 'Double', 'Double bar line'], ['final', 'Final', 'Final bar line (thin and thick)'], ['repstart', '|: Repeat start', 'Repeat sign that starts a repeated part'], ['repend', ':| Repeat end', 'Repeat sign that ends a repeated part (with no start it goes back to the beginning)'], ['repboth', ':|: Both', 'Repeat end and start together']]) {
      p.append(mkBtn(name, 'bar-' + st, () => { if (tool && tool.id === 'bar-' + st) { disarm(); return; } arm('bar-' + st, () => makeBarline(st, { times: +times.value, all: !only.checked }), { kind: 'bar', ghost: name, hint: 'Click between notes to place the bar line (Esc stops). Right-click a bar line to remove it, arrow keys move a selected one.' }); tool.thisStaff = only.checked; only.onchange = () => { if (tool) tool.thisStaff = only.checked; }; }, tip + '. Click on the staff to place it; it snaps between notes.'));
    }
    p.append(timesL, onlyL);
    const barMode = document.createElement('button'); barMode.title = 'Automatic: the program draws a bar line at the end of every measure. Manual: only the bar lines you place are drawn.';
    const showMode = () => { const e = ed(); barMode.textContent = 'Bar lines: ' + (e && e.barMode() === 'manual' ? 'Manual (switch to Automatic)' : 'Automatic (switch to Manual)'); }; showMode();
    barMode.onclick = () => { const e = ed(); if (!e) return; X.run(() => e.setBarMode(e.barMode() === 'manual' ? 'auto' : 'manual')).then(showMode); }; p.append(barMode);
    // volta + navigation
    p.append(document.createElement('br'), lab('Endings:'), mkBtn('Volta…', 'volta', () => {
      if (tool && tool.id === 'volta') { disarm(); return; }
      const t = { lastText: '', nextText() { const n = parseInt(this.lastText, 10); return Number.isFinite(n) ? (n + 1) + '.' : '1.'; } };
      arm('volta', null, { kind: 'volta', range: true, ghost: 'volta', hint: 'Drag across the notes the ending covers, then type its number (1. or 2.). Esc stops.' }); Object.assign(tool, t);
    }, SPECS.volta.tip));
    p.append(document.createElement('br'), lab('Navigation:'));
    const navBtn = (f, label, tip) => mkBtn(label, 'nav-' + f, () => { if (tool && tool.id === 'nav-' + f) { disarm(); return; } arm('nav-' + f, () => makeNav(f), { kind: 'flow', ghost: label }); }, tip || (label + ': click on the staff where it goes.'));
    for (const [f, n] of [['dc', 'D.C.'], ['ds', 'D.S.'], ['coda', 'Coda'], ['segno', 'Segno'], ['fine', 'Fine'], ['tocoda', 'To Coda']]) p.append(navBtn(f, n, { dc: 'Da Capo: go back to the beginning', ds: 'Dal Segno: go back to the Segno sign', coda: 'The Coda sign (where the ending starts)', segno: 'The Segno sign', fine: 'Fine: the end when coming back from D.C. / D.S. al Fine', tocoda: 'To Coda: jump to the Coda sign when coming back from D.C. / D.S. al Coda' }[f]));
    const more = document.createElement('select'); more.title = 'More jump marks'; more.append(new Option('More…', '')); for (const [f, n] of NAV.filter(x => /al/.test(x[0]))) more.append(new Option(n, f));
    more.onchange = () => { const f = more.value; more.value = ''; if (f) arm('nav-' + f, () => makeNav(f), { kind: 'flow', ghost: NAV.find(x => x[0] === f)[1] }); }; p.append(more);
    const rj = Object.assign(document.createElement('input'), { type: 'checkbox' }); const rjL = Object.assign(document.createElement('label'), { className: 'se-dim', title: 'Normally repeats are not played again when jumping back with D.C. or D.S.' }); rjL.append(rj, ' Play repeats on the jump pass');
    rj.checked = !!(ed() && ed().hdr.rj); rj.onchange = () => X.run(() => ed().setHdr({ rj: rj.checked ? 1 : undefined })); p.append(rjL);
    p.append(document.createElement('br'), lab('Loudness:'), (() => { const b = document.createElement('button'); b.textContent = 'Hairpin levels…'; b.title = 'Change the start and end volume of the selected crescendo / diminuendo'; b.onclick = () => { const e = ed(); const r = e && e.selected().find(x => e.eventAt(x)?.t === 'hairpin'); void hairpinDialog(r); }; return b; })(),
      (() => { const b = document.createElement('button'); b.textContent = 'Dynamics…'; b.title = 'Set how loud p, mf, f ... play'; b.onclick = dynamicsDialog; return b; })());
    paintTool();
  }
  function dynExtras(p) {
    const b = document.createElement('button'); b.textContent = 'Dynamics…'; b.title = 'Set how loud p, mf, f ... play'; b.onclick = dynamicsDialog;
    const h = document.createElement('button'); h.textContent = 'Hairpin levels…'; h.title = 'Change the start and end volume of the selected crescendo / diminuendo'; h.onclick = () => { const e = ed(); const r = e && e.selected().find(x => e.eventAt(x)?.t === 'hairpin'); void hairpinDialog(r); };
    p.append(h, b);
  }
  // Esc while dragging a placed object: put nothing anywhere (called by the panel's Esc handler, which sees the key first)
  function cancelDrag() { if (!drag || !drag.mk) return false; try { X.canvas()?.releasePointerCapture(drag.id); } catch { /* ignore */ } drag = null; hideGhost(); X.say('Drag cancelled, nothing changed.'); return true; }
  return { palette, dynExtras, dynamicsDialog, askHairpin, attach: ensureBound, disarm, cancelDrag, hairpinDialog, SPECS, askEvent, editMark, tool: () => tool };
}
export { isCtl, levelsLabel, DYN_EXTRA };
