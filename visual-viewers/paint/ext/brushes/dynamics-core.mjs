// Brush dynamics as in Photoshop's Brush Settings panel (shape dynamics, scattering, colour dynamics, transfer) and the
// pen settings (pressure curve, what pressure changes). Pure: no DOM; used by the brushes features, the preview and tests.
//
// makeDabber(cfg) gives the function the brush engine (paint-brush.mjs, option "dabs") calls for each spacing step of a
// stroke; it answers the dabs to lay there: [{ x, y, size, angle, roundness, flipX, flipY, color, opacity, flow }].
import { rgb2hsl, hsl2rgb } from '../../fx/core.mjs?v=7a922d3f';

// What can steer a setting (Photoshop's "Control"): the last two only for the angle.
export const CONTROLS = Object.freeze([['off', 'Off'], ['fade', 'Fade'], ['pressure', 'Pen pressure'], ['tilt', 'Pen tilt']]);
export const ANGLE_CONTROLS = Object.freeze([...CONTROLS, ['direction', 'Direction'], ['initial', 'Initial direction']]);

// One tool's brush settings (kept per tool, like Photoshop keeps them with the tool preset). Percentages are 0..100.
export const DYN_DEFAULTS = Object.freeze({
  // brush tip shape
  angle: 0, roundness: 100, flipX: false, flipY: false, spacing: null, // spacing % of the size; null = the brush's own
  // shape dynamics
  shape: false, sizeJitter: 0, sizeControl: 'off', sizeFade: 25, minSize: 0,
  angleJitter: 0, angleControl: 'off', angleFade: 25,
  roundJitter: 0, roundControl: 'off', roundFade: 25, minRound: 25,
  flipXJitter: false, flipYJitter: false,
  // scattering
  scatter: false, scatterAmt: 0, bothAxes: false, scatterControl: 'off', scatterFade: 25, count: 1, countJitter: 0, countControl: 'off', countFade: 25,
  // colour dynamics
  color: false, perTip: true, fgbgJitter: 0, fgbgControl: 'off', fgbgFade: 25, hueJitter: 0, satJitter: 0, briJitter: 0, purity: 0,
  // transfer
  transfer: false, opacityJitter: 0, opacityControl: 'off', opacityFade: 25, minOpacity: 0, flowJitter: 0, flowControl: 'off', flowFade: 25, minFlow: 0,
});

