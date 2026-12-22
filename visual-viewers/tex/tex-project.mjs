// Project files for the LaTeX build. A .tex file often refers to files that live next to it (a class in Definitions/, pictures in fig/,
// chapters in sections/, a .bib). The TeX engine only has its bundled TeX Live subset, so this module finds those files and hands
// them to the engine, which mounts them next to main.tex before building.
//
// Sources, in order: (a) files already opened in the app (the playlist / earlier drops, matched by relative path suffix, then by a
// unique file name), (b) a folder the user chose (remembered for the session; Chromium also keeps the handle for next visits),
// (c) a folder dropped on the page. Folders are only INDEXED (names, no bytes). A file's bytes are read only when the document
// refers to it, and the total handed to the engine is capped, so a 200 MB folder is never loaded wholesale.
import { Index, pickFolder, joinPath, dirOfPath } from '../local-folder.mjs?v=52515af4';

const MAX_ONE = 24 * 1048576, MAX_TOTAL = 48 * 1048576, MAX_FILES = 400, MAX_SCAN = 1048576, MAX_DEPTH = 5;
const GFX = ['', '.png', '.jpg', '.jpeg', '.pdf'];
const SCANNABLE = /\.(?:tex|ltx|cls|sty|def|cfg|clo|fd|code\.tex)$/i;
const IGNORE_NAME = /\.(?:aux|toc|out|lof|lot|bbl|blg|nav|snm|vrb|fls|fdb_latexmk|synctex\.gz)$/i;

