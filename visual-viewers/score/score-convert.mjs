// Opens score files that are not .hmpscore (NoteWorthy, MusicXML, ...) by converting them to an .hmpscore File.
// The converter module (visual-viewers/vendor/score-convert/) is loaded on demand and stays optional: without it every
// function here answers with a friendly message instead of throwing. Order of attempts: the converter's own module worker,
// then a plain (non-module) fallback worker, then the page itself for small files.
export const CONVERT_EXT = new Set('nwc nwctxt mxl musicxml mscx mscz gp gp3 gp4 gp5 gpx mus musx'.split(' '));
export const SCORE_EXT = new Set(['hmpscore', ...CONVERT_EXT]);
export const MSG_MISSING = 'This file type needs the optional converter, which is not installed.';
export const MSG_FAILED = 'This score file could not be converted. It may be damaged, or it may use features the converter does not know yet.';
export const MSG_CANCELLED = 'Opening was cancelled.';
const MSG_OTHER = 'This kind of score file cannot be opened here yet. In your notation program, save or export it as MusicXML and open that copy.';
const MSG_NO_WORKER = 'Your browser blocked background processing, and this score is too large to open without it. Try another browser, or open a smaller part of the score.';
const INPAGE_LIMIT = 24 * 1024 * 1024;
const MAX = 2 * 1024 * 1024 * 1024;
const PLAIN = /^[A-Za-z0-9 ,.'()\-:;!?]{4,200}$/;
const friendlyOr = (text, fallback) => { const s = typeof text === 'string' ? text.trim() : ''; return PLAIN.test(s) ? (/[.!?]$/.test(s) ? s : s + '.') : fallback; };
export const baseName = n => String(n).replace(/\.[^.\\/]*$/, '') || String(n);
export const extOf = n => (String(n).split('.').pop() || '').toLowerCase();

// Looks at the first bytes: which score kind is this really? ('hmpscore' | 'nwctxt' | 'nwc' | 'zip' | 'xml' | '')
export async function sniffScore(file) {
  try {
    const t = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(0, 256).arrayBuffer())).replace(/^\xEF\xBB\xBF/, '');
    if (/^\s*\{"hmpscore"/.test(t)) return 'hmpscore';
    if (t.startsWith('!NoteWorthyComposer')) return 'nwctxt';
    if (t.startsWith('[NoteWorthy Composer') || t.startsWith('[NWZ]')) return 'nwc';
    if (t.startsWith('PK')) return 'zip';
    if (t.startsWith('BCFZ') || t.startsWith('BCFS')) return 'gpx';
    if (t.slice(0, 40).includes('FICHIER GUITAR PRO')) return 'gp5';
    if (/^\s*(<\?xml[^>]*>\s*)?<museScore/.test(t)) return 'mscx';
    if (/^\s*<\?xml|^\s*<score-(partwise|timewise)/.test(t) && /score-(partwise|timewise)/.test(t)) return 'xml';
  } catch { /* unreadable: the caller shows its own message */ }
  return '';
}

// ---- progress with cancel (appears only when a conversion takes longer than one second) ----
function progressUi(name, onCancel) {
  let el = null, label = null;
  const timer = setTimeout(() => {
    if (typeof document === 'undefined') return;
    el = document.createElement('div'); el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#222;color:#eee;font:14px system-ui,sans-serif;padding:10px 14px;border-radius:8px;box-shadow:0 2px 12px #0008;display:flex;gap:12px;align-items:center';
    label = document.createElement('span'); label.textContent = 'Opening ' + name + '…';
    const b = document.createElement('button'); b.textContent = 'Cancel'; b.style.cssText = 'font:inherit;padding:3px 10px;cursor:pointer'; b.onclick = onCancel;
    el.append(label, b); document.body.append(el);
  }, 1000);
  return { update(n) { if (label) label.textContent = 'Opening ' + name + '… ' + n.toLocaleString() + ' measures read'; }, done() { clearTimeout(timer); el?.remove(); } };
}

