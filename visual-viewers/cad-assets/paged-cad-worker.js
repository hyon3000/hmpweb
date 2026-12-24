import {parseMesh,parsePly,gcodeSource,parseGcode,parseGcodeBytes,gcodeSniff} from './extra-geometry.mjs?v=039d8c39';
import {GcodeSession} from './gcode-pager.mjs?v=7cb1c7a7';
import {displayPrimitives} from './dxf-standard-geometry.mjs?v=3b5e30ab';
import {openMeshDxf,UnsupportedMesh} from './mesh-dxf-index.mjs?v=70d17a1e';
import {selectVisible3,selectVisibleFrame} from './cad-visibility.mjs?v=ff346b9a';
import {readThreeMf} from './mesh-3mf.mjs?v=9eaa4bb2';

import {inspectDxf,entityBatches} from './stream-dxf.js?v=70de21ff';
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
let truncated=false,gAnnounced=false,gh=null,gOff=0,gRd=null;const GCODE_PAGE=16384,GST=7; // GST doubles per stored G-code segment: ax ay az bx by bz kind (1 = extruding / cutting, 0 = travel)
// G-code display state (set by the viewer): travel moves are hidden by default, 'layer' hides everything above a height, colour runs bottom -> top over the working moves.
let gFinal=()=>({}),gTravel=false,gZmax=Infinity,gZlo=Infinity,gZhi=-Infinity;
const GPAL=Array.from({length:64},(_,i)=>{const t=i/63,h=t*240/60,f=h-Math.floor(h),q=255*(1-f),u=255*f,k=[[0,u,255],[q,255,255],[0,255,u],[u,255,0],[255,q,0]][Math.min(4,Math.floor(h))];return [Math.round(k[0]),Math.round(k[1]),Math.round(k[2])];});
const GTRAVEL=[130,110,120];
// G-code (printer, CNC, laser, gz, UFP): streamed moves, read straight from the bytes. Segments are stored as pages of 6 doubles each in one OPFS file
// (sync access handle; memory pages without OPFS) and the first pages are shown while the rest of the file is still being read. Past the budget the rest is not drawn (noted in the viewer).
let gsess=null; // layered rows for the new G-code mode (gmeta / gget messages, see gcode-processor.mjs); fed by the same parse as the old segment pages
async function gcodeFile(file,wrap,entry,wantMeta){mode=3;const src=await gcodeSource(file,wrap,entry);
 if(dir){try{gh=await (await dir.getFileHandle('g.bin',{create:true})).createSyncAccessHandle();gh.truncate(0);gOff=0;}catch{gh=null;}}
 const budget=gh?4000000:128*CHUNK,buf=new Float64Array(GCODE_PAGE*GST),T0=performance.now();let n=0,segs=0,b=empty(),lastPub=0,gap=500;
 // Framing ignores travel and strays: the extruding moves' x/y (0.25%..99.75% of a bounded uniform sample, so purge lines and parking moves fall outside) and their z range.
 const CAP=65536,sx=new Float32Array(CAP),sy=new Float32Array(CAP),layerZ=new Set();let ns=0,stride=1,cnt=0,ezlo=Infinity,ezhi=-Infinity,manyLayers=false;
 const trim=(a,k)=>{const v=a.slice(0,ns).sort();return [v[Math.floor((ns-1)*.0025)],v[Math.ceil((ns-1)*.9975)]];};
 const fitBounds=()=>{if(!ns)return bounds.slice();const [x0,x1]=trim(sx),[y0,y1]=trim(sy),mx=(x1-x0)*.04,my=(y1-y0)*.04;return [x0-mx,y0-my,ezlo,x1+mx,y1+my,ezhi];};
 const gLayers=()=>manyLayers?[]:[...layerZ].sort((a,b)=>a-b);gFinal=()=>({bounds:fitBounds(),layers:gLayers()});
 const msg=(indexing)=>({mode,bounds:fitBounds(),layers:gLayers(),total,unsupported:0,partial:false,disk:!!gh,doc:null,truncated:truncated||segs>=budget,indexing});
 const publish=(final)=>{if(!total||closed)return;const now=performance.now();if(!final&&(now-T0<600||now-lastPub<gap))return;lastPub=now;if(gap<4000)gap*=2;
  if(!gAnnounced){gAnnounced=true;postMessage({type:'ready',...msg(!final)});}else postMessage({type:'indexed',...msg(!final)});};
 const flush=()=>{if(!n)return;let rec;if(gh){gh.write(new Uint8Array(buf.buffer,0,n*GST*8),{at:gOff});rec={b,g:gOff,n};gOff+=n*GST*8;}else rec={b,gm:buf.slice(0,n*GST),n};
  pages.push(rec);total+=n;for(let i=0;i<3;i++){if(b[i]<bounds[i])bounds[i]=b[i];if(b[i+3]>bounds[i+3])bounds[i+3]=b[i+3];}n=0;b=empty();publish(false);};
 const emit6=(ax,ay,az,bx,by,bz,kd=1)=>{if(segs>=budget){truncated=true;return;}segs++;const o=n*GST;buf[o]=ax;buf[o+1]=ay;buf[o+2]=az;buf[o+3]=bx;buf[o+4]=by;buf[o+5]=bz;buf[o+6]=kd;
  if(kd){if(az<ezlo)ezlo=az;if(bz<ezlo)ezlo=bz;if(az>ezhi)ezhi=az;if(bz>ezhi)ezhi=bz;gZlo=ezlo;gZhi=ezhi;
   if(az===bz&&!manyLayers){layerZ.add(Math.round(az*1000)/1000);if(layerZ.size>4000){manyLayers=true;layerZ.clear();}}
   if(cnt++%stride===0){if(ns===CAP){for(let i=0;i<CAP;i+=2){sx[i>>1]=sx[i];sy[i>>1]=sy[i];}ns=CAP>>1;stride*=2;}sx[ns]=(ax+bx)/2;sy[ns]=(ay+by)/2;ns++;}}
  if(ax<b[0])b[0]=ax;if(ax>b[3])b[3]=ax;if(ay<b[1])b[1]=ay;if(ay>b[4])b[4]=ay;if(az<b[2])b[2]=az;if(az>b[5])b[5]=az;
  if(bx<b[0])b[0]=bx;if(bx>b[3])b[3]=bx;if(by<b[1])b[1]=by;if(by>b[4])b[4]=by;if(bz<b[2])b[2]=bz;if(bz>b[5])b[5]=bz;
  if(++n===GCODE_PAGE)flush();};
 let gp=null,gT=0;
 const utf8=(src.enc||'utf-8')==='utf-8',sn=utf8?await gcodeSniff(src):null;
 if(wantMeta&&utf8){const hd=async n=>{if(!dir)return null;try{const h=await (await dir.getFileHandle(n,{create:true})).createSyncAccessHandle();h.truncate(0);return h;}catch{return null;}};
  gsess=new GcodeSession({fullHandle:await hd('g.rows'),lodHandle:await hd('g.lod'),kv:src.kv});gp=gsess.begin(sn);}
 else if(wantMeta)postMessage({type:'gmeta',error:'unsupported-encoding'});
 const stop=()=>{if(closed)return true;if(gp){const t=performance.now();if(t-gT>1500){gT=t;if(gp.nL>1)postMessage(gp.gmetaObject(false));}return false;}return segs>=budget;};
 if(utf8)await parseGcodeBytes(src,gp?(ax,ay,az,bx,by,bz,kd,ms)=>{gp.onMove(ax,ay,az,bx,by,bz,kd,ms);emit6(ax,ay,az,bx,by,bz,kd);}:emit6,stop,{printer:sn.printer,...(gp?{meta:gp.meta}:{})});else await parseGcode(src,async([x,y])=>emit6(x[0],x[1],x[2],y[0],y[1],y[2]),stop);
 if(gp&&!closed)postMessage(gsess.end());
 if(segs>=budget)truncated=true;flush();}
