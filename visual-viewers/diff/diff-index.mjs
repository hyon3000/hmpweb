// MIT License. Copyright (c) HMP Web contributors.
// Streams a file through the Indexer in ~1 MB pieces (O(1) memory), posting compact batches. Runs inside diff-worker.mjs,
// or on the main thread (with yields) when workers are unavailable.
import { Indexer, utf8Cut } from './diff-parse.mjs?v=5ea82219';
export async function indexFile(file, { ws = false, post, cancelled = () => false, yieldFn = null, maxNames = 50000 }) {
  const ix = new Indexer({ ws, maxNames }), reader = file.stream().getReader(), dec = new TextDecoder('utf-8', { ignoreBOM: true });
  let pieces = [], psize = 0, base = 0, first = true, lastPost = performance.now(), lastYield = lastPost;
  const flush = (final) => {
    const bytes = pieces.length === 1 ? pieces[0] : (() => { const b = new Uint8Array(psize); let o = 0; for (const p of pieces) { b.set(p, o); o += p.length; } return b; })();
    pieces = []; psize = 0; if (!bytes.length) return;
    let use = bytes.length, carry = null;
    if (!final) { const nl = bytes.lastIndexOf(10); if (nl >= 0) { use = nl + 1; carry = bytes.subarray(use); } else if (bytes.length < 4194304) { pieces.push(bytes); psize = bytes.length; return; } else { const cut = utf8Cut(bytes); if (cut > 0 && cut < bytes.length) { use = cut; carry = bytes.subarray(use); } } }
    const body = carry ? bytes.subarray(0, use) : bytes;
    if (first) { first = false; let nul = body.subarray(0, 8192).indexOf(0); if (nul >= 0 && !(body[0] === 0xff && body[1] === 0xfe)) { throw Object.assign(new Error('binary'), { binary: true }); } if (body[0] === 0xff || body[0] === 0xfe) throw Object.assign(new Error('utf16'), { binary: true }); }
    let text = dec.decode(body); if (base === 0 && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    let sp = 0, bp = 0; const n = text.length, bn = body.length;
    while (sp < n) { let se = text.indexOf('\n', sp); if (se < 0) se = n; const be = body.indexOf(10, bp), bend = be < 0 ? bn : be + 1; ix.feed(text, sp, se, base + bp, bend - bp); sp = se + 1; bp = bend; }
    base += use; if (carry) { pieces.push(new Uint8Array(carry)); psize = carry.length; }
  };
  const emit = (final) => { if (final || ix.ready()) { const d = ix.drain(); if (d.files.off.length || d.blocks.off.length || final) post({ type: 'batch', d }, [...Object.values(d.files).map(a => a.buffer), ...Object.values(d.blocks).map(a => a.buffer)]); } const now = performance.now(); if (now - lastPost > 120 || final) { lastPost = now; post({ type: 'progress', bytes: base, files: ix.nFiles, add: ix.totAdd, del: ix.totDel }); } };
  try {
    for (;;) {
      if (cancelled()) return;
      const { value, done } = await reader.read(); if (done) break;
      pieces.push(value); psize += value.length;
      if (psize >= 1048576) { flush(false); emit(false); if (yieldFn) { const now = performance.now(); if (now - lastYield > 25) { await yieldFn(); lastYield = performance.now(); } } }
    }
    flush(true); ix.finish(); emit(true);
    post({ type: 'done', files: ix.nFiles, blocks: ix.nBlocks, add: ix.totAdd, del: ix.totDel, bad: ix.bad, mails: ix.mails });
  } catch (e) { post({ type: 'error', binary: !!e.binary, message: String(e && e.message || e) }); }
  finally { try { reader.cancel(); } catch { } }
}
