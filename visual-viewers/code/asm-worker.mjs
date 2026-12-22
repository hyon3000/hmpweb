// Dedicated worker for assembly navigation. Kept separate from the analysis worker so a long index pass never delays paging.
import {AsmIndex} from './asm-index.mjs?v=720dee90';
let idx=null,ctl=null,cctl=null;
const send=(m,t)=>postMessage(m,t||[]);
self.onmessage=async({data:m})=>{
 if(m.type==='open'){ctl?.abort();cctl?.abort();ctl=new AbortController();idx=new AsmIndex(m.file,send);void idx.run(ctl.signal);return}
 if(m.type==='close'){ctl?.abort();cctl?.abort();idx=null;self.close();return}
 if(!idx)return;
 const mine=idx;
 if(m.type==='resolve'){const out=[];for(const it of m.items){try{out.push(await mine.resolve(it))}catch{out.push({line:0,why:'ext'})}}if(mine===idx)send({t:'resolved',id:m.id,out})}
 else if(m.type==='callers'){cctl?.abort();const c=cctl=new AbortController();try{const res=await mine.callers(m.line,c.signal,pct=>send({t:'cprog',id:m.id,pct}));if(!c.signal.aborted)send({t:'callers',id:m.id,...res})}catch(e){if(!c.signal.aborted)send({t:'callers',id:m.id,error:true})}}
 else if(m.type==='cancel')cctl?.abort();
};
