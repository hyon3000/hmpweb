// The sharp effect pack: the code of the effects listed in pack-sharp.meta.mjs. The effects live in the pack-sharp-*.mjs files.
import { deblur } from './pack-sharp-deblur.mjs?v=a335c77d';
import { local } from './pack-sharp-local.mjs?v=31d45aef';
import { enlarge } from './pack-sharp-enlarge.mjs?v=154dce1f';
export const impl = { ...deblur, ...local, ...enlarge };
