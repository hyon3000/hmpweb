// Worker for the .docx page view: one open file, pages on request (see word-rich-region.mjs).
import {bindPrefixCache,openOpfsPrefixStore,createPrefixCache} from './zip-prefix-cache.mjs?v=6db3cd95';
import {openWordRich,readWordPage,walkWordPages} from './word-rich-region.mjs?v=c3c1612d';
let ctx=null,file=null,active=null;
self.onmessage=async({data})=>{
 if(data?.type==='cancel'){active?.abort();return}
 const ac=new AbortController();active=ac;
 try{
  if(data.type==='open'){
   file=data.file;
   try{const store=await openOpfsPrefixStore(data.session);if(store){const c=createPrefixCache(store);bindPrefixCache(file,c)}}catch{}
   ctx=await openWordRich(file,ac.signal);
   self.postMessage({type:'opened',id:data.id,sections:ctx.sections.length,blocks:ctx.blocks});
  }else if(data.type==='page'){
   if(!ctx)throw new Error('not open');
   const r=await readWordPage(ctx,data.start,data.state,ac.signal);
   self.postMessage({type:'page',id:data.id,...r},r.images.map(i=>i.bytes.buffer));
  }else if(data.type==='walk'){
   if(!ctx)throw new Error('not open');
   const r=await walkWordPages(ctx,data.start,data.state,ac.signal,data.target,data.max);
   self.postMessage({type:'walk',id:data.id,...r});
  }
 }catch(e){self.postMessage({type:'error',id:data.id,message:String(e?.message??e)})}
};
