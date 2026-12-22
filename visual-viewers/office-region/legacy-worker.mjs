import {openLegacyRegion} from './legacy-region.mjs?v=c4160ff2';
let session=null,busy=false;
self.onmessage=async({data:m})=>{if(busy){self.postMessage({id:m.id,error:'Busy'});return}busy=true;try{if(m.type==='open')session=await openLegacyRegion(m.file);if(!session)throw Error('No document');const result=await session.range(m.section??1,m.first??1,m.col??1);self.postMessage({id:m.id,result})}catch(e){self.postMessage({id:m.id,error:String(e?.message??e)})}finally{busy=false}};
