// SPDX-License-Identifier: MIT
// Copyright (c) HMP Web contributors
// Recognised text per page, kept compactly and spilled to IndexedDB so memory stays O(1) in the page count:
// only a small window of pages is held in RAM. Keyed by file name + size + hash of the first 64 KB, so opening the same
// file again re-uses the earlier recognition. Edits (user-typed replacements) are small and live in memory only.
// Page record: {i, view:[x0,y0,x1,y1], rot, lines:[[text, x, y, w, h, angle*100, conf*100], ...]} in PDF points*10 (x,y = box centre).
const DB = 'hmp-ocr', PAGES = 'pages', META = 'meta';
export const LIMITS = Object.freeze({ linesPerPage: 3000, totalChars: 40_000_000, ramPages: 24 });

export async function docKeyOf(file) {
  const buf = await file.slice(0, 65536).arrayBuffer();
  let hex = '';
  try { hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join(''); }
  catch { let h = 2166136261; for (const b of new Uint8Array(buf)) h = Math.imul(h ^ b, 16777619); hex = (h >>> 0).toString(16); }
  return `${file.name || 'doc'}|${file.size}|${hex}`;
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export function openStore(key) {
  let db = null, dead = false;
  const ram = new Map(); // page index -> record (small LRU)
  const edits = new Map(); // page index -> Map(lineIndex -> new text)
  let meta = { total: 0, done: 0, chars: 0, stoppedAt: 0, pages: [] };
  const ready = (async () => {
    try {
      db = await new Promise((res, rej) => { const o = indexedDB.open(DB, 1); o.onupgradeneeded = () => { o.result.createObjectStore(PAGES); o.result.createObjectStore(META); }; o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
      const m = await req(db.transaction(META).objectStore(META).get(key));
      if (m) meta = { ...meta, ...m };
    } catch (e) { db = null; console.debug('OCR store: no IndexedDB, keeping results in memory only', e); }
  })();
  const remember = (rec) => { ram.delete(rec.i); ram.set(rec.i, rec); while (ram.size > LIMITS.ramPages && !dead) { const k = ram.keys().next().value; if (db) ram.delete(k); else break; } };
  const saveMeta = async () => { if (db) try { await req(db.transaction(META, 'readwrite').objectStore(META).put({ total: meta.total, done: meta.done, chars: meta.chars, stoppedAt: meta.stoppedAt, pages: meta.pages }, key)); } catch { /* quota */ } };
  return {
    ready,
    get meta() { return meta; },
    has: (i) => meta.pages.includes(i),
    async put(rec) {
      await ready;
      if (rec.lines.length > LIMITS.linesPerPage) rec.lines.length = LIMITS.linesPerPage;
      const chars = rec.lines.reduce((a, l) => a + l[0].length, 0);
      if (meta.chars + chars > LIMITS.totalChars) { meta.stoppedAt = rec.i + 1; await saveMeta(); return false; }
      meta.chars += chars; if (!meta.pages.includes(rec.i)) { meta.pages.push(rec.i); meta.done = meta.pages.length; }
      remember(rec);
      if (db) { try { await req(db.transaction(PAGES, 'readwrite').objectStore(PAGES).put(rec, key + '#' + rec.i)); } catch { /* quota: stays in RAM window only */ } }
      if (meta.done % 5 === 0) await saveMeta();
      return true;
    },
    async get(i) {
      await ready;
      if (ram.has(i)) { const r = ram.get(i); ram.delete(i); ram.set(i, r); return r; }
      if (!meta.pages.includes(i) || !db) return null;
      try { const r = await req(db.transaction(PAGES).objectStore(PAGES).get(key + '#' + i)); if (r) remember(r); return r || null; } catch { return null; }
    },
    setTotal(n) { meta.total = n; },
    async flush() { await ready; await saveMeta(); },
    // edits: lineIndex -> replacement text ('' = remove the words)
    edit(pageIdx, lineIdx, text, original) {
      let m = edits.get(pageIdx); if (!m) edits.set(pageIdx, m = new Map());
      if (text === original) m.delete(lineIdx); else m.set(lineIdx, text);
      if (!m.size) edits.delete(pageIdx);
    },
    editsOf: (i) => edits.get(i),
    get editCount() { let n = 0; for (const m of edits.values()) n += m.size; return n; },
    async clear() { await ready; meta = { total: meta.total, done: 0, chars: 0, stoppedAt: 0, pages: [] }; ram.clear(); if (db) { try { const tx = db.transaction([PAGES, META], 'readwrite'); tx.objectStore(META).delete(key); const r = IDBKeyRange.bound(key + '#', key + '#￿'); tx.objectStore(PAGES).delete(r); } catch { /* ignore */ } } },
    close() { dead = true; ram.clear(); edits.clear(); try { db?.close(); } catch { /* closed */ } },
  };
}
