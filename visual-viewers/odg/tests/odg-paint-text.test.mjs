// ODG painter/text fixes: broken long word keeps its place, fill-image reference point, hatch angle units, late decode reply closed.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/odg/tests/odg-paint-text.test.mjs
import assert from 'node:assert/strict';
import {layout} from '../odg-text.mjs?v=221';
import {Painter} from '../odg-paint.mjs?v=221';
const log=[];const ctx=new Proxy({measureText:t=>({width:10*t.length})},{get(o,k){if(k in o)return o[k];return (...a)=>{log.push([k,...a]);};},set(o,k,v){o[k]=v;return true;}});
// 1. A word wider than the line is split; its rest must come before the words that follow it.
{const fi={font:'10px t',size:10,ls:0};const {lines}=layout(ctx,[{runs:[{t:'AAAAAAAAAAAAAAAAAAAA BB CC',fi}],pp:{},fi,label:null,listIndent:0}],100);
 const text=lines.map(l=>l.atoms.map(a=>a.t).join(''));assert.equal(text.join('|').replace(/\|/g,''),'AAAAAAAAAAAAAAAAAAAA BB CC','reading order kept: '+JSON.stringify(text));
 console.log('long word split keeps order:',JSON.stringify(text),'ok');}
const p=new Painter(ctx,null,{S:1,ox:0,oy:0,ww:100,wh:100});
// 2. draw:fill-image-ref-point: 'top' = top centre, 'left' = middle left, 'center', 'bottom-right'.
{const at=ref=>{log.length=0;p.bitmapFill({width:10,height:10},{repeat:'no-repeat',ref},[0,0,100,100]);const d=log.find(c=>c[0]==='drawImage');return [d[2],d[3]];};
 assert.deepEqual(at('top'),[45,0]);assert.deepEqual(at('left'),[0,45]);assert.deepEqual(at('center'),[45,45]);assert.deepEqual(at('top-left'),[0,0]);assert.deepEqual(at('bottom-right'),[90,90]);assert.deepEqual(at('bottom'),[45,90]);
 console.log('fill-image-ref-point positions: ok');}
// 3. Hatch angle with a unit ('45deg') is not divided by 10; unitless stays tenths of a degree.
{const rot=v=>{log.length=0;p.hatch({'draw:rotation':v,'draw:distance':'0.5cm'},[0,0,50,50]);return log.find(c=>c[0]==='rotate')[1];};
 assert.ok(Math.abs(rot('45deg')+Math.PI/4)<1e-9,'45deg');assert.ok(Math.abs(rot('450')+Math.PI/4)<1e-9,'450 tenths');console.log('hatch rotation units: ok');}
// 4. A decode reply that arrives after the worker stopped waiting is closed.
{let closed=0;globalThis.self={postMessage(){}};globalThis.postMessage=()=>{};await import('../odg-worker.mjs?v=221');
 await self.onmessage({data:{type:'decoded',rid:987654,bitmap:{close(){closed++;}}}});assert.equal(closed,1);console.log('late decode bitmap closed: ok');}
console.log('PASS odg-paint-text');process.exit(0);
