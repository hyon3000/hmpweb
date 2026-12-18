// SPDX-License-Identifier: MIT OR Beerware
// Thin HMP adapter for the optional TeX engine module in this folder. It contains no engine code: the engine
// (SwiftLaTeX pdfTeX, AGPL-3.0) lives in ./swiftlatex/ and runs in its own Worker; the TeX Live files are in ./texlive/.
// Interface used by ../../tex/tex-worker.mjs: HMP_TEX_DISK_API === 1 and compile({directory, main, engine, passes, onProgress})
// -> {success, log}. The source is read from, and main.pdf is written to, the OPFS directory handle `directory`.
// If this folder (or its companion files) is missing, importing this module fails and the app shows its
// "TeX engine not installed" note.
export const HMP_TEX_DISK_API = 1;

const GLUE = new URL('./swiftlatex/hmp-tex-glue.js', import.meta.url).href;
const WASM = new URL('./swiftlatex/swiftlatexpdftex.wasm', import.meta.url).href;
const FORMAT = new URL('./texlive/pdftex/10/swiftlatexpdftex.fmt', import.meta.url).href;
const MANIFEST = new URL('./texlive/manifest.json', import.meta.url).href;

// Refuse to load unless every required file answers (a missing folder or missing companion files must not look like a build error).
for (const u of [GLUE, WASM, MANIFEST, FORMAT]) {
  const r = await fetch(u, { method: 'HEAD' });
  if (!r.ok) throw new Error('TeX engine module is incomplete');
}

export const engines = ['pdflatex'];

export async function compile({ directory, main = 'main.tex', engine = 'pdflatex', passes = 2, onProgress = () => {} } = {}) {
  if (engine !== 'pdflatex') {
    return { success: false, log: `The ${engine} engine is not part of this module (only pdflatex). Choose pdflatex in the Engine list.` };
  }
  const src = await (await directory.getFileHandle(main)).getFile();
  const worker = new Worker(GLUE);
  try {
    const result = await new Promise((resolve, reject) => {
      worker.onerror = () => reject(new Error('engine worker failed'));
      worker.onmessage = ({ data: m }) => {
        if (m.t === 'progress') onProgress(m.text);
        else if (m.t === 'ready') worker.postMessage({ t: 'run', file: src, name: 'main.tex', passes });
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
