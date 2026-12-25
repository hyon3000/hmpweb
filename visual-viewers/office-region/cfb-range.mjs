// Shared CFB reader. FAT/DIFAT traversed on demand;
// no whole FAT, directory, mini stream, or compressed section allocation.
const END=0xfffffffe,FREE=0xffffffff,CHUNK=65536;
const check=(v,m)=>{if(!v)throw new Error(m)};
const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength),u16=(b,p)=>dv(b).getUint16(p,true),u32=(b,p)=>dv(b).getUint32(p,true);
import {cachedFile} from './cached-file.mjs?v=e86194f9';
const RUN=4*1024*1024;   // a stream's contiguous sectors are read with one slice each, up to this much
export async function openCfb(file,signal){
 file=cachedFile(file);
 async function read(p,n){signal?.throwIfAborted();check(Number.isSafeInteger(p)&&p>=0&&n>=0&&n<=CHUNK&&p+n<=file.size,'CFB range');const b=new Uint8Array(await file.slice(p,p+n).arrayBuffer());check(b.length===n,'CFB truncated');signal?.throwIfAborted();return b}
 async function readRun(p,n){signal?.throwIfAborted();check(Number.isSafeInteger(p)&&p>=0&&n>=0&&p+n<=file.size,'CFB range');const b=new Uint8Array(await file.slice(p,p+n).arrayBuffer());check(b.length===n,'CFB truncated');signal?.throwIfAborted();return b}
 const h=await read(0,512),ss=2**u16(h,30),major=u16(h,26),ms=64;
 check([208,207,17,224,161,177,26,225].every((v,i)=>h[i]===v)&&u16(h,28)===65534&&((major===3&&ss===512)||(major===4&&ss===4096))&&u16(h,32)===6&&u32(h,56)===4096,'CFB header');
 const total=Math.floor(file.size/ss)-1,valid=i=>Number.isInteger(i)&&i>=0&&i<total&&i<0xfffffffa,sector=i=>{check(valid(i),'CFB sector');return read((i+1)*ss,ss)};
 const per=ss/4,nfat=u32(h,44),ndif=u32(h,72),nmini=u32(h,64);check(nfat<=total&&ndif<=total&&nmini<=total,'CFB metadata');
 // Bounded LRU sector cache; DIFAT forward cursor avoids replay during sequential reads.
 const cache=new Map();async function cached(id){if(cache.has(id)){const v=cache.get(id);cache.delete(id);cache.set(id,v);return v}const v=await sector(id);cache.set(id,v);if(cache.size>64)cache.delete(cache.keys().next().value);return v}
 let difIndex=-1,difId=FREE,difBlock=null;
 // DIFAT walk: one at a time (the cursor below is shared state; two overlapping reads of a file with more than 109 FAT sectors, i.e. over ~7 MB, used to see a half-moved cursor)
 let difQueue=Promise.resolve();
 function fatId(n){check(n<nfat,'FAT index');if(n<109)return u32(h,76+4*n);const r=difQueue.then(()=>difatId(n));difQueue=r.catch(()=>{});return r}
 async function difatId(n){const want=Math.floor((n-109)/(per-1));check(want<ndif,'DIFAT index');if(difIndex<0||want<difIndex){difIndex=0;difId=u32(h,68);difBlock=await cached(difId)}while(difIndex<want){difId=u32(difBlock,ss-4);difBlock=await cached(difId);difIndex++}return u32(difBlock,((n-109)%(per-1))*4)}
 async function fat(id){check(valid(id),'FAT sector');return u32(await cached(await fatId(Math.floor(id/per))),id%per*4)}
 // Chain cursor is constant space; reset on backwards seek, bounded traversal on corrupt chains.
 function cursor(start,max=total){let pos=0,id=start;return async n=>{check(Number.isSafeInteger(n)&&n>=0&&n<max,'CFB chain index');if(n<pos){pos=0;id=start}while(pos<n){check(valid(id),'CFB chain');id=await fat(id);pos++}check(valid(id),'CFB chain');return id}}
 const dirAt=cursor(u32(h,48));
 async function entry(i){check(i!==FREE&&i<total*(ss/128),'CFB directory index');const p=i*128,b=(await cached(await dirAt(Math.floor(p/ss)))).subarray(p%ss,p%ss+128),nl=u16(b,64);check(nl>=2&&nl<=64&&nl%2===0&&u16(b,nl-2)===0,'CFB directory name');const size=dv(b).getBigUint64(120,true);check(size<=BigInt(Number.MAX_SAFE_INTEGER),'CFB size');return {name:new TextDecoder('utf-16le').decode(b.subarray(0,nl-2)),type:b[66],left:u32(b,68),right:u32(b,72),child:u32(b,76),start:u32(b,116),size:Number(size)}}
 const root=await entry(0);check(root.type===5,'CFB root');
 // CFB directory sibling trees: length first, then uppercase UTF-16 lexical order.
 async function lookup(parent,name){let i=parent.child;for(let depth=0;i!==FREE&&depth<128;depth++){const e=await entry(i),a=name.toUpperCase(),b=e.name.toUpperCase();if(a===b)return e;i=(a.length<b.length||(a.length===b.length&&a<b))?e.left:e.right}return null}
 const miniAt=cursor(u32(h,60),nmini),rootAt=cursor(root.start,Math.ceil(root.size/ss));
 async function miniNext(id){check(id<root.size/ms,'Mini FAT index');return u32(await cached(await miniAt(Math.floor(id/per))),id%per*4)}
 async function* bytes(e){check(e?.type===2&&e.size<=file.size,'CFB stream');let remain=e.size,id=e.start;
  if(remain<4096){while(remain){check(id<root.size/ms,'Mini stream');const p=id*ms,b=await cached(await rootAt(Math.floor(p/ss))),n=Math.min(ms,remain);yield b.subarray(p%ss,p%ss+n);remain-=n;id=await miniNext(id)}if(e.size)check(id===END,'Mini chain length');return}
  while(remain){check(valid(id),'CFB stream sector');const start=id;let count=1,next=await fat(id);while(count*ss<RUN&&count*ss<remain&&next===id+1&&valid(next)){id=next;count++;next=await fat(id)}const n=Math.min(remain,count*ss);yield await readRun((start+1)*ss,n);remain-=n;id=next}check(id===END,'CFB stream chain length');
 }
 // Where a stream lives in the file: yields [fileOffset,length] runs in stream order (adjacent sectors merged). Used by writers that patch a stream in place.
 async function* extents(e){check(e?.type===2&&e.size<=file.size,'CFB stream');let remain=e.size,id=e.start,run=null;
  const push=function*(o,n){if(run&&run[0]+run[1]===o)run[1]+=n;else{if(run)yield run;run=[o,n]}};
  if(remain<4096){while(remain){check(id<root.size/ms,'Mini stream');const p=id*ms,sid=await rootAt(Math.floor(p/ss)),n=Math.min(ms,remain);yield* push((sid+1)*ss+p%ss,n);remain-=n;id=await miniNext(id)}if(run)yield run;return}
  while(remain){check(valid(id),'CFB stream sector');const n=Math.min(remain,ss);yield* push((id+1)*ss,n);remain-=n;id=await fat(id)}
  if(run)yield run;
 }
 // A stream cursor and bounded sector cache support arbitrary range reads.
 function stream(e){check(e?.type===2&&e.size<=file.size,'CFB stream');const small=e.size<4096,unit=small?ms:ss;const at=small?null:cursor(e.start,Math.ceil(e.size/ss));let miniPos=0,miniId=e.start;
  async function mini(n){if(n<miniPos){miniPos=0;miniId=e.start}while(miniPos<n){miniId=await miniNext(miniId);miniPos++}check(miniId<root.size/ms,'Mini stream');return miniId}
  return {size:e.size,async read(p,n){check(Number.isSafeInteger(p)&&Number.isSafeInteger(n)&&p>=0&&n>=0&&n<=CHUNK&&p+n<=e.size,'CFB stream range');const out=new Uint8Array(n);let done=0;while(done<n){signal?.throwIfAborted();const pos=p+done,i=Math.floor(pos/unit),off=pos%unit,k=Math.min(n-done,unit-off);let b;if(small){const q=(await mini(i))*ms;b=(await cached(await rootAt(Math.floor(q/ss)))).subarray(q%ss,q%ss+ms)}else b=await cached(await at(i));out.set(b.subarray(off,off+k),done);done+=k}return out},bytes:()=>bytes(e)};
 }
 // Children of a storage in directory order (in-order walk of the sibling tree); bounded depth and count on corrupt trees.
 async function* children(parent){const stack=[];let i=parent.child,n=0;while(stack.length||i!==FREE){while(i!==FREE){check(stack.length<128&&++n<=65536,'CFB directory tree');const e=await entry(i);stack.push(e);i=e.left}const e=stack.pop();yield e;i=e.right}}
 return {root,lookup,bytes,extents,stream,children,async open(name){const e=await lookup(root,name);return e?.type===2?stream(e):null}};
}
