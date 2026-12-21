// image-viewer-dev2.js: an animated WebP opened by raster-webp-anim.js is closed when the GIF player mount throws.
// (Kept with the CAD/viewer tests; image viewer has no tests folder of its own.)
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/cad-assets/tests/webp-anim-close.test.mjs
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
let closed=0,mounted=0;
globalThis.document={currentScript:null,createElement:()=>({style:{},append(){},remove(){}}),head:{append(){}}};
globalThis.HMPWebpAnim={isAnimated:async()=>true,open:async()=>({width:4,height:4,close:async()=>{closed++;}})};
globalThis.HMPGif={mount(){mounted++;throw Error('player failed');}};
const warn=console.warn;console.warn=()=>{};
(0,eval)(readFileSync(new URL('../../image-viewer-dev2.js',import.meta.url),'utf8'));
const p=globalThis.mountImageFile(new File([new Uint8Array(32)],'a.webp'),{append(){},appendChild(){},style:{}},{});p.catch(()=>{});
await new Promise(r=>setTimeout(r,200));console.warn=warn;
assert.equal(mounted,1,'GIF player mount was attempted');assert.equal(closed,1,'opened animation closed after the mount failure');
console.log('webp anim: gif.mount threw -> animation closed: ok\nPASS webp-anim-close');process.exit(0);
