/* Bounded PNG and BMP decoding for the image viewer. No file-size cap.
   PNG: every colour type and bit depth 1-16, Adam7, tRNS, ancillary chunks, multiple IDAT, APNG (first frame).
   BMP: CORE, OS/2 16/64-byte, INFOHEADER, V2-V5; 1/4/8/16/24/32 bpp; BI_BITFIELDS; RLE4/RLE8; top-down.
   Compressed pictures are decoded once, streamed, into a row store read back by range: RAM for small
   pictures, a temporary OPFS file (deleted on close) for large ones. Without OPFS a large picture gets a
   bounded reduced preview. Uncompressed BMP is read by range directly and needs no store.
   Above 16 MP a view smaller than 100% averages the source pixels under each output pixel (see "huge pictures"). */
(function(g){'use strict';
const MiB=1048576, RAM_LIMIT=32*MiB, WINDOW=65536, PREVIEW_MAX=2048, ROW_LIMIT=512*MiB, HUGE_PX=16e6, CHUNK=4*MiB, COPY_MAX=2048;
const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const fail=m=>{throw Object.assign(Error(m),{friendly:true})};
const ascii=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
const BASE=g.document?.currentScript?.src||'';
// Optional WASM kernel (hmp-raster-kernel.c): inflate, CRC-32 and PNG unfilter. Any failure keeps the JavaScript code below.
async function wasmKernel(){try{if(!g.HMPRasterWasm){if(typeof importScripts==='function')importScripts('./hmp-raster-wasm.js');else if(BASE)await new Promise((res,rej)=>{const s=document.createElement('script');s.src=new URL('./hmp-raster-wasm.js',BASE).href;s.onload=res;s.onerror=rej;document.head.append(s)})}await g.HMPRasterWasm?.ready(3);return g.HMPRasterWasm?.get()?g.HMPRasterWasm:null}catch{return null}}
let WK=null;
const crcJs=(c,a)=>g.HmpCrc32.update(c,a);   // the one CRC-32: hmp-crc32.js (loaded before this file by image-viewer-dev2.js)
const crcOf=(c,a)=>{if(WK&&a.length>=64){let o=0;while(o<a.length){const m=Math.min(a.length-o,WK.scrCap);WK.u8.set(a.subarray(o,o+m),WK.scrA);c=WK.x.crc32(c,WK.scrA,m);o+=m}return c}return crcJs(c,a)};
// Exactly n bytes from the file. A range past the end reads as zeros (truncated files stay viewable). Up to 4 MiB
// inside the file is one read with no copy; longer ranges are read in pieces of 1 MiB.
async function bytes(file,off,n,signal){signal?.throwIfAborted();
 if(n<=CHUNK&&off+n<=file.size)return new Uint8Array(await file.slice(off,off+n).arrayBuffer());
 const out=new Uint8Array(n);let o=0;
 while(o<n&&off+o<file.size){const m=Math.min(MiB,n-o,file.size-off-o);out.set(new Uint8Array(await file.slice(off+o,off+o+m).arrayBuffer()),o);o+=m}
 return out}
// Row store: sequential writes, then random reads by range. RAM when small; otherwise OPFS.
async function createStore(size,signal){
 if(size<=RAM_LIMIT){const buf=new Uint8Array(size);let at=0;
  return {async write(b){buf.set(b,at);at+=b.length},
   async finish(){return {size:at,async read(o,n){const out=new Uint8Array(n);if(o<at)out.set(buf.subarray(o,Math.min(at,o+n)));return out}}},
   async abort(){},async remove(){}}}
 const s=g.navigator?.storage;if(!s?.getDirectory||!g.crypto?.randomUUID)return null;
 const est=await s.estimate?.().catch(()=>null);if(est&&Number.isFinite(est.quota)&&Number.isFinite(est.usage)&&est.quota-est.usage<size*1.1+256*MiB)return null;
 let root,name,w,f;
 try{root=await s.getDirectory();name='hmp-img-'+g.crypto.randomUUID();const dir=await root.getDirectoryHandle(name,{create:true});
  const fh=await dir.getFileHandle('d.bin',{create:true});w=await fh.createWritable();f=fh}
 catch{try{await root?.removeEntry(name,{recursive:true})}catch{}return null}
 const stage=new Uint8Array(MiB);let sn=0,at=0;
 const flush=async()=>{if(sn){const part=stage.slice(0,sn);sn=0;await w.write(part)}};
 return {
  async write(b){signal?.throwIfAborted();let o=0;while(o<b.length){const m=Math.min(b.length-o,MiB-sn);stage.set(b.subarray(o,o+m),sn);sn+=m;o+=m;at+=m;if(sn===MiB)await flush()}},
  async finish(){await flush();await w.close();const file=await f.getFile();
   return {size:at,async read(o,n){const out=new Uint8Array(n);if(o<at){const m=Math.min(n,at-o);out.set(new Uint8Array(await file.slice(o,o+m).arrayBuffer()))}return out}}},
  async abort(){try{await w.abort()}catch{}await this.remove()},
  async remove(){try{await root.removeEntry(name,{recursive:true})}catch{}}};
}
// Reduced preview grid: exact samples at multiples of S, at most PREVIEW_MAX pixels a side.
function previewGrid(W,H){const S=Math.max(1,Math.ceil(Math.max(W,H)/PREVIEW_MAX));const OW=Math.ceil(W/S),OH=Math.ceil(H/S);return {S,OW,OH,px:new Uint8ClampedArray(OW*OH*4)}}
// Visit sorted pixel indices ks of one row, reading only their bytes in <=64 KiB windows.
async function rowWindows(rd,rowOff,rowBytes,bitsPerPixel,ks,visit,signal){let ws=-1,we=-1,buf=null;
 for(let t=0;t<ks.length;t++){const k=ks[t],b0=Math.floor(k*bitsPerPixel/8),b1=Math.ceil((k+1)*bitsPerPixel/8);
  if(!buf||b0<ws||b1>we){signal?.throwIfAborted();ws=b0;const n=Math.max(b1-b0,Math.min(WINDOW,rowBytes-b0));buf=await rd.read(rowOff+ws,n);we=ws+n}
  visit(t,buf,ws)}}
function sampleGrid(x,y,w,h,cols,rows,W,H){const xs=new Int32Array(cols),ys=new Int32Array(rows);
 for(let i=0;i<cols;i++){const v=Math.floor(x+(i+.5)*w/cols);xs[i]=v>=0&&v<W?v:-1}
 for(let j=0;j<rows;j++){const v=Math.floor(y+(j+.5)*h/rows);ys[j]=v>=0&&v<H?v:-1}
 return {xs,ys}}
function checkRect(r){if(!Number.isInteger(r.cols)||!Number.isInteger(r.rows)||r.cols<1||r.rows<1||r.cols*r.rows>1048576||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0)fail('This view of the picture is not valid')}
const friendly=e=>e?.name==='AbortError'?e:(e?.friendly?e:Object.assign(Error('This picture could not be read safely.'),{friendly:true,cause:e}));
const byte=x=>Math.min(255,Math.max(0,Math.round(x)));

// ---------------- PNG ----------------
const PASSES=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
const PASS_OF=new Uint8Array(64);
for(let y=0;y<8;y++)for(let x=0;x<8;x++){let p=0;for(let i=0;i<7;i++){const [sx,sy,dx,dy]=PASSES[i];if(x%dx===sx&&y%dy===sy){p=i;break}}PASS_OF[y*8+x]=p}
const PNG_CH={0:1,2:3,3:1,4:2,6:4};
const PNG_DEPTHS={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
function unfilter(row,prev,bpp,f){const n=row.length;
 if(f===0)return;
 if(f===1){for(let i=bpp;i<n;i++)row[i]=(row[i]+row[i-bpp])&255;return}
 if(f===2){for(let i=0;i<n;i++)row[i]=(row[i]+prev[i])&255;return}
 if(f===3){for(let i=0;i<n;i++){const a=i>=bpp?row[i-bpp]:0;row[i]=(row[i]+((a+prev[i])>>1))&255}return}
 if(f===4){for(let i=0;i<n;i++){const a=i>=bpp?row[i-bpp]:0,b=prev[i],c=i>=bpp?prev[i-bpp]:0,p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);row[i]=(row[i]+(pa<=pb&&pa<=pc?a:pb<=pc?b:c))&255}return}
 fail('This PNG uses an unknown row filter');
}
// Round(v*255/M) with halves up, exactly as JavaScript Math.round would.
const scaleTo8=M=>v=>((v*510+M)/(2*M))|0;
// Colour of pixel k in a row window starting at byte base. Samples are read at their exact bit depth.
function pngPixel(buf,base,k,ch,depth,P,out,q){
 const M=(1<<depth)-1;
 const sample=s=>{const bit=s*depth,b=(bit>>3)-base;if(depth===8)return buf[b];if(depth===16)return (buf[b]<<8)|buf[b+1];return (buf[b]>>(8-depth-(bit&7)))&M};
 const v0=sample(k*ch);
 switch(P.type){
  case 0:{const gv=scaleTo8(M)(v0);out[q]=out[q+1]=out[q+2]=gv;out[q+3]=P.key0!==null&&v0===P.key0?0:255;break}
  case 2:{const r=v0,gg=sample(k*3+1),b=sample(k*3+2),s8=scaleTo8(M);out[q]=s8(r);out[q+1]=s8(gg);out[q+2]=s8(b);
   out[q+3]=P.keyRGB&&r===P.keyRGB[0]&&gg===P.keyRGB[1]&&b===P.keyRGB[2]?0:255;break}
  case 3:{const i=v0;if(P.pal&&i*3+2<P.pal.length){out[q]=P.pal[3*i];out[q+1]=P.pal[3*i+1];out[q+2]=P.pal[3*i+2];out[q+3]=P.trns&&i<P.trns.length?P.trns[i]:255}
   else{out[q]=out[q+1]=out[q+2]=0;out[q+3]=255}break}
  case 4:{const s8=scaleTo8(M);const gv=s8(v0);out[q]=out[q+1]=out[q+2]=gv;out[q+3]=s8(sample(k*2+1));break}
  default:{const s8=scaleTo8(M);out[q]=s8(v0);out[q+1]=s8(sample(k*4+1));out[q+2]=s8(sample(k*4+2));out[q+3]=s8(sample(k*4+3))}
 }
}
function pngLayout(w,h,inter,depth,ch){const bits=ch*depth;let base=0;
 return (inter?PASSES:[[0,0,1,1]]).map(([sx,sy,dx,dy])=>{const pw=sx>=w?0:Math.ceil((w-sx)/dx),ph=sy>=h?0:Math.ceil((h-sy)/dy),rb=Math.ceil(pw*bits/8),L={sx,sy,dx,dy,pw,ph,rb,base};base+=ph*rb;return L})}
// Reads the header, walks pre-IDAT chunks for palette and transparency, then streams the IDAT data through
// zlib. Each unfiltered row goes to sess.emit in layout order. Unknown ancillary chunks are skipped by offset.
// Resumable raw DEFLATE (RFC 1951) with a fixed window: memory stays constant for any output size.
// Browser DecompressionStream chunks are not reclaimed fast enough (measured ~2.8 GB RSS per 2.7 GB output).
const LB=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258],LE=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DB=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577],DE=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CLO=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
function mkHuff(lens,n){const count=new Uint16Array(16),symbol=new Uint16Array(Math.max(1,n)),off=new Uint16Array(16);for(let i=0;i<n;i++)count[lens[i]]++;count[0]=0;for(let l=1;l<16;l++)off[l]=off[l-1]+count[l-1];for(let i=0;i<n;i++)if(lens[i])symbol[off[lens[i]]++]=i;return {count,symbol}}
function inflater(){
 const HIST=32768,buf=new Uint8Array(HIST+262144);
 let op=0,base=0,inp=new Uint8Array(0),ip=0,bb=0,bc=0,st=0,last=false,hl=null,hd=null,slen=-1,mlen=0,mdist=0,sub=0,hlit=0,hdist=0,hclen=0,lens=null,cl=null,lcode=null,dsym=0,lsym=0,done=false,symLen=0,fixed=null;
 const fill=n=>{while(bc<n){if(ip>=inp.length)return false;bb|=inp[ip++]<<bc;bc+=8}return true};
 const take=n=>{const v=n?bb&((1<<n)-1):0;bb>>>=n;bc-=n;return v};
 function peek(h){let code=0,first=0,index=0;for(let len=1;len<16;len++){if(bc<len&&!fill(len))return -1;code|=(bb>>>(len-1))&1;const count=h.count[len];if(code-count<first){symLen=len;return h.symbol[index+(code-first)]}index+=count;first+=count;first<<=1;code<<=1}throw Error('corrupt Huffman code')}
 function fixedTables(){if(!fixed){const l=new Uint8Array(288);l.fill(8,0,144);l.fill(9,144,256);l.fill(7,256,280);l.fill(8,280,288);fixed={hl:mkHuff(l,288),hd:mkHuff(new Uint8Array(30).fill(5),30)}}hl=fixed.hl;hd=fixed.hd}
 function blockEnd(){if(last){done=true}else st=1}
 // Decodes until the window is full or input runs out. Returns the number of new bytes at buf[base..base+n).
 function run(){
  if(op>0){const keep=Math.min(HIST,op);buf.copyWithin(0,op-keep,op);op=keep}
  base=op;
  for(;;){
   if(op===buf.length||done)break;
   if(st===0){if(!fill(16))break;if((bb&15)!==8)throw Error('bad zlib header');take(16);st=1;continue}
   if(st===1){if(!fill(3))break;last=take(1)===1;const t=take(2);
    if(t===0){take(bc&7);slen=-1;st=2}else if(t===1){fixedTables();sub=0;st=4}else if(t===2){st=3}else throw Error('bad DEFLATE block type');continue}
   if(st===2){if(slen<0){if(!fill(32))break;const n=take(16),nn=take(16);if((n^nn)!==0xffff)throw Error('bad stored block');slen=n}
    while(slen>0){if(op===buf.length)break;if(bc>=8)buf[op++]=take(8);else if(ip<inp.length)buf[op++]=inp[ip++];else break;slen--}
    if(slen>0)break;slen=-1;blockEnd();continue}
   if(st===3){if(!fill(14))break;hlit=take(5)+257;hdist=take(5)+1;hclen=take(4)+4;cl=new Uint8Array(19);lens=new Uint8Array(hlit+hdist);sub=0;st=5;continue}
   if(st===5){let ok=true;while(sub<hclen){if(!fill(3)){ok=false;break}cl[CLO[sub]]=take(3);sub++}if(!ok)break;lcode=mkHuff(cl,19);sub=0;st=6;continue}
   if(st===6){let ok=true;const total=hlit+hdist;
    while(sub<total){const s=peek(lcode);if(s<0){ok=false;break}
     if(s<16){take(symLen);lens[sub++]=s;continue}
     const nb=s===16?2:s===17?3:7;if(!fill(symLen+nb)){ok=false;break}
     take(symLen);const rep=take(nb)+(s===16?3:s===17?3:11),v=s===16?(sub>0?lens[sub-1]:(()=>{throw Error('bad repeat')})()):0;
     if(sub+rep>total)throw Error('bad code lengths');for(let i=0;i<rep;i++)lens[sub++]=v}
    if(!ok)break;
    hl=mkHuff(lens.subarray(0,hlit),hlit);hd=mkHuff(lens.subarray(hlit,total),hdist);sub=0;st=4;continue}
   // st 4: compressed codes. sub: 0 literal/length, 1 length extra, 2 distance code, 3 distance extra, 4 copy
   if(st===4){
    if(sub===0){const s=peek(hl);if(s<0)break;take(symLen);if(s<256){buf[op++]=s;continue}
     if(s===256){sub=0;blockEnd();continue}
     if(s-257>=29)throw Error('bad length code');lsym=s-257;sub=1}
    if(sub===1){if(!fill(LE[lsym]))break;mlen=LB[lsym]+take(LE[lsym]);sub=2}
    if(sub===2){const d=peek(hd);if(d<0)break;if(d>=30)throw Error('bad distance code');take(symLen);dsym=d;sub=3}
    if(sub===3){if(!fill(DE[dsym]))break;mdist=DB[dsym]+take(DE[dsym]);if(mdist>op)throw Error('distance beyond output');sub=4}
    if(sub===4){while(mlen>0){if(op===buf.length)break;buf[op]=buf[op-mdist];op++;mlen--}
     if(mlen>0)break;sub=0}
    continue}
   throw Error('inflate state');
  }
  return op-base}
 return {run,feed(piece){inp=piece;ip=0},get done(){return done},get base(){return base},buf};
}
// Same interface as inflater(), running in a private WASM instance (own heap): ~10-30x faster, identical output.
function wasmInflater(K){const x=K.x;x.inf_reset(0);let fin=false;const buf=K.u8.subarray(K.out,K.out+295424);
 return {run(){const n=x.inf_run(fin?1:0);if(n===-1)throw Error('corrupt DEFLATE data');return n<0?0:n},
  feed(piece){for(let o=0;o<piece.length;o+=K.inCap){const q=piece.subarray(o,o+K.inCap),L=x.inf_prepare();K.u8.set(q,K.in+L);x.inf_commit(L+q.length)}},
  end(){fin=true;const L=x.inf_prepare();x.inf_commit(L)},
  get done(){return x.inf_done()===1},get base(){return x.inf_base()},buf}}
