// RTF viewer: formatted, paged reader for .rtf files. Only one part (about 256 KB of RTF) is turned into DOM at a time.
// Text is set with textContent only; links are limited to http, https and mailto. Own MIT code.
import {TW_PER_PT, TW_PER_PX, paraLineHeight} from '../office-region/office-units.mjs?v=effa3dc7';
const BORDER_STYLE = {s: 'solid', th: 'solid', triple: 'double', hair: 'solid', dashsm: 'dashed', dashd: 'dashed',
  dashdd: 'dashed', dash: 'dashed', dot: 'dotted', db: 'double', none: 'none', inset: 'inset', outset: 'outset'};
const ALIGN = ['left', 'center', 'right', 'justify'];

function safeUrl(u) {
  return typeof u === 'string' && /^(https?:\/\/|mailto:)/i.test(u) && u.length < 2049 ? u : '';
}

function runEl(r, ctx) {
  if (r.img !== undefined) return imageEl(r, ctx);
  const el = r.k && safeUrl(r.k) ? document.createElement('a') : document.createElement('span');
  el.textContent = r.s ?? '';
  const f = r.f || 0;
  const st = el.style;
  if (f & 1) st.fontWeight = 'bold';
  if (f & 2) st.fontStyle = 'italic';
  const deco = [];
  if (f & 4) deco.push('underline');
  if (f & 8) deco.push('line-through');
  if (deco.length) st.textDecoration = deco.join(' ');
  if (f & 16) st.verticalAlign = 'super';
  if (f & 32) st.verticalAlign = 'sub';
  if (f & 64) st.textTransform = 'uppercase';
  if (f & 128) st.fontVariant = 'small-caps';
  if (f & 256) {
    st.color = '#666'; st.fontStyle = 'italic'; st.backgroundColor = '#eee';
    st.border = '1px dashed #aaa'; st.padding = '0 3px'; st.borderRadius = '3px';
  }
  if (r.c) st.color = r.c;
  if (r.g) st.backgroundColor = r.g;
  if (r.n) st.fontFamily = JSON.stringify(String(r.n).slice(0, 80)) + ', sans-serif';
  if (r.z) st.fontSize = (r.z / 2) + 'pt';
  if (el.tagName === 'A') {
    el.href = safeUrl(r.k);
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
  }
  return el;
}

function imageEl(r, ctx) {
  const item = ctx.blobs[r.img];
  const holder = document.createElement('span');
  holder.style.display = 'inline-block';
  holder.style.maxWidth = '100%';
  if (r.pi !== undefined) holder.dataset.rtfPic = String(r.pi); // the picture's number in the file (pic-scan/flow.mjs)
  if (!item) { holder.textContent = '[Picture format not shown]'; return holder; }
  const size = (el) => {
    if (r.w) el.style.width = r.w + 'px';
    if (r.h) el.style.height = r.h + 'px';
    el.style.maxWidth = '100%';
  };
  if (item.kind === 'emf' || item.kind === 'wmf') {
    holder.textContent = 'Loading picture...';
    ctx.pending.push(async () => {
      try {
        const {renderMetafile} = await import('../office-region/emf-render.mjs?v=c4d20225');
        const bytes = new Uint8Array(await item.blob.arrayBuffer());
        const canvas = (await renderMetafile(bytes, {width: r.w || undefined, height: r.h || undefined})).canvas;   // renderMetafile() returns {canvas, kind, aspect}
        canvas.style.cssText = 'position:static;inset:auto;display:block;max-width:100%;height:auto';   // the page's own canvas rule would lay it over the whole stage
        if (r.w) canvas.style.width = r.w + 'px';
        holder.replaceChildren(canvas);
      } catch {
        holder.textContent = '[Picture format not shown]';
      }
    });
    return holder;
  }
  const img = new Image();
  img.alt = 'Picture';
  size(img);
  const url = URL.createObjectURL(item.blob);
  ctx.urls.push(url);
  img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), {textContent: '[Picture format not shown]'})); };
  img.src = url;
  if (r.cr && r.fw && r.fh && r.w && r.h) { // cropped (\piccropl...): show the wanted part of the whole picture
    Object.assign(img.style, {width: r.fw + 'px', height: r.fh + 'px', maxWidth: 'none', marginLeft: (-r.cr.l * r.fw) + 'px', marginTop: (-r.cr.t * r.fh) + 'px', display: 'block'});
    holder.style.overflow = 'hidden'; holder.style.verticalAlign = 'bottom'; holder.style.width = r.w + 'px'; holder.style.height = r.h + 'px';
    holder.append(img);
    return holder;
  }
  if (r.pi !== undefined) img.dataset.rtfPic = String(r.pi);
  return img;
}

