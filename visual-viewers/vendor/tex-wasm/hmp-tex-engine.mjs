// SPDX-License-Identifier: MIT OR Beerware
// Thin HMP adapter for the optional TeX engine module in this folder. It contains no engine code: the engine
// (SwiftLaTeX pdfTeX, AGPL-3.0) lives in ./swiftlatex/ and runs in its own Worker; the TeX Live files are in ./texlive/.
// Interface used by ../../tex/tex-worker.mjs: HMP_TEX_DISK_API === 1 and compile({directory, main, engine, passes, onProgress})
// -> {success, log}. The source is read from, and main.pdf is written to, the OPFS directory handle `directory`.
// If this folder (or its companion files) is missing, importing this module fails and the app shows its
// "TeX engine not installed" note.
export const HMP_TEX_DISK_API = 1;

const GLUE = new URL('./swiftlatex/hmp-tex-glue.js?v=ab2ef91b', import.meta.url).href;
const WASM = new URL('./swiftlatex/swiftlatexpdftex.wasm', import.meta.url).href;
// TeX Live files: use the copy next to this module when it exists (offline / native / local use); otherwise the
// hosted copy in the storage repo (static hosting cannot hold the ~115 MB tree). Only files LaTeX asks for are fetched.
const LOCAL_TREE = new URL('./texlive/', import.meta.url).href;
const STORAGE_TREE = 'https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/visual-viewers/vendor/tex-wasm/texlive/';
// Shared hosted-storage helper (retry + raw / jsDelivr fallback). This module also works without it (plain fetch).
try { await import('../../../hmp-storage-fetch.js?v=aab2be74'); } catch { /* helper missing: plain fetch */ }
const readTree = (base, name) => globalThis.hmpStorage && base.startsWith(globalThis.hmpStorage.RAW_BASE)
  ? globalThis.hmpStorage.fetchStorage(base + name) : fetch(base + name);
async function hasTree(base) {
  try {
    const r = await readTree(base, 'manifest.json');
    if (!r.ok) return false;
    const list = JSON.parse(await r.text());
    return Array.isArray(list) && list.includes('10/swiftlatexpdftex.fmt');
  } catch { return false; }
}
const TREE = (await hasTree(LOCAL_TREE)) ? LOCAL_TREE : (await hasTree(STORAGE_TREE)) ? STORAGE_TREE : null;

// Refuse to load unless every required file answers (a missing folder or missing companion files must not look like a build error).
if (!TREE) throw new Error('TeX engine module is incomplete');
for (const u of [GLUE, WASM]) {
  const r = await fetch(u, { method: 'HEAD' });
  if (!r.ok) throw new Error('TeX engine module is incomplete');
}

export const engines = ['pdflatex'];

// extra: optional project files [{path, file}] (path relative to the folder of the main file); they are mounted next to it before the build.
export async function compile({ directory, main = 'main.tex', engine = 'pdflatex', passes = 2, extra = [], onProgress = () => {} } = {}) {
  if (engine !== 'pdflatex') {
    return { success: false, log: `The ${engine} engine is not part of this module (only pdflatex). Choose pdflatex in the Engine list.` };
  }
  const src = await (await directory.getFileHandle(main)).getFile();
  const worker = new Worker(GLUE + '&tree=' + encodeURIComponent(TREE));
  try {
    const result = await new Promise((resolve, reject) => {
      worker.onerror = () => reject(new Error('engine worker failed'));
      worker.onmessage = ({ data: m }) => {
        if (m.t === 'progress') onProgress(m.text);
        else if (m.t === 'download') onProgress('Downloading TeX support files… ' + (m.bytes / 1048576 < 0.1 ? Math.max(1, Math.round(m.bytes / 1024)) + ' KB' : (m.bytes / 1048576).toFixed(1) + ' MB'));
        else if (m.t === 'ready') worker.postMessage({ t: 'run', file: src, name: 'main.tex', passes, extra });
        else if (m.t === 'unavailable') reject(new Error('engine files missing'));
        else if (m.t === 'done') resolve(m);
      };
    });
    if (!result.ok) return { success: false, log: result.log };
    const handle = await (await directory.getFileHandle('main.pdf', { create: true })).createSyncAccessHandle();
    try {
      handle.truncate(0);
      const bytes = new Uint8Array(result.pdf);
      for (let p = 0; p < bytes.length; p += 1048576) handle.write(bytes.subarray(p, Math.min(p + 1048576, bytes.length)), { at: p });
      handle.flush();
    } finally { handle.close(); }
    return { success: true, log: result.log };
  } finally { worker.terminate(); }
}
