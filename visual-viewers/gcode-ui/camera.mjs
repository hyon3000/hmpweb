// Orbit camera for the G-code preview (Z is up). The renderer is handed column-major 4x4 matrices; everything else (input, projection helpers) lives here.
const FOV = 40 * Math.PI / 180, DEG = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const VIEWS = { top: [-90, 90], front: [-90, 0], side: [0, 0], iso: [-50, 35] };   // yaw, pitch in degrees

export class Camera {
  constructor() { this.target = [0, 0, 0]; this.dist = 100; this.yaw = -50 * DEG; this.pitch = 35 * DEG; this.radius = 100; this.w = 1; this.h = 1; this.bounds = null; }
  setSize(w, h) { this.w = Math.max(1, w); this.h = Math.max(1, h); }
  setBounds(b) { this.bounds = b; }                      // [x0,y0,z0,x1,y1,z1]
  fit() {
    const b = this.bounds || [0, 0, 0, 100, 100, 100];
    this.target = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    this.radius = Math.max(1, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
    const aspect = this.w / this.h, fx = Math.min(1, aspect);
    this.dist = this.radius / Math.sin(FOV / 2 * fx) * 0.95;
  }
  setView(name) { const v = VIEWS[name]; if (!v) return; this.yaw = v[0] * DEG; this.pitch = v[1] * DEG; this.fit(); }
  eye() { const cp = Math.cos(this.pitch); return [this.target[0] + this.dist * cp * Math.cos(this.yaw), this.target[1] + this.dist * cp * Math.sin(this.yaw), this.target[2] + this.dist * Math.sin(this.pitch)]; }
  basis() {
    const e = this.eye(), f = unit(sub(this.target, e)), s = unit(cross(f, [0, 0, 1])), u = cross(s, f);
    return { e, f, s, u };
  }
  viewMatrix() {
    const { e, f, s, u } = this.basis();
    return [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, e), -dot(u, e), dot(f, e), 1];
  }
  projMatrix() {
    const near = Math.max(this.dist * 0.002, 0.01), far = (this.dist + this.radius * 4) * 2, t = 1 / Math.tan(FOV / 2), a = this.w / this.h;
    return [t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
  }
  // world point -> [x px, y px, depth] or null when behind the camera
  project(p) {
    const { e, f, s, u } = this.basis(), d = sub(p, e), z = dot(d, f);
    if (z <= 1e-6) return null;
    const k = 1 / Math.tan(FOV / 2), px = dot(d, s) / z * k, py = dot(d, u) / z * k, a = this.w / this.h;
    return [(px / a * 0.5 + 0.5) * this.w, (0.5 - py * 0.5) * this.h, z];
  }
  ray(x, y) {
    const { e, f, s, u } = this.basis(), t = Math.tan(FOV / 2), a = this.w / this.h, nx = (x / this.w * 2 - 1) * t * a, ny = (1 - y / this.h * 2) * t;
    return { o: e, d: unit([f[0] + s[0] * nx + u[0] * ny, f[1] + s[1] * nx + u[1] * ny, f[2] + s[2] * nx + u[2] * ny]) };
  }
  pxSize() { return 2 * this.dist * Math.tan(FOV / 2) / this.h; }
  orbit(dx, dy) { this.yaw -= dx * 0.008; this.pitch = Math.max(-89.9 * DEG, Math.min(89.9 * DEG, this.pitch + dy * 0.008)); }
  pan(dx, dy) { const { s, u } = this.basis(), k = this.pxSize(); for (let i = 0; i < 3; i++) this.target[i] += -s[i] * dx * k + u[i] * dy * k; }
  // zoom by factor f (>1 = closer) keeping the point under (x, y) fixed on the focus plane
  zoomAt(x, y, f) {
    f = Math.max(0.05, Math.min(20, f));
    const nd = Math.max(this.radius * 1e-4, Math.min(this.radius * 200, this.dist / f)), r = this.ray(x, y), { f: fw } = this.basis();
    const t = this.dist / (dot(r.d, fw) || 1), P = [r.o[0] + r.d[0] * t, r.o[1] + r.d[1] * t, r.o[2] + r.d[2] * t], k = 1 - nd / this.dist;
    for (let i = 0; i < 3; i++) this.target[i] += (P[i] - this.target[i]) * k;
    this.dist = nd;
  }
  // centre the view on the point under (x, y): the plane at height z (the top printed layer) is hit first, else the focus plane
  centerOn(x, y, z) {
    const r = this.ray(x, y); let P = null;
    if (Number.isFinite(z) && Math.abs(r.d[2]) > 1e-6) { const t = (z - r.o[2]) / r.d[2]; if (t > 0) P = [r.o[0] + r.d[0] * t, r.o[1] + r.d[1] * t, z]; }
    if (!P) { const t = this.dist / (dot(r.d, this.basis().f) || 1); P = [r.o[0] + r.d[0] * t, r.o[1] + r.d[1] * t, r.o[2] + r.d[2] * t]; }
    const b = this.bounds, m = this.radius * 2;
    if (b && (P[0] < b[0] - m || P[0] > b[3] + m || P[1] < b[1] - m || P[1] > b[4] + m)) return false;
    this.target = P; return true;
  }
}

// Mouse / touch / wheel input. onChange() is called after every camera change; onDouble(x, y) on double click / double tap.
export function attachCameraInput(el, cam, { onChange, onDouble }) {
  const ptrs = new Map(); let last = null, lastTap = 0;
  const loc = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const mid = () => { const a = [...ptrs.values()]; return { x: (a[0][0] + a[1][0]) / 2, y: (a[0][1] + a[1][1]) / 2, d: Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) || 1 }; };
  const down = e => {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    el.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, loc(e)); el.focus?.({ preventScroll: true });
    if (ptrs.size === 2) last = mid(); else last = { x: loc(e)[0], y: loc(e)[1], btn: e.pointerType === 'mouse' ? e.button : 0 };
    if (e.pointerType === 'touch' && ptrs.size === 1) { const t = performance.now(); if (t - lastTap < 320) onDouble?.(...loc(e)); lastTap = t; }
    e.preventDefault();
  };
  const move = e => {
    if (!ptrs.has(e.pointerId)) return;
    const p = loc(e); ptrs.set(e.pointerId, p);
    if (ptrs.size >= 2) { const m = mid(); if (last && last.d) { cam.pan(m.x - last.x, m.y - last.y); cam.zoomAt(m.x, m.y, m.d / last.d); } last = m; onChange(); return; }
    if (!last) return;
    const dx = p[0] - last.x, dy = p[1] - last.y; last.x = p[0]; last.y = p[1];
    if (last.btn === 0) cam.orbit(dx, dy); else cam.pan(dx, dy);
    onChange();
  };
  const up = e => { ptrs.delete(e.pointerId); last = ptrs.size === 1 ? { x: [...ptrs.values()][0][0], y: [...ptrs.values()][0][1], btn: 0 } : null; };
  const wheel = e => { e.preventDefault(); const p = loc(e); cam.zoomAt(p[0], p[1], Math.exp(-Math.max(-500, Math.min(500, e.deltaY)) * 0.0015)); onChange(); };
  const ac = new AbortController(), o = { signal: ac.signal };
  el.addEventListener('pointerdown', down, o); el.addEventListener('pointermove', move, o);
  for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, up, o);
  el.addEventListener('wheel', wheel, { ...o, passive: false });
  el.addEventListener('dblclick', e => onDouble?.(...loc(e)), o);
  el.addEventListener('contextmenu', e => e.preventDefault(), o);
  return () => ac.abort();
}
