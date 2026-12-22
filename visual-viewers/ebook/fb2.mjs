// MIT License. Copyright (c) HMP Web contributors.
// FictionBook 2 reader (.fb2, .fb2.zip, .fbz). The file is scanned once in 4 MiB windows for the few tags that give its structure
// (body, section, binary); only a few bytes per section are kept. A section is decoded and shown when asked for, and an embedded
// picture (base64 binary) is decoded only when its section is on screen, so memory does not grow with the size of the book.
import { BookError } from './zip-reader.mjs?v=657d68d4';
import { parseXml, child, kids, find, findAll, textOf, clean, decodeText, declaredEncoding } from './xml-lite.mjs?v=680701cc';
import { buildChapter, stripForSearch } from './sanitize.mjs?v=f87f61d5';
import { memberSource, spillToDisk, makeParts } from './member-source.mjs?v=b1b61ac4';

const WIN = 4 * 1024 * 1024, BIG_SECTION = 4 * 1024 * 1024, PART = 1024 * 1024, SMALL_ZIPPED = 8 * 1024 * 1024; // a section over 4 MB is shown in 1 MB windows ("part 2 of 9")
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const L1 = new TextDecoder('latin1'), ascii = (b, a, z) => L1.decode(b.subarray(a, Math.min(z, b.length)));
const nameAt = (b, i) => { // tag name starting right after '<' at b[i], or ''
  let s = '', j = i + 1; if (b[j] === 47) { s = '/'; j++; }
  for (let n = 0; n < 12 && j < b.length; n++, j++) { const c = b[j]; if (c === 32 || c === 62 || c === 47 || c === 9 || c === 10 || c === 13) break; s += String.fromCharCode(c); }
  return s;
};
const attrOf = (tag, name) => new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag)?.slice(1).find(x => x != null) ?? '';

async function scan(file, signal) {
  const size = file.size, ev = []; let p = 0;
  while (p < size) {
    signal?.throwIfAborted();
    const len = Math.min(WIN + 4096, size - p), b = new Uint8Array(await file.slice(p, p + len).arrayBuffer()), limit = p + len >= size ? len : WIN;
    let i = 0, jump = -1;
    while (i < limit) {
      i = b.indexOf(60, i); if (i < 0 || i >= limit) break;
      const nm = nameAt(b, i);
      if (nm === 'section' || nm === 'body' || nm === '/section' || nm === '/body') {
        const gt = b.indexOf(62, i); if (gt < 0) { i++; continue; }
        const tag = ascii(b, i, Math.min(gt + 1, i + 600));
        const selfClose = b[gt - 1] === 47;
        ev.push({ t: nm, at: p + i, end: p + gt + 1, id: nm[0] === '/' ? '' : attrOf(tag, 'id'), name: nm === 'body' ? attrOf(tag, 'name') : '', self: selfClose });
        if (ev.length > 1e6) throw new BookError('too-big', 'This book has too many sections to show.');
      } else if (nm === 'binary') {
        const gt = b.indexOf(62, i); if (gt < 0) { i++; continue; }
        const tag = ascii(b, i, Math.min(gt + 1, i + 600)), start = p + gt + 1;
        const endAt = await findBytes(file, start, '</binary', signal);
        ev.push({ t: 'binary', id: attrOf(tag, 'id'), type: attrOf(tag, 'content-type'), start, len: (endAt < 0 ? size : endAt) - start });
        jump = endAt < 0 ? size : endAt + 8; break;
      }
      i++;
    }
    p = jump >= 0 ? jump : p + limit;
  }
  return ev;
}
async function findBytes(file, from, needle, signal) {
  const nb = [...needle].map(c => c.charCodeAt(0)); let p = from;
  while (p < file.size) {
    signal?.throwIfAborted();
    const b = new Uint8Array(await file.slice(p, Math.min(file.size, p + WIN + nb.length)).arrayBuffer());
    for (let i = b.indexOf(60); i >= 0; i = b.indexOf(60, i + 1)) { let ok = true; for (let k = 1; k < nb.length; k++) if (b[i + k] !== nb[k]) { ok = false; break; } if (ok) return p + i; }
    if (p + b.length >= file.size) return -1;
    p += WIN;
  }
  return -1;
}

