// Paint: the Adjustments and Filters menus. Two sources, one implementation per job:
//  1. HMP's own picture adjustments, reused as they are:
//     - brightness, contrast, saturation, hue and gamma = the still-picture colour of hmp-video-color.js
//       (HMPVideoColor.still: the same code as the image viewer's Save As with effects);
//     - exposure, white balance, shadows / highlights, vibrance, curves, black and white, sepia, invert, blur, sharpen,
//       vignette, pixelate, chroma key and the looks = the media editor's pixel looks of hmp-editor-fx.js (HMPEditorFx.process).
//  2. The filter library visual-viewers/paint/fx/index.mjs (levels, colour balance, noise, distort, stylize...), loaded
//     on first use; while it is not there, its menus show a friendly note.
// Every adjustment works on a plain image { width, height, data } and can be limited to a soft selection mask.

const still = () => globalThis.HMPVideoColor?.still;
const looks = () => { const f = globalThis.HMPEditorFx; return f && typeof f.process === 'function' ? f : null; };
const COLOR = { brightness: 100, contrast: 100, saturation: 100, gamma: 1, hue: 0 };
const num = (key, label, min, max, step, def, unit = '') => ({ key, label, type: step >= 1 && Number.isInteger(step) ? 'int' : 'number', min, max, step, default: def, unit });

// Parameter specs come from the existing modules' own tables (their ranges and defaults).
function colorParams(keys) {
  const c = globalThis.HMPVideoColor?.controls || {};
  const labels = { brightness: 'Brightness (%)', contrast: 'Contrast (%)', saturation: 'Saturation (%)', gamma: 'Gamma', hue: 'Hue (degrees)' };
  return keys.map(k => num(k, labels[k], c[k]?.min ?? 0, c[k]?.max ?? 200, c[k]?.step ?? 1, c[k]?.value ?? COLOR[k]));
}
function lookParams(keys) {
  const S = looks()?.SPEC || {};
  return keys.map(k => num(k, S[k]?.label || k, S[k]?.min ?? 0, S[k]?.max ?? 100, S[k]?.step ?? 1, S[k]?.value ?? 0));
}

// The HMP adjustments. kind 'color' runs HMPVideoColor.still, kind 'look' runs HMPEditorFx.process.
// menu: 'adjust' (Adjustments menu) or 'filter' (Filters menu).
export function hmpList() {
  const L = looks();
  const curveChoices = (L?.CURVES || []).map(([id, name]) => [id, name]);
  const presetChoices = (L?.PRESETS || []).filter(([id]) => id !== 'none' && id !== 'mirror' && id !== 'flip').map(([id, name]) => [id, name]);
  const list = [
    { id: 'hmp:brightness-contrast', name: 'Brightness and contrast', menu: 'adjust', kind: 'color', params: colorParams(['brightness', 'contrast']) },
    { id: 'hmp:hue-saturation', name: 'Hue and saturation', menu: 'adjust', kind: 'color', params: colorParams(['hue', 'saturation']) },
    { id: 'hmp:gamma', name: 'Gamma', menu: 'adjust', kind: 'color', params: colorParams(['gamma']) },
    { id: 'hmp:color', name: 'Colour (all five settings)', menu: 'adjust', kind: 'color', params: colorParams(['brightness', 'contrast', 'saturation', 'hue', 'gamma']) },
    { id: 'hmp:exposure', name: 'Exposure', menu: 'adjust', kind: 'look', params: lookParams(['exposure']) },
    { id: 'hmp:white-balance', name: 'White balance (temperature and tint)', menu: 'adjust', kind: 'look', params: lookParams(['temperature', 'tint']) },
    { id: 'hmp:shadows-highlights', name: 'Shadows and highlights', menu: 'adjust', kind: 'look', params: lookParams(['shadows', 'highlights']) },
    { id: 'hmp:vibrance', name: 'Vibrance', menu: 'adjust', kind: 'look', params: lookParams(['vibrance']) },
    { id: 'hmp:curves', name: 'Curves', menu: 'adjust', kind: 'look', params: [{ key: 'curve', label: 'Curve', type: 'curve', default: [{ x: 0, y: 0 }, { x: 1, y: 1 }], presets: L?.CURVES || [] }], curveChoices },
    { id: 'hmp:grayscale', name: 'Black and white', menu: 'adjust', kind: 'look', params: lookParams(['grayscale']).map(p => ({ ...p, default: 100 })) },
    { id: 'hmp:sepia', name: 'Sepia', menu: 'adjust', kind: 'look', params: lookParams(['sepia']).map(p => ({ ...p, default: 100 })) },
    { id: 'hmp:invert', name: 'Invert colours', menu: 'adjust', kind: 'look', params: lookParams(['invert']).map(p => ({ ...p, default: 100 })), instant: true },
    { id: 'hmp:chroma-key', name: 'Remove green or blue screen', menu: 'adjust', kind: 'look', params: [{ key: 'key', label: 'Screen colour', type: 'choice', choices: [['green', 'Green'], ['blue', 'Blue']], default: 'green' }, ...lookParams(['keyTolerance', 'keySpill'])] },
    { id: 'hmp:look', name: 'Looks (vintage, warm, cool...)', menu: 'adjust', kind: 'look', params: [{ key: 'preset', label: 'Look', type: 'choice', choices: presetChoices, default: presetChoices[0]?.[0] || 'grayscale' }] },
    { id: 'hmp:blur', name: 'Blur', menu: 'filter', group: 'Blur', kind: 'look', params: lookParams(['blur']).map(p => ({ ...p, default: 6 })) },
    { id: 'hmp:sharpen', name: 'Sharpen', menu: 'filter', group: 'Sharpen', kind: 'look', params: lookParams(['sharpen']).map(p => ({ ...p, default: 50 })) },
    { id: 'hmp:pixelate', name: 'Pixelate', menu: 'filter', group: 'Pixelate', kind: 'look', params: lookParams(['pixelate']).map(p => ({ ...p, default: 8 })) },
    { id: 'hmp:vignette', name: 'Vignette', menu: 'filter', group: 'Light', kind: 'look', params: lookParams(['vignette']).map(p => ({ ...p, default: 50 })) },
  ];
  return list.map(a => ({ ...a, source: 'hmp', preview: true, available: a.kind === 'color' ? !!still() : !!L }));
}
export const defaultsOf = meta => Object.fromEntries((meta.params || []).map(p => [p.key, Array.isArray(p.default) ? p.default.map(x => ({ ...x })) : p.default]));

