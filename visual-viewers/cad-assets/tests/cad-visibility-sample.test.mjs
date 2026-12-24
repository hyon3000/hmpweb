// Over the primitive budget the viewer shows an even sample of the whole model, not the nearest slab; under the budget nothing changes.
import assert from 'node:assert/strict';
import {selectVisible3,selectVisibleFrame} from '../cad-visibility.mjs';
const v={w:1280,h:800};
// 300x300 small triangles on a plane tilted so that depth grows with y (an oblique view: the "nearest" ones are a band at the bottom)
const N=300,tris=[];for(let i=0;i<N;i++)for(let j=0;j<N;j++){const x=100+i*3.5,y=50+j*2.3,z=j;tris.push([[x,y,z],[x+2,y,z],[x,y+1.5,z]]);}
const scan=async visit=>{for(const t of tris)visit(t,t);return true;};
scan.reuses=false;
const spread=objs=>{const rows=new Set(),cols=new Set();for(const o of objs){rows.add(Math.floor(o[0][1]/80));cols.add(Math.floor(o[0][0]/128));}return [rows.size,cols.size];};
let r=await selectVisible3(scan,v,2000,0,()=>false,true);
assert.equal(r.objects.length,2000);assert.ok(r.limited);
let [rows,cols]=spread(r.objects);assert.ok(rows>=9&&cols>=9,'sample covers the screen: '+rows+'x'+cols);
// the old behaviour (nearest only) would be one band: occlusion off keeps it
r=await selectVisible3(scan,v,2000,0,()=>false,false);[rows]=spread(r.objects);assert.ok(rows<=3,'without occlusion/bins the old nearest slab is kept: '+rows);
// typed variant gives the same kind of sample
r=await selectVisibleFrame(scan,v,2000,0,()=>false,true);assert.equal(r.fr.n,2000);{const rs=new Set();for(let i=0;i<r.fr.n;i++)rs.add(Math.floor(r.fr.pts[i*9+1]/80));assert.ok(rs.size>=9,'typed rows '+rs.size);}
// at most the budget fits: everything is kept (exactly as before)
r=await selectVisible3(scan,v,N*N,0,()=>false,true);assert.equal(r.objects.length,N*N);r=await selectVisibleFrame(scan,v,N*N,0,()=>false,true);assert.equal(r.fr.n,N*N);
// zoomed in (few candidates in view): all of them are kept even if the whole model is far over the budget
{const z={w:1280,h:800};const part=async visit=>{for(const t of tris)if(t[0][0]<400&&t[0][1]<200)visit(t,t);return true;};part.reuses=false;const k=await selectVisible3(part,z,2000,0,()=>false,true);const n=tris.filter(t=>t[0][0]<400&&t[0][1]<200).length;assert.equal(k.objects.length,Math.min(n,2000));}
console.log('cad-visibility-sample: ok');
