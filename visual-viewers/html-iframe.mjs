// HTML / HTM / XHTML viewer: the page is shown the way a browser shows it, in an iframe that loads a Blob URL of the file.
// The sandbox has no allow-same-origin, so page scripts cannot reach the host page, its storage or its cookies.
// Scripts, forms, popups and modal dialogs work. Loaded lazily by index_dev.html (hmpDev2PageMounts).
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-modals'; // no allow-popups-to-escape-sandbox: popups stay sandboxed
const SHOW_LIMIT_MS = 30000;      // no sign of the page after this long: its text is shown instead
const SCAN_CHARS = 1024 * 1024;   // how much of the file is searched for relative references
import { createLocalContext, isLocalRef, dirOfPath, extOf, mimeFor } from './local-folder.mjs?v=52515af4';
import { detectEncodingBytes } from './office-region/text-regions.mjs?v=ef3a1d94';
const RES_CAP = 64 * 1048576, TOTAL_CAP = 512 * 1048576, DATA_CAP = 8 * 1048576, DATA_TOTAL = 128 * 1048576, CSS_DEPTH = 5, PAGE_DEPTH = 3;
const FALLBACK = 'This page could not be shown as a web page, so its text is shown instead.';
// Pictures, style sheets and links with a relative address (no scheme, no leading // or #).
const RELATIVE = /<[a-z][^<>]{0,500}?\s(?:src|href|poster|srcset)\s*=\s*["']?(?!["'\s>#]|[a-z][a-z0-9+.\-]*:|\/\/)[^\s"'>]|url\(\s*["']?(?!["'\s#)]|[a-z][a-z0-9+.\-]*:|\/\/)/i;

// Runs inside the page, before its own scripts. It answers the host (ping, print) and prints the page on Ctrl+P.
// Written as a function and turned into source text, so it stays readable here. It must contain no closing script tag.
function htmlViewHelper() {
    var P = parent, print0 = window.print;
    function say(kind, ok) { try { P.postMessage({ hmpHtmlView: kind, ok: ok !== false }, '*'); } catch (e) {} }
    function doPrint() { var ok = true; try { print0.call(window); } catch (e) { ok = false; } say('printed', ok); }
    addEventListener('message', function (e) {
        var d = e.data;
        if (!d || typeof d !== 'object' || e.source !== P) return;
        if (d.hmpHtmlView === 'ping') say('pong');
        else if (d.hmpHtmlView === 'set' && typeof d.id === 'number' && typeof d.data === 'string') { var x = reg[d.id]; if (x) { x.data = d.data; x.__p = d.data; } }
        else if (d.hmpHtmlView === 'print') doPrint();
        else if (d.hmpHtmlView === 'probe' && typeof d.id === 'number') probe(d);
        else if (d.hmpHtmlView === 'imgs' && typeof d.id === 'number') imgs(d);
        else if (d.hmpHtmlView === 'imgsrc' && typeof d.id === 'number') imgsrc(d);
    });
    // Picture placing (doc-picture-dom.mjs): which block of the page is at (x, y), and the page's scroll position.
    function probe(d) {
        var BL = /^(P|LI|H[1-6]|DIV|TD|TH|PRE|BLOCKQUOTE|DT|DD|FIGCAPTION|SECTION|ARTICLE)$/, el = document.elementFromPoint(d.x, d.y);
        while (el && el !== document.body && el !== document.documentElement && !(BL.test(el.tagName) && (el.textContent || '').trim())) el = el.parentElement;
        if (!el || el === document.body || el === document.documentElement) {
            var all = document.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,td,dt,dd'), bd = 1e9; el = null;
            for (var i = 0; i < all.length && i < 3000; i++) { if (!(all[i].textContent || '').trim()) continue; var q = all[i].getBoundingClientRect(), dd = d.y < q.top ? q.top - d.y : d.y > q.bottom ? d.y - q.bottom : 0; if (dd < bd) { bd = dd; el = all[i]; } }
        }
        var r = el ? el.getBoundingClientRect() : null;
        try { P.postMessage({ hmpHtmlView: 'probed', id: d.id, text: el ? String(el.textContent || '').slice(0, 400) : '', top: r ? r.top : 0, bottom: r ? r.bottom : 0, scrollX: window.pageXOffset, scrollY: window.pageYOffset }, '*'); } catch (e) {}
    }
    // Picture editing (pic-scan/flow.mjs): the page's pictures with their boxes (CSS px from the top-left of the page), and one picture's address.
    function imgs(d) {
        var list = document.images, out = [], i, im, r, s, w, bg, e;
        for (i = 0; i < list.length && i < 400; i++) {
            im = list[i]; r = im.getBoundingClientRect(); s = im.currentSrc || im.src || ''; w = null;
            e = im.parentElement; if (e && e.hasAttribute('data-hmp-crop')) { w = e.getAttribute('data-hmp-crop'); r = e.getBoundingClientRect(); }
            bg = '#fff'; for (e = im.parentElement; e; e = e.parentElement) { var c = getComputedStyle(e).backgroundColor; if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)') { bg = c; break; } }
            var at = im.getAttribute('src') || '', hs = 5381, q; for (q = 0; q < at.length; q++) hs = ((hs * 33) ^ at.charCodeAt(q)) >>> 0;
            out.push({ n: i, hs: hs, al: at.length, l: r.left + window.pageXOffset, t: r.top + window.pageYOffset, w: r.width, h: r.height, nw: im.naturalWidth, nh: im.naturalHeight, kind: s.slice(0, 5) === 'data:' ? 'data' : /^https?:/i.test(s) ? 'http' : s.slice(0, 5) === 'blob:' ? 'blob' : 'other', crop: w, bg: bg, ok: im.complete && im.naturalWidth > 0 });
        }
        try { P.postMessage({ hmpHtmlView: 'imgs', id: d.id, list: out, scrollX: window.pageXOffset, scrollY: window.pageYOffset }, '*'); } catch (x) {}
    }
    function imgsrc(d) {
        var im = document.images[d.n], s = im ? (im.currentSrc || im.src || '') : '';
        try { P.postMessage({ hmpHtmlView: 'imgsrc', id: d.id, src: s.slice(0, 5) === 'data:' && s.length < 16000000 ? s : '' }, '*'); } catch (x) {}
    }
    // A press inside the page frame never reaches the host page: tell the host where it was (the picture tools need it to select a picture).
    addEventListener('pointerdown', function (e) { try { P.postMessage({ hmpHtmlView: 'press', x: e.clientX, y: e.clientY, button: e.button, shift: !!e.shiftKey, id: e.pointerId }, '*'); } catch (x) {} }, true);
    var scrollQueued = false;
    addEventListener('scroll', function () { if (scrollQueued) return; scrollQueued = true; requestAnimationFrame(function () { scrollQueued = false; try { P.postMessage({ hmpHtmlView: 'scroll', x: window.pageXOffset, y: window.pageYOffset }, '*'); } catch (e) {} }); }, true);
    addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyP' || String(e.key).toLowerCase() === 'p')) {
            e.preventDefault(); e.stopImmediatePropagation();
            try { P.postMessage({ hmpHtmlView: 'key', key: 'print' }, '*'); } catch (x) { doPrint(); }
        } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'Escape' || /^F([1-9]|1[0-2])$/.test(e.key))) {
            // The page has focus, so the app never sees these keys: pass them on (the page still gets them too).
            try { P.postMessage({ hmpHtmlView: 'key', key: e.key, code: e.code }, '*'); } catch (x) {}
        }
    }, true);
    addEventListener('click', function (e) {
        var t = e.target;
        while (t && t.nodeType === 1 && !(t.tagName === 'A' && t.hasAttribute('data-hmp-local'))) t = t.parentNode;
        if (!t || t.nodeType !== 1 || e.defaultPrevented) return;
        e.preventDefault();
        try { P.postMessage({ hmpHtmlView: 'open', path: t.getAttribute('data-hmp-local') }, '*'); } catch (x) {}
    }, true);
    // ---- editing in place: click a piece of text and type; the host maps each change back to the file's source ----
    var seq = 0, cur = null, reg = {}, SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|OPTION|TITLE|BUTTON|SELECT|OPTGROUP)$/;
    function okText(n) {
        if (!n || n.nodeType !== 3 || !/\S/.test(n.data) || !n.parentElement || SKIP.test(n.parentElement.tagName)) return false;
        return !n.parentElement.closest('a[data-hmp-local],[contenteditable=false],button,select,textarea,input,script,style');
    }
    function nthOf(n) {
        var w = document.createTreeWalker(document.documentElement, 4), c = 0, x;
        while ((x = w.nextNode())) {
            if (x === n) return c;
            if (x.parentElement && SKIP.test(x.parentElement.tagName)) continue;
            if ((x.__o !== undefined ? x.__o : x.data) === n.__o) c++;
        }
        return -1;
    }
    function mark(host) {
        var w = document.createTreeWalker(host, 4), x, k = 0;
        while ((x = w.nextNode()) && k++ < 300) if (x.__o === undefined && okText(x)) { x.__o = x.data; x.__id = ++seq; reg[x.__id] = x; x.__nth = nthOf(x); x.__p = x.data; }
    }
    function caretAt(x, y) {
        try { if (document.caretPositionFromPoint) { var c = document.caretPositionFromPoint(x, y); return c && { n: c.offsetNode, o: c.offset }; } var r = document.caretRangeFromPoint(x, y); return r && { n: r.startContainer, o: r.startOffset }; } catch (e) { return null; }
    }
    function startEdit(n, o) {
        var p = n.parentElement;
        if (cur && cur !== p) cur.removeAttribute('contenteditable');
        cur = p; p.setAttribute('contenteditable', 'plaintext-only');
        if (!p.isContentEditable) p.setAttribute('contenteditable', 'true');
        mark(p); p.focus();
        try { var s = getSelection(), r = document.createRange(); r.setStart(n, Math.min(o, n.length)); r.collapse(true); s.removeAllRanges(); s.addRange(r); } catch (e) {}
        say('begin');
    }
    addEventListener('click', function (e) {
        if (e.defaultPrevented || e.button || e.target === document.documentElement) return;
        var s = getSelection(); if (s && !s.isCollapsed) return;
        if (cur && cur.contains(e.target)) return;
        var c = caretAt(e.clientX, e.clientY);
        if (c && okText(c.n)) { e.preventDefault(); startEdit(c.n, c.o); }
    }, true);
    addEventListener('beforeinput', function (e) {
        if (!cur) return;
        if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak' || e.inputType === 'historyUndo' || e.inputType === 'historyRedo') e.preventDefault();
    }, true);
    addEventListener('keydown', function (e) {
        if (!cur || !cur.contains(document.activeElement)) return;
        var k = String(e.key).toLowerCase();
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'y')) { e.preventDefault(); e.stopImmediatePropagation(); try { P.postMessage({ hmpHtmlView: 'history', redo: k === 'y' || e.shiftKey }, '*'); } catch (x) {} }
        else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 's') { e.preventDefault(); e.stopImmediatePropagation(); try { P.postMessage({ hmpHtmlView: 'history', save: true }, '*'); } catch (x) {} }
    }, true);
    addEventListener('input', function () {
        if (!cur) return;
        var w = document.createTreeWalker(cur, 4), x, list = [], k = 0;
        while ((x = w.nextNode()) && k++ < 300) if (x.__o !== undefined) list.push(x);
        for (var id in reg) { x = reg[id]; if (!x.isConnected && x.__p !== '') { x.__p = ''; try { P.postMessage({ hmpHtmlView: 'node', id: +id, nth: x.__nth, orig: x.__o, data: '' }, '*'); } catch (e) {} } }
        for (var i = 0; i < list.length; i++) { x = list[i]; if (x.data !== x.__p) { x.__p = x.data; try { P.postMessage({ hmpHtmlView: 'node', id: x.__id, nth: x.__nth, orig: x.__o, data: x.data }, '*'); } catch (e) {} } }
    }, true);
    say('ready');
}
const HELPER = '<script>(' + htmlViewHelper.toString() + ')();</script>';

