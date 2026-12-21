// KiCad/Gerber open: worker progress heartbeat + viewer stall watchdog (no hard timeout).
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code visual-viewers/kicad/tests/kicad-progress.test.mjs [MB]
import {memoryOpfs,installDom} from './fake-env.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const MB=+process.argv[2]||6;
export function gerber(mb){const parts=['%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.150000*%\nD10*\nX0Y0D02*\n'];let bytes=0,i=0;while(bytes<mb*1048576){let s='';for(let k=0;k<2000;k++,i++)s+=`X${(i*7919)%100000000}Y${(i*104729)%100000000}D0${i%3?1:2}*\n`;parts.push(s);bytes+=s.length;}parts.push('M02*\n');return new File(parts,'big.gtl');}
Object.defineProperty(globalThis.navigator,'storage',{value:memoryOpfs(),configurable:true});
// A: worker posts monotonic read progress during a long parse, then ready.
{const msgs=[];globalThis.self={postMessage:m=>msgs.push(m)};await import('../worker.mjs');const file=gerber(MB),t=performance.now();
 self.onmessage({data:{type:'open',file,session:'t1'}});
 while(!msgs.some(m=>m.type==='ready'||m.type==='error'))await new Promise(r=>setTimeout(r,20));
 const dt=(performance.now()-t)/1000,err=msgs.find(m=>m.type==='error');assert.ok(!err,err?.error);
 const prog=msgs.filter(m=>m.type==='progress'&&m.phase==='read');let prev=-1;for(const p of prog){assert.ok(p.bytes>=prev&&p.bytes<=p.total&&p.total===file.size);prev=p.bytes;}
 assert.ok(prog.length>=Math.floor(dt/0.25)-2,`expected ~${Math.floor(dt/.25)} heartbeats, got ${prog.length}`);
 const ready=msgs.find(m=>m.type==='ready');console.log(`A worker: ${(file.size/1048576).toFixed(1)} MB in ${dt.toFixed(2)} s (${(file.size/1048576/dt).toFixed(2)} MB/s), ${ready.stats.count} objects, ${prog.length} progress beats: ok`);
 self.onmessage({data:{type:'close'}});while(!msgs.some(m=>m.type==='closed'))await new Promise(r=>setTimeout(r,10));}
// B: viewer keeps waiting while progress arrives (beyond the stall window), fails friendly only on a genuine stall.
{installDom(new URL('../../kicad-viewer.js',import.meta.url).href);globalThis.hmpKiCadStallMs=300;let workers=[];
 globalThis.Worker=class{constructor(){workers.push(this);this.sent=[];}postMessage(m){this.sent.push(m);if(m.type==='close')setTimeout(()=>this.onmessage?.({data:{type:'closed'}}),0);}terminate(){this.dead=true;}};
 (0,eval)(readFileSync(new URL('../../kicad-viewer.js',import.meta.url),'utf8'));const mount=globalThis.hmpVisualViewers.get('gtl');
 const file={name:'big.gtl',size:1e9};
 // B1: 1.2 s of progress (4x the stall window), then ready + frame -> resolves.
 let p=mount(file,{append(){}}),w=workers.at(-1),settled=null;p.then(()=>settled='ok',e=>settled=e);
 for(let i=0;i<12;i++){await new Promise(r=>setTimeout(r,100));w.onmessage({data:{type:'progress',phase:'read',bytes:i*1e8,total:1e9}});}
 assert.equal(settled,null,'must not time out while progress continues');
 w.onmessage({data:{type:'ready',bounds:[0,0,10,10],layers:[{name:'big.gtl',color:'#fff',opacity:1,visible:true}],warnings:[],stats:{count:5}}});
 await new Promise(r=>setTimeout(r,80));const req=w.sent.find(m=>m.type==='render');assert.ok(req,'render requested');
 w.onmessage({data:{type:'frame',id:req.id,bitmap:{close(){}},drawn:5,view:req.view}});await new Promise(r=>setTimeout(r,10));
 assert.equal(settled,'ok');console.log('B1 viewer: progress for 4x stall window then frame -> opened: ok');
 // B2: no progress at all -> friendly rejection after the stall window, worker closed.
 p=mount(file,{append(){}});w=workers.at(-1);settled=null;p.then(()=>settled='ok',e=>settled=e);
 await new Promise(r=>setTimeout(r,450));assert.ok(settled instanceof Error&&settled.hmpFriendly,'friendly stall error');
 assert.match(settled.message,/stopped responding/);assert.ok(!/timed out|parser/i.test(settled.message));
 assert.ok(w.sent.some(m=>m.type==='close'),'worker asked to close');console.log('B2 viewer: genuine stall -> friendly message:',JSON.stringify(settled.message));
 // B3: worker error before first frame -> friendly text, raw text not shown.
 p=mount(file,{append(){}});w=workers.at(-1);settled=null;p.then(()=>settled='ok',e=>settled=e);
 w.onmessage({data:{type:'error',error:'big.gtl: Unknown Gerber command XYZ'}});await new Promise(r=>setTimeout(r,10));
 assert.ok(settled?.hmpFriendly&&!/Unknown Gerber/.test(settled.message));console.log('B3 viewer: raw worker error hidden: ok');}
console.log('PASS kicad-progress');process.exit(0);
