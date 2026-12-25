// One live render worker. Exact previously visited viewports may use a bounded OPFS cache.
import {createRegionCache,viewportKey} from './region-cache.mjs';
import {removePrefixSession} from './zip-prefix-cache.mjs?v=6db3cd95';
export function openRegionSession(file,{sheetPart,sharedPart,kind="xlsx",cache=createRegionCache(),workerFactory=()=>new Worker(new URL('./region-worker.mjs?v=99c3c012',import.meta.url),{type:'module'})}={}){
  let worker=null,seq=0,pending=null,closed=false,busy=false,prefixSession=null;
  function dispose(){
    worker?.terminate();worker=null;busy=false;
    const token=prefixSession;prefixSession=null;
    if(token)void removePrefixSession(token).catch(()=>{});
  }
  function cancel(){
    seq++;
    if(busy)dispose(); // Active stale work is hard-cancelled. Completed decoder state is retained.
    pending?.reject(new DOMException('Superseded','AbortError'));pending=null;
  }
  return {
    render(viewport){
      if(closed)return Promise.reject(new Error('Session closed'));
      cancel();const id=seq;
      let key;try{key=viewportKey(viewport)}catch(e){return Promise.reject(e)}
      return new Promise((resolve,reject)=>{
        pending={reject};
        function done(error,value){
          if(id!==seq||!pending)return;
          pending=null;busy=false;
          if(error)dispose();
          error?reject(error):resolve(value);
        }
        (async()=>{
          let hit=null;try{hit=await cache.get(key)}catch{}
          if(id!==seq||closed)return;
          if(hit){done(null,{...hit,id});return}
          if(!worker){
            worker=workerFactory();
            prefixSession=globalThis.crypto?.randomUUID?.()??null;
          }
          const w=worker;busy=true;
          w.onmessage=({data})=>{
            if(data.id!==id||id!==seq||worker!==w)return;
            if(data.type==='tile'){
              // Save without delaying display; cache serializes writes and close.
              void cache.put(key,data).catch(()=>{});
              done(null,data);
            }else if(data.type==='error')done(new Error(data.message));
          };
          w.onerror=e=>done(new Error(e.message||'Region worker failure'));
          w.postMessage({type:'render',id,file,viewport,sheetPart,sharedPart,kind,prefixSession});
        })().catch(e=>done(e));
      });
    },
    cancel,
    close(){closed=true;cancel();dispose();void cache.close().catch(()=>{})}
  };
}
