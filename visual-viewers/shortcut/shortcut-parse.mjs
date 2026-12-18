// Shortcut readers, no DOM: Windows Shell Link (.lnk, MS-SHLLINK), freedesktop .desktop and .directory,
// Windows Internet Shortcut (.url, .website), macOS .webloc and .fileloc (XML or binary plist), and Windows
// library and search-connector descriptions (.library-ms, .searchConnector-ms).
// Only the first CAP bytes are read. Every offset and length is checked against the bytes that exist, so a truncated,
// random or hostile file yields a short result (or a friendly failure) and never an exception or a long loop.
export const CAP = 1 << 20;
const MAX_ITEMS = 512, MAX_BLOCKS = 256, MAX_LINES = 200000, MAX_TEXT = 1000, MAX_TITLE = 120;
const LNK_CLSID = [0x01, 0x14, 0x02, 0, 0, 0, 0, 0, 0xc0, 0, 0, 0, 0, 0, 0, 0x46];
const WIN_TEXT = new TextDecoder('utf-16le');
const CP949 = new TextDecoder('euc-kr');   // WHATWG label for windows-949, the Korean system code page
const FT_EPOCH = 116444736000000000n;
const PROGRAM_EXT = new Set('exe com bat cmd msi scr ps1 vbs jar msc appref-ms lnk pif'.split(' '));
const KNOWN_FOLDERS = {
    'b4bfcc3a-db2c-424c-b029-7fe99a87c641': 'Desktop', 'fdd39ad0-238f-46af-adb4-6c85480369c7': 'Documents',
    '374de290-123f-4565-9164-39c4925e467b': 'Downloads', '33e28130-4e1e-4676-835a-98395c3bc3bb': 'Pictures',
    '4bd8d571-6d19-48d3-be97-422220080e43': 'Music', '18989b1d-99b5-455b-841c-ab7c74e4ddfc': 'Videos',
    '1ac14e77-02e7-4e5d-b744-2eb1ae5198b7': 'System', 'f38bf404-1d43-42f2-9305-67de0b28fc23': 'Windows',
    '905e63b6-c1bf-494e-b29c-65b732d3d21a': 'Program Files', 'f1b32785-6fba-4fcf-9d55-7b8e7f157091': 'AppData (local)',
};
const VK_NAMES = { 0x08: 'Backspace', 0x09: 'Tab', 0x0d: 'Enter', 0x20: 'Space', 0x21: 'Page Up', 0x22: 'Page Down', 0x23: 'End', 0x24: 'Home', 0x2d: 'Insert', 0x2e: 'Delete' };

class Bad extends Error {}   // an offset or length points outside the bytes that exist

const decodeAnsi = bytes => {
    let ascii = true;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] > 0x7f) { ascii = false; break; }
    if (ascii) return String.fromCharCode(...bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return CP949.decode(bytes); }
};

// Bounds-checked readers over b, limited to the first `end` bytes.
function reader(b, end = b.length) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const ok = (o, n) => Number.isInteger(o) && o >= 0 && o + n <= end;
    const need = (o, n) => { if (!ok(o, n)) throw new Bad(); };
    return {
        ok, need,
        u8: o => { need(o, 1); return b[o]; },
        u16: o => { need(o, 2); return dv.getUint16(o, true); },
        u32: o => { need(o, 4); return dv.getUint32(o, true); },
        i32: o => { need(o, 4); return dv.getInt32(o, true); },
        u64: o => { need(o, 8); return dv.getBigUint64(o, true); },
        bytes: (o, n) => { need(o, n); return b.subarray(o, o + n); },
        // NUL-terminated single-byte string (ANSI code page) starting at o.
        ansi: (o, max = MAX_TEXT) => {
            if (!Number.isInteger(o) || o < 0 || o > end) throw new Bad();
            const lim = Math.min(end, o + max); let e = o;
            while (e < lim && b[e] !== 0) e++;
            return decodeAnsi(b.subarray(o, e));
        },
        // NUL-terminated UTF-16LE string starting at o.
        wide: (o, max = MAX_TEXT) => {
            if (!Number.isInteger(o) || o < 0 || o > end) throw new Bad();
            const lim = Math.min(end - 1, o + 2 * max); let e = o;
            while (e < lim && (b[e] | b[e + 1]) !== 0) e += 2;
            return WIN_TEXT.decode(b.subarray(o, e));
        },
    };
}

