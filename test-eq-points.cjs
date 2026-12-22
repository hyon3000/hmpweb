// Unit tests: EQ point model (add / remove / edit / clamp) and the shared SVG sizing helper. Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code test-eq-points.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
let ro = 0; const ctx = { Float32Array, ResizeObserver: class { constructor() { ro++; } observe() {} disconnect() { ro--; } } }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['hmp-eq-math.js', 'hmp-svg-fit.js']) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx, { filename: f });
const M = ctx.HmpEqMath, F = ctx.HmpSvgFit, near = (a, b, e = 1e-9) => assert(Math.abs(a - b) <= e, a + ' vs ' + b);
// add: first point, then midway between selected and next (log axis), gain interpolated on the current curve
let p = []; assert.equal(M.addEqAfter(p, -1), 0); near(p[0].x, 0.5); near(p[0].db, 0);
p = [{ x: 0.2, db: 6 }, { x: 0.6, db: -6 }]; let at = M.addEqAfter(p, 0); assert.equal(at, 1); near(p[1].x, 0.4); near(p[1].db, 0); assert.equal(p.length, 3);
at = M.addEqAfter(p, 2); near(p[at].x, 0.8); near(p[at].db, -6);                       // after the last point: flat beyond it
assert.deepEqual(p.map(q => q.x), [...p.map(q => q.x)].sort((a, b) => a - b));       // stays sorted
// no room: duplicate position refused, neighbour offsets tried
p = [{ x: 0.5, db: 0 }]; assert.equal(M.addEqPoint(p, 0.5), -1); assert(M.insertEqPoint(p, 0.5) >= 0); assert.equal(p.length, 2);
p = [{ x: 1, db: 3 }]; assert.equal(M.addEqAfter(p, 0), 0); assert(p[0].x < 1 && p[1].x === 1); // at the very end the offset just below the end point is used
// remove: neighbour selected, never below one point
p = [{ x: .1, db: 1 }, { x: .5, db: 2 }, { x: .9, db: 3 }];
assert.equal(M.removeEqPoint(p, 1), 1); assert.equal(p.length, 2); assert.equal(M.removeEqPoint(p, 1), 0); assert.equal(M.removeEqPoint(p, 0), -1); assert.equal(p.length, 1);
assert.equal(M.removeEqPoint(p, 5), -1);
// edit with clamp: frequency 20..20k, gain +-24, cannot cross neighbours
p = [{ x: .2, db: 0 }, { x: .5, db: 0 }, { x: .8, db: 0 }];
M.setEqPoint(p, 1, 1000, 6); near(M.xFreq(p[1].x), 1000, 1e-6); near(p[1].db, 6);
M.setEqPoint(p, 1, 5, 99); near(p[1].x, p[0].x + M.EQ_GAP); near(p[1].db, 24);          // 5 Hz -> 20 Hz -> held by left neighbour
M.setEqPoint(p, 1, 1e6, -99); near(p[1].x, p[2].x - M.EQ_GAP); near(p[1].db, -24);
// undo = snapshot of the list restores exactly (the editor hands copies to the host, which keeps them in the op log)
const snap = JSON.stringify(p); M.setEqPoint(p, 0, 440, 3); assert.notEqual(JSON.stringify(p), snap); p = JSON.parse(snap); assert.equal(JSON.stringify(p), snap);
// EQ +12 dB at 1 kHz is still +12 dB in the FFT gain bins
const q = [{ x: M.freqX(1000), db: 12 }], bins = M.eqBins(q, 4096, 48000), k = Math.round(1000 * 4096 / 48000); near(20 * Math.log10(bins[k]), 12, 1e-6);
// svg-fit: viewBox = CSS size, 1 unit = 1 px, default while hidden
assert.equal(F.viewBox(300, 150), '0 0 300 150');
assert.deepEqual({ ...F.measure({ clientWidth: 417.4, clientHeight: 188 }, { w: 320, h: 188 }) }, { w: 417, h: 188 });
assert.deepEqual({ ...F.measure({ clientWidth: 0, clientHeight: 0, getBoundingClientRect: () => ({ width: 0, height: 0 }) }, { w: 320, h: 188 }) }, { w: 320, h: 188 });
const attrs = {}, calls = []; let sz = { clientWidth: 500, clientHeight: 100 };
const el = { get clientWidth() { return sz.clientWidth; }, get clientHeight() { return sz.clientHeight; }, setAttribute: (k, v) => attrs[k] = v };
const fit = F.attach(el, (w, h) => calls.push([w, h]), { w: 320, h: 188 }); assert.equal(attrs.viewBox, '0 0 500 100'); assert.notEqual(attrs.preserveAspectRatio, 'none');
sz = { clientWidth: 250, clientHeight: 100 }; fit.refresh(); assert.equal(attrs.viewBox, '0 0 250 100'); fit.refresh(); assert.equal(calls.length, 2); fit.dispose(); assert.equal(ro, 0);   // observer released
console.log('eq points / svg-fit: all passed');
