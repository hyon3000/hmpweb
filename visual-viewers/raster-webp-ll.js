'use strict';
// Bounded-memory lossless WebP (VP8L) decoder for the raster viewer. Worker only (needs OPFS sync access handles).
// The picture is decoded row by row; every finished RGBA row goes to a temporary OPFS file (deleted on close) and the viewer
// reads the pixels it needs on demand (point-sampled like the PNG path). Lossy VP8 / animated files are not handled here (open() returns null).
// RAM bound (independent of picture size except the small sub-image terms):
//   LZ77 window  : ring of 2^21 pixels = 8 MiB. VP8L distances never exceed 1048576+ pixels, so earlier rows are never re-read from disk.
//   file window  : <= 8 MiB, colour cache <= 8 KiB, rows <= a few x width x 4 B, output staging 1 MiB, Huffman tables (per used group).
//   sub-images   : predictor / cross-colour / entropy-group maps are kept whole: about (1 + 4 + 2) bytes per transform block,
//                  i.e. <= 7/(blockSide^2) bytes per pixel (libwebp uses blockSide 16+ for large pictures: ~0.03 B/pixel).
//                  While a sub-image is being decoded its ARGB form (4 B per block) is transient.
(function(g){
const MiB=1048576,RING=1<<21,RMASK=RING-1,CAP=9*MiB,MINBUF=MiB;
const fail=m=>{throw Object.assign(Error('VP8L: '+m),{hmpWebpLL:true})};
// Optional WASM kernel (hmp-vp8l-kernel.c): same results as the JS code below, which stays as the automatic fallback (newK() -> null).
let wasmTried=false;const newK=()=>{if(!wasmTried){wasmTried=true;try{if(typeof importScripts==='function'&&!g.HMPVp8lWasm)importScripts('./hmp-vp8l-wasm.js')}catch{}}
 try{return g.HMPVp8lWasm?.create()||null}catch{return null}};
const CODE_TO_PLANE=[0x18,0x07,0x17,0x19,0x28,0x06,0x27,0x29,0x16,0x1a,0x26,0x2a,0x38,0x05,0x37,0x39,0x15,0x1b,0x36,0x3a,0x25,0x2b,0x48,0x04,0x47,0x49,0x14,0x1c,0x35,0x3b,0x46,0x4a,0x24,0x2c,0x58,0x45,0x4b,0x34,0x3c,0x03,0x57,0x59,0x13,0x1d,0x56,0x5a,0x23,0x2d,0x44,0x4c,0x55,0x5b,0x33,0x3d,0x68,0x02,0x67,0x69,0x12,0x1e,0x66,0x6a,0x22,0x2e,0x54,0x5c,0x43,0x4d,0x65,0x6b,0x32,0x3e,0x78,0x01,0x77,0x79,0x53,0x5d,0x11,0x1f,0x64,0x6c,0x42,0x4e,0x76,0x7a,0x21,0x2f,0x75,0x7b,0x31,0x3f,0x63,0x6d,0x52,0x5e,0x00,0x74,0x7c,0x41,0x4f,0x10,0x20,0x62,0x6e,0x30,0x73,0x7d,0x51,0x5f,0x40,0x72,0x7e,0x61,0x6f,0x50,0x71,0x7f,0x60,0x70];
const CL_ORDER=[17,18,0,1,2,3,4,5,16,6,7,8,9,10,11,12,13,14,15];

// ---- Huffman (libwebp-style two level tables: entry = bits<<16 | value; root 8 bits) ----
const nextKey=(key,len)=>{let s=1<<(len-1);while(key&s)s>>=1;return s?(key&(s-1))+s:key};
const scratchTab=new Int32Array(1<<14),scratchSort=new Uint16Array(2400);
function buildTable(rootBits,lens,n){
 const count=new Int32Array(16),offset=new Int32Array(17);
 for(let i=0;i<n;i++){if(lens[i]>15)return null;count[lens[i]]++}
 if(count[0]===n)return null;
 for(let l=1;l<15;l++){if(count[l]>(1<<l))return null;offset[l+1]=offset[l]+count[l]}
 for(let i=0;i<n;i++)if(lens[i]>0)scratchSort[offset[lens[i]]++]=i;
 const T=scratchTab,rootSize=1<<rootBits;
 if(offset[15]===1)return new Int32Array(rootSize).fill(scratchSort[0]);
 let total=rootSize,key=0,numNodes=1,numOpen=1,step=2,sym=0,tbase=0,tsize=rootSize;
 for(let l=1;l<=rootBits;l++,step<<=1){numOpen<<=1;numNodes+=numOpen;numOpen-=count[l];if(numOpen<0)return null;
  for(;count[l]>0;count[l]--){const e=(l<<16)|scratchSort[sym++];for(let k=key;k<rootSize;k+=step)T[k]=e;key=nextKey(key,l)}}
 const mask=rootSize-1;let low=-1;step=2;
 for(let l=rootBits+1;l<=15;l++,step<<=1){numOpen<<=1;numNodes+=numOpen;numOpen-=count[l];if(numOpen<0)return null;
  for(;count[l]>0;count[l]--){
   if((key&mask)!==low){tbase+=tsize;
    let left=1<<(l-rootBits),ll=l;while(ll<15){left-=count[ll];if(left<=0)break;ll++;left<<=1}
    const tb=ll-rootBits;tsize=1<<tb;total+=tsize;low=key&mask;T[low]=((tb+rootBits)<<16)|(tbase-low)}
   const e=((l-rootBits)<<16)|scratchSort[sym++];for(let k=key>>rootBits;k<tsize;k+=step)T[tbase+k]=e;
   key=nextKey(key,l)}}
 if(numNodes!==2*offset[15]-1)return null;
 return T.slice(0,total)}

// ---- bit source over a File range ----
function makeSrc(file,start,end){
 const S={buf:new Uint8Array(CAP+16),len:0,bp:0,off:start,val:0,nb:0};
 S.ensure=async(min=MINBUF)=>{
  if(S.len-S.bp>=min||S.off>=end)return;
  if(S.bp>0){S.buf.copyWithin(0,S.bp,S.len);S.len-=S.bp;S.bp=0}
  const n=Math.min(end-S.off,CAP-S.len,4*MiB);
  S.buf.set(new Uint8Array(await file.slice(S.off,S.off+n).arrayBuffer()),S.len);S.len+=n;S.off+=n};
 S.over=()=>(S.bp-(S.nb>>3))>S.len;   // consumed more than the data we have
 return S}

// opts.sink={write(u8,{at}),close?()} (not with alpha): rows go to the sink instead of an OPFS file (the animated-WebP player reduces them on the fly); open() then returns {width,height,close}.
// opts.alpha={off,size,W,H}: headerless VP8L stream of an ALPH chunk; only the green channel is kept (1 byte/pixel) and the
// session offers readRow(y,out) instead of render().
async function open(file,signal,opts){
 const A8=!!opts?.alpha,SINK=!A8&&opts?.sink||null;
 const loc=A8?{off:opts.alpha.off-1,size:opts.alpha.size+1}:await findChunk(file);if(!loc)return null;
 const W0=file.size;signal?.throwIfAborted();
 const src=makeSrc(file,loc.off+1,loc.off+loc.size);
 let K=newK();   // private WASM instance for this decode (dropped when decodeAll ends)
 let {buf}=src,bp=0,val=0,nb=0;
 // reader state lives in locals of this closure; sync out to src for ensure()
 const sync=()=>{src.bp=bp;src.nb=nb;src.val=val};
 const load=()=>{buf=src.buf;bp=src.bp;nb=src.nb;val=src.val};
 const need=async(min)=>{sync();await src.ensure(min);load();if(src.over())fail('truncated data')};
 const fill=()=>{while(nb<=24){val|=buf[bp++]<<nb;nb+=8}};
 const bits=n=>{if(n===0)return 0;if(nb<n)fill();const r=val&((1<<n)-1);val>>>=n;nb-=n;return r};
 await need(64);
 let hw,hh;if(A8){hw=opts.alpha.W;hh=opts.alpha.H}else{hw=bits(14)+1;hh=bits(14)+1;bits(1);if(bits(3)!==0)fail('bad version')}
 const W=hw,H=hh;
 // ---------- store ----------
 const total=W*H*(A8?1:4);
 const nav=g.navigator;if(!SINK&&!nav?.storage?.getDirectory)fail('no OPFS');
 const est=SINK?null:await nav.storage.estimate?.().catch(()=>null);
 if(est&&Number.isFinite(est.quota)&&Number.isFinite(est.usage)&&est.quota-est.usage<total*1.05+64*MiB)fail('not enough temporary storage');
 const root=SINK?null:await nav.storage.getDirectory();const name='hmp-webp-'+g.crypto.randomUUID();
 const dir=SINK?null:await root.getDirectoryHandle(name,{create:true});
 const remove=async()=>{if(root)try{await root.removeEntry(name,{recursive:true})}catch{}};
 let handle=null;
 try{
  if(SINK)handle=SINK;else{const fh=await dir.getFileHandle('d.bin',{create:true});if(!fh.createSyncAccessHandle)fail('no sync access handle');
  handle=await fh.createSyncAccessHandle()}
  await decodeAll();K=null;
 }catch(e){if(!SINK)try{handle?.close()}catch{}await remove();throw e}
 if(SINK)return {width:W,height:H,async close(){}};
 // no handle.flush(): temporary store read back through the same handle; an fsync of hundreds of MB only costs seconds
 if(A8){let ac=false;return {readRow(y,out){handle.read(out.subarray(0,W),{at:y*W})},async close(){if(ac)return;ac=true;try{handle.close()}catch{}await remove()}}}

 async function readCode(alpha,lens){
  await need(64*1024);lens.fill(0,0,alpha);
  if(bits(1)){const nsym=bits(1)+1,first8=bits(1);lens[bits(first8?8:1)]=1;if(nsym===2)lens[bits(8)]=1;
   const t=buildTable(8,lens,alpha);if(!t)fail('bad simple code');return t}
  const cl=new Uint8Array(19),ncodes=bits(4)+4;if(ncodes>19)fail('bad code');
  for(let i=0;i<ncodes;i++)cl[CL_ORDER[i]]=bits(3);
  const ct=buildTable(7,cl,19);if(!ct)fail('bad code length code');
  let maxSym;if(bits(1)){const lb=2+2*bits(3);maxSym=2+bits(lb);if(maxSym>alpha)fail('bad max symbol')}else maxSym=alpha;
  let sym=0,prev=8;
  while(sym<alpha){if(maxSym--===0)break;fill();let e=ct[val&127];const nbits=e>>>16;val>>>=nbits;nb-=nbits;const c=e&0xffff;
   if(c<16){lens[sym++]=c;if(c!==0)prev=c}
   else{const slot=c-16,extra=slot===0?2:slot===1?3:7,off=slot===2?11:3,rep=bits(extra)+off;if(sym+rep>alpha)fail('bad repeat');
    const L=c===16?prev:0;for(let i=0;i<rep;i++)lens[sym++]=L}}
  const t=buildTable(8,lens,alpha);if(!t)fail('bad code');return t}

 // Decodes an entropy-coded image. out!=null: sub-image into Uint32Array(xs*ys). Otherwise main image, rows go to onRow(ringRowOrCopy,y).
 async function decodeImage(xs,ys,isMain,onRow){
  const npix=xs*ys;let cbits=0,cache=null;
  if(bits(1)){cbits=bits(4);if(cbits<1||cbits>11)fail('bad cache bits');cache=isMain&&K?new Uint32Array(K.mem.buffer,K.cache,1<<cbits).fill(0):new Uint32Array(1<<cbits)}
  let mb=0,mw=0,gmap=null,ngroups=1;
  if(isMain&&bits(1)){mb=bits(3)+2;mw=Math.ceil(xs/(1<<mb));const mh=Math.ceil(ys/(1<<mb));
   const img=await decodeImage(mw,mh,false);const used=new Int32Array(65536).fill(-1);gmap=new Uint16Array(mw*mh);let k=0;
   // map the (possibly sparse) group ids onto 0..n-1 in order of first use; ids not used get skipped while parsing
   let maxId=0;for(let i=0;i<img.length;i++){const id=(img[i]>>>8)&0xffff;if(id>maxId)maxId=id}
   const isUsed=new Uint8Array(maxId+1);for(let i=0;i<img.length;i++)isUsed[(img[i]>>>8)&0xffff]=1;
   for(let id=0;id<=maxId;id++)if(isUsed[id])used[id]=k++;
   for(let i=0;i<img.length;i++)gmap[i]=used[(img[i]>>>8)&0xffff];
   ngroups=maxId+1;gmap.maxId=maxId;gmap.isUsed=isUsed}
  const gtab=[];const lens=new Uint8Array(2400);
  const galpha=256+24+(cache?1<<cbits:0);
  for(let id=0;id<ngroups;id++){
   const t=[];for(const al of [galpha,256,256,256,40])t.push(await readCode(al,lens));
   if(!gmap||gmap.isUsed[id])gtab.push(t)}
  const ngt=gtab.length;
  // WASM entropy loop: needs all Huffman tables (packed to 16 bit) in the fixed WASM table pool, otherwise the JS loop below does everything.
  let wasmE=false,wabs=0,wlen=0;
  if(K&&isMain&&ngt>0&&ngt<=K.maxGroups){let pos=0,ok=true;const tp=new Uint16Array(K.mem.buffer,K.tpool,K.tpoolCap),go=K.u32.subarray(K.goff>>2,(K.goff>>2)+ngt*5);
   outer:for(let gi=0;gi<ngt;gi++)for(let k=0;k<5;k++){const T=gtab[gi][k];if(pos+T.length>K.tpoolCap){ok=false;break outer}go[gi*5+k]=pos;
    for(let i=0;i<T.length;i++){const e=T[i];if((e&0xffff)>4095||(e>>>16)>15){ok=false;break outer}tp[pos+i]=((e>>>16)<<12)|(e&0xffff)}pos+=T.length}
   if(ok){wasmE=true;K.x.setup(xs,npix,cbits,cache?1:0,mb,mw,ngt)}}
  const ring=isMain?(K?new Uint32Array(K.mem.buffer,K.ring,RING):new Uint32Array(RING)):new Uint32Array(npix),mask=isMain?RMASK:0x7fffffff;
  const rowbuf=isMain?(K?new Uint32Array(K.mem.buffer,K.rowc,xs):new Uint32Array(xs)):null;
  const multi=ngt>1,bm=(1<<mb)-1;
  let tG,tR,tB,tA,tD;const setGroup=gi=>{const t=gtab[gi];tG=t[0];tR=t[1];tB=t[2];tA=t[3];tD=t[4]};
  setGroup(0);
  let p=0,cx=0,cy=0,yDone=0,dirty=false;const csh=32-cbits;
  while(yDone<ys){
   await need(MINBUF);signal?.throwIfAborted();
   const target=(yDone+1)*xs;
   let lval=val,lnb=nb,lbp=bp;const lbuf=buf;
   if(wasmE){const X_=K.x,S=K.u32,si=K.st>>2,base=src.off-src.len;   // stream position of buf[i] is base+i (stable across refills)
    while(p<target){
     let cb=base+lbp-wabs;
     if(cb<0||cb+K.margin>wlen){const n=Math.min(src.len-lbp,K.winCap);if(n<K.margin+8)break;   // too little data left: the JS loop finishes the tail
      K.u8.set(lbuf.subarray(lbp,lbp+n),K.win);K.u8.fill(0,K.win+n,K.win+n+16);wabs=base+lbp;wlen=n;cb=0;X_.set_win(n)}
     const rc=X_.run(lval,lnb,cb,p,cx,cy,target);
     lval=S[si];lnb=S[si+1];lbp=S[si+2]+wabs-base;p=S[si+3];cx=S[si+4];cy=S[si+5];
     if(rc===0)break;
     if(rc===2){const r=S[si+6];new Uint16Array(K.mem.buffer,K.gm,mw).set(gmap.subarray(r*mw,r*mw+mw));X_.set_gmy(r);continue}
     if(rc===3)fail('bad backward reference');
     if(rc===4)fail('bad cache index')}
    dirty=true}
   while(p<target){
    if(multi&&(dirty||(cx&bm)===0)){setGroup(gmap[(cy>>mb)*mw+(cx>>mb)]);dirty=false}
    while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}
    let e=tG[lval&255],n=e>>>16;
    if(n>8){e=tG[(lval&255)+(e&0xffff)+((lval>>>8)&((1<<(n-8))-1))];n=8+(e>>>16)}
    lval>>>=n;lnb-=n;const s=e&0xffff;
    if(s<256){
     while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}
     e=tR[lval&255];n=e>>>16;if(n>8){e=tR[(lval&255)+(e&0xffff)+((lval>>>8)&((1<<(n-8))-1))];n=8+(e>>>16)}lval>>>=n;lnb-=n;const r=e&0xffff;
     while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}
     e=tB[lval&255];n=e>>>16;if(n>8){e=tB[(lval&255)+(e&0xffff)+((lval>>>8)&((1<<(n-8))-1))];n=8+(e>>>16)}lval>>>=n;lnb-=n;const b=e&0xffff;
     while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}
     e=tA[lval&255];n=e>>>16;if(n>8){e=tA[(lval&255)+(e&0xffff)+((lval>>>8)&((1<<(n-8))-1))];n=8+(e>>>16)}lval>>>=n;lnb-=n;const a=e&0xffff;
     const argb=(a<<24)|(r<<16)|(s<<8)|b;ring[p&mask]=argb;if(cache)cache[Math.imul(argb,0x1e35a7bd)>>>csh]=argb;
     p++;if(++cx>=xs){cx=0;cy++}
    }else if(s<280){
     let pf=s-256,len;
     if(pf<4)len=pf+1;else{const ex=(pf-2)>>1;while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}len=((2+(pf&1))<<ex)+(lval&((1<<ex)-1))+1;lval>>>=ex;lnb-=ex}
     while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}
     e=tD[lval&255];n=e>>>16;if(n>8){e=tD[(lval&255)+(e&0xffff)+((lval>>>8)&((1<<(n-8))-1))];n=8+(e>>>16)}lval>>>=n;lnb-=n;
     pf=e&0xffff;let dc;
     if(pf<4)dc=pf+1;else{const ex=(pf-2)>>1;while(lnb<=24){lval|=lbuf[lbp++]<<lnb;lnb+=8}dc=((2+(pf&1))<<ex)+(lval&((1<<ex)-1))+1;lval>>>=ex;lnb-=ex}
     let dist;if(dc>120)dist=dc-120;else{const c=CODE_TO_PLANE[dc-1];dist=(c>>4)*xs+8-(c&15);if(dist<1)dist=1}
     if(p<dist||p+len>npix)fail('bad backward reference');
     if(cache){for(let i=0;i<len;i++){const v=ring[(p-dist)&mask];ring[p&mask]=v;cache[Math.imul(v,0x1e35a7bd)>>>csh]=v;p++}}
     else{for(let i=0;i<len;i++){ring[p&mask]=ring[(p-dist)&mask];p++}}
     cx+=len;if(cx>=xs){const q=(cx/xs)|0;cx-=q*xs;cy+=q}
     dirty=true;
    }else{
     if(!cache||s-280>=(1<<cbits))fail('bad cache index');
     ring[p&mask]=cache[s-280];p++;if(++cx>=xs){cx=0;cy++}
    }
   }
   val=lval;nb=lnb;bp=lbp;
   if(bp-(nb>>3)>src.len+8)fail('truncated data');
   while(yDone<ys&&(yDone+1)*xs<=p){
    if(isMain){const b0=(yDone*xs)&mask;
     if(b0+xs<=RING)rowbuf.set(ring.subarray(b0,b0+xs));else{const k=RING-b0;rowbuf.set(ring.subarray(b0,RING));rowbuf.set(ring.subarray(0,xs-k),k)}
     onRow(rowbuf,yDone)}
    yDone++}
  }
  return isMain?null:ring}

 async function decodeAll(){
  const transforms=[];let xs=W,seen=0;
  while(bits(1)){
   const type=bits(2);if(seen&(1<<type))fail('duplicate transform');seen|=1<<type;const t={type,xs,bits:0,data:null};
   if(type===0||type===1){t.bits=bits(2+1)+2;const bw=Math.ceil(xs/(1<<t.bits)),bh=Math.ceil(H/(1<<t.bits));t.bw=bw;
    const img=await decodeImage(bw,bh,false);
    if(type===0){const m=new Uint8Array(img.length);for(let i=0;i<m.length;i++)m[i]=(img[i]>>>8)&15;t.data=m;t.prev=new Uint32Array(xs+1)}
    else t.data=img}
   else if(type===3){const n=bits(8)+1;t.bits=n>16?0:n>4?1:n>2?2:3;const img=await decodeImage(n,1,false);
    for(let i=1;i<n;i++){const a=img[i-1],b=img[i];img[i]=((((a&0xff00ff)+(b&0xff00ff))&0xff00ff)|((((a>>>8)&0xff00ff)+((b>>>8)&0xff00ff))&0xff00ff)<<8)>>>0}
    t.data=new Uint32Array(1<<(8>>t.bits));t.data.set(img);t.out=new Uint32Array(xs);xs=Math.ceil(xs/(1<<t.bits))}
   transforms.push(t)}
  // output
  const bpp=A8?1:4,rowsPer=Math.max(1,Math.floor((K?Math.min(MiB,K.stageCap):MiB)/(W*bpp)));const stage=K?null:A8?new Uint8Array(rowsPer*W):new Uint32Array(rowsPer*W);let srow=0,written=0;
  if(K)for(const t of transforms)if(t.type===3){K.u32.fill(0,K.pal>>2,(K.pal>>2)+256);K.u32.set(t.data,K.pal>>2)}
  const flush=()=>{if(srow){const u=K?new Uint8Array(K.mem.buffer,K.stage,srow*W*bpp):A8?stage.subarray(0,srow*W):new Uint8Array(stage.buffer,0,srow*W*4);let o=0;while(o<u.length)o+=handle.write(u.subarray(o),{at:written+o});written+=u.length;srow=0}};
  const final=K?()=>{K.x.emit(W,srow,A8?1:0);if(++srow===rowsPer)flush()}:A8?cur=>{let o=srow*W;for(let x=0;x<W;x++)stage[o++]=(cur[x]>>>8)&255;if(++srow===rowsPer)flush()}:cur=>{let o=srow*W;for(let x=0;x<W;x++){const p=cur[x];stage[o++]=(p&0xff00ff00)|((p>>>16)&0xff)|((p&0xff)<<16)}if(++srow===rowsPer)flush()};
  const onRow=(row,y)=>{let cur=row;
   for(let i=transforms.length-1;i>=0;i--){const t=transforms[i],w=t.xs;
    switch(t.type){
     case 0:cur=predictRow(t,y,cur);break;
     case 1:crossRow(t,y,cur);break;
     case 2:for(let x=0;x<w;x++){const p=cur[x],gr=(p>>>8)&0xff;cur[x]=(p&0xff00ff00)|((((p>>>16)+gr)&0xff)<<16)|((p+gr)&0xff)}break;
     case 3:cur=paletteRow(t,cur);break}}
   final(cur)};
  const onRowK=(row,y)=>{const X_=K.x;X_.row_begin();   // same transform chain in WASM; the row already sits in the kernel's row buffer
   for(let i=transforms.length-1;i>=0;i--){const t=transforms[i],w=t.xs;
    switch(t.type){
     case 0:if(y>0){const m=(y>>t.bits)*t.bw;K.u8.set(t.data.subarray(m,m+t.bw),K.modes)}X_.pred_row(y,w,t.bits);break;
     case 1:{const m=(y>>t.bits)*t.bw;K.u32.set(t.data.subarray(m,m+t.bw),K.xdata>>2);X_.cross_row(w,t.bits);break}
     case 2:X_.subgreen_row(w);break;
     case 3:X_.pal_row(w,t.bits);break}}
   final()};
  await decodeImage(xs,H,true,K?onRowK:onRow);
  flush();
  if(written!==total)fail('incomplete image');
 }

 // ---- inverse transforms ----
 function predictRow(t,y,cur){const w=t.xs,prev=t.prev,bits=t.bits,modes=t.data,bw=t.bw;
  if(y===0){cur[0]=(cur[0]+0xff000000)>>>0;for(let x=1;x<w;x++)cur[x]=add(cur[x],cur[x-1]);prev.set(cur.subarray(0,w));return cur}
  cur[0]=add(cur[0],prev[0]);prev[w]=cur[0];
  const mrow=(y>>bits)*bw,bs=1<<bits;
  for(let x0=1;x0<w;){const x1=Math.min(w,((x0>>bits)+1)*bs),mode=modes[mrow+(x0>>bits)];
   switch(mode){
    case 1:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],cur[x-1]);break;
    case 2:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],prev[x]);break;
    case 3:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],prev[x+1]);break;
    case 4:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],prev[x-1]);break;
    case 5:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],avg(avg(cur[x-1],prev[x+1]),prev[x]));break;
    case 6:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],avg(cur[x-1],prev[x-1]));break;
    case 7:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],avg(cur[x-1],prev[x]));break;
    case 8:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],avg(prev[x-1],prev[x]));break;
    case 9:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],avg(prev[x],prev[x+1]));break;
    case 10:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],avg(avg(cur[x-1],prev[x-1]),avg(prev[x],prev[x+1])));break;
    case 11:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],select(cur[x-1],prev[x],prev[x-1]));break;
    case 12:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],clampFull(cur[x-1],prev[x],prev[x-1]));break;
    case 13:for(let x=x0;x<x1;x++)cur[x]=add(cur[x],clampHalf(avg(cur[x-1],prev[x]),prev[x-1]));break;
    default:for(let x=x0;x<x1;x++)cur[x]=(cur[x]+0xff000000)>>>0}
   x0=x1}
  prev.set(cur.subarray(0,w));return cur}
 function crossRow(t,y,cur){const w=t.xs,bits=t.bits,row=(y>>bits)*t.bw,d=t.data,bs=1<<bits;
  for(let x0=0;x0<w;){const x1=Math.min(w,((x0>>bits)+1)*bs),m=d[row+(x0>>bits)];
   const g2r=(m<<24)>>24,g2b=(m<<16)>>24,r2b=(m<<8)>>24;
   for(let x=x0;x<x1;x++){const px=cur[x],gs=(px<<16)>>24;let red=(px>>>16)&0xff,blue=px&0xff;
    red=(red+((g2r*gs)>>5))&0xff;blue=(blue+((g2b*gs)>>5)+((r2b*((red<<24)>>24))>>5))&0xff;
    cur[x]=(px&0xff00ff00)|(red<<16)|blue}
   x0=x1}}
 function paletteRow(t,cur){const w=t.xs,out=t.out,pal=t.data,b=t.bits;
  if(b===0){for(let x=0;x<w;x++)out[x]=pal[(cur[x]>>>8)&0xff];return out}
  const bpp=8>>b,m=(1<<bpp)-1,pm=(1<<b)-1;
  for(let x=0;x<w;x++)out[x]=pal[((cur[x>>b]>>>8)>>>((x&pm)*bpp))&m];
  return out}

 // ---- viewer session ----
 let closed=false;const render=storeRender(handle,W,H,()=>closed,fail);
 return {width:W,height:H,format:'WebP (lossless)',compression:'WebP lossless',warnings:[],tiled:false,thumbnail:null,colorManaged:false,render,
  async close(){if(closed)return;closed=true;try{handle.close()}catch{}await remove()},
  stats:()=>({ramBytes:CAP+RING*4,diskBytes:total,ramBlocks:1,diskBlocks:1,syncDiskBlocks:0})}
}