// Encoding: BOM, then a declared charset (meta or XML declaration; the browser would honour it too),
// then UTF-8 if the bytes are valid UTF-8, then the app-wide legacy guess (text-regions.detectEncodingBytes).
function sniffEncoding(b) {
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return 'utf-8';
    if (b[0] === 0xff && b[1] === 0xfe) return 'utf-16le';
    if (b[0] === 0xfe && b[1] === 0xff) return 'utf-16be';
    const head = new TextDecoder('windows-1252').decode(b.subarray(0, 4096));
    const m = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head) || /<\?xml[^>]*encoding\s*=\s*["']\s*([\w.:-]+)/i.exec(head);
    if (!m) return null;
    try {
        const name = new TextDecoder(m[1]).encoding;
        return /^utf-16/.test(name) ? 'utf-8' : name; // WHATWG: a UTF-16 declaration in an ASCII page means UTF-8
    } catch { return null; }
}
function decodeHtml(b) {
    const enc = sniffEncoding(b);
    if (enc) return new TextDecoder(enc).decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* not UTF-8 */ }
    return new TextDecoder(detectEncodingBytes(b.subarray(0, 262144), { total: b.length })).decode(b);
}
// The helper goes right after the doctype (before it, the page would lose standards mode).
function withHelper(text) {
    const m = /<!doctype[^>]*>/i.exec(text.slice(0, 65536));
    const at = m ? m.index + m[0].length : 0;
    return text.slice(0, at) + HELPER + text.slice(at);
}

