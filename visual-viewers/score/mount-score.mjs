// Router mount for score files (.hmpscore, .nwc, .nwctxt, MusicXML, ...): converts if needed, then opens the docked score editor.
import { CONVERT_EXT, convertToHmpscore, baseName } from './score-convert.mjs?v=a24d7cf8';
const box = (container, text) => {
  const wrap = document.createElement('div'); wrap.style.cssText = 'padding:24px;font:15px system-ui,sans-serif;color:#ccc;max-width:44em';
  const p = document.createElement('p'); p.textContent = text; wrap.append(p); container.append(wrap); return wrap;
};
const button = (wrap, label, fn) => { const b = document.createElement('button'); b.textContent = label; b.style.cssText = 'font:inherit;padding:6px 14px;margin:4px 8px 0 0;cursor:pointer;background:#2d5a9e;color:#fff;border:1px solid #6a9ce0;border-radius:4px'; b.onclick = fn; wrap.append(b); };
export async function mountScore(file, container, { signal } = {}) {
  const wrap = box(container, 'Opening ' + file.name + '…');
  const r = await convertToHmpscore(file, { signal });
  signal?.throwIfAborted();
  if (!r.file) {
    wrap.firstChild.textContent = r.message;
    const raw = /\.(nwctxt|hmpscore)$/i.test(file.name);
    if (raw) button(wrap, 'Open as plain text', async () => { wrap.remove(); try { await (await import('../code/viewer.mjs?v=dc7d56e3')).mountCodeFile(file, container, { signal }); } catch { box(container, 'This file could not be shown as text either.'); } });
    button(wrap, 'Save a copy', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
    return () => wrap.remove();
  }
  wrap.firstChild.textContent = 'The score editor has opened for ' + file.name + '.';
  button(wrap, 'Open on the music stand', async () => { try { await globalThis.hmpScoreEdit.stand([{ name: baseName(file.name) + '.hmpscore', file: r.file, size: r.file.size }]); } catch { wrap.firstChild.textContent = 'The music stand could not be opened. Try again.'; } });
  const ok = globalThis.hmpTools?.open('score-editor');
  const api = await (globalThis.hmpScoreReady || Promise.resolve(null));
  signal?.throwIfAborted();
  if (ok && api) await api.openFile(r.file); else wrap.firstChild.textContent = 'The score editor could not be opened here. Try reloading the page.';
  return () => wrap.remove();
}
export const isConvertExt = e => CONVERT_EXT.has(e);
export { baseName };