// Reads the header, walks pre-IDAT chunks for palette and transparency, then inflates the IDAT data.
async function decodePNG(sess,signal){
 const {file,P,layout,ch,depth}=sess,bpp=Math.max(1,Math.ceil(ch*depth/8));
 let p=33,first=-1;
 while(p+8<=file.size){const a=await bytes(file,p,8,signal),n=dv(a).getUint32(0),tag=ascii(a,4);
  if(p+12+n>file.size)fail('This PNG is cut short before its image data');
  if(tag==='IDAT'){first=p;break}
  if(tag==='IEND')break;
  if(tag[0]>='A'&&tag[0]<='Z'&&!['IHDR','PLTE'].includes(tag))fail('This PNG uses a critical chunk that this viewer cannot read');
  if(tag==='PLTE'&&sess.type!==0&&sess.type!==4&&n>=3){const b=await bytes(file,p+8,Math.min(n,768),signal);P.pal=b.subarray(0,b.length-b.length%3)}
  if(tag==='tRNS'){const b=await bytes(file,p+8,Math.min(n,sess.type===3?256:6),signal);
   if(sess.type===3)P.trns=b;else if(sess.type===0&&n>=2)P.key0=(b[0]<<8)|b[1];else if(sess.type===2&&n>=6)P.keyRGB=[(b[0]<<8)|b[1],(b[2]<<8)|b[3],(b[4]<<8)|b[5]]}
  p+=12+n}
 if(first<0)fail('This PNG has no image data');
 if(sess.type===3&&!P.pal)fail('This PNG has no colour table (PLTE)');
 async function* idat(){let q=first,run=0;
  while(q+8<=file.size){const a=await bytes(file,q,8,signal),n=dv(a).getUint32(0);
   if(ascii(a,4)!=='IDAT')break;
   if(q+12+n>file.size)fail('The picture data in this PNG is cut short');
   let c=crcOf(0xffffffff,a.subarray(4,8)),o=0;
   while(o<n){const m=Math.min(MiB,n-o),b=await bytes(file,q+8+o,m,signal);c=crcOf(c,b);o+=m;yield b}
   if(dv(await bytes(file,q+8+n,4,signal)).getUint32(0)!==((c^0xffffffff)>>>0))fail('The picture data in this PNG is damaged');
   run++;q+=12+n}
  if(!run)fail('This PNG has no image data')}
 const it=idat();let K=null,inf;
 if(sess.wasm){K=g.HMPRasterWasm.create();if(K&&K.x.inf_reset&&layout.every(L=>L.rb+1<=K.rowCap))inf=wasmInflater(K);else K=null}
 if(!inf)inf=inflater();
 sess.usedWasm=!!K;sess.simd=!!K?.simd;
 let hb=0,have=0,hp=0,ended=false;
 async function more(){for(;;){const n=inf.run();if(n>0){hb=inf.base;have=n;hp=0;return true}if(inf.done||ended)return false;const v=await it.next();if(v.done){if(inf.end){inf.end();ended=true;continue}return false}inf.feed(v.value)}}
 async function fill(out){let o=0;while(o<out.length){signal?.throwIfAborted();if(hp>=have&&!await more())return false;const m=Math.min(out.length-o,have-hp);out.set(inf.buf.subarray(hb+hp,hb+hp+m),o);o+=m;hp+=m}return true}
 try{
  for(const L of layout){if(!L.pw||!L.ph)continue;
   if(K){const rb=L.rb;K.u8.fill(0,K.rowA,K.rowA+rb+1);K.u8.fill(0,K.rowB,K.rowB+rb+1);
    for(let i=0;i<L.ph;i++){const cur=(i&1)?K.rowB:K.rowA,pv=(i&1)?K.rowA:K.rowB,line=K.u8.subarray(cur,cur+rb+1);
     if(!await fill(line))fail('The picture data in this PNG is cut short');
     if(K.x.png_unfilter(cur+1,pv+1,rb,bpp,line[0])<0)fail('This PNG uses an unknown row filter');
     await sess.emit(L,i,line.subarray(1));sess.rows++}
    continue}
   const prev=new Uint8Array(L.rb),line=new Uint8Array(L.rb+1);
   for(let i=0;i<L.ph;i++){
    if(!await fill(line))fail('The picture data in this PNG is cut short');
    const row=line.subarray(1);unfilter(row,prev,bpp,line[0]);
    await sess.emit(L,i,row);prev.set(row);sess.rows++;
   }
  }
 }catch(e){if(e?.friendly||e?.name==='AbortError')throw e;fail('The picture data in this PNG is damaged')}
}
async function renderPNG(sess,r,out,signal){
 const cols=r.cols,rows=r.rows,{xs,ys}=sampleGrid(r.x,r.y,r.w,r.h,cols,rows,sess.w,sess.h);
 const bitsPerPixel=sess.ch*sess.depth;
 for(let j=0;j<rows;j++){const Y=ys[j];if(Y<0)continue;
  for(const L of sess.layout){if(!L.pw||!L.ph||Y<L.sy||(Y-L.sy)%L.dy)continue;const ri=(Y-L.sy)/L.dy;if(ri>=L.ph)continue;
   const ks=[],ii=[];for(let i=0;i<cols;i++){const X=xs[i];if(X<L.sx||X<0||(X-L.sx)%L.dx)continue;ks.push((X-L.sx)/L.dx);ii.push(i)}
   if(!ks.length)continue;
   await rowWindows(sess.reader,L.base+ri*L.rb,L.rb,bitsPerPixel,Int32Array.from(ks),(t,b,wb)=>pngPixel(b,wb,ks[t],sess.ch,sess.depth,sess.P,out,(j*cols+ii[t])*4),signal)}}
 return out}
