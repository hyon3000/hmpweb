/* HMP bounded PCM reader: RIFF/RF64/BW64, PCM and IEEE float. */
(function(g){
'use strict';
const MAX_READ=4*1024*1024, WINDOW=600, HOP=300;
const str=(v,p,n)=>String.fromCharCode(...new Uint8Array(v.buffer,v.byteOffset+p,n));
const safe=n=>{if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Offset exceeds browser safe integer range');return Number(n)};
async function read(file,p,n,signal){
 signal?.throwIfAborted(); if(!Number.isSafeInteger(p)||!Number.isSafeInteger(n)||p<0||n<0||p+n>file.size||n>MAX_READ)throw Error('Invalid bounded read');
 const b=await file.slice(p,p+n).arrayBuffer();signal?.throwIfAborted();if(b.byteLength!==n)throw Error('Incomplete read');return new DataView(b);
}
async function openCAF(file,signal){
 const h=await read(file,0,8,signal);
 if(str(h,0,4)!=='caff'||h.getUint16(4)!==1||h.getUint16(6)!==0)throw Error('Invalid CAF header');
 let at=8,fmt,data;
 while(at+12<=file.size){
  const c=await read(file,at,12,signal),id=str(c,0,4),raw=c.getBigInt64(4),pos=at+12;
  if(raw<0n&&(raw!==-1n||id!=='data'))throw Error('Invalid CAF chunk length');
  const n=raw===-1n?file.size-pos:safe(raw);
  if(pos+n>file.size)throw Error('Truncated CAF chunk');
  if(at===8&&id!=='desc')throw Error('CAF desc must be first');
  if(id==='desc'){
   if(fmt||n!==32)throw Error('Invalid CAF desc');
   const d=await read(file,pos,32,signal),rate=d.getFloat64(0),flags=d.getUint32(12),align=d.getUint32(16),channels=d.getUint32(24),valid=d.getUint32(28),tag=flags&1?3:1;
   if(str(d,8,4)!=='lpcm')throw Error('Unsupported CAF codec');
   if(flags&~3||d.getUint32(20)!==1||!Number.isFinite(rate)||rate<=0||!channels||!align||align%channels||align>MAX_READ)throw Error('Unsupported CAF LPCM description');
   const bits=align/channels*8;
   if(!(tag===3?[32,64]:[8,16,24,32]).includes(bits)||!valid||valid>bits||(tag===3&&valid!==bits))throw Error('Unsupported CAF sample layout');
   fmt={tag,rate,channels,align,bits,valid,littleEndian:!!(flags&2),unsigned8:false,kind:'CAF'};
  }
  if(id==='data'){
   if(data||n<4)throw Error('Invalid CAF data');
   data={offset:pos+4,bytes:n-4};
  }
  at=pos+n;
 }
 if(at!==file.size||!fmt||!data||data.bytes%fmt.align)throw Error('Incomplete CAF or partial frame');
 const frames=data.bytes/fmt.align;return {...fmt,...data,frames,duration:frames/fmt.rate};
}
function waveFmt(v,size,kind,le){
   let tag=v.getUint16(0,le),valid=v.getUint16(14,le),mask=0,extensible=tag===65534;
   const channels=v.getUint16(2,le),rate=v.getUint32(4,le),byteRate=v.getUint32(8,le),align=v.getUint16(12,le),bits=v.getUint16(14,le);
   if(size>=18&&18+v.getUint16(16,le)>size)throw Error('Truncated fmt extension');
   if(extensible){
    if(!le)throw Error("Unsupported RIFX extensible layout");
    if(size<40||v.getUint16(16,le)<22)throw Error('Invalid extensible format');
    valid=v.getUint16(18,le);mask=v.getUint32(20,le);tag=v.getUint32(24,le);
    const guid=[0,0,16,0,128,0,0,170,0,56,155,113];
    if(guid.some((x,i)=>v.getUint8(28+i)!==x))throw Error('Unknown WAVE subtype');
    if(mask&&mask.toString(2).replace(/0/g,'').length!==channels)throw Error('Invalid channel mask');
   }
   if(![1,3].includes(tag))throw Error('Unsupported WAVE codec');
   if(!channels||!rate||!align||align!==channels*bits/8||!(tag===1?[8,16,24,32]:[32,64]).includes(bits)||valid>bits||valid<1||(tag===3&&valid!==bits))throw Error('Unsupported PCM layout');
   if(rate*align>0xffffffff||byteRate!==rate*align)throw Error('Invalid WAVE average byte rate');
   return {tag,channels,rate,align,bits,valid,channelMask:mask,extensible,kind,littleEndian:le,unsigned8:true};
}
const W64_SUFFIX=[0xf3,0xac,0xd3,0x11,0x8c,0xd1,0,0xc0,0x4f,0x8e,0xdb,0x8a];
const W64_RIFF_SUFFIX=[0x2e,0x91,0xcf,0x11,0xa5,0xd6,0x28,0xdb,0x04,0xc1,0,0];
function guid(v,p,id,suffix=W64_SUFFIX){return str(v,p,4)===id&&suffix.every((x,i)=>v.getUint8(p+4+i)===x);}
async function openW64(file,signal){
 const h=await read(file,0,40,signal);
 if(!guid(h,0,'riff',W64_RIFF_SUFFIX)||!guid(h,24,'wave'))throw Error('Invalid Wave64 GUID');
 const limit=safe(h.getBigUint64(16,true));if(limit!==file.size||limit<40)throw Error('Wave64 size mismatch');
 let pos=40,fmt,data,fact;
 while(pos+24<=limit){
  const c=await read(file,pos,24,signal),size=safe(c.getBigUint64(16,true)),at=pos+24;
  if(size<24)throw Error('Invalid Wave64 chunk size');
  const n=size-24,end=pos+Math.ceil(size/8)*8;
  if(!Number.isSafeInteger(end)||end>limit)throw Error('Truncated Wave64 chunk');
  if(guid(c,0,'fmt ')){if(fmt||n<16||n===17)throw Error('Invalid Wave64 fmt');fmt=waveFmt(await read(file,at,Math.min(n,40),signal),n,'Wave64',true);}
  if(guid(c,0,'data')){if(!fmt||data)throw Error('Invalid Wave64 data order');data={offset:at,bytes:n};}
  // Wave64 fact contains a 64-bit sample count.
  if(guid(c,0,'fact')){if(n<8||fact!==undefined)throw Error('Invalid Wave64 fact');fact=(await read(file,at,8,signal)).getBigUint64(0,true);}
  pos=end;
 }
 if(pos!==limit||!fmt||!data||data.bytes%fmt.align)throw Error('Incomplete Wave64 or partial frame');
 const frames=data.bytes/fmt.align;if(fact!==undefined&&fact!==BigInt(frames))throw Error('Wave64 fact mismatch');
 return {...fmt,...data,frames,duration:frames/fmt.rate};
}
async function openAIFF(file,signal){
 const h=await read(file,0,12,signal),kind=str(h,8,4),aifc=kind==='AIFC',limit=h.getUint32(4)+8;
 if(!['AIFF','AIFC'].includes(kind)||limit!==file.size)throw Error('Invalid AIFF FORM');
 let pos=12,fmt,data,version=false;
 while(pos+8<=limit){
  const c=await read(file,pos,8,signal),id=str(c,0,4),n=c.getUint32(4),at=pos+8,end=at+n+n%2;
  if(end>limit)throw Error('Truncated AIFF chunk');
  if(id==='FVER'&&aifc){if(version||n!==4||(await read(file,at,4,signal)).getUint32(0)!==0xa2805140)throw Error('Invalid AIFC version');version=true;}
  if(id==='COMM'){
   if(fmt||n<(aifc?23:18))throw Error('Invalid AIFF COMM');
   const v=await read(file,at,Math.min(n,23),signal),channels=v.getUint16(0),frames=v.getUint32(2),valid=v.getUint16(6),exp=v.getUint16(8),mant=v.getBigUint64(10);
   const rate=Number(mant)*2**((exp&32767)-16383-63);
   if(exp&32768||!(mant>>63n)||!Number.isFinite(rate)||rate<=0||!channels)throw Error('Invalid AIFF rate or channels');
   const codec=aifc?str(v,18,4):'NONE',tag=['fl32','FL32','fl64','FL64'].includes(codec)?3:1;
   if(!['NONE','twos','sowt','fl32','FL32','fl64','FL64'].includes(codec))throw Error('Unsupported AIFF codec');
   if(aifc&&23+v.getUint8(22)>n)throw Error('Truncated AIFC compression name');
   const bits=tag===3?(codec.toLowerCase()==='fl64'?64:32):Math.ceil(valid/8)*8,align=channels*bits/8;
   if(!valid||tag===1&&valid>32||tag===3&&valid!==bits||align>MAX_READ)throw Error('Unsupported AIFF PCM layout');
   fmt={kind,tag,channels,frames,rate,valid,bits,align,littleEndian:codec==='sowt',unsigned8:false};
  }
  if(id==='SSND'){if(data||n<8)throw Error('Invalid AIFF SSND');const v=await read(file,at,8,signal),skip=v.getUint32(0);if(skip>n-8)throw Error('Invalid AIFF offset');data={offset:at+8+skip,available:n-8-skip};}
  pos=end;
 }
 if(pos!==limit||!fmt||aifc&&!version||!data&&fmt.frames)throw Error('Incomplete AIFF');
 const bytes=fmt.frames*fmt.align;if(!Number.isSafeInteger(bytes)||bytes>(data?.available||0))throw Error('AIFF sample count mismatch');
 return {...fmt,offset:data?.offset||limit,bytes,duration:fmt.frames/fmt.rate};
}
async function open(file,signal){
 const sig=await read(file,0,4,signal);if(str(sig,0,4)==='caff')return openCAF(file,signal);
 if(str(sig,0,4)==='riff')return openW64(file,signal);
 if(str(sig,0,4)==='FORM')return openAIFF(file,signal);
 const h=await read(file,0,12,signal),kind=str(h,0,4),extended=kind==='RF64'||kind==='BW64',le=kind!=='RIFX';
 if(!['RIFF','RIFX','RF64','BW64'].includes(kind)||str(h,8,4)!=='WAVE')throw Error('Unsupported WAVE container');
 let fmt,ds,offset=12,data,fact,limit=h.getUint32(4,le)+8;
 const sizes=new Map();
 if(extended){
  if(h.getUint32(4,true)!==0xffffffff)throw Error('Missing RF64/BW64 size sentinel');
  const c=await read(file,12,8,signal),n=c.getUint32(4,true);
  if(str(c,0,4)!=='ds64'||n<28)throw Error('Missing initial ds64');
  const d=await read(file,20,28,signal),count=d.getUint32(24,true);
  limit=safe(d.getBigUint64(0,true))+8;
  ds={bytes:safe(d.getBigUint64(8,true)),frames:d.getBigUint64(16,true)};
  if(28+12*count>n||20+n+n%2>limit||limit>file.size)throw Error('Invalid ds64 size');
  // Cap metadata memory separately from media payload. Unsupported huge tables fail explicitly.
  if(count>65536)throw Error('Unsupported ds64 table size');
  for(let i=0;i<count;i++){const x=await read(file,48+12*i,12,signal),key=str(x,0,4);if(!sizes.has(key))sizes.set(key,[]);sizes.get(key).push(safe(x.getBigUint64(4,true)));}
  offset=20+n+n%2;
 }
 if(!Number.isSafeInteger(limit)||limit<12||limit!==file.size)throw Error('RIFF length mismatch');
 while(offset+8<=limit){
  const ch=await read(file,offset,8,signal),id=str(ch,0,4),n=ch.getUint32(4,le),at=offset+8;
  let size=n;
  if(n===0xffffffff){
   if(!extended)throw Error('Invalid RIFF size sentinel');
   if(id==='data'&&!data)size=ds.bytes;
   else{const a=sizes.get(id);if(!a?.length)throw Error('Missing ds64 table entry');size=a.shift();}
  }
  const end=at+size+size%2;
  if(!Number.isSafeInteger(end)||end>limit)throw Error('Truncated WAVE chunk');
  if(id==='fmt '){
   if(fmt||size<16||size===17)throw Error('Invalid fmt');
   const v=await read(file,at,Math.min(size,40),signal);
   fmt=waveFmt(v,size,kind,le);
  }
  if(id==='fact'){if(size<4||fact!==undefined)throw Error('Invalid fact');fact=(await read(file,at,4,signal)).getUint32(0,le);}
  if(id==='data'){
   if(!fmt||data)throw Error('Invalid data order or duplicate data');
   if(extended&&(n!==0xffffffff||size!==ds.bytes))throw Error('RF64/BW64 data size mismatch');
   data={offset:at,bytes:size};
  }
  offset=end;
 }
 if(offset!==limit||!fmt||!data||data.bytes%fmt.align)throw Error('Incomplete WAVE or partial frame');
 const frames=data.bytes/fmt.align;
 if(kind==='RF64'&&ds.frames!==0n&&ds.frames!==BigInt(frames))throw Error('RF64 sample count mismatch');
 if(fact!==undefined&&fact!==0xffffffff&&fact!==frames)throw Error('WAVE fact sample count mismatch');
 return {...fmt,...data,frames,duration:frames/fmt.rate};
}
function sample(v,p,m){
 const le=m.littleEndian!==false;let x;
 if(m.tag===3)x=m.bits===32?v.getFloat32(p,le):v.getFloat64(p,le);
 else{
  let z;
  if(m.bits===8)z=m.unsigned8===false?v.getInt8(p):v.getUint8(p)-128;
  else if(m.bits===16)z=v.getInt16(p,le);
  else if(m.bits===24){const k=le?v.getUint8(p)|(v.getUint8(p+1)<<8)|(v.getUint8(p+2)<<16):v.getUint8(p+2)|(v.getUint8(p+1)<<8)|(v.getUint8(p)<<16);z=(k<<8)>>8;}
  else z=v.getInt32(p,le);
  const valid=m.valid||m.bits,pad=m.bits-valid;
  x=Math.floor(z/2**pad)/2**(valid-1);
 }
 return Number.isFinite(x)?x:0;
}
function outputSample(x,bits){x=Math.max(-1,Math.min(1,x));if(bits===16||bits===24){const n=2**(bits-1);return Math.max(-n,Math.min(n-1,Math.round(x*n)))/n;}return x;}
/* Downsampling uses weighted box integration, bounded memory; not a mastering-grade FIR.
   Upsampling uses linear interpolation. Output is Float32 for Web Audio. */
async function decodeJS(file,m,start,count,rate,channels,bits=32,signal){
 if(!Number.isSafeInteger(start)||start<0||!Number.isInteger(count)||count<0||count>Math.ceil(rate*2)||!Number.isInteger(rate)||rate<1||rate>384000||!Number.isInteger(channels)||channels<1||channels>64)throw Error('Invalid output block');
 const total=Math.ceil(m.duration*rate);count=Math.max(0,Math.min(count,total-start));
 const out=Array.from({length:channels},()=>new Float32Array(count));if(!count)return out;
 const ratio=m.rate/rate, bps=m.bits/8, mix=new Float64Array(channels);
 const framesPerRead=Math.max(1,Math.floor(MAX_READ/m.align));
 let view,base=-1,end=-1;
 async function load(i){base=Math.floor(i/framesPerRead)*framesPerRead;end=Math.min(m.frames,base+framesPerRead);view=await read(file,m.offset+base*m.align,(end-base)*m.align,signal);}
 function mixed(i,target){
  const p=(i-base)*m.align;
  if(m.channels===1&&channels>1){
   target.fill(0);target[0]=target[1]=sample(view,p,m);return;
  }
  if(channels===1&&m.channels>1){
   let total=0;for(let c=0;c<m.channels;c++)total+=sample(view,p+c*bps,m);
   target[0]=total/m.channels;return;
  }
  let extra=0;
  const extraChannels=Math.max(0,m.channels-channels),gain=1/(1+extraChannels*.5);
  for(let c=channels;c<m.channels;c++)extra+=sample(view,p+c*bps,m)*.5;
  for(let c=0;c<channels;c++)target[c]=((c<m.channels?sample(view,p+c*bps,m):0)+extra)*gain;
 }
 const sum=new Float64Array(channels),next=new Float64Array(channels);
 for(let o=0;o<count;o++){
  const a=(start+o)*ratio,b=Math.min(m.frames,(start+o+1)*ratio);
  if(ratio>=1){
   sum.fill(0);
   for(let i=Math.floor(a);i<Math.ceil(b)&&i<m.frames;i++){
    if(i<base||i>=end)await load(i);
    mixed(i,mix);const w=Math.max(0,Math.min(b,i+1)-Math.max(a,i));
    for(let c=0;c<channels;c++)sum[c]+=mix[c]*w;
   }
   for(let c=0;c<channels;c++)out[c][o]=outputSample(sum[c]/Math.max(1e-15,b-a),bits);
  }else{
   const i=Math.min(m.frames-1,Math.floor(a)),j=Math.min(m.frames-1,i+1);
   if(i<base||i>=end)await load(i);mixed(i,mix);
   if(j<base||j>=end)await load(j);mixed(j,next);
   for(let c=0;c<channels;c++)out[c][o]=outputSample(mix[c]+(next[c]-mix[c])*(a-i),bits);
  }
 }
 return out;
}

/* Embedded, offline WASM kernels; automatically prefer SIMD, then scalar.
   No global mutable WASM state is shared between simultaneous decode calls. */
const KERNELS={"scalar":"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","simd":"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AAAAIhIgEv3sAf0M////////73/////////vf/1L/U798AEhDyAQQQRqIQsgEUEQaiERIBBBAmoiDiEQIAsgCkwNAAsLIA/9IQAgD/0hAaAhDQsCQCAOIApODQACQCAFQQNGDQAgBkF4akEddyEKIA4gBGoiECADayERIAAgCCAQbGohEANAAkACQAJAAkACQAJAIAoOBAABAgMECyAQLQAAQYB/ardEAAAAAAAAgD+iIQkMBAsgEC4AALdEAAAAAAAAAD+iIQkMAwsgEEEBai0AAEEQdCAQLQAAQQh0ciAQQQJqLQAAQRh0crdEAAAAAAAAAD6iIQkMAgsgECgAALdEAAAAAAAAAD6iIQkMAQsgECkAALlEAAAAAAAAADyiIQkLIBAgCGohECANIAmgIQ0gEUEBaiIRDQAMAgsLAkAgBkEgRg0AIA5Bf3MgA2ohEAJAIAMgDiAEamtBAXFFDQAgDSAMIA4gCGxqKwAAIglEAAAAAAAAAAAgCZlE////////739lG6AhDSAOQQFqIQ4LIBAgBEYNASAIQQF0IQogCCAOIARqIhBsIQsgECADayERIAggEEEBamwhDiAAIRADQCANIBAgC2orAAAiCUQAAAAAAAAAACAJmUT////////vf2UboCAQIA5qKwAAIg1EAAAAAAAAAAAgDZlE////////739lG6AhDSAQIApqIRAgEUECaiIRDQAMAgsLIA5Bf3MgA2ohEAJAIAMgDiAEamtBAXFFDQAgDSAMIA4gCGxqKgAAuyIJRAAAAAAAAAAAIAmZRP///////+9/ZRugIQ0gDkEBaiEOCyAQIARGDQAgCEEBdCEKIAggDiAEaiIQbCELIBAgA2shESAIIBBBAWpsIQ4gACEQA0AgDSAQIAtqKgAAuyIJRAAAAAAAAAAAIAmZRP///////+9/ZRugIBAgDmoqAAC7Ig1EAAAAAAAAAAAgDZlE////////739lG6AhDSAQIApqIRAgEUECaiIRDQALCyANRAAAAAAAAOA/oiEJCwJAIARBAUgNAAJAIAVBA0YNACAGQXhqQR13IQsgAkEDdCEKIAFBA3RBgIigggBqIRBBACERA0BEAAAAAAAAAAAhDQJAIBEgA04NAAJAAkACQAJAAkAgCw4EAAECAwQLIAAtAABBgH9qt0QAAAAAAACAP6IhDQwECyAALgAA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"};
let modulePromise;
async function kernel(){
 if(typeof WebAssembly==='undefined')return null;
 if(!modulePromise)modulePromise=(async()=>{
  for(const mode of ['simd','scalar']){
   try{const bytes=Uint8Array.from(atob(KERNELS[mode]),c=>c.charCodeAt(0));
    if(!WebAssembly.validate(bytes))continue;
    return {module:await WebAssembly.compile(bytes),mode};
   }catch(e){/* CSP or unsupported WASM: use fallback */}
  }return null;
 })();
 const compiled=await modulePromise;if(!compiled)return null;
 try{return {e:(await WebAssembly.instantiate(compiled.module)).exports,mode:compiled.mode};}catch(e){return null;}
}
let idleKernel=null;
async function backend(){const k=await kernel();return k?k.mode:'javascript';}
async function decodeFast(file,m,start,count,rate,channels,bits=32,signal,readAhead=true){
 if(m.littleEndian===false||m.valid&&m.valid!==m.bits||m.bits===8&&m.unsigned8===false||channels>32)return decodeJS(file,m,start,count,rate,channels,bits,signal);
 if(!Number.isSafeInteger(start)||start<0||!Number.isInteger(count)||count<0||count>Math.ceil(rate*2)||!Number.isInteger(rate)||rate<1||rate>384000||!Number.isInteger(channels)||channels<1||channels>32)throw Error('Invalid output block');
 count=Math.max(0,Math.min(count,Math.ceil(m.duration*rate)-start));
 // The existing WASM kernels accept matching channel counts without applying their legacy downmix.
 if(m.channels===1&&channels>1){
  const [mono]=await decodeFast(file,m,start,count,rate,1,bits,signal,readAhead);
  return [mono,mono.slice(),...Array.from({length:channels-2},()=>new Float32Array(count))];
 }
 if(m.channels>channels)return decodeJS(file,m,start,count,rate,channels,bits,signal);
 const out=Array.from({length:channels},()=>new Float32Array(count));if(!count)return out;
 let k=idleKernel;idleKernel=null;if(!k)k=await kernel();
 if(!k)return decodeJS(file,m,start,count,rate,channels,bits,signal);
 const e=k.e,ratio=m.rate/rate, fpr=Math.floor(MAX_READ/m.align), PAGE=4096;
 let loaded=-1,loadedFrames=0,pending=null;
 const readStart=Math.max(0,Math.min(m.frames-1,Math.floor(start*ratio)));
 const readEnd=Math.min(m.frames,ratio>=1?Math.ceil((start+count)*ratio):Math.floor((start+count-1)*ratio)+2);
 const input=new Uint8Array(e.memory.buffer,e.input_ptr(),MAX_READ);
 const fetchBlock=base=>{const frames=Math.min(fpr,readEnd-base);return read(file,m.offset+base*m.align,frames*m.align,signal).then(view=>({view,frames}));};
 const prefetch=base=>{if(!readAhead||base>=readEnd)return;const promise=fetchBlock(base);promise.catch(()=>{});pending={base,promise};};
 try{
  for(let pos=0;pos<count;pos+=PAGE){
   signal?.throwIfAborted();
   const n=Math.min(PAGE,count-pos),s=start+pos;
   const lo=Math.max(0,Math.min(m.frames-1,Math.floor(s*ratio)));
   const hi=Math.min(m.frames,ratio>=1?Math.ceil((s+n)*ratio):Math.floor((s+n-1)*ratio)+2);
   e.begin(n,channels);
   for(let base=readStart+Math.floor((lo-readStart)/fpr)*fpr;base<hi;base+=fpr){
    signal?.throwIfAborted();
    if(loaded!==base){
     const block=await (pending?.base===base?pending.promise:fetchBlock(base));
     pending=null;loadedFrames=block.frames;const view=block.view;
     prefetch(base+fpr);
     input.set(new Uint8Array(view.buffer,view.byteOffset,view.byteLength));loaded=base;
    }
    e.process(base,loadedFrames,m.frames,s,n,ratio,m.channels,channels,m.tag,m.bits);
   }
   e.finish(m.frames,s,n,ratio,channels,bits);
   const pcm=new Float32Array(e.memory.buffer,e.output_ptr(),n*channels);
   for(let c=0;c<channels;c++)out[c].set(pcm.subarray(c*n,(c+1)*n),pos);
  }
  return out;
 }finally{if(!idleKernel)idleKernel=k;}
}

function windowAt(t,duration,previous){
 let a=previous;
 if(!Number.isFinite(a)||t<a||t>a+WINDOW){a=Math.max(0,Math.floor((t-HOP)/HOP)*HOP);}
 else if(t>a+WINDOW*.9&&a+WINDOW<duration)a+=HOP;
 else if(t<a+WINDOW*.1&&a>0)a-=HOP;
 a=Math.max(0,Math.min(a,Math.max(0,Math.ceil((duration-WINDOW)/HOP)*HOP)));
 return {start:a,end:Math.min(duration,a+WINDOW)};
}
g.HMPPagedPCM={open,decode:decodeFast,decodeJS,backend,windowAt,WINDOW,HOP,MAX_READ};
})(globalThis);