function paraEl(b, ctx) {
  const el = document.createElement('p');
  const st = el.style;
  st.margin = '0';
  if (b.fn) { el.className = 'rtf-note'; st.fontSize = '80%'; st.marginTop = '2px'; }
  if (b.a) st.textAlign = ALIGN[b.a] || 'left';
  if (b.li) st.marginLeft = (b.li / TW_PER_PT) + 'pt';
  if (b.ri) st.marginRight = (b.ri / TW_PER_PT) + 'pt';
  if (b.fi) st.textIndent = (b.fi / TW_PER_PT) + 'pt';
  if (b.sb) st.marginTop = (b.sb / TW_PER_PT) + 'pt';
  if (b.sa) st.marginBottom = (b.sa / TW_PER_PT) + 'pt';
  // Shared rule with DOCX/DOC (office-units.paraLineHeight): \slmult1 counts 240ths of single spacing (single = 1.2);
  // otherwise \sl is twips, negative = exact, positive = at least (drawn as a fixed line height, as before).
  const L = paraLineHeight(b.sl, b.slm ? 'multiple' : 'sign');
  if (L) st.lineHeight = L.multiple ? String(Math.max(0.5, Math.min(4, L.multiple))) : (Math.max(8, (L.exact ?? L.atLeast) / TW_PER_PT) + 'pt');
  if (b.lb) {
    const l = document.createElement('span');
    l.textContent = b.lb + ' ';
    l.style.fontVariantNumeric = 'tabular-nums';
    el.append(l);
  }
  const rs = b.rs || [];
  for (const r of rs) el.append(runEl(r, ctx));
  if (!rs.length) el.append(document.createElement('br'));
  return el;
}

function tableEl(rows, ctx) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'overflow-x:auto;max-width:100%;margin:6px 0';
  const t = document.createElement('table');
  t.style.cssText = 'border-collapse:collapse;max-width:100%';
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const c of row.cells) {
      const td = document.createElement('td');
      if (c.sp && c.sp > 1) td.colSpan = Math.min(64, c.sp);
      td.style.width = Math.max(0, c.w / TW_PER_PT) + 'pt';
      td.style.verticalAlign = c.va || 'top';
      td.style.padding = '3px 6px';
      td.style.wordBreak = 'break-word';
      if (c.bg) td.style.backgroundColor = c.bg;
      for (const [side, prop] of [['t', 'Top'], ['r', 'Right'], ['b', 'Bottom'], ['l', 'Left']]) {
        const e = c.bd && c.bd[side];
        if (!e) continue;
        const style = BORDER_STYLE[e.s] || 'solid';
        if (style === 'none') continue;
        td.style['border' + prop] = `${Math.max(1, Math.min(6, Math.round((e.w || 5) / TW_PER_PT)))}px ${style} ${e.c || '#000'}`;
      }
      for (const bl of c.bl || []) td.append(paraEl(bl, ctx));
      tr.append(td);
    }
    t.append(tr);
  }
  wrap.append(t);
  return wrap;
}

function blocksToNodes(blocks, ctx) {
  const out = [];
  let rows = null;
  for (const b of blocks) {
    if (b.t === 'row') {
      if (!rows) rows = [];
      rows.push(b);
      continue;
    }
    if (rows) { out.push(tableEl(rows, ctx)); rows = null; }
    if (b.t === 'pb') { const hr = document.createElement('hr'); hr.className = 'rtf-break'; out.push(hr); continue; }
    out.push(paraEl(b, ctx));
  }
  if (rows) out.push(tableEl(rows, ctx));
  return out;
}

