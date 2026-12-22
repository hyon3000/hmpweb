// MIT License. Copyright (c) HMP Web contributors.
// EPUB 2 / EPUB 3 reader: container.xml -> OPF (metadata, manifest, spine) -> table of contents (nav or NCX) -> chapters on demand.
// Only the ZIP central directory and the chapter being shown are read, so a book of any size opens at once (see zip-reader.mjs).
import { openZipBook, resolvePath, BookError } from './zip-reader.mjs?v=225';
import { parseXml, child, kids, find, findAll, textOf, clean, decodeText } from './xml-lite.mjs?v=225';
import { buildChapter, splitHref, stripForSearch } from './sanitize.mjs?v=225';

const RTL_LANG = /^(ar|he|iw|fa|ur|yi|ps|sd|ug|dv)(-|$)/i;
const IMG_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };
const FONT_MIME = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
const extOf = p => (/\.([a-z0-9]+)$/i.exec(p) || [])[1]?.toLowerCase() || '';
const DRM_FONT_ALGOS = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC']);

export async function openEpub(file, { signal } = {}) {
  const zip = await openZipBook(file, { signal });
  const dec = async name => decodeText(await zip.bytes(name, 32 * 1024 * 1024));
  if (!zip.has('META-INF/container.xml') && !zip.names.some(n => /\.opf$/i.test(n))) throw new BookError('not-epub', 'This does not look like an e-book.');
  let opfPath = null;
  if (zip.has('META-INF/container.xml')) {
    const c = parseXml(await dec('META-INF/container.xml'));
    const rf = findAll(c, 'rootfile').find(r => /oebps-package|opf/i.test((r.a['media-type'] || '') + (r.a['full-path'] || ''))) || find(c, 'rootfile');
    opfPath = rf?.a['full-path'] || null;
  }
  opfPath ||= zip.names.find(n => /\.opf$/i.test(n));
  if (!opfPath || !zip.has(opfPath)) throw new BookError('corrupt', 'This e-book is missing its book description.');
  // DRM: encryption.xml that scrambles anything other than fonts means the text itself is locked.
  if (zip.has('META-INF/rights.xml') || zip.has('META-INF/encryption.xml')) {
    let locked = zip.has('META-INF/rights.xml');
    if (zip.has('META-INF/encryption.xml')) {
      const enc = parseXml(await dec('META-INF/encryption.xml'));
      for (const e of findAll(enc, 'EncryptedData')) { const algo = find(e, 'EncryptionMethod')?.a.Algorithm || ''; if (algo && !DRM_FONT_ALGOS.has(algo)) locked = true; }
    }
    if (locked) throw new BookError('drm', 'This book is protected by DRM and cannot be opened.');
  }
  const opf = parseXml(await dec(opfPath)), pkg = find(opf, 'package');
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

  // ---- cover ----
  let coverItem = [...items.values()].find(i => i.props.includes('cover-image'));
  if (!coverItem) { const cm = kids(md, 'meta').find(m => m.a.name === 'cover'); if (cm) coverItem = items.get(cm.a.content); }
  if (coverItem && !/^image\//.test(coverItem.type)) coverItem = null;

  const urls = new Set();
  const mimeFor = (p, declared) => declared || IMG_MIME[extOf(p)] || FONT_MIME[extOf(p)] || (extOf(p) === 'css' ? 'text/css' : 'application/octet-stream');
  async function resUrl(href, base) {
    const path = resolvePath(base, href);
    if (!zip.has(path)) return null;
    const ext = extOf(path), it = byPath.get(path);
    if (zip.sizeOf(path) > 40 * 1024 * 1024) return null; // a single picture / font this big is skipped, the text still shows
    const u = URL.createObjectURL(await zip.blob(path, mimeFor(path, it?.type && /^(image|font|application\/(font|x-font|vnd\.ms))/.test(it.type) ? it.type : ''), 64 * 1024 * 1024));
    urls.add(u); return u;
  }
  const cssText = async (href, base) => { const p = resolvePath(base, href); return zip.has(p) ? decodeText(await zip.bytes(p, 8 * 1024 * 1024)) : null; };

  // A chapter bigger than 24 MB is shown from its beginning only (cut at a paragraph end) with a friendly note, so even odd books open.
  async function chapterHtml(path) {
    if (zip.sizeOf(path) <= 24 * 1024 * 1024) return decodeText(await zip.bytes(path, 32 * 1024 * 1024));
    let t = decodeText(await zip.head(path, 12 * 1024 * 1024)); const cut = Math.max(t.lastIndexOf('</p>'), t.lastIndexOf('</div>'), t.lastIndexOf('<br/>')); if (cut > 0) t = t.slice(0, cut + 6);
    return t.replace(/<\/body>[\s\S]*$/i, '') + '<p><i>This chapter is very large, so only its beginning is shown here.</i></p></body></html>';
  }
  async function chapter(i) {
    const ch = chapters[i], mine = [];
    const html = await chapterHtml(ch.path);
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
    const html = await chapterHtml(chapters[i].path);
    const d = new DOMParser().parseFromString(html, 'text/html');
    stripForSearch(d.body);
    return d.body;
  }
  async function cover() { if (!coverItem || !zip.has(coverItem.path) || zip.sizeOf(coverItem.path) > 20e6) return null; try { return await zip.blob(coverItem.path, coverItem.type); } catch { return null; } }
  return { kind: 'epub', meta, rtl, chapters, toc: tocClean, chapter, searchBody, rawHtml: async i => decodeText(await zip.bytes(chapters[i].path, 32 * 1024 * 1024)), cover, dispose() { for (const u of urls) URL.revokeObjectURL(u); urls.clear(); } };
}
function safeDec(s) { try { return decodeURIComponent(s); } catch { return s; } }
