// On-screen piano and alternative note entry for the score editor: piano keys (mouse, touch, computer keyboard), Web MIDI input with
// step or timed recording, note-name typing, drum pads and a guitar fret board. No dependency on the engraver. MIT.
import { TPQ, splitLength, spellMidi, WHOLE, SHARP_NAMES } from './score-model.mjs?v=ea6c3712';

const NAMES = SHARP_NAMES;
export const midiName = n => NAMES[n % 12] + (Math.floor(n / 12) - 1);
const isBlack = n => [1, 3, 6, 8, 10].includes(n % 12);
// Computer keyboard: two rows like a tracker/DAW. Offsets are semitones above the base C of the visible octave.
const KEYMAP = { z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, q: 12, 2: 13, w: 14, 3: 15, e: 16, r: 17, 5: 18, t: 19, 6: 20, y: 21, 7: 22, u: 23, i: 24, 9: 25, o: 26, 0: 27, p: 28 };

// ---- pure: turn timed notes into score events. notes = [{midi, t (ms from start), d (ms)}]
// opts: tempo (quarter notes per minute), grid (ticks, e.g. TPQ / 4 = sixteenth), pos (ticks already used in the first measure), cap (ticks per measure), beat (ticks)
export function recordToEvents(notes, o) {
  const tpm = o.tempo * TPQ / 60000, grid = o.grid || TPQ / 4, cap = o.cap || WHOLE, beat = o.beat || TPQ, ks = o.ks || 0;
  const q = v => Math.round(v / grid) * grid;
  const items = notes.map(n => ({ midi: n.midi, on: q(n.t * tpm), len: Math.max(grid, q(n.d * tpm)) })).sort((a, b) => a.on - b.on || a.midi - b.midi);
  // chords: same quantised onset
  const groups = []; for (const it of items) { const g = groups[groups.length - 1]; if (g && g.on === it.on) { g.m.push(it.midi); g.len = Math.max(g.len, it.len); } else groups.push({ on: it.on, m: [it.midi], len: it.len }); }
  // monophonic cut: a group ends where the next one starts
  for (let k = 0; k < groups.length - 1; k++) groups[k].len = Math.max(grid, Math.min(groups[k].len, groups[k + 1].on - groups[k].on));
  const out = []; let t = 0, pos = o.pos || 0; const pitchOf = n => { const s = spellMidi(n, ks); return 'CDEFGAB'[s.step] + ['bb', 'b', '', '#', 'x'][s.alter + 2] + s.oct; };
  const emit = (len, mk) => { // split by measure and by notatable values
    while (len > 0) {
      const room = cap - pos, take = Math.min(len, room > 0 ? room : cap), parts = splitLength(take, pos, beat);
      parts.forEach((pt, i) => { const last = i === parts.length - 1 && take === len; out.push(mk(pt, !last)); });
      pos = (pos + take) % cap; len -= take; if (!parts.length) break;
    }
  };
  for (const g of groups) {
    if (g.on > t) emit(g.on - t, pt => ({ k: 'r', d: pt.d, ...(pt.dt ? { dt: pt.dt } : {}) }));
    const ps = g.m.map(pitchOf);
    emit(g.len, (pt, tie) => { const e = ps.length > 1 ? { k: 'c', p: ps.slice(), d: pt.d } : { k: 'n', p: ps[0], d: pt.d }; if (pt.dt) e.dt = pt.dt; if (tie) e.tie = 1; return e; });
    t = g.on + g.len;
  }
  return out;
}
// "c4 d#4 [c4 e4 g4] r e" -> [{rest:true},{midis:[..]}|{name,...}]. Names without octave return {step, alter}.
export function parseTyped(text) {
  const out = []; for (const raw of text.trim().match(/\[[^\]]*\]|\S+/g) || []) {
    const tok = raw.replace(/^\[|\]$/g, '').trim(); if (/^r(est)?$/i.test(tok)) { out.push({ rest: true }); continue; }
    const parts = tok.split(/[+,\s]+/).filter(Boolean); if (!parts.length || !parts.every(p => /^[a-gA-G](##|x|#|bb|b|n)?-?\d?$/.test(p))) return { error: raw };
    out.push({ names: parts });
  }
  return out;
}

export function mountPiano(host, ctx) {
  host.innerHTML = `<div class="se-bar pn-bar"><b>Play it in</b>
<button data-pn="keys" class="on">Piano</button><button data-pn="type">Type notes</button><button data-pn="drums">Drums</button><button data-pn="frets">Guitar frets</button>
<span class="se-dim">MIDI keyboard</span><select class="pn-dev" aria-label="MIDI keyboard"><option value="">None found</option></select>
<select class="pn-ch" aria-label="MIDI channel"><option value="">All channels</option>${Array.from({ length: 16 }, (_, i) => `<option value="${i}">Channel ${i + 1}</option>`).join('')}</select>
<select class="pn-mode" aria-label="Entry mode"><option value="step">Step by step</option><option value="rec">Record in time</option></select>
<select class="pn-grid" aria-label="Round to"><option value="${TPQ / 2}">Eighth</option><option value="${TPQ / 4}" selected>Sixteenth</option><option value="${TPQ / 8}">32nd</option><option value="${TPQ / 3}">Triplet eighth</option><option value="${TPQ}">Quarter</option></select>
<label class="se-dim"><input type="checkbox" class="pn-click" checked> Click</label><button class="pn-rec" hidden>Record</button>
<button class="pn-rest" title="Rest">Rest</button><button class="pn-tie" title="Tie to the next note">Tie</button><button class="pn-rep" title="Repeat the last note or chord (Alt+R)">Repeat</button><button class="pn-bs" title="Delete the last entered note">Back</button><button class="pn-hide" title="Hide the piano">Hide</button></div>
<div class="pn-body"><div class="pn-pane" data-pane="keys"><div class="pn-scroll" tabindex="0" aria-label="Piano keyboard. Letters Z to M play the lower octave, Q to P the upper one."></div><div class="se-dim pn-hint">Click or touch the keys. Press harder (lower on the key) for louder. Several fingers make a chord. Computer keys: Z X C V B N M and Q W E R T Y U. [ and ] change octave.</div></div>
<div class="pn-pane" data-pane="type" hidden><input class="pn-text" type="text" placeholder="c4 d4 e4 [c4 e4 g4] r  then Enter" size="48" aria-label="Note names"><button class="pn-go">Enter notes</button><div class="se-dim">Letters A-G, # or b, then the octave. [c4 e4 g4] or c4+e4+g4 is a chord, r is a rest. The length is the note length chosen above.</div></div>
<div class="pn-pane" data-pane="drums" hidden><div class="pn-pads"></div><div class="se-dim">Pads enter notes on a drum staff. Computer keys are shown on the pads.</div></div>
<div class="pn-pane" data-pane="frets" hidden><div class="pn-fret"></div><div class="se-dim">Pick a string and fret to enter a note on a guitar staff. The pitch follows the tuning and capo.</div></div></div>`;
  const $ = s => host.querySelector(s), $$ = s => [...host.querySelectorAll(s)];
  const keysEl = $('.pn-scroll'); let base = 48, held = new Set(), pending = [], timer = 0, midiIn = null, rec = null, audio = null, mapKeys = new Map();
  // ---- keyboard drawing: 88 keys A0 (21) .. C8 (108)
  const W = 24, first = 21, last = 108; let wx = 0; const els = new Map();
  keysEl.style.cssText = 'position:relative;height:88px;overflow-x:auto;overflow-y:hidden;background:#111';
  const inner = document.createElement('div'); inner.style.cssText = 'position:relative;height:88px'; keysEl.append(inner);
  for (let n = first; n <= last; n++) if (!isBlack(n)) { const k = document.createElement('div'); k.className = 'pn-key w'; k.style.cssText = `position:absolute;left:${wx}px;width:${W - 1}px;height:88px;top:0`; k.dataset.n = n; if (n % 12 === 0) { const l = document.createElement('span'); l.textContent = 'C' + (n / 12 - 1); k.append(l); } inner.append(k); els.set(n, k); wx += W; }
  let bx = 0; for (let n = first; n <= last; n++) { if (!isBlack(n)) { bx += W; continue; } const k = document.createElement('div'); k.className = 'pn-key b'; k.style.cssText = `position:absolute;left:${bx - W * 0.3}px;width:${W * 0.6}px;height:54px;top:0`; k.dataset.n = n; inner.append(k); els.set(n, k); }
  inner.style.width = wx + 'px';
  const scrollTo = n => { const k = els.get(n); if (k) keysEl.scrollLeft = Math.max(0, parseFloat(k.style.left) - 40); }; scrollTo(48);
  const lit = (n, on) => els.get(n)?.classList.toggle('down', on);
  // ---- entering
  const staff = () => ctx.ed().staves[ctx.ed().cur.s] || {};
  const sound = (n, vel = 90) => { ctx.preview(n, vel, staff().kind === 'perc' || staff().clef === 'p' ? 9 : undefined); };
  function commit() {
    timer = 0; if (!pending.length) return; const list = [...new Set(pending)].sort((a, b) => a - b); pending = [];
    ctx.run(() => { const ed = ctx.ed(); const perc = staff().kind === 'perc' || staff().clef === 'p'; if (perc) { for (const [i, n] of list.entries()) ed.enterDrum(n, i > 0) || ed.enterMidi(n, i > 0); } else { ed.enterMidi(list[0] + (staff().trans || 0) * 0, false); for (const n of list.slice(1)) ed.enterMidi(n, true); } });
  }
  function noteOn(n, vel = 90) {
    if (held.has(n)) return; held.add(n); lit(n, true); sound(n, vel);
    if (rec) { if (rec.t0 === null) rec.t0 = performance.now(); rec.open.set(n, { midi: n, t: performance.now() - rec.t0 }); return; }
    pending.push(n); clearTimeout(timer); timer = 0;
  }
  function noteOff(n) {
    if (!held.delete(n)) return; lit(n, false);
    if (rec) { const o = rec.open.get(n); if (o) { rec.open.delete(n); o.d = performance.now() - rec.t0 - o.t; rec.notes.push(o); } return; }
    if (!held.size) timer = setTimeout(commit, 70);
  }
  // ---- pointer on keys: each pointer holds one key; sliding to another key moves the note
  const down = new Map();
  keysEl.addEventListener('pointerdown', e => {
    const k = e.target.closest('.pn-key'); if (!k) return; e.preventDefault(); keysEl.setPointerCapture?.(e.pointerId);
    const r = k.getBoundingClientRect(), vel = Math.max(25, Math.min(127, Math.round(25 + 102 * ((e.clientY - r.top) / r.height)))); const n = +k.dataset.n; down.set(e.pointerId, n); noteOn(n, vel);
  });
  const up = e => { const n = down.get(e.pointerId); if (n !== undefined) { down.delete(e.pointerId); noteOff(n); } };
  keysEl.addEventListener('pointerup', up); keysEl.addEventListener('pointercancel', up); keysEl.addEventListener('lostpointercapture', up);
  keysEl.addEventListener('pointermove', e => { if (!down.has(e.pointerId)) return; const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.pn-key'); if (t && +t.dataset.n !== down.get(e.pointerId)) { const old = down.get(e.pointerId); down.set(e.pointerId, +t.dataset.n); noteOff(old); noteOn(+t.dataset.n, 80); } });
  keysEl.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const k = e.key.toLowerCase();
    if (k === '[') { base = Math.max(12, base - 12); scrollTo(base); e.preventDefault(); return; } if (k === ']') { base = Math.min(96, base + 12); scrollTo(base); e.preventDefault(); return; }
    if (k in KEYMAP && !e.repeat) { e.preventDefault(); e.stopPropagation(); const n = base + KEYMAP[k]; mapKeys.set(e.code, n); noteOn(n, 90); }
  });
  keysEl.addEventListener('keyup', e => { const n = mapKeys.get(e.code); if (n !== undefined) { mapKeys.delete(e.code); noteOff(n); } });
  // ---- tabs
  const show = name => { for (const b of $$('[data-pn]')) b.classList.toggle('on', b.dataset.pn === name); for (const p of $$('[data-pane]')) p.hidden = p.dataset.pane !== name; if (name === 'drums') buildDrums(); if (name === 'frets') buildFrets(); if (name === 'type') $('.pn-text').focus(); };
  for (const b of $$('[data-pn]')) b.onclick = () => show(b.dataset.pn);
  // ---- type notes
  const typed = () => {
    const toks = parseTyped($('.pn-text').value); if (toks.error) { ctx.say('I could not read "' + toks.error + '". Notes look like c4, f#3 or bb2; r is a rest.'); return; }
    ctx.run(() => { const ed = ctx.ed(); for (const t of toks) { if (t.rest) ed.enterRest(); else t.names.forEach((nm, i) => ed.enterName(nm, i > 0)); } }); $('.pn-text').value = ''; ctx.say('Entered ' + toks.length + ' item' + (toks.length === 1 ? '' : 's') + '.');
  };
  $('.pn-go').onclick = typed; $('.pn-text').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') typed(); };
  // ---- drums
  function buildDrums() {
    const box = $('.pn-pads'); box.textContent = ''; const ed = ctx.ed(); if (!ed) return; const map = ed.drumMap();
    if (!(staff().kind === 'perc' || staff().clef === 'p')) { const p = document.createElement('p'); p.className = 'se-dim'; p.textContent = 'The current staff is not a drum staff. Pads still enter notes; pick a staff with the Percussion clef for proper drum notation.'; box.append(p); }
    for (const d of map) { const b = document.createElement('button'); b.className = 'pn-pad'; b.textContent = d.name + (d.key ? ' [' + d.key + ']' : ''); b.onpointerdown = e => { e.preventDefault(); sound(d.midi, 100); ctx.run(() => ctx.ed().enterDrum(d.midi, false)); }; box.append(b); }
    box.onkeydown = e => { const d = map.find(x => x.key === e.key); if (d) { e.preventDefault(); e.stopPropagation(); sound(d.midi, 100); ctx.run(() => ctx.ed().enterDrum(d.midi, false)); } };
  }
  function buildFrets() {
    const box = $('.pn-fret'); box.textContent = ''; const ed = ctx.ed(); if (!ed) return; const tun = ed.tuning(), nfr = staff().tab?.frets ? Math.min(staff().tab.frets, 24) : 15;
    for (let str = 1; str <= tun.length; str++) { const row = document.createElement('div'); row.className = 'pn-frow'; const l = document.createElement('span'); l.className = 'se-dim'; l.textContent = 'String ' + str + ' (' + tun[tun.length - str] + ')'; row.append(l); for (let f = 0; f <= nfr; f++) { const b = document.createElement('button'); b.textContent = f; b.onclick = () => { ctx.run(() => { const n = ctx.ed().enterFret(str, f, false); if (n != null) sound(n, 90); }); }; row.append(b); } box.append(row); }
  }
  // ---- hands-free
  $('.pn-rest').onclick = () => ctx.run(() => ctx.ed().enterRest());
  $('.pn-tie').onclick = () => ctx.run(() => ctx.ed().tieLast());
  $('.pn-rep').onclick = () => ctx.run(() => ctx.ed().repeatLast());
  $('.pn-bs').onclick = () => ctx.run(() => ctx.ed().deleteSelection());
  $('.pn-hide').onclick = () => ctx.hide();
  // ---- Web MIDI
  async function initMidi() {
    const sel = $('.pn-dev'); if (!navigator.requestMIDIAccess) { sel.innerHTML = '<option value="">Not available in this browser</option>'; sel.disabled = true; return; }
    try { midiIn = await navigator.requestMIDIAccess({ sysex: false }); } catch { sel.innerHTML = '<option value="">Not allowed (use the on-screen keys)</option>'; sel.disabled = true; return; }
    const refill = () => { const keep = sel.value; sel.innerHTML = '<option value="">' + (midiIn.inputs.size ? 'Choose…' : 'None found') + '</option>'; for (const i of midiIn.inputs.values()) { const o = document.createElement('option'); o.value = i.id; o.textContent = i.name; sel.append(o); } if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep; else if (midiIn.inputs.size === 1) { sel.selectedIndex = 1; attach(); } };
    const attach = () => { for (const i of midiIn.inputs.values()) i.onmidimessage = i.id === sel.value ? onMidi : null; if (sel.value) ctx.say('MIDI keyboard connected. Play to enter notes.'); };
    midiIn.onstatechange = refill; sel.onchange = attach; refill();
  }
  function onMidi(m) {
    const [st, a, b] = m.data, ch = st & 15, want = $('.pn-ch').value; if (want !== '' && +want !== ch) return; const cmd = st & 0xF0;
    if (cmd === 0x90 && b > 0) noteOn(a, b); else if (cmd === 0x80 || (cmd === 0x90 && b === 0)) noteOff(a);
  }
  // ---- recording in time
  const beep = (hi) => { try { audio ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)(); const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = hi ? 1500 : 1000; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.04); } catch { /* no audio */ } };
  $('.pn-mode').onchange = () => { $('.pn-rec').hidden = $('.pn-mode').value !== 'rec'; };
  $('.pn-rec').onclick = () => {
    const btn = $('.pn-rec'); if (rec) { stopRec(); return; }
    const ed = ctx.ed(); const st = ed.state(ed.cur.m), tempo = st.tmp || 120, beatMs = 60000 / tempo, beats = st.ts[0];
    rec = { notes: [], open: new Map(), t0: null, tempo, timers: [] }; btn.textContent = 'Stop'; btn.classList.add('on'); ctx.say('Get ready… ' + beats + ' count-in clicks, then play.');
    const click = $('.pn-click').checked;
    for (let i = 0; i < beats; i++) rec.timers.push(setTimeout(() => { if (click) beep(i === 0); }, i * beatMs));
    rec.timers.push(setTimeout(() => { if (rec) { rec.t0 = performance.now(); ctx.say('Recording. Press Stop when you are done.'); const tick = () => { if (!rec) return; if (click) beep(false); rec.timers.push(setTimeout(tick, beatMs)); }; rec.timers.push(setTimeout(tick, beatMs)); } }, beats * beatMs));
  };
  function stopRec() {
    const r = rec; rec = null; r.timers.forEach(clearTimeout); const btn = $('.pn-rec'); btn.textContent = 'Record'; btn.classList.remove('on');
    for (const [, o] of r.open) { o.d = performance.now() - (r.t0 || performance.now()) - o.t; r.notes.push(o); } held.clear(); for (const e of els.values()) e.classList.remove('down');
    if (!r.notes.length) { ctx.say('Nothing was played.'); return; }
    const ed = ctx.ed(), st = ed.state(ed.cur.m), staffTrans = staff().trans || 0;
    const evs = recordToEvents(r.notes.map(n => ({ ...n, midi: n.midi - staffTrans })), { tempo: r.tempo, grid: +$('.pn-grid').value, pos: ed.tickOf(ed.cur.m, ed.cur.s, ed.cur.v, ed.cur.i), cap: Math.round(WHOLE * st.ts[0] / st.ts[1]), beat: TPQ, ks: st.ks });
    ctx.run(() => ed.insertEvents(evs)); ctx.say('Recorded ' + r.notes.length + ' notes, rounded to the chosen grid. Undo (Ctrl+Z) puts it back.');
  }
  initMidi();
  let sig = ''; return { show, refresh() { const ed = ctx.ed(); if (!ed) return; const st = staff(), g = ed.cur.s + '|' + JSON.stringify([st.perc, st.tab, st.kind, st.clef]); if (g === sig) return; sig = g; const tab = $('[data-pn].on')?.dataset.pn; if (tab === 'drums') buildDrums(); if (tab === 'frets') buildFrets(); }, noteOn, noteOff, typed, destroy() { for (const t of rec?.timers || []) clearTimeout(t); if (midiIn) for (const i of midiIn.inputs.values()) i.onmidimessage = null; try { audio?.close(); } catch { /* ignore */ } } };
}
