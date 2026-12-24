// Paint feature: brush tips. Edit > Define brush preset… makes a tip from the selection (or the whole picture), like
// Photoshop; tips are kept in this browser (IndexedDB) and picked under "Tip" in the options bar of every brush tool,
// the eraser included. Built-in tips: chalk, dry brush, splatter, star, heart, leaf, grass.
import { provide, provided, BRUSH_TOOLS, settingsTool, TOOL_NAMES } from './hook.mjs?v=0';
import { BUILTIN_TIPS, builtinTip, tipFromImage, tipImage, isTip, MAX_TIP } from './tips-core.mjs?v=0';

/* ---------- storage: one IndexedDB store; in memory when the browser does not allow it ---------- */
const DB = 'hmp-paint-tips', STORE = 'tips';
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
let dbp = null;
function db() {
  if (!dbp) dbp = (async () => {
    if (typeof indexedDB === 'undefined') return null;
    try { return await new Promise((res, rej) => { const o = indexedDB.open(DB, 1); o.onupgradeneeded = () => o.result.createObjectStore(STORE, { keyPath: 'id' }); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); o.onblocked = () => rej(new Error('blocked')); }); }
    catch { return null; }
  })();
  return dbp;
}
export const store = {
  memory: new Map(),
  async all() { const d = await db(); if (!d) return [...this.memory.values()]; try { return (await req(d.transaction(STORE).objectStore(STORE).getAll())).filter(isTip).sort((a, b) => (a.created || 0) - (b.created || 0)); } catch { return [...this.memory.values()]; } },
  async put(t) { this.memory.set(t.id, t); const d = await db(); if (!d) return false; try { await req(d.transaction(STORE, 'readwrite').objectStore(STORE).put(t)); return true; } catch { return false; } },
  async remove(id) { this.memory.delete(id); const d = await db(); if (!d) return; try { await req(d.transaction(STORE, 'readwrite').objectStore(STORE).delete(id)); } catch { /* gone anyway for this visit */ } },
};

// Thumbnail of a tip on a small canvas (size x size css pixels), the tip centred and scaled to fit.
function thumb(h, tip, size = 40) {
  const c = h('canvas', { class: 'pt-tipthumb', width: size, height: size });
  const g = c.getContext?.('2d'); if (!g) return c;
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
  if (!tip) { g.fillStyle = '#222'; g.beginPath(); g.arc(size / 2, size / 2, size * 0.32, 0, Math.PI * 2); g.fill(); return c; }
  if (typeof document === 'undefined' || typeof ImageData === 'undefined') return c;
  const im = tipImage(tip), src = document.createElement('canvas'); src.width = im.width; src.height = im.height;
  src.getContext('2d').putImageData(new ImageData(im.data, im.width, im.height), 0, 0);
  const k = (size - 6) / Math.max(im.width, im.height), w = im.width * k, hh = im.height * k;
  g.imageSmoothingQuality = 'high'; g.drawImage(src, (size - w) / 2, (size - hh) / 2, w, hh);
  return c;
}

