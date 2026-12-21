// dxf-standard-geometry.mjs: a 4-corner SOLID/TRACE (bow-tie order in the file) becomes two triangles covering the quad.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/cad-assets/tests/dxf-solid.test.mjs
import assert from 'node:assert/strict';
import {parseDxf} from '../cadview/cadview.js';
import {displayPrimitives} from '../dxf-standard-geometry.mjs?v=203';
const dxf=(type,c)=>`0\nSECTION\n2\nENTITIES\n0\n${type}\n8\n0\n`+c.map((p,i)=>`1${i}\n${p[0]}\n2${i}\n${p[1]}\n3${i}\n0\n`).join('')+'0\nENDSEC\n0\nEOF\n';
const inTri=(q,[a,b,c])=>{const s=(p,u,v)=>(u[0]-p[0])*(v[1]-p[1])-(u[1]-p[1])*(v[0]-p[0]);const d1=s(q,a,b),d2=s(q,b,c),d3=s(q,c,a);return !((d1<0||d2<0||d3<0)&&(d1>0||d2>0||d3>0));};
function coverage(tris){let hit=0,N=100;for(let i=0;i<N;i++)for(let j=0;j<N;j++){const q=[(i+.5)/N,(j+.5)/N];if(tris.some(t=>inTri(q,t)))hit++;}return hit/N/N;}
for(const type of ['SOLID','TRACE']){
 // File corner order 1,2,3,4 = (0,0),(1,0),(0,1),(1,1): the DXF bow-tie convention for the unit square.
 const doc=parseDxf(dxf(type,[[0,0],[1,0],[0,1],[1,1]]));const tris=[...displayPrimitives(doc.entities[0],doc,()=>{})];
 assert.equal(tris.length,2);const cov=coverage(tris);assert.equal(cov,1,type+' covers the whole square, got '+cov);console.log(type,'quad -> 2 triangles, coverage',cov,'ok');}
{const doc=parseDxf(dxf('SOLID',[[0,0],[1,0],[0,1]]));const tris=[...displayPrimitives(doc.entities[0],doc,()=>{})];assert.equal(tris.length,1);console.log('3-corner SOLID -> 1 triangle ok');}
{const doc=parseDxf(dxf('3DFACE',[[0,0],[1,0],[1,1],[0,1]]));const tris=[...displayPrimitives(doc.entities[0],doc,()=>{})];assert.equal(coverage(tris),1);console.log('3DFACE (polygon order) unchanged ok');}
console.log('PASS dxf-solid');
