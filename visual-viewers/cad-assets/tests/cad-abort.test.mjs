// cad-viewer-dev2.js: closing mid-DWG-conversion stops the converter worker and removes its OPFS folder;
// aborting a mesh-less 3MF while its plate G-code toolpath is still mounting closes that viewer too.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/cad-assets/tests/cad-abort.test.mjs
import {installDom,fakeElement} from '../../kicad/tests/fake-env.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
process.on('unhandledRejection',()=>{}); // the 2D library import (DOM-only) is not used by these paths
const tick=ms=>new Promise(r=>setTimeout(r,ms));
const script=new URL('../../cad-viewer-dev2.js',import.meta.url);
installDom(script.href);Object.assign(globalThis.document,{readyState:'complete',getElementById:()=>null});
Object.assign(globalThis,{location:{protocol:'https:'},devicePixelRatio:1,window:globalThis,cancelAnimationFrame(){},requestAnimationFrame:()=>0});
const removed=[];Object.defineProperty(globalThis.navigator,'storage',{configurable:true,value:{async getDirectory(){return {async removeEntry(n){removed.push(n);}};}}});
const workers=[];globalThis.Worker=class{constructor(url){this.url=String(url);this.sent=[];workers.push(this);}postMessage(m){this.sent.push(m);
 if(m?.type==='open'&&/\.3mf$/.test(m.file?.name))setTimeout(()=>this.onmessage?.({data:{type:'error',error:'mesh failed'}}),0);}terminate(){this.terminated=true;}};
(0,eval)(readFileSync(script,'utf8'));const reg=globalThis.hmpVisualViewers;
const container=()=>{const c=fakeElement('div');return c;};
const walk=(e,f)=>{if(f(e))return e;for(const c of e.children||[]){const r=walk(c,f);if(r)return r;}return null;};
// A: abort while the DWG converter is running.
{const ac=new AbortController(),p=reg.get('dwg')(new File([new Uint8Array(64)],'plan.dwg'),container(),{signal:ac.signal});let err=null;p.catch(e=>err=e);
 await tick(20);const w=workers.find(w=>/dwg-to-dxf\.js(\?v=\d+)?$/.test(w.url));assert.ok(w,'converter started');const posted=w.sent[0];
 assert.match(posted.name,/^hmp-dwg-[0-9a-f-]{36}\.dwg$/);assert.equal(posted.size,64);
 ac.abort();await tick(10);assert.equal(err?.name,'AbortError');assert.ok(w.terminated,'converter worker terminated on abort');
 await tick(400);assert.ok(removed.includes(posted.name.slice(0,-4)),'OPFS scratch folder removed');
 console.log('A DWG abort: worker terminated, folder',posted.name.slice(0,-4),'removed: ok');}
// B: 3MF without a mesh -> the plate's G-code toolpath starts mounting by itself (streamed from the ZIP by entry name) -> aborted before it is ready.
{const zip=storedZip([['3D/3dmodel.model','<model/>'],['Metadata/plate_1.gcode','G1 X1 Y1\nG1 X2 Y2\n']]);
 const ac=new AbortController(),c=container(),p=reg.get('3mf')(new File([zip],'plate.3mf'),c,{signal:ac.signal});let err=null;p.catch(e=>err=e);
 let gw=null;for(let i=0;i<100&&!gw;i++){await tick(10);gw=workers.find(w=>w.sent.some(m=>m?.type==='open'&&m.format==='gcode'&&m.entry==='Metadata/plate_1.gcode'));}assert.ok(gw,'plate 1 G-code viewer started with its entry name');
 ac.abort();await tick(50);assert.equal(err?.name,'AbortError');assert.ok(gw.sent.some(m=>m?.type==='close'),'G-code sub-viewer closed on abort');
 console.log('B 3MF plate toolpath aborted while mounting: rejected AbortError, sub-viewer closed: ok');}
// C: abort during a normal (non-DWG) mount rejects instead of hanging.
{const ac=new AbortController(),p=reg.get('stl')(new File(['solid x\nendsolid x\n'],'a.stl'),container(),{signal:ac.signal});let err=null;p.catch(e=>err=e);
 await tick(20);const w=workers.at(-1);ac.abort();await tick(10);assert.equal(err?.name,'AbortError');assert.ok(w.sent.some(m=>m?.type==='close'));console.log('C STL abort mid-open: rejected AbortError, worker closed: ok');}
console.log('PASS cad-abort');process.exit(0);
function storedZip(items){const enc=new TextEncoder(),crcT=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;return c>>>0;});
 const crc=b=>{let c=~0;for(const x of b)c=crcT[(c^x)&255]^(c>>>8);return ~c>>>0;};const parts=[],central=[];let off=0;
 for(const [name,text] of items){const n=enc.encode(name),d=enc.encode(text),h=new DataView(new ArrayBuffer(30));h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint32(14,crc(d),true);h.setUint32(18,d.length,true);h.setUint32(22,d.length,true);h.setUint16(26,n.length,true);
  parts.push(new Uint8Array(h.buffer),n,d);const e=new DataView(new ArrayBuffer(46));e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);e.setUint16(6,20,true);e.setUint32(16,crc(d),true);e.setUint32(20,d.length,true);e.setUint32(24,d.length,true);e.setUint16(28,n.length,true);e.setUint32(42,off,true);central.push(new Uint8Array(e.buffer),n);off+=30+n.length+d.length;}
 const size=central.reduce((s,a)=>s+a.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,items.length,true);end.setUint16(10,items.length,true);end.setUint32(12,size,true);end.setUint32(16,off,true);return new Blob([...parts,...central,new Uint8Array(end.buffer)]);}
