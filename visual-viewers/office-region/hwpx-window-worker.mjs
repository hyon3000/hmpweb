// Isolated rHWP window worker. Never hand the original large HWPX to the WASM constructor.
import {buildHwpxWindow} from './hwpx-window-package.mjs';
import {installRhwpWorkerCanvas} from './rhwp-worker-canvas.mjs';
import {capRhwpMemory} from './rhwp-memory-limit.mjs';
const HEAP_PAGES=2048,SVG_LIMIT=40*1048576;
let doc=null,runtime=null,busy=false,broken=false;
async function boot(){
 if(runtime)return runtime;
 installRhwpWorkerCanvas();const {default:init,HwpDocument}=await import('../vendor/rhwp/rhwp.js');
 const url=location.protocol==='file:'?new URL('../vendor/rhwp/rhwp_bg.wasm',import.meta.url):new URL('https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/visual-viewers/vendor/rhwp/rhwp_bg.wasm'),res=await fetch(url);
 if(!res.ok)throw Error('rHWP engine unavailable');
 const wasm=await init({module_or_path:capRhwpMemory(new Uint8Array(await res.arrayBuffer()),HEAP_PAGES)});
 return runtime={wasm,HwpDocument};
}
function render(page){if(!doc||!Number.isSafeInteger(page)||page<1||page>doc.pageCount())throw Error('Invalid local page');const svg=doc.renderPageSvg(page-1);if(typeof svg!=='string'||!svg.startsWith('<svg')||svg.length>SVG_LIMIT)throw Error('HWPX page SVG exceeds rendering budget');return svg}
self.onmessage=async({data:m})=>{
 if(busy||broken){self.postMessage({id:m.id,error:'HWPX worker unavailable'});return}busy=true;
 try{
  if(m.type==='open'){
   if(doc)throw Error('Use a fresh worker for each HWPX window');
   // Shrink only budget failures; a malformed file must not be mistaken for a small window.
   let w,usedCount;for(let count=m.count??32;count>=1;count=Math.floor(count/2)){try{w=await buildHwpxWindow(m.file,m.section,m.first,{count});usedCount=count;break}catch(e){if(count===1||!/budget/i.test(String(e?.message)))throw e}}
   if(!w)throw Error('HWPX window unavailable');const engine=await boot();doc=await engine.HwpDocument.fromFileChunks(w.blob);const pages=doc.pageCount();if(!Number.isSafeInteger(pages)||pages<1||pages>4096)throw Error('HWPX local page count budget');
   const {blob,...details}=w;const page=m.lastPage?pages:1;self.postMessage({id:m.id,...details,countHint:usedCount,pages,page,svg:m.metadataOnly?null:render(page),heapBytes:engine.wasm.memory.buffer.byteLength});
  }else if(m.type==='page'){self.postMessage({id:m.id,page:m.page,svg:render(m.page),heapBytes:runtime.wasm.memory.buffer.byteLength});}
  else throw Error('Unknown HWPX request');
 }catch(e){broken=true;self.postMessage({id:m.id,error:String(e?.message??e)});/* wasm panic can leave borrowed objects: terminate worker rather than freeing or reusing it */}
 finally{busy=false}
};