const clean = s => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const cut = s => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + ' …' : s);
const stemOf = name => (name || '').replace(/\.[^.\\/]*$/, '') || name || 'Shortcut';
const extOfName = name => { const m = /\.([^.\\/]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
const basename = p => { const parts = String(p).split(/[\\/]/).filter(Boolean); return parts.length ? parts[parts.length - 1] : ''; };
const joinWin = (a, b) => (!b ? a : !a ? b : (/[\\/]$/.test(a) ? a + b : a + '\\' + b));
const fileTime = v => {
    if (!v || v <= FT_EPOCH) return null;
    const ms = Number((v - FT_EPOCH) / 10000n);
    const d = new Date(ms);
    return ms < 0 || d.getUTCFullYear() > 2100 ? null : d;
};
const dateText = d => (d ? d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const hotkeyText = v => {
    const vk = v & 0xff, mod = v >> 8;
    if (!vk) return '';
    const parts = [];
    if (mod & 2) parts.push('Ctrl'); if (mod & 4) parts.push('Alt'); if (mod & 1) parts.push('Shift');
    let key = VK_NAMES[vk] || '';
    if (!key && ((vk >= 0x30 && vk <= 0x39) || (vk >= 0x41 && vk <= 0x5a))) key = String.fromCharCode(vk);
    if (!key && vk >= 0x70 && vk <= 0x87) key = 'F' + (vk - 0x6f);
    if (!key) key = 'key ' + vk.toString(16).toUpperCase();
    return [...parts, key].join('+');
};

// ---------- .lnk (MS-SHLLINK) ----------
export const isLnk = b => b.length >= 76 && b[0] === 0x4c && b[1] === 0 && b[2] === 0 && b[3] === 0 && LNK_CLSID.every((v, i) => b[4 + i] === v);

// Shell item list (LinkTargetIDList). Returns the readable parts: drive, names (best effort), folder flag, network share.
function idListPath(b, start, size, end) {
    const R = reader(b, end);
    const items = [];
    let p = start; const stop = start + size;
    while (items.length < MAX_ITEMS && p + 2 <= stop) {
        const n = R.u16(p);
        if (n === 0) break;
        if (n < 3 || p + n > stop) throw new Bad();
        items.push({ p, n, t: R.u8(p + 2) });
        p += n;
    }
    let drive = '', share = '', folderLast = false; const names = [];
    for (const it of items) {
        const cls = it.t & 0x70;
        if (cls === 0x20) {                       // drive or volume: text such as "C:\"
            const txt = R.ansi(it.p + 3, 16);
            const m = /^([A-Za-z]:)\\?$/.exec(txt);
            if (m) drive = m[1] + '\\';
        } else if (cls === 0x40 && !share) {      // network share: "\\server\share" somewhere in the item
            for (let q = it.p + 3; q + 1 < it.p + it.n && !share; q++) {
                if (b[q] === 0x5c && b[q + 1] === 0x5c) { const txt = R.ansi(q, MAX_TEXT); share = txt.replace(/\\+$/, ''); }
            }
        } else if (cls === 0x30) {                // file or folder entry
            const base = it.p + 2, attr = it.n >= 12 + 2 + 2 ? R.u16(base + 10) : 0;
            const shortName = R.ansi(base + 12, Math.max(0, it.n - 14));
            names.push(longNameOf(b, base, it.n, shortName, end) || shortName);
            folderLast = !!(attr & 0x10) || (it.t & 0x0f) === 0x01;
        }
    }
    const names2 = names.filter(Boolean).map(clean).filter(Boolean);
    let path = '';
    if (drive) path = names2.length ? joinWin(drive, names2.join('\\')) : drive;
    else if (share) path = names2.length ? joinWin(share, names2.join('\\')) : share;
    else if (names2.length) path = names2.join('\\');       // relative to a root that is not stored
    return { path, drive: !!drive, folder: folderLast, partial: !drive && !share, count: items.length };
}

// Windows 7+ file entries keep the long name in an extension block after the 8.3 name (best effort: the longest UTF-16 run).
function longNameOf(b, base, n, shortName, end) {
    const stop = Math.min(base + n, end) - 2;
    let sigAt = -1;
    for (let q = base + 12; q + 4 <= stop; q++) {
        if (b[q] === 0x04 && b[q + 1] === 0x00 && b[q + 2] === 0xef && b[q + 3] === 0xbe) { sigAt = q; break; }
    }
    if (sigAt < 0) return '';
    let best = '';
    // Each UTF-16 run is scanned once: q always moves forward, so the cost stays linear in the item size.
    let q = sigAt + 4;
    while (q + 2 <= stop) {
        let e = q;
        while (e + 1 < stop && (b[e] | b[e + 1]) !== 0 && e - q < 2 * MAX_TEXT) e += 2;
        if (e > q && e + 1 < stop && (b[e] | b[e + 1]) === 0) {
            const s = clean(WIN_TEXT.decode(b.subarray(q, e)));
            if (s.length > best.length && !/\ufffd/.test(s)) best = s;
        }
        q = e + 2;
    }
    return best;
}

function linkInfo(b, R, o) {
    const size = R.u32(o), hdr = R.u32(o + 4);
    if (size < 0x1c || hdr < 0x1c || hdr > size) throw new Bad();
    const end = o + size, L = reader(b, Math.min(end, b.length));
    const flags = L.u32(o + 8);
    const at = k => { const v = L.u32(o + k); return v ? o + v : 0; };
    const out = { local: '', net: '', suffix: '', drive: '' };
    if (flags & 1) {
        const vol = at(12);
        if (vol) { const type = L.u32(vol + 4); out.driveType = type; }
        const basePath = at(16), uniBase = hdr >= 0x24 ? at(28) : 0;
        if (uniBase) out.local = L.wide(uniBase); else if (basePath) out.local = L.ansi(basePath);
    }
    if (flags & 2) {
        const cnr = at(20);
        if (cnr) {
            const cflags = L.u32(cnr + 4), netOff = L.u32(cnr + 8), devOff = L.u32(cnr + 12);
            const uniNet = netOff > 0x14 ? L.u32(cnr + 20) : 0;
            if ((cflags & 1) && devOff) out.drive = L.ansi(cnr + devOff);
            if (netOff) out.net = uniNet ? L.wide(cnr + uniNet) : L.ansi(cnr + netOff);
        }
        const sfx = at(24), uniSfx = hdr >= 0x24 ? at(32) : 0;
        if (uniSfx) out.suffix = L.wide(uniSfx); else if (sfx) out.suffix = L.ansi(sfx);
    }
    return { size, flags, out };
}

function parseLnk(b, size) {
    const R = reader(b);
    const notes = [];
    const flags = R.u32(0x14), attr = R.u32(0x18), wtime = fileTime(R.u64(0x2c));
    const fsize = R.u32(0x34), show = R.u32(0x3c), hot = R.u16(0x40);
    let p = 0x4c, idPath = null, info = null, env = '', machine = '', known = '', name = '', rel = '', work = '', args = '', icon = '';
    let sectionsOk = true;
    const partial = () => { notes.push('Part of this shortcut is missing or damaged, so only the readable details are shown.'); };
    if (flags & 1) {
        try {
            const n = R.u16(p);
            try { idPath = idListPath(b, p + 2, n, b.length); } catch { partial(); }
            p += 2 + n;
        } catch { partial(); sectionsOk = false; }
    }
    if (flags & 2 && sectionsOk) {
        try {
            const li = linkInfo(b, R, p);
            if (!(flags & 0x100)) info = li.out;
            p += li.size;
        } catch { partial(); sectionsOk = false; }
    }
    const unicode = !!(flags & 0x80);
    const str = () => {
        const n = R.u16(p); p += 2;
        const len = unicode ? n * 2 : n;
        const s = unicode ? R.wide(p, n) : R.ansi(p, n);
        p += len;
        return cut(clean(s));
    };
    try {
        if (!sectionsOk) throw new Bad();
        if (flags & 4) name = str();
        if (flags & 8) rel = str();
        if (flags & 0x10) work = str();
        if (flags & 0x20) args = str();
        if (flags & 0x40) icon = str();
    } catch { partial(); sectionsOk = false; }
    try {
        for (let i = 0; i < MAX_BLOCKS && sectionsOk; i++) {
            if (p + 4 > b.length) break;                    // the terminal block may be absent in a cut-off file
            const n = R.u32(p);
            if (n < 4) break;
            if (n < 8) throw new Bad();
            const sig = R.u32(p + 4);
            if (sig === 0xa0000001) {                       // environment variable path
                const uni = clean(R.wide(p + 0x10c, 260)), a = clean(R.ansi(p + 8, 260));
                env = uni || a;
            } else if (sig === 0xa0000003 && n >= 0x18) {   // tracker: machine name
                machine = clean(R.ansi(p + 16, 16));
            } else if (sig === 0xa000000b && n >= 0x1c) {   // known folder
                const g = [...R.bytes(p + 8, 16)].map(v => v.toString(16).padStart(2, '0'));
                const h = g.slice(0, 4).reverse().join('') + '-' + g.slice(4, 6).reverse().join('') + '-' + g.slice(6, 8).reverse().join('') + '-' + g.slice(8, 10).join('') + '-' + g.slice(10).join('');
                known = KNOWN_FOLDERS[h] || '';
            }
            p += n;
            if (p >= b.length) break;
        }
    } catch { partial(); }
    // Choose the target: LinkInfo local path, LinkInfo network path, shell item list, environment path.
    let target = '', via = '', isFolder = !!(attr & 0x10), network = false, partialPath = false;
    if (info?.local) { target = joinWin(info.local, info.suffix); via = 'local'; }
    else if (info?.net) { target = joinWin(info.net, info.suffix); via = 'net'; network = true; }
    else if (idPath?.path) { target = idPath.path; via = 'list'; isFolder = isFolder || idPath.folder; partialPath = idPath.partial; network = !!(idPath.path && /^\\\\/.test(idPath.path)); }
    else if (env) { target = env; via = 'env'; }
    if (info?.net && !network && /^\\\\/.test(target)) network = true;
    const tgtName = basename(target);
    const isProgram = PROGRAM_EXT.has(extOfName(tgtName));
    const typeLabel = !target ? 'Unknown' : network ? 'Network location' : isFolder ? 'Folder' : isProgram ? 'Program' : 'File';
    const rows = [];
    rows.push({ label: 'Points to', value: target || 'Not stored in this shortcut', mono: true, target: true });
    if (via === 'env') rows.push({ label: 'Note', value: 'This path uses an environment variable (for example %windir%). It is shown as written and not expanded.' });
    if (via === 'list' && partialPath) rows.push({ label: 'Note', value: 'Only the names along the path could be read. The drive is not stored.' });
    if (work) rows.push({ label: 'Starts in', value: work, mono: true });
    if (args) rows.push({ label: 'Arguments', value: args, mono: true });
    rows.push({ label: 'Type', value: typeLabel });
    if (name) rows.push({ label: 'Description', value: name });
    if (show === 3) rows.push({ label: 'Window', value: 'Maximized' });
    else if (show === 7) rows.push({ label: 'Window', value: 'Minimized' });
    const hk = hotkeyText(hot); if (hk) rows.push({ label: 'Hotkey', value: hk });
    if (known) rows.push({ label: 'Known folder', value: known });
    if (icon) rows.push({ label: 'Icon', value: icon, mono: true });
    if (fsize || wtime) {
        const bits = [];
        if (fsize) bits.push(fsize.toLocaleString() + ' bytes');
        if (wtime) bits.push(dateText(wtime));
        rows.push({ label: 'Original size/date', value: bits.join(', ') });
    }
    if (machine) rows.push({ label: 'Created on', value: machine });
    return { format: 'lnk', formatLabel: 'Windows shortcut (.lnk)', title: name || '', rows, target: pathTarget(target, tgtName, isFolder, !!idPath?.partial || via === 'env'), typeLabel, notes, size };
}

// ---------- text formats ----------
export function decodeText(b) {
    if (b[0] === 0xff && b[1] === 0xfe) return WIN_TEXT.decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) {
        const s = b.subarray(2), out = new Uint8Array(s.length - (s.length & 1));
        for (let i = 0; i + 1 < s.length; i += 2) { out[i] = s[i + 1]; out[i + 1] = s[i]; }
        return WIN_TEXT.decode(out);
    }
    const body = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
    try { return new TextDecoder('utf-8', { fatal: true }).decode(body); } catch { return CP949.decode(body); }
}
const unescapeDesktop = v => v.replace(/\\(s|n|t|r|\\)/g, (m, c) => ({ s: ' ', n: '\n', t: '\t', r: '\r', '\\': '\\' })[c]);
const stripFieldCodes = v => v.replace(/%%/g, '\u0001').replace(/%[fFuUdDnNickvm]/g, '').replace(/\u0001/g, '%').replace(/\s+/g, ' ').trim();
// First word of a command line (quoted or not) and the rest.
function splitCommand(cmd) {
    const s = cmd.trim();
    if (s[0] === '"') { const e = s.indexOf('"', 1); return e > 0 ? [s.slice(1, e), s.slice(e + 1).trim()] : [s.slice(1), '']; }
    const m = /^(\S+)\s*([\s\S]*)$/.exec(s);
    return m ? [m[1], m[2]] : ['', ''];
}
const webScheme = u => /^(https?|mailto):/i.test(u);
const fileUrlPath = u => { try { const p = decodeURIComponent(new URL(u).pathname); return /^\/[A-Za-z]:/.test(p) ? p.slice(1).replace(/\//g, '\\') : p; } catch { return ''; } };
// A link target as the viewer needs it: web (http, https, mailto), local (a path, opened only through the file picker),
// or text (any other scheme, shown but never opened).
export function linkTarget(raw, { fileOk = false } = {}) {
    const u = clean(raw);
    if (!u) return { kind: 'none' };
    if (webScheme(u)) { try { new URL(u); return { kind: 'web', url: u }; } catch { return { kind: 'text', value: u, reason: 'address' }; } }
    if (/^file:/i.test(u)) {
        const p = fileUrlPath(u);
        if (fileOk && p) return pathTarget(p, basename(p), false, false);
        return { kind: 'text', value: u, reason: 'scheme' };
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^[A-Za-z]:[\\/]/.test(u)) return { kind: 'text', value: u, reason: 'scheme' };
    if (/^([A-Za-z]:[\\/]|\/|\\\\)/.test(u)) return pathTarget(u, basename(u), false, false);
    return { kind: 'text', value: u, reason: 'address' };
}
export function pathTarget(path, name, isFolder, partial) {
    if (!path) return { kind: 'none' };
    return { kind: 'local', path, name: name || basename(path), isFolder: !!isFolder, partial: !!partial };
}
const linkWord = (t) => (t.kind === 'web' ? 'Web page' : t.kind === 'local' ? (t.isFolder ? 'Folder' : 'File') : 'Link');

function parseIni(text, ext) {
    const lines = text.split(/\r\n|\n|\r/).slice(0, MAX_LINES);
    let inSec = false, url = '', icon = '', found = false;
    for (const raw of lines) {
        const l = raw.trim();
        if (!l || l[0] === ';' || l[0] === '#') continue;
        if (l[0] === '[') { inSec = /^\[internetshortcut\]$/i.test(l); if (inSec) found = true; else if (found) break; continue; }
        if (!inSec) continue;
        const eq = l.indexOf('='); if (eq <= 0) continue;
        const k = l.slice(0, eq).trim().toLowerCase(), v = l.slice(eq + 1).trim();
        if (k === 'url' && !url) url = v; else if (k === 'iconfile' && !icon) icon = v;
    }
    if (!found) return null;
    const label = ext === 'website' ? 'Website shortcut (.website)' : 'Internet shortcut (.url)';
    const target = linkTarget(url, { fileOk: false });
    const rows = [{ label: 'Points to', value: clean(url) || 'Not stored in this shortcut', mono: true, target: true }];
    rows.push({ label: 'Type', value: target.kind === 'web' ? 'Web page' : target.kind === 'local' ? 'File' : 'Link' });
    if (icon) rows.push({ label: 'Icon', value: clean(icon), mono: true });
    return { format: 'url', formatLabel: label, rows, target, typeLabel: linkWord(target) };
}

function plistUrlXml(text) {
    const m = /<key>\s*URL\s*<\/key>\s*<string>([\s\S]{0,8192}?)<\/string>/i.exec(text);
    if (!m) return null;
    return m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
// Binary plist: find the "URL" key of the top dictionary (bounded, every offset checked).
function plistUrlBinary(b) {
    const n = b.length, R = reader(b);
    if (n < 40) throw new Bad();
    const be = (o, k) => { let v = 0; for (let i = 0; i < k; i++) v = v * 256 + b[o + i]; return v; };   // trailer integers are big-endian
    const off = be(n - 32 + 24, 8), osz = R.u8(n - 32 + 6), rsz = R.u8(n - 32 + 7), count = be(n - 32 + 8, 8), top = be(n - 32 + 16, 8);
    if (!osz || !rsz || osz > 8 || rsz > 8 || count > 100000 || count < 1 || off >= n) throw new Bad();
    const objAt = i => { R.need(off + i * osz, osz); let v = 0; for (let k = 0; k < osz; k++) v = v * 256 + b[off + i * osz + k]; return v; };
    const ref = (p, i) => { R.need(p + i * rsz, rsz); let v = 0; for (let k = 0; k < rsz; k++) v = v * 256 + b[p + i * rsz + k]; return v; };
    const readLen = (p, info) => {
        if (info !== 0xf) return { len: info, next: p };
        const m = R.u8(p), ln = 1 << (m & 0x0f); let v = 0; for (let k = 0; k < ln; k++) v = v * 256 + R.u8(p + 1 + k);
        return { len: v, next: p + 1 + ln };
    };
    const strAt = i => {
        if (i >= count) throw new Bad();
        const p = objAt(i), m = R.u8(p), type = m >> 4, info = m & 0x0f;
        if (type === 5) { const { len, next } = readLen(p + 1, info); return R.ansi(next, len); }
        if (type === 6) { const { len, next } = readLen(p + 1, info); if (len > 4096) throw new Bad(); R.need(next, len * 2); let s = ''; for (let k = 0; k < len; k++) s += String.fromCharCode((b[next + 2 * k] << 8) | b[next + 2 * k + 1]); return s; }
        return null;
    };
    if (top >= count) throw new Bad();
    const p = objAt(top), m = R.u8(p);
    if (m >> 4 !== 0xd) return null;
    const { len, next } = readLen(p + 1, m & 0x0f);
    if (len > 4096) throw new Bad();
    for (let k = 0; k < len; k++) {
        const key = strAt(ref(next, k));
        if (key === 'URL') { const v = strAt(ref(next + len * rsz, k)); if (v !== null) return v; }
    }
    return null;
}

function parsePlist(bytes, text, ext) {
    let url = null;
    if (bytes[0] === 0x62 && bytes[1] === 0x70 && bytes[2] === 0x6c) url = plistUrlBinary(bytes);
    else url = plistUrlXml(text);
    if (url === null) return null;
    const fileloc = ext === 'fileloc';
    const target = linkTarget(url, { fileOk: fileloc });
    const label = fileloc ? 'Mac file link (.fileloc)' : 'Mac web link (.webloc)';
    const rows = [{ label: 'Points to', value: clean(url) || 'Not stored in this shortcut', mono: true, target: true }];
    rows.push({ label: 'Type', value: target.kind === 'web' ? 'Web page' : target.kind === 'local' ? (target.isFolder ? 'Folder' : 'File') : 'Link' });
    return { format: fileloc ? 'fileloc' : 'webloc', formatLabel: label, rows, target, typeLabel: linkWord(target) };
}

function parseDesktop(text, ext, langs) {
    const lines = text.split(/\r\n|\n|\r/).slice(0, MAX_LINES);
    let inEntry = false, seen = false, count = 0, extraGroups = 0;
    const kv = new Map(), loc = new Map();
    for (const raw of lines) {
        const l = raw.trim();
        if (!l || l[0] === '#') continue;
        if (l[0] === '[') {
            if (l === '[Desktop Entry]') { inEntry = true; seen = true; continue; }
            if (inEntry) break;
            extraGroups++; continue;
        }
        if (!inEntry) continue;
        const eq = l.indexOf('='); if (eq <= 0) continue;
        const key = l.slice(0, eq).trim(), val = unescapeDesktop(l.slice(eq + 1).trim());
        if (++count > 5000) break;
        const br = key.indexOf('[');
        if (br > 0 && key.endsWith(']')) { const base = key.slice(0, br), lang = key.slice(br + 1, -1); if (!loc.has(base + '[' + lang + ']')) loc.set(base + '[' + lang + ']', val); }
        else if (!kv.has(key)) kv.set(key, val);
    }
    if (!seen) return null;
    const pick = base => { for (const l of langs) { const v = loc.get(base + '[' + l + ']'); if (v) return v; } return kv.get(base) || ''; };
    const type = (kv.get('Type') || '').trim();
    const title = clean(pick('Name')) || '';
    const execFull = kv.get('Exec') || '';
    const rows = [];
    let target = { kind: 'none' }, typeLabel = type === 'Directory' ? 'Folder' : type === 'Link' ? 'Link' : type === 'Application' ? 'Program' : 'Unknown';
    const notes = [];
    const isDir = ext === 'directory' || type === 'Directory';
    if (type === 'Link') {
        const u = kv.get('URL') || '';
        target = linkTarget(u, { fileOk: false });
        rows.push({ label: 'Points to', value: clean(u) || 'Not stored in this file', mono: true, target: true });
        typeLabel = linkWord(target);
    } else if (isDir) {
        rows.push({ label: 'Points to', value: 'Nothing (this file only sets how a folder looks)', target: false });
        typeLabel = 'Folder';
    } else {
        const [first, rest] = splitCommand(stripFieldCodes(execFull));
        const tryExec = clean(kv.get('TryExec') || '');
        const path = /^\//.test(first) ? first : /^\//.test(tryExec) ? tryExec : '';
        const shown = clean(first.replace(/^"|"$/g, '')) || clean(tryExec);
        rows.push({ label: 'Points to', value: shown || 'Not stored in this file', mono: true, target: true });
        if (rest && rest !== '') rows.push({ label: 'Arguments', value: clean(rest), mono: true });
        if (path) target = pathTarget(path, basename(path), false, false);
        else if (first) target = { kind: 'local', path: '', name: basename(first) || first, isFolder: false, partial: true, bare: true };
        typeLabel = 'Program';
    }
    const work = clean(kv.get('Path') || ''); if (work) rows.push({ label: 'Starts in', value: work, mono: true });
    const icon = clean(kv.get('Icon') || ''); if (icon) rows.push({ label: 'Icon', value: icon, mono: true });
    const cmt = clean(pick('Comment')); if (cmt) rows.push({ label: 'Description', value: cmt });
    const cats = clean(kv.get('Categories') || ''); if (cats) rows.push({ label: 'Categories', value: cats.replace(/;/g, ', ').replace(/,\s*$/, '') });
    if (kv.get('Terminal') === 'true') notes.push('This program runs in a terminal window.');
    if (kv.get('Hidden') === 'true') notes.push('This entry is marked as hidden.');
    if (extraGroups) notes.push('This file has more sections (actions). They are not shown.');
    return { format: isDir ? 'directory' : 'desktop', formatLabel: isDir ? 'Folder settings (.directory)' : 'Linux desktop shortcut (.desktop)', title, rows, target, typeLabel, notes, desktopType: type };
}

function parseLibrary(text, ext) {
    // The file's own name decides first; the root element decides for other names (library files also nest searchConnectorDescription).
    const isSearch = ext === 'searchconnector-ms' || (ext !== 'library-ms' && !/<libraryDescription[\s>]/i.test(text));
    const name = clean(((/<name>\s*([\s\S]{0,400}?)\s*<\/name>/i.exec(text) || [])[1] || '').replace(/&amp;/g, '&'));
    const urls = [];
    const re = /<url>\s*([\s\S]{0,2000}?)\s*<\/url>/gi;
    let m;
    while (urls.length < 16 && (m = re.exec(text))) { const u = clean(m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')); if (u) urls.push(u); }
    if (!/<(libraryDescription|searchConnectorDescription)/i.test(text)) return null;
    const rows = urls.map((u, i) => ({ label: urls.length > 1 ? 'Folder ' + (i + 1) : 'Points to', value: u, mono: true, target: i === 0 }));
    if (!rows.length) rows.push({ label: 'Points to', value: 'Not stored in this file', target: true });
    const first = urls.find(u => /^([A-Za-z]:[\\/]|\\\\)/.test(u));
    const target = first ? pathTarget(first, basename(first), true, false) : { kind: 'none' };
    const label = isSearch ? 'Windows search folder (.searchConnector-ms)' : 'Windows library (.library-ms)';
    return { format: isSearch ? 'search' : 'library', formatLabel: label, title: name && !name.startsWith('@') ? name : '', rows, target, typeLabel: 'Folder', notes: urls.length > 1 ? [urls.length + ' folders are linked. The first one is opened.'] : [] };
}

// ---------- entry point ----------
// bytes: the first CAP bytes of the file; opts: { name, size, langs (e.g. ['ko_KR','ko']) }.
// Returns { ok: true, format, formatLabel, title, rows, target, typeLabel, notes, truncated } or { ok: false, message }.
export function parseShortcut(bytes, { name = '', size = bytes.length, langs = [] } = {}) {
    const ext = extOfName(name), truncated = size > bytes.length;
    const bad = (message) => ({ ok: false, message, truncated, ext });
    let r = null;
    try {
        if (isLnk(bytes)) {
            r = parseLnk(bytes, size);
        } else if (bytes.length >= 8 && bytes[0] === 0x62 && bytes[1] === 0x70 && bytes[2] === 0x6c && bytes[3] === 0x69) {
            r = parsePlist(bytes, '', ext);
        } else {
            const text = decodeText(bytes);
            const head = text.slice(0, 4096);
            if (/<(libraryDescription|searchConnectorDescription)[\s>]/i.test(head) || /<(libraryDescription|searchConnectorDescription)[\s>]/i.test(text)) r = parseLibrary(text, ext);
            else if (/<plist[\s>]/i.test(head)) r = parsePlist(bytes, text, ext);
            else if (/\[Desktop Entry\]/.test(head)) r = parseDesktop(text, ext, langs);
            else if (/\[InternetShortcut\]/i.test(head)) r = parseIni(text, ext);
        }
    } catch (e) {
        r = null;
    }
    if (!r) {
        if (isLnk(bytes)) return bad('This shortcut is damaged or cut short, so its contents cannot be read.');
        return bad('This file does not look like a shortcut, or it is damaged.');
    }
    const notes = [...(r.notes || [])];
    if (truncated) notes.unshift('This is a large file. Only its first 1 MB was read.');
    if (r.format === 'lnk' && r.target.kind === 'none') notes.push('The target of this shortcut is not stored.');
    const shortTitle = s => (s.length > MAX_TITLE ? s.slice(0, MAX_TITLE) + ' …' : s);
    return { ok: true, ...r, title: shortTitle(clean(r.title || '')) || stemOf(name), notes, truncated, ext };
}
export { linkWord };