export async function mountRtf(file, container, {signal} = {}) {
  let worker = null;
  let closed = false;
  const urls = [];
  const root = document.createElement('section');
  root.className = 'hmp-rtf';
  root.style.cssText = 'height:100%;display:flex;flex-direction:column;background:#e6e6e6;color:#222;min-height:0';
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 8px;background:#f4f4f4;border-bottom:1px solid #c8c8c8;font:14px system-ui,sans-serif';
  const mkBtn = (label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'padding:4px 10px;font:inherit;cursor:pointer';
    return b;
  };
  const prevBtn = mkBtn('Previous');
  const nextBtn = mkBtn('Next');
  const pageInput = document.createElement('input');
  pageInput.type = 'number';
  pageInput.min = '1';
  pageInput.value = '1';
  pageInput.setAttribute('aria-label', 'Part number');
  pageInput.style.cssText = 'width:5.5em;font:inherit;padding:3px';
  const ofLabel = document.createElement('span');
  const plainBtn = mkBtn('View as plain text');
  const titleEl = document.createElement('span');
  titleEl.style.cssText = 'color:#555;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:40vw';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.style.cssText = 'color:#555;flex-basis:100%;font-size:13px';
  bar.append(prevBtn, pageInput, ofLabel, nextBtn, plainBtn, titleEl, status);
  const scroller = document.createElement('div');
  scroller.style.cssText = 'flex:1;overflow:auto;padding:16px 8px;min-height:0';
  const paper = document.createElement('article');
  paper.className = 'rtf-paper';
  paper.style.cssText = 'background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);margin:0 auto;box-sizing:border-box;max-width:816px;width:100%;min-height:50vh;padding:48px 64px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.35;font:12pt Calibri,Arial,sans-serif';
  scroller.append(paper);
  root.append(bar, scroller);
  container.append(root);

  let index = 0, plain = false, reqId = 0, parts = 0, partsDone = false, lastIsEnd = false, busy = false;
  let partLabel = '', lastNote = '';
  let watchdog = null;
  const revoke = () => { for (const u of urls.splice(0)) URL.revokeObjectURL(u); };
  const setStatus = (t) => { status.textContent = t; };
  const updateCounter = () => {
    ofLabel.textContent = partsDone ? ' of ' + parts : ' of ' + parts + (lastIsEnd ? '' : '+');
    prevBtn.disabled = index <= 0;
    nextBtn.disabled = lastIsEnd || (partsDone && index + 1 >= parts);
    plainBtn.textContent = plain ? 'Formatted view' : 'View as plain text';
  };

  function fallbackToTextViewer(reason) {
    if (closed) return;
    cleanup();
    closed = true;
    root.remove();
    import('../office-region/mount-text-region.mjs?v=cf8711b3').then(m => m.mountTextRegion(file, container, {signal})).catch(() => {
      const note = document.createElement('p');
      note.textContent = reason || 'This document could not be displayed here. Save a copy as DOCX or ODT and open that instead.';
      container.append(note);
    });
  }

  function go(i) {
    if (closed || i < 0) return;
    index = i;
    reqId++;
    busy = true;
    pageInput.value = String(i + 1);
    setStatus(`Reading part ${i + 1}...`);
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (busy) setStatus('This part is taking a while. You can keep reading other parts, or try again.');
    }, 8000);
    worker.postMessage({type: 'window', id: reqId, index: i, plain});
    updateCounter();
  }

  function showResult(m) {
    busy = false;
    clearTimeout(watchdog);
    revoke();
    if (m.end) {
      lastIsEnd = true;
      parts = m.parts; partsDone = true;
      index = Math.max(0, m.parts - 1);
      pageInput.value = String(index + 1);
      setStatus('End of the document.');
      updateCounter();
      return;
    }
    if (m.raw) {
      const pre = document.createElement('div');
      pre.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;font:13px monospace';
      pre.textContent = m.text;
      paper.replaceChildren(pre);
      parts = m.parts; partsDone = true;
      lastIsEnd = !!m.last;
      setStatus('This file is not a formatted RTF document, so its text is shown as it is.');
      scroller.scrollTop = 0;
      updateCounter();
      return;
    }
    const ctx = {blobs: m.blobs || [], urls, pending: []};
    const doc = m.doc || {};
    const page = (k) => Math.max(1, Math.round((k || 0) / TW_PER_PX));
    paper.style.maxWidth = Math.min(816, page(doc.pw || 12240)) + 'px';
    paper.dataset.hmpPxW = String(Math.min(816, page(doc.pw || 12240))); // the page's own width in CSS px (picture placing, doc-picture-dom.mjs)
    paper.style.paddingLeft = `min(${Math.min(96, page(doc.ml || 1440))}px, 7vw)`;
    paper.style.paddingRight = `min(${Math.min(96, page(doc.mr || 1440))}px, 7vw)`;
    paper.style.paddingTop = `min(${Math.min(96, page(doc.mt || 1440))}px, 7vw)`;
    paper.style.paddingBottom = `min(${Math.min(96, page(doc.mb || 1440))}px, 7vw)`;
    const nodes = blocksToNodes(m.blocks || [], ctx);
    if (!nodes.length) {
      const empty = document.createElement('p');
      empty.style.color = '#666';
      empty.textContent = 'This part of the document is empty.';
      nodes.push(empty);
    }
    paper.replaceChildren(...nodes);
    for (const job of ctx.pending) job();
    parts = m.parts;
    partsDone = !!m.done;
    lastIsEnd = !!m.last;
    index = m.index;
    pageInput.value = String(index + 1);
    const meta = m.meta || {};
    titleEl.textContent = meta.title ? meta.title + (meta.author ? ' \u2014 ' + meta.author : '') : (file.name || '');
    lastNote = m.error || '';
    partLabel = `Part ${m.index + 1} \u00b7 ${plain ? 'plain text' : 'formatted'}`;
    showPartStatus();
    scroller.scrollTop = 0;
    updateCounter();
  }

  function showPartStatus() {
    const count = partsDone ? ' of ' + parts : '';
    const tail = partsDone ? '' : ' \u00b7 indexing the rest of the file...';
    setStatus(partLabel.replace(/^Part \d+/, (x) => x + count) + (lastNote ? ' \u00b7 ' + lastNote : '') + tail);
  }

  function onWorkerMessage({data: m}) {
    if (closed) return;
    if (m.type === 'ready') {
      if (m.raw) setStatus(m.size === 0 ? 'This file is empty.' : 'This file does not start like a formatted RTF document. Showing its text.');
      go(0);
      return;
    }
    if (m.type === 'progress') {
      const wasDone = partsDone;
      parts = m.parts; partsDone = m.done;
      if (m.error) lastNote = m.error;
      if (partLabel && partsDone !== wasDone) showPartStatus();
      updateCounter();
      return;
    }
    if (m.type === 'fatal') { fallbackToTextViewer(); return; }
    if (m.type === 'window') {
      if (m.id !== reqId) return;
      showResult(m.result);
    }
  }

  function onWorkerError(e) {
    console.error('[HMP] RTF viewer error', e);
    fallbackToTextViewer();
  }

  function cleanup() {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    try { worker?.terminate(); } catch {}
    worker = null;
    revoke();
    signal?.removeEventListener('abort', cleanup);
    root.remove();
  }

  prevBtn.onclick = () => go(index - 1);
  nextBtn.onclick = () => go(index + 1);
  plainBtn.onclick = () => { plain = !plain; go(index); };
  pageInput.onchange = () => {
    const n = Math.floor(Number(pageInput.value));
    if (Number.isFinite(n) && n >= 1) go(n - 1); else pageInput.value = String(index + 1);
  };
  pageInput.onkeydown = (e) => { if (e.key === 'Enter') pageInput.onchange(); };

  worker = new Worker(new URL('./rtf-window-worker.mjs?v=64076e5a', import.meta.url), {type: 'module'});
  worker.onmessage = onWorkerMessage;
  worker.onerror = onWorkerError;
  setStatus('Opening...');
  worker.postMessage({type: 'open', file});
  signal?.addEventListener('abort', cleanup, {once: true});
  if (signal?.aborted) cleanup();
  return cleanup;
}
