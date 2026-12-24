// Save As for text with a changed encoding, byte-order mark or line ending (Notepad's Save As). One section at a time:
// memory stays the size of one section (or one 1 MiB slice of a very long section), never the size of the file.
// The encoders are the app's only ones (code/encoding.mjs); line endings come from notepad-core.mjs.
import { bomBytes, encodeSource, unrepresentable } from '../code/encoding.mjs?v=43770277';
import { eolConverter } from './notepad-core.mjs?v=410d1686';

const SLICE = 1 << 20, legacy = e => e !== 'utf-8' && e !== 'utf-16le' && e !== 'utf-16be';
// src: {encoding, bom}; sections: offs[k] .. end(k) in the file; getEdit(k) -> {text, endsNl, eol} | undefined (text uses \n);
// merge(edit, originalText) -> the section's text with its original line endings; eol: 'crlf' | 'lf' | 'cr' | null (keep as they are).
async function* pieces({ file, offs, end, src, getEdit, merge, eol, signal }) {
  const conv = eol ? eolConverter(eol) : null, n = offs.length;
  for (let k = 0; k < n; k++) {
    signal?.throwIfAborted();
    const e = getEdit(k);
    if (e) {
      let t;
      if (conv) t = e.text + (e.endsNl ? '\n' : '');
      else { let orig = null; try { orig = new TextDecoder(src.encoding, { fatal: true, ignoreBOM: true }).decode(new Uint8Array(await file.slice(offs[k], end(k)).arrayBuffer())); } catch {} t = merge(e, orig); }
      yield { k, text: conv ? conv(t) : t }; continue;
    }
    const dec = new TextDecoder(src.encoding, { fatal: true, ignoreBOM: true });
    for (let at = offs[k]; at < end(k); at += SLICE) {
      signal?.throwIfAborted();
      const to = Math.min(end(k), at + SLICE), last = to >= end(k);
      const t = dec.decode(new Uint8Array(await file.slice(at, to).arrayBuffer()), { stream: !last });
      if (t) yield { k, text: conv ? conv(t) : t };
    }
  }
  if (conv) { const t = conv('', true); if (t) yield { k: n - 1, text: t }; }
}

// Characters of the whole text that dst.encoding cannot hold: {chars: [first few distinct], more: boolean}. Reads the file once.
export async function scanUnrepresentable(a, dst, onProgress) {
  if (!legacy(dst.encoding)) return { chars: [], more: false };
  const seen = new Set(); let more = false;
  for await (const p of pieces({ ...a, eol: null })) {
    for (const c of unrepresentable(p.text, dst.encoding, 12)) { if (seen.size < 12) seen.add(c); else more = true; }
    onProgress?.(Math.round((p.k + 1) / a.offs.length * 100));
    if (seen.size >= 12) { more = true; break; }
  }
  return { chars: [...seen], more };
}

export async function exportText(a, dst, onChunk, onProgress) {
  const head = bomBytes(dst.encoding, dst.bom); if (head.length) await onChunk(head);
  for await (const p of pieces({ ...a, eol: dst.eol || null })) {
    if (legacy(dst.encoding)) { const bad = unrepresentable(p.text, dst.encoding, 5); if (bad.length) throw Object.assign(new Error('Some characters cannot be saved in this encoding.'), { friendly: true, hmpFriendly: true, chars: bad }); }
    await onChunk(encodeSource(p.text, dst.encoding));
    onProgress?.(Math.min(99, Math.round((p.k + 1) / a.offs.length * 100)));
  }
  onProgress?.(100);
}
