// The sharp effect pack: the code of the effects listed in pack-sharp.meta.mjs. The effects live in the pack-sharp-*.mjs files.
import { deblur } from './pack-sharp-deblur.mjs?v=0';
import { local } from './pack-sharp-local.mjs?v=0';
import { enlarge } from './pack-sharp-enlarge.mjs?v=0';
export const impl = { ...deblur, ...local, ...enlarge };
