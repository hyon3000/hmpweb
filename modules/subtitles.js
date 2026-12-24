/* HMP app module "./subtitles.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./subtitles.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mediaStem = exports.isSubtitleFile = void 0;
exports.decodeSubtitle = decodeSubtitle;
exports.parseSubtitle = parseSubtitle;
exports.readSubtitle = readSubtitle;
exports.subtitleAt = subtitleAt;
// Subtitle text is never inserted as HTML. Times are in original media seconds.
const isSubtitleFile = f => /\.(lrc|smi|sami|srt|vtt|ass|ssa)$/i.test(f.name);
exports.isSubtitleFile = isSubtitleFile;
const mediaStem = name => name.replace(/\.[^.]+$/, '').normalize('NFC').toLowerCase();
exports.mediaStem = mediaStem;
function decodeSubtitle(buffer) { const a = new Uint8Array(buffer); if (a[0] === 255 && a[1] === 254)
    return new TextDecoder('utf-16le').decode(a); if (a[0] === 254 && a[1] === 255)
    return new TextDecoder('utf-16be').decode(a); try {
    return new TextDecoder('utf-8', { fatal: true }).decode(a);
}
catch {
    return new TextDecoder('euc-kr').decode(a);
} }
const clean = s => s.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(?:#(x[0-9a-f]+|\d+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_, n, k) => { if (n) {
    const v = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : +n;
    return v > 0 && v <= 0x10ffff ? String.fromCodePoint(v) : '';
} return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[k.toLowerCase()]; }).trim();
function clock(s) { const parts = s.trim().replace(',', '.').split(':').map(Number); return parts.reduce((a, b) => a * 60 + b, 0); }
function parseSubtitle(text, name) {
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const ext = name.split('.').pop().toLowerCase(), rows = [];
    if (ext === 'lrc') {
        const off = +(text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] || 0) / 1000;
        for (const l of text.split('\n')) {
            const tags = [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
            const value = l.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
            for (const [, m, s] of tags)
                rows.push({ time: Math.max(0, +m * 60 + +s + off), text: value });
        }
    }
    else if (ext === 'smi' || ext === 'sami') {
        const tags = [...text.matchAll(/<sync\b[^>]*?\bstart\s*=\s*["']?(\d+)[^>]*>/gi)];
        for (let i = 0; i < tags.length; i++) {
            const m = tags[i], end = tags[i + 1]?.index ?? text.length;
            let body = text.slice(m.index + m[0].length, end).replace(/<!--[\s\S]*?-->/g, '').replace(/<\/body>[\s\S]*/i, '');
            rows.push({ time: +m[1] / 1000, text: clean(body.replace(/\n/g, ' ').replace(/<p\b[^>]*>/gi, '\n')) });
        }
    }
    else if (ext === 'ass' || ext === 'ssa') {
        let fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
        let events = false;
        for (const line of text.split('\n')) {
            if (/^\s*\[/.test(line))
                events = /^\s*\[events\]/i.test(line);
            if (!events)
                continue;
            if (/^\s*format:/i.test(line))
                fields = line.split(':').slice(1).join(':').split(',').map(s => s.trim().toLowerCase());
            if (/^\s*dialogue:/i.test(line)) {
                let vals = line.replace(/^\s*dialogue:\s*/i, '').split(',');
                vals = [...vals.slice(0, fields.length - 1), vals.slice(fields.length - 1).join(',')];
                rows.push({ time: clock(vals[fields.indexOf('start')] || ''), end: clock(vals[fields.indexOf('end')] || ''), text: clean((vals[fields.indexOf('text')] || '').replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')) });
            }
        }
    }
    else {
        for (const block of text.split(/\n\s*\n/)) {
            const lines = block.split('\n'), i = lines.findIndex(l => /-->/.test(l));
            if (i < 0)
                continue;
            const m = lines[i].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
            if (m)
                rows.push({ time: clock(m[1]), end: clock(m[2]), text: clean(lines.slice(i + 1).join('\n')) });
        }
    }
    return rows.filter(r => Number.isFinite(r.time) && r.time >= 0 && (r.end === undefined || Number.isFinite(r.end) && r.end >= r.time)).sort((a, b) => a.time - b.time);
}
async function readSubtitle(file) { return parseSubtitle(decodeSubtitle(await file.arrayBuffer()), file.name); }
function subtitleAt(rows, t) { let lo = 0, hi = rows.length; while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (rows[m].time <= t)
        lo = m + 1;
    else
        hi = m;
} if (!lo)
    return ''; const last = rows[lo - 1]; if (last.end === undefined)
    return last.text; const out = []; for (let i = lo - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.end !== undefined && t < r.end && r.text)
        out.unshift(r.text);
} return out.join('\n'); }

};
