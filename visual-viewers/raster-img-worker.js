'use strict';
importScripts('./raster-jpeg.js?v=5023a4e5','./raster-webp.js');
let info=null,life=new AbortController(),tail=Promise.resolve(),jobs=new Map();
self.onmessage=({data:m})=>{
 if(m.type==='cancel'){jobs.get(m.id)?.abort();return}
 if(m.type==='close'){life.abort();for(const c of jobs.values())c.abort();tail=tail.catch(()=>{}).then(async()=>{await info?.close();self.postMessage({type:'closed'})});return}
 const ac=new AbortController();jobs.set(m.id,ac);
 // 'open' must not block the queue behind its own background scan; renders wait inside the session
 tail=tail.catch(()=>{}).then(async()=>{try{ac.signal.throwIfAborted();
  if(m.type==='open'){info=await (m.kind==='webp'?HMPRasterWebp:HMPRasterJpeg).open(m.file,life.signal);self.postMessage({id:m.id,meta:{width:info.width,height:info.height,format:info.format,compression:info.compression,warnings:info.warnings,tiled:false,thumbnail:null,colorManaged:false}})}
  else if(m.type==='render'){if(!info)throw Error('No raster session');const a=await info.render(m.rect,ac.signal);ac.signal.throwIfAborted();self.postMessage({id:m.id,pixels:a.buffer,stats:info.stats()},[a.buffer])}
 }catch(e){self.postMessage({id:m.id,error:String(e?.message??e),friendly:!!e?.hmpFriendly,unsupported:!!e?.hmpUnsupported,aborted:ac.signal.aborted||life.signal.aborted})}finally{jobs.delete(m.id)}})
};