async function openPNG(file,a,signal){
 const h=await bytes(file,0,33,signal),v=dv(h);
 if(!(h[0]===137&&h[1]===80&&h[2]===78&&h[3]===71&&h[4]===13&&h[5]===10&&h[6]===26&&h[7]===10)||v.getUint32(8)!==13||ascii(h,12)!=='IHDR')fail('This PNG header is damaged');
 const w=v.getUint32(16),hgt=v.getUint32(20),depth=h[24],type=h[25],comp=h[26],filt=h[27],inter=h[28];
 if(!w||!hgt||w>0x7fffffff||hgt>0x7fffffff)fail('This PNG size is not valid');
 if(!PNG_DEPTHS[type]||!PNG_DEPTHS[type].includes(depth))fail('This PNG bit depth and colour type combination is not valid');
 if(comp!==0||filt!==0||inter>1)fail('This PNG uses an unknown compression or filter method');
 const ch=PNG_CH[type],layout=pngLayout(w,hgt,inter===1,depth,ch),total=layout.reduce((s,L)=>s+L.ph*L.rb,0);
 if(layout.some(L=>L.rb>ROW_LIMIT))fail('This PNG row is wider than this viewer can read');
 const sess={file,w,h:hgt,type,depth,ch,layout,total,rows:0,P:{type,key0:null,keyRGB:null,pal:null,trns:null},reader:null,grid:null,store:null};
 sess.store=await createStore(total,signal);
 if(sess.store){sess.emit=(L,i,row)=>sess.store.write(row)}
 else{sess.grid=previewGrid(w,hgt);const G=sess.grid;const P=sess.P;
  sess.emit=(L,i,row)=>{const Y=L.sy+i*L.dy;if(Y%G.S)return;const oy=Y/G.S;
   for(let ox=0;ox<G.OW;ox++){const X=ox*G.S;if(X<L.sx||(X-L.sx)%L.dx)continue;pngPixel(row,0,(X-L.sx)/L.dx,ch,depth,P,G.px,(oy*G.OW+ox)*4)}}}
 return sess;
}
// ---------------- BMP ----------------
const BMP_HEADERS={12:'core',16:'os2',40:'info',52:'v2',56:'v3',64:'os2',108:'v4',124:'v5'};
function maskInfo(m){if(!m)return null;const s=31-Math.clz32(m&-m);return {m,s,mx:m>>>s}}
const bmpField=(v,M)=>M?Math.round((((v&M.m)>>>0)>>>M.s)*255/M.mx):255;
async function parseBMP(file,signal){
 const top=await bytes(file,0,18,signal),tv=dv(top);
 if(top[0]!==66||top[1]!==77)fail('This BMP header is damaged');
 const off=tv.getUint32(10,true),hs=tv.getUint32(14,true);
 if(!BMP_HEADERS[hs])fail('This BMP uses a header type this viewer cannot read');
 const d=dv(await bytes(file,14,hs,signal)),kind=BMP_HEADERS[hs],core=hs===12,os2=kind==='os2';
 const W=core?d.getUint16(4,true):os2?d.getUint32(4,true):d.getInt32(4,true);
 const Hs=core?d.getUint16(6,true):os2?d.getUint32(8,true):d.getInt32(8,true);
 const bits=d.getUint16(core?10:14,true),planes=d.getUint16(core?8:12,true);
 const comp=core||hs===16?0:d.getUint32(16,true),clr=hs>=40?d.getUint32(32,true):0;
 if(!W||!Hs||W<0||planes!==1)fail('This BMP size is not valid');
 if(![1,4,8,16,24,32].includes(bits))fail('This BMP bit depth is not supported');
 const h=Math.abs(Hs),flip=Hs>0,stride=Math.ceil(W*bits/32)*4;
 if(!Number.isSafeInteger(stride*h))fail('This BMP is too large to address');
 let tableAt=14+hs,masks=null;
 if(comp===3||comp===6){
  if(hs===40){const v=dv(await bytes(file,tableAt,comp===6?16:12,signal));masks=[v.getUint32(0,true),v.getUint32(4,true),v.getUint32(8,true),comp===6?v.getUint32(12,true):0];tableAt+=comp===6?16:12}
  else if(hs>=52)masks=[d.getUint32(40,true),d.getUint32(44,true),d.getUint32(48,true),hs>=56?d.getUint32(52,true):0];
  else fail('This BMP uses a header type this viewer cannot read')}
 let rle=null;
 if(comp===1&&bits===8)rle='rle8';else if(comp===2&&bits===4)rle='rle4';
 else if(comp===0||((comp===3||comp===6)&&(bits===16||bits===32)))rle=null;
 else fail('This BMP compression is not supported');
 let pal=null;
 if(bits<=8){let n=clr?Math.min(clr,2**bits):2**bits;const entry=core?3:os2?(off-tableAt>=n*4?4:3):4;
  n=Math.min(n,Math.floor((off-tableAt)/entry));if(n<=0)fail('This BMP colour table is missing or damaged');
  const b=await bytes(file,tableAt,n*entry,signal);pal=new Uint8Array(n*3);
  for(let i=0;i<n;i++){pal[3*i]=b[i*entry+2];pal[3*i+1]=b[i*entry+1];pal[3*i+2]=b[i*entry]}
  tableAt+=n*entry}
 if(off<tableAt)fail('This BMP pixel data offset is damaged');
 let M=null;
 if(bits===16||bits===32){const ms=masks&&(comp===3||comp===6)?masks:(bits===16?[0x7c00,0x3e0,0x1f,0]:[0xff0000,0xff00,0xff,0]);
  M=ms.slice(0,3).concat([ms[3]]).map(maskInfo)}
 return {W,h,flip,stride,bits,off,pal,M,rle}}
