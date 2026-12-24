// Over the detail budget sub-pixel triangles also get a dot; without the flag the packed arrays are exactly as before.
import assert from 'node:assert/strict';
import '../cad-depth.js';
const {packFrame,software}=globalThis.HMPCadDepth;
const v={center:[0,0,0],right:[1,0,0],up:[0,1,0],forward:[0,0,1],w:200,h:200,scale:1};
// triangle 0: 40 px wide (large); triangles 1,2: 0.5 px (sub-pixel); one segment
const pts=new Float64Array(4*9);pts.set([-50,-50,0, -10,-50,0, -50,-10,0, 0,0,1, 0.5,0,1, 0,0.5,1, 20,20,2, 20.4,20,2, 20,20.4,2, 0,0,0, 30,30,0, 0,0,0]);
const fr={n:4,pts,cnt:Uint8Array.from([3,3,3,2]),col:Uint8Array.from([255,0,0,1, 0,255,0,1, 0,0,255,1, 0,0,0,0])};
const a=packFrame(fr,v,0,{}),a2=packFrame(fr,v,0,{dots:false});
assert.equal(a.points,undefined);assert.deepEqual([...a.triangles],[...a2.triangles]);assert.deepEqual([...a.lines],[...a2.lines]);assert.equal(a.triangles.length,3*3*6);
const b=packFrame(fr,v,0,{dots:true});
assert.deepEqual([...b.triangles],[...a.triangles]);assert.deepEqual([...b.lines],[...a.lines]);   // dots add, never change
assert.equal(b.points.length,2*6,'two sub-pixel triangles give two dots');
assert.ok(Math.abs(b.points[0]-100.17)<.01&&Math.abs(b.points[1]-99.83)<.01);
assert.ok(b.points[3]>0&&b.points[4]===0&&b.points[5]===0||b.points[3]===0);
// nothing sub-pixel: no dots even when enabled
const big={n:1,pts:pts.slice(0,9),cnt:Uint8Array.of(3),col:Uint8Array.of(255,0,0,1)};
assert.equal(packFrame(big,v,0,{dots:true}).points.length,0);
// CPU fallback draws a 2x2 block per dot
const px=software(200,200,200,200,new Float32Array(0),new Float32Array(0),Float32Array.of(50,60,0,1,0,0));
let red=0;for(let i=0;i<px.length;i+=4)if(px[i]===255&&px[i+1]===0)red++;assert.equal(red,4);
console.log('cad-depth-dots: ok');
