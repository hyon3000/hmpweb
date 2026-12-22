'use strict';
// Bounded-memory JPEG region decoder (baseline / extended sequential / progressive Huffman, 8-bit).
// Same interface as raster-region.js sessions: {width,height,format,warnings,tiled,thumbnail,colorManaged,render(rect,signal),close(),stats()}.
// Memory: O(image width) row buffers + a sparse MCU-row index (<=64Ki entries) + a <=1M-bin DC overview.
// Progressive / multi-scan: coefficients are spilled to OPFS (sync access handle in a worker) and read back by block row.
(function(g){
const MiB=1048576,CH=512*1024,SAFE=32768,BIN_MAX=1048576,ROW_CACHE=6,LEVEL_PX=2097152;
const friendly=(m,x)=>Object.assign(new Error(m),{hmpFriendly:true},x);
const unsupported=m=>friendly(m,{hmpUnsupported:true});
const ZZ=Uint8Array.of(0,1,8,16,9,2,3,10,17,24,32,25,18,11,4,5,12,19,26,33,40,48,41,34,27,20,13,6,7,14,21,28,35,42,49,56,57,50,43,36,29,22,15,23,30,37,44,51,58,59,52,45,38,31,39,46,53,60,61,54,47,55,62,63);
const ZZ1=Uint8Array.from(ZZ,v=>v?v-1:0);
const AAN=[1,1.387039845,1.306562965,1.175875602,1,.785694958,.541196100,.275899379];
let ych=null;const yieldCh={w:[],c:null};
function yieldNow(){if(!yieldCh.c){yieldCh.c=new MessageChannel();yieldCh.c.port1.onmessage=()=>{const w=yieldCh.w;yieldCh.w=[];for(const f of w)f()}}return new Promise(r=>{yieldCh.w.push(r);yieldCh.c.port2.postMessage(0)})}
function buildHuff(counts,syms){const look=new Uint16Array(512),maxcode=new Int32Array(18).fill(-1),valptr=new Int32Array(17),mincode=new Int32Array(17);let code=0,k=0;
 for(let l=1;l<=16;l++){valptr[l]=k;mincode[l]=code;for(let i=0;i<counts[l-1];i++,k++){if(l<=9){const base=code<<(9-l),n=1<<(9-l);for(let j=0;j<n;j++)look[base+j]=(l<<8)|syms[k]}code++}maxcode[l]=counts[l-1]?code-1:-1;code<<=1}
 return {look,maxcode,valptr,mincode,syms}}

// ---- entropy reader (own file window; bit buffer; one instance per concurrent consumer) ----
const BASE=g.document?.currentScript?.src||'';
// Optional WASM kernel (hmp-raster-kernel.c): sequential Huffman MCU decoding. Any failure keeps the JavaScript decoder below.
async function wasmReady(){try{if(!g.HMPRasterWasm){if(typeof importScripts==='function')importScripts('./hmp-raster-wasm.js');else if(BASE)await new Promise((res,rej)=>{const s=document.createElement('script');s.src=new URL('./hmp-raster-wasm.js',BASE).href;s.onload=res;s.onerror=rej;document.head.append(s)})}await g.HMPRasterWasm?.ready(3)}catch{}}
let wasmCalls=0;
function newKernel(){try{const K=g.HMPRasterWasm?.create();return K&&K.x.jr_run?K:null}catch{return null}}
function createReader(file,K){
 const buf=K?K.u8.subarray(K.in,K.in+CH+SAFE*2):new Uint8Array(CH+SAFE*2);
 let base=0,pos=0,len=0,eof=false,bitbuf=0,bitcnt=0,zf=0,eobrun=0,bad=0;
 async function more(){if(pos>0){buf.copyWithin(0,pos,len);base+=pos;len-=pos;pos=0}const at=base+len,want=Math.min(buf.length-len,file.size-at);if(want>0){buf.set(new Uint8Array(await file.slice(at,at+want).arrayBuffer()),len);len+=want}eof=base+len>=file.size}
 async function load(abs,bb=0,bc=0){bitbuf=bb;bitcnt=bc;zf=0;eobrun=0;bad=0;
  if(len>0&&abs>=base&&abs<base+len){pos=abs-base;return}   // seek inside the current window: same file bytes, no new read
  base=abs;pos=0;len=0;eof=false;await more()}
 function fill(){while(bitcnt<=24){if(pos<len){const b=buf[pos];if(b===255){const n=pos+1<len?buf[pos+1]:(eof?217:0);if(n===0){pos+=2;bitbuf=(bitbuf<<8)|255;bitcnt+=8;continue}bitbuf<<=8;bitcnt+=8;zf++;continue}pos++;bitbuf=(bitbuf<<8)|b;bitcnt+=8}else{bitbuf<<=8;bitcnt+=8;zf++}}}
 function huff(t){if(bitcnt<16)fill();const e=t.look[(bitbuf>>>(bitcnt-9))&511];if(e){bitcnt-=e>>8;return e&255}
  const p=(bitbuf>>>(bitcnt-16))&65535;for(let l=10;l<=16;l++){const c=p>>>(16-l);if(c<=t.maxcode[l]){bitcnt-=l;return t.syms[t.valptr[l]+c-t.mincode[l]]}}bitcnt-=16;bad++;return 0}
 function recv(n){if(bitcnt<n)fill();bitcnt-=n;return (bitbuf>>>bitcnt)&((1<<n)-1)}
 function bit(){if(bitcnt<1)fill();bitcnt--;return (bitbuf>>>bitcnt)&1}
 function restart(S){bitcnt=0;bitbuf=0;eobrun=0;zf=0;const lim=Math.min(len-1,pos+256);for(let k=pos;k<lim;k++){if(buf[k]===255){const m=buf[k+1];if(m>=0xd0&&m<=0xd7){pos=k+2;break}if(m!==0&&m!==255)break}}for(const c of S.comps)c.pred=0}
 function blockSeq(c,b,S){const dc=c.dc,ac=c.ac;let t=huff(c.dcT),d=0;if(t){d=recv(t);if(d<(1<<(t-1)))d-=(1<<t)-1}c.pred+=d;dc[b]=c.pred;const ao=b*63,at=c.acT;
  for(let k=1;k<64;){const rs=huff(at),s=rs&15,r=rs>>4;if(s===0){if(r<15)break;k+=16;continue}k+=r;if(k>63)break;let v=recv(s);if(v<(1<<(s-1)))v-=(1<<s)-1;ac[ao+ZZ1[k]]=v;k++}}
 function blockDCFirst(c,b,S){const t=huff(c.dcT);let d=0;if(t){d=recv(t);if(d<(1<<(t-1)))d-=(1<<t)-1}c.pred+=d;c.dc[b]=c.pred<<S.al}
 function blockDCRefine(c,b,S){if(bit())c.dc[b]|=1<<S.al}
 function blockACFirst(c,b,S){if(eobrun>0){eobrun--;return}const ac=c.ac,ao=b*63,at=c.acT,al=S.al;
  for(let k=S.ss;k<=S.se;k++){const rs=huff(at),s=rs&15,r=rs>>4;if(s){k+=r;if(k>63)break;let v=recv(s);if(v<(1<<(s-1)))v-=(1<<s)-1;ac[ao+ZZ1[k]]=v*(1<<al)}else{if(r===15){k+=15}else{eobrun=1<<r;if(r)eobrun+=recv(r);eobrun--;break}}}}
 function blockACRefine(c,b,S){const ac=c.ac,ao=b*63,at=c.acT,p1=1<<S.al,m1=-p1,se=S.se;let k=S.ss;
  if(eobrun===0){for(;k<=se;k++){const rs=huff(at);let r=rs>>4,s=rs&15;
    if(s){s=bit()?p1:m1}else if(r!==15){eobrun=1<<r;if(r)eobrun+=recv(r);break}
    do{const i=ao+ZZ1[k],v=ac[i];if(v!==0){if(bit()&&(v&p1)===0)ac[i]=v>=0?v+p1:v+m1}else{if(--r<0)break}k++}while(k<=se);
    if(s&&k<=se)ac[ao+ZZ1[k]]=s}}
  if(eobrun>0){for(;k<=se;k++){const i=ao+ZZ1[k],v=ac[i];if(v!==0&&bit()&&(v&p1)===0)ac[i]=v>=0?v+p1:v+m1}eobrun--}}
 const BLK={seq:blockSeq,dcfirst:blockDCFirst,dcrefine:blockDCRefine,acfirst:blockACFirst,acrefine:blockACRefine};
 // decode units u..n-1 of one scan row; returns the unit reached (stops early when the window needs more bytes)
 // WASM path: the file window lives in the kernel heap; blocks are decoded into staged planes and copied back per call.
 const jst=K?new Int32Array(K.mem.buffer,K.x.jr_state(),8):null,jcd=K?new Int32Array(K.mem.buffer,K.x.jr_comps(),32):null;
 function wasmSetup(S){
  const nc=S.comps.length;let ok=nc<=4&&S.mode==='seq',offD=0,offA=0;const tb=K.x.jr_tables();
  if(ok)for(let i=0;i<nc;i++){const c=S.comps[i],nb=c.v*c.bw;c.wdc=K.rowA+offD;c.wac=K.rowB+offA;offD+=nb*2;offA+=nb*126;
   const d=c.dcT,a=c.acT;if(!d||!a||d.syms.length>256||a.syms.length>256||Array.prototype.some.call(d.syms,v=>v>15)){ok=false;break}
   for(const [slot,t] of [[i*2,d],[i*2+1,a]]){const base=tb+slot*1536;new Uint16Array(K.mem.buffer,base,512).set(t.look);new Int32Array(K.mem.buffer,base+1024,18).set(t.maxcode);new Int32Array(K.mem.buffer,base+1096,17).set(t.valptr);new Int32Array(K.mem.buffer,base+1164,17).set(t.mincode);K.u8.fill(0,base+1232,base+1488);K.u8.set(t.syms,base+1232)}}
  if(offD>K.rowCap||offA>K.rowCap)ok=false;
  S.wk=ok;if(ok)for(let i=0;i<nc;i++){const c=S.comps[i],nb=c.v*c.bw;c.sdc=new Int16Array(K.mem.buffer,c.wdc,nb);c.sac=new Int16Array(K.mem.buffer,c.wac,nb*63)}}
 function runWasm(S,u,n,rowIdx,upr,ov){const nc=S.comps.length,x=K.x,u0=u;wasmCalls++;
  if(u0===0)for(const c of S.comps){c.sdc.set(c.dc);c.sac.set(c.ac)}
  for(let i=0;i<nc;i++){const c=S.comps[i],o=i*8;jcd[o]=c.h;jcd[o+1]=c.v;jcd[o+2]=c.bw;jcd[o+3]=i*2;jcd[o+4]=i*2+1;jcd[o+5]=c.pred;jcd[o+6]=c.wdc;jcd[o+7]=c.wac}
  jst[0]=pos;jst[1]=len;jst[2]=eof?1:0;jst[3]=bitbuf|0;jst[4]=bitcnt;jst[5]=zf;jst[6]=bad;
  const u1=x.jr_run(nc,u,n,rowIdx,upr,S.ri|0);
  pos=jst[0];bitbuf=jst[3];bitcnt=jst[4];zf=jst[5];bad=jst[6];
  for(let i=0;i<nc;i++){const c=S.comps[i];c.pred=jcd[i*8+5];
   for(let vy=0;vy<c.v;vy++){const lo=vy*c.bw+u0*c.h,hi=vy*c.bw+u1*c.h;c.dc.set(c.sdc.subarray(lo,hi),lo);c.ac.set(c.sac.subarray(lo*63,hi*63),lo*63)}}
  if(ov)for(let uu=u0;uu<u1;uu++)for(let i=0;i<nc;i++){const c=S.comps[i];
   for(let vy=0;vy<c.v;vy++)for(let hx=0;hx<c.h;hx++){const b=vy*c.bw+uu*c.h+hx,mx=S.inter?uu:(uu/c.hi)|0,my=S.inter?rowIdx:(rowIdx/c.vi)|0;
    ov.sum[(((my/ov.bm)|0)*ov.w+((mx/ov.bm)|0))*ov.nc+c.idx]+=c.dc[b]*c.q0}}
  return u1}
 function run(S,u,n,rowIdx,upr,ov){if(K&&S.mode==='seq'){if(S.wk===undefined)wasmSetup(S);if(S.wk)return runWasm(S,u,n,rowIdx,upr,ov)}return runJs(S,u,n,rowIdx,upr,ov)}
 function runJs(S,u,n,rowIdx,upr,ov){const comps=S.comps,nc=comps.length,fn=BLK[S.mode],ri=S.ri,dcMode=S.mode==='seq'||S.mode==='dcfirst';
  for(;u<n;u++){if(!eof&&len-pos<SAFE)return u;const gi=rowIdx*upr+u;if(ri&&gi>0&&gi%ri===0)restart(S);
   for(let ci=0;ci<nc;ci++){const c=comps[ci];
    for(let vy=0;vy<c.v;vy++)for(let hx=0;hx<c.h;hx++){const b=vy*c.bw+u*c.h+hx;fn(c,b,S);
     if(ov&&dcMode){const mx=S.inter?u:(u/c.hi)|0,my=S.inter?rowIdx:(rowIdx/c.vi)|0;ov.sum[(((my/ov.bm)|0)*ov.w+((mx/ov.bm)|0))*ov.nc+c.idx]+=c.dc[b]*c.q0}}}}
  return u}
 async function nextMarker(){for(;;){for(let k=pos;k<len-1;k++){if(buf[k]===255){const m=buf[k+1];if(m!==0&&m!==255&&!(m>=0xd0&&m<=0xd7)){pos=k;return base+k}}}if(eof)return -1;pos=Math.max(pos,len-1);await more()}}
 return {more,load,run,nextMarker,restart,
  state:(S)=>({pos:base+pos,bb:bitbuf>>>0,bc:bitcnt,eob:eobrun,pred:S.comps.map(c=>c.pred)}),
  starved:()=>zf,resetStarved(){zf=0},bad:()=>bad,eof:()=>eof,setEob(v){eobrun=v},
  needMore:()=>!eof&&len-pos<SAFE,free(){}};
}

// ---- spill storage for coefficient planes ----
async function createStore(total,life){
 const quotaOk=async()=>{try{const e=await navigator.storage.estimate();return !e||!(e.quota-e.usage<total*1.1)}catch{return true}};
 if(typeof navigator!=='undefined'&&navigator.storage?.getDirectory&&typeof FileSystemFileHandle!=='undefined'&&FileSystemFileHandle.prototype.createSyncAccessHandle&&typeof WorkerGlobalScope!=='undefined'){
  try{if(!await quotaOk())throw 0;const root=await navigator.storage.getDirectory(),name='hmp-jpg-'+crypto.randomUUID(),fh=await root.getFileHandle(name,{create:true}),h=await fh.createSyncAccessHandle();h.truncate(total);
   return {kind:'opfs',read(at,u8){h.read(u8,{at})},write(at,u8){h.write(u8,{at})},async close(){try{h.close()}catch{}try{await root.removeEntry(name)}catch{}}}}catch(e){}}
 if(total>384*MiB)throw friendly('This picture is too large to open here: its progressive layout needs temporary disk storage, which this browser did not allow.',{hmpUnsupported:true});
 const m=new Uint8Array(total);return {kind:'ram',read(at,u8){u8.set(m.subarray(at,at+u8.length))},write(at,u8){m.set(u8,at)},async close(){}}}

function fancyIDCT(){const ws=new Float32Array(64),bl=new Float32Array(64);
 return function(dc,ac,ao,qs,out,oo,stride){bl[0]=dc*qs[0];let nz=0;for(let n=1;n<64;n++){const v=ac[ao+n-1];bl[n]=v*qs[n];nz|=v}
  if(!nz){let v=(bl[0]+128.5)|0;v=v<0?0:v>255?255:v;for(let r=0;r<8;r++){const o=oo+r*stride;out.fill(v,o,o+8)}return}
  for(let c=0;c<8;c++){let t0=bl[c],t1=bl[16+c],t2=bl[32+c],t3=bl[48+c];const t10=t0+t2,t11=t0-t2,t13=t1+t3,t12=(t1-t3)*1.414213562-t13;t0=t10+t13;t3=t10-t13;t1=t11+t12;t2=t11-t12;
   let t4=bl[8+c],t5=bl[24+c],t6=bl[40+c],t7=bl[56+c];const z13=t6+t5,z10=t6-t5,z11=t4+t7,z12=t4-t7;t7=z11+z13;const u11=(z11-z13)*1.414213562,z5=(z10+z12)*1.847759065,u10=1.082392200*z12-z5,u12=-2.613125930*z10+z5;t6=u12-t7;t5=u11-t6;t4=u10+t5;
   ws[c]=t0+t7;ws[56+c]=t0-t7;ws[8+c]=t1+t6;ws[48+c]=t1-t6;ws[16+c]=t2+t5;ws[40+c]=t2-t5;ws[32+c]=t3+t4;ws[24+c]=t3-t4}
  for(let r=0;r<8;r++){const i=r*8;let t0=ws[i]+128.5,t1=ws[i+2],t2=ws[i+4],t3=ws[i+6];const t10=t0+t2,t11=t0-t2,t13=t1+t3,t12=(t1-t3)*1.414213562-t13;t0=t10+t13;t3=t10-t13;t1=t11+t12;t2=t11-t12;
   let t4=ws[i+1],t5=ws[i+3],t6=ws[i+5],t7=ws[i+7];const z13=t6+t5,z10=t6-t5,z11=t4+t7,z12=t4-t7;t7=z11+z13;const u11=(z11-z13)*1.414213562,z5=(z10+z12)*1.847759065,u10=1.082392200*z12-z5,u12=-2.613125930*z10+z5;t6=u12-t7;t5=u11-t6;t4=u10+t5;
   const o=oo+r*stride;let v;
   v=(t0+t7)|0;out[o]=v<0?0:v>255?255:v;v=(t0-t7)|0;out[o+7]=v<0?0:v>255?255:v;v=(t1+t6)|0;out[o+1]=v<0?0:v>255?255:v;v=(t1-t6)|0;out[o+6]=v<0?0:v>255?255:v;
   v=(t2+t5)|0;out[o+2]=v<0?0:v>255?255:v;v=(t2-t5)|0;out[o+5]=v<0?0:v>255?255:v;v=(t3+t4)|0;out[o+4]=v<0?0:v>255?255:v;v=(t3-t4)|0;out[o+3]=v<0?0:v>255?255:v}}}

// ---- marker parsing ----
async function readBytes(file,p,n){if(p+n>file.size)n=Math.max(0,file.size-p);return new Uint8Array(await file.slice(p,p+n).arrayBuffer())}
async function parseSegments(file,p,H){ // parse tables until SOS/EOI; returns {sos,start}|null
 for(;;){const h=await readBytes(file,p,8);if(h.length<2)return null;if(h[0]!==255){p++;continue}let i=1;while(i<h.length&&h[i]===255)i++;if(i>=h.length){p+=i;continue}
  const m=h[i];p+=i+1;
  if(m===0xd8||m===0x01||(m>=0xd0&&m<=0xd7))continue;if(m===0xd9)return null;if(m===0)continue;
  const lb=await readBytes(file,p,2);if(lb.length<2)return null;const L=(lb[0]<<8)|lb[1];if(L<2)return null;const d=await readBytes(file,p+2,L-2);const next=p+L;
  if(m===0xda){const ns=d[0],comps=[];for(let i=0;i<ns;i++)comps.push({cs:d[1+i*2],td:d[2+i*2]>>4,ta:d[2+i*2]&15});return {sos:{comps,ss:d[1+ns*2],se:d[2+ns*2],ah:d[3+ns*2]>>4,al:d[3+ns*2]&15},start:next}}
  if(m===0xc4){for(let i=0;i<d.length;){const tc=d[i]>>4,th=d[i]&15,counts=d.slice(i+1,i+17);let n=0;for(const c of counts)n+=c;const syms=d.slice(i+17,i+17+n);H.huff[tc*4+(th&3)]=buildHuff(counts,syms);i+=17+n}}
  else if(m===0xdb){for(let i=0;i<d.length;){const pq=d[i]>>4,tq=d[i]&3;i++;const t=new Int32Array(64);for(let k=0;k<64;k++){t[ZZ[k]]=pq?(d[i]<<8)|d[i+1]:d[i];i+=pq?2:1}H.q[tq]=t}}
  else if(m===0xdd)H.ri=(d[0]<<8)|d[1];
  else if(m===0xc0||m===0xc1||m===0xc2){if(H.sof)throw unsupported('This JPEG has an unusual structure.');
   H.sof={prog:m===0xc2,p:d[0],h:(d[1]<<8)|d[2],w:(d[3]<<8)|d[4],comps:[]};for(let i=0;i<d[5];i++)H.sof.comps.push({id:d[6+i*3],h:d[7+i*3]>>4,v:d[7+i*3]&15,tq:d[8+i*3]&3})}
  else if((m>=0xc3&&m<=0xcf)&&m!==0xc4&&m!==0xc8&&m!==0xcc)throw unsupported('This JPEG uses arithmetic coding, lossless or hierarchical mode.');
  else if(m===0xcc||m===0xc8)throw unsupported('This JPEG uses arithmetic coding.');
  else if(m===0xee&&d.length>=12&&d[0]===65&&d[1]===100&&d[2]===111&&d[3]===98&&d[4]===101)H.adobe=d[11];
  else if(m===0xe0&&d[0]===74&&d[1]===70&&d[2]===73&&d[3]===70)H.jfif=true;
  else if(m===0xe1&&H.orient===undefined&&d.length>14&&d[0]===69&&d[1]===120&&d[2]===105&&d[3]===102){const t=6,le=d[t]===73,u16=o=>le?d[o]|(d[o+1]<<8):(d[o]<<8)|d[o+1],u32=o=>le?(d[o]|(d[o+1]<<8)|(d[o+2]<<16)|(d[o+3]<<24))>>>0:((d[o]<<24)|(d[o+1]<<16)|(d[o+2]<<8)|d[o+3])>>>0;
   try{const ifd=t+u32(t+4);const n=u16(ifd);for(let i=0;i<n&&ifd+14+i*12<d.length;i++){const e=ifd+2+i*12;if(u16(e)===0x112){const v=u16(e+8);if(v>=1&&v<=8)H.orient=v}}}catch{}}
  p=next}}
async function probe(file){const H={huff:[],q:[],ri:0};const b=await readBytes(file,0,2);if(b.length<2||b[0]!==255||b[1]!==216)return null;
 try{await parseSegments(file,2,H)}catch(e){if(!H.sof)return null}return H.sof?{width:H.sof.w,height:H.sof.h,progressive:H.sof.prog,comps:H.sof.comps.length}:null}

async function open(file,life,opts={}){
 life?.throwIfAborted();await wasmReady();
 const H={huff:[],q:[],ri:0};const b=await readBytes(file,0,2);if(b.length<2||b[0]!==255||b[1]!==216)throw unsupported('This does not look like a JPEG file.');
 let first=await parseSegments(file,2,H);const S0=H.sof;
 if(!S0||!first)throw unsupported('This JPEG has no readable image data.');
 if(S0.p!==8)throw unsupported('This JPEG uses 12-bit samples.');
 const W=S0.w,Hh=S0.h,nc=S0.comps.length;
 if(!W||!Hh)throw unsupported('This JPEG declares no image height (DNL).');
 if(![1,3,4].includes(nc))throw unsupported('This JPEG has an unusual number of color channels.');
 const comps=S0.comps.map((c,i)=>({idx:i,id:c.id,hi:nc===1?1:c.h,vi:nc===1?1:c.v,tq:c.tq}));
 if(comps.some(c=>c.hi<1||c.hi>4||c.vi<1||c.vi>4))throw unsupported('This JPEG has invalid sampling factors.');
 const hmax=Math.max(...comps.map(c=>c.hi)),vmax=Math.max(...comps.map(c=>c.vi)),mcusX=Math.ceil(W/(8*hmax)),mcusY=Math.ceil(Hh/(8*vmax));
 for(const c of comps){c.bw=mcusX*c.hi;c.bh=mcusY*c.vi;c.cw=Math.ceil(W*c.hi/hmax);c.ch=Math.ceil(Hh*c.vi/vmax);c.sbw=Math.ceil(c.cw/8);c.sbh=Math.ceil(c.ch/8)}
 const warnings=[],orient=H.orient||1,swap=orient>=5;
 const stride=Math.max(1,Math.ceil(mcusY/65536)),nIdx=Math.ceil(mcusY/stride);
 const ixPos=new Float64Array(nIdx),ixBB=new Uint32Array(nIdx),ixBC=new Uint8Array(nIdx),ixPred=new Int16Array(nIdx*4),ixEob=new Uint32Array(nIdx);
 // overview binning (MCU based)
 let bm=1;while(Math.ceil(mcusX/bm)*Math.ceil(mcusY/bm)>BIN_MAX)bm++;
 const ov={bm,w:Math.ceil(mcusX/bm),h:Math.ceil(mcusY/bm),nc,sum:null};ov.sum=new Float32Array(ov.w*ov.h*nc);
 const prog=S0.prog;
 let quant=null,rowsReady=0,ovRows=0,finished=false,scanErr=null,store=null,spillOff=null,damaged=-1,closed=false,ovDone=false;
 const waiters=[];const wake=()=>{const w=waiters.splice(0);for(const f of w)f()};
 const waitProgress=(signal)=>new Promise((res,rej)=>{if(signal?.aborted)return rej(signal.reason);const f=()=>{signal?.removeEventListener('abort',ab);res()},ab=()=>{const i=waiters.indexOf(f);if(i>=0)waiters.splice(i,1);rej(signal.reason)};waiters.push(f);signal?.addEventListener('abort',ab,{once:true})});
 const cache=new Map(); // mcu row -> {dc:[],ac:[]}
 const stream=!prog&&first.sos.comps.length===nc&&first.sos.ss===0&&first.sos.se===63;
 // ---- scan engine ----
 function scanComps(sos){return sos.comps.map(sc=>{const c=comps.find(x=>x.id===sc.cs);if(!c)throw unsupported('This JPEG scan references an unknown channel.');const dcT=H.huff[sc.td],acT=H.huff[4+sc.ta];return {c,dcT,acT}})}
 function makeScan(sos,start){const sc=scanComps(sos),inter=sos.comps.length>1;
  const mode=!prog?'seq':sos.ss===0?(sos.ah===0?'dcfirst':'dcrefine'):(sos.ah===0?'acfirst':'acrefine');
  if(mode==='seq'||mode==='dcfirst'){for(const s of sc)if(!s.dcT)throw unsupported('This JPEG is missing a Huffman table.')}
  if(mode==='seq'||mode==='acfirst'||mode==='acrefine'){for(const s of sc)if(!s.acT)throw unsupported('This JPEG is missing a Huffman table.')}
  if(prog&&sos.ss>0&&sc.length!==1)throw unsupported('This JPEG has an invalid progressive scan.');
  const S={mode,ss:sos.ss,se:Math.min(63,sos.se),ah:sos.ah,al:sos.al,ri:H.ri,inter,start,
   comps:sc.map(({c,dcT,acT})=>({idx:c.idx,hi:c.hi,vi:c.vi,h:inter?c.hi:1,v:inter?c.vi:1,bw:c.bw,dcT,acT,pred:0,q0:(H.q[c.tq]||[8])[0],dc:null,ac:null,ref:c}))};
  S.needDC=mode==='seq'||mode==='dcfirst'||mode==='dcrefine';S.needAC=mode==='seq'||mode==='acfirst'||mode==='acrefine';
  S.rows=inter?mcusY:S.comps[0].ref.sbh;S.upr=inter?mcusX:S.comps[0].ref.sbw;return S}
 const dcBytes=c=>c.bw*c.bh*2,acBytes=c=>c.bw*c.bh*126;
 function layoutSpill(){spillOff=[];let t=0;for(const c of comps){spillOff.push({dc:t,ac:t+dcBytes(c)});t+=dcBytes(c)+acBytes(c)}return t}
 const rowSpan=(c,S)=>{const inter=S?S.inter:true;return inter?c.vi:1};
 function allocRow(S){for(const c of S.comps){const nb=c.v*c.bw;c.dc=new Int16Array(nb);c.ac=new Int16Array(nb*63)}}
 async function runScan(S,rd,streaming){
  allocRow(S);let t0=performance.now();
  for(let r=0;r<S.rows;r++){
   life?.throwIfAborted();if(closed)return;
   if(streaming){if(r%stride===0){const st=rd.state(S),k=r/stride;ixPos[k]=st.pos;ixBB[k]=st.bb;ixBC[k]=st.bc;ixEob[k]=0;for(let i=0;i<st.pred.length;i++)ixPred[k*4+i]=st.pred[i]}for(const c of S.comps){c.dc.fill(0);c.ac.fill(0)}}
   else{for(const c of S.comps){const ref=c.ref,r0=S.inter?r*ref.vi:r;if(S.needDC)store.read(spillOff[ref.idx].dc+r0*c.bw*2,new Uint8Array(c.dc.buffer));if(S.needAC)store.read(spillOff[ref.idx].ac+r0*c.bw*126,new Uint8Array(c.ac.buffer));}}
   rd.resetStarved();let u=0;const ovArg=(S.mode==='seq'||S.mode==='dcfirst')&&!ovDone?ov:null;
   while(u<S.upr){u=rd.run(S,u,S.upr,r,S.upr,ovArg);if(u<S.upr){await rd.more();if(rd.eof()&&rd.needMore()===false&&rd.starved()>4096)break}}
   if(rd.starved()>=64&&u>=S.upr||rd.bad()>2000){if(streaming){damaged=r;throw friendly('damaged')}}
   if(streaming){rowsReady=r+1;ovRows=Math.floor(rowsReady/bm);if(!(r&7)||rowsReady===mcusY)wake();
    // keep a few recent rows decodable without re-decoding
    }else{for(const c of S.comps){const ref=c.ref,r0=S.inter?r*ref.vi:r;if(S.needDC)store.write(spillOff[ref.idx].dc+r0*c.bw*2,new Uint8Array(c.dc.buffer));if(S.needAC)store.write(spillOff[ref.idx].ac+r0*c.bw*126,new Uint8Array(c.ac.buffer))}}
   if(performance.now()-t0>10){await yieldNow();t0=performance.now()}
  }
 }
 let dcScanStart=true;
 async function background(){
  try{
   if(stream){const S=makeScan(first.sos,first.start);const rd=createReader(file,stream?newKernel():null);await rd.load(first.start);
    try{await runScan(S,rd,true)}catch(e){if(e?.message==='damaged'){warnings.push(`This picture is damaged after about row ${(damaged*8*vmax).toLocaleString()}; showing what could be read.`);}else throw e}
    if(damaged>=0){// fill remaining index so seeks never read past the damage
      for(let k=Math.ceil(damaged/stride);k<nIdx;k++){ixPos[k]=-1}}
    rowsReady=mcusY;ovRows=ov.h;ovDone=true;finished=true;wake();return}
   // multi-scan / progressive: spill coefficients
   const total=layoutSpill();store=await createStore(total,life);
   let seg=first,nScans=0,dcDone=new Set();
   while(seg){life?.throwIfAborted();if(closed)return;
    const S=makeScan(seg.sos,seg.start);const rd=createReader(file);await rd.load(seg.start);
    try{await runScan(S,rd,false)}catch(e){if(e?.hmpFriendly&&e.message==='damaged')break;throw e}
    nScans++;
    if(S.mode==='dcfirst'||(S.mode==='seq')){for(const s of S.comps)dcDone.add(s.idx);if(dcDone.size===nc&&!ovDone){ovDone=true;ovRows=ov.h;rowsReady=mcusY;wake()}}
    const m=await rd.nextMarker();if(m<0)break;const nxt=await parseSegments(file,m,H);if(!nxt)break;seg=nxt;
    if(nScans>4096)break}
   if(!ovDone){ovDone=true;ovRows=ov.h;rowsReady=mcusY}
   finished=true;wake();
  }catch(e){if(life?.aborted||closed)return;scanErr=e;finished=true;rowsReady=mcusY;ovRows=ov.h;ovDone=true;if(!e?.hmpFriendly)console.warn('JPEG scan failed',e);warnings.push(e?.hmpFriendly?e.message:'This picture could only be partly read; some areas may be gray.');wake()}
 }
 const bg=background();
 // wait until the first rows exist so decoding errors that make the file unusable surface now
 if(stream){while(rowsReady<1&&!finished)await waitProgress(life)}
 else{while(!ovDone&&!finished)await waitProgress(life)}
 if(scanErr&&rowsReady===0)throw scanErr.hmpFriendly?scanErr:friendly('This JPEG could not be decoded.',{hmpUnsupported:true});

 // ---- quantization (AAN prescaled) ----
 const qs=comps.map(c=>{const t=H.q[c.tq];if(!t)throw unsupported('This JPEG is missing a quantization table.');const f=new Float32Array(64);for(let n=0;n<64;n++)f[n]=t[n]*AAN[n>>3]*AAN[n&7]/8;return f});
 const q0=comps.map(c=>H.q[c.tq][0]);
 // ---- color model ----
 let model;
 if(nc===1)model='gray';else if(nc===3)model=(H.adobe!==undefined?H.adobe===0:(!H.jfif&&comps[0].id===82&&comps[1].id===71&&comps[2].id===66))?'rgb':'ycc';else model=H.adobe===2?'ycck':'cmyk';
 const adobe=H.adobe!==undefined;
 // ---- coefficient rows for rendering ----
 const rr=createReader(file,stream?newKernel():null);let rrBusy=Promise.resolve();
 function newRowBufs(){return {dc:comps.map(c=>new Int16Array(c.vi*c.bw)),ac:comps.map(c=>new Int16Array(c.vi*c.bw*63))}}
 // Keep enough decoded MCU rows (<= 32 MiB, 6..64 rows; O(width), never O(file)) for one 1:1 tile band, so the next tile beside it
 // reuses them instead of Huffman-decoding the same rows again.
 const KEEP=Math.max(ROW_CACHE,Math.min(64,Math.floor(32*MiB/Math.max(1,comps.reduce((t,c)=>t+c.vi*c.bw*128,0)))));
 function remember(m,o){cache.set(m,o);while(cache.size>KEEP){cache.delete(cache.keys().next().value)}}
 async function decodeStreamRow(m,signal){ // sequential decode from the nearest index entry; caches every row passed
  const k=Math.floor(m/stride),r0=k*stride;if(ixPos[k]<0)return null;
  const S=makeScan(first.sos,first.start);S.ri=H.ri;const st={pos:ixPos[k],bb:ixBB[k],bc:ixBC[k]};
  await rr.load(st.pos,st.bb,st.bc);for(let i=0;i<S.comps.length;i++)S.comps[i].pred=ixPred[k*4+i];
  for(let r=r0;r<=m;r++){signal?.throwIfAborted();life?.throwIfAborted();const o=cache.get(r)||newRowBufs();
   for(let i=0;i<S.comps.length;i++){S.comps[i].dc=o.dc[i];S.comps[i].ac=o.ac[i];o.dc[i].fill(0);o.ac[i].fill(0)}
   let u=0;while(u<mcusX){u=rr.run(S,u,mcusX,r,mcusX,null);if(u<mcusX)await rr.more()}
   if(r>=m-KEEP+1||r===m)remember(r,o);if(r===m)return o}
  return null}
 async function getRow(m,signal){
  if(prog||!stream){if(!finished){while(!finished)await waitProgress(signal)}}else while(rowsReady<=m&&!finished)await waitProgress(signal);
  let o=cache.get(m);if(o){cache.delete(m);cache.set(m,o);return o}
  if(damaged>=0&&m>=damaged&&stream)return newRowBufs();
  if(stream){const prev=rrBusy;let done;rrBusy=new Promise(r=>done=r);try{await prev;o=cache.get(m)||await decodeStreamRow(m,signal)}finally{done()}return o||newRowBufs()}
  o=newRowBufs();if(store){comps.forEach((c,i)=>{store.read(spillOff[i].dc+m*c.vi*c.bw*2,new Uint8Array(o.dc[i].buffer));store.read(spillOff[i].ac+m*c.vi*c.bw*126,new Uint8Array(o.ac[i].buffer))})}remember(m,o);return o}
 const idct=fancyIDCT();
 // ---- level builders ----
 const clampB=v=>v<0?0:v>255?255:v;
 function colorLine(planes,rw,out,oo){ // planes: per-comp Uint8Array(rw)
  if(model==='gray'){const y=planes[0];for(let i=0;i<rw;i++){const v=y[i],o=oo+i*4;out[o]=v;out[o+1]=v;out[o+2]=v;out[o+3]=255}return}
  const a=planes[0],b=planes[1],c=planes[2],d=planes[3];
  if(model==='rgb'){for(let i=0;i<rw;i++){const o=oo+i*4;out[o]=a[i];out[o+1]=b[i];out[o+2]=c[i];out[o+3]=255}return}
  if(model==='ycc'){for(let i=0;i<rw;i++){const y=a[i],cb=b[i]-128,cr=c[i]-128,o=oo+i*4;let v=(y+1.402*cr+.5)|0;out[o]=v<0?0:v>255?255:v;v=(y-.344136*cb-.714136*cr+.5)|0;out[o+1]=v<0?0:v>255?255:v;v=(y+1.772*cb+.5)|0;out[o+2]=v<0?0:v>255?255:v;out[o+3]=255}return}
  for(let i=0;i<rw;i++){let r=a[i],gg=b[i],bb=c[i];const k=d[i],o=oo+i*4;
   if(model==='ycck'){const y=a[i],cb=b[i]-128,cr=c[i]-128;r=clampB((y+1.402*cr+.5)|0);gg=clampB((y-.344136*cb-.714136*cr+.5)|0);bb=clampB((y+1.772*cb+.5)|0);r=255-r;gg=255-gg;bb=255-bb}
   if(adobe){out[o]=r*k/255;out[o+1]=gg*k/255;out[o+2]=bb*k/255}else{out[o]=(255-r)*(255-k)/255;out[o+1]=(255-gg)*(255-k)/255;out[o+2]=(255-bb)*(255-k)/255}out[o+3]=255}}
 async function buildLevel(f,x0,x1,y0,y1,signal){
  const bs=f===1?8:1,Wl=f===1?W:Math.ceil(W/8),Hl=f===1?Hh:Math.ceil(Hh/8);x1=Math.min(x1,Wl);y1=Math.min(y1,Hl);x0=Math.max(0,x0);y0=Math.max(0,y0);
  const rw=x1-x0,rh=y1-y0;if(rw<=0||rh<=0)return {rgba:new Uint8ClampedArray(4),w:1,h:1,x0,y0,fx:f,fy:f};
  const mrh=f===1?8*vmax:vmax,m0=Math.floor(y0/mrh),m1=Math.min(mcusY-1,Math.floor((y1-1)/mrh));
  const P=comps.map((c,ci)=>{const hs=hmax/c.hi,vs=vmax/c.vi,cWl=f===1?c.cw:Math.ceil(c.cw/8),cHl=f===1?c.ch:Math.ceil(c.ch/8);
   const cx0=Math.max(0,Math.floor(x0/hs)-1),cx1=Math.min(cWl,Math.ceil(x1/hs)+1),bxa=f===1?Math.floor(cx0/8):cx0,bxb=Math.max(bxa+1,f===1?Math.ceil(cx1/8):cx1),pcx=bxa*bs,pw=(bxb-bxa)*bs;
   const ma=vs>1?Math.max(0,m0-1):m0,mb=vs>1?Math.min(mcusY-1,m1+1):m1,crows=f===1?8*c.vi:c.vi,pry=ma*crows,ph=(mb-ma+1)*crows;
   return {c,ci,hs,vs,cWl,cHl,bxa,bxb,pcx,pw,ma,mb,crows,pry,ph,data:new Uint8Array(pw*ph)}});
  const mS=Math.min(...P.map(p=>p.ma)),mE=Math.max(...P.map(p=>p.mb));for(let m=mS;m<=mE;m++){signal?.throwIfAborted();const row=await getRow(m,signal);
   for(const p of P){if(m<p.ma||m>p.mb)continue;const c=p.c,dc=row.dc[p.ci],ac=row.ac[p.ci],qa=qs[p.ci];
    for(let vy=0;vy<c.vi;vy++){const by=(m-p.ma)*c.vi+vy;for(let bx=p.bxa;bx<p.bxb;bx++){const bi=vy*c.bw+bx;
     if(f===1)idct(dc[bi],ac,bi*63,qa,p.data,by*8*p.pw+(bx-p.bxa)*8,p.pw);else{const v=(dc[bi]*q0[p.ci]/8+128.5)|0;p.data[by*p.pw+(bx-p.bxa)]=v<0?0:v>255?255:v}}}}}
  const out=new Uint8ClampedArray(rw*rh*4),lines=comps.map(()=>new Uint8Array(rw));
  for(let Y=y0;Y<y1;Y++){for(const p of P){const ln=lines[p.ci],dat=p.data,pw=p.pw,hs=p.hs,vs=p.vs;
    const rowAt=cy=>{cy=cy<0?0:cy>=p.cHl?p.cHl-1:cy;return (cy-p.pry)*pw};
    if(hs===1&&vs===1){const ro=rowAt(Y)-p.pcx+x0;for(let i=0;i<rw;i++)ln[i]=dat[ro+i]}
    else if(hs===2&&vs===1){const ro=rowAt(Y)-p.pcx,last=p.cWl-1;for(let i=0;i<rw;i++){const X=x0+i,ci=X>>1;let nb=(X&1)?ci+1:ci-1;nb=nb<0?0:nb>last?last:nb;ln[i]=(3*dat[ro+ci]+dat[ro+nb]+((X&1)?2:1))>>2}}
    else if(hs===2&&vs===2){const cy=Y>>1,ny=(Y&1)?cy+1:cy-1,r0=rowAt(cy)-p.pcx,r1=rowAt(ny)-p.pcx,last=p.cWl-1;
     for(let i=0;i<rw;i++){const X=x0+i,ci=X>>1;let nb=(X&1)?ci+1:ci-1;nb=nb<0?0:nb>last?last:nb;const t=3*dat[r0+ci]+dat[r1+ci],tn=3*dat[r0+nb]+dat[r1+nb];ln[i]=(3*t+tn+((X&1)?7:8))>>4}}
    else if(hs===1&&vs===2){const cy=Y>>1,ny=(Y&1)?cy+1:cy-1,r0=rowAt(cy)-p.pcx+x0,r1=rowAt(ny)-p.pcx+x0,bias=(Y&1)?2:1;for(let i=0;i<rw;i++)ln[i]=(3*dat[r0+i]+dat[r1+i]+bias)>>2}
    else{const r0=rowAt(Math.floor(Y/vs))-p.pcx;for(let i=0;i<rw;i++){let cx=Math.floor((x0+i)/hs);cx=cx>=p.cWl?p.cWl-1:cx;ln[i]=dat[r0+cx]}}}
   colorLine(lines,rw,out,(Y-y0)*rw*4)}
  return {rgba:out,w:rw,h:rh,x0,y0,fx:f,fy:f}}
 // overview level: one pixel per bin (bm x bm MCUs); not-yet-decoded rows are transparent
 function buildOverview(x0,x1,y0,y1){const ow=ov.w,w=Math.max(1,Math.min(x1,ow)-x0),h=Math.max(1,Math.min(y1,ov.h)-y0),out=new Uint8ClampedArray(w*h*4),pl=comps.map(()=>new Uint8Array(1));const px=comps.map(()=>new Uint8Array(1));
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){const bx=x0+i,by=y0+j,o=(j*w+i)*4;if(by>=ovRows&&!ovDone){continue}
   const nmx=Math.min(bm,mcusX-bx*bm),nmy=Math.min(bm,mcusY-by*bm);
   for(let ci=0;ci<nc;ci++){const cnt=nmx*nmy*comps[ci].hi*comps[ci].vi;px[ci][0]=clampB((ov.sum[(by*ow+bx)*nc+ci]/cnt/8+128+.5)|0)}
   colorLine(px,1,out,o)}
  return {rgba:out,w,h,x0,y0,fx:8*hmax*bm,fy:8*vmax*bm}}
 // ---- render ----
 // [sxa,sxb,sxc, sya,syb,syc]: sx=sxa*ox+sxb*oy+sxc
 const MP=[null,[1,0,0,0,1,0],[-1,0,W,0,1,0],[-1,0,W,0,-1,Hh],[1,0,0,0,-1,Hh],[0,1,0,1,0,0],[0,1,0,-1,0,Hh],[0,-1,W,-1,0,Hh],[0,-1,W,1,0,0]][orient];
 const OW=swap?Hh:W,OH=swap?W:Hh;
 async function render(rect,signal){
  const {x,y,w,h,cols,rows,quality='final'}=rect;
  if(![x,y,w,h].every(Number.isFinite)||!(w>0&&h>0)||!Number.isInteger(cols)||!Number.isInteger(rows)||cols<1||rows<1||cols*rows>MiB)throw Error('Invalid raster viewport');
  life?.throwIfAborted();signal?.throwIfAborted();
  const dx=w/cols,dy=h/rows,r=Math.min(dx,dy),ovFx=8*hmax*bm;
  if(quality==='preview'&&!ovDone&&ovRows===0)return new Uint8ClampedArray(cols*rows*4);
  let kind;if(quality==='preview'&&(ovDone||ovRows>0))kind='ov';else if(ovFx<=r*1.3&&(ovDone||ovRows>0)&&ovFx>8)kind='ov';else if(8<=r*1.3)kind='f8';else kind='f1';
  const nx=Math.min(4,Math.max(1,Math.ceil(dx/(kind==='f1'?1:8)))),ny=Math.min(4,Math.max(1,Math.ceil(dy/(kind==='f1'?1:8))));
  const fx=kind==='ov'?ovFx:kind==='f8'?8:1,fy=kind==='ov'?8*vmax*bm:fx,WL=Math.ceil(W/fx),HL=Math.ceil(Hh/fy);
  const out=new Uint8ClampedArray(cols*rows*4),sxa=MP[0],sxb=MP[1],sxc=MP[2],sya=MP[3],syb=MP[4],syc=MP[5];
  // bands along the destination axis that maps to source y
  const byRows=!swap,lines=byRows?rows:cols;
  const bboxOf=(i0,i1,j0,j1)=>{let mnx=1e18,mxx=-1e18,mny=1e18,mxy=-1e18;for(const [i,j] of [[i0,j0],[i1,j0],[i0,j1],[i1,j1]]){const ox=x+i*dx,oy=y+j*dy,sx=sxa*ox+sxb*oy+sxc,sy=sya*ox+syb*oy+syc;mnx=Math.min(mnx,sx);mxx=Math.max(mxx,sx);mny=Math.min(mny,sy);mxy=Math.max(mxy,sy)}
   return [Math.max(0,Math.floor(mnx/fx)-1),Math.min(WL,Math.ceil(mxx/fx)+1),Math.max(0,Math.floor(mny/fy)-1),Math.min(HL,Math.ceil(mxy/fy)+1)]};
  const full=bboxOf(0,cols,0,rows),area=Math.max(1,(full[1]-full[0])*(full[3]-full[2])),per=Math.max(1,Math.min(lines,Math.floor(lines*LEVEL_PX/area)));
  for(let b0=0;b0<lines;b0+=per){signal?.throwIfAborted();life?.throwIfAborted();const b1=Math.min(lines,b0+per);
   const i0=byRows?0:b0,i1=byRows?cols:b1,j0=byRows?b0:0,j1=byRows?b1:rows;const [lx0,lx1,ly0,ly1]=bboxOf(i0,i1,j0,j1);
   if(lx1<=lx0||ly1<=ly0)continue;
   let lv;
   if(kind==='ov'){const need=Math.min(ov.h,ly1);if(quality!=='preview')while(!ovDone&&ovRows<need)await waitProgress(signal);lv=buildOverview(lx0,lx1,ly0,ly1)}
   else lv=await buildLevel(kind==='f8'?8:1,lx0,lx1,ly0,ly1,signal);
   const L=lv.rgba,LW=lv.w,LH=lv.h;
   // Every orientation maps one output axis to one source axis, so each sub-sample's level column / row offset is computed once
   // per band (same expressions as per pixel before; -1 = outside the picture). p = (CI[i sample] + CJ[j sample]) * 4.
   const CI=new Int32Array((i1-i0)*nx),CJ=new Int32Array((j1-j0)*ny),cell=(s,lim,f,o,n,mul)=>{if(s<0||s>=lim)return -1;let v=((s/f)|0)-o;v=v<0?0:v>=n?n-1:v;return v*mul};
   for(let i=i0;i<i1;i++)for(let aa=0;aa<nx;aa++){const ox=x+(i+(aa+.5)/nx)*dx;CI[(i-i0)*nx+aa]=swap?cell(sya*ox+syc,Hh,fy,lv.y0,LH,LW):cell(sxa*ox+sxc,W,fx,lv.x0,LW,1)}
   for(let j=j0;j<j1;j++)for(let bb=0;bb<ny;bb++){const oy=y+(j+(bb+.5)/ny)*dy;CJ[(j-j0)*ny+bb]=swap?cell(sxb*oy+sxc,W,fx,lv.x0,LW,1):cell(syb*oy+syc,Hh,fy,lv.y0,LH,LW)}
   if(nx===1&&ny===1){for(let j=j0;j<j1;j++){const cj=CJ[j-j0];if(cj<0)continue;for(let i=i0;i<i1;i++){const ci=CI[i-i0];if(ci<0)continue;   // one sample: R/A is the level value itself
     const p=(ci+cj)*4,a=L[p+3],q=(j*cols+i)*4;if(a){out[q]=L[p];out[q+1]=L[p+1];out[q+2]=L[p+2]}out[q+3]=a}}}
   else for(let j=j0;j<j1;j++){const jb=(j-j0)*ny;for(let i=i0;i<i1;i++){let R=0,G=0,B=0,A=0;const ib=(i-i0)*nx;
    for(let bb=0;bb<ny;bb++){const cj=CJ[jb+bb];if(cj<0)continue;for(let aa=0;aa<nx;aa++){const ci=CI[ib+aa];if(ci<0)continue;const p=(ci+cj)*4,a=L[p+3];R+=L[p]*a;G+=L[p+1]*a;B+=L[p+2]*a;A+=a}}
    const q=(j*cols+i)*4;if(A){out[q]=(R/A+.5)|0;out[q+1]=(G/A+.5)|0;out[q+2]=(B/A+.5)|0}out[q+3]=A/(nx*ny)}}
   if((b0/per)%2===1)await yieldNow()}
  return out}
 const info={width:OW,height:OH,format:prog?'Progressive JPEG':'JPEG',compression:'JPEG',warnings,tiled:false,thumbnail:null,colorManaged:false,render,
  async close(){closed=true;wake();try{await bg}catch{}cache.clear();await store?.close()},
  stats(){let c=0;for(const o of cache.values())c+=o.dc.reduce((s,a)=>s+a.byteLength,0)+o.ac.reduce((s,a)=>s+a.byteLength,0);return {ramBytes:c+ov.sum.byteLength+ixPos.byteLength*3,diskBytes:store&&store.kind==='opfs'?spillOff?comps.reduce((s,k)=>s+dcBytes(k)+acBytes(k),0):0:0,ramBlocks:cache.size,diskBlocks:0,syncDiskBlocks:0,rowsReady,finished,wasmCalls}},
  _debug:()=>({rowsReady,finished,ovRows,ovDone,bm,stride,mcusX,mcusY,stream,damaged,store:store?.kind,model,orient})};
 return info}
g.HMPRasterJpeg={open,probe};
})(globalThis);
