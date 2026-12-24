// Effect packs. Each pack is two files owned by one agent: pack-<name>.meta.mjs (META, every entry with mod 'pack-<name>')
// and pack-<name>.mjs (export const impl = { '<id>': (img, params, opts) => img }). Only this list names them.
import { META as sharp } from './pack-sharp.meta.mjs?v=0';
import { META as artistic } from './pack-artistic.meta.mjs?v=0';
import { META as sketch } from './pack-sketch.meta.mjs?v=0';
import { META as strokes } from './pack-strokes.meta.mjs?v=0';
import { META as comic } from './pack-comic.meta.mjs?v=0';
import { META as tone } from './pack-tone.meta.mjs?v=0';
import { META as lens } from './pack-lens.meta.mjs?v=0';
import { META as scene } from './pack-scene.meta.mjs?v=0';
import { META as geometry } from './pack-geometry.meta.mjs?v=0';
export const PACK_META = [...sharp, ...artistic, ...sketch, ...strokes, ...comic, ...tone, ...lens, ...scene, ...geometry];
export const PACK_MODS = {
  'pack-sharp': () => import('./pack-sharp.mjs?v=0'),
  'pack-artistic': () => import('./pack-artistic.mjs?v=0'),
  'pack-sketch': () => import('./pack-sketch.mjs?v=0'),
  'pack-strokes': () => import('./pack-strokes.mjs?v=0'),
  'pack-comic': () => import('./pack-comic.mjs?v=0'),
  'pack-tone': () => import('./pack-tone.mjs?v=0'),
  'pack-lens': () => import('./pack-lens.mjs?v=0'),
  'pack-scene': () => import('./pack-scene.mjs?v=0'),
  'pack-geometry': () => import('./pack-geometry.mjs?v=0'),
};
