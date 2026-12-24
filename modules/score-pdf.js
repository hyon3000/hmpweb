/* HMP app module "./score-pdf.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./score-pdf.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scorePDF = scorePDF;
exports.scorePDFLayout = scorePDFLayout;
const score_pages_js_1 = require("./score-pages.js");
// Write a standard image-based PDF on A4 portrait paper (595.28 x 841.89 pt) from already prepared score pages.
// The source pages are 4-measure systems with every staff stacked. They are re-cut into printed lines of n measures, every line
// is scaled uniformly to the printable width, empty vertical space inside each line is trimmed, and lines are stacked on the page
// until the next one does not fit. Pixels are copied one to one; nothing is stretched.
const enc = new TextEncoder();
const MM = 72 / 25.4, A4W = 595.28, A4H = 841.89, MARGIN = 15 * MM;
const TITLE_H = 28, GAP_MIN = 8, GAP_MAX = 36;
// Print measure width in layout pixels (the screen uses 560, which is far wider than printed music needs), minimum staff space
// (the staff space is 10 layout pixels), target resolution, and vertical trimming (blank runs shrink to CAP_IN, or to CAP_STAFF
// where they separate two staff rows).
const EXPORT_W = 300, STAFF_MIN = 1.3 * MM, TARGET_PPI = 260, CAP_IN = 10, CAP_STAFF = 30, PAD = 2;
const LEFT = score_pages_js_1.L - 1, RIGHT = 3;
const lineWidth = (n, mw) => LEFT + n * mw + RIGHT;
// Decide how many measures one printed line holds and how the pages should be rendered for the PDF.
// info: { pages: source page count, sourceHeight: source page height in layout pixels, onScreen: use the on-screen pages as they are }
function scorePDFLayout(plan, info = {}) {
    const printW = A4W - 2 * MARGIN, printH = A4H - 2 * MARGIN, first = printH - TITLE_H, mw = info.onScreen ? score_pages_js_1.W : EXPORT_W;
    let n = 1;
    for (let c = 2; c <= 4; c++)
        if (printW / lineWidth(c, mw) * 10 >= STAFF_MIN)
            n = c;
    let scale = 1;
    if (!info.onScreen) {
        scale = Math.ceil(Math.max(1, TARGET_PPI * printW / 72 / lineWidth(n, mw)) * 4) / 4;
        if (info.pages > 600)
            scale = 1;
        while (scale > 1 && (info.sourceHeight || 0) * scale > 12000)
            scale -= .25;
    }
    return { n, k: printW / lineWidth(n, mw), scale: Math.max(1, scale), measureWidth: mw, printW, printH, first };
}
// 8-bit grey image data: lossless (flate with PNG "up" prediction); falls back to JPEG without CompressionStream.
async function encodeGrey(grey, w, h) {
    if (typeof CompressionStream === 'function') {
        const raw = new Uint8Array((w + 1) * h);
        for (let y = 0, p = 0, o = 0; y < h; y++) {
            raw[o++] = 2;
            for (let x = 0; x < w; x++, p++)
                raw[o++] = (grey[p] - (y ? grey[p - w] : 0)) & 255;
        }
        const bytes = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
        return { w, h, bytes, dict: `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns ${w} >>` };
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false }), data = ctx.createImageData(w, h);
    for (let i = 0, p = 0; i < grey.length; i++, p += 4)
        data.data[p] = data.data[p + 1] = data.data[p + 2] = grey[i], data.data[p + 3] = 255;
    ctx.putImageData(data, 0, 0);
    const jpeg = await new Promise((ok, bad) => canvas.toBlob(b => b ? ok(b) : bad(Error('PDF image encoding failed')), 'image/jpeg', .95));
    canvas.width = canvas.height = 1;
    return { w, h, bytes: new Uint8Array(await jpeg.arrayBuffer()), dict: '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode' };
}
function canvasGrey(canvas) {
    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, grey = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0, p = 0; i < grey.length; i++, p += 4)
        grey[i] = (rgba[p] * 77 + rgba[p + 1] * 151 + rgba[p + 2] * 28) >> 8;
    return grey;
}
// Vertical trimming: pixel rows without ink (the full-height measure bar lines, columns bars[], are ignored) form blank runs.
// Interior runs longer than capIn shrink to capIn (capStaff if the run contains a staff row boundary, bounds[]); the blank space
// above the first and below the last ink shrinks to pad.
// kept[y] is the number of rows kept above original row y, which maps original row positions to the trimmed image.
function trimGrey(grey, w, h, bars, halfBar, capIn, capStaff, pad, bounds) {
    const skip = new Uint8Array(w), ink = new Uint8Array(h);
    for (const x of bars)
        for (let i = Math.max(0, x - halfBar); i <= Math.min(w - 1, x + halfBar); i++)
            skip[i] = 1;
    for (let y = 0; y < h; y++)
        for (let x = 0, p = y * w; x < w; x++)
            if (!skip[x] && grey[p + x] < 250) {
                ink[y] = 1;
                break;
            }
    const keep = new Uint8Array(h), kept = new Int32Array(h + 1);
    for (let y = 0; y < h;) {
        if (ink[y]) {
            keep[y++] = 1;
            continue;
        }
        let e = y;
        while (e < h && !ink[e])
            e++;
        const len = e - y, k = Math.min(len, y === 0 ? pad : e === h ? pad : bounds.some(b => b >= y && b <= e) ? capStaff : capIn);
        if (y === 0)
            keep.fill(1, e - k, e);
        else if (e === h)
            keep.fill(1, y, y + k);
        else {
            const a = Math.ceil(k / 2);
            keep.fill(1, y, y + a);
            keep.fill(1, e - (k - a), e);
        }
        y = e;
    }
    let rows = 0;
    for (let y = 0; y < h; y++) {
        kept[y] = rows;
        rows += keep[y];
    }
    kept[h] = rows;
    const out = new Uint8Array(rows * w);
    for (let y = 0, o = 0; y < h; y++)
        if (keep[y]) {
            out.set(grey.subarray(y * w, (y + 1) * w), o);
            o += w;
        }
    return { out, h: rows, kept };
}
const hex16 = s => { let h = 'FEFF'; for (let i = 0; i < s.length; i++)
    h += s.charCodeAt(i).toString(16).padStart(4, '0'); return h; };
// Helvetica digit widths are 556/1000 em, "/" and space 278.
const digitsWidth = (s, size) => [...s].reduce((a, c) => a + (c === ' ' || c === '/' ? 278 : 556), 0) * size / 1000;
async function scorePDF(pages, progress = () => { }, plan = null, opts = {}) {
    if (!pages?.length)
        throw Error('No prepared score.');
    if (!plan?.height)
        throw Error('No prepared score layout.');
    const lay = opts.layout || scorePDFLayout(plan, { pages: pages.length, onScreen: true }), { n, k: baseK, printW, printH, first, measureWidth: MW } = lay;
    const title = String(opts.title ?? '').trim(), { L } = score_pages_js_1, SW = L + 4 * MW + 12;
    // measure -> page; each page holds 4 measures except possibly the last
    const pageOf = [], pageStart = [];
    pages.forEach((p, j) => { pageStart.push(pageOf.length); for (let i = 0, c = p.measures?.length || 4; i < c; i++)
        pageOf.push(j); });
    const total = pageOf.length;
    // Rows of the layer plan partition the area under the header; they are split between pages only if one trimmed line is taller than a page.
    const rows = plan.rows || [], R = rows.length, hdr = plan.header;
    const rs = rows.map(r => Math.min(...r.layers.map(l => l.dest)));
    const chunks8 = [], offsets = [0], kids = [];
    let size = 0, nextId = 5;
    const push = v => { const b = typeof v === 'string' ? enc.encode(v) : v; chunks8.push(b); size += b.byteLength; };
    const obj = (id, body) => { offsets[id] = size; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };
    const imageObj = (id, im) => obj(id, () => { push(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} ${im.dict} /Interpolate true /Length ${im.bytes.length} >>\nstream\n`); push(im.bytes); push('\nendstream'); });
    push('%PDF-1.4\n%HMP\n');
    obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(3, () => push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    obj(4, () => push(`<< /Title <${hex16(title || 'Score')}> /Producer (HMP Web) >>`));
    // source page images, two kept
    const cache = new Map();
    const getImage = async j => {
        let im = cache.get(j);
        if (!im) {
            im = new Image();
            im.src = pages[j].url;
            await im.decode();
            cache.set(j, im);
            if (cache.size > 2)
                cache.delete(cache.keys().next().value);
        }
        else {
            cache.delete(j);
            cache.set(j, im);
        }
        return im;
    };
    const layerCache = new Map();
    const getLayers = async j => {
        let m = layerCache.get(j);
        if (!m) {
            m = new Map();
            await Promise.all((pages[j].layers || []).map(async l => { const im = new Image(); im.src = l.url; await im.decode(); m.set(l.i, { img: im, above: l.above }); }));
            layerCache.set(j, m);
            if (layerCache.size > 2)
                layerCache.delete(layerCache.keys().next().value);
        }
        return m;
    };
    // One printed line (measures m0..m1-1) as trimmed grey images; normally one, several only if the staff rows had to be split.
    async function renderLine(m0, m1) {
        // Pieces: the clef/label column, then runs of measures taken from the same page.
        const pieces = [{ j: pageOf[m0], x0: 0, x1: LEFT, column: true }];
        for (let m = m0; m < m1;) {
            const j = pageOf[m];
            let e = m;
            while (e < m1 && pageOf[e] === j)
                e++;
            pieces.push({ j, x0: LEFT + (m - pageStart[j]) * MW, x1: LEFT + (e - pageStart[j]) * MW + (e === m1 ? RIGHT : 0) });
            m = e;
        }
        const img0 = await getImage(pieces[0].j), ss = img0.naturalWidth / SW, px = v => Math.round(v * ss);
        let cw = 0;
        for (const p of pieces) {
            p.sx = px(p.x0);
            p.sw = px(p.x1) - p.sx;
            p.dx = cw;
            cw += p.sw;
        }
        const ch = Math.ceil(plan.height * ss), canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, cw, ch);
        for (const p of pieces) {
            const img = await getImage(p.j);
            ctx.globalCompositeOperation = 'source-over';
            ctx.drawImage(img, p.sx, px(plan.headerStart), p.sw, px(hdr), p.dx, 0, p.sw, px(hdr));
            ctx.globalCompositeOperation = 'multiply';
            const skip = p.column ? px(44) : 0, lm = await getLayers(p.j);
            for (const row of rows)
                for (const l of row.layers) {
                    const L = lm.get(l.i);   // each staff is its own image: placed by its top line, never cropped from a shared page
                    if (L && p.sw > skip && L.img.naturalHeight > 0)
                        ctx.drawImage(L.img, p.sx + skip, 0, p.sw - skip, L.img.naturalHeight, p.dx + skip, px(row.anchor - L.above), p.sw - skip, L.img.naturalHeight);
                }
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#171717';
        for (let j = 0; j <= m1 - m0; j++)   // bar lines run through the whole system
            ctx.fillRect(px(L + j * MW) - Math.floor(ss / 2), px(65 - plan.headerStart), Math.max(1, Math.round(ss)), px(plan.height - 18 - 65 + plan.headerStart));
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#111';
        ctx.font = `${12 * ss}px Arial`;
        for (const row of rows) {
            ctx.fillText('G' + row.group, px(4), px(row.anchor + 5));
            ctx.fillText(row.clef === 'treble' ? 'Treble' : row.clef === 'bass' ? 'Bass' : 'Drums', px(4), px(row.anchor + 22));
        }
        const grey = canvasGrey(canvas);
        canvas.width = canvas.height = 1;
        const bars = [];
        for (let j = 0; j <= m1 - m0; j++)
            bars.push(px(L + j * MW));
        const t = trimGrey(grey, cw, ch, bars, Math.ceil(3 * ss), Math.round(CAP_IN * ss), Math.round(CAP_STAFF * ss), Math.round(PAD * ss), rs.slice(1).map(px));
        const slices = [];
        if (t.h / ss * baseK <= first || R < 2)
            slices.push({ grey: t.out, h: t.h });
        else {
            // Header rows repeated on every continuation; cut at the start of a staff row.
            const hh = t.kept[px(hdr)], at = rs.map(y => t.kept[px(y)]).concat(t.h), fits = (a, b) => (hh + at[b] - at[a]) / ss * baseK <= first;
            for (let a = 0; a < R;) {
                let b = a + 1;
                while (b < R && fits(a, b + 1))
                    b++;
                const g = new Uint8Array((hh + at[b] - at[a]) * cw);
                g.set(t.out.subarray(0, hh * cw));
                g.set(t.out.subarray(at[a] * cw, at[b] * cw), hh * cw);
                slices.push({ grey: a === 0 ? t.out.subarray(0, at[b] * cw) : g, h: hh + at[b] - at[a] });
                a = b;
            }
        }
        const result = [];
        for (const s of slices) {
            const k = Math.min(baseK, first / (s.h / ss)), im = await encodeGrey(s.grey, cw, s.h), id = nextId++;
            imageObj(id, im);
            result.push({ id, wPt: cw / ss * k, hPt: s.h / ss * k });
        }
        return result;
    }
    async function titleImage() {
        const r = 300 / 72, wPt = printW, hPt = TITLE_H - 6, canvas = document.createElement('canvas');
        canvas.width = Math.round(wPt * r);
        canvas.height = Math.round(hPt * r);
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#111';
        ctx.textBaseline = 'alphabetic';
        let size = 15, text = title || 'Score';
        const font = s => `bold ${s * r}px sans-serif`;
        ctx.font = font(size);
        while (size > 9 && ctx.measureText(text).width > canvas.width) {
            size -= .5;
            ctx.font = font(size);
        }
        while (text.length > 1 && ctx.measureText(text).width > canvas.width)
            text = text.slice(0, -2) + '…';
        ctx.fillText(text, 0, 15 * r);
        ctx.fillStyle = '#777';
        ctx.fillRect(0, (hPt - 1) * r, canvas.width, r * .6);
        const im = await encodeGrey(canvasGrey(canvas), canvas.width, canvas.height);
        canvas.width = canvas.height = 1;
        return { im, wPt, hPt };
    }
    // Render every line first (their trimmed heights decide the page breaks).
    const items = [], lines = Math.ceil(total / n);
    for (let m = 0, i = 0; m < total; m += n, i++) {
        items.push(...await renderLine(m, Math.min(total, m + n)));
        progress((i + 1) / lines * .97);
    }
    // Greedy page filling: a new page starts when the next line does not fit.
    const sheets = [];
    let cur = null;
    for (const it of items) {
        if (!cur || cur.items.length && cur.used + GAP_MIN + it.hPt > cur.avail) {
            cur = { items: [], used: 0, avail: sheets.length ? printH : first };
            sheets.push(cur);
        }
        cur.used += (cur.items.length ? GAP_MIN : 0) + it.hPt;
        cur.items.push(it);
    }
    let prevGap = Infinity;
    for (let pi = 0; pi < sheets.length; pi++) {
        const sh = sheets[pi], pageId = nextId++, contentId = nextId++, xobjects = [];
        let cmd = 'q\n', top = A4H - MARGIN;
        if (pi === 0) {
            const t = await titleImage(), id = nextId++;
            imageObj(id, t.im);
            xobjects.push(`/T ${id} 0 R`);
            cmd += `q ${t.wPt.toFixed(3)} 0 0 ${t.hPt.toFixed(3)} ${MARGIN.toFixed(3)} ${(top - t.hPt).toFixed(3)} cm /T Do Q\n`;
            top -= TITLE_H;
        }
        // Lines are spread evenly over the page (gap between GAP_MIN and GAP_MAX); the last page never spreads wider than the one before.
        const c = sh.items.length, sumH = sh.items.reduce((a, it) => a + it.hPt, 0);
        let gap = c > 1 ? Math.max(GAP_MIN, Math.min(GAP_MAX, (sh.avail - sumH) / (c - 1))) : 0;
        if (pi === sheets.length - 1 && pi > 0)
            gap = Math.min(gap, prevGap);
        if (c > 1)
            prevGap = gap;
        let y = top;
        for (let i = 0; i < c; i++) {
            const it = sh.items[i];
            xobjects.push(`/Im${i} ${it.id} 0 R`);
            cmd += `q ${it.wPt.toFixed(3)} 0 0 ${it.hPt.toFixed(3)} ${MARGIN.toFixed(3)} ${(y - it.hPt).toFixed(3)} cm /Im${i} Do Q\n`;
            y -= it.hPt + gap;
        }
        const label = `${pi + 1} / ${sheets.length}`;
        cmd += `BT /F1 8 Tf 0.4 g ${((A4W - digitsWidth(label, 8)) / 2).toFixed(3)} ${(MARGIN / 2 - 2).toFixed(3)} Td (${label}) Tj ET\nQ\n`;
        obj(contentId, () => push(`<< /Length ${enc.encode(cmd).length} >>\nstream\n${cmd}endstream`));
        kids.push(`${pageId} 0 R`);
        obj(pageId, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4W} ${A4H}] /Resources << /XObject << ${xobjects.join(' ')} >> /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`));
    }
    obj(2, () => push(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`));
    const xref = size;
    push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (let i = 1; i < offsets.length; i++)
        push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    progress(1);
    return new Blob(chunks8, { type: 'application/pdf' });
}
};
