// Local folder access for the Markdown and HTML viewers.
// A file opened from the disk cannot see the pictures, styles and pages stored next to it. This module finds them without
// asking when it can (files opened together, a dropped folder, a folder picked earlier) and otherwise offers a quiet
// "choose the folder" notice. It only reads; it never writes to the folder.
const MAX_ITEMS = 100000;            // files indexed from one folder
const URL_CAP = 400;                 // blob URLs held per resolver (least recently used are revoked first)
const BYTE_CAP = 512 * 1048576;      // total size of the files behind those blob URLs
const FILE_CAP = 256 * 1048576;      // one file larger than this is never turned into a blob URL
const SKIP_DIRS = new Set(['.git', 'node_modules', '.svn', '.hg']);
const sessionDismissed = new Set();  // "Not now" is remembered for the whole session
const sessionIndexes = [];           // folders picked or dropped earlier in this session
let carry = null;                    // folder handed to the next file opened from a link

const LOCAL_REF_NO = /^(?:[a-z][a-z0-9+.\-]*:|\/\/|#)/i;
export const isLocalRef = ref => { ref = String(ref ?? '').trim(); return !!ref && !LOCAL_REF_NO.test(ref); };
const splitRef = ref => { let r = String(ref).trim().replace(/\\/g, '/').replace(/[?#][\s\S]*$/, ''); try { r = decodeURIComponent(r); } catch { /* keep as written */ } return r; };
export function joinPath(dir, ref) {
    const segs = (ref.startsWith('/') ? ref : (dir ? dir + '/' + ref : ref)).split('/'), out = [];
    for (const s of segs) { if (!s || s === '.') continue; if (s === '..') { if (!out.length) return null; out.pop(); } else out.push(s); }
    return out.join('/');
}
export const dirOfPath = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
const MIME = { css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', html: 'text/html', htm: 'text/html', xhtml: 'text/html', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', json: 'application/json' };
export const extOf = n => { const m = /\.([a-z0-9]+)$/i.exec(n || ''); return m ? m[1].toLowerCase() : ''; };
export const mimeFor = (name, fallback) => MIME[extOf(name)] || fallback || 'application/octet-stream';

// ---------- the index of a folder (built once, looked up through Maps) ----------
export class Index {
    constructor(items) {
        this.items = items; this.map = new Map(); this.lower = new Map(); this.byName = new Map(); this.byLower = new Map();
        for (const it of items) {
            this.map.set(it.path, it);
            const l = it.path.toLowerCase(); if (!this.lower.has(l)) this.lower.set(l, it);
            (this.byName.get(it.name) || this.byName.set(it.name, []).get(it.name)).push(it);
            const ln = it.name.toLowerCase(); (this.byLower.get(ln) || this.byLower.set(ln, []).get(ln)).push(it);
        }
    }
    lookup(path) { return this.map.get(path) || this.lower.get(path.toLowerCase()) || null; }
    static fromFiles(files) {
        const items = [];
        for (const f of files) {
            if (items.length >= MAX_ITEMS) break;
            const path = String(f.webkitRelativePath || f.name).replace(/\\/g, '/').replace(/^\/+/, '');
            if (!path || f.name === '') continue;
            items.push({ path, name: path.slice(path.lastIndexOf('/') + 1), size: f.size, lastModified: f.lastModified, file: f, read: async () => f });
        }
        return new Index(items);
    }
    static async fromHandle(handle) {
        const items = [];
        const walk = async (dir, prefix) => {
            for await (const [name, h] of dir.entries()) {
                if (items.length >= MAX_ITEMS) return;
                if (h.kind === 'file') items.push({ path: prefix + name, name, size: null, file: null, handle: h, read: () => h.getFile() });
                else if (!SKIP_DIRS.has(name)) await walk(h, prefix + name + '/');
            }
        };
        await walk(handle, handle.name + '/');
        return new Index(items);
    }
    // Started through hmp-launcher.py: the launcher serves the opened file's own folder (read only, token protected).
    static async fromLauncher(info) {
        const r = await fetch(info.base, { cache: 'no-store' }); if (!r.ok) return null;
        const list = await r.json(), items = [];
        for (const f of (list.files || []).slice(0, MAX_ITEMS)) {
            const path = String(f.path), name = path.slice(path.lastIndexOf('/') + 1);
            if (path.split('/').some(seg => SKIP_DIRS.has(seg))) continue;
            items.push({ path, name, size: f.size, lastModified: f.mtime, file: null, read: async () => {
                const res = await fetch(info.base + path.split('/').map(encodeURIComponent).join('/'), { cache: 'no-store' });
                if (!res.ok) throw new Error('read'); return new File([await res.blob()], name, { lastModified: f.mtime, type: mimeFor(name, '') });
            } });
        }
        return new Index(items);
    }
    static async fromEntries(entries) {
        const items = [];
        const walk = async (e, prefix) => {
            if (items.length >= MAX_ITEMS) return;
            if (e.isFile) items.push({ path: prefix + e.name, name: e.name, size: null, file: null, read: () => new Promise((res, rej) => e.file(res, rej)) });
            else if (e.isDirectory && !SKIP_DIRS.has(e.name)) {
                const rd = e.createReader();
                for (;;) {
                    const batch = await new Promise((res, rej) => rd.readEntries(res, rej));
                    if (!batch.length || items.length >= MAX_ITEMS) break;
                    for (const c of batch) await walk(c, prefix + e.name + '/');
                }
            }
        };
        for (const e of entries) await walk(e, '');
        return new Index(items);
    }
}
const fileOf = async it => it.file || (it.file = await it.read());
// Directory (inside the index) of the opened file: found by name and size; null when the folder does not hold it.
async function locate(index, file) {
    let c = index.byName.get(file.name) || index.byLower.get(file.name.toLowerCase());
    if (!c?.length) return null;
    if (c.length > 1) {
        const same = c.find(it => it.file === file); if (same) return dirOfPath(same.path);
        const scored = [];
        for (const it of c.slice(0, 50)) { try { const f = await fileOf(it); scored.push({ it, s: (f.size === file.size ? 2 : 0) + (f.lastModified === file.lastModified ? 1 : 0) }); } catch { /* unreadable */ } }
        scored.sort((a, b) => b.s - a.s || a.it.path.split('/').length - b.it.path.split('/').length);
        return scored.length ? dirOfPath(scored[0].it.path) : null;
    }
    return dirOfPath(c[0].path);
}

// ---------- the resolver: paths relative to one opened file ----------
export class Resolver {
    constructor(index, dir) { this.index = index; this.dir = dir; this.urls = new Map(); this.bytes = 0; this.disposed = false; }
    find(ref, base = this.dir) {
        if (!isLocalRef(ref)) return null;
        const p = joinPath(base, splitRef(ref));
        return p ? this.index.lookup(p) : null;
    }
    has(ref, base) { return !!this.find(ref, base); }
    get list() { return this.index.items; }
    async getFile(itemOrRef) { const it = typeof itemOrRef === 'string' ? this.find(itemOrRef) : itemOrRef; return it ? fileOf(it) : null; }
    // A blob URL for one file, created on first use. The least recently used ones are revoked past the caps.
    async blobUrl(itemOrRef) {
        const it = typeof itemOrRef === 'string' ? this.find(itemOrRef) : itemOrRef;
        if (!it || this.disposed) return null;
        let u = this.urls.get(it.path);
        if (u) { this.urls.delete(it.path); this.urls.set(it.path, u); return u.url; }
        const f = await fileOf(it);
        if (this.disposed || f.size > FILE_CAP) return null;
        if (this.urls.has(it.path)) return this.urls.get(it.path).url;
        const blob = f.type ? f : new Blob([f], { type: mimeFor(f.name) });
        u = { url: URL.createObjectURL(blob), size: f.size }; this.urls.set(it.path, u); this.bytes += f.size;
        while ((this.urls.size > URL_CAP || this.bytes > BYTE_CAP) && this.urls.size > 1) {
            const [k, v] = this.urls.entries().next().value; this.urls.delete(k); this.bytes -= v.size; URL.revokeObjectURL(v.url);
        }
        return u.url;
    }
    dispose() { if (this.disposed) return; this.disposed = true; for (const v of this.urls.values()) URL.revokeObjectURL(v.url); this.urls.clear(); this.bytes = 0; }
}

// ---------- picking a folder ----------
let fallbackInput = null;
function inputPick() {
    return new Promise(resolve => {
        if (!fallbackInput) {
            fallbackInput = Object.assign(document.createElement('input'), { type: 'file', id: 'hmp-local-folder-input', multiple: true, tabIndex: -1 });
            fallbackInput.setAttribute('webkitdirectory', ''); fallbackInput.setAttribute('aria-hidden', 'true');
            fallbackInput.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
            document.body.append(fallbackInput);
        }
        const inp = fallbackInput;
        const done = v => { inp.removeEventListener('change', onChange); inp.removeEventListener('cancel', onCancel); resolve(v); };
        const onChange = () => { const list = [...inp.files]; inp.value = ''; done(list.length ? { kind: 'files', files: list } : null); };
        const onCancel = () => done(null);
        inp.addEventListener('change', onChange); inp.addEventListener('cancel', onCancel);
        inp.click();
    });
}
export async function pickFolder() {
    if (typeof globalThis.showDirectoryPicker === 'function') {
        try { const handle = await globalThis.showDirectoryPicker({ mode: 'read' }); return { kind: 'handle', handle }; }
        catch (e) { if (e?.name === 'AbortError') return null; /* blocked or unsupported here: use the input */ }
    }
    return inputPick();
}
// Remembered folder handles (Chromium only; everything is optional and silent).
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('hmp-local-folders', 1); r.onupgradeneeded = () => r.result.createObjectStore('h', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function rememberHandle(handle) {
    try {
        const db = await idb(), id = handle.name + '#' + Date.now();
        await new Promise((res, rej) => { const tx = db.transaction('h', 'readwrite'), st = tx.objectStore('h'); st.put({ id, handle, t: Date.now() });
            const all = st.getAll(); all.onsuccess = () => { const rows = all.result.sort((a, b) => b.t - a.t); rows.slice(8).forEach(r => st.delete(r.id)); }; tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
        db.close();
    } catch { /* not available: nothing is remembered */ }
}
export async function rememberedHandles() {
    try { const db = await idb(); const rows = await new Promise((res, rej) => { const r = db.transaction('h').objectStore('h').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); db.close(); return rows.sort((a, b) => b.t - a.t).map(r => r.handle); }
    catch { return []; }
}
async function indexOfSource(src) {
    if (src.kind === 'handle') { const ix = await Index.fromHandle(src.handle); rememberHandle(src.handle); return ix; }
    return Index.fromFiles(src.files);
}
const keepSession = ix => { if (!sessionIndexes.includes(ix)) { sessionIndexes.unshift(ix); sessionIndexes.length = Math.min(sessionIndexes.length, 4); } };

// ---------- one context per opened file ----------
// opts.insert(el): puts the notice into the viewer. Returns { resolver, picked, ready, onChange, unresolved, pick, openLinked, dispose }.
export function createLocalContext(file, { insert } = {}) {
    const key = file.name + ':' + file.size, listeners = new Set();
    let resolver = null, picked = false, disposed = false, notice = null, timer = 0, busy = false, regrant = null;
    const setResolver = (index, dir, byUser) => {
        if (disposed) return;
        resolver?.dispose(); resolver = new Resolver(index, dir); if (byUser) { picked = true; keepSession(index); }
        clearTimeout(timer); timer = 0; removeNotice(); for (const cb of [...listeners]) try { cb(resolver); } catch (e) { console.warn('[HMP] local folder listener failed', e); }
    };
    const removeNotice = () => { notice?.remove(); notice = null; };
    const btn = (text, onclick, primary) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = onclick; b.style.cssText = 'flex:none;font:inherit;cursor:pointer;padding:2px 10px' + (primary ? ';font-weight:600' : ''); return b; };
    const showNotice = mode => {
        if (disposed || !insert) return;
        if (!notice) {
            notice = document.createElement('div'); notice.dataset.hmpLocalNotice = ''; notice.setAttribute('role', 'note');
            notice.style.cssText = 'flex:none;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 10px;font:12px "Segoe UI",sans-serif;background:#f3f3f3;color:#333;border-bottom:1px solid #ddd';
            insert(notice);
        }
        notice.dataset.mode = mode; notice.replaceChildren();
        const msg = document.createElement('span'); msg.style.cssText = 'flex:1;min-width:0';
        const kids = [msg];
        if (mode === 'regrant') { msg.textContent = 'Pictures and styles next to this file are not loaded yet.'; kids.push(btn('Show pictures', () => void doRegrant(), true)); }
        else {
            msg.textContent = mode === 'wrong' ? 'That folder does not seem to contain this file. Please choose the folder that holds it.' : 'This page uses files stored next to it (pictures, styles). Choose the folder that contains it.';
            kids.push(btn('Choose folder', () => void pick(), true));
        }
        kids.push(btn('Not now', dismiss));
        notice.append(...kids);
    };
    const dismiss = () => { sessionDismissed.add(key); removeNotice(); };
    async function pick() {
        if (busy || disposed) return false; busy = true;
        try {
            const src = await pickFolder(); if (!src || disposed) return false;
            const ix = await indexOfSource(src), dir = await locate(ix, file);
            if (dir === null) { showNotice('wrong'); return false; }
            setResolver(ix, dir, true); return true;
        } catch (e) { console.warn('[HMP] choosing a folder failed', e); showNotice('wrong'); return false; }
        finally { busy = false; }
    }
    async function doRegrant() {
        if (busy || !regrant) return; busy = true;
        try {
            if (await regrant.requestPermission({ mode: 'read' }) === 'granted') {
                const ix = await Index.fromHandle(regrant), dir = await locate(ix, file);
                if (dir !== null) { setResolver(ix, dir, true); return; }
            }
        } catch { /* fall through to the normal notice */ }
        finally { busy = false; }
        regrant = null; showNotice('ask');
    }
    const ready = (async () => {
        try {
            if (carry && carry.name === file.name && Date.now() < carry.until) { const c = carry; carry = null; clearTimeout(c.timer); setResolver(c.index, c.dir, true); return; }
            const sib = globalThis.hmpSiblingFiles;
            if (Array.isArray(sib) && sib.length > 1 && sib.some(f => f === file || (f.name === file.name && f.size === file.size))) {
                const ix = Index.fromFiles(sib), dir = await locate(ix, file); if (dir !== null) { setResolver(ix, dir, false); return; }
            }
            const drop = globalThis.hmpDropEntries;
            if (drop?.ents?.length && drop.list?.some(f => f === file || (f.name === file.name && f.size === file.size)) && drop.ents.some(e => e.isDirectory)) {
                const ix = await Index.fromEntries(drop.ents), dir = await locate(ix, file); if (dir !== null) { keepSession(ix); setResolver(ix, dir, false); return; }
            }
            for (const ix of sessionIndexes) { const dir = await locate(ix, file); if (dir !== null) { setResolver(ix, dir, false); return; } }
            if (globalThis.hmpLauncherFolder) { const ix = await Index.fromLauncher(globalThis.hmpLauncherFolder).catch(() => null), dir = ix ? await locate(ix, file) : null; if (dir !== null) { keepSession(ix); setResolver(ix, dir, false); return; } }
            for (const h of await rememberedHandles()) {
                let perm = 'denied'; try { perm = await h.queryPermission({ mode: 'read' }); } catch { /* ignore */ }
                if (perm === 'granted') { const ix = await Index.fromHandle(h), dir = await locate(ix, file); if (dir !== null) { setResolver(ix, dir, false); return; } }
                else if (perm === 'prompt' && !regrant) regrant = h;
            }
        } catch (e) { console.warn('[HMP] local folder lookup failed', e); }
    })();
    const ctx = {
        get resolver() { return resolver; }, get picked() { return picked; }, ready, pick,
        onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
        // A relative reference could not be resolved: after a moment (the content is already readable) show the quiet notice once.
        unresolved() {
            if (disposed || picked || timer || notice || sessionDismissed.has(key)) return;
            timer = setTimeout(() => { timer = 0; if (!disposed && !picked && !notice && !sessionDismissed.has(key)) showNotice(regrant ? 'regrant' : 'ask'); }, 400);
        },
        // Opens another file of the same folder in the app (the folder travels along, so it asks nothing again).
        async openLinked(item) {
            const open = globalThis.hmpOpenLocalFile; if (!resolver || !open) return false;
            const f = await resolver.getFile(item); if (!f) return false;
            const c = carry = { name: f.name, index: resolver.index, dir: dirOfPath(item.path), until: Date.now() + 15000, timer: 0 };
            c.timer = setTimeout(() => { if (carry === c) carry = null; }, 15000);
            await open(f); return true;
        },
        dispose() { if (disposed) return; disposed = true; clearTimeout(timer); listeners.clear(); removeNotice(); resolver?.dispose(); resolver = null; }
    };
    return ctx;
}
