// LaTeX files (.tex .ltx .latex) open as the BUILT document: the source is typeset by the TeX engine module
// (see tex-worker.mjs) and the PDF is shown in the PDF viewer. If the build cannot run, the source is shown.
// Also: a friendly page for compiled DVI files.
import { createProjectBuild, missingFromLog, projectInfo, restoreFolder, chooseFolder, reconnectFolder, clearFolder, refreshFolder } from './tex-project.mjs?v=6e8604e3';
const AUTO_LIMIT = 5 * 1048576, MAX_COMPILE = 64 * 1048576, TIMEOUT_MS = 300000;
const ENGINES = ['pdflatex', 'xelatex', 'lualatex'];

// Chooses the engine from a magic comment, the packages in the preamble, or Korean/CJK text. Reads at most 256 KB.
export async function detectTexEngine(file) {
  let head = '';
  try { head = new TextDecoder('utf-8').decode(new Uint8Array(await file.slice(0, 262144).arrayBuffer())); } catch { return 'pdflatex'; }
  const magic = /^\s*%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(pdflatex|xelatex|lualatex)/im.exec(head);
  if (magic) return magic[1].toLowerCase();
  const pre = head.split(/\\begin\{document\}/)[0];
  if (/\\directlua|\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:luacode|luatextra|lualatex-math|luaotfload)\b/.test(pre)) return 'lualatex';
  if (/\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:fontspec|unicode-math|polyglossia|xeCJK|kotex|xunicode|xltxtra|mathspec)\b/.test(pre) || /\\(?:setmainfont|setmainhangulfont|XeTeX)/.test(pre)) return 'xelatex';
  if (/[ᄀ-ᇿ㄰-㆏가-힣぀-ヿ一-鿿]/.test(head)) return 'xelatex';
  return 'pdflatex';
}

const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; };

