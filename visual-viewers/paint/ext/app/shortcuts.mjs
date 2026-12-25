// Customisable keyboard shortcuts (checklist 235): Edit > Keyboard shortcuts… gives every menu command a key of your own,
// shows clashes and resets to the defaults. The choices are kept in Paint's settings.
import { parseKey, eventKey, keyLabel } from '../index.mjs?v=fb98e9f9';
import { store, later } from './store.mjs?v=70f6a263';

/* ---------- pure helpers (node tests) ---------- */
export const idOf = item => item.path.join(' > ');
export const normKey = s => { const k = parseKey(s); return k ? keyLabel(k) : ''; };
// Keys Paint itself uses for tools and view (a custom key that equals one of these takes it over; the dialog says so).
export const RESERVED = new Set([...'BNEVMLWCTGUPHSJORKIZXDQ', '[', ']', 'Space', 'Enter', 'Escape', 'Delete', 'F11']);
// entries: [{ id, label, def }]; custom: { id: 'Ctrl+K' | '' }. Returns the key each command really has: Map id -> normalised key ('' = none).
export function effectiveKeys(entries, custom) {
  const out = new Map();
  for (const e of entries) out.set(e.id, Object.prototype.hasOwnProperty.call(custom, e.id) ? normKey(custom[e.id]) : normKey(e.def));
  return out;
}
// Map id -> [labels of the other commands that have the same key]
export function findClashes(entries, keys) {
  const byKey = new Map();
  for (const e of entries) { const k = keys.get(e.id); if (k) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(e); } }
  const out = new Map();
  const nm = e => String(e.name ?? e.label).replace(/[….]+$/, '').toLowerCase();
  for (const list of byKey.values()) for (const e of list) { const other = list.filter(x => x !== e && nm(x) !== nm(e)); if (other.length) out.set(e.id, other.map(x => x.label)); } // (the same command in two menus is no clash)
  return out;
}