export default {
  id: 'brushes.tips',
  name: 'Brush tips and Define brush preset',
  setup(paint) {
    let mine = [], loading = null, warned = false;
    const tipButtons = new Map(); // tool id -> { el, update }
    const refresh = () => { for (const b of tipButtons.values()) b.update(); };
    const load = () => loading ||= store.all().then(list => { mine = list; refresh(); }, () => { mine = []; });
    const tipById = id => !id ? null : String(id).startsWith('user:') ? mine.find(t => t.id === id) || null : builtinTip(id);
    const tipIdOf = toolId => paint.settings.get('tool:' + settingsTool(toolId), null);
    const tipOf = toolId => { const id = tipIdOf(toolId); if (!id) return null; const t = tipById(id); if (!t && String(id).startsWith('user:')) load(); return t; };
    const setTip = (toolId, id) => { const k = settingsTool(toolId); paint.settings.set('tool:' + k, id || null); tipButtons.get(k)?.update(); provided('markTool')?.(k); };
    provide(paint, 'tip', tipOf);
    provide(paint, 'tipName', toolId => tipOf(toolId)?.name || 'Round');
    provide(paint, 'setTip', setTip);
    provide(paint, 'pickTip', (toolId, done) => openPicker(toolId, done));
    // user tips are read when the first brush tool's options are shown (in the background)
    for (const id of BRUSH_TOOLS) paint.addToolOptions([id], ui => {
      const h = ui.h, b = h('button', { type: 'button', class: 'pt-opt pt-obtn pt-tipbtn', title: 'Brush tip (Edit > Define brush preset… makes one from your picture)' });
      const update = () => { const t = tipOf(id); b.replaceChildren(thumb(h, t, 20), h('span', { textContent: 'Tip: ' + (t?.name || 'Round') })); };
      b.addEventListener('click', () => openPicker(id));
      tipButtons.set(id, { el: b, update }); update(); load();
      return [b];
    });

    /* ----- the tip picker ----- */
    function openPicker(toolId, done) {
      const k = settingsTool(toolId), h = paint.ui.h;
      load();
      const grid = h('div', { class: 'pt-tipgrid', role: 'listbox', 'aria-label': 'Brush tips' });
      const renameBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Rename…' }), delBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Delete' });
      const fileBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'From a picture file…', title: 'Make a tip from a picture on your computer' });
      const note = h('div', { class: 'pt-bs-sub' });
      const fill = () => {
        const cur = tipIdOf(k), list = [{ id: null, name: 'Round' }, ...BUILTIN_TIPS.map(b => builtinTip(b.id)), ...mine];
        grid.replaceChildren(...list.map(t => {
          const cell = h('button', { type: 'button', role: 'option', class: 'pt-tipcell' + ((t.id || null) === (cur || null) ? ' on' : ''), 'aria-selected': String((t.id || null) === (cur || null)), title: t.name, dataset: { tip: t.id || '' } }, thumb(h, t.id ? t : null, 44), h('span', { textContent: t.name }));
          cell.addEventListener('click', () => { setTip(k, t.id); fill(); done?.(); });
          return cell;
        }));
        const user = String(cur || '').startsWith('user:');
        renameBtn.disabled = delBtn.disabled = !user;
        note.textContent = mine.length ? '' : 'Your own tips appear here. Make one with Edit > Define brush preset… or From a picture file….';
      };
      renameBtn.addEventListener('click', async () => {
        const t = tipById(tipIdOf(k)); if (!t || !t.id.startsWith('user:')) return;
        const name = await askName('Rename brush tip', t.name); if (!name) return;
        t.name = name; await store.put(t); refresh(); fill(); done?.();
      });
      delBtn.addEventListener('click', async () => {
        const t = tipById(tipIdOf(k)); if (!t || !t.id.startsWith('user:')) return;
        await store.remove(t.id); mine = mine.filter(x => x !== t);
        for (const id of BRUSH_TOOLS) if (tipIdOf(id) === t.id) setTip(id, null);
        refresh(); fill(); done?.(); paint.toast(`Brush tip "${t.name}" deleted.`);
      });
      fileBtn.addEventListener('click', () => fromFile(k, () => { fill(); done?.(); }));
      fill();
      loading?.then(() => fill());
      paint.dialog('Brush tips for the ' + (TOOL_NAMES[k] || 'brush').toLowerCase(), { body: h('div', { class: 'pt-tippick' }, grid, note, h('div', { class: 'pt-row' }, fileBtn, renameBtn, delBtn)), buttons: [['Done', 'ok', { primary: true }]], cls: 'pt-tipdlg' });
    }
    async function askName(title, value) {
      const h = paint.ui.h, inp = h('input', { type: 'text', value, class: 'pt-wideinput', maxLength: 60, 'aria-label': 'Name', autofocus: true });
      const r = await paint.dialog(title, { body: h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Name' }), inp) }).result;
      return r === 'ok' ? (inp.value.trim() || value) : null;
    }

    /* ----- making tips ----- */
    // Saves a tip made from picture img (RGBA; mask: optional 0..255 per pixel) and makes it the tip of tool k.
    async function addTip(img, { name, mask = null, spacing = 0.25, tool = 'brush', quiet = false } = {}) {
      const t = tipFromImage(img, { mask });
      if (!t) { paint.toast('This area is empty (white or transparent), so there is nothing to make a brush tip from. Draw a dark shape first.', 'error'); return null; }
      const tip = { id: 'user:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name || `My brush ${mine.length + 1}`, spacing, created: Date.now(), ...t };
      await load();
      const kept = await store.put(tip);
      mine = [...mine, tip];
      setTip(tool, tip.id); refresh();
      if (!kept && !warned) { warned = true; paint.toast('This browser does not let Paint keep brush tips, so this one lasts until Paint is closed.'); }
      else if (!quiet) paint.toast(`Brush tip "${tip.name}" is ready${Math.max(img.width, img.height) > MAX_TIP ? ' (made smaller to ' + MAX_TIP + ' pixels)' : ''}. It is now the ${(TOOL_NAMES[tool] || 'brush').toLowerCase()}'s tip; pick others under Tip in the options bar.`);
      return tip;
    }
    // Edit > Define brush preset…: the selected area of the picture as you see it (all visible layers), or all of it.
    async function definePreset(args = {}) {
      const d = paint.doc, sb = paint.selection ? paint.selectionBounds() : null;
      const r = sb ? { x: Math.max(0, sb.x), y: Math.max(0, sb.y), w: Math.min(d.width, sb.x + sb.w) - Math.max(0, sb.x), h: Math.min(d.height, sb.y + sb.h) - Math.max(0, sb.y) } : { x: 0, y: 0, w: d.width, h: d.height };
      if (r.w < 1 || r.h < 1) { paint.toast('The selection is outside the picture.', 'error'); return null; }
      const img = paint.composite(r), mask = sb ? paint.selectionIn(r) : null;
      const tool = BRUSH_TOOLS.includes(paint.app?.toolId) ? paint.app.toolId : 'brush';
      if (args.name !== undefined) return addTip(img, { name: args.name, mask, spacing: args.spacing ?? 0.25, tool });
      const probe = tipFromImage(img, { mask });
      if (!probe) { paint.toast('This area is empty (white or transparent), so there is nothing to make a brush tip from. Draw a dark shape first.', 'error'); return null; }
      const h = paint.ui.h, inp = h('input', { type: 'text', value: `My brush ${mine.length + 1}`, class: 'pt-wideinput', maxLength: 60, 'aria-label': 'Brush name', autofocus: true });
      let spacing = 25;
      const sp = paint.ui.numberField({ label: 'Spacing', min: 1, max: 1000, value: 25, unit: '%', onInput: v => { spacing = v; } });
      const body = h('div', { class: 'pt-definetip' }, h('div', { class: 'pt-row' }, thumb(h, probe, 72), h('div', { class: 'pt-bs-sub', textContent: `${probe.width} × ${probe.height} pixels. Dark parts paint fully, light parts a little, white and transparent parts not at all.` })),
        h('label', { class: 'pt-field' }, h('span', { class: 'pt-label', textContent: 'Name' }), inp), sp);
      const res = await paint.dialog('Define brush preset', { body }).result;
      if (res !== 'ok') return null;
      return addTip(img, { name: inp.value.trim() || undefined, mask, spacing: Math.max(0.01, spacing / 100), tool });
    }
    async function fromFile(tool, then) {
      if (typeof document === 'undefined') return;
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.addEventListener('change', async () => {
        const f = inp.files?.[0]; if (!f) return;
        try {
          const bmp = await createImageBitmap(f), k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), hh = Math.max(1, Math.round(bmp.height * k));
          const c = document.createElement('canvas'); c.width = w; c.height = hh; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, w, hh); bmp.close?.();
          const id = g.getImageData(0, 0, w, hh);
          await addTip({ width: w, height: hh, data: id.data }, { name: f.name.replace(/\.[^.]+$/, '').slice(0, 60), tool });
          then?.();
        } catch { paint.toast('This file could not be read as a picture. Try a PNG or JPEG file.', 'error'); }
      });
      inp.click();
    }

    paint.addMenuItem({ menu: 'Edit', label: 'Define brush preset…', after: 'Stroke the selection…', separator: 'before', run: () => definePreset() });
    paint.addCommand({ id: 'brushes.define-tip', name: 'Define brush preset', run: (p, args) => definePreset(args || {}) });
    paint.addCommand({ id: 'brushes.set-tip', name: 'Set the brush tip', run: (p, args) => setTip(args?.tool || 'brush', args?.tip || null) });
    paint.addStyle(new URL('./brushes.css?v=0', import.meta.url).href);
  },
};
