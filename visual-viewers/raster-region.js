/* HMP range raster decoder. Original files are never materialized in JS.
   TIFF 6.0/BigTIFF and Adobe PSD/PSB saved composite, not layer composition. */
(function(g){'use strict';
const BLOCK=65536, MiB=1048576, SMALL=4*MiB, RAM=16*MiB;
const ok=(v,m)=>{if(!v)throw Error(m)},dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const safe=n=>{ok(n<=BigInt(Number.MAX_SAFE_INTEGER),'64-bit offset beyond JavaScript safe range');return Number(n)};
const add=(a,b)=>{ok(integer(a)&&integer(b)&&integer(a+b),'Image offset overflow');return a+b};
const mul=(a,b)=>{ok(integer(a)&&integer(b)&&integer(a*b),'Image size overflow');return a*b};
// Fixed 1.125 MiB WASM heap. Embedded to work on file:// and HTTP without another request.
let lzwKernel;
// Optional shared WASM kernel (hmp-raster-kernel.c: inflate, PackBits, predictor, box filter). Any failure keeps the JavaScript paths.
const RBASE=g.document?.currentScript?.src||'';let RK=null,rkTried=false,fastHits=0;
async function rasterWasm(){if(rkTried)return;rkTried=true;try{if(!g.HMPRasterWasm){if(typeof importScripts==='function')importScripts('./hmp-raster-wasm.js');else if(RBASE)await new Promise((res,rej)=>{const s=document.createElement('script');s.src=new URL('./hmp-raster-wasm.js',RBASE).href;s.onload=res;s.onerror=rej;document.head.append(s)})}await g.HMPRasterWasm?.ready(2);RK=g.HMPRasterWasm?.get()?g.HMPRasterWasm:null}catch{RK=null}}
function inflateSync(K,b,expected){const x=K.x;if(b.length>K.inCap||expected>K.scrCap)return null;x.inf_reset(0);K.u8.set(b,K.in);x.inf_commit(b.length);let o=0;
 for(;;){const r=x.inf_run(1);if(r<0)return null;if(r>0){if(o+r>expected)return null;const f=K.out+x.inf_base();K.u8.copyWithin(K.scrB+o,f,f+r);o+=r}if(x.inf_done())break;if(r===0)return null}
 return o===expected?o:null}
// One TIFF block through the kernel (deflate / PackBits, optional predictor). Falls back to the original iterator on any doubt.
async function* tiffFast(src,p,n,expected,comp,pred,bits,ch,rowBytes,le,signal,slow){
 const K=RK&&RK.get();
 if(K){const b=await range(src,p,n,signal);signal?.throwIfAborted();let ok2=false;
  if(comp===32773){if(n<=K.scrCap){K.u8.set(b,K.scrA);ok2=K.x.packbits(K.scrA,n,K.scrB,expected)===expected}}
  else ok2=inflateSync(K,b,expected)!==null;
  if(ok2&&pred===2)ok2=K.x.tiff_predict(K.scrB,rowBytes,expected,ch,bits/8,le?1:0)===0;
  if(ok2){fastHits++;yield K.u8.slice(K.scrB,K.scrB+expected);return}}
 yield* slow()}
async function* packFast(src,p,n,expected,signal){
 const K=RK&&RK.get();
 if(K&&n<=K.scrCap&&expected<=K.scrCap){const b=await range(src,p,n,signal);signal?.throwIfAborted();K.u8.set(b,K.scrA);
  if(K.x.packbits(K.scrA,n,K.scrB,expected)===expected){fastHits++;yield K.u8.slice(K.scrB,K.scrB+expected);return}}
 yield* unpack(src,p,n,'pack',signal)}
function getLzwKernel(){if(lzwKernel!==undefined)return lzwKernel;try{const b=Uint8Array.from(atob("AGFzbQEAAAABDQJgAAF/YAR/f39/AX8DBAMAAAEFBAEBEhIGCQF/AUGQiMUACwcsBAZtZW1vcnkCAAlpbnB1dF9wdHIAAApvdXRwdXRfcHRyAAEGZGVjb2RlAAIKkwgDCABBgIiAgAALCABBgIiggAAL/gcBDn9BfyEEAkAgAEGAgCBLDQAgAUGAgCBLDQACQCACRQ0AIAIgAUsNASABIAJwIQUgA0UNASAFDQEgAiADcA0BC0EJIQRBACEFQQAhBkEAIQdBACEIQYICIQlBACEKQX8hCwNAIAshDCAJIQ0gCCAEIg5JIQQCQCAIIA5PDQAgBSAATw0AA0AgB0EIdCAFQYCIgIAAai0AAHIhByAFQQFqIQUgCEEIaiIIIA5JIQQgCCAOTw0BIAUgAEkNAAsLAkAgBA0AQX8hC0GCAiEJQQkhBCAHIAggDmsiCHZBfyAOdEF/cyIPcSIQQYACRg0BIBBBgQJGDQBBfiEEIBAgDUsNAgJAIAxBf0oNACAQIA1GDQMLQQAhCSAQIQQCQCAQIA1HDQBBACAKOgCAiMCAAEEBIQkgDCEECwJAAkAgBEGCAk8NACAEIQoMAQsgBCEKA0BBfSEEIAogDU8NBCAJQf8fSw0EIAlBgIjAgABqIApBkKjAgABqLQAAOgAAIAlBAWohCSAKQQF0QZDIwIAAai8BACIKQYECSw0ACwsCQCAKQf8BTQ0AQXwPCyAJQYCIwIAAaiAKOgAAAkAgCSABIAZrSQ0AQXsPCwJAIAlBAWoiEUEDcSILRQ0AIAkhBANAIAZBgIiggABqIARBgIjAgABqLQAAOgAAIARBf2ohBCAGQQFqIQYgC0F/aiILDQALIARBAWohEQsCQCAJQQNJDQAgEUH8h8CAAGohBEEAIQtBACARayERA0AgBiALaiIJQYCIoIAAaiAEQQNqLQAAOgAAIAlBgYiggABqIARBAmotAAA6AAAgCUGCiKCAAGogBEEBai0AADoAACAJQYOIoIAAaiAELQAAOgAAIARBfGohBCARIAtBBGoiC2oNAAsgBiALaiEGCyAOIQQgDSEJIBAhCyAMQQBIDQEgDiEEIA0hCSAQIQsgDUH/H0sNASANQZCowIAAaiAKOgAAIA1BAXRBkMjAgABqIAw7AQAgDiAOQQxJIA1BAWoiCSAPRnFqIQQgECELDAELC0F6IAYgASAGRyIFGyEEIAJFDQAgBQ0AAkAgAQ0AQQAPCwJAIAIgA00NAEGAiKCAACADayEGIANBAWohDSACIANrQQFxIQlBACEEIAJBf2ogA0YhCwNAIAMhBQJAIAlFDQAgBEGAiKCAAGoiBSADaiIIIAUtAAAgCC0AAGo6AAAgDSEFCwJAIAsNACAGIARqIQADQCAEIAVqIghBgIiggABqIg4gACAFaiIHLQAAIA4tAABqOgAAIAhBgYiggABqIgggB0EBai0AACAILQAAajoAACACIAVBAmoiBUcNAAsLIAQgAmoiBCABSQ0ACwsgASEECyAECw=="),c=>c.charCodeAt(0));lzwKernel=new WebAssembly.Instance(new WebAssembly.Module(b)).exports}catch{lzwKernel=null}return lzwKernel}
async function* lzwFast(src,p,n,expected,row,channels,signal){const k=getLzwKernel();const b=await range(src,p,n,signal);signal?.throwIfAborted();const mem=new Uint8Array(k.memory.buffer);mem.set(b,k.input_ptr());const result=k.decode(n,expected,row,channels);ok(result===expected,'Invalid TIFF LZW block ('+result+')');yield mem.slice(k.output_ptr(),k.output_ptr()+expected)}
function source(file,life){return {size:file.size,async read(p,n,signal){life?.throwIfAborted();signal?.throwIfAborted();ok(integer(p)&&integer(n)&&n<=BLOCK&&add(p,n)<=file.size,'Image read out of range');const b=new Uint8Array(await file.slice(p,p+n).arrayBuffer());ok(b.length===n,'Truncated image');life?.throwIfAborted();signal?.throwIfAborted();return b}}}
async function range(src,p,n,signal){ok(n<=SMALL,'Range working set exceeds 4 MiB');if(n<=BLOCK)return src.read(p,n,signal);const b=new Uint8Array(n);for(let i=0;i<n;i+=BLOCK)b.set(await src.read(p+i,Math.min(BLOCK,n-i),signal),i);return b}
function stream(src,p,n,signal){ok(add(p,n)<=src.size,'Compressed range out of bounds');let i=0;return new ReadableStream({async pull(c){try{signal?.throwIfAborted();if(i===n){c.close();return}const b=await src.read(p+i,Math.min(BLOCK,n-i),signal);i+=b.length;c.enqueue(b)}catch(e){c.error(e)}}},{highWaterMark:0})}
async function* inflate(src,p,n,signal){const r=stream(src,p,n,signal).pipeThrough(new DecompressionStream('deflate')).getReader();try{while(true){signal?.throwIfAborted();const v=await r.read();if(v.done)return;yield v.value}}finally{await r.cancel().catch(()=>{});r.releaseLock()}}
// PackBits and TIFF MSB LZW decode to fixed chunks. Input is never copied as a whole.
async function* unpack(src,p,n,kind,signal){
 let at=0,b=new Uint8Array(0),i=0,out=new Uint8Array(BLOCK),o=0;
 const refill=async()=>{if(at===n)return false;b=await src.read(p+at,Math.min(BLOCK,n-at),signal);at+=b.length;i=0;return true};
 if(kind==='pack'){
  for(;;){if(i===b.length&&!await refill())break;const code=b[i++];if(code===128)continue;let k=code<128?code+1:257-code;
   if(code<128){while(k){if(i===b.length)ok(await refill(),'Truncated PackBits literal');const m=Math.min(k,b.length-i,BLOCK-o);out.set(b.subarray(i,i+m),o);i+=m;o+=m;k-=m;if(o===BLOCK){yield out;out=new Uint8Array(BLOCK);o=0}}}
   else{if(i===b.length)ok(await refill(),'Truncated PackBits run');const v=b[i++];while(k){const m=Math.min(k,BLOCK-o);out.fill(v,o,o+m);o+=m;k-=m;if(o===BLOCK){yield out;out=new Uint8Array(BLOCK);o=0}}}
  }
 }else{
  const prefix=new Uint16Array(4096),suffix=new Uint8Array(4096),stack=new Uint8Array(4097);let bits=0,acc=0,width=9,next=258,prev=-1,first=0,ended=false;
  for(;;){while(bits<width){if(i===b.length&&!await refill())break;acc=(acc<<8)|b[i++];bits+=8}if(bits<width)break;const c=(acc>>>(bits-width))&((1<<width)-1);bits-=width;
   if(c===257){ended=true;break}if(c===256){width=9;next=258;prev=-1;continue}ok(c<=next&&(c!==next||prev>=0),'Invalid TIFF LZW code');let v=c,k=0;if(c===next){stack[k++]=first;v=prev}while(v>=258){ok(v<next&&k<4096,'Invalid TIFF LZW dictionary');stack[k++]=suffix[v];v=prefix[v]}ok(v<=255,'Invalid TIFF LZW literal');first=v;stack[k++]=v;
   while(k){out[o++]=stack[--k];if(o===BLOCK){yield out;out=new Uint8Array(BLOCK);o=0}}
   if(prev>=0&&next<4096){prefix[next]=prev;suffix[next]=first;next++;if(next===(1<<width)-1&&width<12)width++}prev=c;
  }
  // Some TIFF writers omit the final EOI. Exact output length is still checked below.
 }
 if(o)yield out.subarray(0,o);
}
// Undo TIFF horizontal prediction in-place as data streams; one sample of state per channel.
async function* predictor(iter,bytes,channels,rowBytes,le,signal){
 const prev=new Uint32Array(channels);let pos=0,c=0,carry=new Uint8Array(0);
 for await(let b of iter){signal?.throwIfAborted();if(carry.length){const t=new Uint8Array(carry.length+b.length);t.set(carry);t.set(b,carry.length);b=t}const n=b.length-b.length%bytes;carry=b.slice(n);b=b.subarray(0,n);const v=dv(b);
  for(let i=0;i<n;i+=bytes){let x=bytes===1?b[i]:bytes===2?v.getUint16(i,le):v.getUint32(i,le);x=(x+prev[c])>>>0;if(bytes===1)b[i]=x;else if(bytes===2)v.setUint16(i,x,le);else v.setUint32(i,x,le);prev[c]=bytes===1?x&255:bytes===2?x&65535:x;c=(c+1)%channels;pos+=bytes;if(pos===rowBytes){pos=0;c=0;prev.fill(0)}}if(n)yield b;
 }ok(!carry.length&&!pos,'Incomplete predictor row');
}
// RAM-first small decoded blocks; large blocks stream to OPFS. No per-block unbounded RAM index.
function storage(life){let root=null,dir=null,name=null,closed=false,init=null;const ram=new Map(),disk=new Map();let used=0,diskBytes=0,diskLimit=Infinity,ring=null,ringTried=false,ringCap=0,ringAt=0,ringBytes=0;const ringIndex=new Map();
 async function ensure(){if(closed)return false;if(!init)init=(async()=>{try{const s=g.navigator?.storage;if(!s?.getDirectory)return false;const est=await s.estimate?.().catch(()=>null);if(est&&Number.isFinite(est.quota)&&Number.isFinite(est.usage))diskLimit=Math.floor(Math.max(0,est.quota-est.usage)*.85);root=await s.getDirectory();name='hmp-raster-'+g.crypto.randomUUID();dir=await root.getDirectoryHandle(name,{create:true});return true}catch{return false}})();return init}
 const wrap=b=>({size:b.length,async read(p,n,signal){signal?.throwIfAborted();ok(add(p,n)<=b.length,'Decoded range');return b.subarray(p,p+n)}});
 // Worker-only sync OPFS: one append/ring file, rather than creating hundreds of files
 // during an overview scan. Index and on-disk capacity are both explicitly bounded.
 async function tryRing(){if(ringTried)return !!ring;ringTried=true;if(!await ensure())return false;
  const cap=Math.floor(Math.min(512*MiB,Number.isFinite(diskLimit)?Math.max(0,diskLimit-diskBytes)/4:512*MiB));if(cap<16*MiB)return false;
  try{const h=await dir.getFileHandle('small-blocks.bin',{create:true});if(typeof h.createSyncAccessHandle!=='function')return false;ring=await h.createSyncAccessHandle();ring.truncate(0);ringCap=cap;diskLimit-=cap;return true}catch{try{ring?.close()}catch{}ring=null;return false}
 }
 function ringRead(key){const e=ringIndex.get(key);if(!ring||!e)return null;return {size:e.n,async read(p,n,signal){signal?.throwIfAborted();life?.throwIfAborted();ok(add(p,n)<=e.n&&ringIndex.get(key)===e,'Raster disk range expired');const out=new Uint8Array(n);ok(ring.read(out,{at:e.at+p})===n,'Short raster disk read');return out}}}
 async function spill(key,b,signal){if(!await ensure())return;signal?.throwIfAborted();life?.throwIfAborted();if(await tryRing()){
  if(b.length>ringCap)return;let at=ringAt;if(at+b.length>ringCap)at=0;const end=at+b.length;
  for(const [k,e] of ringIndex)if(k===key||(e.at<end&&e.at+e.n>at)){ringIndex.delete(k);ringBytes-=e.n}
  while(ringIndex.size>=4096){const k=ringIndex.keys().next().value;ringBytes-=ringIndex.get(k).n;ringIndex.delete(k)}
  try{if(ring.write(b,{at})!==b.length)throw Error('Short raster disk write');ringIndex.set(key,{at,n:b.length});ringBytes+=b.length;ringAt=end;return}catch{ringAt=end;return}
 }await putDisk(key,b.length,(async function*(){yield b})(),signal)}

 async function diskFile(key){if(!disk.has(key))return null;try{const f=await(await dir.getFileHandle(key)).getFile();if(f.size!==disk.get(key))throw Error('Invalid raster cache');disk.delete(key);disk.set(key,f.size);return source(f,life)}catch{diskBytes-=disk.get(key)||0;disk.delete(key);return null}}
 async function putDisk(key,n,iter,signal){ok(await ensure(),'Large compressed image requires OPFS disk storage');ok(n<=diskLimit,'Insufficient OPFS quota for decoded image block');
  while((diskBytes+n>diskLimit||disk.size>=128)&&disk.size){const k=disk.keys().next().value;await dir.removeEntry(k);diskBytes-=disk.get(k);disk.delete(k)}
  const h=await dir.getFileHandle(key,{create:true});let w;try{w=await h.createWritable();let at=0;for await(const b of iter){life?.throwIfAborted();signal?.throwIfAborted();ok(add(at,b.length)<=n,'Decoded data exceeds declared size');await w.write(b);at+=b.length}ok(at===n,'Truncated decoded data');await w.close();w=null;disk.set(key,n);diskBytes+=n;return await diskFile(key)}catch(e){try{await w?.abort()}catch{}try{await dir.removeEntry(key)}catch{}throw e}
 }
 async function get(key,n,factory,signal){life?.throwIfAborted();signal?.throwIfAborted();if(ram.has(key)){const b=ram.get(key);ram.delete(key);ram.set(key,b);return wrap(b)}const cachedRing=ringRead(key);if(cachedRing)return cachedRing;const f=await diskFile(key);if(f)return f;
  if(n>SMALL)return putDisk(key,n,factory(),signal);
  const b=new Uint8Array(n);let at=0;for await(const a of factory()){signal?.throwIfAborted();ok(add(at,a.length)<=n,'Decoded data exceeds declared size');b.set(a,at);at+=a.length}ok(at===n,'Truncated decoded data');
  while(used+n>RAM&&ram.size){const k=ram.keys().next().value,v=ram.get(k);ram.delete(k);used-=v.length;try{await spill(k,v,signal)}catch(e){signal?.throwIfAborted();life?.throwIfAborted()}}
  ram.set(key,b);used+=n;return wrap(b)
 }
 return {get,async close(){closed=true;ram.clear();disk.clear();ringIndex.clear();used=diskBytes=ringBytes=0;await init;try{ring?.close()}catch{}ring=null;if(root&&name)try{await root.removeEntry(name,{recursive:true})}catch{}},stats(){return {ramBytes:used,diskBytes:diskBytes+ringBytes,ramBlocks:ram.size,diskBlocks:disk.size+ringIndex.size,syncDiskBlocks:ringIndex.size}}};
}
// A common sampling loop. Gather ordered X coordinates once; read each source row in windows,
// never await for each individual pixel. Use a premultiplied area estimate for transparency.
function renderer(width,height,rowSamples,transform){return async function({x,y,w,h,cols,rows,quality='final',colorSpace='raw'},signal){ok([x,y,w,h].every(Number.isFinite)&&w>0&&h>0&&Number.isInteger(cols)&&Number.isInteger(rows)&&cols>0&&rows>0&&cols*rows<=MiB,'Invalid raster viewport');
 const out=new Uint8ClampedArray(cols*rows*4),cap=quality==='preview'?1:4;
 const nx=Math.min(cap,Math.max(1,Math.ceil(w/cols))),ny=Math.min(cap,Math.max(1,Math.ceil(h/rows))),xs=new Int32Array(cols*nx),dest=new Uint32Array(cols*nx);let count=0;
 for(let j=0;j<cols;j++)for(let k=0;k<nx;k++){const ix=Math.floor(x+(j+(k+.5)/nx)*w/cols);if(ix>=0&&ix<width){xs[count]=ix;dest[count++]=j}}
 const xx=xs.subarray(0,count),dd=dest.subarray(0,count),rgba=new Uint8ClampedArray(count*4),sum=new Float64Array(cols*4),counts=new Uint16Array(cols);let lastY=-1;
 for(let j=0;j<rows;j++){signal?.throwIfAborted();sum.fill(0);counts.fill(0);for(let k=0;k<ny;k++){const iy=Math.floor(y+(j+(k+.5)/ny)*h/rows);if(iy<0||iy>=height||!count)continue;if(iy!==lastY){await rowSamples(iy,xx,rgba,signal);if(transform&&colorSpace==='srgb')transform(rgba);lastY=iy}for(let i=0;i<count;i++){const p=i*4,q=dd[i]*4,a=rgba[p+3];sum[q]+=rgba[p]*a;sum[q+1]+=rgba[p+1]*a;sum[q+2]+=rgba[p+2]*a;sum[q+3]+=a;counts[dd[i]]++}}
  for(let i=0;i<cols;i++){const p=i*4,q=(j*cols+i)*4,a=sum[p+3];if(a){out[q]=Math.round(sum[p]/a);out[q+1]=Math.round(sum[p+1]/a);out[q+2]=Math.round(sum[p+2]/a)}if(counts[i])out[q+3]=Math.round(a/counts[i])}
 }return out}}
function windows(xs,unit,visit){return (async()=>{for(let i=0;i<xs.length;){const start=xs[i],max=start+Math.max(1,Math.floor(BLOCK/unit))-1;let j=i+1;while(j<xs.length&&xs[j]<=max)j++;await visit(i,j,start,xs[j-1]);i=j}})()}
const byte=x=>Math.min(255,Math.max(0,Math.round(x)));
// Box filter (area average): the one implementation for the TIFF strip viewer below and for raster-png-bmp.js.
// Output column i covers source columns x+i*dx .. x+(i+1)*dx inside 0..width (width may end in a fraction: a reduced
// copy whose last pixel stands for a narrower strip). Whole pixels weigh 1, the two edge pixels their covered part.
// A source row arrives as the bytes of columns left..right-1, ch=3: 3-byte pixels in any channel order (opaque), or
// ch=4: RGBA, averaged with alpha weights so transparent pixels add no colour. Per output row: clear(), then line(raw)
// for a new source row and add(covered part of that row), then put(). The optional WASM kernel (box_h, acc_row) does
// the 3-byte case with the same operations in the same order, so both give the same pixels.
function boxReducer(width,x,w,cols,ch,wasm){
 const dx=w/cols,left=Math.max(0,Math.floor(x)),right=Math.min(Math.ceil(width),Math.ceil(x+w));
 const starts=new Int32Array(cols),ends=new Int32Array(cols),lWeights=new Float64Array(cols),rWeights=new Float64Array(cols),coverage=new Float64Array(cols);
 for(let i=0;i<cols;i++){const a=Math.max(0,x+i*dx),b=Math.min(width,x+(i+1)*dx);if(b<=a)continue;const first=Math.floor(a),last=Math.ceil(b)-1;starts[i]=first-left;ends[i]=last-left;coverage[i]=b-a;lWeights[i]=Math.min(b,first+1)-a;rWeights[i]=b-last}
 const wk=ch===3&&wasm&&cols<=4096&&(right-left)*3<=1048576?wasm.create():null;let LP=0,SP=0,SA=0,EA=0,WA=0,RA=0,CA=0;
 if(wk){const al=v=>(v+7)&~7;SA=wk.scrB;EA=al(SA+4*cols);WA=al(EA+4*cols);RA=WA+8*cols;CA=RA+8*cols;LP=CA+8*cols;SP=LP+24*cols;
  wk.u8.set(new Uint8Array(starts.buffer),SA);wk.u8.set(new Uint8Array(ends.buffer),EA);wk.u8.set(new Uint8Array(lWeights.buffer),WA);wk.u8.set(new Uint8Array(rWeights.buffer),RA);wk.u8.set(new Uint8Array(coverage.buffer),CA)}
 const n=cols*ch,line=wk?new Float64Array(wk.mem.buffer,LP,n):new Float64Array(n),sums=wk?new Float64Array(wk.mem.buffer,SP,n):new Float64Array(n);
 return {left,right,dx,coverage,sums,wasm:!!wk,
  line(raw){
   if(wk){wk.u8.set(raw.subarray(0,(right-left)*3),wk.scrA);wk.x.box_h(wk.scrA,cols,SA,EA,WA,RA,CA,LP);return}
   line.fill(0);
   if(ch===3){for(let i=0;i<cols;i++){if(!coverage[i])continue;const lo=starts[i]*3,hi=ends[i]*3,j=i*3;if(lo===hi){const a=coverage[i];line[j]=raw[lo]*a;line[j+1]=raw[lo+1]*a;line[j+2]=raw[lo+2]*a;continue}
     const a=lWeights[i],b=rWeights[i];let r=raw[lo]*a+raw[hi]*b,g=raw[lo+1]*a+raw[hi+1]*b,bl=raw[lo+2]*a+raw[hi+2]*b;for(let k=lo+3;k<hi;k+=3){r+=raw[k];g+=raw[k+1];bl+=raw[k+2]}line[j]=r;line[j+1]=g;line[j+2]=bl}return}
   for(let i=0;i<cols;i++){if(!coverage[i])continue;const lo=starts[i]*4,hi=ends[i]*4,j=i*4;if(lo===hi){const a=coverage[i]*raw[lo+3];line[j]=raw[lo]*a;line[j+1]=raw[lo+1]*a;line[j+2]=raw[lo+2]*a;line[j+3]=a;continue}
    const a=lWeights[i]*raw[lo+3],b=rWeights[i]*raw[hi+3];let r=raw[lo]*a+raw[hi]*b,g=raw[lo+1]*a+raw[hi+1]*b,bl=raw[lo+2]*a+raw[hi+2]*b,al=a+b;
    for(let k=lo+4;k<hi;k+=4){const v=raw[k+3];r+=raw[k]*v;g+=raw[k+1]*v;bl+=raw[k+2]*v;al+=v}line[j]=r;line[j+1]=g;line[j+2]=bl;line[j+3]=al}
  },
  clear(){sums.fill(0)},
  add(weight){if(wk)wk.x.acc_row(SP,LP,weight,n);else for(let k=0;k<n;k++)sums[k]+=line[k]*weight},
  // one output row at out[o..]: vy = source rows it covers, dy = its full height; bgr: 3-byte pixels stored blue first
  put(out,o,vy,dy,bgr){
   const R=bgr?2:0,B=bgr?0:2;
   if(ch===3){for(let i=0;i<cols;i++){const area=coverage[i]*vy;if(!area)continue;const q=o+i*4,k=i*3;out[q]=byte(sums[k+R]/area);out[q+1]=byte(sums[k+1]/area);out[q+2]=byte(sums[k+B]/area);out[q+3]=byte(255*area/(dx*dy))}return}
   for(let i=0;i<cols;i++){const k=i*4,a=sums[k+3];if(!(a>0))continue;const q=o+i*4;out[q]=byte(sums[k]/a);out[q+1]=byte(sums[k+1]/a);out[q+2]=byte(sums[k+2]/a);out[q+3]=byte(a/(dx*dy))}
  }};
}
function readSample(v,p,bits,le,format=1){if(bits===8)return format===2?(v.getInt8(p)+128):v.getUint8(p);if(bits===16)return format===2?(v.getInt16(p,le)+32768)/257:v.getUint16(p,le)/257;if(format===3)return v.getFloat32(p,le)*255;if(format===2)return (v.getInt32(p,le)+2147483648)/16843009;return v.getUint32(p,le)/16843009}
// Matrix/TRC RGB profiles (ICC v2/v4), relative colorimetric D50 PCS -> sRGB.
// Unsupported LUT/CMYK/gray profiles retain explicit warning, never silently claim conversion.
function rgbProfile(b){try{
 const v=dv(b),sig=p=>String.fromCharCode(...b.subarray(p,p+4)),fixed=p=>v.getInt32(p)/65536;
 ok(b.length>=132&&v.getUint32(0)<=b.length&&sig(36)==='acsp'&&sig(16)==='RGB '&&sig(20)==='XYZ ','ICC RGB XYZ profile required');
 const n=v.getUint32(128);ok(n<=4096&&132+n*12<=b.length,'ICC directory');const tags=new Map();
 for(let i=0;i<n;i++){const p=132+i*12,o=v.getUint32(p+4),l=v.getUint32(p+8);ok(l>=8&&o+l<=b.length,'ICC tag bounds');tags.set(sig(p),[o,l])}
 // LUT transforms supersede matrix/TRC when present. Do not approximate them silently.
 ok(!['A2B0','A2B1','A2B2','D2B0','D2B1','D2B2','D2B3'].some(t=>tags.has(t)),'ICC LUT profile');
 function xyz(t){const [p,l]=tags.get(t);ok(l>=20&&sig(p)==='XYZ ','ICC XYZ');return [fixed(p+8),fixed(p+12),fixed(p+16)]}
 function curve(t){const [p,l]=tags.get(t),kind=sig(p),a=new Float64Array(256);let fn;
  if(kind==='curv'){const n=v.getUint32(p+8);ok(l>=12&&12+n*2<=l,'ICC curve');if(n===0)fn=x=>x;else if(n===1)fn=x=>x**(v.getUint16(p+12)/256);else fn=x=>{const i=x*(n-1),j=Math.floor(i);return (v.getUint16(p+12+j*2)*(1-i+j)+v.getUint16(p+12+Math.min(j+1,n-1)*2)*(i-j))/65535}}
  else if(kind==='para'){const type=v.getUint16(p+8),count=[1,3,4,5,7][type];ok(count&&l>=12+4*count,'ICC parametric curve');const [g,a,b,c,d,e,f]=Array.from({length:count},(_,i)=>fixed(p+12+i*4));ok(g>0&&(type===0||a>0),'ICC curve parameters');fn=x=>type===0?x**g:type===1?(x>=-b/a?(a*x+b)**g:0):type===2?(x>=-b/a?(a*x+b)**g+c:c):type===3?(x>=d?(a*x+b)**g:c*x):(x>=d?(a*x+b)**g+e:c*x+f)}else throw Error('ICC curve type');
  for(let i=0;i<256;i++){const x=fn(i/255);ok(Number.isFinite(x),'ICC curve value');a[i]=x}return a
 }
 const cols=['rXYZ','gXYZ','bXYZ'].map(xyz),trc=['rTRC','gTRC','bTRC'].map(curve),M=[[3.1338561,-1.6168667,-.4906146],[-.9787684,1.9161415,.0334540],[.0719453,-.2289914,1.4052427]],lut=M.map(row=>cols.map((c,i)=>Float64Array.from(trc[i],x=>x*(row[0]*c[0]+row[1]*c[1]+row[2]*c[2]))));
 const gamma=new Uint8Array(65537);for(let i=0;i<gamma.length;i++){const x=i/65536;gamma[i]=byte(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))}
 const encode=x=>gamma[Math.min(65536,Math.max(0,Math.round(x*65536)))];
 return (rgba,step=4)=>{for(let i=0;i<rgba.length;i+=step){const r=rgba[i],g=rgba[i+1],b=rgba[i+2];rgba[i]=encode(lut[0][0][r]+lut[0][1][g]+lut[0][2][b]);rgba[i+1]=encode(lut[1][0][r]+lut[1][1][g]+lut[1][2][b]);rgba[i+2]=encode(lut[2][0][r]+lut[2][1][g]+lut[2][2][b])}};
 }catch{return null}}
// Photoshop image resources (TIFF tag 34377 or PSD resource section). Bounded JPEG only.
function jpegDimensions(b){if(b[0]!==255||b[1]!==216)return null;const v=dv(b);for(let p=2;p+4<=b.length;){if(b[p++]!==255)return null;while(b[p]===255)p++;const m=b[p++];if(m===0xda||m===0xd9)return null;if(m===0x01||(m>=0xd0&&m<=0xd7))continue;if(p+2>b.length)return null;const n=v.getUint16(p);if(n<2||p+n>b.length)return null;if([0xc0,0xc1,0xc2].includes(m)&&n>=8)return {width:v.getUint16(p+5),height:v.getUint16(p+3)};p+=n}return null}
async function photoshopResources(src,p,n,signal){let thumbnail=null,icc=null;ok(add(p,n)<=src.size,'Photoshop resource bounds');
 await (await psdParser()).walkResources((a,m)=>src.read(a,m,signal),p,n,async(id,payload,z)=>{
 if(id===1039){icc={offset:payload,size:z}}
 if(id===1036&&z>=28&&z<=MiB+28){const h=dv(await src.read(payload,28,signal)),w=h.getUint32(4),hgt=h.getUint32(8),length=h.getUint32(20);if(h.getUint32(0)===1&&w>0&&hgt>0&&w*hgt<=MiB&&w<=2048&&hgt<=2048&&h.getUint16(24)===24&&h.getUint16(26)===1&&length<=z-28&&length<=MiB){const bytes=await range(src,payload+28,length,signal),d=jpegDimensions(bytes);if(d?.width===w&&d?.height===hgt)thumbnail={width:w,height:hgt,bytes}}}
 });return {thumbnail,icc}}
function validThumbnail(t,w,h,orient=1){return orient===1&&t&&Math.abs(t.width/t.height-w/h)<=Math.max(2/t.height,0.02*w/h)?t:null}
// The PSD structure parser is the one shared module visual-viewers/psd-parse.js (loaded here on first use when the page did not load it).
async function psdParser(){if(g.HMPPsdParse)return g.HMPPsdParse;if(typeof importScripts==='function')importScripts('./psd-parse.js?v=69539854');else if(RBASE)await new Promise((res,rej)=>{const s=document.createElement('script');s.src=new URL('./psd-parse.js?v=69539854',RBASE).href;s.onload=res;s.onerror=rej;document.head.append(s)});ok(g.HMPPsdParse,'PSD parser module is missing');return g.HMPPsdParse}
async function openPSD(file,life){await rasterWasm();const PP=await psdParser(),src=source(file,life);let ph;try{ph=PP.parseHeader(await src.read(0,26))}catch{throw Error('Invalid PSD/PSB header')}
 const psb=ph.psb,channels=ph.channels,height=ph.height,width=ph.width,depth=ph.depth,mode=ph.mode,baseChannels=({0:1,1:1,2:1,3:3,4:4,8:1})[mode];
 ok(width>0&&height>0&&width<=(psb?300000:30000)&&height<=(psb?300000:30000)&&channels>=baseChannels&&channels<=56&&[1,8,16,32].includes(depth)&&baseChannels&&((depth===1)===(mode===0))&&(mode!==2||depth===8),'Unsupported PSD dimensions, bit depth or color mode');
 let palette=null,alpha=false,icc=null,thumbnail=null;const where=await PP.locate((a,n)=>src.read(a,n),src.size,ph).catch(()=>{throw Error('PSD section outside file')});
 if(mode===2){ok(where.colorMode.len>=768,'Invalid PSD palette');palette=await src.read(where.colorMode.off,768)}
 ({thumbnail,icc}=await photoshopResources(src,where.resources.off,where.resources.len,life));
 {const L=where.layers,nlen=L.lenSize;if(L.len>=nlen+2){const v=dv(await src.read(L.off,nlen+2));const inner=nlen===8?safe(v.getBigUint64(0)):v.getUint32(0);if(inner>=2&&inner<=L.len-nlen)alpha=v.getInt16(nlen)<0}}
 let p=where.imageData;
 const compression=dv(await src.read(p,2)).getUint16(0);p+=2;ok(compression<=3,'Unsupported PSD composite compression');const bytes=depth/8,rowBytes=Math.ceil(width*depth/8),totalRows=mul(channels,height),expected=mul(totalRows,rowBytes);ok(rowBytes<=SMALL,'PSD row exceeds bounded decoder limit');
 const store=storage(life),tableStart=p,entry=psb?4:2,tableEnd=add(p,mul(totalRows,entry));
 let stride=Math.max(1,Math.ceil(totalRows/8192)),points=new Float64Array(Math.ceil(totalRows/stride)+1),built=0,offset=tableEnd;
 let tableCache=null,tableBase=-1;
 async function tableRead(i,signal){const b=i*entry,start=Math.floor(b/BLOCK)*BLOCK;if(start!==tableBase){tableCache=dv(await src.read(tableStart+start,Math.min(BLOCK,tableEnd-tableStart-start),signal));tableBase=start}return entry===4?tableCache.getUint32(b-start):tableCache.getUint16(b-start)}
 async function rowLocation(i,signal){ok(i>=0&&i<totalRows,'Invalid PSD row');if(built===0)points[0]=tableEnd;
  // Scan only as far as needed. Sparse checkpoints keep RAM <= 64 KiB even for 16.8m rows.
  while(built<i){if(built%stride===0)points[built/stride]=offset;const n=await tableRead(built,signal);offset=add(offset,n);ok(offset<=src.size,'PSD RLE row outside file');built++}if(built%stride===0)points[built/stride]=offset;
  let k=Math.floor(i/stride)*stride,at=points[k/stride];while(k<i){at=add(at,await tableRead(k++,signal))}const n=await tableRead(i,signal);ok(add(at,n)<=src.size,'PSD RLE row outside file');return [at,n]
 }
 if(compression===0)ok(add(p,expected)<=src.size,'Truncated PSD composite');if(compression===1)ok(tableEnd<=src.size,'Truncated PSD RLE index');
 let zip=null;
 async function row(c,y,signal){const i=c*height+y;
  if(compression===0)return range(src,p+i*rowBytes,rowBytes,signal);
  if(compression===1){const [at,n]=await rowLocation(i,signal);const b=await store.get('r'+i,rowBytes,()=>packFast(src,at,n,rowBytes,signal),signal);return range(b,0,rowBytes,signal)}
  zip??=await store.get('zip',expected,()=>inflate(src,p,src.size-p,signal),signal);const b=await range(zip,i*rowBytes,rowBytes,signal);if(compression===2)return b;
  const a=b.slice(),v=dv(a);if(depth===8){for(let k=1;k<a.length;k++)a[k]+=a[k-1]}else if(depth===16){for(let k=2;k<a.length;k+=2)v.setUint16(k,(v.getUint16(k)+v.getUint16(k-2))&65535)}else if(depth===32){for(let k=1;k<a.length;k++)a[k]+=a[k-1];const out=new Uint8Array(a.length);for(let k=0;k<width;k++)for(let j=0;j<4;j++)out[k*4+j]=a[j*width+k];return out}else throw Error('ZIP prediction with bitmap PSD unsupported');return a
 }
 const useAlpha=alpha&&channels>baseChannels;const warnings=[];const transform=icc&&mode===3&&icc.size<=SMALL?rgbProfile(await range(src,icc.offset,icc.size,life)):null;if(icc&&!transform)warnings.push('Embedded ICC profile not applied (unsupported ICC type)');if(mode===4)warnings.push('CMYK preview uses approximate conversion');
 async function rowSamples(y,xs,out,signal){const a=[];for(let c=0;c<baseChannels+(useAlpha?1:0);c++)a.push(dv(await row(c,y,signal)));const value=(c,x)=>depth===1?((a[c].getUint8(x>>3)>>(7-(x&7)))&1)*255:readSample(a[c],x*bytes,depth,false,depth===32?3:1);
  for(let i=0;i<xs.length;i++){const x=xs[i],q=i*4;let r=value(0,x),gg=r,b=r;if(mode===0)r=gg=b=255-r;else if(mode===2){const ix=r;r=palette[ix];gg=palette[256+ix];b=palette[512+ix]}else if(mode===3){gg=value(1,x);b=value(2,x)}else if(mode===4){const k=value(3,x)/255;r*=k;gg=value(1,x)*k;b=value(2,x)*k}out[q]=byte(r);out[q+1]=byte(gg);out[q+2]=byte(b);out[q+3]=useAlpha?byte(value(baseChannels,x)):255}
 }
 return {width,height,format:psb?'PSB':'PSD',compression,warnings,thumbnail:validThumbnail(thumbnail,width,height),colorManaged:!!transform,render:renderer(width,height,rowSamples,transform),close:()=>store.close(),stats:()=>store.stats()};
}
async function openTIFF(file,life){await rasterWasm();const src=source(file,life),h=dv(await src.read(0,Math.min(16,file.size))),le=h.getUint16(0)===0x4949;ok(le||h.getUint16(0)===0x4d4d,'Invalid TIFF byte order');const magic=h.getUint16(2,le),big=magic===43;ok(big||magic===42,'Invalid TIFF magic');if(big)ok(h.getUint16(4,le)===8&&h.getUint16(6,le)===0,'Invalid BigTIFF offsets');
 const offset=(v,p)=>big?safe(v.getBigUint64(p,le)):v.getUint32(p,le),head=big?8:2,es=big?20:12,inline=big?8:4,types={1:1,3:2,4:4,7:1,16:8,18:8};let pos=offset(h,big?8:4);
 // Store only tags needed by this decoder, even if the IFD contains huge private metadata.
 const needed=new Set([256,257,258,259,262,266,273,274,277,278,279,284,317,320,322,323,324,325,338,339,34377,34675]),tags=new Map(),tableCache=new Map();
 const countView=dv(await src.read(pos,head)),n=big?safe(countView.getBigUint64(0,le)):countView.getUint16(0,le);ok(n<=1000000&&add(add(pos,head),mul(n,es))<=src.size,'Invalid TIFF IFD');
 for(let i=0;i<n;){const k=Math.min(n-i,Math.floor(BLOCK/es)),b=await src.read(pos+head+i*es,k*es),v=dv(b);for(let j=0;j<k;j++){const p=j*es,tag=v.getUint16(p,le),type=v.getUint16(p+2,le),len=types[type];if(!needed.has(tag)||!len)continue;const count=big?safe(v.getBigUint64(p+4,le)):v.getUint32(p+4,le),size=mul(count,len),a=p+(big?12:8);tags.set(tag,{type,len,count,bytes:size,inline:size<=inline?b.slice(a,a+inline):null,offset:size>inline?offset(v,a):0})}i+=k}
 async function val(tag,i=0,def,signal){const a=tags.get(tag);if(!a)return def;ok(i>=0&&i<a.count,'TIFF tag index');let b,p=i*a.len;if(a.inline)b=a.inline;else{const base=Math.floor(p/BLOCK)*BLOCK,key=tag+':'+base;b=tableCache.get(key);if(!b){b=await src.read(a.offset+base,Math.min(BLOCK,a.bytes-base),signal);tableCache.set(key,b);if(tableCache.size>16)tableCache.delete(tableCache.keys().next().value)}p-=base}const v=dv(b);return a.len===1?v.getUint8(p):a.len===2?v.getUint16(p,le):a.len===4?v.getUint32(p,le):safe(v.getBigUint64(p,le))}
 const width=await val(256),height=await val(257),channels=await val(277,0,1),photo=await val(262,0,1),compression=await val(259,0,1),planar=await val(284,0,1),orient=await val(274,0,1),pred=await val(317,0,1),bits=await val(258,0,1),format=await val(339,0,1),fill=await val(266,0,1),baseChannels=({0:1,1:1,2:3,3:1,5:4})[photo];
 ok(integer(width)&&integer(height)&&width>0&&height>0&&width<=2147483647&&height<=2147483647&&baseChannels&&channels>=baseChannels&&channels<=16&&[1,2].includes(planar)&&[1,2,3,4].includes(orient)&&[1,5,8,32946,32773].includes(compression)&&[1,2,4,8,16,32].includes(bits)&&[1,2,3].includes(format)&&(format!==3||bits===32)&&[1,2].includes(pred)&&[1,2].includes(fill),'Unsupported TIFF raster layout (compression, orientation or samples)');
 ok((bits>=8||channels===1||planar===2)&&(pred===1||(bits>=8&&format!==3))&&(photo!==3||bits<=16),'Unsupported packed/predicted TIFF layout');
 for(const tag of [258,339]){const a=tags.get(tag);if(a){ok(a.count<=channels,'Invalid TIFF sample tags');for(let i=0;i<a.count;i++)ok(await val(tag,i)===(tag===258?bits:format),'Mixed TIFF sample formats unsupported')}}
 const tiled=tags.has(324),tw=tiled?await val(322):width,th=tiled?await val(323):Math.min(height,await val(278,0,height)),across=Math.ceil(width/tw),down=Math.ceil(height/th),perPlane=mul(across,down),offsetTag=tiled?324:273,countTag=tiled?325:279,blockChannels=planar===2?1:channels;
 ok(integer(tw)&&integer(th)&&tw>0&&th>0&&tags.has(offsetTag)&&tags.has(countTag),'Invalid TIFF tile/strip metadata');const expectedBlocks=mul(perPlane,planar===2?channels:1);ok(tags.get(offsetTag).count>=expectedBlocks&&tags.get(countTag).count>=expectedBlocks,'Truncated TIFF strip table');
 const rowBytes=Math.ceil(mul(mul(tw,blockChannels),bits)/8),alphaType=await val(338,0,0),useAlpha=channels>baseChannels&&[1,2].includes(alphaType),warnings=[];const icc=tags.get(34675);let transform=null,thumbnail=null;if(icc&&photo===2&&icc.bytes<=SMALL){transform=rgbProfile(icc.inline?icc.inline.subarray(0,icc.bytes):await range(src,icc.offset,icc.bytes,life))}if(icc&&!transform)warnings.push('Embedded ICC profile not applied (unsupported ICC type)');const resources=tags.get(34377);if(resources&&!resources.inline){try{({thumbnail}=await photoshopResources(src,resources.offset,resources.bytes,life))}catch(e){life?.throwIfAborted()}}if(photo===5)warnings.push('CMYK preview uses approximate conversion');
 const store=storage(life);let palette=null;if(photo===3){const n=2**bits;palette=new Uint8Array(n*3);for(let i=0;i<palette.length;i++)palette[i]=Math.round(await val(320,i)/257)}
 async function block(idx,ty,signal){const p=await val(offsetTag,idx,undefined,signal),n=await val(countTag,idx,undefined,signal),rows=tiled?th:Math.min(th,height-ty*th),expected=mul(rowBytes,rows);ok(integer(p)&&integer(n)&&add(p,n)<=src.size,'TIFF block outside file');
  if(compression===1&&pred===1){ok(n>=expected,'Truncated raw TIFF block');return {size:expected,read:(o,k,s)=>{ok(add(o,k)<=expected,'Raw TIFF range');return src.read(p+o,k,s)}}}
  return store.get('t'+idx,expected,()=>{if(compression===5&&n<=512*1024&&expected<=512*1024&&(pred===1||bits===8)&&getLzwKernel())return lzwFast(src,p,n,expected,pred===2?rowBytes:0,blockChannels,signal);const slow=()=>{let it=compression===1?(async function*(){for(let i=0;i<expected;i+=BLOCK)yield await src.read(p+i,Math.min(BLOCK,expected-i),signal)})():compression===5?unpack(src,p,n,'lzw',signal):compression===32773?unpack(src,p,n,'pack',signal):inflate(src,p,n,signal);if(pred===2)it=predictor(it,bits/8,blockChannels,rowBytes,le,signal);return it};if(RK&&n<=512*1024&&expected<=512*1024&&(compression===8||compression===32946||compression===32773)&&(pred===1||pred===2))return tiffFast(src,p,n,expected,compression,pred,bits,blockChannels,rowBytes,le,signal,slow);return slow()},signal)
 }
 // One bounded sample row at a time. Each tile is visited once per row in source order.
 async function rowSamples(y,xs,out,signal){const flip=orient===2||orient===3,yy=orient===3||orient===4?height-1-y:y;let xx=xs;if(flip){xx=new Int32Array(xs.length);for(let i=0;i<xs.length;i++)xx[i]=width-1-xs[xs.length-1-i]}
  const values=new Float32Array(xx.length*(baseChannels+(useAlpha?1:0))),want=baseChannels+(useAlpha?1:0),ty=Math.floor(yy/th),localY=yy-ty*th;
  for(let i=0;i<xx.length;){const tx=Math.floor(xx[i]/tw),tileX=tx*tw;let j=i+1;while(j<xx.length&&xx[j]<tileX+tw)j++;const local=xx.subarray(i,j),idx=ty*across+tx;
   for(let plane=0;plane<(planar===2?want:1);plane++){
    const b=await block(idx+plane*perPlane,ty,signal);const pixBytes=bits>=8?bits/8*blockChannels:1;
    await windows(local,pixBytes,async(a,z,start,last)=>{const bit=(start-tileX)*bits*blockChannels,end=(last-tileX+1)*bits*blockChannels,from=Math.floor(bit/8),len=Math.ceil(end/8)-from,raw=await b.read(localY*rowBytes+from,len,signal),v=dv(raw);
     for(let k=a;k<z;k++){const rel=(local[k]-tileX)*bits*blockChannels-from*8;for(let c=0;c<(planar===2?1:want);c++){let q=rel+c*bits,value;if(bits<8){const shift=fill===2?(q&7):8-bits-(q&7),sample=(raw[q>>3]>>shift)&((1<<bits)-1);value=photo===3?sample:sample*255/((1<<bits)-1)}else value=photo===3?(bits===8?v.getUint8(q/8):v.getUint16(q/8,le)):readSample(v,q/8,bits,le,format);values[(i+k)*want+(planar===2?plane:c)]=value}}
    });
   }i=j;
  }
  for(let i=0;i<xx.length;i++){const p=i*want,q=(flip?xx.length-1-i:i)*4,a=useAlpha?byte(values[p+baseChannels]):255;let r=values[p],gg=r,b=r;if(photo===0)r=gg=b=255-r;else if(photo===2){gg=values[p+1];b=values[p+2]}else if(photo===3){const ix=r,n=palette.length/3;r=palette[ix];gg=palette[n+ix];b=palette[n*2+ix]}else if(photo===5){const k=1-values[p+3]/255;r=(255-r)*k;gg=(255-values[p+1])*k;b=(255-values[p+2])*k}if(alphaType===1&&a){r=r*255/a;gg=gg*255/a;b=b*255/a}out[q]=byte(r);out[q+1]=byte(gg);out[q+2]=byte(b);out[q+3]=a}
 }
 // Accurate, bounded box reduction for ordinary contiguous 8-bit RGB strips.
 // For extreme zoom-outs retain sparse sampling (a 1 TB image must not be fully decoded).
 const sampled=renderer(width,height,rowSamples,transform);
 async function render(rect,signal){
  const {x,y,w,h,cols,rows,quality='final',colorSpace='raw'}=rect;
  if(tiled||planar!==1||orient!==1||photo!==2||bits!==8||format!==1||channels!==3||quality==='preview'||![x,y,w,h].every(Number.isFinite)||!Number.isSafeInteger(cols)||!Number.isSafeInteger(rows)||cols<1||rows<1||cols*rows>MiB||w/cols<2||h/rows<2||w/cols>32||h/rows>32||Math.min(w,width)*Math.min(h,height)>40*MiB)return sampled(rect,signal);
  const dy=h/rows,left=Math.max(0,Math.floor(x)),right=Math.min(width,Math.ceil(x+w));
  if(right<=left||(right-left)*3>BLOCK)return sampled(rect,signal);
  const out=new Uint8ClampedArray(cols*rows*4),box=boxReducer(width,x,w,cols,3,RK);let prevY=-1;
  async function horizontal(iy){if(iy===prevY)return;const ty=Math.floor(iy/th),b=await block(ty,ty,signal);let raw=await b.read((iy-ty*th)*rowBytes+left*3,(right-left)*3,signal);
   if(transform&&colorSpace==='srgb'){raw=raw.slice();transform(raw,3)}
   box.line(raw);prevY=iy;
  }
  for(let j=0;j<rows;j++){signal?.throwIfAborted();const a=Math.max(0,y+j*dy),b=Math.min(height,y+(j+1)*dy);if(b<=a)continue;box.clear();for(let iy=Math.floor(a);iy<Math.ceil(b);iy++){await horizontal(iy);box.add(Math.min(b,iy+1)-Math.max(a,iy))}
   box.put(out,j*cols*4,b-a,dy,false);
  }return out;
 }
 return {width,height,big,format:big?'BigTIFF':'TIFF',tiled,compression,warnings,thumbnail:validThumbnail(thumbnail,width,height,orient),colorManaged:!!transform,render,close:()=>store.close(),stats:()=>({...store.stats(),wasmBlocks:fastHits})};
}
g.HMPRasterRegion={openPSD,openTIFF,boxReducer};g.HMPViewportTIFF={open:openTIFF};g.hmpPsd={open:openPSD};
})(globalThis);
