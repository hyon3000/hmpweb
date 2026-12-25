// Adjustment layer kinds (Photoshop's Layer > New adjustment layer list). Each kind runs Paint's existing colour code:
// HMP's adjustments (paint-adjust.mjs: HMPVideoColor.still, HMPEditorFx) or the filter library (fx/adjust.mjs). No colour
// maths here. Every kind is a point operation (each pixel's new colour depends only on its old colour), so a part of the
// picture gives the same pixels as the whole: the screen can redo only the part that changed.
import { effectById, syncRunner, mixResult } from './common.mjs?v=983fb691';

const isSelective = e => /selective[-_ .]?colou?r/i.test(e.id) || /^selective colou?r/i.test(e.name || '');
// [kind, name, effect id or finder, extra]; null = a separator in the menu
export const KINDS = [
  ['brightness-contrast', 'Brightness and contrast', 'hmp:brightness-contrast'],
  ['levels', 'Levels', 'levels'],
  ['curves', 'Curves', 'hmp:curves'],
  ['exposure', 'Exposure', 'hmp:exposure'],
  null,
  ['vibrance', 'Vibrance', 'hmp:vibrance'],
  ['hue-saturation', 'Hue and saturation', 'hmp:hue-saturation'],
  ['color-balance', 'Colour balance', 'color-balance'],
  ['black-white', 'Black and white', 'black-white'],
  ['photo-filter', 'Photo filter', 'photo-filter'],
  ['channel-mixer', 'Channel mixer', 'channel-mixer'],
  ['lookup', 'Colour lookup', null],
  null,
  ['invert', 'Invert', 'hmp:invert', { params: [], fixed: { invert: 100 } }],
  ['posterize', 'Posterize', 'posterize'],
  ['threshold', 'Threshold', 'threshold'],
  ['gradient-map', 'Gradient map', 'gradient-map'],
  // Selective colour belongs to group E (checklist 117); it is offered as soon as an effect of that name is in the list.
  ['selective-color', 'Selective colour', isSelective],
].map(k => k && { kind: k[0], name: k[1], effect: k[2], ...(k[3] || {}) });
export const KIND = new Map(KINDS.filter(Boolean).map(k => [k.kind, k]));

// HMPEditorFx looks that only change colours (vignette, blur, pixelate and the like look at positions: not for layers)
const COLOUR_KEYS = new Set(['grayscale', 'sepia', 'temperature', 'tint', 'curve', 'invert', 'exposure', 'vibrance', 'shadows', 'highlights']);
export function colourLooks() {
  const P = globalThis.HMPEditorFx?.PRESETS || [];
  return P.filter(([id, , look]) => id !== 'none' && look && Object.keys(look).length && Object.keys(look).every(k => COLOUR_KEYS.has(k))).map(([id, name]) => [id, name]);
}

// What a kind needs: { kind, name, params, effects: [entries used] } or null when its code is not in this Paint.
export function resolveKind(kind, list) {
  const k = KIND.get(kind); if (!k || !list) return null;
  if (kind === 'lookup') {
    const look = effectById(list, 'hmp:look'), cube = effectById(list, 'lut-cube'), looks = look ? colourLooks() : [];
    if (!looks.length && !cube) return null;
    const choices = [...looks, ...(cube ? [['cube', 'From a .cube file']] : [])];
    return { ...k, look, cube, effects: [look, cube].filter(Boolean), params: [
      { key: 'preset', label: 'Look', type: 'choice', choices, default: choices[0][0] },
      ...(cube ? [{ key: 'cube', label: '.cube file (colour lookup table)', type: 'text', default: '' }] : []),
      { key: 'strength', label: 'Strength %', type: 'number', min: 0, max: 100, step: 1, default: 100 }] };
  }
  const e = typeof k.effect === 'function' ? list.find(k.effect) : effectById(list, k.effect);
  if (!e) return null;
  return { ...k, e, effects: [e], params: k.params ?? e.params ?? [] };
}
export const defaultParams = params => Object.fromEntries((params || []).map(p => [p.key, p.default && typeof p.default === 'object' ? JSON.parse(JSON.stringify(p.default)) : p.default]));

// img -> adjusted image (same size, alpha kept), or null while the code loads (onReady runs when it is there)
export function kindRunner(app, r, params, onReady) {
  if (!r) return null;
  const p = { ...defaultParams(r.params), ...(params || {}) };
  if (r.kind === 'lookup') {
    if (p.preset === 'cube') { const f = syncRunner(app, r.cube, onReady); return f && (img => f(img, { cube: p.cube, strength: p.strength })); }
    const f = syncRunner(app, r.look, onReady); if (!f) return null;
    const k = Math.max(0, Math.min(100, +p.strength || 0)) / 100;
    return img => mixResult(img, f(img, { preset: p.preset }), { opacity: k });
  }
  const f = syncRunner(app, r.e, onReady); if (!f) return null;
  const q = { ...p, ...(r.fixed || {}) };
  return img => f(img, q);
}
