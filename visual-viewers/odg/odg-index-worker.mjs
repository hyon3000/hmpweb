// HMP drawing renderer: background page index. Streams the main document once and reports byte offsets of every draw:page.
import { openSource, scanPages } from './odg-source.mjs?v=e24092ba';
let ac = null;
self.onmessage = async ({ data }) => {
  if (data.type === 'cancel') { ac?.abort(); return; }
  if (data.type !== 'scan') return;
  ac = new AbortController();
  try {
    const src = await openSource(data.file);
    if (src.encrypted) { postMessage({ type: 'done', total: 0 }); return; }
    const t0 = performance.now();
    const total = await scanPages(src, offs => postMessage({ type: 'pages', offs }, [offs.buffer]), { signal: ac.signal });
    postMessage({ type: 'done', total, ms: performance.now() - t0, bytes: src.contentSize });
  } catch (e) { if (e?.name !== 'AbortError') postMessage({ type: 'done', total: -1, error: String(e?.message || e) }); }
};
