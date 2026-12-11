// HMP: read the saved first-page thumbnail, not the body layout.
// HWP 5 CFB v3/v4, root streams only. Bound metadata and output.
import {openZip} from './xlsx-region.mjs';
const MAX=4*1024*1024, META=4*1024*1024, END=0xfffffffe, FREE=0xffffffff;
const check=(x,m)=>{if(!x)throw new Error(m)};
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const u16=(b,p)=>view(b).getUint16(p,true),u32=(b,p)=>view(b).getUint32(p,true);
async function read(file,p,n,signal){
 signal?.throwIfAborted();
 check(Number.isSafeInteger(p)&&Number.isSafeInteger(n)&&p>=0&&n>=0&&n<=META&&p+n<=file.size,'CFB read bounds');
 const b=new Uint8Array(await file.slice(p,p+n).arrayBuffer());
 signal?.throwIfAborted();check(b.length===n,'Short read');return b;
}
export async function openHwpPreviewCfb(file,signal){
 const h=await read(file,0,512,signal);
 check([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((v,i)=>h[i]===v),'Invalid CFB magic');
 const major=u16(h,26),shift=u16(h,30),ss=2**shift,ms=64;
 check(u16(h,28)===0xfffe&&((major===3&&shift===9)||(major===4&&shift===12))&&u16(h,32)===6&&u32(h,56)===4096,'Unsupported CFB header');
 const nsec=Math.floor(file.size/ss)-1;
 const valid=i=>Number.isInteger(i)&&i>=0&&i<nsec&&i<0xfffffffa;
 const sector=i=>{check(valid(i),'CFB sector bounds');return read(file,(i+1)*ss,ss,signal)};
 const nfat=u32(h,44),ndif=u32(h,72),nmini=u32(h,64);
 check(nfat*ss<=META&&ndif*ss<=META&&nmini*ss<=META,'CFB metadata budget');
 let fatIds=[],used=new Set();
 function addFat(id){if(id===FREE)return;check(valid(id)&&!used.has(id)&&fatIds.length<nfat,'Invalid CFB DIFAT');used.add(id);fatIds.push(id)}
 for(let i=0;i<109;i++)addFat(u32(h,76+i*4));
 let ds=u32(h,68),seen=new Set();
 for(let i=0;i<ndif;i++){
  check(valid(ds)&&!seen.has(ds)&&!used.has(ds),'Invalid DIFAT chain');seen.add(ds);
  const b=await sector(ds);for(let p=0;p<ss-4;p+=4)addFat(u32(b,p));ds=u32(b,ss-4);
 }
 check(fatIds.length===nfat,'CFB FAT count mismatch');
 const fat=new Uint32Array(nfat*ss/4);
 for(let i=0;i<nfat;i++){const b=await sector(fatIds[i]);for(let p=0;p<ss;p+=4)fat[i*ss/4+p/4]=u32(b,p)}
 function chain(start,table,max){
  const a=[],s=new Set();let i=start;
  while(i!==END){check(i<table.length&&i>=0&&!s.has(i)&&a.length<max,'Invalid or oversized CFB chain');s.add(i);a.push(i);i=table[i]}
  return a;
 }
 async function gather(ids,get,unit,size){
  check(size<=META&&ids.length===Math.ceil(size/unit),'CFB stream chain length mismatch');
  const out=new Uint8Array(size);let pos=0;
  for(let i=0;i<ids.length;){
   let count=1,b;
   if(get===sector){
    while(i+count<ids.length&&count*ss<65536&&ids[i+count]===ids[i]+count)count++;
    check(valid(ids[i])&&valid(ids[i+count-1]),'CFB sector bounds');
    b=await read(file,(ids[i]+1)*ss,count*ss,signal);
   }else b=await get(ids[i]);
   const n=Math.min(unit*count,size-pos);check(b.length>=n,'Truncated CFB sector');out.set(b.subarray(0,n),pos);pos+=n;i+=count;
  }
  return out;
 }
 const dirIds=chain(u32(h,48),fat,META/ss),dir=await gather(dirIds,sector,ss,dirIds.length*ss);
 function entry(id){
  check(Number.isInteger(id)&&id>=0&&id<dir.length/128,'CFB directory bounds');
  const b=dir.subarray(id*128,(id+1)*128),nl=u16(b,64),type=b[66];
  check(nl>=2&&nl<=64&&nl%2===0&&u16(b,nl-2)===0,'CFB directory name');
  const size64=view(b).getBigUint64(120,true);check(size64<=BigInt(Number.MAX_SAFE_INTEGER),'CFB stream size');
  return {name:new TextDecoder('utf-16le',{fatal:true}).decode(b.subarray(0,nl-2)),type,left:u32(b,68),right:u32(b,72),child:u32(b,76),start:u32(b,116),size:Number(size64)};
 }
 const root=entry(0);check(root.type===5,'Invalid CFB root');
 const roots=new Map(),pending=[root.child],visited=new Set();
 while(pending.length){
  const id=pending.pop();if(id===FREE)continue;
  check(!visited.has(id),'CFB directory cycle');visited.add(id);const e=entry(id);
  check(!roots.has(e.name),'Duplicate CFB root entry');roots.set(e.name,e);pending.push(e.left,e.right);
 }
 let miniFat=null,rootIds=null;
 async function rootStream(name){
  const e=roots.get(name);check(e?.type===2&&e.size<=MAX,'Missing or oversized HWP stream: '+name);
  if(!e.size)return new Uint8Array();
  if(e.size>=4096)return gather(chain(e.start,fat,Math.ceil(e.size/ss)),sector,ss,e.size);
  if(!miniFat){
   const ids=chain(u32(h,60),fat,nmini);
   check(ids.length===nmini,'MiniFAT count mismatch');
   const bytes=await gather(ids,sector,ss,nmini*ss);miniFat=new Uint32Array(bytes.length/4);
   for(let i=0;i<miniFat.length;i++)miniFat[i]=u32(bytes,i*4);
   check(root.size<=META,'Root mini stream budget');
   rootIds=chain(root.start,fat,Math.ceil(root.size/ss));
  }
  let cached=-1,block=null;
  const getMini=async id=>{const p=id*ms;check(p+ms<=root.size,'Mini stream bounds');const i=Math.floor(p/ss);
   if(cached!==i){block=await sector(rootIds[i]);cached=i}return block.subarray(p%ss,p%ss+ms)};
  return gather(chain(e.start,miniFat,Math.ceil(e.size/ms)),getMini,ms,e.size);
 }
 const header=await rootStream('FileHeader');
 check(new TextDecoder().decode(header.subarray(0,17))==='HWP Document File','Not HWP 5');
 const flags=u32(header,36);
 check(!(flags&((1<<1)|(1<<2)|(1<<4)|(1<<8)|(1<<10))),'Protected HWP preview disabled');
 return {rootStream,flags};
}
function pngInfo(bytes){
 check(bytes.length>=33&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)&&view(bytes).getUint32(8)===13&&String.fromCharCode(...bytes.subarray(12,16))==='IHDR','Only PNG saved previews supported');
 const width=view(bytes).getUint32(16),height=view(bytes).getUint32(20);
 check(width>0&&height>0&&width<=4096&&height<=4096&&width*height<=4194304,'Preview pixel budget');
 return {width,height};
}
export async function readSavedHwpPreview(file,signal){
 let bytes;
 if(/\.hwpx$/i.test(file.name)){
  const z=await openZip(file,signal),parts=await z.find(['Preview/PrvImage.png']),e=parts.get('Preview/PrvImage.png');
  check(e&&e.usize<=MAX,'Missing or oversized HWPX preview');
  bytes=new Uint8Array(e.usize);let p=0;
  const reader=(await z.stream(e)).getReader();
  try{while(true){const r=await reader.read();if(r.done)break;check(p+r.value.length<=bytes.length,'Preview inflate budget');bytes.set(r.value,p);p+=r.value.length}check(p===bytes.length,'Preview length mismatch')}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 }else bytes=await (await openHwpPreviewCfb(file,signal)).rootStream('PrvImage');
 const {width,height}=pngInfo(bytes);
 return {blob:new Blob([bytes],{type:'image/png'}),width,height,kind:'saved-preview'};
}