// ---- FB2 XML -> HTML ----
function inline(n, ctx) {
  if (typeof n === 'string') return esc(n);
  const inner = () => n.c.map(c => inline(c, ctx)).join('');
  switch (n.n) {
    case 'strong': return '<strong>' + inner() + '</strong>';
    case 'emphasis': return '<em>' + inner() + '</em>';
    case 'strikethrough': return '<s>' + inner() + '</s>';
    case 'sub': return '<sub>' + inner() + '</sub>';
    case 'sup': return '<sup>' + inner() + '</sup>';
    case 'code': return '<code>' + inner() + '</code>';
    case 'style': return '<span class="' + esc(n.a.name || '') + '">' + inner() + '</span>';
    case 'a': { const h = n.a.href || ''; return '<a href="' + esc(h) + '"' + (n.a.type === 'note' ? ' class="note"' : '') + '>' + (n.a.type === 'note' ? '<sup>' + inner() + '</sup>' : inner()) + '</a>'; }
    case 'image': return image(n, ctx, true);
    default: return inner();
  }
}
function image(n, ctx, isInline) { const id = (n.a.href || '').replace(/^#/, ''); const alt = n.a.alt || n.a.title || ''; return '<img data-hmp-bin="' + esc(id) + '" alt="' + esc(alt) + '"' + (isInline ? '' : ' class="block"') + '/>'; }
function block(n, ctx, depth) {
  if (typeof n === 'string') return n.trim() ? '<p>' + esc(n.trim()) + '</p>' : '';
  const inl = () => n.c.map(c => inline(c, ctx)).join('');
  const blocks = () => n.c.map(c => block(c, ctx, depth)).join('');
  const idAttr = n.a.id ? ' id="' + esc(n.a.id) + '"' : '';
  switch (n.n) {
    case 'section': return '<section' + idAttr + '>' + n.c.map(c => block(c, ctx, depth + 1)).join('') + '</section>';
    case 'title': return '<h' + Math.min(6, depth + 1) + ' class="title"' + idAttr + '>' + n.c.map(c => typeof c === 'string' ? esc(c) : c.n === 'p' ? c.c.map(x => inline(x, ctx)).join('') : block(c, ctx, depth)).join('<br/>').replace(/^(<br\/>)+/, '') + '</h' + Math.min(6, depth + 1) + '>';
    case 'epigraph': return '<blockquote class="epigraph"' + idAttr + '>' + blocks() + '</blockquote>';
    case 'annotation': return '<div class="annotation"' + idAttr + '>' + blocks() + '</div>';
    case 'cite': return '<blockquote class="cite"' + idAttr + '>' + blocks() + '</blockquote>';
    case 'poem': return '<div class="poem"' + idAttr + '>' + blocks() + '</div>';
    case 'stanza': return '<div class="stanza">' + blocks() + '</div>';
    case 'v': return '<p class="v">' + inl() + '</p>';
    case 'p': return '<p' + idAttr + '>' + inl() + '</p>';
    case 'subtitle': return '<p class="subtitle"' + idAttr + '>' + inl() + '</p>';
    case 'text-author': return '<p class="author">' + inl() + '</p>';
    case 'date': return '<p class="date">' + inl() + '</p>';
    case 'empty-line': return '<br/>';
    case 'image': return image(n, ctx, false);
    case 'table': return '<table>' + n.c.map(c => block(c, ctx, depth)).join('') + '</table>';
    case 'tr': return '<tr>' + n.c.map(c => block(c, ctx, depth)).join('') + '</tr>';
    case 'th': case 'td': return '<' + n.n + (n.a.colspan ? ' colspan="' + esc(n.a.colspan) + '"' : '') + (n.a.rowspan ? ' rowspan="' + esc(n.a.rowspan) + '"' : '') + '>' + inl() + '</' + n.n + '>';
    default: return blocks();
  }
}
const FB2_CSS = 'h1,h2,h3,h4,h5,h6{text-align:center;margin:1.2em 0 .6em}.epigraph{margin:1em 0 1em 25%;font-style:italic}.cite{margin:1em 2em}.poem{margin:1em 0 1em 15%}.stanza{margin:.8em 0}.v{text-indent:0;margin:0}.author{text-align:right;font-style:italic}.subtitle{text-align:center;font-weight:bold}p{margin:.3em 0;text-indent:1.2em;text-align:justify}img.block{display:block;margin:1em auto}.note{text-decoration:none}table{border-collapse:collapse}td,th{border:1px solid #888;padding:2px 6px}';

export async function openFb2(file, { signal, zip, entry } = {}) {
  let src = file, nameForTitle = file.name, unpacked = null;
  const drop = () => { try { unpacked?.dispose?.(); } catch { /* ok */ } unpacked = null; };
  try {
  if (zip) { // .fb2.zip: the one packed member. A small one is inflated in memory; a big one is stream-inflated to a temp file on disk (or read through a forward cursor) so it opens segmented like a plain .fb2
    if (zip.sizeOf(entry) <= SMALL_ZIPPED) src = new Blob([await zip.bytes(entry, SMALL_ZIPPED)]);
    else { src = unpacked = await memberSource(file, zip.find(entry) || entry, { signal }); }
  }
  const head = new Uint8Array(await src.slice(0, 4096).arrayBuffer());
  if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) { // UTF-16: re-encode once (streamed to disk) so the byte scanner works
    const le = head[0] === 0xff, td = new TextDecoder('utf-8'), te = new TextEncoder();
    if (src.size <= SMALL_ZIPPED) src = new Blob([te.encode(decodeText(new Uint8Array(await src.slice(0, src.size).arrayBuffer())).replace(/^(<\?xml[^>]*?)encoding\s*=\s*["'][^"']*["']/i, '$1encoding="utf-8"'))]);
    else {
      const from = src, enc = le ? 'utf-16le' : 'utf-16be';
      if (!from.stream && !(from.slice(0, 1).stream)) throw new BookError('too-big', 'This book uses a text format that this browser can only open for smaller books.');
      const open = () => (from.stream ? from.stream() : from.slice(0, from.size).stream()).pipeThrough(new TextDecoderStream(enc)).pipeThrough(new TransformStream({ transform(str, c) { c.enqueue(te.encode(str)); } }));
      const u2 = await spillToDisk(open, from.size, { signal, transform: u8 => te.encode(td.decode(u8).replace(/^(<\?xml[^>]*?)encoding\s*=\s*["'][^"']*["']/i, '$1encoding="utf-8"')) });
      if (!u2) throw new BookError('too-big', 'This book uses a text format that this browser can only open for smaller books.');
      drop(); src = unpacked = u2;
    }
  }
  const ev = await scan(src, signal);
  const bodies = [], bin = new Map(), secs = [];
  let depth = 0, cur = null;
  for (const e of ev) {
    if (e.t === 'binary') { if (e.id) bin.set(e.id, e); continue; }
    if (e.t === 'body') { if (!e.self) { cur = { start: e.at, innerStart: e.end, name: e.name, secs: [], id: e.id }; depth = 0; } continue; }
    if (e.t === '/body') { if (cur) { cur.end = e.end; cur.innerEnd = e.at; bodies.push(cur); cur = null; } continue; }
    if (!cur) continue;
    if (e.t === 'section') { if (e.self) continue; if (depth === 0) cur.secs.push({ start: e.at, ids: [e.id].filter(Boolean) }); else if (e.id && cur.secs.length) cur.secs.at(-1).ids.push(e.id); depth++; }
    else if (e.t === '/section') { depth = Math.max(0, depth - 1); if (depth === 0 && cur.secs.length) cur.secs.at(-1).end = e.end; }
  }
  if (!bodies.length) throw new BookError('corrupt', 'This FictionBook file has no readable text.');
  const chapters = [], idToCh = new Map(), ranges = [];
  const addRange = (start, end, title, ids = []) => { const i = chapters.length; chapters.push({ title }); ranges.push({ start, end }); for (const id of ids) idToCh.set(id, i); };
  const front = []; // a body's own title / epigraph before its first section: shown as a title page when it holds text
  bodies.forEach((bd, bi) => {
    const isNotes = bi > 0 || /note/i.test(bd.name);
    if (isNotes) { addRange(bd.innerStart, bd.innerEnd, bd.name ? bd.name[0].toUpperCase() + bd.name.slice(1) : 'Notes', bd.secs.flatMap(s => s.ids)); return; }
    if (!bd.secs.length) { addRange(bd.innerStart, bd.innerEnd, 'Text'); return; }
    if (bd.secs[0].start - bd.innerStart > 16) front.push([bd.innerStart, bd.secs[0].start]);
    for (const s of bd.secs) addRange(s.start, s.end ?? bd.innerEnd, '', s.ids);
  });
  const encHint = declaredEncoding(head) || '';
  for (const [a, z] of front.reverse()) { const t = L1.decode(new Uint8Array(await src.slice(a, Math.min(z, a + 65536)).arrayBuffer())); if (/<(?:p|image|epigraph|annotation|subtitle)\b/.test(t)) { chapters.unshift({ title: 'Title' }); ranges.unshift({ start: a, end: z }); for (const [k, v] of idToCh) idToCh.set(k, v + 1); } }
  const dec = bytes => decodeText(bytes, encHint);
  // titles of the chapters (first <title> in each) and book description
  await Promise.all(chapters.map(async (c, i) => { if (c.title) return; const b = new Uint8Array(await src.slice(ranges[i].start, Math.min(ranges[i].end, ranges[i].start + 1500)).arrayBuffer()); const m = /<title[^>]*>([\s\S]*?)<\/title>/.exec(dec(b)); c.title = m ? clean(m[1].replace(/<[^>]+>/g, ' ')) : 'Part ' + (i + 1); }));
  { // a section over 4 MB is split into 1 MB windows (cut at paragraph ends) shown as "part k of n"
    const nc = [], nr = [], first = new Map();
    chapters.forEach((c, i) => {
      const r = ranges[i]; first.set(i, nc.length);
      if (r.end - r.start <= BIG_SECTION) { nc.push(c); nr.push(r); return; }
      const parts = makeParts(src, r.start, r.end, PART);
      for (let k = 0; k < parts.n; k++) { nc.push({ title: c.title + ' (part ' + (k + 1) + ' of ' + parts.n + ')' }); nr.push({ ...r, parts, k }); }
    });
    if (nc.length !== chapters.length) { for (const [id, i] of idToCh) idToCh.set(id, first.get(i)); chapters.length = 0; chapters.push(...nc); ranges.length = 0; ranges.push(...nr); }
  }
  const descEnd = Math.min(bodies[0].start, 2 * 1024 * 1024);
  const desc = parseXml(dec(new Uint8Array(await src.slice(0, descEnd).arrayBuffer())));
  const ti = find(desc, 'title-info');
  const meta = {
    title: clean(textOf(find(ti, 'book-title') || '')) || nameForTitle.replace(/\.[^.]+$/, ''),
    author: findAll(ti, 'author').map(a => clean(['first-name', 'middle-name', 'last-name'].map(k => textOf(find(a, k) || '')).join(' ')) || clean(textOf(find(a, 'nickname') || ''))).filter(Boolean).join(', '),
    language: clean(textOf(find(ti, 'lang') || '')), publisher: clean(textOf(find(find(desc, 'publish-info') || desc, 'publisher') || '')),
    description: clean(textOf(find(ti, 'annotation') || '')).slice(0, 2000)
  };
  const coverId = (find(find(ti, 'coverpage') || ti, 'image')?.a.href || '').replace(/^#/, '');
  const toc = chapters.map((c, i) => ({ title: c.title, depth: 0, ch: i, frag: '' }));
  const urls = new Set();
  async function binUrl(id) {
    const e = bin.get(id); if (!e || e.len > 90 * 1024 * 1024) return null;
    const parts = []; // base64 -> bytes in aligned slices (never the whole text as one string)
    for (let o = 0; o < e.len; o += 1 << 20) {
      const raw = ascii(new Uint8Array(await src.slice(e.start + o, e.start + Math.min(e.len, o + (1 << 20))).arrayBuffer()), 0, 1 << 21).replace(/[^A-Za-z0-9+/=]/g, '');
      parts.push(raw);
    }
    let all = parts.join(''); // at most this one binary (pictures are small), released with the chapter
    all = all.slice(0, all.length - (all.length % 4 || 0) || undefined);
    let bytes; try { const s = atob(all); bytes = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i); } catch { return null; }
    const u = URL.createObjectURL(new Blob([bytes], { type: /^image\//.test(e.type) ? e.type : 'image/jpeg' })); urls.add(u); return u;
  }
  async function chapter(i) {
    const xml = await sectionXml(i);
    const tree = parseXml('<root>' + xml.replace(/^<\?xml[^>]*\?>/, '') + '</root>');
    const html = '<!doctype html><html><body>' + block(find(tree, 'root') ? { n: 'x', a: {}, c: find(tree, 'root').c } : tree, {}, 0) + '</body></html>';
    const doc = new DOMParser().parseFromString(html, 'text/html'), mine = [];
    const ctx = {
      path: '', cssText: async () => null, resUrl: async () => null,
      imgAttr: (e, jobs) => { const id = e.getAttribute('data-hmp-bin'); if (id) { e.removeAttribute('data-hmp-bin'); jobs.push(binUrl(id).then(u => { if (u) { mine.push(u); e.setAttribute('src', u); } else e.setAttribute('alt', e.getAttribute('alt') || 'Picture not available'); })); } },
      linkFor: h => { if (h.startsWith('#')) { const id = h.slice(1), ch = idToCh.get(id); return ch == null ? null : { ch, frag: id }; } return null; }
    };
    const out = await buildChapter(doc, ctx);
    return { body: out.body, css: FB2_CSS + out.css, vertical: false, lang: meta.language, nodes: () => [...out.body.childNodes], revoke() { for (const u of mine) { URL.revokeObjectURL(u); urls.delete(u); } } };
  }
  async function sectionXml(i) {
    const r = ranges[i]; let a = r.start, z = r.end;
    if (r.parts) [a, z] = await r.parts.range(r.k);
    return dec(new Uint8Array(await src.slice(a, z).arrayBuffer()));
  }
  async function rawHtml(i) { const xml = await sectionXml(i); const tree = parseXml('<root>' + xml.replace(/^<\?xml[^>]*\?>/, '') + '</root>'); return block({ n: 'x', a: {}, c: find(tree, 'root').c }, {}, 0); }
  async function searchBody(i) {
    const xml = await sectionXml(i);
    const tree = parseXml('<root>' + xml.replace(/^<\?xml[^>]*\?>/, '') + '</root>');
    const d = new DOMParser().parseFromString('<!doctype html><html><body>' + block({ n: 'x', a: {}, c: find(tree, 'root').c }, {}, 0) + '</body></html>', 'text/html');
    stripForSearch(d.body); return d.body;
  }
  async function cover() { if (!coverId || !bin.has(coverId)) return null; const e = bin.get(coverId); if (e.len > 30e6) return null; const u = await binUrl(coverId); if (!u) return null; const b = await (await fetch(u)).blob(); URL.revokeObjectURL(u); urls.delete(u); return b; }
  return { kind: 'fb2', meta, rtl: /^(ar|he|fa|ur)/i.test(meta.language), chapters, toc, chapter, searchBody, rawHtml, cover, dispose() { for (const u of urls) URL.revokeObjectURL(u); urls.clear(); drop(); } };
  } catch (e) { drop(); throw e; }
}