function gRead(p){const f=p.gm||(gRd??=new Float64Array(GCODE_PAGE*GST));if(!p.gm)gh.read(f.subarray(0,p.n*GST),{at:p.g});const out=new Array(p.n);for(let i=0;i<p.n;i++){const o=i*GST;out[i]={p:[[f[o],f[o+1],f[o+2]],[f[o+3],f[o+4],f[o+5]]]};}return out;}
async function read(p){if(p.g!==undefined||p.gm)return gRead(p);if(p.M)return threeStore.read(p);return JSON.parse(await (p.blob||await (await dir.getFileHandle(p.name)).getFile()).text());}
// Each open model holds a Web Lock named after its scratch folder until this worker dies; folders without a lock (tab closed or page left mid-load) are swept so abandoned scratch data never piles up.
async function sweepStale(){try{if(!navigator.locks?.query)return;const held=new Set(((await navigator.locks.query()).held||[]).map(l=>l.name));const stale=[];for await(const k of root.keys())if(k.startsWith('hmp-cad-')&&k!==self.diskName&&!held.has(k))stale.push(k);for(const k of stale)await root.removeEntry(k,{recursive:true}).catch(()=>{});}catch{}}
async function disk(){try{root=await navigator.storage.getDirectory(); const name='hmp-cad-'+crypto.randomUUID();let locked=false;try{if(navigator.locks){await new Promise(r=>{navigator.locks.request(name,()=>{locked=true;r();return new Promise(()=>{});}).catch(r);});}}catch{}dir=await root.getDirectoryHandle(name,{create:true});self.diskName=name;if(locked)sweepStale();}catch{}}
async function cleanup(){closed=true;try{gsess?.close();}catch{}gsess=null;try{gh?.close();}catch{}gh=null;threeStore?.close();threeStore=null;await mesh?.scratch.close();mesh=null;if(root&&self.diskName)await root.removeEntry(self.diskName,{recursive:true}).catch(()=>{});}
let stlColour=false; // set from the 84-byte header written by exchange-worker.js: attribute bytes are 0x8000|RGB555 only then
function stlChunk(buf){const dv=new DataView(buf), a=[];for(let o=0;o+50<=dv.byteLength;o+=50){const p=[];for(let j=0;j<3;j++)p.push([0,1,2].map(k=>dv.getFloat32(o+12+j*12+k*4,true)));if(p.every(valid)){if(stlColour){const at=dv.getUint16(o+48,true);if(at&0x8000)p.c=[((at>>10)&31)*255/31|0,((at>>5)&31)*255/31|0,(at&31)*255/31|0];}a.push({p});}}return a;}
async function stl(file){
 mode=3;source=file;const h=await file.slice(0,84).arrayBuffer();stlColour=new TextDecoder().decode(h.slice(0,12))==='HMPSTLCOLOR1';const count=h.byteLength===84?new DataView(h).getUint32(80,true):0;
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
 const scan=async(visit,stop)=>{for(const p of snapshot){if(stop())return false;if(p.part!==undefined&&hiddenParts.has(p.part))continue;if(!pageVisible(p.b,v))continue;if(p.M||p.g!==undefined||p.gm){rawScan(p,v,visit);continue;}const data=p.start!==undefined?stlChunk(await source.slice(p.start,p.end).arrayBuffer()):await read(p);for(const o of data)visit(o.p,o.p.map(x=>proj(x,v)));}return !stop();};
 scan.reuses=true;
 // A mesh that fits the primitive budget is rendered with exact per-pixel depth.
 const occl=inputFormat!=='gcode'&&(!q.exactDepth||inputFormat!=='stl'||total>limit);
 if(q.typed){const result=await selectVisibleFrame(scan,v,limit,q.minPx,abort,occl);if(result&&!abort()){const {fr,...rest}=result;postMessage({type:'frame',id:q.id,fr,...rest},[fr.pts.buffer,fr.cnt.buffer,fr.col.buffer]);}return;}
 const result=await selectVisible3(scan,v,limit,q.minPx,abort,occl);
 if(result&&!abort()){const {objects,...rest}=result;postMessage({type:'frame',id:q.id,objects,...rest});}
}
// Allocation-free page scan for 3MF triangles and G-code segments: the same scratch arrays are handed to every visit (see cad-visibility.mjs scan.reuses).
const RP=[[0,0,0],[0,0,0],[0,0,0]],RS=[[0,0,0],[0,0,0],[0,0,0]],RC=[0,0,0],GP=[[0,0,0],[0,0,0]],GS=[[0,0,0],[0,0,0]];
function rawScan(pg,v,visit){
 const c=v.center,R=v.right,U=v.up,F=v.forward,hw=v.w/2,hh=v.h/2,sc=v.scale,c0=c[0],c1=c[1],c2=c[2];
 const put=(P,S,x,y,z)=>{P[0]=x;P[1]=y;P[2]=z;const d0=x-c0,d1=y-c1,d2=z-c2;S[0]=hw+(d0*R[0]+d1*R[1]+d2*R[2])*sc;S[1]=hh-(d0*U[0]+d1*U[1]+d2*U[2])*sc;S[2]=d0*F[0]+d1*F[1]+d2*F[2];};
 if(pg.M){const f=threeStore.readRaw(pg),M=pg.M,n=pg.n,pc=pg.c;
  for(let i=0;i<n;i++){const o=i*10;
   for(let k=0;k<3;k++){const x=f[o+3*k],y=f[o+3*k+1],z=f[o+3*k+2];put(RP[k],RS[k],x*M[0]+y*M[3]+z*M[6]+M[9],x*M[1]+y*M[4]+z*M[7]+M[10],x*M[2]+y*M[5]+z*M[8]+M[11]);}
   const cc=f[o+9];if(cc){RC[0]=(cc-1)>>16&255;RC[1]=(cc-1)>>8&255;RC[2]=(cc-1)&255;RP.c=RC;}else if(pc)RP.c=pc;else RP.c=undefined;
   visit(RP,RS);}
 }else{const f=pg.gm||(gRd??=new Float64Array(GCODE_PAGE*GST));if(!pg.gm)gh.read(f.subarray(0,pg.n*GST),{at:pg.g});
  const span=gZhi-gZlo;
  for(let i=0;i<pg.n;i++){const o=i*GST,work=f[o+6]!==0;
   if(!work&&!gTravel)continue;if(f[o+2]>gZmax&&f[o+5]>gZmax)continue;
   if(!work)GP.c=GTRAVEL;else GP.c=GPAL[span>0?Math.max(0,Math.min(63,Math.round((Math.max(f[o+2],f[o+5])-gZlo)/span*63))):0];
   put(GP[0],GS[0],f[o],f[o+1],f[o+2]);put(GP[1],GS[1],f[o+3],f[o+4],f[o+5]);visit(GP,GS);}}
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
 if(m.type==='gget'){const w=gsess?.getWindow(m.from,m.to,m.budget||2e6);if(!w){postMessage({type:'gwindow',id:m.id,error:'no-gmeta'});return;}postMessage({type:'gwindow',id:m.id,...w},[w.rows.buffer]);return;}
 if(m.type==='gview'){gTravel=!!m.travel;gZmax=m.zmax==null?Infinity:m.zmax+1e-6;return;}
 if(m.type==='open'){
 inputFormat=m.format;
 if(m.format==='dxf'&&!m.solidGeometry&&m.file.size>32*1024*1024){
  try{mesh=await openMeshDxf(m.file,(n,total)=>postMessage({type:'progress',text:`Indexing mesh DXF: ${n.toLocaleString()} records / ${total.toLocaleString()} primitives`}),()=>closed);
   if(closed){await mesh.scratch.close();mesh=null;return;}mode=3;total=mesh.index.total;bounds=mesh.index.bounds;postMessage({type:'ready',mode,bounds,total,unsupported:mesh.paper||0,partial:!!mesh.paper,disk:true,doc:null});return;
  }catch(e){if(!(e instanceof UnsupportedMesh))throw e;}
 }
 await disk();if(m.format==='3mf'){await open3mf(m.file);return;}if(m.format==='stl')await stl(m.file);else if(m.format==='gcode')await gcodeFile(m.file,m.wrap,m.entry,m.gmeta);else if(['obj','off','ply'].includes(m.format))await extra(m.file,m.format);else await dxf(m.file,m.force3,m.solidGeometry,m.solidInfo);if(!total&&m.format!=='gcode')throw Error(inputFormat==='dxf'?'No drawable geometry was found in this DXF file. Text, hatches, dimensions and ACIS solids are not drawn by this viewer.':'No drawable geometry was found in this file.');postMessage({type:gAnnounced?'indexed':'ready',mode,bounds,total,unsupported,partial:unsupported>0||!!m.solidInfo?.solidCount,disk:!!dir,doc:mode===2?doc:null,truncated,...(m.format==='gcode'?{indexing:false,...gFinal()}:{})});}
 if(m.type==='view'){pending=m;void drain();}
 }catch(e){postMessage({type:'error',error:e.message||String(e)});}};