// Canonical rows for RLE pictures: row yy in RLE numbering (bottom-up), zero-filled where skipped.
async function decodeRLE(sess,signal){
 const {file}=sess,{W,h,stride,bits,off,pal}=sess.bmp,row=new Uint8Array(stride),end=file.size;
 let y=0,x=0,flushed=0,pos=off,buf=new Uint8Array(0),base=0;
 async function next(){if(pos>=end)return -1;if(pos<base||pos>=base+buf.length){base=pos;buf=await bytes(file,pos,Math.min(65536,end-pos),signal)}return buf[pos++-base]}
 const put=(xx,v)=>{if(xx>=W)return;if(bits===8)row[xx]=v;else{const b=xx>>1;row[b]=xx&1?(row[b]&0xf0)|(v&15):(row[b]&0x0f)|((v&15)<<4)}};
 const emit=async upto=>{while(flushed<upto&&flushed<h){await sess.emit(flushed,row);row.fill(0);flushed++}};
 const pix=(i,v)=>bits===8?v:(i&1?v&15:v>>4);
 for(;;){const n=await next();if(n<0)break;const v=await next();if(v<0)break;
  if(n>0){if(y>=h)break;for(let i=0;i<n;i++)put(x+i,bits===8?v:pix(i,v));x+=n;continue}
  if(v===0){await emit(y+1);y++;x=0;if(y>=h)break;continue}
  if(v===1)break;
  if(v===2){const dx=await next(),dy=await next();if(dx<0||dy<0)break;x+=dx;const ny=y+dy;await emit(ny);y=ny;if(y>=h)break;continue}
  const lit=new Uint8Array(bits===8?v:Math.ceil(v/2));
  for(let i=0;i<lit.length;i++){const b=await next();if(b<0)break;lit[i]=b}
  for(let i=0;i<v;i++)put(x+i,bits===8?lit[i]:(i&1?lit[i>>1]&15:lit[i>>1]>>4));
  if(lit.length%2)await next();
  x+=v}
 await emit(h);
 return flushed}
