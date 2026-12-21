// ONE request/response helper for a dedicated worker (one request in flight; replies carry the request id).
//   const rpc = workerRpc(() => new Worker(...), {timeout, name, onTimeout})
//   await rpc.request(type, args, {timeout, transfer, signal})   posts {type, id, ...args}; resolves with the reply message
//   rpc.send(message, options)                                   the same without a type field
//   rpc.stop()   terminates the worker (the next request starts a fresh one) and rejects a pending request with AbortError
//   rpc.close()  stop() and refuse further requests; rpc.worker is the live worker or null
// A reply {error} rejects with Error(error). Timeouts terminate the worker (a stuck WASM call cannot be interrupted).
export function workerRpc(factory,{timeout=30000,name='Worker',onTimeout=null}={}){
 let worker=null,pending=null,serial=0,closed=false;
 function stop(){worker?.terminate();worker=null;const p=pending;pending=null;if(p){clearTimeout(p.timer);p.detach();p.reject(new DOMException('Worker stopped','AbortError'))}}
 function send(message,{timeout:limit=timeout,transfer=[],signal=null,timeoutMessage=`${name} processing timed out`}={}){
  if(closed||pending)throw Error(`${name} unavailable`);
  signal?.throwIfAborted();
  if(!worker)worker=factory();
  const w=worker,id=++serial;
  return new Promise((resolve,reject)=>{
   const abort=()=>{finish(signal.reason??new DOMException('Aborted','AbortError'));stop()};
   const detach=()=>signal?.removeEventListener('abort',abort);
   function finish(err,value){if(worker!==w||pending?.id!==id)return;clearTimeout(pending.timer);pending=null;detach();err?reject(err):resolve(value)}
   pending={id,reject,detach,timer:setTimeout(()=>{finish(Error(timeoutMessage));if(worker===w)stop();onTimeout?.()},limit)};
   signal?.addEventListener('abort',abort,{once:true});
   w.onmessage=({data:m})=>{if(m?.id===id)finish(m.error?Error(m.error):null,m)};
   w.onerror=e=>finish(Error(e?.message||`${name} worker failed`));
   w.onmessageerror=()=>finish(Error(`${name} worker response could not be read`));
   try{w.postMessage({...message,id},transfer)}catch(e){finish(e)}
  });
 }
 return {send,request:(type,args={},options)=>send({type,...args},options),stop,close(){closed=true;stop()},get worker(){return worker},get busy(){return !!pending}};
}
