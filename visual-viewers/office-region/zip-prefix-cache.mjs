// HMP: demand-driven, session-scoped ZIP decompressed-prefix store.
// Uses OPFS sync handles only inside a dedicated worker. Never stages the entire ZIP.
// Not a DEFLATE checkpoint serializer: continuation is valid only while the decoder lives.
const CHUNK=65536;
const MAX_BYTES=128*1024*1024, MAX_MEMBERS=4;
const bindings=new WeakMap();
// A fully consumed decoder chunk is detached at once: Firefox otherwise keeps dropped ArrayBuffers until a much later GC (+1 x the inflated size).
const free=v=>{try{if(v&&v.byteOffset===0&&v.buffer.byteLength===v.byteLength&&v.buffer.transfer)v.buffer.transfer(0)}catch{}};
export function bindPrefixCache(file,cache){if(cache)bindings.set(file,cache)}
export function prefixCacheFor(file){return bindings.get(file)}
export const PREFIX_ROOT='hmp-zip-prefix-v1';
export async function openOpfsPrefixStore(session,storage=globalThis.navigator?.storage){
 if(!/^[a-zA-Z0-9-]{1,100}$/.test(session)||!storage?.getDirectory)return null;
 const parent=await (await storage.getDirectory()).getDirectoryHandle(PREFIX_ROOT,{create:true});
 const dir=await parent.getDirectoryHandle(session,{create:true});
 return {
  async open(name){
   const f=await dir.getFileHandle(name,{create:true});
   const h=await f.createSyncAccessHandle();
   try{h.truncate(0)}catch(e){h.close();throw e}
   return {
    read(at,n){const b=new Uint8Array(n);if(h.read(b,{at})!==n)throw Error('Short OPFS read');return b},
    write(at,b){if(h.write(b,{at})!==b.length)throw Error('Short OPFS write')},
    // Used by disk indexes (disk-string-map.mjs, via document-temp.mjs): grow/shrink with zero fill, current size, flush.
    resize(n){h.truncate(n)},
    size(){return h.getSize()},
    flush(){h.flush()},
    close(){h.close()}
   }
  },
  async remove(name){await dir.removeEntry(name)},
 };
}
export async function removePrefixSession(session,storage=globalThis.navigator?.storage){
 if(!session||!storage?.getDirectory)return;
 // A recently terminated worker may still hold its sync access handles.
 for(let attempt=0;attempt<4;attempt++){
  try{
   const parent=await (await storage.getDirectory()).getDirectoryHandle(PREFIX_ROOT);
   await parent.removeEntry(session,{recursive:true});return;
  }catch(e){
   if(e?.name==='NotFoundError')return;
   if(attempt<3)await new Promise(r=>setTimeout(r,50*(attempt+1)));
  }
 }
}
// Bytes this session may spend on OPFS prefix caches: half of the free storage quota, capped. 0 disables disk-backed caches.
export async function prefixBudget(storage=globalThis.navigator?.storage){
 try{const e=await storage?.estimate?.();const free=(e?.quota??0)-(e?.usage??0);return Math.max(0,Math.min(MAX_BYTES*2,Math.floor(free*.5)))}catch{return 0}
}
export function createPrefixCache(store,{maxBytes=MAX_BYTES,maxMembers=MAX_MEMBERS}={}){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<0||!Number.isSafeInteger(maxMembers)||maxMembers<1)throw Error('Invalid prefix budget');
 const entries=new Map();
 let bytes=0,seq=0,closed=false,disabled=false;
 const metrics={decoderStarts:0,replayBytes:0,newBytes:0,evictions:0};
 // All calls in this worker are sequential. No shared cross-worker handles.
 async function drop(e){
  entries.delete(e.key);bytes-=e.length;
  // Do not wait for the upstream decoder after cancellation (it could be stuck in I/O).
  if(e.reader){void e.reader.cancel().catch(()=>{});e.reader=null}
  try{e.disk.close()}catch{}
  try{await store.remove(e.name)}catch(err){if(err?.name!=='NotFoundError')disabled=true}
  metrics.evictions++;
 }
 async function reserve(n,keep){
  if(disabled)return false;
  while(bytes+n>maxBytes){
   const victim=[...entries.values()].find(e=>e!==keep&&!e.active);
   if(!victim)return false;
   await drop(victim);
   if(disabled)return false;
  }
  return true;
 }
 function direct(factory,signal){signal?.throwIfAborted();return factory()}
 return {
  canSeek(key,size,offset){const e=entries.get(key);return !closed&&!disabled&&!!e&&!e.active&&e.size===size&&offset<=e.length&&offset>=0},
  async stream(key,size,factory,signal,offset=0){
   signal?.throwIfAborted();
   if(offset&&!this.canSeek(key,size,offset))throw Error('Prefix seek unavailable');
   if(closed||disabled||!store||maxBytes===0)return direct(factory,signal);
   let e=entries.get(key);
   if(e?.active)throw Error('Concurrent ZIP prefix read');
   if(e&&e.size!==size){await drop(e);e=null}
   if(!e){
    while(entries.size>=maxMembers){
     const victim=[...entries.values()].find(v=>!v.active);
     if(!victim)return direct(factory,signal);
     await drop(victim);
     if(disabled)return direct(factory,signal);
    }
    const name=`${++seq}.bin`;
    let disk;
    try{disk=await store.open(name)}
    catch{disabled=true;try{await store.remove(name)}catch{};return direct(factory,signal)}
    e={key,size,name,disk,length:0,reader:null,done:false,active:false,uncached:false,tail:null,tailPos:0,total:0};
    entries.set(key,e);
   }
   entries.delete(key);entries.set(key,e);e.active=true;
   let pos=offset,released=false,inFlight=null,cancelled=false;
   async function release(bad=false){
    if(released)return;
    released=true;e.active=false;
    if(bad||e.uncached||closed)await drop(e);
   }
   return new ReadableStream({
    pull(c){
     const task=(async()=>{
     try{
      signal?.throwIfAborted();
      if(pos<e.length){
       const n=Math.min(CHUNK,e.length-pos);
       const b=e.disk.read(pos,n);pos+=n;metrics.replayBytes+=n;if(!cancelled)c.enqueue(b);return;
      }
      if(e.done){await release();if(!cancelled)c.close();return}
      if(!e.reader){e.reader=(await factory()).getReader();metrics.decoderStarts++}
      if(cancelled)return;
      // Retain at most one native decoder output chunk. Split before writing or exposing it.
      while(!e.tail||e.tailPos>=e.tail.length){
       const {value,done}=await e.reader.read();
       // Preserve any completed decoder read before releasing the stream.
       signal?.throwIfAborted();
       if(done){
        if(e.total!==e.size)throw Error('ZIP uncompressed length mismatch');
        e.reader.releaseLock();e.reader=null;e.tail=null;e.done=true;
        await release();if(!cancelled)c.close();return;
       }
       if(!(value instanceof Uint8Array))throw Error('Invalid decoder output');
       if(e.total+value.length>e.size)throw Error('ZIP uncompressed length exceeded');
       e.tail=value;e.tailPos=0;e.total+=value.length;
      }
      const n=Math.min(CHUNK,e.tail.length-e.tailPos);
      const b=e.tail.slice(e.tailPos,e.tailPos+n);
      e.tailPos+=n;
      if(e.tailPos===e.tail.length){free(e.tail);e.tail=null;e.tailPos=0}
      if(!e.uncached){
       if(await reserve(n,e)){
        try{e.disk.write(e.length,b);e.length+=n;bytes+=n}
        catch{e.uncached=true;disabled=true}
       }else e.uncached=true;
      }
      pos+=n;metrics.newBytes+=n;if(!cancelled)c.enqueue(b);
     }catch(err){await release(true);if(!cancelled)c.error(err)}
     })();
     inFlight=task;
     return task.finally(()=>{if(inFlight===task)inFlight=null});
    },
    async cancel(){cancelled=true;await inFlight;await release()}
   },{highWaterMark:0});
  },
  stats(){return {...metrics,bytes,members:entries.size,disabled}},
  async close(){closed=true;for(const e of [...entries.values()])await drop(e)}
 }
}
