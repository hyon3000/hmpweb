// Pure helpers of the picture editing UI (doc-picture.mjs): resize and crop maths, the stacking order and its commands.
// No DOM here, so the node tests can run them (visual-viewers/pic-geom.test.mjs).
export const MIN_PX = 12, MAX_CROP = 0.95;
export const NO_CROP = Object.freeze({ l: 0, t: 0, r: 0, b: 0 });
export const cropOf = c => ({ l: Math.max(0, +c?.l || 0), t: Math.max(0, +c?.t || 0), r: Math.max(0, +c?.r || 0), b: Math.max(0, +c?.b || 0) });
export const isCropped = c => !!c && (c.l > 1e-6 || c.t > 1e-6 || c.r > 1e-6 || c.b > 1e-6);
export const sameCrop = (a, b) => ['l', 't', 'r', 'b'].every(k => Math.abs((a?.[k] || 0) - (b?.[k] || 0)) < 1e-4);
// A crop that is valid by the contract (each >= 0, l + r and t + b <= 0.95); a bad one is squeezed.
export function clampCrop(c) {
  const o = cropOf(c);
  for (const [a, b] of [['l', 'r'], ['t', 'b']]) { o[a] = Math.min(o[a], MAX_CROP); o[b] = Math.min(o[b], MAX_CROP); const s = o[a] + o[b]; if (s > MAX_CROP) { o[a] *= MAX_CROP / s; o[b] *= MAX_CROP / s; } }
  return o;
}
// The full (uncropped) size of the picture on screen, from the seen box and the crop.
export const fullSize = (w, h, c) => ({ w: w / Math.max(0.05, 1 - c.l - c.r), h: h / Math.max(0.05, 1 - c.t - c.b) });

// Resize by a handle. r0 = {left, top, width, height} (px); dx, dy = pointer movement; free = Shift (any shape); pin = keep the top-left corner
// (an inline picture cannot move while it is resized). Corner handles keep the shape; edge handles move one side only.
export function resizeBox(r0, h, dx, dy, { free = false, pin = false } = {}) {
  const e = h.includes('e'), w = h.includes('w'), s = h.includes('s'), n = h.includes('n'), corner = h.length === 2;
  let width = r0.width + (e ? dx : w ? -dx : 0), height = r0.height + (s ? dy : n ? -dy : 0);
  width = Math.max(MIN_PX, width); height = Math.max(MIN_PX, height);
  if (corner && !free) {
    const sw = width / r0.width, sh = height / r0.height, k = Math.abs(sw - 1) >= Math.abs(sh - 1) ? sw : sh;
    width = Math.max(MIN_PX, r0.width * k); height = width * r0.height / r0.width;
    if (height < MIN_PX) { height = MIN_PX; width = height * r0.width / r0.height; }
  }
  let left = r0.left, top = r0.top;
  if (!pin) { if (w) left = r0.left + r0.width - width; if (n) top = r0.top + r0.height - height; }
  return { left, top, width, height };
}
// Crop by a handle: the picture's own scale stays; the box edge moves and the crop changes. box = seen box (px), c = current crop.
// Returns { box, crop }. A handle may only cut away more, or give back what was cut (never past the picture's own edge).
export function cropBy(box, c, h, dx, dy) {
  const f = fullSize(box.width, box.height, c), o = { ...c };
  let { left, top } = box;
  if (h.includes('w')) { o.l = Math.max(0, Math.min(MAX_CROP - o.r, c.l + dx / f.w)); left = box.left + (o.l - c.l) * f.w; }
  if (h.includes('e')) { o.r = Math.max(0, Math.min(MAX_CROP - o.l, c.r - dx / f.w)); }
  if (h.includes('n')) { o.t = Math.max(0, Math.min(MAX_CROP - o.b, c.t + dy / f.h)); top = box.top + (o.t - c.t) * f.h; }
  if (h.includes('s')) { o.b = Math.max(0, Math.min(MAX_CROP - o.t, c.b - dy / f.h)); }
  return { box: { left, top, width: f.w * (1 - o.l - o.r), height: f.h * (1 - o.t - o.b) }, crop: o };
}
// Crop of an image drawn into the box: position and size of the whole image inside the seen box (px).
export function imageInBox(box, c) { const f = fullSize(box.width, box.height, c); return { left: -c.l * f.w, top: -c.t * f.h, width: f.w, height: f.h }; }

// ---- stacking ----
// ids = the picture ids in drawing order (first = bottom). ops = [{ id, to }] as in the store's 'zorder' entry. Returns the new order.
export function applyOps(ids, ops) {
  const out = [...ids];
  for (const op of ops || []) {
    const i = out.indexOf(op.id); if (i < 0) continue;
    const to = op.to;
    if (to === 'front') { out.splice(i, 1); out.push(op.id); }
    else if (to === 'back') { out.splice(i, 1); out.unshift(op.id); }
    else if (to && (to.above != null || to.below != null)) {
      const ref = to.above != null ? to.above : to.below, j0 = out.indexOf(ref); if (j0 < 0 || ref === op.id) continue;
      out.splice(i, 1); const j = out.indexOf(ref); out.splice(to.above != null ? j + 1 : j, 0, op.id);
    }
  }
  return out;
}
const hit = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
// The op for a command, or null when it would change nothing. order = ids on the picture's page, bottom first; rects = Map(id -> box in any
// common unit). Forward / backward swap with the next overlapping picture above / below; with none overlapping, with the next in the order.
export function zCommand(cmd, id, order, rects) {
  const i = order.indexOf(id); if (i < 0) return null;
  if (cmd === 'front') return i === order.length - 1 ? null : { id, to: 'front' };
  if (cmd === 'back') return i === 0 ? null : { id, to: 'back' };
  const up = cmd === 'forward'; if (!up && cmd !== 'backward') return null;
  const range = up ? order.slice(i + 1) : order.slice(0, i).reverse(); if (!range.length) return null;
  const me = rects?.get(id), ov = me ? range.find(o => rects.get(o) && hit(me, rects.get(o))) : null, other = ov ?? range[0];
  return { id, to: up ? { above: other } : { below: other } };
}
export const canZ = (cmd, id, order) => { const i = order.indexOf(id); if (i < 0) return false; return cmd === 'front' || cmd === 'forward' ? i < order.length - 1 : i > 0; };
export const overlapping = (id, order, rects) => { const me = rects.get(id); return me ? order.filter(o => o !== id && rects.get(o) && hit(me, rects.get(o))) : []; };