// ---- pixel helpers ----
function add(a,b){return(((a&0xff00ff)+(b&0xff00ff))&0xff00ff|((((a>>>8)&0xff00ff)+((b>>>8)&0xff00ff))&0xff00ff)<<8)>>>0}
function avg(a,b){return((((a^b)&0xfefefefe)>>>1)+(a&b))>>>0}
function select(L,T,TL){let d=0;
 d+=Math.abs((L>>>24)-(TL>>>24))-Math.abs((T>>>24)-(TL>>>24));
 d+=Math.abs(((L>>>16)&255)-((TL>>>16)&255))-Math.abs(((T>>>16)&255)-((TL>>>16)&255));
 d+=Math.abs(((L>>>8)&255)-((TL>>>8)&255))-Math.abs(((T>>>8)&255)-((TL>>>8)&255));
 d+=Math.abs((L&255)-(TL&255))-Math.abs((T&255)-(TL&255));
 return d<=0?T:L}
const c8=v=>v<0?0:v>255?255:v;
function clampFull(L,T,TL){return((c8((L>>>24)+(T>>>24)-(TL>>>24))<<24)|(c8(((L>>>16)&255)+((T>>>16)&255)-((TL>>>16)&255))<<16)|(c8(((L>>>8)&255)+((T>>>8)&255)-((TL>>>8)&255))<<8)|c8((L&255)+(T&255)-(TL&255)))>>>0}
function clampHalf(A,B){const f=(a,b)=>c8(a+(((a-b)/2)|0));
 return((f(A>>>24,B>>>24)<<24)|(f((A>>>16)&255,(B>>>16)&255)<<16)|(f((A>>>8)&255,(B>>>8)&255)<<8)|f(A&255,B&255))>>>0}