function bmpPixel(buf,base,k,bits,pal,M,out,q){
 if(bits<=8){const bit=k*bits,idx=(buf[(bit>>3)-base]>>(8-bits-(bit&7)))&((1<<bits)-1);
  if(pal&&idx*3+2<pal.length){out[q]=pal[3*idx];out[q+1]=pal[3*idx+1];out[q+2]=pal[3*idx+2];out[q+3]=255}else{out[q]=out[q+1]=out[q+2]=0;out[q+3]=255}return}
 if(bits===24){const i=k*3-base;out[q]=buf[i+2];out[q+1]=buf[i+1];out[q+2]=buf[i];out[q+3]=255;return}
 const i=k*(bits>>3)-base,v=bits===16?(buf[i]|(buf[i+1]<<8)):((buf[i]|(buf[i+1]<<8)|(buf[i+2]<<16)|(buf[i+3]<<24))>>>0);
 out[q]=bmpField(v,M[0]);out[q+1]=bmpField(v,M[1]);out[q+2]=bmpField(v,M[2]);out[q+3]=M[3]?bmpField(v,M[3]):255}
async function renderBMP(sess,r,out,signal){
 const {file,bmp}=sess,{W,h,flip,stride,bits,pal,M}=bmp,cols=r.cols,rows=r.rows;
 const {xs,ys}=sampleGrid(r.x,r.y,r.w,r.h,cols,rows,W,h);
 const rd=sess.reader??{read:(o,n)=>bytes(file,o,n,signal)},base=sess.reader?0:bmp.off;
 for(let j=0;j<rows;j++){const Y=ys[j];if(Y<0)continue;const rowIdx=flip?h-1-Y:Y,ro=base+rowIdx*stride;
  const ks=[],ii=[];for(let i=0;i<cols;i++){const X=xs[i];if(X>=0){ks.push(X);ii.push(i)}}
  if(!ks.length)continue;
  await rowWindows(rd,ro,stride,bits,Int32Array.from(ks),(t,b,wb)=>bmpPixel(b,wb,ks[t],bits,pal,M,out,(j*cols+ii[t])*4),signal)}
 return out}