// ---- output sink: .hmpscore text goes to a disk-backed file (OPFS) when possible, else to Blob parts ----
async function makeSink() {
  const parts = []; let buf = '', size = 0, w = null, handle = null, dir = null;
  try {
    dir = await navigator.storage.getDirectory();
    try { for await (const [n, h] of dir.entries()) if (n.startsWith('hmp-score-out-')) { const f = await h.getFile(); if (Date.now() - f.lastModified > 3600e3) await dir.removeEntry(n).catch(() => {}); } } catch { /* cleanup is best effort */ }
    handle = await dir.getFileHandle('hmp-score-out-' + Date.now() + '-' + Math.random().toString(36).slice(2), { create: true });
    w = await handle.createWritable();
  } catch { w = null; handle = null; }
  const flush = async () => { if (!buf) return; size += buf.length; if (w) await w.write(buf); else parts.push(new Blob([buf])); buf = ''; };
  return {
    async push(line) { buf += String(line).replace(/\n$/, '') + '\n'; if (buf.length > 1 << 20) await flush(); },
    async finish(name) { await flush(); if (!size) throw new Error('empty'); if (w) { await w.close(); return new File([await handle.getFile()], name, { type: 'application/x-ndjson' }); } return new File(parts, name, { type: 'application/x-ndjson' }); },
    async abort() { try { await w?.abort(); await dir?.removeEntry(handle.name); } catch { /* ignore */ } },
  };
}

// A converter-side failure is always a ScoreConvertError; anything else before the first line means the worker itself could not run.
const failedStart = e => !(e && e.name === 'ScoreConvertError') || /could not be started|stopped unexpectedly/.test(e.message);
const isAbort = e => e && e.name === 'AbortError';

// Module workers can be blocked (old browsers, policies, a missing worker file). The probe starts the converter's own worker file
// once and waits for its "ready" message, so a blocked worker is noticed at once instead of leaving the page waiting.
function probeModuleWorker() {
  return new Promise(res => {
    let w, t; const end = ok => { clearTimeout(t); try { w?.terminate(); } catch { /* ignore */ } res(ok); };
    try { w = new Worker(new URL('../vendor/score-convert/gpl/worker.js', import.meta.url), { type: 'module' }); } catch { res(false); return; }
    w.onmessage = e => end(e.data && e.data.t === 'ready'); w.onerror = ev => { ev.preventDefault?.(); end(false); }; t = setTimeout(() => end(false), 8000);
  });
}
const blocked = () => { const e = new Error('worker'); e.workerBlocked = true; return e; };

async function viaModule(mod, file, ext, sink, ctl) {
  if (!(await probeModuleWorker())) throw blocked();
  let n = 0;
  const it = mod.convert(file, ext, { signal: ctl.signal, onWarnings: w => { ctl.warnings = w; } })[Symbol.asyncIterator]();
  const aborted = new Promise(r => ctl.signal.addEventListener('abort', () => r({ aborted: true }), { once: true }));
  try {
    for (;;) {
      // Cancel must work while the converter is still reading (no output lines yet): race the next line against the abort.
      const r = await Promise.race([it.next(), aborted]);
      if (r.aborted || ctl.signal.aborted) { void it.return?.().catch?.(() => {}); throw new DOMException('Aborted', 'AbortError'); }
      if (r.done) return;
      await sink.push(r.value); if (!(++n & 63)) ctl.ui.update(n);
    }
  } catch (e) { if (n === 0 && !isAbort(e) && failedStart(e)) { const err = new Error('worker'); err.workerBlocked = true; throw err; } throw e; }
}

function viaClassicWorker(file, ext, ctl) {
  return new Promise((res, rej) => {
    let w; try { w = new Worker(new URL('./score-convert-worker.mjs?v=a5e9d1ed', import.meta.url)); } catch { const e = new Error('worker'); e.workerBlocked = true; rej(e); return; }
    const stop = () => { w.terminate(); rej(new DOMException('Aborted', 'AbortError')); };
    ctl.signal.addEventListener('abort', stop, { once: true });
    w.onmessage = ({ data: m }) => {
      if (m.progress) { ctl.ui.update(m.progress); return; }
      ctl.signal.removeEventListener('abort', stop); w.terminate();
      if (m.blob) res(m.blob); else if (m.missing) { const e = new Error('worker'); e.workerBlocked = true; rej(e); } else { const e = new Error(m.message || ''); e.friendly = m.message || ''; rej(e); }
    };
    w.onerror = ev => { ev.preventDefault?.(); w.terminate(); const e = new Error('worker'); e.workerBlocked = true; rej(e); };
    w.postMessage({ file, ext, url: new URL('../vendor/score-convert/gpl/convert.js', import.meta.url).href });
  });
}