// The pen (shared by every tool): the pressure curve (heights at pressure 0, ¼, ½, ¾, 1), the smallest size light pressure
// gives (Paint has always used 15 %), and whether pressure changes the flow. Size and opacity are Paint's own options.
export const CURVE_PRESETS = Object.freeze({
  soft: Object.freeze([0, 0.5, 0.7071, 0.866, 1]), normal: Object.freeze([0, 0.25, 0.5, 0.75, 1]), firm: Object.freeze([0, 0.0625, 0.25, 0.5625, 1]),
});
export const PEN_DEFAULTS = Object.freeze({ curve: 'normal', points: CURVE_PRESETS.normal, minSize: 15, flow: false });

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const num = (v, d, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const LIMITS = {
  angle: [-360, 360], roundness: [1, 100], spacing: [1, 1000], sizeJitter: [0, 100], sizeFade: [1, 9999], minSize: [0, 100], angleJitter: [0, 100], angleFade: [1, 9999],
  roundJitter: [0, 100], roundFade: [1, 9999], minRound: [1, 100], scatterAmt: [0, 1000], scatterFade: [1, 9999], count: [1, 16], countJitter: [0, 100], countFade: [1, 9999],
  fgbgJitter: [0, 100], fgbgFade: [1, 9999], hueJitter: [0, 100], satJitter: [0, 100], briJitter: [0, 100], purity: [-100, 100],
  opacityJitter: [0, 100], opacityFade: [1, 9999], minOpacity: [0, 100], flowJitter: [0, 100], flowFade: [1, 9999], minFlow: [0, 100],
};
// Settings as saved (maybe old or partly missing) -> complete, checked settings.
export function normDyn(s) {
  const d = { ...DYN_DEFAULTS };
  if (!s || typeof s !== 'object') return d;
  for (const k of Object.keys(DYN_DEFAULTS)) {
    if (!(k in s)) continue;
    const def = DYN_DEFAULTS[k], v = s[k];
    if (k === 'spacing') d.spacing = v === null || v === undefined || v === '' ? null : num(v, null, 1, 1000);
    else if (typeof def === 'boolean') d[k] = !!v;
    else if (typeof def === 'number') d[k] = num(v, def, ...(LIMITS[k] || [-1e9, 1e9]));
    else if (k.endsWith('Control')) d[k] = (k === 'angleControl' ? ANGLE_CONTROLS : CONTROLS).some(([c]) => c === v) ? v : 'off';
  }
  d.count = Math.round(d.count);
  return d;
}
export function normPen(s) {
  const p = { ...PEN_DEFAULTS, points: [...PEN_DEFAULTS.points] };
  if (!s || typeof s !== 'object') return p;
  if (CURVE_PRESETS[s.curve] || s.curve === 'custom') p.curve = s.curve;
  if (p.curve !== 'custom') p.points = [...CURVE_PRESETS[p.curve]];
  else if (Array.isArray(s.points) && s.points.length === 5) p.points = s.points.map(v => clamp01(+v || 0));
  p.minSize = num(s.minSize, 15, 0, 100);
  p.flow = !!s.flow;
  return p;
}

// Do these settings change anything? (Off = strokes stay on Paint's plain, unchanged path.)
export function dynActive(d) {
  if (!d) return false;
  if (d.angle || d.roundness !== 100 || d.flipX || d.flipY) return true;
  if (d.shape && (d.sizeJitter || d.sizeControl !== 'off' || d.angleJitter || d.angleControl !== 'off' || d.roundJitter || d.roundControl !== 'off' || d.flipXJitter || d.flipYJitter)) return true;
  if (d.scatter && (d.scatterAmt || d.count > 1)) return true;
  if (d.color && (d.fgbgJitter || d.fgbgControl !== 'off' || d.hueJitter || d.satJitter || d.briJitter || d.purity)) return true;
  if (d.transfer && (d.opacityJitter || d.opacityControl !== 'off' || d.flowJitter || d.flowControl !== 'off')) return true;
  return false;
}
// Does the pen setup differ from Paint's plain pressure handling (linear, 15 % smallest size, pressure not on the flow)?
export function penActive(pen, { pressureOpacity = false } = {}) {
  if (!pen) return false;
  if (pen.curve !== 'normal' || pen.minSize !== 15 || pen.flow) return true;
  return !!pressureOpacity; // Paint's own "pressure: opacity" acts like flow; with the feature it sets the opacity
}

// The pressure curve: monotone cubic through the five points (Fritsch-Carlson), so it never wiggles.
export function curveFn(points) {
  const y = (points || CURVE_PRESETS.normal).map(v => clamp01(+v || 0)), n = y.length, hx = 1 / (n - 1);
  if (y.every((v, i) => Math.abs(v - i * hx) < 1e-6)) return p => clamp01(p);
  const dk = []; for (let i = 0; i < n - 1; i++) dk.push((y[i + 1] - y[i]) / hx);
  const m = new Array(n);
  m[0] = dk[0]; m[n - 1] = dk[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = dk[i - 1] * dk[i] <= 0 ? 0 : (dk[i - 1] + dk[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (dk[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / dk[i], b = m[i + 1] / dk[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * dk[i]; m[i + 1] = t * b * dk[i]; }
  }
  return p => {
    p = clamp01(p);
    const i = Math.min(n - 2, Math.floor(p / hx)), t = (p - i * hx) / hx, t2 = t * t, t3 = t2 * t;
    return clamp01((2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * hx * m[i] + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * hx * m[i + 1]);
  };
}

// The dab maker for one stroke. cfg: { dyn (normDyn or null), pen (normPen), pressureSize, pressureOpacity, flow (0..1),
// color ([r,g,b,a] the stroke paints with, or null), other (the other colour, for foreground/background jitter),
// noScatter, noSizeJitter, noColor (tools that cannot use them) }.
export function makeDabber(cfg) {
  const dyn = cfg.dyn || DYN_DEFAULTS, pen = cfg.pen || PEN_DEFAULTS, curve = curveFn(pen.points);
  const baseFlow = cfg.flow ?? 1, penMin = pen.minSize / 100;
  const shape = dyn.shape, scat = dyn.scatter && !cfg.noScatter, colour = dyn.color && !cfg.noColor && cfg.color, transfer = dyn.transfer;
  const sizeFromDyn = shape && dyn.sizeControl !== 'off', opacityFromDyn = transfer && dyn.opacityControl !== 'off', flowFromDyn = transfer && dyn.flowControl !== 'off';
  let initial = null, strokeColor = null;
  const deg = Math.PI / 180;
  return st => {
    const R = st.random, pc = curve(clamp01(st.pressure ?? 1));
    // fade counts steps of a quarter of the brush size along the stroke (Photoshop counts dabs at its usual 25 % spacing)
    const index = (st.length || 0) / Math.max(0.5, (st.size || 1) * 0.25);
    const tilt = st.tilt, tm = tilt ? clamp01(Math.hypot(tilt.x || 0, tilt.y || 0) / 90) : 0;
    const ctrl = (kind, fade) => kind === 'pressure' ? pc : kind === 'tilt' ? 1 - tm : kind === 'fade' ? Math.max(0, 1 - index / Math.max(1, fade)) : 1;
    if (initial === null && st.dirX !== undefined) initial = Math.atan2(st.dirY, st.dirX) / deg;
    // size: shape dynamics control, else Paint's "pen pressure: size" through the curve
    let f = 1;
    if (sizeFromDyn) { const m = dyn.minSize / 100; f = m + (1 - m) * ctrl(dyn.sizeControl, dyn.sizeFade); }
    else if (cfg.pressureSize) f = penMin + (1 - penMin) * pc;
    const size = st.size * f;
    // opacity (the most a dab may cover) and flow
    let ceil = 1, flow = baseFlow;
    if (opacityFromDyn) { const m = dyn.minOpacity / 100; ceil = m + (1 - m) * ctrl(dyn.opacityControl, dyn.opacityFade); }
    else if (cfg.pressureOpacity) ceil = pc;
    if (flowFromDyn) { const m = dyn.minFlow / 100; flow *= m + (1 - m) * ctrl(dyn.flowControl, dyn.flowFade); }
    else if (pen.flow) flow *= pc;
    // how many dabs this step, and how far they scatter
    let count = 1, spread = 0;
    if (scat) {
      count = dyn.count * (dyn.countControl !== 'off' ? ctrl(dyn.countControl, dyn.countFade) : 1);
      if (dyn.countJitter) count *= 1 - dyn.countJitter / 100 * R();
      count = Math.max(1, Math.round(count));
      spread = dyn.scatterAmt / 100 * size * (dyn.scatterControl !== 'off' ? ctrl(dyn.scatterControl, dyn.scatterFade) : 1);
    }
    const nx = st.dirX !== undefined ? -st.dirY : 0, ny = st.dirX !== undefined ? st.dirX : 1;
    const list = [];
    for (let c = 0; c < count; c++) {
      let x = st.x, y = st.y;
      if (spread) {
        const a = (R() * 2 - 1) * spread; x += nx * a; y += ny * a;
        if (dyn.bothAxes) { const b = (R() * 2 - 1) * spread; x += ny * b; y -= nx * b; }
      }
      let s = size, ang = dyn.angle, rho = dyn.roundness / 100, fx = dyn.flipX, fy = dyn.flipY;
      if (shape) {
        if (dyn.sizeJitter && !cfg.noSizeJitter) { const m = dyn.minSize / 100; s = st.size * Math.max(m, f * (1 - dyn.sizeJitter / 100 * R())); }
        const ac = dyn.angleControl;
        if (ac === 'direction') ang += st.dirX !== undefined ? Math.atan2(st.dirY, st.dirX) / deg : (initial ?? 0);
        else if (ac === 'initial') ang += initial ?? 0;
        else if (ac === 'fade') ang += 360 * Math.min(1, index / Math.max(1, dyn.angleFade));
        else if (ac === 'pressure') ang += 360 * pc;
        else if (ac === 'tilt') ang += tilt && (tilt.x || tilt.y) ? Math.atan2(tilt.y || 0, tilt.x || 0) / deg : 0;
        if (dyn.angleJitter) ang += (R() * 2 - 1) * dyn.angleJitter / 100 * 180;
        const mr = dyn.minRound / 100;
        if (dyn.roundControl !== 'off') rho *= mr + (1 - mr) * ctrl(dyn.roundControl, dyn.roundFade);
        if (dyn.roundJitter) rho *= Math.max(mr, 1 - dyn.roundJitter / 100 * R());
        if (dyn.flipXJitter && R() < 0.5) fx = !fx;
        if (dyn.flipYJitter && R() < 0.5) fy = !fy;
      }
      let o = ceil, fl = flow;
      if (transfer) {
        if (dyn.opacityJitter) o *= Math.max(dyn.minOpacity / 100, 1 - dyn.opacityJitter / 100 * R());
        if (dyn.flowJitter) fl *= Math.max(dyn.minFlow / 100, 1 - dyn.flowJitter / 100 * R());
      }
      let color = null;
      if (colour) {
        if (dyn.perTip || !strokeColor) {
          color = dabColor(dyn, cfg.color, cfg.other || cfg.color, R, ctrl(dyn.fgbgControl, dyn.fgbgFade), dyn.fgbgControl !== 'off');
          if (!dyn.perTip) strokeColor = color;
        } else color = strokeColor;
      }
      list.push({ x, y, size: Math.max(0.5, s), angle: ang, roundness: clamp01(rho), flipX: fx, flipY: fy, color, opacity: clamp01(o), flow: clamp01(fl) });
    }
    return { step: Math.max(0.5, size), list };
  };
}

// Colour dynamics: towards the other colour (foreground/background jitter), then hue, saturation and brightness jitter
// and purity, in HSL. Only the random numbers a setting needs are drawn, so turning one setting on changes only that.
export function dabColor(d, c, other, R, ctrlValue = 1, controlled = false) {
  let m = controlled ? 1 - ctrlValue : 0;
  if (d.fgbgJitter) m += d.fgbgJitter / 100 * R();
  m = clamp01(m);
  let r = c[0] + (other[0] - c[0]) * m, g = c[1] + (other[1] - c[1]) * m, b = c[2] + (other[2] - c[2]) * m;
  if (d.hueJitter || d.satJitter || d.briJitter || d.purity) {
    let [h, s, l] = rgb2hsl(r, g, b);
    if (d.hueJitter) h += (R() * 2 - 1) * d.hueJitter / 100 * 180;
    if (d.satJitter) s += (R() * 2 - 1) * d.satJitter / 100;
    if (d.purity) s += d.purity / 100;
    if (d.briJitter) l += (R() * 2 - 1) * d.briJitter / 100 * 0.5;
    [r, g, b] = hsl2rgb(h, clamp01(s), clamp01(l));
  }
  return [Math.round(r), Math.round(g), Math.round(b)];
}

// Ready-made brushes (Photoshop's brush presets): a tip and the dynamics that make it look right.
export const PRESETS = Object.freeze([
  { id: 'plain', name: 'Plain (no dynamics)', tip: null, dyn: {} },
  { id: 'taper', name: 'Tapering stroke', tip: null, dyn: { shape: true, sizeControl: 'fade', sizeFade: 80, minSize: 0, transfer: true, opacityControl: 'fade', opacityFade: 100, minOpacity: 25 } },
  { id: 'angled', name: 'Angled pen (follows the stroke)', tip: null, dyn: { roundness: 25, shape: true, angleControl: 'direction', angle: 45 } },
  { id: 'leaves', name: 'Scattered leaves', tip: 'leaf', dyn: { spacing: 45, shape: true, sizeJitter: 60, minSize: 25, angleJitter: 100, roundJitter: 40, minRound: 30, scatter: true, scatterAmt: 120, bothAxes: true, count: 2, color: true, fgbgJitter: 100, hueJitter: 6, briJitter: 12 } },
  { id: 'grass', name: 'Grass', tip: 'grass', dyn: { spacing: 22, shape: true, sizeJitter: 45, minSize: 30, angleJitter: 6, scatter: true, scatterAmt: 70, bothAxes: true, count: 3, color: true, fgbgJitter: 100, hueJitter: 4, briJitter: 10 } },
  { id: 'stars', name: 'Stars', tip: 'star', dyn: { spacing: 110, shape: true, sizeJitter: 80, minSize: 20, angleJitter: 100, scatter: true, scatterAmt: 200, bothAxes: true, color: true, hueJitter: 30 } },
  { id: 'chalk', name: 'Chalk', tip: 'chalk', dyn: { spacing: 18, shape: true, angleJitter: 100, transfer: true, opacityJitter: 30, flowJitter: 40 } },
  { id: 'splatter', name: 'Splatter', tip: 'splatter', dyn: { spacing: 40, shape: true, sizeJitter: 40, angleJitter: 100, flipXJitter: true, scatter: true, scatterAmt: 80, count: 2 } },
  { id: 'confetti', name: 'Colour confetti', tip: null, dyn: { spacing: 90, shape: true, sizeJitter: 70, minSize: 15, scatter: true, scatterAmt: 250, bothAxes: true, count: 3, color: true, hueJitter: 100, satJitter: 20, purity: 20 } },
]);
