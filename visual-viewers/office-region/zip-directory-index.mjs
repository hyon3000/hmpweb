// Incremental ZIP directory lookup. Bounded RAM, optional OPFS hash-to-offset index.
// Keys are verified against the original central directory, never trusted on hash alone.
import {BoundedMap} from './bounded-seek.mjs';
const td=new TextDecoder('utf-8',{fatal:true});const MAX_CACHE=512,MAX_DISK=8*1024*1024*1024,PAGE=4096,MAX_PAGES=32,SLOT=16;
const check=(x,m)=>{if(!x)throw Error(m)};const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength),u16=(b,p)=>dv(b).getUint16(p,true),u32=(b,p)=>dv(b).getUint32(p,true);
function u64(b,p){const n=Number(dv(b).getBigUint64(p,true));check(Number.isSafeInteger(n),'ZIP64 range');return n}
function hash(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);h=(h^(h>>>16))>>>0;return h;}
export class DiskNameIndex {
 constructor(disk,count,budget=MAX_DISK){this.disk=disk;let cap=2;while(cap<count*2&&cap*SLOT<Math.min(MAX_DISK,budget))cap*=2;check(cap>=count*2&&cap*SLOT<=budget&&cap<=2**32,'ZIP index disk budget');this.cap=cap;this.pages=new Map();disk.resize(cap*SLOT);}
 page(p){let e=this.pages.get(p);if(e){this.pages.delete(p);this.pages.set(p,e);return e;}if(this.pages.size>=MAX_PAGES){const [k,v]=this.pages.entries().next().value;if(v.dirty)this.disk.write(k*PAGE,v.b);this.pages.delete(k)}const n=Math.min(PAGE,this.cap*SLOT-p*PAGE);e={b:this.disk.read(p*PAGE,n),dirty:false};this.pages.set(p,e);return e;}
 slot(i){const at=i*SLOT,e=this.page(Math.floor(at/PAGE));return {e,d:dv(e.b),off:at%PAGE};}
 async find(name,verify){const h=hash(name);for(let n=0;n<128;n++){const {d,off}=this.slot((h+n)%this.cap),at=Number(d.getBigUint64(off+8,true));if(!at)return null;if(d.getUint32(off,true)===h&&await verify(at-1,name))return at-1;}throw Error('ZIP index probe budget');}
 add(name,at){const h=hash(name);for(let n=0;n<128;n++){const {d,off,e}=this.slot((h+n)%this.cap);if(d.getBigUint64(off+8,true)===0n){d.setUint32(off,h,true);d.setBigUint64(off+8,BigInt(at+1),true);e.dirty=true;return;}}throw Error('ZIP index probe budget');}
 close(){this.pages.clear();this.disk.close();}
}
const states=new WeakMap(),stores=new WeakMap();
export function bindDirectoryStore(file,store,budget=MAX_DISK){if(store)stores.set(file,{store,budget});}
export function directoryLookup(file,{off,size,count,read}){
 let s=states.get(file);if(!s){s={pos:off,k:0,cache:new BoundedMap(MAX_CACHE),disk:null,attempt:false,scanned:0,lookups:0};states.set(file,s)}
 // Cache actual matching entries, not every name; the disk hash holds the complete scanned prefix.
 async function find(names,signal){
  const wanted=new Set(names),out=new Map();s.lookups++;let block=null,base=-1;
  check(wanted.size<=4096,'ZIP lookup name budget');
  async function get(at,n){signal?.throwIfAborted();check(at>=off&&n>=0&&at+n<=off+size,'ZIP central bounds');if(!n)return new Uint8Array();if(block&&at>=base&&at+n<=base+block.length)return block.subarray(at-base,at-base+n);if(n>65536)return read(at,n,signal);base=at;block=await read(at,Math.min(65536,off+size-at),signal);return block.subarray(0,n);}
  async function record(at,full){const h=await get(at,46);check(u32(h,0)===0x02014b50,'Invalid central directory entry');const n=u16(h,28),x=u16(h,30),c=u16(h,32),next=at+46+n+x+c;check(next<=off+size,'Truncated central directory');const b=await get(at+46,n+x),name=td.decode(b.subarray(0,n));if(!full)return {name,next};let usize=u32(h,24),csize=u32(h,20),local=u32(h,42);check(u16(h,34)===0,'Multi-disk entry unsupported');if([usize,csize,local].includes(0xffffffff)){for(let j=n;j+4<=b.length;){const t=u16(b,j),len=u16(b,j+2);j+=4;check(j+len<=b.length,'Invalid ZIP extra');if(t===1){let p=j;const take=()=>{check(p+8<=j+len,'Invalid ZIP64 extra');const v=u64(b,p);p+=8;return v};if(usize===0xffffffff)usize=take();if(csize===0xffffffff)csize=take();if(local===0xffffffff)local=take();break}j+=len}check(![usize,csize,local].includes(0xffffffff),'Missing ZIP64 field');}const method=u16(h,10);check(!(u16(h,8)&1)&&(method===0||method===8),'Unsupported ZIP member');check(method!==0||csize===usize,'Invalid stored ZIP member');return {name,next,entry:{local,csize,usize,method,crc:u32(h,16)}};}
  async function disableDisk(){try{s.disk?.close()}catch{}s.disk=null;try{await stores.get(file)?.store.remove('zip-directory.bin')}catch{}}
  if(!s.attempt){s.attempt=true;const binding=stores.get(file),store=binding?.store,budget=binding?.budget??0;if(store&&count*2*SLOT<=Math.min(MAX_DISK,budget)){let disk;try{disk=await store.open('zip-directory.bin');s.disk=new DiskNameIndex(disk,count,budget)}catch{try{disk?.close()}catch{}await disableDisk()}}}
  const accept=(name,entry)=>{if(wanted.has(name)){out.set(name,entry);wanted.delete(name);s.cache.set(name,entry);}};
  for(const name of [...wanted]){const hit=s.cache.get(name);if(hit===null)wanted.delete(name);else if(hit)accept(name,hit);}
  if(s.disk){try{for(const name of [...wanted]){const at=await s.disk.find(name,async(at,n)=>(await record(at,false)).name===n);if(at!==null)accept(name,(await record(at,true)).entry);}}catch{await disableDisk();}}
  // Without disk, scan the prefix again on cache miss; no incorrect negative result.
  if(!s.disk&&wanted.size&&s.pos>off){for(let p=off;p<s.pos&&wanted.size;){const q=await record(p,false);if(wanted.has(q.name))accept(q.name,(await record(p,true)).entry);p=q.next;s.scanned++;}}
  while(wanted.size&&s.k<count&&s.pos<off+size){const at=s.pos,q=await record(at,false);if(wanted.has(q.name))accept(q.name,(await record(at,true)).entry);if(s.disk){try{s.disk.add(q.name,at)}catch{await disableDisk()}}s.pos=q.next;s.k++;s.scanned++;}
  if(s.k===count){for(const name of wanted)s.cache.set(name,null);}
  return out;
 }
 return {find,stats:()=>({scanned:s.scanned,lookups:s.lookups,cache:s.cache.size,disk:!!s.disk,position:s.pos})};
}
