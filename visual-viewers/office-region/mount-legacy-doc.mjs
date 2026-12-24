// Word 97-2003 files (.doc .dot) that hold pictures: the page-by-page preview draws them (paragraphs, tables, inline pictures, pages of paper).
// The same document model the "Save as .docx" rebuild uses is read in the legacy worker (rebuild/doc/doc-model.mjs) and drawn by legacy-doc-dom.mjs.
// Files without a picture, files over the model's size limit and any failure go to `fallback()`: the plain text preview, which is not touched.
import {workerRpc} from './worker-rpc.mjs?v=96ad73ac';
const MAX_BLOCKS = 4000; // the paper is paginated by measuring the DOM; beyond this the text preview is kinder to the page
export async function mountLegacyDoc(file, container, {signal, fallback}) {
  let rpc = null, dispose = null, root = null;
  const stop = () => { try { dispose?.(); } catch {} dispose = null; rpc?.close(); rpc = null; root?.remove(); root = null; };
  try {
    if (file.size > 24 * 1024 * 1024) return await fallback();
    rpc = workerRpc(() => new Worker(new URL('./legacy-worker.mjs?v=01a9f587', import.meta.url), {type: 'module'}), {timeout: 120000, name: 'Document'});
    signal?.throwIfAborted();
    await rpc.request('open', {file, section: 1, first: 1, col: 1}); // the worker's session must exist (it also rejects protected or damaged files)
    const r = (await rpc.request('model', {file})).result;
    if (!r?.media?.length || r.blocks.length > MAX_BLOCKS) { stop(); return await fallback(); }
    const {renderLegacyDocRange} = await import('./legacy-doc-dom.mjs?v=0');
    const blobs = r.media.map((m) => new Blob([m.bytes], {type: m.mime}));
    root = document.createElement('div');
    root.dataset.hmpDocModel = '1';
    Object.assign(root.style, {height: '100%', overflow: 'auto', background: '#e6e6e6', padding: '4px 8px', boxSizing: 'border-box'});
    container.append(root);
    dispose = renderLegacyDocRange(root, {}, {blocks: r.blocks, blobOf: (i) => blobs[i]});
    rpc.close(); rpc = null; // the worker is not needed any more
    const cleanup = () => stop();
    cleanup.pictures = true;
    return cleanup;
  } catch (e) {
    stop();
    signal?.throwIfAborted();
    console.debug('Word picture view:', e);
    return await fallback();
  }
}