async function openBMP(file,signal){
 const bmp=await parseBMP(file,signal),sess={file,bmp,w:bmp.W,h:bmp.h,reader:null,grid:null,store:null,rows:0,P:null,emit:null};
 if(bmp.rle){const size=bmp.h*bmp.stride;sess.store=await createStore(size,signal);
  if(sess.store){sess.emit=async(yy,row)=>{sess.rows++;await sess.store.write(row)}}
  else{sess.grid=previewGrid(bmp.W,bmp.h);const G=sess.grid;
   sess.emit=(yy,row)=>{sess.rows++;const Y=bmp.flip?bmp.h-1-yy:yy;if(Y%G.S)return;const oy=Y/G.S;
    for(let ox=0;ox<G.OW;ox++)bmpPixel(row,0,ox*G.S,bmp.bits,bmp.pal,bmp.M,G.px,(oy*G.OW+ox)*4)}}}
 return sess}
// ---------------- huge pictures shown smaller: area average ----------------
// Above 16 MP (where the viewer stops drawing exact view strips) a view smaller than 100% averages every source pixel
// under each output pixel with the shared box filter of raster-region.js, instead of picking one pixel, so fine
// patterns do not turn into moiré. While the rows stream by once (PNG and RLE decode, or one read of an uncompressed
// BMP), averaged copies at 1/4, 1/16, ... of the size are written to extra row stores; a view reads the coarsest copy
// whose pixels are at most half an output pixel (the full picture below 8x smaller), so an output pixel never needs
// more than 64 stored pixels. Pictures up to 16 MP, views at 100% and closer, and Adam7 PNG keep the picked pixels.
// How a row's pixels enter the box filter: 3-byte pixels as stored (8-bit RGB PNG, 24-bit BMP), others as RGBA.
function boxInput(sess){
 if(sess.bmp){const {bits,pal,M}=sess.bmp;if(bits===24)return {ch:3,bpp:3,bgr:true};
  return {ch:4,bits,conv(raw,b0,x0,x1,out){for(let X=x0;X<x1;X++)bmpPixel(raw,b0,X,bits,pal,M,out,(X-x0)*4)}}}
 const {type,depth,ch,P}=sess;
 if(depth===8&&type===2&&!P.keyRGB)return {ch:3,bpp:3};
 if(depth===8&&type===6)return {ch:4,bpp:4};
 return {ch:4,bits:ch*depth,conv:pngRowRGBA(sess)};
}
// Pixels x0..x1-1 of a PNG row (raw starts at byte b0 of the row) as RGBA: the values pngPixel gives, for every colour
// type and bit depth, in one loop per row (pngPixel makes functions on each call, too slow for every pixel).
function pngRowRGBA(sess){
 const {type,depth,ch,P}=sess,M=(1<<depth)-1,s8=scaleTo8(M),lut=depth<=8?Uint8Array.from({length:M+1},(_,v)=>s8(v)):null;
 const S=depth===8?(raw,b0,s)=>raw[s-b0]:depth===16?(raw,b0,s)=>(raw[2*s-b0]<<8)|raw[2*s-b0+1]:(raw,b0,s)=>{const bit=s*depth;return (raw[(bit>>3)-b0]>>(8-depth-(bit&7)))&M};
 const sc=lut?v=>lut[v]:s8,key0=P.key0,kr=P.keyRGB,pal=P.pal,trns=P.trns;
 return (raw,b0,x0,x1,out)=>{
  for(let X=x0,q=0;X<x1;X++,q+=4){const k=X*ch,v0=S(raw,b0,k);
   if(type===0){const gv=sc(v0);out[q]=out[q+1]=out[q+2]=gv;out[q+3]=key0!==null&&v0===key0?0:255}
   else if(type===2){const gg=S(raw,b0,k+1),b=S(raw,b0,k+2);out[q]=sc(v0);out[q+1]=sc(gg);out[q+2]=sc(b);out[q+3]=kr&&v0===kr[0]&&gg===kr[1]&&b===kr[2]?0:255}
   else if(type===3){if(pal&&v0*3+2<pal.length){out[q]=pal[3*v0];out[q+1]=pal[3*v0+1];out[q+2]=pal[3*v0+2];out[q+3]=trns&&v0<trns.length?trns[v0]:255}else{out[q]=out[q+1]=out[q+2]=0;out[q+3]=255}}
   else if(type===4){const gv=sc(v0);out[q]=out[q+1]=out[q+2]=gv;out[q+3]=sc(S(raw,b0,k+1))}
   else{out[q]=sc(v0);out[q+1]=sc(S(raw,b0,k+1));out[q+2]=sc(S(raw,b0,k+2));out[q+3]=sc(S(raw,b0,k+3))}}};
}
// Bytes b0..b1 of row Y of rows stored one after another (bottom-up when flip). When a view needs most of each row,
// whole rows are read several at a time.
function rowAccess(rd,base,rowBytes,nRows,flip,b0,b1){
 const span=b1-b0,whole=span*2>=rowBytes,per=whole?Math.max(1,Math.floor(CHUNK/rowBytes)):1;let c0=0,c1=0,buf=null;
 return async Y=>{const fi=flip?nRows-1-Y:Y;
  if(!buf||fi<c0||fi>=c1){if(whole){c0=flip?Math.max(0,fi-per+1):fi;c1=Math.min(nRows,c0+per);buf=await rd.read(base+c0*rowBytes,(c1-c0)*rowBytes)}else{c0=fi;c1=fi+1;buf=await rd.read(base+fi*rowBytes+b0,span)}}
  return whole?buf.subarray((fi-c0)*rowBytes+b0,(fi-c0)*rowBytes+b1):buf}}