export async function mountTexFile(file, container, { signal } = {}) {
  signal?.throwIfAborted();
  const stem = file.name.replace(/\.[^.\\/]+$/, '') || 'document';
  const root = el('section', 'height:100%;width:100%;display:flex;flex-direction:column;background:#fff;color:#111;font:13px system-ui,sans-serif;min-height:0');
  const bar = el('div', 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;background:#eef1f6;border-bottom:1px solid #c9d0dc');
  const status = el('span', 'flex:1 1 220px;min-width:160px'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const toggle = el('button', '', 'Show source'), again = el('button', '', 'Recompile');
  const engineLabel = el('label', 'display:flex;align-items:center;gap:4px', 'Engine:'), select = el('select');
  for (const n of ENGINES) { const o = el('option', '', n); o.value = n; select.append(o); }
  engineLabel.append(select);
  const projBtn = el('button', '', 'Project folder…'), clearBtn = el('button', '', 'Clear folder');
  projBtn.title = 'Choose the folder that holds the files this document uses (classes, pictures, chapters, .bib). Files opened in the playlist are searched automatically.';
  clearBtn.style.display = 'none';
  bar.append(status, toggle, again, projBtn, clearBtn, engineLabel);
  const panel = el('div', 'display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;background:#e8f1fb;color:#143a63;border-bottom:1px solid #aac6e6');
  const panelText = el('span', 'flex:1 1 280px;min-width:200px'), panelBtn = el('button', '', 'Choose folder…'), reBtn = el('button', '', 'Reconnect');
  panel.append(panelText, panelBtn, reBtn);
  const note = el('div', 'display:none;padding:8px 12px;background:#fff6dd;color:#5a4300;border-bottom:1px solid #e3d08a');
  const noteText = el('div'), details = el('details', 'margin-top:6px'), summary = el('summary', 'cursor:pointer', 'Show the build log (last 20 lines)'), logPre = el('pre', 'margin:6px 0 0;max-height:160px;overflow:auto;background:#fffdf3;border:1px solid #e3d08a;padding:6px;font:12px ui-monospace,Consolas,monospace;white-space:pre-wrap');
  details.append(summary, logPre); note.append(noteText, details);
  const stage = el('div', 'flex:1;min-height:0;position:relative');
  const pdfHolder = el('div', 'position:absolute;inset:0'), srcHolder = el('div', 'position:absolute;inset:0;display:none');
  stage.append(pdfHolder, srcHolder); root.append(bar, panel, note, stage); container.append(root);

  const life = new AbortController();
  let gen = 0, closed = false, worker = null, token = null, timer = null, ticker = null, pdfCleanup = null, srcCleanup = null, srcPromise = null, showing = 'built', engineAuto = 'pdflatex', proj = null, round = 0;

  async function removeTemp(t) {
    if (!t) return;
    for (let i = 0; i < 4; i++) {
      try { await (await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-tex-temp')).removeEntry(t, { recursive: true }); return; }
      catch (e) { if (e?.name === 'NotFoundError') return; await new Promise((r) => setTimeout(r, 120)); }
    }
  }
  function stopWorker() {
    clearTimeout(timer); clearInterval(ticker); worker?.terminate(); worker = null;
    const t = token; token = null; return removeTemp(t);
  }
  function unmountPdf() { try { pdfCleanup?.(); } catch { /* already gone */ } pdfCleanup = null; pdfHolder.textContent = ''; }
  async function mountSource() {
    if (!srcPromise) srcPromise = (async () => {
      const txt = new File([file], stem + '.txt', { type: 'text/plain', lastModified: file.lastModified });
      const mod = await import('../office-region/mount-text-region.mjs?v=cf8711b3');
      srcCleanup = await mod.mountTextRegion(txt, srcHolder, { signal: life.signal });
    })().catch(() => { srcHolder.textContent = 'The source could not be displayed.'; });
    return srcPromise;
  }
  function show(which) {
    showing = which;
    pdfHolder.style.display = which === 'built' ? '' : 'none';
    srcHolder.style.display = which === 'source' ? '' : 'none';
    toggle.textContent = which === 'built' ? 'Show source' : 'Show built document';
    if (which === 'source') void mountSource();
  }
  function setNote(text, log) {
    note.style.display = text ? '' : 'none'; noteText.textContent = text || '';
    details.style.display = log ? '' : 'none'; details.open = false; logPre.textContent = log || '';
  }
  const nameList = (a) => a.slice(0, 5).join(', ') + (a.length > 5 ? ` and ${a.length - 5} more` : '');
  function refreshBar() {
    const i = projectInfo(); projBtn.textContent = i.name ? `Project folder: ${i.name}…` : 'Project folder…'; clearBtn.style.display = i.name ? '' : 'none';
  }
  // The friendly panel: files the document needs but none of the sources had, or files skipped because of the size cap.
  function showPanel(missing) {
    const i = projectInfo(), parts = [];
    if (missing.length) parts.push(i.name
      ? `Still missing: ${nameList(missing)}. They were not found in the folder "${i.name}" or among the files you opened. Choose a different folder, or open the missing files too.`
      : `This document uses files that live next to it (${nameList(missing)}). Choose the folder that contains them. Files you have opened in the playlist are searched automatically.`);
    if (proj?.skipped.length) parts.push(`Some project files were left out because they are too large to load here (${nameList(proj.skipped)}).`);
    panel.style.display = parts.length ? 'flex' : 'none'; panelText.textContent = parts.join(' ');
    panelBtn.style.display = missing.length ? '' : 'none'; reBtn.style.display = missing.length && i.pending ? '' : 'none';
    reBtn.textContent = i.pending ? `Reconnect "${i.pending}"` : 'Reconnect'; refreshBar();
  }
  function fallbackToSource(text, log, state) {
    status.textContent = state; setNote(text, log); toggle.disabled = false; toggle.style.display = 'none'; show('source');
  }

  async function compile(retry) {
    if (closed) return;
    const n = ++gen;
    unmountPdf(); await stopWorker(); if (closed || n !== gen) return;
    setNote(''); toggle.style.display = ''; toggle.disabled = true; again.disabled = true; show('built');
    const t0 = performance.now(), engine = select.value;
    const tick = (what) => { status.textContent = `${what} (${Math.round((performance.now() - t0) / 1000)} s)`; };
    let what = 'Compiling…'; tick(what); ticker = setInterval(() => tick(what), 1000);
    const done = () => { again.disabled = false; clearInterval(ticker); };
    try {
      if (retry !== true) {
        round = 0; proj = createProjectBuild(file); panel.style.display = 'none';
        await restoreFolder(); refreshBar();
        try { await proj.prescan(await file.slice(0, 2097152).text()); } catch { /* the build can still run without project files */ }
        if (closed || n !== gen) return;
      }
      token = crypto.randomUUID();
      worker = new Worker(new URL('./tex-worker.mjs?v=1b28ac5d', import.meta.url), { type: 'module' });
      timer = setTimeout(() => { if (n !== gen) return; void stopWorker(); done(); fallbackToSource('The build took too long, so it was stopped. Showing the LaTeX source instead.', '', 'Build stopped'); }, TIMEOUT_MS);
      worker.onerror = () => { if (n !== gen || closed) return; void stopWorker(); done(); fallbackToSource('The TeX engine could not start in this browser. Showing the LaTeX source instead.', '', 'Build not available'); };
      worker.onmessage = async ({ data: m }) => {
        if (closed || n !== gen || m.id !== n) return;
        if (m.stage) { what = m.text.replace(/…?$/, '…'); tick(what); return; }
        clearTimeout(timer); done();
        if (m.fail) {
          void stopWorker();
          if (m.fail === 'unavailable') fallbackToSource('The TeX engine is not installed in this copy of HMP Web, or its support files could not be downloaded (are you offline?), so the built document cannot be shown. Showing the LaTeX source instead.', '', 'Build not available');
          else if (m.fail === 'storage') fallbackToSource('This browser cannot keep the temporary build files, so the built document cannot be shown. Showing the LaTeX source instead.', '', 'Build not available');
          else {
            const names = missingFromLog(m.full || m.log);
            if (round < 3 && names.length && await proj.addNames(names) > 0) { round++; void compile(true); return; }
            const miss = names.filter((x) => !proj.isMounted(x));
            fallbackToSource(miss.length ? 'The document could not be built because some files it uses were not found. Showing the source instead.' : 'The document could not be built. It may need a LaTeX package that is not available here, or it may contain a LaTeX error. Showing the source instead.', m.log || '', 'Build failed');
            showPanel(miss);
          }
          return;
        }
        try {
          const mountPdf = globalThis.hmpVisualViewers?.get('pdf');
          if (typeof mountPdf !== 'function') throw new Error('no pdf viewer');
          pdfHolder.textContent = '';
          const c = await mountPdf(new File([m.pdf], stem + '.pdf', { type: 'application/pdf' }), pdfHolder, { signal: life.signal });
          if (closed || n !== gen) { c?.(); return; }
          pdfCleanup = c; toggle.disabled = false; toggle.style.display = '';
          status.textContent = `Compiled with ${engine} · ${((performance.now() - t0) / 1000).toFixed(1)} s` + (proj.list.length ? ` · ${proj.list.length} project file${proj.list.length === 1 ? '' : 's'}` : '');
          showPanel([]);
        } catch {
          if (!closed && n === gen) { void stopWorker(); fallbackToSource('The built document could not be displayed. Showing the LaTeX source instead.', '', 'Build failed'); }
        }
      };
      worker.postMessage({ type: 'compile', id: n, file, session: token, engine, extra: proj.extra });
    } catch {
      clearInterval(ticker); again.disabled = false; fallbackToSource('The build could not be started. Showing the LaTeX source instead.', '', 'Build not available');
    }
  }

  toggle.onclick = () => show(showing === 'built' ? 'source' : 'built');
  again.onclick = () => { refreshFolder(); void compile(); };
  const choose = async () => { if (await chooseFolder()) void compile(); };
  projBtn.onclick = () => void choose(); panelBtn.onclick = () => void choose();
  reBtn.onclick = async () => { if (await reconnectFolder()) void compile(); };
  clearBtn.onclick = () => { clearFolder(); refreshBar(); void compile(); };
  select.onchange = () => void compile();
  const cleanup = () => {
    if (closed) return; closed = true; gen++; life.abort();
    unmountPdf(); try { srcCleanup?.(); } catch { /* already gone */ }
    void stopWorker(); signal?.removeEventListener('abort', cleanup); root.remove();
  };
  signal?.addEventListener('abort', cleanup, { once: true });

  engineAuto = await detectTexEngine(file); select.value = engineAuto;
  if (file.size > MAX_COMPILE) {
    again.textContent = 'Compile'; again.disabled = true; toggle.style.display = 'none'; select.disabled = true;
    status.textContent = 'This file is too large to build in the browser (limit 64 MB). Showing the source.';
    show('source');
  } else if (file.size > AUTO_LIMIT) {
    again.textContent = 'Compile'; toggle.style.display = 'none';
    status.textContent = `This file is large (${(file.size / 1048576).toFixed(1)} MB), so it is not built automatically. Showing the source.`;
    show('source');
    again.addEventListener('click', () => { again.textContent = 'Recompile'; }, { once: true });
  } else {
    status.textContent = 'Compiling…'; void compile(); void restoreFolder().then(refreshBar);
  }
  return cleanup;
}

// The friendly DVI note: shown when the DVI page viewer (dvi-view.mjs) cannot read a file (damaged, or an XDV / other engine variant); points to the source.
export async function mountDviNote(file, container, { signal } = {}) {
  const box = el('div', 'padding:28px;max-width:560px;margin:40px auto;font:14px/1.5 system-ui,sans-serif;color:#222;background:#fff;border:1px solid #c9d0dc;border-radius:6px');
  box.append(el('div', 'font-weight:600;margin-bottom:8px', 'This is a compiled TeX page file (DVI).'), el('div', '', `${file.name} holds typeset pages in a format meant for printing tools. To read it here, open the LaTeX source (.tex) that produced it: HMP Web builds the pages for you.`));
  box.dataset.hmpNoPictures = '1'; // the page reads this: with no pages drawn there is nothing to drop a picture on, so no picture bar
  container.append(box);
  const cleanup = () => { box.remove(); signal?.removeEventListener('abort', cleanup); };
  signal?.addEventListener('abort', cleanup, { once: true });
  return cleanup;
}
