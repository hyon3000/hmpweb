import {CodeReader} from './range-reader.mjs?v=f9a17d72';
import {findPair,findDeclaration} from './analysis.mjs?v=1e24dc5b';
let reader,active=null,queue=null,running=false;
async function pump(){if(running)return;running=true;try{while(queue){const m=queue;queue=null;const c=new AbortController();active={id:m.id,c};try{
 let result;if(m.type==='range')result=await reader.range(m.first,m.count,{signal:c.signal});
 else if(m.type==='tail')result=await reader.tail(m.count,{signal:c.signal});
 else if(m.type==='state')result=await reader.stateAtPhysical(m.physical,{signal:c.signal});
 else if(m.type==='pair')result=await findPair(reader,m.row,m.col,c.signal);
 else if(m.type==='hint')result=await findDeclaration(reader,m.name,c.signal,m.context);
 if(!c.signal.aborted&&active?.id===m.id)postMessage({id:m.id,result});
 }catch(e){if(!c.signal.aborted)postMessage({id:m.id,error:e?.message||String(e)})}finally{if(active?.id===m.id)active=null;}}
 }finally{running=false}}
self.onmessage=({data:m})=>{if(m.type==='open'){active?.c.abort();queue=null;reader=new CodeReader(m.file,m.language,m.encoding);return}if(m.type==='cancel'){if(active?.id===m.id)active.c.abort();if(queue?.id===m.id)queue=null;return}active?.c.abort();queue=m;void pump()};
