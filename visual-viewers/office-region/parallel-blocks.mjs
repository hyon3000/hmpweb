import {hotKernel,HOT_BLOCK} from './hotloops.mjs';
// At most two jobs and two independent 512 KiB WASM heaps. Transfer only
// bounded byte blocks. Abort may happen during file I/O, before posting a job.
export function createBlockPool({workers=Math.min(2,Math.max(1,(globalThis.navigator?.hardwareConcurrency??2)-1)),factory=()=>new Worker(new URL('./hotloop-worker.mjs',import.meta.url),{type:'module'})}={}){
 workers=Math.max(1,Math.min(2,workers|0));let pool=[],seq=0,closed=false,inBatch=false;
 function fail(slot,error){const p=slot.pending;if(!p)return;slot.pending=null;clearTimeout(p.timer);p.reject(error);}
 function make(){const w=factory(),slot={w,pending:null,stopped:false};w.onmessage=({data:m})=>{const p=slot.pending;if(!p||p.id!==m.id)return;slot.pending=null;clearTimeout(p.timer);m.error?p.reject(Error(m.error)):p.resolve(m);};w.onerror=e=>fail(slot,Error(e.message||'WASM worker failed'));return slot;}
 async function local(file,offset,length,sep,signal){signal?.throwIfAborted();const b=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer());signal?.throwIfAborted();const k=await hotKernel();signal?.throwIfAborted();return {b,mask:k.classify(b,sep),mode:k.mode};}
 async function run(slot,file,offset,length,sep,signal){signal?.throwIfAborted();const b=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer());signal?.throwIfAborted();if(slot.stopped||closed)throw new DOMException('Cancelled','AbortError');return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>fail(slot,Error('WASM block timeout')),30000);slot.pending={id,resolve,reject,timer};try{slot.w.postMessage({type:'csv-block',id,b,sep},[b.buffer]);}catch(e){fail(slot,e);}});}
 function stop(){for(const s of pool){s.stopped=true;fail(s,new DOMException('Cancelled','AbortError'));s.w.terminate();}pool=[];}
 return {async batch(file,offset,length,sep,{signal,parallel=true}={}){signal?.throwIfAborted();if(closed||inBatch)throw Error('Pool unavailable');if(!Number.isSafeInteger(length)||length<1||length>HOT_BLOCK*workers)throw Error('Batch budget');inBatch=true;const jobs=[];for(let p=0;p<length;p+=HOT_BLOCK)jobs.push([offset+p,Math.min(HOT_BLOCK,length-p)]);const abort=()=>stop();signal?.addEventListener('abort',abort,{once:true});try{
  if(!parallel||jobs.length===1||workers===1)return await Promise.all(jobs.map(([at,n])=>local(file,at,n,sep,signal)));
  try{while(pool.length<jobs.length)pool.push(make());const out=await Promise.all(jobs.map(([at,n],i)=>run(pool[i],file,at,n,sep,signal)));signal?.throwIfAborted();return out;}
  catch(e){stop();signal?.throwIfAborted();if(closed)throw e;return await Promise.all(jobs.map(([at,n])=>local(file,at,n,sep,signal)));}
 }finally{inBatch=false;signal?.removeEventListener('abort',abort);}},get capacity(){return workers*HOT_BLOCK},close(){closed=true;stop()}};
}
