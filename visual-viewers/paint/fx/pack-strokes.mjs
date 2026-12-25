// The strokes effect pack: the code of the effects listed in pack-strokes.meta.mjs. Helpers come from core.mjs and the other filter files.
import { impl as brush } from './pack-strokes-brush.mjs?v=71123dfb';
import { impl as texture } from './pack-strokes-texture.mjs?v=f98f03f5';
import { impl as distort } from './pack-strokes-distort.mjs?v=5ded47dd';
export const impl = { ...brush, ...texture, ...distort };
