import {parseMesh,parsePly,gcodeSource,parseGcode} from './extra-geometry.mjs?v=202';
import {displayPrimitives} from './dxf-standard-geometry.mjs';
import {openMeshDxf,UnsupportedMesh} from './mesh-dxf-index.mjs';
import {selectVisible3} from './cad-visibility.mjs';
import {readThreeMf} from './mesh-3mf.mjs?v=202';

import {inspectDxf,entityBatches} from './stream-dxf.js';
import {parseDxf,SpatialIndex} from './cadview/cadview.js';
let threeStore=null,hiddenParts=new Set();
let inputFormat=null,mesh=null,pages=[], doc=null, source=null, root=null, dir=null, pending=null, running=false, closed=false, mode=2, bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity], total=0, unsupported=0;
const CHUNK=4096, MAX2=25000, MAX3=100000;
const xyz=p=>[+p?.x||0,+p?.y||0,+p?.z||0];
const valid=p=>p.every(Number.isFinite);
function extend(b,p){for(let i=0;i<3;i++){b[i]=Math.min(b[i],p[i]);b[i+3]=Math.max(b[i+3],p[i]);}}
const empty=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
async function store(data,b){
 if(!data.length)return;const name=`p${pages.length}.json`;let blob=new Blob([JSON.stringify(data)]);
 if(dir){const handle=await dir.getFileHandle(name,{create:true});const w=await handle.createWritable();await w.write(blob);await w.close();blob=null;}
 pages.push({b,name,blob});total+=data.length;
}
async function extra(file,format){mode=3;let a=[],b=empty();async function flush(){if(!dir&&pages.length>=128)throw Error("OPFS required for larger geometry");await store(a,b);a=[];b=empty();}async function emit(p){for(const x of p){extend(b,x);extend(bounds,x);}a.push({p});if(a.length>=CHUNK)await flush();}unsupported+=await (format==="ply"?parsePly(file,dir,emit,()=>closed):parseMesh(file,format,dir,emit,()=>closed));await flush();}
let truncated=false;const GCODE_BUDGET=()=>dir?4000000:128*CHUNK,GCODE_PAGE=65536;
// G-code (printer, CNC, laser, gz, UFP): streamed moves. Past the vertex budget the rest of the file is not drawn (noted in the viewer).
async function gcodeFile(file,wrap){mode=3;const src=await gcodeSource(file,wrap),budget=GCODE_BUDGET();let a=[],b=empty(),segs=0;async function flush(){await store(a,b);a=[];b=empty();}async function emit(p){if(segs>=budget){truncated=true;return;}segs++;for(const x of p){extend(b,x);extend(bounds,x);}a.push({p});if(a.length>=GCODE_PAGE)await flush();}await parseGcode(src,emit,()=>closed||segs>=budget);if(segs>=budget)truncated=true;await flush();}
async function read(p){if(p.M)return threeStore.read(p);return JSON.parse(await (p.blob||await (await dir.getFileHandle(p.name)).getFile()).text());}
// Each open model holds a Web Lock named after its scratch folder until this worker dies; folders without a lock (tab closed or page left mid-load) are swept so abandoned scratch data never piles up.
async function sweepStale(){try{if(!navigator.locks?.query)return;const held=new Set(((await navigator.locks.query()).held||[]).map(l=>l.name));const stale=[];for await(const k of root.keys())if(k.startsWith('hmp-cad-')&&k!==self.diskName&&!held.has(k))stale.push(k);for(const k of stale)await root.removeEntry(k,{recursive:true}).catch(()=>{});}catch{}}
async function disk(){try{root=await navigator.storage.getDirectory(); const name='hmp-cad-'+crypto.randomUUID();let locked=false;try{if(navigator.locks){await new Promise(r=>{navigator.locks.request(name,()=>{locked=true;r();return new Promise(()=>{});}).catch(r);});}}catch{}dir=await root.getDirectoryHandle(name,{create:true});self.diskName=name;if(locked)sweepStale();}catch{}}
async function cleanup(){closed=true;threeStore?.close();threeStore=null;await mesh?.scratch.close();mesh=null;if(root&&self.diskName)await root.removeEntry(self.diskName,{recursive:true}).catch(()=>{});}
function stlChunk(buf){const dv=new DataView(buf), a=[];for(let o=0;o+50<=dv.byteLength;o+=50){const p=[];for(let j=0;j<3;j++)p.push([0,1,2].map(k=>dv.getFloat32(o+12+j*12+k*4,true)));if(p.every(valid))a.push({p});}return a;}
async function stl(file){
 mode=3;source=file;const h=await file.slice(0,84).arrayBuffer();const count=h.byteLength===84?new DataView(h).getUint32(80,true):0;
 if(h.byteLength===84&&84+count*50===file.size){
   for(let i=0;i<count;i+=CHUNK){const start=84+i*50,end=84+Math.min(count,i+CHUNK)*50;const b=empty(), a=stlChunk(await file.slice(start,end).arrayBuffer());for(const o of a)for(const p of o.p){extend(b,p);extend(bounds,p);}if(a.length){pages.push({b,start,end});total+=a.length;}if(closed)return;}
 }else{
   const reader=file.stream().pipeThrough(new TextDecoderStream()).getReader();let tail='', verts=[], bad=false, a=[],b=empty();const facetDone=async()=>{if(verts.length===3&&!bad){a.push({p:verts});for(const v of verts){extend(b,v);extend(bounds,v);}if(a.length>=CHUNK){await store(a,b);a=[];b=empty();}}verts=[];bad=false;};
   while(true){const {value,done}=await reader.read();const text=tail+(value||'');const lines=text.split(/\r?\n/);tail=done?'':lines.pop();for(const line of lines){if(/^\s*(?:end)?facet\b/i.test(line)){await facetDone();continue;}if(!/^\s*vertex\b/i.test(line))continue;const m=/^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)/i.exec(line),p=m?m.slice(1).map(Number):null;if(!p||!valid(p)||verts.length>=3)bad=true;else verts.push(p);}if(done)break;}await facetDone();await store(a,b);
 }
}
function points(e){return [e.start,e.end,e.center,e.position,e.insertionPoint,e.insertPoint,e.majorAxis,...(e.vertices||[]),...(e.points||[]),...(e.controlPoints||[]),...(e.fitPoints||[])].filter(p=>p&&typeof p.x==='number');}
function is3d(d){for(const es of [d.entities,...Array.from(d.blocks.values(),b=>b.entities)])for(const e of es){
 if(e.type==='3DFACE'||e.is3d||Math.abs(e.elevation||0)>1e-8)return true;
 if(points(e).some(p=>Math.abs(p.z||0)>1e-8))return true;
 }return false;}

