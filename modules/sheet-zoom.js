/* HMP app module "./sheet-zoom.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./sheet-zoom.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_ZOOM = exports.MIN_ZOOM = void 0;
exports.wheelZoom = wheelZoom;
exports.scoreWindow = scoreWindow;
const score_pages_js_1 = require("./score-pages.js");
exports.MIN_ZOOM = .2, exports.MAX_ZOOM = score_pages_js_1.WIDTH / (score_pages_js_1.L + score_pages_js_1.W + 12);
function wheelZoom(zoom, delta) { return Math.max(exports.MIN_ZOOM, Math.min(exports.MAX_ZOOM, zoom * Math.exp(-Math.max(-240, Math.min(240, delta)) * .0025))); }
function scoreWindow(pages, time, width, zoom = 1, timeline = null) { if (!pages?.length || width <= 0)
    return null; const total = (pages.length - 1) * 4 + pages.at(-1).measures.length; if (!total)
    return null; const scale = width / score_pages_js_1.WIDTH * Math.max(exports.MIN_ZOOM, Math.min(exports.MAX_ZOOM, zoom)); const capacity = Math.max(1, Math.floor((width / scale - score_pages_js_1.L - 12 + 1e-7) / score_pages_js_1.W)); let pi, local, headX; if (timeline?.length) {
    let lo = 0, hi = timeline.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (time >= timeline[mid].end)
            lo = mid + 1;
        else
            hi = mid;
    }
    const t = timeline[lo];
    pi = Math.floor(t.display / 4);
    local = t.display % 4;
    const canonical = pages[pi].measures[local];
    headX = (0, score_pages_js_1.playheadX)({ measures: [{ ...canonical, start: t.start, end: t.end, clock: t.clock, units: t.units }] }, time) + local * score_pages_js_1.W;
}
else {
    pi = (0, score_pages_js_1.pageAt)(pages, time);
    const page = pages[pi];
    local = page.measures.findIndex(m => time < m.end);
    if (local < 0)
        local = page.measures.length - 1;
    headX = (0, score_pages_js_1.playheadX)(page, time);
} const index = pi * 4 + local, start = Math.floor(index / capacity) * capacity, count = Math.min(capacity, total - start); const pieces = []; for (let i = start; i < start + count;) {
    const pageIndex = Math.floor(i / 4), first = i % 4, n = Math.min(4 - first, start + count - i);
    pieces.push({ pageIndex, sourceX: score_pages_js_1.L + first * score_pages_js_1.W, left: score_pages_js_1.L + (i - start) * score_pages_js_1.W, width: n * score_pages_js_1.W });
    i += n;
} return { start, count, capacity, scale, pieces, head: (score_pages_js_1.L + (index - start) * score_pages_js_1.W + headX - score_pages_js_1.L - local * score_pages_js_1.W) * scale, width: (score_pages_js_1.L + count * score_pages_js_1.W + 12) * scale, height: pages[Math.floor(start / 4)].height * scale }; }

};
