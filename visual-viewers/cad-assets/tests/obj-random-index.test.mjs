// OBJ with faces that jump around a 600k-vertex mesh: paged-out vertex pages stay cached (LRU, 32 MiB), so the number of page reads
// is about the number of pages, not the number of faces.   Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/cad-assets/tests/obj-random-index.test.mjs
import assert from 'node:assert/strict';
import {parseMesh} from '../extra-geometry.mjs';
const files=new Map();let reads=0;
const dir={async getFileHandle(name,o){return {async createWritable(){const parts=[];return {async write(b){parts.push(b)},async close(){files.set(name,new Blob(parts))}}},async getFile(){reads++;return files.get(name)}}}};
const NV=600000,NF=60000;let seed=5;const rnd=n=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed%n};
const parts=[];for(let i=0;i<NV;i++)parts.push(`v ${i} ${i%7} ${i%13}\n`);for(let i=0;i<NF;i++)parts.push(`f ${1+rnd(NV)} ${1+rnd(NV)} ${1+rnd(NV)}\n`);
const file=new File(parts,'r.obj');let tris=0;const t=performance.now();
await parseMesh(file,'obj',dir,()=>{tris++});const ms=performance.now()-t;
const pages=Math.ceil(NV/4096);
console.log(`faces ${NF}, triangles ${tris}, page reads ${reads} (pages ${pages}), ${ms.toFixed(0)} ms`);
assert.equal(tris,NF);assert.ok(reads<=pages*1.2,'page reads bounded by about one per page, got '+reads);
console.log('PASS obj-random-index');