async function viaPage(file, ext, sink, ctl) {
  const { convertLines } = await import('../vendor/score-convert/gpl/convert.js');
  let n = 0;
  for await (const l of convertLines(file, ext)) { if (ctl.signal.aborted) throw new DOMException('Aborted', 'AbortError'); await sink.push(l); if (!(++n & 63)) { ctl.ui.update(n); await new Promise(r => setTimeout(r)); } }
}

// Resolves to {file} (an .hmpscore File), or {message, kind?} where kind is 'cancelled' | 'missing' | 'failed' | 'other'.
export async function convertToHmpscore(file, { signal } = {}) {
  const sniff = await sniffScore(file);
  let ext = extOf(file.name);
  if (sniff === 'hmpscore') return { file: ext === 'hmpscore' ? file : new File([file], baseName(file.name) + '.hmpscore', { type: 'application/x-ndjson' }) };
  if (ext === 'hmpscore') return { message: 'This file does not look like a score the editor can read.', kind: 'failed' };
  const zipOwn = ['mscz', 'gp', 'musx'];
  if (['nwctxt', 'nwc', 'gpx', 'mscx'].includes(sniff)) ext = sniff;
  else if (sniff === 'gp5') ext = /^gp[345]$/.test(ext) ? ext : 'gp5';
  else if (sniff === 'zip') ext = zipOwn.includes(ext) ? ext : 'mxl';
  else if (sniff === 'xml') ext = 'musicxml';
  if (!['nwc', 'nwctxt', 'mxl', 'musicxml', 'mscx', 'mscz', 'gp', 'gp3', 'gp4', 'gp5', 'gpx', 'musx'].includes(ext)) return { message: MSG_OTHER, kind: 'other' };
  if (file.size > MAX) return { message: 'This score file is very large, so it cannot be converted here. Try saving a smaller part of it.', kind: 'failed' };
  let mod;
  try { mod = await import('../vendor/score-convert/hmp-score-convert.mjs?v=b08fd9f4'); } catch { return { message: MSG_MISSING, kind: 'missing' }; }
  const ac = new AbortController(); signal?.addEventListener('abort', () => ac.abort(), { once: true });
  const ctl = { signal: ac.signal, ui: progressUi(file.name, () => ac.abort()) };
  const sink = await makeSink();
  const outName = baseName(file.name) + '.hmpscore';
  try {
    try { await viaModule(mod, file, ext, sink, ctl); return { file: await sink.finish(outName), warnings: ctl.warnings || [] }; }
    catch (e) {
      if (!e.workerBlocked) throw e;
    }
    await sink.abort();
    try { const b = await viaClassicWorker(file, ext, ctl); return { file: new File([b], outName, { type: 'application/x-ndjson' }) }; }
    catch (e) {
      if (!e.workerBlocked) throw e;
    }
    if (file.size > INPAGE_LIMIT) return { message: MSG_NO_WORKER, kind: 'failed' };
    const sink2 = await makeSink();
    try { await viaPage(file, ext, sink2, ctl); return { file: await sink2.finish(outName) }; } catch (e) { await sink2.abort(); throw e; }
  } catch (e) {
    await sink.abort();
    if (ac.signal.aborted || e?.name === 'AbortError') return { message: MSG_CANCELLED, kind: 'cancelled' };
    const m = e && (e.name === 'ScoreConvertError' ? e.message : e.friendly);
    return { message: friendlyOr(m, MSG_FAILED), kind: 'failed' };
  } finally { ctl.ui.done(); }
}
