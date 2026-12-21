import {hwpKernel,HWP_TEXT_BLOCK} from './hwp-text-kernel.mjs?v=221';
import {workerRpc} from './worker-rpc.mjs?v=221';
// At most two independent text record payloads in flight. CFB/decompression stays sequential.
export function createHwpTextPool({factory=()=>new Worker(new URL('./hwp-text-worker.mjs',import.meta.url),{type:'module'}),parallel=(globalThis.navigator?.hardwareConcurrency??2)>=4,threshold=262144}={}){
 // Each slot is one worker behind the shared request helper (worker-rpc.mjs, 30 s timeout).
 let slots=[],closed=false,busy=false;const stop=()=>{for(const s of slots)s.close();slots=[];};
 function create(){return workerRpc(factory,{timeout:30000,name:'HWP text'})}
 function run(s,b){const copy=b.slice();return s.send({b:copy},{transfer:[copy.buffer]})}
 return {async decode(blocks,signal){if(closed||busy||!blocks.length||blocks.length>2||blocks.some(b=>b.length>HWP_TEXT_BLOCK))throw Error('HWP text batch budget');signal?.throwIfAborted();busy=true;const abort=()=>stop();signal?.addEventListener('abort',abort,{once:true});try{if(parallel&&blocks.length===2&&blocks.reduce((n,b)=>n+b.length,0)>=threshold){try{while(slots.length<2)slots.push(create());const out=await Promise.all(blocks.map((b,i)=>run(slots[i],b)));signal?.throwIfAborted();return out;}catch(e){stop();signal?.throwIfAborted();if(closed)throw e;}}const k=await hwpKernel();signal?.throwIfAborted();return blocks.map(b=>({text:k.decode(b),mode:k.mode}));}finally{busy=false;signal?.removeEventListener('abort',abort);}},close(){closed=true;stop()}};
}
