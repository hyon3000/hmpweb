// "Suggested chord" strip under the score view (score editor panel). MIT.
// Read-only: it looks at the notes of the selection, the cursor or the playing measure and shows a short chord suggestion.
// It never edits the score and never adds chord symbols to it. All analysis lives in score-chords.mjs.
import { recognizeChord, notesAt, notesOfEvents, cursorTick, newCtx, NAME_STYLES } from './score-chords.mjs?v=ebb8ffbf';
import { measureLen } from './score-model.mjs?v=ea6c3712';

const STYLE_LABEL = { standard: 'C Cm Cmaj7', jazz: 'C C- CΔ7', roman: 'I ii V7 (Roman)', nashville: '1 2m 5⁷ (Nashville)' };
const LEVEL_TXT = { high: 'Confident', medium: 'Fairly sure', low: 'Not sure' }, LEVEL_COL = { high: '#4caf50', medium: '#e0b030', low: '#d0603a', none: '#667' };
const CSS = `#dlg-score-editor .se-chords{flex:none;background:#1b1e24;border-top:1px solid #333a44;font-size:13px}
#dlg-score-editor .se-chords .sc-head{display:flex;align-items:center;gap:8px;padding:2px 8px}
#dlg-score-editor .se-chords .sc-tog{font-size:12px;padding:1px 8px}
#dlg-score-editor .se-chords .sc-mini{color:#cfd6e0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#dlg-score-editor .se-chords .sc-body{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;padding:2px 8px 6px}
#dlg-score-editor .se-chords .sc-main{font-size:24px;font-weight:600;line-height:1.1;color:#fff;letter-spacing:.2px}
#dlg-score-editor .se-chords .sc-dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;vertical-align:middle}
#dlg-score-editor .se-chords .sc-alt{color:#aab4c2;font-size:14px}
#dlg-score-editor .se-chords .sc-notes{color:#9aa;font-size:13px}
#dlg-score-editor .se-chords .sc-ctl{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-left:auto;font-size:12px;color:#9aa}
#dlg-score-editor .se-chords .sc-txt{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 14px;min-width:0}
#dlg-score-editor .se-chords [hidden]{display:none!important}`;
const store = {
  get(k, d) { try { const v = localStorage.getItem('hmp.score.chords.' + k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hmp.score.chords.' + k, v); } catch { /* private mode: just not remembered */ } },
};

// api: { ed: () => ScoreEditor | null, playM: () => measure index being played | null }
export function mountChordStrip(dlg, api) {
  const host = dlg.querySelector('.se-main'); if (!host) return { destroy() {}, update() {} };
  if (!document.getElementById('se-chords-css')) { const st = document.createElement('style'); st.id = 'se-chords-css'; st.textContent = CSS; document.head.append(st); }
  const el = document.createElement('div'); el.className = 'se-chords'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Suggested chord');
  el.innerHTML = `<div class="sc-head"><button class="sc-tog" aria-expanded="true" title="Show or hide the chord suggestion">Suggested chord</button><span class="sc-mini" hidden></span></div>
<div class="sc-body"><span class="sc-txt"><span class="sc-main" aria-live="polite"></span><span class="sc-alt"></span><span class="sc-notes"></span></span>
<span class="sc-ctl"><select class="sc-style" aria-label="Chord naming style" title="How chord names are written">${NAME_STYLES.map(s => `<option value="${s}">${STYLE_LABEL[s]}</option>`).join('')}</select>
<label title="While the music plays, show the chord of the measure that is playing"><input type="checkbox" class="sc-follow"> Follow playback</label><button class="sc-copy" title="Copy the suggested chord as text">Copy</button><span class="sc-msg" role="status"></span></span></div>`;
  host.after(el);
  const q = s => el.querySelector(s), tog = q('.sc-tog'), body = q('.sc-body'), mini = q('.sc-mini'), main = q('.sc-main'), alt = q('.sc-alt'), notesEl = q('.sc-notes'), selStyle = q('.sc-style'), follow = q('.sc-follow'), copy = q('.sc-copy'), msg = q('.sc-msg');
  let collapsed = store.get('collapsed', '0') === '1', last = null, sig = '', timer = 0, msgT = 0, lastText = '';
  selStyle.value = NAME_STYLES.includes(store.get('style', 'standard')) ? store.get('style', 'standard') : 'standard'; follow.checked = store.get('follow', '1') === '1';
  const applyCollapsed = () => { body.hidden = collapsed; mini.hidden = !collapsed; tog.setAttribute('aria-expanded', String(!collapsed)); tog.textContent = (collapsed ? '▸ ' : '▾ ') + 'Suggested chord'; };
  applyCollapsed();
  tog.onclick = () => { collapsed = !collapsed; store.set('collapsed', collapsed ? '1' : '0'); applyCollapsed(); };
  selStyle.onchange = () => { store.set('style', selStyle.value); sig = ''; tick(); };
  follow.onchange = () => { store.set('follow', follow.checked ? '1' : '0'); sig = ''; tick(); };
  const flash = t => { msg.textContent = t; clearTimeout(msgT); msgT = setTimeout(() => { msg.textContent = ''; }, 2500); };
  copy.onclick = async () => {
    if (!lastText) { flash('Nothing to copy yet.'); return; }
    try { if (navigator.clipboard && window.isSecureContext !== false) { await navigator.clipboard.writeText(lastText); flash('Copied.'); return; } } catch { /* try the older way */ }
    try { const ta = document.createElement('textarea'); ta.value = lastText; ta.style.cssText = 'position:fixed;left:-999px;top:0'; document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); if (ok) { flash('Copied.'); return; } } catch { /* fall through */ }
    try { const r = document.createRange(); r.selectNodeContents(main); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } catch { /* ignore */ }
    flash('Press Ctrl+C to copy the selected text.');
  };

  // ---- collect notes
  const staffTrans = (ed, m, s) => { // concert-pitch shift of staff s at measure m: staff value, or the latest play-state change since the block start
    let t = ed.staves[s]?.trans | 0;
    for (let x = m, lo = Math.max(0, m - (m % 64)); x >= lo; x--) { let mm = null; try { mm = ed.store.has(x) ? ed.M(x) : null; } catch { mm = null; } const v = mm && mm.ps && mm.ps[s] && mm.ps[s].trans; if (v !== undefined && v !== null) return v | 0; }
    return t;
  };
  const ctxAt = (ed, m) => { let ks = 0; try { ks = ed.state(m).ks | 0; } catch { /* not loaded yet */ } const c = newCtx(ed.staves, { fifths: ks, trans: ed.staves.map((_, s) => staffTrans(ed, m, s)) }); try { c.ts = ed.state(m).ts; } catch { /* default */ } return c; };
  function gather(ed) {
    const pm = api.playM(), style = selStyle.value;
    if (pm != null && follow.checked) {
      const m = ed.store.has(pm) ? ed.M(pm) : null; if (!m) return null; const c = ctxAt(ed, pm);
      return { src: 'measure ' + (pm + 1) + ' (playing)', fifths: c.fifths, pitches: notesAt(m, c, 0, Math.max(1, measureLen(m, c.ts))), style };
    }
    if (ed.sel.size) {
      const list = []; let m0 = null, c0 = null;
      for (const r of ed.selected()) { if (!ed.store.has(r[0])) continue; const e = ed.eventAt(r); if (!e) continue; if (m0 === null) { m0 = r[0]; c0 = ctxAt(ed, m0); } list.push({ e, trans: c0.trans[r[1]] | 0 }); }
      return { src: 'selected notes', fifths: c0 ? c0.fifths : 0, pitches: notesOfEvents(list), style, sel: true };
    }
    const c = ed.cur; if (!ed.store.has(c.m)) return null; const m = ed.M(c.m), vv = m.v[c.s] && m.v[c.s][c.v]; if (!vv) return { src: '', fifths: 0, pitches: [], style };
    const cx = ctxAt(ed, c.m), t = cursorTick(vv, c.i);
    return { src: 'measure ' + (c.m + 1), fifths: cx.fifths, pitches: notesAt(m, cx, t, t + 1), style };
  }
  function show(r, g) {
    last = r; const dot = col => `<span class="sc-dot" style="background:${col}" title=""></span>`;
    alt.textContent = ''; notesEl.textContent = '';
    if (!g || r.empty) {
      main.textContent = 'No notes here'; alt.textContent = g ? 'Click a note, or select some notes, to see a chord suggestion.' : 'Open or start a score to see chord suggestions.'; mini.textContent = ' — No notes here'; lastText = ''; return;
    }
    main.innerHTML = dot(LEVEL_COL[r.level] || LEVEL_COL.none); main.firstChild.title = (LEVEL_TXT[r.level] || '') + (r.confidence != null ? ' (' + Math.round(r.confidence * 100) + '%)' : ''); main.append(document.createTextNode(r.name));
    const alts = r.candidates.slice(1, 3).map(c => c.name); alt.textContent = alts.length ? '·  alt: ' + alts.join(', ') : '';
    const approx = r.microtonal ? '  (quarter tones counted as the nearest note, so this is approximate)' : '';
    notesEl.textContent = 'Notes: ' + r.noteText + approx + (g.src ? '  ·  ' + g.src : '');
    mini.textContent = ' — ' + r.name + (alts.length ? '  ·  alt: ' + alts.join(', ') : '');
    lastText = r.name + (alts.length ? '  (alt: ' + alts.join(', ') + ')' : '');
  }
  function tick() {
    if (!el.isConnected) { clearInterval(timer); return; }
    if (dlg.getClientRects().length === 0) return;
    const ed = api.ed();
    let s; try { s = ed ? [ed.store.rev, ed.sel.size, ed.sel.size < 200 ? [...ed.sel].join(',') : '', ed.cur.m, ed.cur.s, ed.cur.v, ed.cur.i, api.playM(), selStyle.value, follow.checked, ed.store.count].join('|') : 'none'; } catch { s = 'err'; }
    if (s === sig) return; sig = s;
    if (!ed) { show({ empty: true }, null); return; }
    let g; try { g = gather(ed); } catch (e) { g = null; console.warn('[score] chord strip', e); }
    if (!g) { sig = ''; return; } // measures still loading: look again next time
    show(recognizeChord(g.pitches, { fifths: g.fifths, style: g.style }), g);
  }
  timer = setInterval(tick, 200); tick();
  return { update() { sig = ''; tick(); }, destroy() { clearInterval(timer); el.remove(); }, get text() { return lastText; }, get last() { return last; } };
}
