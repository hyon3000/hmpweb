import {hotKernel,HOT_BLOCK} from './hotloops.mjs';
// The worker receives only a fixed-size byte block, never an entire source File.
self.onmessage=async({data:m})=>{try{const b=m.b;if(m.type!=='csv-block'||!(b instanceof Uint8Array)||b.length<1||b.length>HOT_BLOCK)throw Error('Invalid block');const k=await hotKernel(),mask=k.classify(b,m.sep);self.postMessage({id:m.id,b,mask,mode:k.mode},[b.buffer,mask.buffer]);}catch(e){self.postMessage({id:m.id,error:String(e.message??e)})}};
