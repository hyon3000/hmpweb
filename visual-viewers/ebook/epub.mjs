// MIT License. Copyright (c) HMP Web contributors.
// EPUB 2 / EPUB 3 reader: container.xml -> OPF (metadata, manifest, spine) -> table of contents (nav or NCX) -> chapters on demand.
// Only the ZIP central directory and the chapter being shown are read, so a book of any size opens at once (see zip-reader.mjs).
import { openZipBook, resolvePath, BookError } from './zip-reader.mjs?v=657d68d4';
import { parseXml, child, kids, find, findAll, textOf, clean, decodeText, declaredEncoding } from './xml-lite.mjs?v=680701cc';
import { buildChapter, splitHref, stripForSearch } from './sanitize.mjs?v=f87f61d5';
import { memberSource, makeParts, diskBlob } from './member-source.mjs?v=466e3d3a';

const RTL_LANG = /^(ar|he|iw|fa|ur|yi|ps|sd|ug|dv)(-|$)/i;
const IMG_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };
const FONT_MIME = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
const extOf = p => (/\.([a-z0-9]+)$/i.exec(p) || [])[1]?.toLowerCase() || '';
const DRM_FONT_ALGOS = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC']);

// htmlz: the name of the main page of a zipped HTML book (HTMLZ: index.html + pictures + style sheets, optional metadata.opf); the book then has that one page,
// shown through the same sanitiser, chapter splitting and reader as an EPUB chapter.
export async function openEpub(file, { signal, htmlz } = {}) {
  const zip = await openZipBook(file, { signal });
  const dec = async name => decodeText(await zip.bytes(name, 32 * 1024 * 1024));
  if (!htmlz && !zip.has('META-INF/container.xml') && !zip.names.some(n => /\.opf$/i.test(n))) throw new BookError('not-epub', 'This does not look like an e-book.');
  let opfPath = null;
  if (!htmlz && zip.has('META-INF/container.xml')) {
    const c = parseXml(await dec('META-INF/container.xml'));
    const rf = findAll(c, 'rootfile').find(r => /oebps-package|opf/i.test((r.a['media-type'] || '') + (r.a['full-path'] || ''))) || find(c, 'rootfile');
    opfPath = rf?.a['full-path'] || null;
  }
  if (htmlz) opfPath = zip.find('metadata.opf') || 'metadata.opf';
  opfPath ||= zip.names.find(n => /\.opf$/i.test(n));
  if (!htmlz && (!opfPath || !zip.has(opfPath))) throw new BookError('corrupt', 'This e-book is missing its book description.');
  // DRM: encryption.xml that scrambles anything other than fonts means the text itself is locked.
  if (zip.has('META-INF/rights.xml') || zip.has('META-INF/encryption.xml')) {
    let locked = zip.has('META-INF/rights.xml');
    if (zip.has('META-INF/encryption.xml')) {
      const enc = parseXml(await dec('META-INF/encryption.xml'));
      for (const e of findAll(enc, 'EncryptedData')) { const algo = find(e, 'EncryptionMethod')?.a.Algorithm || ''; if (algo && !DRM_FONT_ALGOS.has(algo)) locked = true; }
    }
    if (locked) throw new BookError('drm', 'This book is protected by DRM and cannot be opened.');
  }
  const opf = parseXml(htmlz && !zip.has(opfPath) ? '<package><metadata/><manifest/><spine/></package>' : await dec(opfPath)), pkg = find(opf, 'package');
  if (!pkg) throw new BookError('corrupt', 'This e-book is missing its book description.');
  const md = child(pkg, 'metadata'), manifestEl = child(pkg, 'manifest'), spineEl = child(pkg, 'spine');
  const metaText = name => clean(textOf(findAll(md, name)[0] || ''));
  const meta = {
    title: metaText('title') || file.name.replace(/\.[^.]+$/, ''),
    author: findAll(md, 'creator').map(x => clean(textOf(x))).filter(Boolean).join(', '),
    language: metaText('language'), publisher: metaText('publisher'), description: metaText('description').slice(0, 2000)
  };
  const items = new Map(), byPath = new Map();
  for (const it of kids(manifestEl, 'item')) {
    const path = resolvePath(opfPath, it.a.href || '');
    const o = { id: it.a.id, href: it.a.href, path, type: it.a['media-type'] || '', props: (it.a.properties || '').split(/\s+/) };
    items.set(o.id, o); byPath.set(path, o);
  }
  const chapters = [], chIndex = new Map();
  for (const r of kids(spineEl, 'itemref')) {
    const it = items.get(r.a.idref);
    if (!it || !zip.has(it.path) || /^image\//.test(it.type)) continue;
    chIndex.set(it.path, chapters.length); chapters.push({ path: it.path, id: it.id, title: '' });
  }
  if (htmlz) { chapters.length = 0; chIndex.clear(); chIndex.set(htmlz, 0); chapters.push({ path: htmlz, title: '' }); }
  if (!chapters.length) { // some broken books have no spine: use every HTML file in name order
    for (const n of zip.names.filter(n => /\.(x?html?)$/i.test(n)).sort()) { chIndex.set(n, chapters.length); chapters.push({ path: n, title: '' }); }
  }
  if (!chapters.length) throw new BookError('corrupt', 'This e-book has no readable pages.');
  const rtl = spineEl?.a['page-progression-direction'] === 'rtl' || RTL_LANG.test(meta.language);
  const ncxId = spineEl?.a.toc;

  // ---- table of contents ----
  const toc = [];
  const target = (href, base) => { const [p, frag] = splitHref(href); const path = p ? resolvePath(base, p) : base; const ch = chIndex.get(path) ?? chIndex.get(safeDec(path)); return ch == null ? null : { ch, frag }; };
  try {
    const navItem = [...items.values()].find(i => i.props.includes('nav')) ;
    if (navItem && zip.has(navItem.path)) {
      const nav = parseXml(await dec(navItem.path), { html: true });
      const navEl = findAll(nav, 'nav').find(n => /(^|\s)toc(\s|$)/.test(n.a.type || n.a['epub:type'] || '')) || find(nav, 'nav');
      const walkList = (ol, depth) => {
        for (const li of kids(ol, 'li')) {
          const a = child(li, 'a') || child(li, 'span');
          const t = a ? clean(textOf(a)) : '';
          const tg = a?.a.href ? target(a.a.href, navItem.path) : null;
          if (t) toc.push({ title: t, depth, ...(tg || { ch: -1, frag: '' }) });
          for (const sub of kids(li, 'ol')) walkList(sub, depth + 1);
        }
      };
      if (navEl) walkList(child(navEl, 'ol') || find(navEl, 'ol'), 0);
    }
    if (!toc.length) {
      const ncx = items.get(ncxId) || [...items.values()].find(i => /dtbncx/.test(i.type));
      if (ncx && zip.has(ncx.path)) {
        const x = parseXml(await dec(ncx.path));
        const walkPoints = (parent, depth) => {
          for (const np of kids(parent, 'navPoint')) {
            const t = clean(textOf(find(child(np, 'navLabel') || np, 'text') || ''));
            const src = child(np, 'content')?.a.src;
            const tg = src ? target(src, ncx.path) : null;
            if (t) toc.push({ title: t, depth, ...(tg || { ch: -1, frag: '' }) });
            walkPoints(np, depth + 1);
          }
        };
        walkPoints(find(x, 'navMap') || x, 0);
      }
    }
  } catch (e) { if (e?.name === 'AbortError') throw e; /* the book still opens without a table of contents */ }
  const tocClean = toc.filter(t => t.ch >= 0);
  for (const t of tocClean) if (!chapters[t.ch].title) chapters[t.ch].title = t.title;

  // ---- very long chapters: a chapter over 4 MB is split into 1 MB windows ("part k of n"), cut at paragraph ends ----
  const BIG = 4 * 1024 * 1024, PART = 1024 * 1024;
  if (chapters.some(c => zip.sizeOf(c.path) > BIG)) {
    const oldCh = chapters.slice(), first = [];
    chapters.length = 0;
    oldCh.forEach((c, i) => {
      first[i] = chapters.length; const sz = zip.sizeOf(c.path);
      if (sz <= BIG) { chapters.push(c); return; }
      const n = Math.ceil(sz / PART);
      for (let k = 0; k < n; k++) chapters.push({ ...c, title: (c.title || 'Part ' + (i + 1)) + ' (part ' + (k + 1) + ' of ' + n + ')', part: k, of: n });
    });
    for (const [pth, i] of chIndex) chIndex.set(pth, first[i]);
    for (const t of tocClean) t.ch = first[t.ch];
  }
  // ---- cover ----
  let coverItem = [...items.values()].find(i => i.props.includes('cover-image'));
  if (!coverItem) { const cm = kids(md, 'meta').find(m => m.a.name === 'cover'); if (cm) coverItem = items.get(cm.a.content); }
  if (coverItem && !/^image\//.test(coverItem.type)) coverItem = null;
  if (!coverItem && htmlz) { const cn = zip.names.find(n => /(^|\/)cover\.(jpe?g|png|gif|webp)$/i.test(n)); if (cn) coverItem = { path: cn, type: IMG_MIME[extOf(cn)] }; }

  const urls = new Set();
  const mimeFor = (p, declared) => declared || IMG_MIME[extOf(p)] || FONT_MIME[extOf(p)] || (extOf(p) === 'css' ? 'text/css' : 'application/octet-stream');
  async function resUrl(href, base) {
    const path = resolvePath(base, href);
    if (!zip.has(path)) return null;
    const ext = extOf(path), it = byPath.get(path);
    const type = mimeFor(path, it?.type && /^(image|font|application\/(font|x-font|vnd\.ms))/.test(it.type) ? it.type : '');
    if (zip.sizeOf(path) > BIG_RES) { // a big picture / font of any size is served from a disk file (or a slice of the book), never inflated into memory
      const d = await bigRes(path, type);
      if (d) { const u = URL.createObjectURL(d); urls.add(u); return u; }
      if (zip.sizeOf(path) > 40 * 1024 * 1024) return null; // no disk to use: such a part is skipped, the text still shows
    }
    const u = URL.createObjectURL(await zip.blob(path, type, 64 * 1024 * 1024));
    urls.add(u); return u;
  }
  const BIG_RES = 16 * 1024 * 1024, bigBlobs = new Map(); // path -> Promise<{blob, dispose}|null>, the last 8 stay on disk while the book is open
  async function bigRes(path, type) {
    let p = bigBlobs.get(path);
    if (!p) {
      p = diskBlob(file, zip.find(path) || path, type, { signal }).catch(e => { if (e?.name === 'AbortError') throw e; return null; });
      bigBlobs.set(path, p);
      while (bigBlobs.size > 8) { const k = bigBlobs.keys().next().value, old = bigBlobs.get(k); bigBlobs.delete(k); old.then(o => o?.dispose(), () => { }); }
    }
    return (await p)?.blob || null;
  }
  const cssText = async (href, base) => { const p = resolvePath(base, href); return zip.has(p) ? decodeText(await zip.bytes(p, 8 * 1024 * 1024)) : null; };

  // Big chapters are read through a random-access source (a temp file on disk for packed members) in 4 MB windows.
  const bigs = [];
  async function bigOf(path) {
    let b = bigs.find(x => x.path === path); if (b) return b;
    const u = await memberSource(file, zip.find(path) || path, { signal });
    const h = new Uint8Array(await u.slice(0, Math.min(u.size, 1 << 20)).arrayBuffer());
    const hm = /^[\s\S]*?<body[^>]*>/i.exec(new TextDecoder('latin1').decode(h));
    b = { path, u, parts: makeParts(u, 0, u.size, PART), enc: declaredEncoding(h) || 'utf-8', head: hm ? hm[0] : '' };
    bigs.push(b); while (bigs.length > 2) bigs.shift().u.dispose();
    return b;
  }
  async function chapterHtml(ch) {
    if (!ch.of) return decodeText(await zip.bytes(ch.path, 32 * 1024 * 1024));
    const B = await bigOf(ch.path), [a, z] = await B.parts.range(ch.part);
    const t = decodeText(new Uint8Array(await B.u.slice(a, z).arrayBuffer()), B.enc).replace(/<\/body>[\s\S]*$/i, '');
    return (ch.part ? B.head : '') + t + '</body></html>';
  }
  async function chapter(i) {
    const ch = chapters[i], mine = [];
    const html = await chapterHtml(ch);
    let doc = new DOMParser().parseFromString(html, 'application/xhtml+xml');
    if (doc.querySelector('parsererror') || !doc.body) doc = new DOMParser().parseFromString(html, 'text/html');
    const ctx = {
      path: ch.path, pathOf: (h, b) => resolvePath(b, h), cssText,
      resUrl: async (h, b) => { const u = await resUrl(h, b); if (u) mine.push(u); return u; },
      linkFor: (h, b) => { if (/^\s*[a-z][a-z0-9+.-]*:/i.test(h) && !/^\s*epub:/i.test(h)) return null; return target(h, b); }
    };
    const out = await buildChapter(doc, ctx);
    const vertical = /writing-mode\s*:\s*(vertical|tb-rl|tb-lr)/i.test(out.css + (doc.documentElement.getAttribute('style') || '') + (doc.body.getAttribute('style') || ''));
    const dir = (doc.documentElement.getAttribute('dir') || doc.body.getAttribute('dir') || (rtl ? 'rtl' : '')).toLowerCase();
    return { body: out.body, css: out.css, vertical, rtl: dir === 'rtl', lang: doc.documentElement.getAttribute('lang') || doc.documentElement.getAttribute('xml:lang') || meta.language, bodyAttrs: { class: doc.body.getAttribute('class') || '', id: doc.body.getAttribute('id') || '' }, revoke() { for (const u of mine) { URL.revokeObjectURL(u); urls.delete(u); } }, nodes: () => [...out.body.childNodes] };
  }
  async function searchBody(i) { // a detached, text-only copy of one chapter for whole-book search (same stripping as the shown copy)
    const html = await chapterHtml(chapters[i]);
    const d = new DOMParser().parseFromString(html, 'text/html');
    stripForSearch(d.body);
    return d.body;
  }
  async function cover() { if (!coverItem || !zip.has(coverItem.path)) return null; try { if (zip.sizeOf(coverItem.path) > BIG_RES) return await bigRes(coverItem.path, coverItem.type); return await zip.blob(coverItem.path, coverItem.type); } catch { return null; } }
  return { kind: 'epub', meta, rtl, chapters, toc: tocClean, chapter, searchBody, rawHtml: i => chapterHtml(chapters[i]), cover, dispose() { for (const u of urls) URL.revokeObjectURL(u); urls.clear(); for (const b of bigs.splice(0)) b.u.dispose(); for (const p of bigBlobs.values()) p.then(o => o?.dispose(), () => { }); bigBlobs.clear(); } };
}
function safeDec(s) { try { return decodeURIComponent(s); } catch { return s; } }
