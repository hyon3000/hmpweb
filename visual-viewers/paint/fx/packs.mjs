// Effect packs. Each pack is two files owned by one agent: pack-<name>.meta.mjs (META, every entry with mod 'pack-<name>')
// and pack-<name>.mjs (export const impl = { '<id>': (img, params, opts) => img }). Only this list names them.
import { META as sharp } from './pack-sharp.meta.mjs?v=743d2287';
import { META as artistic } from './pack-artistic.meta.mjs?v=9697f370';
import { META as sketch } from './pack-sketch.meta.mjs?v=4f5e0e74';
import { META as strokes } from './pack-strokes.meta.mjs?v=889383be';
import { META as comic } from './pack-comic.meta.mjs?v=c637b57e';
import { META as tone } from './pack-tone.meta.mjs?v=3d6582eb';
import { META as lens } from './pack-lens.meta.mjs?v=ad9c2c7a';
import { META as scene } from './pack-scene.meta.mjs?v=8eb81f58';
import { META as geometry } from './pack-geometry.meta.mjs?v=861634d2';
export const PACK_META = [...sharp, ...artistic, ...sketch, ...strokes, ...comic, ...tone, ...lens, ...scene, ...geometry];
export const PACK_MODS = {
  'pack-sharp': () => import('./pack-sharp.mjs?v=7840860f'),
  'pack-artistic': () => import('./pack-artistic.mjs?v=5d862c4b'),
  'pack-sketch': () => import('./pack-sketch.mjs?v=796eb230'),
  'pack-strokes': () => import('./pack-strokes.mjs?v=b9ff5f75'),
  'pack-comic': () => import('./pack-comic.mjs?v=5b268c11'),
  'pack-tone': () => import('./pack-tone.mjs?v=581de64e'),
  'pack-lens': () => import('./pack-lens.mjs?v=dc916488'),
  'pack-scene': () => import('./pack-scene.mjs?v=929b7cec'),
  'pack-geometry': () => import('./pack-geometry.mjs?v=e8f172db'),
};
