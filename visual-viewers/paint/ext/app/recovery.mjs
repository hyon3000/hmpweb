// Autosave and crash recovery (checklist 239): every few minutes and when the page is hidden, the pictures with unsaved
// changes are copied into IndexedDB (after a quota check). When Paint opens and a copy is there, it asks "Recover your unsaved
// picture?". The copy is removed after a successful save or a close that was confirmed.
import { store, later, mp } from './store.mjs?v=0';
import { docsFor } from './docs.mjs?v=0';
import { Recovery, idbAdapter, packDoc, unpackDoc, ago, bytesOf } from './recovery-core.mjs?v=0';

export default {
  id: 'app.recovery',
  name: 'Autosave and recovery',
  setup(paint) {
    const h = paint.ui.h, app = paint.app, docs = docsFor(paint);
    let rec = null, timer = 0, changed = false, warned = false, busy = false, debounce = 0;
    const R = () => rec ||= (typeof indexedDB === 'undefined' ? null : new Recovery(idbAdapter()));
    const minutes = () => store.get('autosaveMin', 2);

    // what has unsaved changes right now
    const dirtyDocs = () => docs.tabs.filter(t => docs.info(t).dirty).map(t => { const on = t.id === docs.active; return packDoc(on ? app.doc : t.state.doc, on ? app.fileName : t.state.fileName); });
    async function saveNow() {
      const r = R(); if (!r || busy) return;
      busy = true;
      try {
        // (nothing is committed here: a copy in the background must never put down a floating selection or a text the person is still working on)
        const list = dirtyDocs();
        if (!list.length) { await r.clear(); changed = false; return; }
        let estimate = null; try { estimate = await navigator.storage?.estimate?.(); } catch { /* unknown */ }
        const res = await r.save(list, { estimate });
        if (res.noRoom && !warned) { warned = true; paint.toast(`There is no room for a recovery copy (${mp(bytesOf(list) / 4)}). Save your picture to a file to be safe.`, 'error'); }
        else if (res.saved) changed = false;
      } catch (e) { console.warn('[paint] recovery copy', e); } finally { busy = false; }
    }
    const soon = () => { clearTimeout(debounce); debounce = setTimeout(() => saveNow(), 1500); };
    const clearIfClean = async () => { if (!dirtyDocs().length) { try { await R()?.clear(); } catch { /* fine */ } changed = false; } else soon(); };

    paint.on('history', () => { changed = true; });
    paint.on('close', async () => { clearInterval(timer); try { await R()?.clear(); } catch { /* fine */ } });
    docs.onChange(() => soon());
    paint.addCommand({ id: 'app.autosave-now', name: 'Save a recovery copy now', run: () => saveNow() });
    paint.addMenuItem({ menu: 'File', label: 'Save a recovery copy now', before: 'Print…', run: () => saveNow().then(() => paint.toast('A recovery copy was saved on this device.')) });

    // after a real save: the copy is not needed any more
    const wa = app.writeAs?.bind(app);
    if (wa) app.writeAs = async (...a) => { const ok = await wa(...a); if (ok) await clearIfClean(); return ok; };

    later(() => {
      const root = app.dialog; if (!root) return;
      const arm = () => { clearInterval(timer); const m = minutes(); if (m > 0) timer = setInterval(() => { if (changed) saveNow(); }, Math.max(0.5, m) * 60000); };
      arm(); store.on(k => { if (k === 'autosaveMin') arm(); });
      const hide = () => { if (changed || dirtyDocs().length) saveNow(); };
      addEventListener('pagehide', hide); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hide(); });
      offer();
    });

    // on start: is there something to recover?
    async function offer() {
      const r = R(); if (!r) return;
      let rec_ = null; try { rec_ = await r.load(); } catch { return; }
      if (!rec_?.docs?.length) return;
      const names = rec_.docs.map(d => d.name).join(', ');
      const res = await paint.dialog('Recover your unsaved picture?', { body: h('div', { class: 'pt-msg' }, h('p', { textContent: `Paint found ${rec_.docs.length === 1 ? 'a picture' : rec_.docs.length + ' pictures'} with changes that were not saved (${names}), kept ${ago(Date.now() - rec_.time)}. Maybe Paint or the browser closed unexpectedly.` })), buttons: [['Recover', 'ok', { primary: true }], ['No, throw it away', 'no']] }).result;
      if (res === 'ok') {
        for (const d of rec_.docs) {
          const { doc, name } = unpackDoc(d);
          app.openDoc(doc, name.replace(/(\.[^.]+)?$/, ' (recovered)$1'));
          app.savedStep = { recovered: true }; // so it counts as having changes: closing it asks about saving
          app.shell.sync();
        }
        paint.toast('Your picture is back. Save it to keep it.');
        changed = true; soon();
      } else { try { await r.clear(); } catch { /* fine */ } }
    }
  },
};
