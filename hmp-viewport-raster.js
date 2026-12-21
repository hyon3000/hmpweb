/* Random-access BMP and streaming non-interlaced PNG. No whole-file/pixel allocation. */
(function(g){'use strict';
const READ=1024**2,ROW=32*1024**2,MAX_PIXELS=1024**2;
async function bytes(f,off,n,signal){signal?.throwIfAborted();if(!Number.isSafeInteger(off)||off<0||n<0||n>READ||off+n>f.size)throw Error('Invalid raster range');const a=new Uint8Array(await f.slice(off,off+n).arrayBuffer());signal?.throwIfAborted();if(a.length!==n)throw Error('Short read');return a;}
const dv=a=>new DataView(a.buffer,a.byteOffset,a.byteLength);
function viewport(r){if(!Number.isInteger(r.cols)||!Number.isInteger(r.rows)||r.cols<1||r.rows<1||r.cols*r.rows>MAX_PIXELS||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0)throw Error('Invalid viewport');}
function samples(r,w,h){const x=Array.from({length:r.cols},(_,i)=>Math.floor(r.x+(i+.5)*r.w/r.cols)),y=new Map();for(let j=0;j<r.rows;j++){const z=Math.floor(r.y+(j+.5)*r.h/r.rows);if(z>=0&&z<h){if(!y.has(z))y.set(z,[]);y.get(z).push(j);}}return {x,y};}
async function bmp(file,signal){
 const fileHead=dv(await bytes(file,0,14,signal)),off=fileHead.getUint32(10,true),fileSize=fileHead.getUint32(2,true);
 const hs=dv(await bytes(file,14,4,signal)).getUint32(0,true);
 if(![12,40,52,56,108,124].includes(hs))throw Error('Unsupported BMP DIB header');
 const a=dv(await bytes(file,14,hs,signal)),core=hs===12,w=core?a.getUint16(4,true):a.getInt32(4,true),hh=core?a.getUint16(6,true):a.getInt32(8,true),h=Math.abs(hh);
 const bits=a.getUint16(core?10:14,true),compression=core?0:a.getUint32(16,true),stride=Math.ceil(w*bits/32)*4;
 const rle=compression===1||compression===2;
 if(w<=0||h<=0||a.getUint16(core?8:12,true)!==1||![1,4,8,16,24,32].includes(bits)||![0,1,2,3,6].includes(compression)||rle&&(hh<0||core||bits!==(compression===1?8:4))||!rle&&compression&&![16,32].includes(bits)||!rle&&(!Number.isSafeInteger(off+stride*h)||off+stride*h>file.size)||fileSize!==file.size||off<14+hs)throw Error('Unsupported or invalid BMP layout');
 let tableAt=14+hs,palette=null,masks=null;
 if(bits===16||bits===32){
  masks=bits===16?[0x7c00,0x03e0,0x001f,0]:[0x00ff0000,0x0000ff00,0x000000ff,0];
  if(compression){
   const count=compression===6?4:3;
   if(hs===40){const v=dv(await bytes(file,tableAt,count*4,signal));masks=[0,1,2,3].map(i=>i<count?v.getUint32(i*4,true):0);tableAt+=count*4;}
   else{if(hs<52||count===4&&hs<56)throw Error('Missing BMP bitfields');masks=[0,1,2,3].map(i=>i===3&&hs<56?0:a.getUint32(40+i*4,true));}
   let used=0;for(let i=0;i<4;i++){const mask=masks[i]>>>0;if(!mask){if(i<3||compression===6)throw Error('Empty BMP mask');continue;}const b=BigInt(mask),lo=b&-b,v=b/lo;if((v&(v+1n))!==0n||b>=1n<<BigInt(bits)||(used&mask)!==0)throw Error('Invalid BMP masks');used|=mask;}
  }
 }
 if(bits<=8){const n=(!core&&a.getUint32(32,true))||2**bits,entry=core?3:4;if(n>2**bits||tableAt+n*entry>off)throw Error('Invalid BMP palette');const raw=await bytes(file,tableAt,n*entry,signal);palette=Array.from({length:n},(_,i)=>[raw[i*entry+2],raw[i*entry+1],raw[i*entry],255]);}
 if(tableAt>off)throw Error('Invalid BMP pixel offset');
 if(rle){
  const imageSize=a.getUint32(20,true),end=imageSize?off+imageSize:file.size;
  if(off>=end||end>file.size)throw Error('Invalid BMP RLE size');
  return {width:w,height:h,kind:'bmp-rle',async close(){},async render(r,abort){
   viewport(r);const {x,y}=samples(r,w,h),out=new Uint8ClampedArray(r.cols*r.rows*4);
   // Skipped pixels use palette index zero; only requested pixels are stored.
   for(const js of y.values())for(const j of js)for(let i=0;i<x.length;i++)if(x[i]>=0&&x[i]<w)out.set(palette[0],(j*r.cols+i)*4);
   let pos=off,buf=null,base=-1,xx=0,yy=0,ended=false;
   async function next(){if(pos>=end)throw Error('Truncated BMP RLE stream');if(!buf||pos>=base+buf.length){base=pos;buf=await bytes(file,pos,Math.min(65536,end-pos),abort);}return buf[pos++-base];}
   function draw(n,lookup){
    if(yy>=h||xx+n>w)throw Error('BMP RLE run outside image');
    const js=y.get(h-1-yy);
    if(js)for(let i=0;i<x.length;i++)if(x[i]>=xx&&x[i]<xx+n){const rgba=palette[lookup(x[i]-xx)];if(!rgba)throw Error('BMP RLE palette index');for(const j of js)out.set(rgba,(j*r.cols+i)*4);}
    xx+=n;
   }
   while(pos<end){abort?.throwIfAborted();const n=await next(),v=await next();
    if(n){if(bits===8){if(!palette[v])throw Error('BMP RLE palette index');}else if(!palette[v>>4]||n>1&&!palette[v&15])throw Error('BMP RLE palette index');draw(n,i=>bits===8?v:i%2?v&15:v>>4);continue;}
    if(v===0){xx=0;yy++;if(yy>h)throw Error('BMP RLE too many rows');continue;}
    if(v===1){ended=true;break;}
    if(v===2){xx+=await next();yy+=await next();if(xx>w||yy>=h)throw Error('BMP RLE invalid delta');continue;}
    const len=bits===8?v:Math.ceil(v/2),literal=new Uint8Array(len);
    for(let i=0;i<len;i++)literal[i]=await next();if(len%2)await next();
    const lookup=i=>bits===8?literal[i]:i%2?literal[i>>1]&15:literal[i>>1]>>4;
    for(let i=0;i<v;i++)if(!palette[lookup(i)])throw Error('BMP RLE palette index');draw(v,lookup);
   }
   if(!ended)throw Error('BMP RLE missing end marker');return out;
  }};
 }
 const shifts=masks?.map(m=>m?31-Math.clz32((m&-m)>>>0):0);
 function field(v,i){const m=masks[i];return m?Math.round(((v&m)>>>shifts[i])*255/(m>>>shifts[i])):255;}
 return {width:w,height:h,kind:'bmp',async close(){},async render(r,abort){
  viewport(r);const {x,y}=samples(r,w,h),out=new Uint8ClampedArray(r.cols*r.rows*4);
  for(const [yy,js] of y){let cache=null,base=-1;const row=off+(hh>0?h-1-yy:yy)*stride;
   for(let i=0;i<x.length;i++){abort?.throwIfAborted();const xx=x[i];if(xx<0||xx>=w)continue;const p=Math.floor(xx*bits/8),n=Math.max(1,bits/8);
    if(!cache||p<base||p+n>base+cache.length){base=Math.floor(p/65536)*65536;cache=await bytes(file,row+base,Math.min(stride-base,65536+n),abort);}
    const k=p-base;let rgba;
    if(bits<=8){const idx=(cache[k]>>(8-bits-(xx*bits)%8))&((1<<bits)-1);rgba=palette[idx];if(!rgba)throw Error('BMP palette index out of range');}
    else if(bits===24)rgba=[cache[k+2],cache[k+1],cache[k],255];
    else{const v=bits===16?dv(cache).getUint16(k,true):dv(cache).getUint32(k,true);rgba=[field(v,0),field(v,1),field(v,2),masks[3]?field(v,3):255];}
    for(const j of js)out.set(rgba,(j*r.cols+i)*4);
   }
  }return out;
 }};
}
const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crcUpdate(c,a){for(let i=0;i<a.length;i++)c=crcTable[(c^a[i])&255]^(c>>>8);return c>>>0;} // indexed loop: about 4-7x faster than for-of on a Uint8Array (node/V8: 97-188 -> 700 MB/s)
async function png(file,signal,{diskBytes=2*1024**3}={}){
 const h0=await bytes(file,0,33,signal),h=dv(h0),w=h.getUint32(16),height=h.getUint32(20),depth=h0[24],type=h0[25],interlace=h0[28];
 const channels=({0:1,2:3,3:1,4:2,6:4})[type],allowed=({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]})[type];
 const stride=Math.ceil(w*channels*depth/8),bpp=Math.max(1,Math.ceil(channels*depth/8));
 if(h.getUint32(8)!==13||String.fromCharCode(...h0.subarray(12,16))!=='IHDR'||!w||!height||w>0x7fffffff||height>0x7fffffff||!allowed?.includes(depth)||h0[26]||h0[27]||interlace>1)throw Error('Invalid PNG IHDR');
 if(stride>ROW)throw Error('Unsupported PNG row exceeds 32 MiB');
 if(((crcUpdate(0xffffffff,h0.subarray(12,29))^0xffffffff)>>>0)!==h.getUint32(29))throw Error('PNG IHDR CRC mismatch');
 let palette=null,trans=null,firstIDAT=0;
 async function chunkHeader(p,abort){
  const a=await bytes(file,p,8,abort),n=dv(a).getUint32(0),tag=String.fromCharCode(...a.subarray(4)),at=p+8;
  if(n>0x7fffffff||at+n+4>file.size||!/^[A-Za-z]{4}$/.test(tag)||tag[2]!==tag[2].toUpperCase())throw Error('Invalid PNG chunk');
  return {a,n,tag,at,next:at+n+4};
 }
 async function* payload(c,abort){
  let crc=crcUpdate(0xffffffff,c.a.subarray(4));
  for(let o=0;o<c.n;o+=READ){const a=await bytes(file,c.at+o,Math.min(READ,c.n-o),abort);crc=crcUpdate(crc,a);yield a;}
  const expected=dv(await bytes(file,c.at+c.n,4,abort)).getUint32(0);
  if(((crc^0xffffffff)>>>0)!==expected)throw Error('PNG '+c.tag+' CRC mismatch');
 }
 // Pre-IDAT chunks: process palette/transparency and validate CRC in bounded reads.
 for(let p=33;p<file.size;){
  const c=await chunkHeader(p,signal);p=c.next;
  if(c.tag==='IDAT'){firstIDAT=c.at-8;break;}
  if(['IHDR','IEND'].includes(c.tag)||c.tag[0]===c.tag[0].toUpperCase()&&c.tag!=='PLTE')throw Error('Unexpected PNG critical chunk');
  if(c.tag==='PLTE'){
   if(palette||trans||type===0||type===4||!c.n||c.n%3||c.n>768||(type===3&&c.n/3>2**depth))throw Error('Invalid PNG palette');
   for await(const a of payload(c,signal))palette=a;
  }else if(c.tag==='tRNS'){
   if(trans||![0,2,3].includes(type)||type===0&&c.n!==2||type===2&&c.n!==6||type===3&&(!palette||!c.n||c.n>palette.length/3))throw Error('Invalid PNG transparency');
   for await(const a of payload(c,signal))trans=a;
   if(type!==3){const v=dv(trans);for(let i=0;i<trans.length;i+=2)if(v.getUint16(i)>=2**depth)throw Error('Invalid PNG transparent sample');}
  }else{for await(const a of payload(c,signal)){}}
 }
 if(!firstIDAT||type===3&&!palette)throw Error('Missing PNG IDAT or palette');
 let disk=null,closed=false,stored=0,writer=null,queue=Promise.resolve(),validated=false;
 if(!interlace&&Number.isSafeInteger(stride*height)&&stride*height<=diskBytes&&g.navigator?.storage?.getDirectory)try{
  const root=await navigator.storage.getDirectory(),name='hmp-png-'+crypto.randomUUID(),dir=await root.getDirectoryHandle(name,{create:true}),handle=await dir.getFileHandle('rows',{create:true});disk={root,name,handle};
 }catch{}
 async function* idat(abort){
  let p=firstIDAT,after=false,ended=false;
  while(p<file.size){const c=await chunkHeader(p,abort);p=c.next;
   if(c.tag==='IDAT'){if(after)throw Error('Non-consecutive PNG IDAT');yield* payload(c,abort);}
   else{after=true;if(['IHDR','PLTE','tRNS'].includes(c.tag)||c.tag[0]===c.tag[0].toUpperCase()&&c.tag!=='IEND')throw Error('Unexpected PNG chunk after IDAT');
    if(c.tag==='IEND'&&c.n)throw Error('Invalid PNG IEND');
    for await(const a of payload(c,abort)){}
    if(c.tag==='IEND'){ended=true;break;}
   }
  }
  if(!ended||p!==file.size)throw Error('Missing IEND or trailing PNG data');
 }
 const passes=interlace?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]];
 async function scan(abort,consume){
  const it=idat(abort),stream=new ReadableStream({async pull(c){try{const n=await it.next();n.done?c.close():c.enqueue(n.value);}catch(e){c.error(e);}},cancel(){return it.return();}});
  const reader=stream.pipeThrough(new DecompressionStream('deflate')).getReader();let packet=new Uint8Array(0),at=0;
  async function fill(a){let o=0;while(o<a.length){abort?.throwIfAborted();signal?.throwIfAborted();if(at===packet.length){const n=await reader.read();if(n.done)throw Error('Truncated PNG rows');packet=n.value;at=0;}const n=Math.min(a.length-o,packet.length-at);a.set(packet.subarray(at,at+n),o);at+=n;o+=n;}}
  try{
   for(const [sx,sy,dx,dy] of passes){
    const pw=Math.max(0,Math.ceil((w-sx)/dx)),ph=Math.max(0,Math.ceil((height-sy)/dy));if(!pw||!ph)continue;
    const rowBytes=Math.ceil(pw*channels*depth/8);let prev=new Uint8Array(rowBytes),buf=new Uint8Array(rowBytes+1);
    for(let i=0;i<ph;i++){
     await fill(buf);const filter=buf[0],row=buf.subarray(1);if(filter>4)throw Error('Invalid PNG filter');
     for(let j=0;j<rowBytes;j++){const a=j>=bpp?row[j-bpp]:0,b=prev[j],c=j>=bpp?prev[j-bpp]:0;row[j]=(row[j]+(filter===1?a:filter===2?b:filter===3?(a+b)>>1:filter===4?paeth(a,b,c):0))&255;}
     if(type===3)for(let x=0;x<pw;x++)if(getSample(row,x)>=palette.length/3)throw Error('PNG palette index out of range');
     if(await consume(sy+i*dy,row,sx,dx)===false)return false;
     prev.set(row);
    }
   }
   if(at!==packet.length)throw Error('Excess PNG image data');
   for(;;){const n=await reader.read();if(n.done)break;if(n.value.length)throw Error('Excess PNG image data');}
   validated=true;return true;
  }finally{await reader.cancel().catch(()=>{});}
 }
 function getSample(row,i){if(depth===8)return row[i];if(depth===16)return row[2*i]*256+row[2*i+1];const bit=i*depth;return (row[Math.floor(bit/8)]>>(8-depth-bit%8))&((1<<depth)-1);}
 const scale=z=>Math.round(z*255/(2**depth-1));
 const tv=trans&&type!==3?dv(trans):null;
 function rgba(row,x){
  const i=x*channels,a=getSample(row,i);
  if(type===3){if(a>=palette.length/3)throw Error('PNG palette index out of range');return [palette[3*a],palette[3*a+1],palette[3*a+2],trans?.[a]??255];}
  if(type===0||type===4){const z=scale(a);return [z,z,z,type===4?scale(getSample(row,i+1)):tv&&a===tv.getUint16(0)?0:255];}
  const b=getSample(row,i+1),c=getSample(row,i+2);
  return [scale(a),scale(b),scale(c),type===6?scale(getSample(row,i+3)):tv&&a===tv.getUint16(0)&&b===tv.getUint16(2)&&c===tv.getUint16(4)?0:255];
 }
 async function render(r,abort){
  viewport(r);if(closed)throw Error('Closed raster');const {x,y}=samples(r,w,height),out=new Uint8ClampedArray(r.cols*r.rows*4);if(!y.size)return out;
  function put(yy,row,sx=0,dx=1){const js=y.get(yy);if(!js)return;for(let i=0;i<x.length;i++){const xx=x[i];if(xx<0||xx>=w||xx<sx||(xx-sx)%dx)continue;const pix=rgba(row,(xx-sx)/dx);for(const j of js)out.set(pix,(j*r.cols+i)*4);}}
  if(disk&&stored===height){const f=await disk.handle.getFile();for(const yy of y.keys()){const row=new Uint8Array(stride);for(let o=0;o<stride;o+=READ)row.set(await bytes(f,yy*stride+o,Math.min(READ,stride-o),abort),o);put(yy,row);}return out;}
  const last=Math.max(...y.keys());let cache=false;
  if(disk)try{writer=await disk.handle.createWritable();cache=true;stored=0;}catch{}
  try{
   await scan(abort,async(yy,row,sx,dx)=>{put(yy,row,sx,dx);if(cache)try{await writer.write(row);stored++;}catch{try{await writer.abort();}catch{}writer=null;cache=false;stored=0;}if(r.onProgress&&!interlace&&yy%Math.max(1,Math.floor(height/100))===0)r.onProgress(out,yy/height);return !!interlace||cache||yy<last||last===height-1;});
   if(cache){await writer.close();writer=null;}
  }catch(e){try{await writer?.abort();}catch{}writer=null;stored=0;throw e;}
  return out;
 }
 return {width:w,height,kind:'png',get validated(){return validated;},render(r,abort){const p=queue.then(()=>render(r,abort));queue=p.catch(()=>{});return p;},validate(abort){const p=queue.then(()=>scan(abort,()=>true));queue=p.catch(()=>{});return p;},async close(){closed=true;await queue;try{await writer?.abort();}catch{}if(disk)try{await disk.root.removeEntry(disk.name,{recursive:true});}catch{}}};
}
async function open(file,signal,opts){const a=await bytes(file,0,Math.min(8,file.size),signal);if(a[0]===66&&a[1]===77)return bmp(file,signal);if([137,80,78,71,13,10,26,10].every((x,i)=>x===a[i]))return png(file,signal,opts);throw Error('No incremental decoder for this image format');}
g.HMPViewportRaster={open};
})(globalThis);
