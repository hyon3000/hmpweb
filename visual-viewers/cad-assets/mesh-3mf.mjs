// HMP 3MF reader (MIT). Written from the public 3MF Core Specification 1.3 and the Production Extension
// (p:path external model files, p:UUID); Materials (basematerials, colorgroup, pid/pindex) are read for colour.
// Slice, beam-lattice and texture data are skipped. Streams the ZIP (fcstd-zip.mjs) and the XML bytes (below):
// no DOM, no whole-file string. Triangles go to pages of 10 floats (9 local coordinates + packed colour + 1),
// stored through OPFS sync access handles (memory fallback without them). Object instances are placements (matrix + colour).
import {openZip, streamZipEntry} from './fcstd-zip.mjs?v=e6a131cf';
const SCALE={micron:0.001,millimeter:1,centimeter:10,meter:1000,inch:25.4,foot:304.8};
const VCH=4096, TCH=4096, TF=10, MAX_TAG=1<<20, MAX_DEPTH=64, MAX_COMP=32, MAX_PLACEMENTS=50000, MAX_FILES=512, MAX_JSON=8<<20;
const SKIP=new Set(['slicestack','beamlattice','texture2dgroup','displacement2dgroup','volumetricstack']);
const PALETTE=[[93,169,233],[244,162,89],[140,179,105],[231,111,81],[183,148,244],[42,157,143],[233,196,106],[242,132,130]];
const WS=c=>c===32||c===9||c===10||c===13;
const DEC=new TextDecoder('utf-8');
const friendly=m=>{const e=Error(m);e.hmpFriendly=true;return e;};
const DAMAGED='This 3MF file is damaged or incomplete, so its 3D model cannot be shown.';
const NO_MODEL='This 3MF file has no 3D model inside.';
const BAD_MODEL='This 3MF file\'s 3D model could not be read.';
// ---- numbers: exact fast path for up to 15 significant digits and |exponent| <= 22; otherwise Number() of the text
const P10=Array.from({length:23},(_,i)=>10**i);
function numAt(b,s,e){
 let i=s;while(i<e&&WS(b[i]))i++;while(e>i&&WS(b[e-1]))e--;
 let neg=false;if(b[i]===45){neg=true;i++;}else if(b[i]===43)i++;
 let mant=0,sig=0,frac=0,dot=false,any=false;
 for(;i<e;i++){const c=b[i];
  if(c>=48&&c<=57){any=true;if(dot)frac++;if(mant===0&&c===48)continue;mant=mant*10+(c-48);sig++;}
  else if(c===46&&!dot)dot=true;else break;}
 if(!any)return NaN;
 let ex=0;
 if(i<e&&(b[i]===101||b[i]===69)){i++;let en=false;if(b[i]===45){en=true;i++;}else if(b[i]===43)i++;let x=0,nd=0;for(;i<e;i++){const c=b[i];if(c<48||c>57)break;x=Math.min(x*10+(c-48),100000);nd++;}if(!nd)return NaN;ex=en?-x:x;}
 if(i!==e)return slow(b,s,e);
 if(sig>15)return slow(b,s,e);
 const k=ex-frac;let v;
 if(k>=0){if(k>22)return slow(b,s,e);v=mant*P10[k];}else{if(-k>22)return slow(b,s,e);v=mant/P10[-k];}
 return neg?-v:v;
}
function slow(b,s,e){const t=DEC.decode(b.subarray(s,e)).trim();if(!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t))return NaN;return Number(t);}
function txt(b,s,e){const t=DEC.decode(b.subarray(s,e));return t.includes('&')?t.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/g,(m,x)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[x]??String.fromCodePoint(x[1]==='x'?parseInt(x.slice(2),16):Number(x.slice(1))))):t;}
function ascii(b,s,e){let r='';for(let i=s;i<e;i++)r+=String.fromCharCode(b[i]);return r;}
// Known XML names are matched byte-wise (no string allocation per tag or attribute); anything else is decoded.
const KNOWN_BY_LEN=new Map();
for(const w of ['model','resources','object','mesh','vertices','vertex','triangles','triangle','components','component','build','item','basematerials','base','colorgroup','color','metadata','config','plate','model_instance','part','relationships','relationship','id','type','pid','pindex','p1','p2','p3','v1','v2','v3','x','y','z','objectid','transform','path','unit','displaycolor','key','value','Id','Target','Type','name']){const a=KNOWN_BY_LEN.get(w.length)||[];a.push(w);KNOWN_BY_LEN.set(w.length,a);}
function canon(b,s,e){const c=KNOWN_BY_LEN.get(e-s);if(c){o:for(const w of c){for(let i=0;i<w.length;i++)if(b[s+i]!==w.charCodeAt(i))continue o;return w;}}return ascii(b,s,e);}
const local=q=>{const i=q.indexOf(':');return i<0?q:q.slice(i+1);};
// ---- attributes of the tag being reported (reused object; valid only inside the callback)
class Attrs{constructor(){this.n=0;this.k=[];this.s=[];this.e=[];this.buf=null;}
 add(k,s,e){this.k[this.n]=k;this.s[this.n]=s;this.e[this.n]=e;this.n++;}
 idx(name){for(let i=0;i<this.n;i++)if(this.k[i]===name)return i;return -1;}
 has(name){return this.idx(name)>=0;}
 localIdx(local){for(let i=0;i<this.n;i++){const k=this.k[i];if(k===local||(k.length>local.length&&k.endsWith(':'+local)))return i;}return -1;}
 str(name){const i=this.idx(name);return i<0?undefined:txt(this.buf,this.s[i],this.e[i]);}
 num(name){const i=this.idx(name);return i<0?NaN:numAt(this.buf,this.s[i],this.e[i]);}
}
// ---- byte-level streaming XML scanner: start/end tags only (text, comments, PIs skipped). Bounded carry.
function find(b,seq,from){const n=seq.length;for(let i=from;i+n<=b.length;i++){let ok=true;for(let j=0;j<n;j++)if(b[i+j]!==seq[j]){ok=false;break;}if(ok)return i;}return -1;}
function tagEnd(b,i){let q=0;for(;i<b.length;i++){const c=b[i];if(q){if(c===q)q=0;}else if(c===34||c===39)q=c;else if(c===62)return i;}return -1;}
function tag(b,lt,gt,h,A){
 let i=lt+1;
 if(b[i]===47){let s=i+1,e=gt;while(s<e&&WS(b[s]))s++;while(e>s&&WS(b[e-1]))e--;h.end(local(canon(b,s,e)));return;}
 const s0=i;while(i<gt&&!WS(b[i])&&b[i]!==47)i++;
 const name=local(canon(b,s0,i));
 A.n=0;A.buf=b;let sc=false;
 for(;;){
  while(i<gt&&WS(b[i]))i++;
  if(i>=gt)break;
  if(b[i]===47){sc=true;i++;continue;}
  const ns=i;while(i<gt&&b[i]!==61&&!WS(b[i]))i++;const ne=i;
  while(i<gt&&WS(b[i]))i++;
  if(b[i]!==61)throw friendly(BAD_MODEL);
  i++;while(i<gt&&WS(b[i]))i++;
  const q=b[i];if(q!==34&&q!==39)throw friendly(BAD_MODEL);
  const vs=i+1;let ve=vs;while(ve<gt&&b[ve]!==q)ve++;
  if(ve>=gt)throw friendly(BAD_MODEL);
  A.add(canon(b,ns,ne),vs,ve);i=ve+1;
 }
 h.start(name,A);
 if(sc)h.end(name);
}
export async function scanXml(stream,h,stop=()=>false){
 const A=new Attrs();const reader=stream.getReader();let buf=new Uint8Array(1<<20),carryLen=0;
 for(;;){
  if(stop())return false;
  const {value,done}=await reader.read();
  const vl=value?value.length:0,need=carryLen+vl;
  if(need>buf.length){const nb=new Uint8Array(Math.max(need,buf.length*2));nb.set(buf.subarray(0,carryLen));buf=nb;}   // one reused buffer: leftover bytes + the new chunk
  if(vl)buf.set(value,carryLen);
  const b=buf.subarray(0,need);
  const n=need;let p=0;
  while(p<n){
   const lt=b.indexOf(60,p);
   if(lt<0){p=n;break;}
   if(lt+1>=n){p=lt;break;}
   const c=b[lt+1];
   let end;
   if(c===63){end=find(b,[63,62],lt+2);if(end<0){p=lt;break;}p=end+2;continue;}
   if(c===33){
    if(b[lt+2]===45&&b[lt+3]===45)end=find(b,[45,45,62],lt+4);
    else if(b[lt+2]===91)end=find(b,[93,93,62],lt+3);
    else{const g=tagEnd(b,lt+2);if(g<0){if(n-lt>MAX_TAG)throw friendly(BAD_MODEL);p=lt;break;}p=g+1;continue;}
    if(end<0){if(n-lt>MAX_TAG)throw friendly(BAD_MODEL);p=lt;break;}
    p=end+3;continue;
   }
   const gt=tagEnd(b,lt+1);
   if(gt<0){if(n-lt>MAX_TAG)throw friendly(BAD_MODEL);p=lt;break;}
   tag(b,lt,gt,h,A);
   if(h.halt)return false;
   p=gt+1;
  }
  carryLen=n-p;if(carryLen)buf.copyWithin(0,p,n);
  if(done){if(carryLen&&buf.subarray(0,carryLen).indexOf(60)>=0)throw friendly(BAD_MODEL);return true;}
 }
}
// UTF-16 model files are transcoded to UTF-8 bytes chunk by chunk (no whole-file decode).
function utf8Bytes(stream){
 let mode=0,dec=null;const enc=new TextEncoder();
 return stream.pipeThrough(new TransformStream({
  transform(chunk,ctrl){
   if(mode===0){if(chunk.length<2){ctrl.enqueue(chunk);return;}
    const a=chunk[0],c=chunk[1];mode=(a===0xff&&c===0xfe)||(a===0x3c&&c===0)?'utf-16le':(a===0xfe&&c===0xff)||(a===0&&c===0x3c)?'utf-16be':'utf-8';
    if(mode!=='utf-8')dec=new TextDecoder(mode);}
   if(mode==='utf-8')ctrl.enqueue(chunk);else{const s=dec.decode(chunk,{stream:true});if(s)ctrl.enqueue(enc.encode(s));}
  },
  flush(ctrl){if(dec){const s=dec.decode();if(s)ctrl.enqueue(enc.encode(s));}}
 }));
}
// ---- 4x4 helpers in 3MF's row-vector convention: p' = p * M ; M stored as 12 numbers m00..m32, m30..m32 = translation.
const IDENT=[1,0,0,0,1,0,0,0,1,0,0,0];
function parseT(s){if(s===undefined)return IDENT;const v=s.trim().split(/\s+/).map(Number);return v.length===12&&v.every(Number.isFinite)?v:null;}
function mul(a,b){ // a applied first, then b : returns a x b (12 numbers)
 const A=[a[0],a[1],a[2],0,a[3],a[4],a[5],0,a[6],a[7],a[8],0,a[9],a[10],a[11],1];
 const B=[b[0],b[1],b[2],0,b[3],b[4],b[5],0,b[6],b[7],b[8],0,b[9],b[10],b[11],1];
 const C=new Array(12);let k=0;
 for(let r=0;r<4;r++)for(let c=0;c<3;c++){let x=0;for(let j=0;j<4;j++)x+=A[r*4+j]*B[j*4+c];C[k++]=x;}
 return C;
}
const scaled=(m,s)=>m.map(x=>x*s);
function worldBox(lb,M){ // 8 corners
 const o=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
 for(let i=0;i<8;i++){const x=(i&1)?lb[3]:lb[0],y=(i&2)?lb[4]:lb[1],z=(i&4)?lb[5]:lb[2];
  const p=[x*M[0]+y*M[3]+z*M[6]+M[9],x*M[1]+y*M[4]+z*M[7]+M[10],x*M[2]+y*M[5]+z*M[8]+M[11]];
  for(let k=0;k<3;k++){o[k]=Math.min(o[k],p[k]);o[k+3]=Math.max(o[k+3],p[k]);}}
 return o;
}
// ---- storage: OPFS sync access handles when available (one vertex file reused per mesh, one append-only triangle file); memory otherwise.
export class ThreeMfStore{
 constructor(vh,th){this.vh=vh;this.th=th;this.tOff=0;this.vMem=[];this.tMem=[];}
 static async open(dir){
  if(!dir)return new ThreeMfStore(null,null);
  try{
   const vh=await (await dir.getFileHandle('tm-verts.bin',{create:true})).createSyncAccessHandle();
   let th;try{th=await (await dir.getFileHandle('tm-tris.bin',{create:true})).createSyncAccessHandle();}catch(e){vh.close();throw e;}
   vh.truncate(0);th.truncate(0);return new ThreeMfStore(vh,th);
  }catch{return new ThreeMfStore(null,null);}
 }
 get disk(){return !!this.th;}
 vWrite(k,f,n){if(this.vh)this.vh.write(f.subarray(0,n*3),{at:k*VCH*12});else this.vMem[k]=f.slice(0,n*3);}
 vRead(k,dst){if(this.vh)this.vh.read(dst,{at:k*VCH*12});else dst.set(this.vMem[k]);}
 vReset(){if(this.vh)this.vh.truncate(0);this.vMem=[];}
 tWrite(f,nf){if(this.th){const off=this.tOff;this.th.write(f.subarray(0,nf),{at:off*4});this.tOff+=nf;return off;}this.tMem.push(f.slice(0,nf));return this.tMem.length-1;}
 // Raw page (Float32Array of n*10, reused buffer valid until the next call): no per-triangle objects.
 readRaw(pg){const f=(this.rbuf??=new Float32Array(TCH*TF)).subarray(0,pg.n*TF);if(this.th)this.th.read(f,{at:pg.off*4});else f.set(this.tMem[pg.off]);return f;}
 // Returns the decoded world triangles of one stored page (array of {p, c?}); colour: per triangle, else page colour.
 read(pg){
  const f=new Float32Array(pg.n*TF);
  if(this.th)this.th.read(f,{at:pg.off*4});else f.set(this.tMem[pg.off]);
  const M=pg.M,out=new Array(pg.n);
  for(let i=0;i<pg.n;i++){const o=i*TF,tri=new Array(3);
   for(let k=0;k<3;k++){const x=f[o+3*k],y=f[o+3*k+1],z=f[o+3*k+2];tri[k]=[x*M[0]+y*M[3]+z*M[6]+M[9],x*M[1]+y*M[4]+z*M[7]+M[10],x*M[2]+y*M[5]+z*M[8]+M[11]];}
   const cc=f[o+9];
   if(cc)tri.c=[(cc-1)>>16&255,(cc-1)>>8&255,(cc-1)&255];else if(pg.c)tri.c=pg.c;
   out[i]={p:tri};
  }
  return out;
 }
 close(){try{this.vh?.close();}catch{}try{this.th?.close();}catch{}this.vh=this.th=null;}
}
const packColor=s=>{if(!s)return 0;const m=/^#?([0-9a-fA-F]{6})/.exec(s.trim());if(!m)return 0;const v=parseInt(m[1],16);return v+1;};
// ---- one model file: streams objects, meshes (into pages), components and build items
class Model{
 constructor(store,opts){
  this.store=store;this.budget=opts.budget;this.stop=opts.stop;this.progress=opts.progress;this.onPage=opts.onPage;
  this.objects=new Map();this.items=[];this.queue=[];this.queued=new Set();this.files=0;
  this.stored=0;this.unsupported=0;this.partial=false;this.halt=false;this.scale=1;this.hasRoot=false;
  this.meta={names:new Map(),extruder:new Map(),filament:[]};
  this.f=null;this.obj=null;this.mesh=null;this.stack=[];this.skipAt=-1;this.lastProg=0;
  this.pb=null;
 }
 // ---- element events
 start(name,A){
  const f=this.f,parent=this.stack.length?this.stack[this.stack.length-1]:'';
  this.stack.push(name);
  if(this.stack.length>MAX_DEPTH)throw friendly(BAD_MODEL);
  if(this.skipAt>=0)return;
  if(SKIP.has(name)){this.skipAt=this.stack.length-1;return;}
  switch(name){
   case 'model':if(f.isRoot){this.hasRoot=true;this.scale=SCALE[(A.str('unit')||'millimeter').toLowerCase()]??1;}break;
   case 'basematerials':case 'colorgroup':if(parent==='resources'){f.group=A.str('id');f.groups.set(f.group,[]);f.groupKind=name;}else f.group=null;break;
   case 'base':if(parent==='basematerials'&&f.group!==null)f.groups.get(f.group).push(packColor(A.str('displaycolor')));break;
   case 'color':if(parent==='colorgroup'&&f.group!==null)f.groups.get(f.group).push(packColor(A.str('color')));break;
   case 'object':if(parent==='resources')this.beginObject(A);break;
   case 'mesh':if(parent==='object'&&this.obj)this.beginMesh();break;
   case 'vertex':if(parent==='vertices'&&this.mesh){const x=A.num('x'),y=A.num('y'),z=A.num('z');if(Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(z))this.mesh.vs.add(x,y,z);else this.unsupported++;}break;
   case 'triangle':if(parent==='triangles'&&this.mesh)this.triangle(A);break;
   case 'component':if(parent==='components'&&this.obj){const pi=A.localIdx('path');
     const target=pi<0?f.key:this.normalizeRef(txt(A.buf,A.s[pi],A.e[pi]));
     const oid=A.str('objectid'),M=parseT(A.str('transform'));
     if(oid!==undefined&&M)this.obj.comps.push({key:target+'#'+oid,M});else this.unsupported++;
     if(oid!==undefined&&M&&target!==f.key)this.noteFile(target);}break;
   case 'item':if(parent==='build'&&f.isRoot&&A.str('objectid')!==undefined){const M=parseT(A.str('transform'));if(M)this.items.push({key:f.key+'#'+A.str('objectid'),oid:A.str('objectid'),M});else this.unsupported++;}break;
   default:break;
  }
}
 end(name){
  const parent=this.stack.pop();
  if(this.skipAt>=0){if(this.stack.length===this.skipAt)this.skipAt=-1;return;}
  switch(name){
   case 'mesh':if(this.mesh)this.endMesh();break;
   case 'object':this.obj=null;break;
   case 'basematerials':case 'colorgroup':this.f.group=null;break;
   default:break;
  }
}
 normalizeRef(p){const s=p.replace(/^\/+/,'').toLowerCase();return s;}
 noteFile(key){if(key===this.f.key)return;if(this.queued.has(key))return;if(this.queued.size>=MAX_FILES){this.unsupported++;return;}this.queued.add(key);this.queue.push(key);}
 beginObject(A){
  const id=A.str('id');if(id===undefined){this.obj=null;this.unsupported++;return;}
  const key=this.f.key+'#'+id;
  if(this.objects.has(key)){this.obj=null;this.unsupported++;return;}
  this.obj={key,id,file:this.f.key,comps:[],pages:[],n:0,pid:A.str('pid'),pindex:A.has('pindex')?A.num('pindex'):0};
  this.objects.set(key,this.obj);
 }
 beginMesh(){
  if(!this.pb)this.pb={pf:new Float32Array(TCH*TF),pn:0};
  if(!this.vsStore)this.vsStore=new Verts(this.store);
  this.vsStore.reset();
  this.mesh={vs:this.vsStore};this.pb.pn=0;
 }
 triangle(A){
  const a=A.num('v1'),b=A.num('v2'),c=A.num('v3');
  const vs=this.mesh.vs;
  if(!(Number.isInteger(a)&&Number.isInteger(b)&&Number.isInteger(c)&&a>=0&&b>=0&&c>=0&&a<vs.n&&b<vs.n&&c<vs.n)){this.unsupported++;return;}
  const p=this.pb.pf,o=this.pb.pn*TF;
  if(!vs.get(a,p,o)||!vs.get(b,p,o+3)||!vs.get(c,p,o+6)){this.unsupported++;return;}
  let col=0;
  const gidA=A.idx('pid')>=0?A.str('pid'):this.obj.pid;
  if(gidA!==undefined){const g=this.f.groups.get(gidA);if(g){const idx=A.idx('p1')>=0?A.num('p1'):this.obj.pindex;const v=g[Number.isFinite(idx)?idx:0];col=v||0;}}
  p[o+9]=col;
  this.pb.pn++;
  if(this.pb.pn===TCH)this.flushPage();
 }
 flushPage(){
  const pb=this.pb,n=pb.pn;if(!n)return;
  const nf=n*TF,lb=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
  for(let i=0;i<n;i++)for(let k=0;k<9;k+=3)for(let j=0;j<3;j++){const v=pb.pf[i*TF+k+j];if(v<lb[j])lb[j]=v;if(v>lb[j+3])lb[j+3]=v;}
  const off=this.store.tWrite(pb.pf,nf);
  this.obj.pages.push({off,n,lb});this.obj.n+=n;
  this.pb.pn=0;this.stored+=n;
  if(this.stored>=this.budget){this.partial=true;this.halt=true;}
  const now=performance.now();if(now-this.lastProg>250){this.lastProg=now;this.progress(this.stored);}
  if(this.onPage)this.onPage();
 }
 endMesh(){
  if(this.pb.pn>0)this.flushPage();
  this.mesh=null;
 }
}
// Vertex table: 4096-vertex chunks in the vertex file (sync access) or memory; the open chunk stays in memory.
class Verts{
 constructor(store){this.store=store;this.n=0;this.k=0;this.cur=new Float32Array(VCH*3);this.curN=0;this.map=new Map();}
 reset(){this.n=0;this.k=0;this.curN=0;this.map.clear();this.store.vReset();}
 add(x,y,z){const o=this.curN*3;this.cur[o]=x;this.cur[o+1]=y;this.cur[o+2]=z;this.curN++;this.n++;
  if(this.curN===VCH){this.store.vWrite(this.k,this.cur,this.curN);this.k++;this.curN=0;}}
 // Chunks of finished vertex blocks: 32-chunk LRU with buffer reuse (meshes reference neighbouring rows across chunks).
 get(i,out,at){
  const k=(i/VCH)|0,j=(i-k*VCH)*3;
  let c;
  if(k===this.k)c=this.cur;
  else{
   c=this.map.get(k);
   if(c===undefined){
    if(this.map.size>=32){const old=this.map.keys().next().value;c=this.map.get(old);this.map.delete(old);}
    else c=new Float32Array(VCH*3);
    this.store.vRead(k,c);this.map.set(k,c);
   }else{this.map.delete(k);this.map.set(k,c);}
  }
  out[at]=c[j];out[at+1]=c[j+1];out[at+2]=c[j+2];return true;
 }
}
// Config metadata (model_settings.config): object names and extruder numbers; project_settings.config: filament colours.
class ConfigReader{
 constructor(M){this.M=M;this.cur=null;this.stack=[];}
 start(name,A){const parent=this.stack.length?this.stack[this.stack.length-1]:'';this.stack.push(name);
  if(name==='object'&&parent==='config'){this.cur=A.str('id');}
  if(name==='metadata'&&parent==='object'&&this.cur!==null){const k=A.str('key'),v=A.str('value');
   if(k==='name')this.M.meta.names.set(this.cur,v);
   if(k==='extruder'){const n=Number(v);if(Number.isFinite(n))this.M.meta.extruder.set(this.cur,n);}}
 }
 end(name){this.stack.pop();if(name==='object')this.cur=null;}
}
const RootHandler={}; // placeholder for symmetry
async function readXmlEntry(zip,name,handler,stop){
 const s=utf8Bytes(await streamZipEntry(zip,name));
 return scanXml(s,handler,stop);
}
function modelHandler(M,file){
 M.f=file;M.stack=[];M.skipAt=-1;M.obj=null;M.mesh=null;
 return {start:(n,A)=>M.start(n,A),end:n=>M.end(n),get halt(){return M.halt;},A:null};
}
// ---- main entry: reads the package, returns the layout (pages, parts, bounds) through onUpdate.
export async function readThreeMf(file,{dir=null,budget=8000000,onUpdate=()=>{},progress=()=>{},stop=()=>false}={}){
 let zip;
 try{zip=await openZip(file);}catch{throw friendly(DAMAGED);}
 const names=new Map();for(const n of zip.entries.keys())names.set(n.replace(/^\/+/,'').toLowerCase(),n);
 const store=await ThreeMfStore.open(dir);
 if(!dir||!store.disk)budget=Math.min(budget,524288);
 let lastPub=0,gap=400,layoutBase=null;
 const M=new Model(store,{budget,stop:()=>stop()||M.halt,progress,onPage:null});
 const publish=(force)=>{
  const now=performance.now();if(!force&&now-lastPub<gap)return;lastPub=now;if(gap<4000)gap*=2;   // updates thin out as the model grows, so drawing never starves the reader
  if(!M.items.length&&!force)return;
  onUpdate(layout(M,false),false);
 };
 M.onPage=()=>publish(false);
 // root model: from _rels/.rels (3dmodel relationship), else the default part name
 let rootName=null;
 const relsName=names.get('_rels/.rels');
 if(relsName){
  const h={start:(n,A)=>{if(n!=='Relationship')return;const t=A.str('Type')||'',g=A.str('Target');if(!rootName&&/\/3dmanufacturing\/[^"]*\/3dmodel$/i.test(t)&&g)rootName=g.replace(/^\/+/,'').toLowerCase();},end(){},get halt(){return false;},A:null};
  try{await readXmlEntry(zip,relsName,h,stop);}catch{}
 }
 if(!rootName||!names.has(rootName))rootName=names.has('3d/3dmodel.model')?'3d/3dmodel.model':null;
 if(!rootName)throw friendly(NO_MODEL);
 // metadata first (small): names, extruders, filament colours
 const cfg=names.get('metadata/model_settings.config');
 if(cfg){try{await readXmlEntry(zip,cfg,new ConfigReaderHandler(M),stop);}catch{}}
 const pset=names.get('metadata/project_settings.config');
 if(pset&&zip.entries.get(pset).size<=MAX_JSON){try{const j=JSON.parse(await new Response(await streamZipEntry(zip,pset)).text());if(Array.isArray(j.filament_colour))M.meta.filament=j.filament_colour.map(packColor);}catch{}}
 const done=new Set();
 async function parseFile(key){
  const real=names.get(key);if(!real||stop())return null;
  M.files++;
  const file0={key,isRoot:key===rootName,groups:new Map(),group:null,groupKind:null};
  M.f=file0;const h=modelHandler(M,file0);
  const ok=await readXmlEntry(zip,real,h,()=>stop()||M.halt);
  if(ok&&!M.halt&&M.stack.length)throw friendly(BAD_MODEL);
  M.stack=[];M.obj=null;M.mesh=null;
  return ok;
 }
 // root first, then referenced external model parts (one at a time, bounded)
 if(await parseFile(rootName)===null)return null;
 if(!M.hasRoot)throw friendly(BAD_MODEL);
 publish(true);
 done.add(rootName);
 for(let qi=0;qi<M.queue.length&&!M.halt&&!stop();qi++){
  const key=M.queue[qi];if(done.has(key))continue;done.add(key);
  if(!names.has(key)){M.unsupported++;continue;}
  try{await parseFile(key);}catch(e){if(!e?.hmpFriendly)throw e;M.unsupported++;M.stack=[];M.obj=null;M.mesh=null;}
  publish(true);
 }
 const final=layout(M,true);
 if(!final.total)throw friendly('No drawable geometry was found in this 3MF file.');
 return {...final,store,partial:M.partial||final.partial,unsupported:M.unsupported+final.unsupported,disk:store.disk};
}
class ConfigReaderHandler{constructor(M){this.r=new ConfigReader(M);this.A=null;this.halt=false;}start(n,A){this.r.start(n,A);}end(n){this.r.end(n);}}
// Placement layout: resolves build items (or top-level objects when the file has no build) through components.
function layout(M,final){
 const items=M.items.length?M.items:null;
 const referenced=new Set();for(const o of M.objects.values())for(const c of o.comps)referenced.add(c.key);
 const roots=items?items.map((it,i)=>({key:it.key,M:it.M,oid:it.oid,i})):[...M.objects.values()].filter(o=>!referenced.has(o.key)&&(o.pages.length||o.comps.length)).map((o,i)=>({key:o.key,M:IDENT,oid:o.id,i}));
 const pages=[],parts=[];let unsupported=0,placed=0,partial=false;
 const scale=M.scale;
 for(const r of roots){
  const leaves=[];
  const walk=(key,Mx,depth,stackSet)=>{
   if(depth>MAX_COMP){unsupported++;return;}
   const rec=M.objects.get(key);
   if(!rec){if(final)unsupported++;return;}
   if(stackSet.has(key)){unsupported++;return;}
   if(rec.comps.length){stackSet.add(key);for(const c of rec.comps)walk(c.key,mul(c.M,Mx),depth+1,stackSet);stackSet.delete(key);}
   if(rec.pages.length)leaves.push({rec,Mx});
   if(leaves.length>MAX_PLACEMENTS){partial=true;}
  };
  if(partial)break;
  walk(r.key,r.M,0,new Set());
  const ext=M.meta.extruder.get(String(r.oid));
  const col=(ext&&M.meta.filament[ext-1])?[(M.meta.filament[ext-1]-1)>>16&255,(M.meta.filament[ext-1]-1)>>8&255,(M.meta.filament[ext-1]-1)&255]:PALETTE[r.i%PALETTE.length];
  const part={index:parts.length,name:M.meta.names.get(String(r.oid))||('Object '+r.oid),color:col,triangles:0};
  for(const {rec,Mx} of leaves){
   const MS=scaled(Mx,scale);
   for(const pg of rec.pages){
    if(placed+pg.n>M.budget){partial=true;break;}
    placed+=pg.n;part.triangles+=pg.n;
    pages.push({off:pg.off,n:pg.n,M:MS,c:col,part:part.index,b:worldBox(pg.lb,MS)});
   }
  }
  parts.push(part);
 }
 // parts without triangles keep their indices consistent with the page entries
 const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
 for(const pg of pages)for(let k=0;k<3;k++){bounds[k]=Math.min(bounds[k],pg.b[k]);bounds[k+3]=Math.max(bounds[k+3],pg.b[k+3]);}
 const total=placed;
 return {pages,parts,bounds:Number.isFinite(bounds[0])?bounds:[0,0,0,0,0,0],total,unsupported,partial:partial||M.partial,indexing:!final,
  store:M.store};
}
// Friendly, bounded package summary for the fallback view (main thread): entry names and sizes only.
export async function inspectThreeMf(file){
 let zip;try{zip=await openZip(file);}catch{return {ok:false,entries:[]};}
 const entries=[...zip.entries.values()].map(e=>({name:e.name,size:e.size})).sort((a,b)=>a.name.localeCompare(b.name));
 const thumb=entries.find(e=>/^Metadata\/plate_\d+\.png$/i.test(e.name))||entries.find(e=>/thumbnail.*\.png$/i.test(e.name))||null;
 // Sliced plates (Bambu / Orca / Prusa style): Metadata/plate_N.gcode, in plate order (plate_2 before plate_10). thumbs maps plate number -> preview PNG.
 const num=n=>Number(/plate_(\d+)\.gcode$/i.exec(n)[1]);
 const gcodes=entries.filter(e=>/^Metadata\/plate_\d+\.gcode$/i.test(e.name)).sort((a,b)=>num(a.name)-num(b.name)).map(e=>({name:e.name,size:e.size,plate:num(e.name)}));
 const gcode=gcodes[0]||null;
 return {ok:true,entries,thumb:thumb&&thumb.size<=8<<20?thumb.name:null,gcode:gcode?gcode.name:null,gcodes,zip};
}
export {friendly,DAMAGED,NO_MODEL,BAD_MODEL,streamZipEntry};
