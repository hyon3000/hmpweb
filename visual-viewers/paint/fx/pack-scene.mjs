// The scene effect pack: the code of the effects listed in pack-scene.meta.mjs. Helpers come from core.mjs and the other filter files.
import { impl as light } from './pack-scene-light.mjs?v=0';
import { impl as weather } from './pack-scene-weather.mjs?v=0';
import { impl as frames } from './pack-scene-frames.mjs?v=0';
export const impl = { ...light, ...weather, ...frames };