// The averaged copies. push(Y,row) takes the source rows in order (top-down or bottom-up), finish() after the last.
// They are optional: a failure (no room for a store, a write error) only drops them, views then pick pixels again.
async function makeCopies(sess,signal){
 const RR=g.HMPRasterRegion?.boxReducer;if(!RR)return null;
 const W=sess.w,H=sess.h,flip=!!sess.bmp?.flip,levels=[];
 // (without room for the 1/4 copy, for example without OPFS, the coarser ones that fit in memory are still made)
 try{for(let R=4;;R*=4){const w=Math.ceil(W/R),h=Math.ceil(H/R),store=await createStore(w*h*4,signal);
   if(store)levels.push({R,w,h,flip,store,reader:null,blk:-1,rows:0,sums:null,row:new Uint8Array(w*4)});else if(levels.length)break;
   if(Math.max(w,h)<=COPY_MAX)break}}
 catch(e){for(const L of levels)await L.store.remove();throw e}
 if(!levels.length)return null;
 let inp=null,box=null,scratch=null,done=false,broken=false,resolve;const ready=new Promise(r=>resolve=r);
 const drop=()=>{broken=true;for(const L of levels)L.reader=null;resolve()};
 async function flush(k){
  const L=levels[k],S=k?L.sums:box.sums,ch=inp.ch,o=L.row,R=inp.bgr?2:0,B=inp.bgr?0:2;
  for(let i=0;i<L.w;i++){const area=(Math.min(W,(i+1)*L.R)-i*L.R)*L.rows,q=i*4,s=i*ch;
   if(ch===3){o[q]=byte(S[s+R]/area);o[q+1]=byte(S[s+1]/area);o[q+2]=byte(S[s+B]/area);o[q+3]=255;continue}
   const a=S[s+3];if(a>0){o[q]=byte(S[s]/a);o[q+1]=byte(S[s+1]/a);o[q+2]=byte(S[s+2]/a);o[q+3]=byte(a/area)}else o[q]=o[q+1]=o[q+2]=o[q+3]=0}
  await L.store.write(o);
  const N=levels[k+1];if(!N)return;
  const nb=Math.floor(L.blk/4);if(nb!==N.blk){if(N.blk>=0)await flush(k+1);N.sums.fill(0);N.blk=nb;N.rows=0}
  for(let i=0;i<L.w;i++){const d=(i>>2)*ch,s=i*ch;for(let c=0;c<ch;c++)N.sums[d+c]+=S[s+c]}N.rows+=L.rows}
 return {levels,ready,get done(){return done},
  async push(Y,raw){if(broken)return;const L=levels[0];
   try{if(!inp){inp=boxInput(sess);box=RR(W,0,L.w*L.R,L.w,inp.ch,inp.ch===3?g.HMPRasterWasm:null);scratch=inp.conv?new Uint8Array(W*4):null;for(const N of levels.slice(1))N.sums=new Float64Array(N.w*inp.ch)}
    const b=Math.floor(Y/L.R);if(b!==L.blk){if(L.blk>=0)await flush(0);box.clear();L.blk=b;L.rows=0}
    if(scratch){inp.conv(raw,0,0,W,scratch);box.line(scratch)}else box.line(raw);
    box.add(1);L.rows++}
   catch{drop()}},
  async finish(){if(broken)return;
   try{if(inp)for(let k=0;k<levels.length;k++)if(levels[k].blk>=0)await flush(k);
    for(const L of levels)L.reader=await L.store.finish();done=true;resolve()}
   catch{drop()}},
  fail:drop,
  async remove(){const was=done;drop();for(const L of levels)await(was?L.store.remove():L.store.abort())}};
}
// One read of an uncompressed BMP, in file order, for the averaged copies. It starts when a view needs them, or once
// the views have been quiet for a moment (so it does not slow the first view, which reads the file itself).
async function scanBMP(sess,signal){const b=sess.bmp,C=sess.copies,per=Math.max(1,Math.floor(CHUNK/b.stride));
 try{for(let f0=0;f0<b.h;f0+=per){const n=Math.min(per,b.h-f0),buf=await bytes(sess.file,b.off+f0*b.stride,n*b.stride,signal);
   for(let k=0;k<n;k++){const fi=f0+k;await C.push(b.flip?b.h-1-fi:fi,buf.subarray(k*b.stride,(k+1)*b.stride))}}
  await C.finish()}
 catch{C.fail()}}
const until=(p,signal)=>signal?new Promise((res,rej)=>{if(signal.aborted)return rej(signal.reason);const f=()=>rej(signal.reason);signal.addEventListener('abort',f,{once:true});p.then(v=>{signal.removeEventListener('abort',f);res(v)},rej)}):p;
// A huge picture shown smaller: false when this view keeps the picked pixels.
async function renderBox(sess,r,out,signal){
 const RR=g.HMPRasterRegion?.boxReducer,f=Math.min(r.w/r.cols,r.h/r.rows);
 if(!RR||!(f>1)||!sess.huge||(sess.layout&&sess.layout.length>1))return false;
 const C=sess.copies;let L=null;
 if(f>=8){if(!C)return false;
  if(!C.done){if(r.quality==='preview')return false;sess.scanStart?.();await until(C.ready,signal)}
  for(const c of C.levels)if(c.reader&&2*c.R<=f)L=c;
  if(!L)return false}
 const R=L?L.R:1,width=sess.w/R,height=sess.h/R,x=r.x/R,y=r.y/R,w=r.w/R,h=r.h/R,cols=r.cols,rows=r.rows,dy=h/rows;
 const left=Math.max(0,Math.floor(x)),right=Math.min(Math.ceil(width),Math.ceil(x+w));if(right<=left)return true;
 // JavaScript only here: a WASM instance per view would cost 8 MB each until collected (the copies use one per picture)
 const inp=L?{ch:4,bpp:4}:(sess.boxIn??=boxInput(sess)),box=RR(width,x,w,cols,inp.ch,null);
 let rd,base=0,rowBytes,nRows,flip=false;
 if(L){rd=L.reader;rowBytes=L.w*4;nRows=L.h;flip=L.flip}
 else if(sess.bmp){const b=sess.bmp;rd=sess.reader??{read:(o,n)=>bytes(sess.file,o,n,signal)};base=sess.reader?0:b.off;rowBytes=b.stride;nRows=b.h;flip=b.flip}
 else{const P0=sess.layout[0];rd=sess.reader;base=P0.base;rowBytes=P0.rb;nRows=sess.h}
 const bits=inp.bpp?inp.bpp*8:inp.bits,b0=Math.floor(left*bits/8),row=rowAccess(rd,base,rowBytes,nRows,flip,b0,Math.ceil(right*bits/8));
 const scratch=inp.conv?new Uint8Array((right-left)*4):null;let prevY=-1;
 for(let j=0;j<rows;j++){signal?.throwIfAborted();const a=Math.max(0,y+j*dy),b=Math.min(height,y+(j+1)*dy);if(b<=a)continue;box.clear();
  for(let iy=Math.floor(a);iy<Math.ceil(b);iy++){
   if(iy!==prevY){const raw=await row(iy);if(scratch){inp.conv(raw,b0,left,right,scratch);box.line(scratch)}else box.line(raw);prevY=iy}
   box.add(Math.min(b,iy+1)-Math.max(a,iy))}
  box.put(out,j*cols*4,b-a,dy,!!inp.bgr)}
 sess.boxed++;return true}
