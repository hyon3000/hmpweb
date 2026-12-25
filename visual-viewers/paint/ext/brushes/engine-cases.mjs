// Test data for test-paint-a.mjs (not used by Paint): brush strokes of every kind, and the pixels (as hashes) the brush
// engine gave for them BEFORE dynamics, sampled tips and the stroke hook were added to paint-brush.mjs. With dynamics off
// the engine must still give exactly these pixels.
export function strokeCases() {
  const cases = [];
  const path = (k) => { const pts = []; for (let i = 0; i <= 40; i++) { const t = i / 40; pts.push([12 + t * 70 + Math.sin(t * 9 + k) * 6, 20 + t * 30 + Math.cos(t * 7) * 9, 0.25 + 0.75 * Math.abs(Math.sin(t * 5 + k))]); } return pts; };
  const brushes = ['brush', 'calligraphy1', 'calligraphy2', 'airbrush', 'oil', 'crayon', 'marker', 'natural-pencil', 'watercolour', 'pencil'];
  brushes.forEach((b, k) => cases.push({ name: 'paint ' + b, o: { tool: 'paint', brush: b, size: b === 'pencil' ? 3 : 14, opacity: 0.8, flow: 0.7, color: [200, 40, 30, 255], seed: 7 + k }, pts: path(k) }));
  cases.push({ name: 'paint pressure off', o: { tool: 'paint', brush: 'brush', size: 10, opacity: 1, flow: 1, color: [0, 0, 0, 255], pressureSize: false, seed: 3 }, pts: path(2) });
  cases.push({ name: 'paint pressure opacity', o: { tool: 'paint', brush: 'brush', size: 10, opacity: 0.9, flow: 0.8, color: [10, 120, 230, 255], pressureOpacity: true, seed: 4 }, pts: path(3) });
  cases.push({ name: 'paint hardness+spacing', o: { tool: 'paint', brush: 'brush', size: 18, opacity: 0.6, flow: 0.5, hardness: 0.3, spacing: 0.3, color: [20, 200, 40, 255], seed: 5 }, pts: path(4) });
  cases.push({ name: 'erase', o: { tool: 'erase', size: 12, opacity: 0.9, flow: 0.8, seed: 6 }, pts: path(5) });
  cases.push({ name: 'erase to colour', o: { tool: 'erase', size: 12, opacity: 1, flow: 1, eraseTo: [255, 255, 255, 255], seed: 6 }, pts: path(6) });
  cases.push({ name: 'clone', o: { tool: 'clone', size: 16, opacity: 1, flow: 1, source: [-20, 5], seed: 8 }, pts: path(7) });
  for (const t of ['heal', 'smudge', 'blur', 'sharpen', 'dodge', 'burn', 'sponge']) cases.push({ name: t, o: { tool: t, size: 12, opacity: 1, flow: 1, source: [-18, 4], strength: 0.6, exposure: 0.5, range: 'midtones', mode: 'saturate', seed: 9 }, pts: path(8) });
  cases.push({ name: 'mask paint', mask: true, o: { tool: 'paint', brush: 'brush', size: 12, opacity: 0.7, flow: 0.9, color: [255, 255, 255, 255], seed: 10 }, pts: path(9) });
  const sel = { width: 100, height: 70, data: new Uint8Array(7000) }; for (let y = 0; y < 70; y++) for (let x = 0; x < 100; x++) sel.data[y * 100 + x] = x < 50 ? 255 : x < 60 ? (60 - x) * 25 : 0;
  cases.push({ name: 'paint selection', o: { tool: 'paint', brush: 'brush', size: 12, opacity: 1, flow: 1, sel, color: [90, 10, 160, 255], seed: 12 }, pts: path(11) });
  cases.push({ name: 'paint lockAlpha', o: { tool: 'paint', brush: 'brush', size: 12, opacity: 1, flow: 1, lockAlpha: true, color: [250, 250, 0, 255], seed: 11 }, pts: path(10) });
  return cases;
}
// A textured RGBA picture with some transparency (so erase, clone and lockAlpha all matter).
export function testTarget(mask = false) {
  const W = 100, H = 70;
  if (mask) { const d = new Uint8Array(W * H); for (let i = 0; i < d.length; i++) d[i] = (i * 37) % 97; return { x: 0, y: 0, width: W, height: H, data: d }; }
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; d[o] = (x * 5 + y * 3) & 255; d[o + 1] = (128 + 100 * Math.sin(x / 7)) | 0; d[o + 2] = (y * 7) & 255; d[o + 3] = x > 85 ? 0 : x > 75 ? 128 : 255; }
  return { x: 0, y: 0, width: W, height: H, data: d };
}
export function fnv(bytes) { let h = 2166136261 >>> 0; for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16).padStart(8, '0'); }
export function runCase(Stroke, c, extra = {}) {
  const T = testTarget(!!c.mask), s = new Stroke({ target: T, ...c.o, ...extra });
  for (const [x, y, p] of c.pts) s.add(x, y, p);
  s.end();
  return fnv(T.data);
}

// fnv-1a of the target's bytes after each case, recorded with the engine of commit ccc45ee (before this change)
export const GOLDEN = Object.freeze({
 "paint brush": "1add9fc1",
 "paint calligraphy1": "a23bbc2e",
 "paint calligraphy2": "de8ce9b4",
 "paint airbrush": "86b6a76e",
 "paint oil": "fa220144",
 "paint crayon": "ca4b4046",
 "paint marker": "f0753c37",
 "paint natural-pencil": "6d48c361",
 "paint watercolour": "30769640",
 "paint pencil": "ec72a615",
 "paint pressure off": "ade40ee8",
 "paint pressure opacity": "bb50be20",
 "paint hardness+spacing": "e73b08b9",
 "erase": "a31d21fe",
 "erase to colour": "34055c65",
 "clone": "37767476",
 "heal": "24247a0b",
 "smudge": "6aa2721f",
 "blur": "cb401815",
 "sharpen": "efae307c",
 "dodge": "6c6d0901",
 "burn": "8492d03c",
 "sponge": "4f7aa745",
 "mask paint": "fa38add2",
 "paint selection": "ed8468c1",
 "paint lockAlpha": "f154ee29"
});
