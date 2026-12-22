/* HMP app module "./metadata.js" - moved out of index_dev.html unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./metadata.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readMetadata = readMetadata;
const utf8 = new TextDecoder(), latin = new TextDecoder('windows-1252');
const fields = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', GENRE: 'genre', DATE: 'year', YEAR: 'year', TRACKNUMBER: 'track', TIT2: 'title', TPE1: 'artist', TALB: 'album', TCON: 'genre', TDRC: 'year', TYER: 'year', TRCK: 'track', INAM: 'title', IART: 'artist', IPRD: 'album', IGNR: 'genre', ICRD: 'year', TRK: 'track', TT2: 'title', TP1: 'artist', TAL: 'album', TCO: 'genre', TYE: 'year' };
const str = (a, p, n) => latin.decode(a.subarray(p, p + n));
const syn = (a, p) => ((a[p] & 127) << 21) | ((a[p + 1] & 127) << 14) | ((a[p + 2] & 127) << 7) | (a[p + 3] & 127);
function decode(a, e = 3) { try {
    return new TextDecoder(e === 0 ? 'windows-1252' : e === 1 ? 'utf-16' : e === 2 ? 'utf-16be' : 'utf-8').decode(a).replace(/^\uFEFF|\0+$/g, '').replace(/\0/g, ' / ').trim();
}
catch {
    return '';
} }
function set(m, key, v) { if (fields[key] && v && !m[fields[key]])
    m[fields[key]] = v; }
function picture(m, a, mime, type) { if ((!m.cover || (type === 3 && m.coverType !== 3)) && a.length && a.length < 16 * 1024 * 1024 && /^image\/(jpeg|png|webp|gif|bmp)$/i.test(mime))
    { m.cover = new Blob([a], { type: mime }); m.coverType = type; } }
function id3(m, a) { const v = a[3], d = new DataView(a.buffer, a.byteOffset, a.byteLength), end = Math.min(a.length, 10 + syn(a, 6)); let p = 10; if (a[5] & 0x40) {
    if (v === 3 && p + 4 <= end)
        p += 4 + d.getUint32(p);
    else if (v === 4 && p + 4 <= end)
        p += syn(a, p);
    else
        return;
} while (p + (v === 2 ? 6 : 10) <= end) {
    const id = str(a, p, v === 2 ? 3 : 4), n = v === 2 ? (a[p + 3] << 16) | (a[p + 4] << 8) | a[p + 5] : v === 4 ? syn(a, p + 4) : d.getUint32(p + 4);
    p += v === 2 ? 6 : 10;
    if (!n || p + n > end || !/^[A-Z0-9]+$/.test(id))
        break;
    let b = a.subarray(p, p + n);
    p += n;
    if (a[5] & 128)
        b = Uint8Array.from(b.filter((x, i) => !(x === 0 && i && b[i - 1] === 255)));
    if (id[0] === 'T' && b.length > 1)
        set(m, id, decode(b.subarray(1), b[0]));
    else if (id === 'APIC' || id === 'PIC') {
        const e = b[0];
        let q = 1, mime;
        if (id === 'PIC') {
            mime = 'image/' + (str(b, 1, 3) === 'PNG' ? 'png' : 'jpeg');
            q = 4;
        }
        else {
            while (q < b.length && b[q])
                q++;
            mime = str(b, 1, q - 1);
            q++;
        }
        const ptype = b[q];
        q++;
        if (e === 1 || e === 2) {
            while (q + 1 < b.length && (b[q] || b[q + 1]))
                q += 2;
            q += 2;
        }
        else {
            while (q < b.length && b[q])
                q++;
            q++;
        }
        picture(m, b.subarray(q), mime, ptype);
    }
} }
function vorbis(m, b) { const d = new DataView(b.buffer, b.byteOffset, b.byteLength); let p = 0; const read = () => { if (p + 4 > b.length)
    throw Error('Invalid tag'); const n = d.getUint32(p, true); p += 4; return n; }; const vendor = read(); p += vendor; const n = read(); for (let i = 0; i < Math.min(n, 10000); i++) {
    const l = read();
    if (p + l > b.length)
        break;
    const s = utf8.decode(b.subarray(p, p + l));
    p += l;
    const k = s.indexOf('=');
    if (k > 0)
        set(m, s.slice(0, k).toUpperCase(), s.slice(k + 1));
} }
function flac(m, a) { const d = new DataView(a.buffer, a.byteOffset, a.byteLength); let p = 4; while (p + 4 <= a.length) {
    const kind = a[p] & 127, last = a[p] & 128, n = (a[p + 1] << 16) | (a[p + 2] << 8) | a[p + 3];
    p += 4;
    if (p + n > a.length)
        break;
    const b = a.subarray(p, p + n);
    if (kind === 4)
        vorbis(m, b);
    if (kind === 6 && n >= 32) {
        const ptype = d.getUint32(p);
        let j = p + 4;
        const ml = d.getUint32(j);
        j += 4;
        const mime = str(a, j, ml);
        j += ml;
        if (j + 4 <= p + n) {
            const dl = d.getUint32(j);
            j += 4 + dl + 16;
            if (j + 4 <= p + n) {
                const len = d.getUint32(j);
                picture(m, a.subarray(j + 4, Math.min(p + n, j + 4 + len)), mime, ptype);
            }
        }
    }
    p += n;
    if (last)
        break;
} }
function riff(m, a) { const d = new DataView(a.buffer, a.byteOffset, a.byteLength); for (let p = 12; p + 8 <= a.length;) {
    const id = str(a, p, 4), n = d.getUint32(p + 4, true);
    if (id === 'LIST' && str(a, p + 8, 4) === 'INFO') {
        for (let q = p + 12; q + 8 <= Math.min(a.length, p + 8 + n);) {
            const l = d.getUint32(q + 4, true);
            set(m, str(a, q, 4), decode(a.subarray(q + 8, q + 8 + l), 0));
            q += 8 + l + (l & 1);
        }
    }
    p += 8 + n + (n & 1);
} }
function mp4(m, a) { const d = new DataView(a.buffer, a.byteOffset, a.byteLength), names = { '©nam': 'title', '©ART': 'artist', '©alb': 'album', '©gen': 'genre', '©day': 'year', 'aART': 'artist' }; function walk(start, end, depth) { if (depth > 8)
    return; for (let p = start; p + 8 <= end;) {
    let n = d.getUint32(p), id = str(a, p + 4, 4), h = 8;
    if (n === 1 && p + 16 <= end) {
        n = Number(d.getBigUint64(p + 8));
        h = 16;
    }
    if (n === 0)
        n = end - p;
    if (n < h || p + n > end)
        break;
    const q = p + h;
    if (['moov', 'udta', 'ilst'].includes(id))
        walk(q, p + n, depth + 1);
    else if (id === 'meta')
        walk(q + 4, p + n, depth + 1);
    else if (names[id] || id === 'covr' || id === 'trkn') {
        for (let j = q; j + 16 <= p + n;) {
            const l = d.getUint32(j);
            if (l < 16 || j + l > p + n)
                break;
            if (str(a, j + 4, 4) === 'data') {
                const type = d.getUint32(j + 8) & 0xffffff, b = a.subarray(j + 16, j + l);
                if (id === 'covr')
                    picture(m, b, type === 14 ? 'image/png' : 'image/jpeg');
                else if (id === 'trkn' && b.length >= 4)
                    m.track = String((b[2] << 8) | b[3]);
                else if (names[id] && !m[names[id]])
                    m[names[id]] = decode(b, 3);
            }
            j += l;
        }
    }
    p += n;
} } walk(0, a.length, 0); }
async function readMetadata(file) { const m = {}; try {
    const a = new Uint8Array(await file.slice(0, Math.min(file.size, 16 * 1024 * 1024)).arrayBuffer());
    if (str(a, 0, 3) === 'ID3')
        id3(m, a);
    else if (str(a, 0, 4) === 'fLaC')
        flac(m, a);
    else if (str(a, 0, 4) === 'RIFF')
        riff(m, a);
    else if (str(a, 4, 4) === 'ftyp') {
        mp4(m, a);
        if (!m.title && file.size > a.length) {
            const tail = new Uint8Array(await file.slice(-Math.min(file.size, 16 * 1024 * 1024)).arrayBuffer());
            for (let i = 4; i + 4 < tail.length; i++)
                if (tail[i] === 109 && str(tail, i, 4) === 'moov') {
                    const n = new DataView(tail.buffer).getUint32(i - 4);
                    if (n >= 8 && i - 4 + n <= tail.length) {
                        mp4(m, tail.subarray(i - 4, i - 4 + n));
                        break;
                    }
                }
        }
    }
    else if (str(a, 0, 4) === 'OggS') {
        for (let i = 0; i + 8 < a.length && i < 1024 * 1024; i++) {
            if (str(a, i, 8) === 'OpusTags') {
                vorbis(m, a.subarray(i + 8));
                break;
            }
            if (a[i] === 3 && str(a, i + 1, 6) === 'vorbis') {
                vorbis(m, a.subarray(i + 7));
                break;
            }
        }
    }
    if (file.size >= 128 && !m.title) {
        const b = new Uint8Array(await file.slice(-128).arrayBuffer());
        if (str(b, 0, 3) === 'TAG') {
            for (const [k, p, n] of [['TIT2', 3, 30], ['TPE1', 33, 30], ['TALB', 63, 30], ['TYER', 93, 4]])
                set(m, k, decode(b.subarray(p, p + n), 0));
        }
    }
}
catch { } return m; }

};
