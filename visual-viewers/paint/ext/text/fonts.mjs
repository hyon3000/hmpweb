// Paint text: fonts from the computer (checklist 159). A "Fonts…" button next to the Font list opens a window with a search box,
// every name written in its own font. Where the browser has the Local Font Access API (Chrome, Edge) one click (after a
// friendly note) lists the fonts installed on this computer; everywhere else "Use a font file…" loads a .ttf/.otf/.woff/.woff2
// file for this visit through the FontFace API. The 17 built-in fonts are always there.
import { FONTS } from '../../paint-tools.mjs?v=0';

export const hasLocalFonts = () => typeof globalThis.queryLocalFonts === 'function';
// Names (no duplicates, sorted) from what queryLocalFonts() gave: [{ family, fullName, ... }]
export const familiesOf = list => [...new Set((list || []).map(f => String(f.family || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
// The names that contain the search words, in the order given; at most `max`
export function filterFonts(names, query, max = 300) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const out = []; for (const n of names) { const l = n.toLowerCase(); if (words.every(w => l.includes(w))) { out.push(n); if (out.length >= max) break; } }
  return out;
}
export const fontNameFromFile = name => String(name || 'My font').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/[-]+(Regular|Book)$/i, '').trim() || 'My font';

export default {
  id: 'text.fonts',
  name: 'Fonts from this computer',
  setup(paint) {
    const { h } = paint.ui;
    let local = null; // family names of this computer once the person allowed it
    for (const n of paint.settings.get('recentFonts', [])) if (!FONTS.includes(n)) FONTS.push(n); // earlier picks of system fonts are back in the list
    const choose = name => {
      if (!FONTS.includes(name)) FONTS.push(name);
      const app = paint.app; app.setOpt('font', name); app.shell?.syncOptions?.(true); app._tool?.setStyle?.({ font: name });
      if (!['serif', 'sans-serif', 'monospace', 'cursive'].includes(name) && local?.includes(name)) paint.settings.set('recentFonts', [name, ...paint.settings.get('recentFonts', []).filter(x => x !== name)].slice(0, 12));
    };
    async function loadFile(file) {
      const name = fontNameFromFile(file.name);
      try {
        const face = new FontFace(name, await file.arrayBuffer()); await face.load(); document.fonts.add(face);
        paint.toast(`"${name}" is ready to use until you close Paint.`); return name;
      } catch { paint.toast('That font file could not be opened. Try a .ttf, .otf or .woff2 file.', 'error'); return null; }
    }
    function open() {
      const search = h('input', { type: 'search', class: 'pt-fontsearch', placeholder: 'Search fonts…', 'aria-label': 'Search fonts', autofocus: true });
      const list = h('div', { class: 'pt-fontlist', role: 'listbox', 'aria-label': 'Fonts' }), note = h('p', { class: 'pt-hint pt-fontnote' });
      const cur = () => paint.app.opts.font;
      let dlg;
      const draw = () => {
        const names = filterFonts([...FONTS, ...(local || []).filter(n => !FONTS.includes(n))], search.value);
        list.replaceChildren(...names.map(n => { const b = h('button', { type: 'button', class: 'pt-fontitem' + (n === cur() ? ' on' : ''), role: 'option', textContent: n, title: n }); b.style.fontFamily = /\s/.test(n) ? `'${n}'` : n; b.addEventListener('click', () => { choose(n); dlg.close('ok'); }); return b; }),
          ...(names.length ? [] : [h('p', { class: 'pt-hint', textContent: 'No font has that name. Try fewer letters.' })]));
      };
      const localBtn = hasLocalFonts() ? h('button', { type: 'button', class: 'pt-obtn', textContent: 'Show the fonts on this computer', title: 'Lists every font installed on this computer' }) : null;
      if (localBtn) localBtn.addEventListener('click', async () => {
        try { const all = await globalThis.queryLocalFonts(); local = familiesOf(all); localBtn.remove(); note.textContent = `${local.length} fonts from this computer are in the list.`; draw(); }
        catch { note.textContent = 'Paint was not allowed to see the fonts on this computer, so the built-in fonts stay. You can also use a font file.'; }
      });
      const fileBtn = h('button', { type: 'button', class: 'pt-obtn', textContent: 'Use a font file…', title: 'Open a .ttf, .otf, .woff or .woff2 file' });
      fileBtn.addEventListener('click', async () => { const f = await paint.files.pick('.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2', false); if (!f) return; const n = await loadFile(f); if (n) { choose(n); dlg.close('ok'); } });
      note.textContent = localBtn ? 'Your browser asks once for permission before it shows the fonts on this computer.' : 'This browser cannot list the fonts on this computer, but you can use a font file instead.';
      search.addEventListener('input', draw);
      const r = paint.dialog('Fonts', { body: h('div', { class: 'pt-fonts' }, search, list, h('div', { class: 'pt-fontbtns' }, localBtn, fileBtn), note), buttons: [['Close', 'cancel']] });
      dlg = r; draw();
    }
    paint.addStyle(new URL('./text.css?v=0', import.meta.url));
    paint.addToolOptions(['text'], ui => [ui.button({ label: 'Fonts…', title: 'Search the fonts, or use fonts from this computer', run: open })]);
    paint.addCommand({ id: 'text.fonts', name: 'Choose a font', run: open });
  },
};
