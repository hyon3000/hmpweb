// Distort filters: every one asks "where does this output pixel come from" and samples the picture smoothly with edges extended.
import { warp, clone } from './core.mjs?v=7a922d3f';

const TAU = Math.PI * 2;
const wave = (shape, t) => (shape === 'triangle' ? (2 / Math.PI) * Math.asin(Math.sin(t)) : shape === 'square' ? Math.tanh(6 * Math.sin(t)) : Math.sin(t));
const rad = deg => deg * Math.PI / 180;

export const impl = {
  ripple(img, p, opts) {
    const k = TAU / p.wavelength, ph = rad(p.phase), A = p.amplitude;
    return warp(img, (x, y, o) => {
      if (p.direction !== 'vertical') o[0] = x + A * Math.sin(k * y + ph);
      if (p.direction !== 'horizontal') o[1] = y + A * Math.sin(k * x + ph);
    }, opts);
  },
  wave(img, p, opts) {
    const kx = TAU / p.lenX, ky = TAU / p.lenY, ph = rad(p.phase);
    return warp(img, (x, y, o) => { o[0] = x + p.ampX * wave(p.shape, kx * y + ph); o[1] = y + p.ampY * wave(p.shape, ky * x + ph); }, opts);
  },
  twirl(img, p, opts) {
    const { width: w, height: h } = img, cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), R = 0.5 * Math.min(w, h) * p.radius / 100, ang = rad(p.angle);
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
      if (d >= R) return;
      const t = 1 - d / R, a = ang * t * t, c = Math.cos(a), s = Math.sin(a);
      o[0] = cx + dx * c - dy * s; o[1] = cy + dx * s + dy * c;
    }, opts);
  },
  pinch(img, p, opts) {
    const { width: w, height: h } = img, cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), R = 0.5 * Math.min(w, h) * p.radius / 100, a = p.amount / 100;
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
      if (d >= R || d === 0) return;
      const f = Math.pow(Math.sin(Math.PI / 2 * (d / R)), -a);
      o[0] = cx + dx * f; o[1] = cy + dy * f;
    }, opts);
  },
  spherize(img, p, opts) {
    const { width: w, height: h } = img, cx = p.center.x * (w - 1), cy = p.center.y * (h - 1), R = 0.5 * Math.min(w, h), a = p.amount / 100;
    const e = a >= 0 ? 1 + a * 0.9 : 1 / (1 - a * 0.9);               // n -> n^e : centre magnified (bulge) or squeezed (pinch in)
    const mode = p.mode;
    return warp(img, (x, y, o) => {
      const dx = x - cx, dy = y - cy;
      if (mode === 'normal') {
        const n = Math.hypot(dx, dy) / R;
        if (n >= 1 || n === 0) return;
        const f = Math.pow(n, e) / n; o[0] = cx + dx * f; o[1] = cy + dy * f;
      } else {
        const nx = dx / R, ny = dy / R;
        if (nx * nx + ny * ny >= 1) return;
        if (mode === 'horizontal only') o[0] = cx + Math.sign(dx) * R * Math.pow(Math.abs(nx), e);
        else o[1] = cy + Math.sign(dy) * R * Math.pow(Math.abs(ny), e);
      }
    }, opts);
  },
  'polar-coordinates'(img, p, opts) {
    const { width: w, height: h } = img, cx = (w - 1) / 2, cy = (h - 1) / 2, R = Math.max(1, Math.min(w, h) / 2);
    if (p.mode === 'rectangular to polar') {
      return warp(img, (x, y, o) => {
        const dx = x - cx, dy = y - cy, a = Math.atan2(dx, -dy), r = Math.hypot(dx, dy);
        o[0] = (a / TAU + 0.5) * (w - 1); o[1] = Math.min(1, r / R) * (h - 1);
      }, opts);
    }
    return warp(img, (x, y, o) => {
      const a = (x / Math.max(1, w - 1) - 0.5) * TAU, r = (y / Math.max(1, h - 1)) * R;
      o[0] = cx + r * Math.sin(a); o[1] = cy - r * Math.cos(a);
    }, opts);
  },
  'lens-distortion'(img, p, opts) {
    const { width: w, height: h } = img, cx = (w - 1) / 2, cy = (h - 1) / 2, rm = Math.max(1, Math.hypot(cx, cy)), k = p.amount / 100, z = p.zoom / 100 * (1 + Math.max(0, k));   // barrel is zoomed in just enough that no edge is smeared
    if (k === 0 && z === 1) return clone(img);
    return warp(img, (x, y, o) => {
      const dx = (x - cx) / z, dy = (y - cy) / z, r2 = (dx * dx + dy * dy) / (rm * rm), f = 1 + k * r2;
      o[0] = cx + dx * f; o[1] = cy + dy * f;
    }, opts);
  },
};
