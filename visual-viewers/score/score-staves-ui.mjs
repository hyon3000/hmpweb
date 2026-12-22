// Panel UI for staves (add / delete / group / show-hide) and hidden objects. MIT.
// ctx: { dlg, getEd, run, say, call, schedule, clefs:[[id,name]...], gm:[names] }
import { addStaffAt, deleteStaffAt, countStaffNotes, groupNames, setStaffShown, hideEvents } from './score-staves.mjs?v=587e1d00';

export function mountStaffTools(ctx) {
  const { dlg, getEd, run, say, call, schedule } = ctx;
  const bar = dlg.querySelector('#se-stv'); if (!bar) return null;
  let showHidden = false, lastEd = null;
  const el = (tag, o = {}, ...kids) => { const e = Object.assign(document.createElement(tag), o); e.append(...kids); return e; };
  const btn = (txt, fn, tip) => { const b = el('button', { textContent: txt, title: tip || '' }); b.onclick = () => { fn(); }; return b; };
  const sel = el('select', { id: 'se-staffsel', title: 'The staff you are editing' });
  sel.onchange = () => run(() => { const ed = getEd(); ed.setCursor(ed.cur.m, +sel.value, 0, 0); });
  const chk = el('input', { type: 'checkbox', id: 'se-showhid' });
  chk.onchange = () => setShowHidden(chk.checked);
  async function setShowHidden(v) { showHidden = v; chk.checked = v; await call('setView', { view: { showHidden: v } }); schedule(); say(v ? 'Hidden objects and staves are shown in grey. Select one and press Unhide (or tick Visible in its settings) to bring it back.' : 'Hidden objects are hidden again.'); }
  const needSel = () => { const ed = getEd(); if (!ed || !ed.sel.size) { say('Select the notes or marks you want to hide first. Press Show hidden to find ones that are already hidden.'); return false; } return true; };
  const hide = n => { if (needSel()) run(() => { const ed = getEd(), c = ed.sel.size; hideEvents(ed, n); say(n === 2 ? c + ' object(s) hidden and muted. They stay in the file.' : c + ' object(s) hidden. They still play. Use Show hidden to see them again.'); }); };
  const unhide = () => { if (needSel()) run(() => { const ed = getEd(), c = ed.sel.size; hideEvents(ed, 0); say(c + ' object(s) are visible again.'); }); };
  bar.append(el('span', { className: 'se-dim', textContent: 'Staves' }), el('label', { className: 'se-dim' }, 'Editing ', sel),
    btn('Add staff…', () => addDialog(), 'Add a new empty staff above or below the current one'), btn('Delete staff…', () => delDialog(), 'Remove the current staff and its notes (you can undo this)'),
    btn('Staves…', () => listDialog(), 'See all staves: show or hide each one, and which ones are overlaid in a group'),
    el('span', { className: 'se-dim', textContent: 'Objects' }),
    btn('Hide', () => hide(1), 'Hide the selected notes or marks. They are not drawn in the reading view but still play (key H).'), btn('Hide + mute', () => hide(2), 'Hide the selected objects and also stop them from playing or exporting (Shift+H)'), btn('Unhide', unhide, 'Make the selected hidden objects visible again'),
    el('label', { className: 'se-dim', title: 'Show hidden objects and staves in grey so you can select them' }, chk, ' Show hidden'));

  function modal(title, build, okText, onOk) {
    const d = el('dialog', { className: 'se-dlg' }); d.append(el('h2', { textContent: title }));
    const body = el('div', { className: 'se-dlg-body' }); d.append(body); build(body);
    const b = el('div', { className: 'se-bar' }), o = el('button', { textContent: okText }), c = el('button', { textContent: 'Cancel' }); if (okText) b.append(o); b.append(c); d.append(b);
    const close = () => { d.close(); d.remove(); };
    o.onclick = () => { if (onOk() !== false) close(); }; c.onclick = close; d.addEventListener('cancel', e => { e.preventDefault(); close(); }); d.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && okText && /^(INPUT|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox') { e.preventDefault(); o.click(); } });
    dlg.append(d); d.showModal(); return d;
  }
  const field = (label, input) => el('label', { className: 'se-dim', style: 'display:block;margin:6px 0' }, label + ' ', input);
  const select = (opts, v) => { const s = el('select'); for (const [k, n] of opts) s.append(el('option', { value: k, textContent: n })); s.value = v; return s; };
  const groupSelect = (cur) => {
    const ed = getEd(), names = groupNames(ed.staves), s = select([['', 'None (own staff lines)'], ...names.map(n => [n, n]), ['__new', 'New group…']], cur || '');
    const t = el('input', { type: 'text', placeholder: 'Name of the new group', hidden: true }); s.onchange = () => { t.hidden = s.value !== '__new'; };
    const wrap = el('span'); wrap.append(s, t); wrap.value = () => (s.value === '__new' ? t.value.trim() : s.value); return wrap;
  };

  function addDialog() {
    const ed = getEd(); if (!ed) return;
    const name = el('input', { type: 'text', value: 'Staff ' + (ed.staves.length + 1) }), clef = select(ctx.clefs, 'g'), pos = select([['below', 'Below the current staff'], ['above', 'Above the current staff']], 'below');
    const prog = select(ctx.gm.map((n, i) => [i, i + 1 + ' ' + n]), '0'), ch = el('input', { type: 'number', min: 0, max: 15, placeholder: 'automatic', style: 'width:80px' }), grp = groupSelect('');
    modal('Add staff', b => b.append(field('Name', name), field('Clef', clef), field('Sound', prog), field('MIDI channel (0-15)', ch), field('Place it', pos), field('Overlay with a group', grp),
      el('p', { className: 'se-dim', textContent: 'The new staff is empty. Choosing a group draws it on the same staff lines as the other staves of that group.' })), 'Add staff', () => {
      run(() => { const e = getEd(), at = e.cur.s + (pos.value === 'below' ? 1 : 0); addStaffAt(e, at, { name: name.value.trim() || undefined, clef: clef.value, prog: +prog.value, ch: ch.value === '' ? undefined : +ch.value, group: grp.value() || undefined }); say('Added “' + e.staves[at].name + '”. You can undo this.'); });
    });
  }
  function delDialog() {
    const ed = getEd(); if (!ed) return; if (ed.staves.length <= 1) { say('A score needs at least one staff, so this one cannot be deleted.'); return; }
    const s = ed.cur.s, name = ed.staves[s].name || 'Staff ' + (s + 1), p = el('p', { textContent: 'Counting the notes…' });
    modal('Delete staff', b => b.append(p), 'Delete', () => { run(() => { const e = getEd(); deleteStaffAt(e, s); say('Deleted “' + name + '”. Use Undo to bring it back.'); }); });
    countStaffNotes(ed, s).then(r => { p.textContent = 'Delete “' + name + '”? It holds ' + (r.complete ? '' : 'at least ') + r.notes.toLocaleString() + ' note' + (r.notes === 1 ? '' : 's') + (r.complete ? '' : ' in the first ' + r.measures.toLocaleString() + ' measures') + '. You can undo this.'; }).catch(() => { p.textContent = 'Delete “' + name + '” and everything on it? You can undo this.'; });
  }
  function listDialog() {
    const ed = getEd(); if (!ed) return;
    const d = modal('Staves', b => { const draw = () => { b.textContent = ''; ed.staves.forEach((s, i) => {
      const row = el('div', { style: 'display:flex;gap:8px;align-items:center;margin:4px 0' });
      const eye = el('button', { textContent: s.vis === 0 ? '🚫 hidden' : '👁 shown', title: s.vis === 0 ? 'Show this staff again' : 'Hide this staff (it still plays)' }); eye.onclick = () => run(() => { setStaffShown(ed, i, s.vis === 0); draw(); });
      const g = el('select'); const names = groupNames(ed.staves); for (const [k, n] of [['', 'No group'], ...names.map(x => [x, '▤ ' + x]), ['__new', 'New group…']]) g.append(el('option', { value: k, textContent: n })); g.value = s.ovg || '';
      g.onchange = () => { let v = g.value; if (v === '__new') { v = (prompt('Name of the new group') || '').trim(); if (!v) { g.value = s.ovg || ''; return; } } run(() => { ed.setStaff(i, { ovg: v || undefined }); draw(); }); };
      const go = el('button', { textContent: i === ed.cur.s ? 'Editing' : 'Edit this', disabled: i === ed.cur.s }); go.onclick = () => run(() => { ed.setCursor(ed.cur.m, i, 0, 0); draw(); });
      row.append(el('span', { textContent: (i + 1) + '. ' + (s.name || 'Staff'), style: 'min-width:140px' }), el('span', { textContent: s.ovg ? '▤ ' + s.ovg : '', className: 'se-dim', style: 'min-width:80px' }), eye, g, go); b.append(row); }); }; draw(); }, '', () => true);
    void d;
  }

  function refresh() {
    const ed = getEd(); if (ed !== lastEd) { lastEd = ed; if (showHidden) { showHidden = false; chk.checked = false; call('setView', { view: { showHidden: false } }).catch(() => { }); } }
    if (!ed) { sel.textContent = ''; return; }
    const sig = ed.staves.map(s => (s.name || '') + '|' + (s.ovg || '')).join(';');
    if (sel.dataset.sig !== sig) { sel.dataset.sig = sig; sel.textContent = ''; ed.staves.forEach((s, i) => sel.append(el('option', { value: i, textContent: (s.ovg ? '▤ ' : '') + (i + 1) + '. ' + (s.name || 'Staff') }))); }
    sel.value = String(Math.min(ed.cur.s, ed.staves.length - 1));
  }
  return { refresh, setShowHidden, hide, unhide, get showHidden() { return showHidden; } };
}
