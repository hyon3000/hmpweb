import {hwpKernel,HWP_TEXT_BLOCK} from './hwp-text-kernel.mjs?v=221';
self.onmessage=async({data:m})=>{try{if(!(m.b instanceof Uint8Array)||m.b.length>HWP_TEXT_BLOCK)throw Error('HWP worker block budget');const k=await hwpKernel();self.postMessage({id:m.id,text:k.decode(m.b),mode:k.mode});}catch(e){self.postMessage({id:m.id,error:String(e.message??e)});}};
