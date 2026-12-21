// stream-dxf.js record batches and extra-geometry.mjs resident-vertex lookups: same results as the per-record / awaited paths.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/cad-assets/tests/cad-parse-fast.test.mjs
import assert from 'node:assert/strict';
import {records,recordBatches,inspectDxf} from '../stream-dxf.js?v=203';
import {parseMesh} from '../extra-geometry.mjs?v=203';
let seed=5;const r=n=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed%n;};
// DXF: >64 KB (several stream chunks), CRLF, sections, paper-space and 3D flags.
let s='﻿0\r\nSECTION\r\n2\r\nHEADER\r\n9\r\n$ACADVER\r\n1\r\nAC1027\r\n0\r\nENDSEC\r\n0\r\nSECTION\r\n2\r\nENTITIES\r\n';
for(let i=0;i<12000;i++)s+=['0\nLINE\n8\n0\n10\n1\n20\n2\n11\n3\n21\n4\n','0\nLINE\n8\n0\n10\n1\n20\n2\n30\n5\n11\n3\n21\n4\n','0\nCIRCLE\n8\n0\n67\n1\n10\n0\n20\n0\n40\n1\n','0\n3DSOLID\n8\n0\n1\nx\n','0\nWIPEOUT\n8\n0\n'][r(5)];
s+='0\r\nENDSEC\r\n0\r\nEOF\r\n';const f=new File([s],'a.dxf');assert.ok(f.size>200000);
const per=[];for await(const x of records(f))per.push(x);const flat=[];let batches=0;for await(const b of recordBatches(f)){batches++;flat.push(...b);}
assert.deepEqual(flat,per);assert.ok(batches>1&&batches<per.length);assert.equal(per.length,12000+5);
const info=await inspectDxf(f);assert.equal(info.three,true);assert.ok(info.paper>0&&info.solids>0&&info.unsupported>0);
assert.equal(per.find(x=>x.type==='LINE'&&!x.z).text,'0\nLINE\n8\n0\n10\n1\n20\n2\n11\n3\n21\n4\n');
console.log(`DXF records: ${per.length} records in ${batches} batches, identical to per-record iteration; flags ok`);
// OBJ: resident (sync) and positive/negative/slash indices give the same triangles as plain indexing.
let o='',V=[];for(let i=0;i<9000;i++){const v=[i,i*2,i%7];V.push(v);o+=`v ${v.join(' ')}\n`;}const want=[];
for(let i=0;i<3000;i++){const a=1+r(9000),b=-(1+r(9000)),c=1+r(9000);o+=`f ${a}/1 ${b}//2 ${c}/3/4\n`;want.push([V[a-1],V[9000+b],V[c-1]]);}
const got=[];await parseMesh(new File([o],'m.obj'),'obj',null,t=>{got.push(t);});assert.deepEqual(got,want);
await assert.rejects(parseMesh(new File(['v 0 0 0\nf 1 2 3\n'],'b.obj'),'obj',null,()=>{}),/Invalid mesh index/);
console.log('OBJ faces: 3000 triangles with +/-/slash indices exact; bad index still rejected');
console.log('PASS cad-parse-fast');