// ---------------- session and public API ----------------
async function open(file,signal){
 const a=await bytes(file,0,8,signal);
 let sess,kind;
 if(a[0]===66&&a[1]===77){kind='bmp';sess=await openBMP(file,signal);if(sess.w*sess.h>HUGE_PX)await wasmKernel()}
 else if(a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71){kind='png';WK=await wasmKernel();sess=await openPNG(file,a,signal);sess.wasm=!!WK;WK=WK?WK.get():null}
 else fail('This picture format is not supported by the bounded viewer');
 const warnings=[];let closed=false;const ac=new AbortController();
 const onAbort=()=>ac.abort(signal?.reason);if(signal){if(signal.aborted)onAbort();else signal.addEventListener('abort',onAbort,{once:true})}
 const sig=ac.signal;
 if(sess.grid)warnings.push('Showing a reduced preview of this very large picture');
 // huge pictures: averaged copies made while the rows stream by (not for Adam7 PNG or without a full-size store)
 sess.huge=sess.w*sess.h>HUGE_PX;sess.boxed=0;
 if(sess.huge&&!sess.grid&&(kind==='bmp'||sess.layout.length===1)){
  try{sess.copies=await makeCopies(sess,sig)}catch(e){if(e?.name==='AbortError')throw e;sess.copies=null}
  const C=sess.copies;
  if(C&&sess.emit){const emit=sess.emit;sess.emit=kind==='png'?async(L,i,row)=>{await emit(L,i,row);await C.push(i,row)}:async(yy,row)=>{await emit(yy,row);await C.push(sess.bmp.flip?sess.h-1-yy:yy,row)}}
  else if(C)sess.scanStart=()=>{clearTimeout(sess.scanTimer);return sess.scan??=scanBMP(sess,sig)};
 }
 const decode=async()=>{
  if(kind==='png'){ // Decode once, streaming; partial results stay viewable.
   try{await decodePNG(sess,sig)}
   catch(e){if(e?.name==='AbortError')throw e;if(sess.rows===0)throw e;warnings.push('The picture is damaged after part of it: the rest is shown blank')}
  }else if(sess.bmp.rle){
   try{await decodeRLE(sess,sig)}
   catch(e){if(e?.name==='AbortError')throw e;if(sess.rows===0)throw e;warnings.push('The picture is damaged after part of it: the rest is shown blank')}
  }
  if(sess.store)sess.reader=await sess.store.finish();
  if(sess.copies&&sess.emit)await sess.copies.finish();
 };
 const ready=decode().catch(e=>{if(e?.name!=='AbortError')sess.failure=friendly(e);sess.copies?.fail()});
 if(kind==='bmp'&&!sess.bmp.rle&&(sess.bmp.off+sess.bmp.stride*sess.bmp.h>file.size))warnings.push('The picture data is shorter than its header says: missing rows are shown blank');
 const info={width:sess.w,height:sess.h,kind,format:kind==='png'?'PNG':'BMP',warnings,thumbnail:null,tiled:false,colorManaged:false,
  stats:()=>({mode:sess.grid?'preview':sess.store?'store':'direct',rows:sess.rows,wasm:sess.usedWasm?(sess.simd?'simd':'scalar'):'js',copies:sess.copies?.done?sess.copies.levels.map(L=>L.R).join(','):'',boxed:sess.boxed})};
 info.render=async(r,abort)=>{
  checkRect(r);if(closed)fail('This picture was closed');
  await ready;if(sess.failure)throw friendly(sess.failure);
  const out=new Uint8ClampedArray(r.cols*r.rows*4);
  if(sess.grid){const G=sess.grid,{xs,ys}=sampleGrid(r.x,r.y,r.w,r.h,r.cols,r.rows,sess.w,sess.h);
   for(let j=0;j<r.rows;j++){const Y=ys[j];if(Y<0)continue;for(let i=0;i<r.cols;i++){const X=xs[i];if(X<0)continue;const q=(Math.floor(Y/G.S)*G.OW+Math.floor(X/G.S))*4,o=(j*r.cols+i)*4;out[o]=G.px[q];out[o+1]=G.px[q+1];out[o+2]=G.px[q+2];out[o+3]=G.px[q+3]}}
   return out}
  if(kind==='png'&&!sess.reader)fail('This picture is not ready yet');
  try{if(sess.huge&&await renderBox(sess,r,out,abort))return out;
   return await (kind==='png'?renderPNG(sess,r,out,abort):renderBMP(sess,r,out,abort))}
  finally{if(sess.scanStart&&!sess.scan&&!closed){clearTimeout(sess.scanTimer);sess.scanTimer=setTimeout(sess.scanStart,300)}}};
 info.close=async()=>{if(closed)return;closed=true;clearTimeout(sess.scanTimer);ac.abort();try{await ready}catch{}if(sess.store)await sess.store.remove();try{await sess.scan}catch{}await sess.copies?.remove();sess.reader=null};
 return info}
g.HMPRasterStore={createStore};
g.HMPPngBmp={open:async(file,signal)=>{try{return await open(file,signal)}catch(e){throw friendly(e)}}};
})(globalThis);
