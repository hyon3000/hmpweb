/* Regression tests for media-editor timeline logic (hmp-media-editor.js): snapping while dragging linked / rippled clips,
 * hold and smooth keyframes across split / trim, fades kept by Add transition and Crossfade, the photo duration field with a
 * changed speed, and the frozen frame not inheriting a transition.
 * The functions are cut out of the editor source (it is one big closure) and run in a vm with small stubs.
 * Run: ELECTRON_RUN_AS_NODE=1 taskset -c 0-15 nice -n 10 /usr/share/code/code test-editor-timeline.cjs [old-hmp-media-editor.js] */
const fs = require('fs'), vm = require('vm'), path = require('path');
const dir = __dirname, src = fs.readFileSync(process.argv[2] || path.join(dir, 'hmp-media-editor.js'), 'utf8');
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); if (!c) fails++; };
// Text of the block that starts at `anchor` (unique) or at the last `anchor` before `before`, up to its matching brace.
function grab(anchor, before) {
  let i;
  if (before) { const b = src.indexOf(before); if (b < 0) throw Error('missing ' + before); i = src.lastIndexOf(anchor, b); }
  else { i = src.indexOf(anchor); if (src.indexOf(anchor, i + 1) >= 0) throw Error('anchor not unique: ' + anchor); }
  if (i < 0) throw Error('missing ' + anchor);
  for (let k = src.indexOf('{', i), d = 0; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && !--d) return src.slice(i, k + 1); }
}
const ctx = { console, Math, Object, JSON, Number, Set, Map, WeakMap, structuredClone };
ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['hmp-editor-curves.js', 'hmp-editor-keyframes.js']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
vm.runInContext(`
const FXM = { SPEC: {} }, Curves = HMPEditCurves, KF = HMPEditorKeyframes, TRN = { TYPES: [['wiperight', 'Wipe']] };
const kindOf = clip => clip.kind ?? clip.asset.kind;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const integrals = new WeakMap(), linear = Curves.integral();
${grab('function speedMap(')}
const lengthOf = clip => (clip.out - clip.in) * clip.stretch / speedMap(clip).mean;
const endOf = clip => clip.start + lengthOf(clip);
const fraction = (clip, time) => (time - clip.start) / lengthOf(clip);
const baseValue = (clip, key) => clip[key];
const valueAt = (clip, key, time) => KF.value(clip.curves?.[key], fraction(clip, time), baseValue(clip, key), key === 'speed' || key === 'pitch' ? undefined : clip.curveModes?.[key]);
${grab('function forwardSource(')}
${grab('function fadeAt(')}
${grab('function scaleFade(')}
${grab('function setStretch(')}
const milliseconds = value => Math.round(value * 1000) / 1000, EPS = 0.0005;
const ui = { 'ed-snap': { checked: true }, 'ed-freeze-length': { valueAsNumber: 2 }, 'ed-transition-time': { valueAsNumber: 2 } };
const $ = id => ui[id] || {};
var project = { clips: [], markers: [], time: 0, selected: null };
const snapLine = () => {}; // DOM-only helper (accent line while snapping), covered by test-editor-ui.py
const busy = () => false, lockedClip = () => false, lockNote = () => {}, refresh = () => {}, setStatus = () => {}, showProperties = () => {};
const selectClip = clip => { project.selected = clip; }, videoElement = () => ({}), alignedDetachedAudio = () => null;
const sourceTime = () => 3, cloneClip = c => ({ ...c, id: 99 }), splitGroupAt = () => [];
${grab('function snapTime(')}
${grab('function setClipSection(')}
${grab('function localFade(')}
${src.includes('function crossFade(') ? grab('function crossFade(') : ''}
${grab('function updateField(')}
${grab('function freezeFrame(')}
const type = { value: 'wiperight' }, dur = { value: 2 }, easing = { value: 'linear' }, add = {}, crossfade = {};
${grab('add.onclick = () => {', 'Transitions are for pictures. Select a video')}
crossfade.onclick = ${grab('() => {', 'Add a clip before this one on the timeline to make a crossfade.')};
globalThis.api = { snapTime, setClipSection, localFade, valueAt, lengthOf, endOf, fadeAt, updateField, freezeFrame, add, crossfade, project, ui };
`, ctx, { filename: 'editor-extract' });
const A = ctx.api, P = A.project;
const clip = (o) => ({ kind: 'video', start: 0, in: 0, out: 10, stretch: 1, asset: { length: 100, kind: 'video' }, ...o });