// Locate the VP8L chunk (also inside VP8X); null for lossy, animated or unreadable files.
async function findChunk(file){
 const rd=async(o,n)=>new Uint8Array(await file.slice(o,o+n).arrayBuffer());
 const h=await rd(0,12),t=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
 if(h.length<12||t(h,0)!=='RIFF'||t(h,8)!=='WEBP')return null;
 let pos=12;
 for(let guard=0;guard<64&&pos+8<=file.size;guard++){const c=await rd(pos,8),tag=t(c,0),sz=(c[4]|(c[5]<<8)|(c[6]<<16)|(c[7]<<24))>>>0;
  if(tag==='VP8L'){const s=await rd(pos+8,1);if(s[0]!==0x2f)return null;return {off:pos+8,size:Math.min(sz,file.size-pos-8)}}
  if(tag==='VP8 '||tag==='ANIM'||tag==='ANMF'||tag==='ALPH')return null;
  pos+=8+sz+(sz&1)}
 return null}

// Point-sampled view of a W x H RGBA row store (OPFS sync handle). Shared by this file and raster-webp-vp8.js.
function storeRender(handle,W,H,isClosed,fail){const scratch=new Uint32Array(W);
 const sampleAxis=(o,len,cnt,lim)=>{const a=new Int32Array(cnt);for(let i=0;i<cnt;i++){const v=Math.floor(o+(i+.5)*len/cnt);a[i]=v>=0&&v<lim?v:-1}return a};
 return async function render(r,sig){sig?.throwIfAborted();if(isClosed())throw Error('closed');
  const {cols,rows}=r;if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<1||rows<1||cols*rows>MiB)fail('bad view');
  const xs=sampleAxis(r.x,r.w,cols,W),ys=sampleAxis(r.y,r.h,rows,H);
  let xmin=W,xmax=-1;for(let i=0;i<cols;i++){const v=xs[i];if(v>=0){if(v<xmin)xmin=v;if(v>xmax)xmax=v}}
  const out=new Uint32Array(cols*rows);
  if(xmax>=xmin){const span=xmax-xmin+1,u8=new Uint8Array(scratch.buffer,0,span*4);let lastY=-1;
   for(let j=0;j<rows;j++){const y=ys[j];if(y<0)continue;
    if(y!==lastY){handle.read(u8,{at:(y*W+xmin)*4});lastY=y}
    const o=j*cols;for(let i=0;i<cols;i++){const x=xs[i];if(x>=0)out[o+i]=scratch[x-xmin]}}}
  return new Uint8ClampedArray(out.buffer)}}

g.HMPRasterWebpLL={open,storeRender};
})(globalThis);