// ---------- the folder the user chose ----------
const st = { ws: null, pending: null, restored: false };
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('hmp-tex-project', 1); r.onupgradeneeded = () => r.result.createObjectStore('h', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function idbDo(fn) {
  try { const db = await idb(); const out = await new Promise((res, rej) => { const tx = db.transaction('h', 'readwrite'); const r = fn(tx.objectStore('h')); tx.oncomplete = () => res(r?.result); tx.onerror = () => rej(tx.error); }); db.close(); return out; } catch { return undefined; }
}
const rootName = (files) => { const p = String(files[0]?.webkitRelativePath || ''); return p.includes('/') ? p.split('/')[0] : 'chosen folder'; };

// The name of the chosen folder (or null) and the name of a remembered folder that needs a click to be allowed again.
export const projectInfo = () => ({ name: st.ws?.name || null, pending: st.pending?.name || null });

export async function restoreFolder() {
  if (st.restored) return; st.restored = true;
  try {
    const row = await idbDo((s) => s.get('last')); const h = row?.handle; if (!h || st.ws) return;
    const perm = await h.queryPermission({ mode: 'read' });
    if (perm === 'granted') st.ws = { name: h.name, kind: 'handle', handle: h, index: null };
    else if (perm === 'prompt') st.pending = h;
  } catch { /* nothing remembered */ }
}
// src: {kind:'handle', handle} or {kind:'files', files}. Also the hook used by tests: globalThis.hmpTexProject.use(src).
export async function useFolder(src) {
  if (src?.kind === 'handle' && src.handle) { st.ws = { name: src.handle.name, kind: 'handle', handle: src.handle, index: null }; void idbDo((s) => s.put({ id: 'last', handle: src.handle })); }
  else if (src?.kind === 'files' && src.files?.length) st.ws = { name: rootName(src.files), kind: 'files', files: Array.from(src.files), index: null };
  else return false;
  st.pending = null; return true;
}
export async function chooseFolder() { const src = await pickFolder(); return src ? useFolder(src) : false; }
export async function reconnectFolder() {
  const h = st.pending; if (!h) return false;
  try { if (await h.requestPermission({ mode: 'read' }) === 'granted') return useFolder({ kind: 'handle', handle: h }); } catch { /* denied */ }
  return false;
}
export function clearFolder() { st.ws = null; st.pending = null; void idbDo((s) => s.delete('last')); }
export function refreshFolder() { if (st.ws) st.ws.index = null; }
globalThis.hmpTexProject = { use: useFolder, clear: clearFolder, info: projectInfo };

const wsIndex = async () => {
  const w = st.ws; if (!w) return null;
  try { return w.index ||= w.kind === 'handle' ? await Index.fromHandle(w.handle) : Index.fromFiles(w.files); } catch { return null; }
};
const dropCache = new WeakMap();
async function dropIndex() {
  const d = globalThis.hmpDropEntries; if (!d?.ents?.some((e) => e.isDirectory)) return null;
  if (!dropCache.has(d)) dropCache.set(d, Index.fromEntries(d.ents).catch(() => null));
  return dropCache.get(d);
}

// ---------- reading the document for the files it names ----------
const split = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean);
// Returns [{cands:[mount paths in order of preference]}]. Pure text work; never touches the disk.
export function scanRefs(text) {
  const src = String(text).replace(/(^|[^\\])%.*$/gm, '$1'), out = [];
  const add = (ref, exts, dirs = ['']) => {
    ref = String(ref).trim().replace(/\\/g, '/'); if (!ref || /[\\{}#$]/.test(ref) || /^[a-z]+:\/\//i.test(ref)) return;
    const cands = [];
    for (const d of dirs) for (const e of exts) { const c = normPath(d + ref + e); if (c && !cands.includes(c)) cands.push(c); }
    if (cands.length) out.push({ cands });
  };
  const gp = []; for (const m of src.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}]*\}\s*)+)\}/g)) for (const d of m[1].matchAll(/\{([^{}]*)\}/g)) gp.push(d[1].replace(/\\/g, '/').replace(/\/?$/, '/').replace(/^\.\//, ''));
  const OPT = '(?:\\s*\\[[^\\]]*\\])*\\s*';
  const re = (name, body = '\\{([^{}]*)\\}') => new RegExp('\\\\' + name + '\\*?' + OPT + body, 'g');
  for (const m of src.matchAll(re('documentclass'))) add(m[1], ['.cls']);
  for (const m of src.matchAll(/\\(?:usepackage|RequirePackage|RequirePackageWithOptions|usepackage)\*?(?:\s*\[[^\]]*\])*\s*\{([^{}]*)\}/g)) for (const p of split(m[1])) add(p, ['.sty']);
  for (const m of src.matchAll(re('(?:input|include|subfile|subfileinclude|subincludefrom|import)'))) add(m[1], ['.tex', '']);
  for (const m of src.matchAll(/\\(?:import|subimport|includefrom|inputfrom|subincludefrom)\*?\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g)) add(m[1].replace(/\/?$/, '/') + m[2], ['.tex', '']);
  for (const m of src.matchAll(re('(?:includegraphics|includepdf|includestandalone)'))) add(m[1], GFX, ['', ...gp]);
  for (const m of src.matchAll(re('(?:bibliography)'))) for (const b of split(m[1])) add(b, ['.bib']);
  for (const m of src.matchAll(re('addbibresource'))) add(m[1], ['']);
  for (const m of src.matchAll(re('bibliographystyle'))) add(m[1], ['.bst']);
  for (const m of src.matchAll(re('(?:lstinputlisting|verbatiminput|VerbatimInput|inputminted\\s*\\{[^{}]*\\})'))) add(m[1], ['']);
  for (const m of src.matchAll(re('usetikzlibrary'))) for (const l of split(m[1])) { add('tikzlibrary' + l, ['.code.tex']); add('pgflibrary' + l, ['.code.tex']); }
  for (const m of src.matchAll(re('usepgflibrary'))) for (const l of split(m[1])) add('pgflibrary' + l, ['.code.tex']);
  for (const m of src.matchAll(re('use(?:inner|outer|color|font)?theme'))) { const k = /\\use(inner|outer|color|font)?theme/.exec(m[0])[1] || ''; add('beamer' + (k ? k + 'theme' : 'theme') + m[1], ['.sty']); }
  return out;
}
// A path as LaTeX will ask for it, from the folder of main.tex: no './', '..' kept only at the start.
function normPath(p) {
  const out = []; let up = 0;
  for (const s of String(p).replace(/\\/g, '/').split('/')) { if (!s || s === '.') continue; if (s === '..') { if (out.length) out.pop(); else up++; } else out.push(s); }
  return out.length ? '../'.repeat(up) + out.join('/') : null;
}
// The files a build log says it could not find (missing class, package, \input file, picture), as written in the log.
export function missingFromLog(log) {
  const names = new Set(); const s = String(log || '');
  for (const re of [/File [`'‘]([^'’`\n]+?)['’] not found/g, /I can't find file [`'‘]([^'’`\n]+?)['’]/g, /Unable to load picture or PDF file '([^'\n]+)'/g, /LaTeX Error: File [`']([^'\n]+)' not found/g]) {
    for (const m of s.matchAll(re)) { const n = m[1].trim().replace(/^\.\//, ''); if (n && !IGNORE_NAME.test(n) && n.length < 200) names.add(n); }
  }
  return [...names];
}

// ---------- looking a name up in one index ----------
const common = (a, b) => { const x = a.split('/'), y = b.split('/'); let i = 0; while (i < x.length && i < y.length && x[i].toLowerCase() === y[i].toLowerCase()) i++; return i; };
function findIn(ix, base, cand) {
  const p = joinPath(base, cand); if (p) { const it = ix.lookup(p); if (it) return it; }
  const bare = cand.replace(/^(?:\.\.\/)+/, ''), nm = bare.slice(bare.lastIndexOf('/') + 1);
  const list = ix.byName.get(nm) || ix.byLower.get(nm.toLowerCase()) || [];
  if (!list.length) return null;
  if (bare.includes('/')) {
    const suf = '/' + bare.toLowerCase(), hits = list.filter((it) => ('/' + it.path.toLowerCase()).endsWith(suf));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) { const sc = hits.map((it) => [common(dirOfPath(it.path), base), it]).sort((a, b) => b[0] - a[0]); return sc[0][0] > sc[1][0] ? sc[0][1] : null; }
  }
  return list.length === 1 ? list[0] : null;
}
async function baseOf(ix, file) {
  const c = ix.byName.get(file.name) || ix.byLower.get(file.name.toLowerCase()) || [];
  const same = c.find((it) => it.file === file); if (same) return dirOfPath(same.path);
  if (c.length === 1) return dirOfPath(c[0].path);
  for (const it of c.slice(0, 30)) { try { const f = await it.read(); if (f.size === file.size && f.lastModified === file.lastModified) return dirOfPath(it.path); } catch { /* unreadable */ } }
  const first = ix.items[0]?.path || ''; return first.includes('/') ? first.split('/')[0] : '';
}

// ---------- one build's set of project files ----------
export function createProjectBuild(file) {
  const mounted = new Map(); // mount path -> {path, file}
  const skipped = []; let bytes = 0, sources = null;
  const getSources = async () => {
    if (sources) return sources; sources = [];
    const seen = globalThis.hmpSeenFiles ? Array.from(globalThis.hmpSeenFiles) : [];
    const add = async (label, ix) => { if (ix?.items.length) sources.push({ label, ix, base: await baseOf(ix, file) }); };
    await add('playlist', seen.length ? Index.fromFiles(seen) : null);
    await add('folder', await wsIndex());
    await add('dropped', await dropIndex());
    return sources;
  };
  // Mounts the first of `cands` that exists in a source. Returns the mounted entry or null.
  async function take(cands) {
    for (const c of cands) if (mounted.has(c)) return mounted.get(c);
    for (const c of cands) {
      for (const s of await getSources()) {
        const it = findIn(s.ix, s.base, c); if (!it) continue;
        let f; try { f = await it.read(); } catch { continue; }
        if (f.size > MAX_ONE || bytes + f.size > MAX_TOTAL || mounted.size >= MAX_FILES) { if (!skipped.includes(c)) skipped.push(c); return null; }
        const e = { path: c, file: f, from: s.label }; mounted.set(c, e); bytes += f.size; return e;
      }
    }
    return null;
  }
  async function scan(text, depth) {
    for (const r of scanRefs(text)) {
      const e = await take(r.cands);
      if (e && depth < MAX_DEPTH && SCANNABLE.test(e.path) && e.file.size <= MAX_SCAN && !e.scanned) { e.scanned = true; try { await scan(await e.file.text(), depth + 1); } catch { /* unreadable */ } }
    }
  }
  return {
    // Reads the document and mounts every file it names that a source has.
    async prescan(text) { await scan(text, 0); return mounted.size; },
    // Mounts files named by a failed build's log; returns how many were new.
    async addNames(names) {
      const before = mounted.size;
      for (const n of names) { const e = await take(/\.[A-Za-z0-9]{1,5}$/.test(n) ? [normPath(n)].filter(Boolean) : [normPath(n + '.tex'), normPath(n)].filter(Boolean)); if (e && SCANNABLE.test(e.path) && e.file.size <= MAX_SCAN && !e.scanned) { e.scanned = true; try { await scan(await e.file.text(), 1); } catch { /* unreadable */ } } }
      return mounted.size - before;
    },
    isMounted: (n) => [normPath(n), normPath(n + '.tex')].some((c) => c && mounted.has(c)),
    get extra() { return [...mounted.values()].map((e) => ({ path: e.path, file: e.file })); },
    get list() { return [...mounted.keys()]; },
    get bytes() { return bytes; }, get skipped() { return skipped; },
    async hasSources() { return (await getSources()).length > 0; },
  };
}
