// Batch processing (checklist 237): run a saved action on many pictures. File > Batch… Pictures are picked (or a folder,
// where the browser has the directory picker); results go to a folder, or into one zip download when there is no folder picker.
import { h } from '../../paint-ui.mjs?v=ff480f9c';
import { store } from './store.mjs?v=70f6a263';
import { cleanAction, playSteps } from './actions-core.mjs?v=e0a72cbc';
import { FORMATS, outExt, outputName, uniqueName, isPicture, summaryText } from './batch-core.mjs?v=f845e3e2';

export default {
  id: 'app.batch',
  name: 'Batch processing',
  setup(paint) {
    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'File', label: 'Batch (run an action on many pictures)…', after: 'Open as layers…', run: () => dialog() });
    const dirPicker = () => typeof globalThis.showDirectoryPicker === 'function';

    async function dialog() {
      const actions = store.get('actions', []).map(cleanAction).filter(Boolean);
      if (!actions.length) { await paint.dialog('Batch', { body: h('p', { class: 'pt-msg', textContent: 'A batch runs one of your saved actions on many pictures. Record an action first: Edit > Actions > Record a new action.' }), buttons: [['OK', 'ok', { primary: true }]] }).result; return; }
      const st = { files: [], outDir: null };
      const sel = h('select', { 'aria-label': 'Action' }, actions.map((a, i) => h('option', { value: String(i), textContent: `${a.name} (${a.steps.filter(s => s.on !== false).length} steps)` })));
      const count = h('span', { class: 'pt-hint', textContent: 'No pictures chosen yet.' });
      const setFiles = list => { st.files = list; count.textContent = list.length ? `${list.length} picture${list.length === 1 ? '' : 's'} chosen.` : 'No pictures chosen yet.'; };
      const pick = h('button', { type: 'button', class: 'pt-mini', textContent: 'Choose pictures…' });
      pick.addEventListener('click', async () => { const f = await paint.files.pick(paint.app.openAccept(), true); if (f?.length) setFiles(f); });
      const folder = dirPicker() ? h('button', { type: 'button', class: 'pt-mini', textContent: 'Choose a folder…' }) : null;
      folder?.addEventListener('click', async () => {
        try { const dir = await showDirectoryPicker({ mode: 'read' }); const exts = paint.app.openAccept().split(',').filter(x => x.startsWith('.')).map(x => x.slice(1)), out = [];
          for await (const [name, hd] of dir.entries()) if (hd.kind === 'file' && (isPicture(name, exts))) out.push(await hd.getFile());
          if (!out.length) paint.toast('That folder has no pictures Paint can open.'); else setFiles(out);
        } catch (e) { if (e?.name !== 'AbortError') paint.toast('That folder could not be read. Choose the pictures instead.', 'error'); }
      });
      const outNote = h('span', { class: 'pt-hint', textContent: dirPicker() ? 'Results are saved in a folder you choose.' : 'Your browser cannot save into a folder, so all results come as one zip download.' });
      const outBtn = dirPicker() ? h('button', { type: 'button', class: 'pt-mini', textContent: 'Choose the folder for the results…' }) : null;
      outBtn?.addEventListener('click', async () => { try { st.outDir = await showDirectoryPicker({ mode: 'readwrite' }); outNote.textContent = `Results go to the folder "${st.outDir.name}".`; } catch { /* cancelled */ } });
      const fmt = h('select', { 'aria-label': 'Format' }, FORMATS.map(([v, n]) => h('option', { value: v, textContent: n })));
      const quality = h('input', { type: 'number', min: '10', max: '100', value: '92', 'aria-label': 'Quality' });
      const prefix = h('input', { type: 'text', class: 'pt-wideinput', 'aria-label': 'Start of the name', placeholder: '(nothing)' });
      const suffix = h('input', { type: 'text', class: 'pt-wideinput', value: '-edited', 'aria-label': 'End of the name' });
      const number = h('input', { type: 'checkbox' });
      const body = h('div', { class: 'pt-app-grid' },
        h('label', { textContent: 'Action' }), sel,
        h('label', { textContent: 'Pictures' }), h('div', {}, h('div', { class: 'pt-row' }, pick, folder), count),
        h('label', { textContent: 'Save results' }), h('div', {}, outBtn, outNote),
        h('label', { textContent: 'Format' }), h('div', { class: 'pt-row' }, fmt, h('label', { textContent: 'Quality ' }, quality)),
        h('label', { textContent: 'Name starts with' }), prefix, h('label', { textContent: 'Name ends with' }), suffix,
        h('label', { textContent: 'Add a number' }), h('label', { class: 'pt-check' }, number, ' 001, 002, …'));
      const r = await paint.dialog('Batch', { wide: true, body, buttons: [['Start', 'go', { primary: true }], ['Cancel', 'cancel']], onButton: v => { if (v === 'go' && !st.files.length) { paint.toast('Choose the pictures first.', 'error'); return false; } return true; } }).result;
      if (r !== 'go') return;
      await run(actions[+sel.value], st, { format: fmt.value, quality: Math.min(1, Math.max(0.1, +quality.value / 100 || 0.92)), name: { prefix: prefix.value, suffix: suffix.value, number: number.checked } });
    }

    async function run(action, st, o) {
      const app = paint.app, ac = new AbortController(), taken = new Set();
      const bar = h('i'), line = h('p', { class: 'pt-msg', textContent: 'Starting…' });
      const dlg = paint.dialog('Batch', { body: h('div', {}, line, h('div', { class: 'pt-app-bar' }, bar)), buttons: [['Cancel', 'cancel']], onButton: () => { ac.abort(); return false; } });
      await paint.commitPending();
      const result = { ok: 0, failed: [], cancelled: false }, zip = [], canSave = x => (app.ext && ['png', 'jpg', 'webp', 'bmp', 'gif'].includes(x));
      const { docFromImage } = await import('../../paint-files.mjs?v=6e038783');
      const { zipBlob } = await import('../../../rebuild/common/zip-writer.mjs?v=0c7a7ca7');
      for (let i = 0; i < st.files.length; i++) {
        if (ac.signal.aborted) { result.cancelled = true; break; }
        const f = st.files[i]; line.textContent = `Picture ${i + 1} of ${st.files.length}: ${f.name}`; bar.style.width = (i / st.files.length * 100) + '%';
        let tab = null, back = null;
        try {
          const size = await paint.files.sniffFile(f); if (size && size.w * size.h > await paint.files.maxPixels()) throw paint.friendly('This picture is too big for this device.');
          const dec = await paint.files.decode(f); if (!dec) throw paint.friendly('This picture could not be opened.');
          const doc = dec.doc || docFromImage(dec.img);
          tab = paint.addDocument(doc, f.name, { newTab: true }); // a tab of its own, taken away afterwards
          if (tab == null) { back = paint.documentState(); paint.openDocument(doc, f.name); } // (Paint without tabs: in place of the picture, which comes back)
          await playSteps(paint, action.steps, { signal: ac.signal, dialogs: false });
          const ext = outExt(o.format, f.name, canSave), enc = await paint.files.encode(ext, { quality: o.quality });
          if (!enc) throw paint.friendly('The result could not be saved.');
          let name = outputName(f.name, { ...o.name, index: i, total: st.files.length }, enc.ext || ext);
          if (st.outDir) { name = await freeInFolder(st.outDir, name); const fh = await st.outDir.getFileHandle(name, { create: true }), w = await fh.createWritable(); await w.write(enc.blob); await w.close(); }
          else { name = uniqueName(name, taken); zip.push({ name, data: new Uint8Array(await enc.blob.arrayBuffer()) }); }
          result.ok++;
        } catch (e) {
          if (e?.name === 'AbortError') { result.cancelled = true; }
          else result.failed.push(`${f.name}: ${e?.friendly ? e.message : 'could not be done'}`);
        } finally { if (tab != null) await paint.documents.close(tab, { discard: true }).catch(() => {}); else if (back) await paint.switchDocument(back).catch(() => {}); }
        if (result.cancelled) break;
      }
      bar.style.width = '100%'; dlg.close('done');
      let where = st.outDir ? `Saved in the folder "${st.outDir.name}".` : '';
      if (!st.outDir && zip.length) { try { const blob = await zipBlob(zip, 'application/zip'); const out = await paint.files.save(blob, 'paint-batch.zip', 'zip'); where = out ? 'The results are in paint-batch.zip (look in your downloads).' : 'The zip file was not saved.'; } catch (e) { paint.fail(e, 'The zip file could not be made.'); } }
      await paint.dialog('Batch finished', { body: h('div', { class: 'pt-msg' }, h('p', { textContent: summaryText(result) }), where ? h('p', { textContent: where }) : null, result.failed.length ? h('div', { class: 'pt-app-out', textContent: result.failed.join('\n') }) : null), buttons: [['OK', 'ok', { primary: true }]] }).result;
    }
    async function freeInFolder(dir, name) {
      let n = name, k = 2; const m = /^(.*?)(\.[^.]*)?$/.exec(name);
      for (;;) { try { await dir.getFileHandle(n); n = `${m[1]} (${k++})${m[2] || ''}`; } catch { return n; } }
    }
  },
};