export default {
  id: 'app.shortcuts',
  name: 'Custom keyboard shortcuts',
  setup(paint) {
    const h = paint.ui.h;
    let items = [], byId = new Map(), loaded = null;
    const custom = () => store.get('shortcuts', {});
    const ensure = (fresh = false) => (loaded && !fresh ? loaded : (loaded = Promise.resolve(paint.menuItems()).then(list => {
      items = list.filter(i => i.path[0] !== 'Help'); byId = new Map(items.map(i => [idOf(i), i]));
    }).catch(() => { items = []; })));

    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'Edit', label: 'Keyboard shortcuts…', separator: 'before', run: () => dialog() });
    paint.addCommand({ id: 'app.shortcuts-open', name: 'Open the keyboard shortcuts window', run: () => dialog() });
    paint.addCommand({ id: 'app.shortcuts-reset', name: 'Put all keyboard shortcuts back to the defaults', run: () => { store.del('shortcuts'); } });

    // The keys at work: before Paint's own keys (capture phase of Paint's window).
    later(() => {
      const root = paint.app.dialog; if (!root) return;
      ensure();
      root.addEventListener('keydown', e => {
        const c = custom(); if (!Object.keys(c).length) return;
        const t = e.target; if (t.closest?.('.pt-dlg') || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
        const k = eventKey(e); if (!k.key || ['control', 'shift', 'alt', 'meta'].includes(k.key)) return;
        if (k.key === 'escape') return; // Escape stays with Paint (it closes the "More" box and floating work)
        const pressed = keyLabel(k);
        for (const [id, key] of Object.entries(c)) {
          if (!key || normKey(key) !== pressed) continue;
          const it = byId.get(id); if (!it) continue;
          e.preventDefault(); e.stopPropagation();
          if (it.enabled()) Promise.resolve().then(() => it.run()).catch(err => paint.fail(err));
          return;
        }
        for (const [id, key] of Object.entries(c)) { // a command that was given another key no longer answers to its old one
          const it = byId.get(id); if (!it?.key || normKey(it.key) !== pressed || normKey(key) === pressed) continue;
          if (Object.values(c).some(v => normKey(v) === pressed)) continue;
          e.preventDefault(); e.stopPropagation(); return;
        }
      }, true);
    });

    async function dialog() {
      await ensure(true);
      const entries = items.map(i => ({ id: idOf(i), label: i.path.join(' › '), name: i.label, def: i.key }));
      let recording = null, filter = '';
      const list = h('div', { class: 'pt-app-list', role: 'list' });
      const search = h('input', { type: 'search', class: 'pt-wideinput', placeholder: 'Find a command…', 'aria-label': 'Find a command' });
      const note = h('p', { class: 'pt-hint', textContent: 'Click a shortcut box, then press the keys you want. Backspace clears it. Esc cancels.' });
      const refresh = () => {
        const keys = effectiveKeys(entries, custom()), clashes = findClashes(entries, keys), f = filter.trim().toLowerCase();
        list.replaceChildren(...entries.filter(e => !f || e.label.toLowerCase().includes(f) || (keys.get(e.id) || '').toLowerCase().includes(f)).map(e => {
          const k = keys.get(e.id), isCustom = Object.prototype.hasOwnProperty.call(custom(), e.id), clash = clashes.get(e.id), reserved = isCustom && k && RESERVED.has(k) && !clash;
          const btn = h('button', { type: 'button', class: 'pt-app-key' + (recording === e.id ? ' rec' : ''), textContent: recording === e.id ? 'Press keys…' : k || '(none)', 'aria-label': `Shortcut for ${e.label}` });
          btn.addEventListener('click', () => { recording = e.id; refresh(); list.querySelector('.rec')?.focus(); });
          btn.addEventListener('keydown', ev => {
            if (recording !== e.id) return;
            ev.preventDefault(); ev.stopPropagation();
            const ek = eventKey(ev); if (['control', 'shift', 'alt', 'meta'].includes(ek.key)) return;
            const c = { ...custom() };
            if (ev.key === 'Escape') { recording = null; return refresh(); }
            if (ev.key === 'Backspace' || ev.key === 'Delete') c[e.id] = '';
            else c[e.id] = keyLabel(ek);
            if (normKey(c[e.id]) === normKey(e.def)) delete c[e.id];
            store.set('shortcuts', c); recording = null; refresh();
          });
          const reset = h('button', { type: 'button', class: 'pt-mini', textContent: 'Reset', title: 'Back to the default key', hidden: !isCustom });
          reset.addEventListener('click', () => { const c = { ...custom() }; delete c[e.id]; store.set('shortcuts', c); refresh(); });
          return h('div', { class: 'pt-app-row' + (clash ? ' bad' : ''), role: 'listitem' }, h('span', { class: 'pt-grow', textContent: e.label, title: e.label }),
            clash ? h('span', { class: 'pt-app-warn', textContent: 'Also used by ' + clash.slice(0, 2).join(', ') + (clash.length > 2 ? '…' : '') }) : reserved ? h('span', { class: 'pt-app-warn', textContent: 'Paint also uses this key for a tool' }) : null, btn, reset);
        }));
        const n = [...clashes.keys()].length;
        note.textContent = n ? `${n} commands share a key. Give one of them another key (only the first one runs).` : 'Click a shortcut box, then press the keys you want. Backspace clears it. Esc cancels.';
        note.classList.toggle('pt-app-warn', !!n);
      };
      search.addEventListener('input', () => { filter = search.value; refresh(); });
      refresh();
      const d = paint.dialog('Keyboard shortcuts', { wide: true, body: h('div', {}, search, note, list), buttons: [['Reset all to the defaults', 'reset'], ['Done', 'ok', { primary: true }]], onButton: v => { if (v === 'reset') { store.del('shortcuts'); recording = null; refresh(); return false; } return true; } });
      await d.result;
    }
  },
};