// ---------- rewriting a page so that its files next to it load inside the sandbox ----------
// The page is parsed with DOMParser (nothing runs, nothing loads), every relative address becomes a blob: or data: URL
// of the file found in the chosen folder, and the page is written out again.
const FONT_EXT = new Set(['woff', 'woff2', 'ttf', 'otf', 'eot']);
class Budget {
    constructor() { this.urls = []; this.total = 0; this.skipped = 0; this.memo = new Map(); this.pages = 0; this.data = 0; this.big = 0; }
    take(n) { if (n > RES_CAP || this.total + n > TOTAL_CAP) { this.skipped++; return false; } this.total += n; return true; }
    // A sandboxed page without allow-same-origin cannot load blob: URLs of this app (Firefox refuses them), so resources are inlined
    // as data: URLs (up to 8 MB each, 128 MB together); anything larger falls back to a blob: URL, which only some browsers allow.
    async emit(parts, type, size) {
        if (size <= DATA_CAP && this.data + size <= DATA_TOTAL) { this.data += size; return toDataUrl(new Blob(parts, { type })); }
        this.big++; const u = URL.createObjectURL(new Blob(parts, { type })); this.urls.push(u); return u;
    }
    dispose() { for (const u of this.urls) URL.revokeObjectURL(u); this.urls = []; this.memo.clear(); }
}
const readText = async f => decodeHtml(new Uint8Array(await f.arrayBuffer()));
const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
// Resolves one address found at 'base' (a folder path inside the picked folder). kind: blob | data | css | page.
function resolveUrl(rs, bud, ref, base, kind, depth) {
    if (!isLocalRef(ref)) return Promise.resolve(null);
    const it = rs.find(ref, base);
    if (!it) { bud.missing = (bud.missing || 0) + 1; return Promise.resolve(null); }
    const k = kind + '|' + it.path;
    if (!bud.memo.has(k)) bud.memo.set(k, (async () => {
        try {
            const f = await rs.getFile(it); if (!f) return null;
            const ext = extOf(f.name);
            if (kind === 'css') {
                if (depth > CSS_DEPTH || !bud.take(f.size)) return null;
                const css = await rewriteCss(await readText(f), dirOfPath(it.path), rs, bud, depth + 1);
                return bud.emit([css], 'text/css;charset=utf-8', css.length * 3);
            }
            if (kind === 'page') {
                if (depth > PAGE_DEPTH || bud.pages >= 20 || !bud.take(f.size)) return null;
                bud.pages++;
                const html = await rewritePage(await readText(f), rs, dirOfPath(it.path), bud, depth + 1);
                return bud.emit([html], 'text/html;charset=utf-8', html.length * 3);
            }
            if (!bud.take(f.size)) return null;
            return await bud.emit([f], mimeFor(f.name, f.type), f.size);
        } catch (e) { console.warn('[HMP] local file not loaded', it.path, e); return null; }
    })());
    return bud.memo.get(k);
}
async function replaceAsync(text, re, fn) {
    const hits = []; let m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) && hits.length < 5000) hits.push(m);
    if (!hits.length) return text;
    const outs = []; for (const h of hits) outs.push(await fn(h));
    let out = '', at = 0; hits.forEach((h, i) => { out += text.slice(at, h.index) + (outs[i] ?? h[0]); at = h.index + h[0].length; });
    return out + text.slice(at);
}
const CSS_REF = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi;
async function rewriteCss(css, base, rs, bud, depth) {
    return replaceAsync(css, CSS_REF, async m => {
        const imp = m[4] ?? m[5], ref = (imp ?? m[1] ?? m[2] ?? m[3] ?? '').trim();
        if (!ref) return null;
        const url = await resolveUrl(rs, bud, ref, base, imp != null || extOf(splitName(ref)) === 'css' ? 'css' : 'blob', depth);
        if (!url) return null;
        return imp != null ? '@import "' + url + '"' : 'url("' + url + '")';
    });
}
const splitName = r => r.replace(/[?#][\s\S]*$/, '');
async function rewriteSrcset(v, base, rs, bud) {
    const parts = await Promise.all(v.split(',').map(async c => { const t = c.trim(); if (!t) return ''; const [u, ...d] = t.split(/\s+/); const n = await resolveUrl(rs, bud, u, base, 'blob', 0); return [n || u, ...d].join(' '); }));
    return parts.filter(Boolean).join(', ');
}
async function rewritePage(text, rs, base, bud, depth = 0) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const jobs = [];
    const attr = (e, name, kind) => { const v = e.getAttribute(name); if (v == null || !isLocalRef(v)) return; jobs.push(resolveUrl(rs, bud, v, base, kind, depth).then(u => { if (u) { e.setAttribute(name, u); e.removeAttribute('crossorigin'); e.removeAttribute('integrity'); } })); };
    for (const e of doc.querySelectorAll('base')) e.remove();
    for (const e of doc.querySelectorAll('img[src],source[src],video[src],audio[src],track[src],embed[src],input[src],image[href],body[background],table[background],td[background]'))
        attr(e, e.hasAttribute('src') ? 'src' : e.hasAttribute('href') ? 'href' : 'background', 'blob');
    for (const e of doc.querySelectorAll('video[poster]')) attr(e, 'poster', 'blob');
    for (const e of doc.querySelectorAll('object[data]')) attr(e, 'data', 'blob');
    for (const e of doc.querySelectorAll('img[srcset],source[srcset]')) jobs.push(rewriteSrcset(e.getAttribute('srcset'), base, rs, bud).then(v => e.setAttribute('srcset', v)));
    for (const e of doc.querySelectorAll('link[href]')) {
        const rel = (e.getAttribute('rel') || '').toLowerCase(), as = (e.getAttribute('as') || '').toLowerCase();
        attr(e, 'href', /\bstylesheet\b/.test(rel) || as === 'style' ? 'css' : as === 'font' ? 'data' : 'blob');
    }
    for (const e of doc.querySelectorAll('script[src]')) attr(e, 'src', (e.getAttribute('type') || '').toLowerCase() === 'module' ? 'data' : 'blob');
    for (const e of doc.querySelectorAll('iframe[src],frame[src]')) { const v = e.getAttribute('src'); attr(e, 'src', /^(html?|xhtml)$/.test(extOf(splitName(v || ''))) ? 'page' : 'blob'); }
    for (const e of doc.querySelectorAll('[style]')) { const v = e.getAttribute('style'); if (/url\(|@import/i.test(v)) jobs.push(rewriteCss(v, base, rs, bud, depth).then(n => e.setAttribute('style', n))); }
    for (const e of doc.querySelectorAll('style')) if (/url\(|@import/i.test(e.textContent)) jobs.push(rewriteCss(e.textContent, base, rs, bud, depth).then(n => { e.textContent = n; }));
    for (const e of doc.querySelectorAll('a[href]')) {
        const v = e.getAttribute('href'); if (!isLocalRef(v)) continue;
        const it = rs.find(v, base);
        if (it) { e.setAttribute('data-hmp-local', it.path); e.setAttribute('href', '#'); e.removeAttribute('target'); e.removeAttribute('download'); }
    }
    await Promise.all(jobs);
    const dt = doc.doctype ? '<!DOCTYPE ' + doc.doctype.name + (doc.doctype.publicId ? ' PUBLIC "' + doc.doctype.publicId + '"' + (doc.doctype.systemId ? ' "' + doc.doctype.systemId + '"' : '') : '') + '>' : '';
    return dt + doc.documentElement.outerHTML;
}
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

export async function mountHtmlFrame(file, container, { signal } = {}) {
    const root = el('section'), bar = el('div'), note = el('span'), dismiss = el('button', { type: 'button', textContent: '×' }), body = el('div');
    root.style.cssText = 'height:100%;display:flex;flex-direction:column;background:#fff;color:#222;box-sizing:border-box';
    bar.style.cssText = 'flex:none;display:flex;gap:8px;align-items:center;padding:4px 8px;font:12px "Segoe UI",sans-serif;background:#f3f3f3;color:#333;border-bottom:1px solid #ddd';
    note.style.cssText = 'flex:1;min-width:0';
    note.setAttribute('role', 'note');
    dismiss.setAttribute('aria-label', 'Hide this note');
    dismiss.title = 'Hide this note';
    dismiss.style.cssText = 'flex:none;font:inherit;cursor:pointer';
    const showBar = on => { bar.style.display = on ? 'flex' : 'none'; };
    dismiss.onclick = () => showBar(false);
    bar.append(note, dismiss);
    body.style.cssText = 'flex:1;min-height:0;position:relative';
    root.append(bar, body);
    container.append(root);
    showBar(false); // the bar only appears for a message (a text fallback)
    const local = createLocalContext(file, { insert: n => root.insertBefore(n, body) });

    let done = false, bud = new Budget(), relative = false, frame = null, url = null, textCleanup = null, watchdog = 0, ready = false, loaded = false;
    const pings = new Set();
    // In-place editing (html-edit.mjs): loaded the first time somebody types into the page.
    let srcText = '', editorP = null;
    const toast = t => container.dispatchEvent(new CustomEvent('hmp-html-note', { detail: t }));
    const getDe = () => new Promise(res => {
        if (container.hmpDocEdit) return res(container.hmpDocEdit);
        const t = setTimeout(() => { container.removeEventListener('hmp-html-de', h); res(null); }, 15000);
        const h = () => { clearTimeout(t); res(container.hmpDocEdit || null); };
        container.addEventListener('hmp-html-de', h, { once: true });
    });
    const htmlEditor = () => editorP ||= import('./html-edit.mjs?v=05506f4b').then(m => {
        const ed = m.createHtmlEditor({ getText: () => srcText, getDe, toast, post: msg => frame?.contentWindow?.postMessage(msg, '*') });
        container.hmpHtmlRefreshed = (k, a, b) => ed.refreshed(k, a, b);
        return ed;
    }).catch(e => { console.debug('html editing unavailable', e); return null; });
    function onMessage(e) {
        if (done || !frame || e.source !== frame.contentWindow) return;
        const d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.hmpHtmlView === 'ready') { ready = true; clearTimeout(watchdog); }
        else if (d.hmpHtmlView === 'open' && typeof d.path === 'string') {
            // Only a path that exists in the chosen folder is opened (the page cannot name anything else).
            const rs = local.resolver, it = rs?.index.map.get(d.path);
            if (it) local.openLinked(it).catch(() => { });
        }
        else if (d.hmpHtmlView === 'begin') container.dispatchEvent(new CustomEvent('hmp-html-begin'));
        else if (d.hmpHtmlView === 'press' && Number.isFinite(d.x) && Number.isFinite(d.y)) { // the same press, replayed on the frame element in the host page (picture tools hit-test it there)
            const r = frame.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + frame.clientLeft + d.x, clientY: r.top + frame.clientTop + d.y, button: d.button | 0, buttons: 1, pointerType: 'mouse', isPrimary: true, shiftKey: !!d.shift };
            try { frame.dispatchEvent(new PointerEvent('pointerdown', o)); frame.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); } catch { /* old browser: the picture tools stay off in this page */ }
        }
        else if (d.hmpHtmlView === 'probed' || d.hmpHtmlView === 'scroll') container.dispatchEvent(new CustomEvent('hmp-html-msg', { detail: { hmpHtmlView: d.hmpHtmlView, id: d.id, text: typeof d.text === 'string' ? d.text.slice(0, 400) : '', top: +d.top || 0, bottom: +d.bottom || 0, scrollX: +d.scrollX || 0, scrollY: +d.scrollY || 0, x: +d.x || 0, y: +d.y || 0 } }));
        else if (d.hmpHtmlView === 'node' && Number.isSafeInteger(d.id) && Number.isSafeInteger(d.nth) && typeof d.orig === 'string' && typeof d.data === 'string' && d.orig.length < 200000 && d.data.length < 200000) {
            container.dispatchEvent(new CustomEvent('hmp-html-begin'));
            htmlEditor().then(ed => ed?.onNode(d));
        }
        else if (d.hmpHtmlView === 'history') container.dispatchEvent(new CustomEvent('hmp-html-history', { detail: { redo: !!d.redo, save: !!d.save } }));
        else if (d.hmpHtmlView === 'pong') for (const answer of [...pings]) answer(true);
        else if (d.hmpHtmlView === 'key' && typeof d.key === 'string') {
            if (d.key === 'print') { if (globalThis.hmpPrint?.open) globalThis.hmpPrint.open(); else frame.contentWindow.postMessage({ hmpHtmlView: 'print' }, '*'); }
            else if (d.key === 'Escape' || /^F([1-9]|1[0-2])$/.test(d.key)) document.dispatchEvent(new KeyboardEvent('keydown', { key: d.key, code: typeof d.code === 'string' ? d.code.slice(0, 12) : d.key, bubbles: true, cancelable: true }));
        }
        else if (d.hmpHtmlView === 'printed' && d.ok === false) container.dispatchEvent(new CustomEvent('hmp-viewer-failed', { detail: 'This page could not be printed. Try again, or print from the browser menu.' }));
    }
    function ping(ms) {
        return new Promise(resolve => {
            const timer = setTimeout(() => finish(false), ms);
            const finish = ok => { clearTimeout(timer); pings.delete(finish); resolve(ok); };
            pings.add(finish);
            frame?.contentWindow?.postMessage({ hmpHtmlView: 'ping' }, '*');
        });
    }
    function cleanup() {
        if (done) return;
        done = true;
        clearTimeout(watchdog);
        window.removeEventListener('message', onMessage);
        signal?.removeEventListener('abort', cleanup);
        for (const answer of [...pings]) answer(false);
        if (frame) { frame.src = 'about:blank'; frame.remove(); frame = null; }
        if (url) { URL.revokeObjectURL(url); url = null; }
        textCleanup?.(); textCleanup = null;
        bud.dispose(); local.dispose();
        root.remove();
    }
    // Text view of the same file: used when the page cannot be shown as a web page.
    async function fallBack(message) {
        if (done) return;
        if (frame) { frame.src = 'about:blank'; frame.remove(); frame = null; }
        if (url) { URL.revokeObjectURL(url); url = null; }
        clearTimeout(watchdog);
        showBar(true);
        note.textContent = message;
        try {
            const { mountTextRegion } = await import('./office-region/mount-text-region.mjs?v=cf8711b3');
            if (done) return;
            textCleanup = await mountTextRegion(file, body, { signal });
            if (done) { textCleanup?.(); textCleanup = null; }
        } catch (e) {
            console.warn('[HMP] html text fallback failed', e);
            if (!done) body.replaceChildren(el('p', { textContent: 'This page could not be shown. Please try opening it again.', style: 'margin:16px' }));
        }
    }
    container.hmpPrintNow = async () => {
        if (done || !frame?.isConnected || !ready) return false; // not shown yet, or no helper in this page: the print dialog explains
        if (!(await ping(1500))) return false;
        frame?.contentWindow?.postMessage({ hmpHtmlView: 'print' }, '*');
        return true;
    };
    // Builds the page (rewritten when a folder is known) and loads it into the frame.
    let shownWith = null;
    async function showPage(text) {
        const rs = relative ? local.resolver : null;
        let html = text;
        const nb = new Budget();
        if (rs) { try { html = await rewritePage(text, rs, rs.dir, nb); } catch (e) { console.warn('[HMP] page rewrite failed', e); html = text; } }
        if (done || !frame) { nb.dispose(); return; }
        const old = url; bud.dispose(); bud = nb; shownWith = rs;
        url = URL.createObjectURL(new Blob([withHelper(html)], { type: 'text/html;charset=utf-8' }));
        frame.src = url;
        if (old) setTimeout(() => URL.revokeObjectURL(old), 3000);
        if (bud.skipped || bud.big) { showBar(true); note.textContent = 'Some very large files next to this page may not show in this browser.'; }
        if (rs && loaded) checkMissing();
    }
    // Quiet notice after the page is readable: only when a relative reference is unresolved.
    function checkMissing() {
        if (done || local.picked) return;
        if (!shownWith || bud.missing) local.unresolved();
    }
    window.addEventListener('message', onMessage);
    signal?.addEventListener('abort', cleanup, { once: true });
    if (signal?.aborted) { cleanup(); return cleanup; }

    try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (done) return cleanup;
        if (!bytes.length) {
            showBar(false);
            body.replaceChildren(el('p', { textContent: 'This file is empty.', style: 'margin:16px;font:14px "Segoe UI",sans-serif' }));
            return cleanup;
        }
        const text = decodeHtml(bytes); srcText = text;
        relative = RELATIVE.test(text.slice(0, SCAN_CHARS));
        if (relative) await local.ready; // sibling files, a dropped folder or a remembered folder: no question asked
        if (done) return cleanup;
        frame = el('iframe');
        frame.setAttribute('sandbox', SANDBOX);
        frame.referrerPolicy = 'no-referrer';
        frame.title = 'Web page: ' + file.name;
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff';
        frame.addEventListener('load', () => { if (!frame.getAttribute('src')) return; /* the empty frame's own about:blank load is not the page */ loaded = true; if (relative) checkMissing(); });
        body.append(frame);
        // A page whose own scripts are blocked still renders (load fires), so only a frame that never loads falls back.
        watchdog = setTimeout(() => { if (!loaded) fallBack(FALLBACK); }, SHOW_LIMIT_MS);
        await showPage(text);
        local.onChange(() => { if (!done && frame) showPage(text).catch(e => console.warn('[HMP] html reload failed', e)); });
    } catch (e) {
        if (e?.name === 'AbortError' || done) return cleanup;
        console.warn('[HMP] html viewer failed', e);
        await fallBack(FALLBACK);
    }
    return cleanup;
}