// 1. Snapping ignores clips that move with the drag (linked mate): a 1 px-per-event drag moves smoothly.
{
  const v = clip({ id: 1, start: 10, out: 5 }), a = clip({ id: 2, kind: 'audio', start: 10, out: 5 });
  P.clips = [v, a];
  const scale = 100, width = 1000, px = scale / width, seen = [];
  for (let k = 1; k <= 20; k++) { const t = A.snapTime(v, 10 + k * px, scale, width, true, 0, [v, a]); v.start = a.start = t; seen.push(+t.toFixed(3)); }
  ok('linked drag follows the pointer with snap on', seen.every((t, k) => Math.abs(t - (10 + (k + 1) * px)) < 1e-9), seen.join(' '));
  const other = clip({ id: 3, start: 30.05, out: 1 }); P.clips.push(other);
  ok('a real neighbour still snaps', Math.abs(A.snapTime(v, 30.02, scale, width, false, 0, [v, a]) - 30.05) < 1e-9);
  // Trim in ripple / roll mode passes the followers / neighbour; they are excluded the same way.
  ok('moving list excludes the neighbour edge', Math.abs(A.snapTime(v, 30.02, scale, width, false, 0, [other]) - 30.02) < 1e-9);
  // The callers really pass the moving clips.
  ok('trim drag passes followers and roll neighbour', /snapTime\(clip, edgeTime \+ delta, scale, width, false, playhead, \[\.\.\.tc\.followers\.map\(f => f\[0\]\), tc\.neighbor\?\.clip\]\)/.test(src));
  ok('clip drag passes its linked group', /snapTime\(clip, initial \+ \(e\.clientX - x\) \/ width \* scale, scale, width, true, playhead, group\)/.test(src));
}
// 2. Split / trim keep hold and smooth keyframe values.
{
  const c = clip({ y: 0, curves: { y: [{ x: 0, y: 0 }, { x: 1, y: 100 }] }, curveModes: { y: 'hold' } });
  const before = [1, 4, 6, 9].map(t => A.valueAt(c, 'y', t));
  const left = { ...c }, right = { ...c };
  A.setClipSection(right, c, 0.5, 1); A.setClipSection(left, { ...c }, 0, 0.5);
  const after = [1, 4].map(t => A.valueAt(left, 'y', t)).concat([6, 9].map(t => A.valueAt(right, 'y', t)));
  ok('hold keyframes survive a split', before.join() === after.join(), before.join() + ' -> ' + after.join());
  const s = clip({ y: 0, curves: { y: [{ x: 0, y: 0 }, { x: 1, y: 100 }] }, curveModes: { y: 'smooth' } });
  const cut = A.valueAt(s, 'y', 2.5), r2 = { ...s }; A.setClipSection(r2, s, 0.25, 1);
  ok('smooth keyframes: the cut keeps its value', Math.abs(A.valueAt(r2, 'y', 2.5) - cut) < 1e-9, cut + ' vs ' + A.valueAt(r2, 'y', 2.5));
  const lin = clip({ y: 0, curves: { y: [{ x: 0, y: 0 }, { x: 1, y: 100 }] } }), r3 = { ...lin }; A.setClipSection(r3, lin, 0.3, 1);
  ok('linear keyframes unchanged', Math.abs(A.valueAt(r3, 'y', 7) - 70) < 1e-9);
  const sp = clip({ curves: { speed: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }, curveModes: { speed: 'hold' } }), r4 = { ...sp }; A.setClipSection(r4, sp, 0.5, 1);
  ok('speed curve is always linear when cut', Math.abs(r4.curves.speed[0].y - 1.5) < 1e-9);
}
// 3. Add transition / Crossfade keep the fade a split part really has (fade offset), apart from the new crossfade side.
// The crossfade makes both fades equal-power; `lin` compares the linear shape so only the timing is checked.
const lin = (c, edge) => ({ ...c, fade: c.fade && { ...c.fade, curve: undefined, [edge]: 0 } });
for (const [name, run] of [['Add transition', () => A.add.onclick()], ['Crossfade', () => A.crossfade.onclick()]]) {
  const whole = clip({ id: 1, track: 't1', fade: { in: 4 } }), prev = { ...whole };
  A.setClipSection(prev, whole, 0.3, 1);                       // right part of a split: 3..10 s, still inside a 4 s fade-in
  const next = clip({ id: 2, track: 't1', start: 10, fade: { out: 5 } }), nextPart = { ...next };
  A.setClipSection(nextPart, next, 0, 0.7);                    // left part: 10..17 s, the last 2 s of it inside a 5 s fade-out
  P.clips = [prev, nextPart]; P.selected = nextPart;
  const tPrev = [3, 3.5, 3.9], gPrev = tPrev.map(t => A.fadeAt(prev, t));
  const tNext = [3, 5, 6.9], gNext = tNext.map(t => A.fadeAt(nextPart, nextPart.start + t));
  run();
  const hPrev = tPrev.map(t => A.fadeAt(lin(prev, 'out'), t)), hNext = tNext.map(t => A.fadeAt(lin(nextPart, 'in'), nextPart.start + t));
  ok(name + ': outgoing clip keeps its own fade-in', hPrev.every((g, i) => Math.abs(g - gPrev[i]) < 1e-9), gPrev.join() + ' -> ' + hPrev.join());
  ok(name + ': outgoing clip fades out to 0 at its end', A.fadeAt(prev, A.endOf(prev) - 1e-9) < 1e-6);
  ok(name + ': incoming clip keeps its own fade-out', hNext.every((g, i) => Math.abs(g - gNext[i]) < 1e-9), gNext.join() + ' -> ' + hNext.join());
  ok(name + ': incoming clip fades in from its new start', A.fadeAt(nextPart, nextPart.start) === 0 && Math.abs(A.fadeAt(nextPart, nextPart.start + 2) - A.fadeAt(lin(nextPart, 'none'), nextPart.start + 2)) < 1e-9);
}
// 4. Photo duration field sets the timeline length even after a speed change.
{
  const photo = clip({ kind: 'image', out: 5, stretch: 2, asset: { length: 0, kind: 'image' } });
  P.clips = [photo]; P.selected = photo;
  A.updateField('length', { valueAsNumber: 3 });
  ok('photo duration 3 s gives a 3 s clip at speed 0.5', Math.abs(A.lengthOf(photo) - 3) < 1e-9, 'length ' + A.lengthOf(photo));
}
// 5. Freeze frame: the held picture does not inherit the clip's transition.
{
  const v = clip({ id: 1, trans: { type: 'wiperight', dur: 1 } });
  P.clips = [v]; P.selected = v; P.time = 5;
  A.freezeFrame();
  const frozen = P.clips.find(c => c.freeze);
  ok('frozen frame has no transition', !!frozen && !frozen.trans, frozen && JSON.stringify(frozen.trans));
}
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exitCode = fails ? 1 : 0;