async function dxf(file,force3=false,solidGeometry=null,solidInfo=null){
 const scan=await inspectDxf(file,n=>postMessage({type:'progress',text:`Scanning DXF records: ${n.toLocaleString()}`}));
 doc=parseDxf(scan.metadata);unsupported+=scan.unsupported+scan.paper;mode=force3||scan.three||is3d(doc)?3:2;
 if(mode===2){
  for(const block of doc.blocks.values())if(block.flags&12)unsupported++;
 }
 if(mode===3){doc.blocks=new Map([...doc.blocks].map(([k,v])=>[k.toUpperCase(),v]));doc.layers=new Map([...doc.layers].map(([k,v])=>[k.toUpperCase(),v]));}
 let a=[],b=empty(),n=0;
 async function flush(){await store(a,b);a=[];b=empty();}
 async function primitive(o){a.push(o);for(const p of o.p){extend(b,p);extend(bounds,p);}if(a.length>=CHUNK)await flush();}
 for await(const batch of entityBatches(file,scan.encoding)){
  if(closed)return;
  const parsed=parseDxf(batch);
  if(mode===3){for(const e of parsed.entities){if(e.visible===false)continue;try{for(const p of displayPrimitives(e,doc,()=>unsupported++)){await primitive({p});}}catch{unsupported++;}}}
  else {
   for(const e of parsed.entities){
    if(e.type==='INSERT'&&!doc.blocks.has(e.blockName))unsupported++;
    if(e.type==='SPLINE'&&!e.controlPoints?.length)unsupported++;
    if(['LWPOLYLINE','POLYLINE'].includes(e.type)&&(e.constantWidth||e.vertices?.some(v=>v.startWidth||v.endWidth)))unsupported++;
   }
   const idx=new SpatialIndex();idx.build(parsed.entities,doc);
   const entries=parsed.entities.map((e,i)=>({e,b:idx.getEntityBBox(i)})).filter(x=>x.e.visible!==false&&!x.e.paperSpace&&x.e.color>=0&&!doc.layers.get(x.e.layer)?.isOff&&!doc.layers.get(x.e.layer)?.isFrozen);
   entries.sort((a,b)=>(a.b?.minX||0)-(b.b?.minX||0)||(a.b?.minY||0)-(b.b?.minY||0));
   for(const x of entries){const bb=x.b;if(!bb||![bb.minX,bb.minY,bb.maxX,bb.maxY].every(Number.isFinite)){unsupported++;continue;}extend(b,[bb.minX,bb.minY,0]);extend(b,[bb.maxX,bb.maxY,0]);extend(bounds,[bb.minX,bb.minY,0]);extend(bounds,[bb.maxX,bb.maxY,0]);a.push(x);if(a.length>=CHUNK)await flush();}
   // Keep pages spatially local instead of combining distant batch ranges.
   await flush();idx.clear();
  }
  if(++n%50===0)postMessage({type:'progress',text:`Indexing DXF: ${total.toLocaleString()} elements`});
 }
 if(solidGeometry&&mode===3){
  const reader=solidGeometry.stream().pipeThrough(new TextDecoderStream()).getReader();let tail='';
  while(true){const {value,done}=await reader.read();const lines=(tail+(value||'')).split('\n');tail=done?'':lines.pop();
   for(const line of lines){if(!line)continue;for(const ps of JSON.parse(line))await primitive({p:ps});}if(done)break;
  }
 }
 await flush();if(mode===3)doc=null;unsupported+=solidInfo?solidInfo.failed:scan.solids;
}
const intersects=(b,v)=>b[0]<=v[2]&&b[3]>=v[0]&&b[1]<=v[3]&&b[4]>=v[1];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function proj(p,v){const d=p.map((x,i)=>x-v.center[i]);return [v.w/2+dot(d,v.right)*v.scale,v.h/2-dot(d,v.up)*v.scale,dot(d,v.forward)];}
function screen(p,v){let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;for(const q of p){a=Math.min(a,q[0]);b=Math.min(b,q[1]);c=Math.max(c,q[0]);d=Math.max(d,q[1]);}return [a,b,c,d];}
function pageVisible(b,v){const p=[];for(let i=0;i<8;i++)p.push(proj([b[(i&1)?3:0],b[(i&2)?4:1],b[(i&4)?5:2]],v));const r=screen(p,v);return r[0]<=v.w&&r[2]>=0&&r[1]<=v.h&&r[3]>=0;}
async function query(q){
 const v=q.view;
 if(mesh){const result=await mesh.index.query(v,3,q.limit,()=>!!pending||closed,q.minPx);if(result&&!pending&&!closed)postMessage({type:'frame',id:q.id,...result});return;}
 if(mode===2){let a=[];for(const p of pages){if(pending||closed)return;if(!intersects(p.b,v))continue;for(const x of await read(p)){if(x.b&&!intersects([x.b.minX,x.b.minY,0,x.b.maxX,x.b.maxY,0],v))continue;if(a.length<MAX2)a.push(x.e);}}if(!pending&&!closed)postMessage({type:'frame',id:q.id,entities:a,limited:a.length===MAX2});return;}
 const limit=Math.max(1,Math.min(MAX3,q.limit||MAX3));
 const abort=()=>!!pending||closed, snapshot=pages.slice();
 const scan=async(visit,stop)=>{for(const p of snapshot){if(stop())return false;if(p.part!==undefined&&hiddenParts.has(p.part))continue;if(!pageVisible(p.b,v))continue;const data=p.start!==undefined?stlChunk(await source.slice(p.start,p.end).arrayBuffer()):await read(p);for(const o of data)visit(o.p,o.p.map(x=>proj(x,v)));}return !stop();};
 // A mesh that fits the primitive budget is rendered with exact per-pixel depth.
 const result=await selectVisible3(scan,v,limit,q.minPx,abort,inputFormat!=='gcode'&&(!q.exactDepth||inputFormat!=='stl'||total>limit));
 if(result&&!abort())postMessage({type:'frame',id:q.id,...result});
}
async function drain(){if(running)return;running=true;try{while(pending&&!closed){const q=pending;pending=null;await query(q);}}catch(e){postMessage({type:'error',error:e.message});}finally{running=false;}}
async function open3mf(file){
 mode=3;let announced=false;
 const publish=(L,indexing)=>{
  pages=L.pages;bounds=L.bounds;total=L.total;unsupported=L.unsupported;threeStore=L.store;
  if(!L.total&&indexing)return;
  const meta={mode,bounds:L.bounds,total:L.total,unsupported:L.unsupported,partial:L.partial,disk:!!dir,doc:null,indexing,parts:L.parts.filter(p=>p.triangles>0)};
  if(!announced){announced=true;postMessage({type:'ready',...meta});}else postMessage({type:'indexed',...meta});
 };
 const res=await readThreeMf(file,{dir,onUpdate:L=>{if(!closed)publish(L,true);},progress:n=>{if(!closed)postMessage({type:'progress',text:`Reading 3D model: ${n.toLocaleString()} triangles`});},stop:()=>closed});
 if(!res||closed)return;
 publish(res,false);
 postMessage({type:'done3mf'});
}
self.onmessage=async({data:m})=>{try{
 if(m.type==='close'){await cleanup();postMessage({type:'closed'});return;}
 if(m.type==='parts'){hiddenParts=new Set(m.hidden||[]);return;}
 if(m.type==='open'){
 inputFormat=m.format;
 if(m.format==='dxf'&&!m.solidGeometry&&m.file.size>32*1024*1024){
  try{mesh=await openMeshDxf(m.file,(n,total)=>postMessage({type:'progress',text:`Indexing mesh DXF: ${n.toLocaleString()} records / ${total.toLocaleString()} primitives`}),()=>closed);
   if(closed){await mesh.scratch.close();mesh=null;return;}mode=3;total=mesh.index.total;bounds=mesh.index.bounds;postMessage({type:'ready',mode,bounds,total,unsupported:mesh.paper||0,partial:!!mesh.paper,disk:true,doc:null});return;
  }catch(e){if(!(e instanceof UnsupportedMesh))throw e;}
 }
 await disk();if(m.format==='3mf'){await open3mf(m.file);return;}if(m.format==='stl')await stl(m.file);else if(m.format==='gcode')await gcodeFile(m.file,m.wrap);else if(['obj','off','ply'].includes(m.format))await extra(m.file,m.format);else await dxf(m.file,m.force3,m.solidGeometry,m.solidInfo);if(!total&&m.format!=='gcode')throw Error(inputFormat==='dxf'?'No drawable geometry was found in this DXF file. Text, hatches, dimensions and ACIS solids are not drawn by this viewer.':'No drawable geometry was found in this file.');postMessage({type:'ready',mode,bounds,total,unsupported,partial:unsupported>0||!!m.solidInfo?.solidCount,disk:!!dir,doc:mode===2?doc:null,truncated});}
 if(m.type==='view'){pending=m;void drain();}
 }catch(e){postMessage({type:'error',error:e.message||String(e)});}};