// Runs an HMP adjustment on img in place (and returns it). params: values by key (missing ones take the defaults).
export function runHmp(meta, img, params = {}, scratch = {}) {
  const p = { ...defaultsOf(meta), ...params };
  if (meta.kind === 'color') {
    const S = still();
    if (!S) throw friendly('This adjustment is not available right now. Please reload the page.');
    S.apply(img.data, img.width, img.height, { ...COLOR, ...pick(p, Object.keys(COLOR)) }, scratch, true);
    return img;
  }
  const L = looks();
  if (!L) throw friendly('This adjustment is not available right now. Please reload the page.');
  let look;
  if (meta.id === 'hmp:look') look = L.applyPreset(p.preset) || {};
  else if (meta.id === 'hmp:curves') look = { curve: normCurve(p.curve) };
  else if (meta.id === 'hmp:chroma-key') look = { key: p.key === 'blue' ? 'blue' : 'green', keyTolerance: p.keyTolerance, keySpill: p.keySpill };
  else look = pick(p, meta.params.map(x => x.key));
  const fp = L.params(look);
  fp.mirror = false; fp.flip = false; // mirror and flip are drawing transforms in the media editor; Paint has its own Flip commands
  if (L.active(fp)) L.process(img, img.width, img.height, fp);
  if (img.width * img.height > 4e6) L.release?.();
  return img;
}
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const friendly = m => Object.assign(new Error(m), { friendly: true });
// Curve points sorted by x, clamped to 0..1, with the end points present.
export function normCurve(points) {
  const pts = (Array.isArray(points) ? points : []).map(q => ({ x: Math.max(0, Math.min(1, +q.x || 0)), y: Math.max(0, Math.min(1, +q.y || 0)) })).sort((a, b) => a.x - b.x);
  if (!pts.length || pts[0].x > 0) pts.unshift({ x: 0, y: pts.length ? pts[0].y : 0 });
  if (pts.at(-1).x < 1) pts.push({ x: 1, y: pts.at(-1).y });
  return pts;
}

// Blends adjusted pixels back over the originals by a soft mask (Uint8Array of the same size, 255 = fully adjusted).
export function blendByMask(orig, adjusted, mask) {
  if (!mask) return adjusted;
  const o = orig.data, a = adjusted.data;
  for (let p = 0; p < mask.length; p++) {
    const m = mask[p];
    if (m === 255) continue;
    const i = p * 4;
    if (m === 0) { a[i] = o[i]; a[i + 1] = o[i + 1]; a[i + 2] = o[i + 2]; a[i + 3] = o[i + 3]; continue; }
    const k = m / 255;
    for (let c = 0; c < 4; c++) a[i + c] = o[i + c] + (a[i + c] - o[i + c]) * k;
  }
  return adjusted;
}

/* ---------- the fx library (built in parallel; may be missing) ---------- */
let fxModule = null, fxTried = null;
export async function loadFx() {
  if (fxModule) return fxModule;
  fxTried ||= import('./fx/index.mjs?v=de288e9c').then(m => (fxModule = m), () => null);
  return fxTried;
}
export const STILL_ADDING = 'This part of Paint is still being added.';
export async function fxList() {
  const m = await loadFx();
  if (!m?.list) return null;
  try { return (await m.list()).map(x => ({ ...x, source: 'fx', menu: x.group === 'Adjust' ? 'adjust' : 'filter' })); } catch { return null; }
}
