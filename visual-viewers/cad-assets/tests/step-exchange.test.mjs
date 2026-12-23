// exchange-worker.js with a fake Open CASCADE kernel (synthetic data only):
//  - a face that meshes to zero triangles no longer kills the whole STEP file: the rest is written and a friendly note is posted
//  - an empty face is filled from a retry at another tolerance (the rest keeps the default-quality mesh)
//  - per-face OCCT colours are written as 0x8000|RGB555 facet attributes behind an 'HMPSTLCOLOR1' header marker
//  - if nothing can be meshed the error stays a plain sentence
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src=readFileSync(new URL('../exchange-worker.js',import.meta.url),'utf8');
function mesh(faceTris){ // faceTris: triangles per face (0 = unmeshable)
  const n=faceTris.reduce((a,b)=>a+b,0),pos=new Float32Array(9*Math.max(n,1)),idx=new Uint32Array(3*n);
  for(let i=0;i<n;i++){pos.set([i,0,0,i,1,0,i,0,1],9*i);idx.set([3*i,3*i+1,3*i+2],3*i);}
  let at=0;const faces=faceTris.map(t=>{const f={first:at,last:at+t-1,color:null};at+=t;return f;});
  return {success:true,meshes:[{attributes:{position:{array:pos}},index:{array:idx},brep_faces:faces}]};
}
async function run(results){
  const posted=[],calls=[];let i=0;
  const ctx={self:{location:{href:'https://x/cad-assets/exchange-worker.js'},navigator:{deviceMemory:8},postMessage:m=>posted.push(m)},importScripts(){ctx.occtimportjs=async()=>({ReadStepFile:(b,p)=>{calls.push(p);return results[Math.min(i++,results.length-1)];}});},
    URL,Blob,TextEncoder,Uint8Array,DataView,Number,Math,Object,Error,JSON,Array,Promise,console};
  ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(src,ctx);
  await ctx.self.onmessage({data:{file:new Blob([new Uint8Array(200)]),extension:'step'}});
  return {last:posted.at(-1),calls};
}
let r=await run([mesh([4,0,3])]);
assert.equal(r.calls.length,8,'tries the default plus every retry tolerance when a face stays empty');
assert.ok(!r.last.error,'one empty face is not fatal: '+r.last.error);
assert.equal(r.last.count,7);assert.equal(r.last.faces,2);assert.equal(r.last.skipped,1);
assert.match(r.last.note,/1 of 3 surfaces could not be meshed/);
assert.equal(r.last.mesh.size,84+7*50);
r=await run([mesh([4,0,3]),mesh([4,2,3])]);
assert.equal(r.calls.length,2,'stops retrying once every face is meshed');
assert.equal(r.last.skipped,0);assert.equal(r.last.note,undefined);assert.equal(r.last.count,9,'4+3 default triangles plus the 2 borrowed for the empty face');assert.equal(r.last.faces,3);
r=await run([mesh([5,6])]);
{const m=mesh([2,3]);m.meshes[0].brep_faces[0].color=[1,0,0];m.meshes[0].color=[0,0,1];r=await run([m]);assert.ok(!r.last.error,r.last.error);const buf=new Uint8Array(await r.last.mesh.arrayBuffer()),dv=new DataView(buf.buffer);
 assert.equal(new TextDecoder().decode(buf.slice(0,12)),'HMPSTLCOLOR1');assert.equal(dv.getUint16(84+48,true),0x8000|31<<10,'face colour red');assert.equal(dv.getUint16(84+2*50+48,true),0x8000|31,'mesh colour blue');}
r=await run([mesh([5,6])]);assert.equal(r.calls.length,1);assert.equal(r.last.note,undefined);
r=await run([mesh([0,0])]);
assert.match(r.last.error,/no tessellated surfaces/);assert.ok(!/OCCT|undefined|\[object/.test(r.last.error)||/tessellated/.test(r.last.error));
r=await run([{success:false}]);assert.match(r.last.error,/could not parse/);
console.log('step-exchange: ok');
