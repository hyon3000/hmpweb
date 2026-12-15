// Optional locally bundled @rhwp/core. No network other than same-origin static assets.
// This upstream engine parses a complete *small* document. It is not a streaming engine.
import {readHwpxSavedLayout,renderHwpxLayoutModel} from './hwpx-saved-layout.mjs';
import {installRhwpWorkerCanvas} from './rhwp-worker-canvas.mjs';
import {readHwpRegion,openHwpRegion} from './hwp-region.mjs';
import {validateFullPdfInput,FULL_PDF_PAGE_SVG_LIMIT} from '../document-pdf-budget.mjs';
import {capRhwpMemory} from './rhwp-memory-limit.mjs';
const RHWP_LARGE_HEAP_PAGES=768*1024/64;
let boundedRuntime;
let doc=null,layout=null,busy=false,regionFile=null,regionSession=null,metrics=null,largePdf=false;
const MAXFILE=8*1024*1024,MAXSVG=8*1024*1024;
export const MAX_SMALL_HWP_BYTES=MAXFILE;
export function checkSmallFile(file){if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAXFILE)throw new Error('The document view only works for files up to 8 MiB because it reads the whole file.');}
self.onmessage=async ({data:m})=>{
 if(busy){self.postMessage({id:m.id,error:'Worker busy'});return}
 busy=true;
 try{
  if(m.type==='open-saved-layout'){
   if(!/\.hwpx$/i.test(m.file?.name??''))throw new Error('Saved-layout engine requires HWPX');
   const next=await readHwpxSavedLayout(m.file);
   doc?.free();doc=null;regionFile=regionSession=null;layout=next;self.postMessage({id:m.id,pages:layout.pages,estimated:true,warnings:layout.warnings});
  }else if(m.type==='open'||m.type==='open-full-pdf'){
   if(m.type==='open-full-pdf')validateFullPdfInput(m.file);
   else checkSmallFile(m.file);
   largePdf=m.type==='open-full-pdf'&&m.file.size>MAXFILE;
   if(!metrics)metrics=installRhwpWorkerCanvas();
   const {default:init,HwpDocument}=await import('../vendor/rhwp/rhwp.js');
   const wasmUrl=location.protocol==='file:'?new URL('../vendor/rhwp/rhwp_bg.wasm',import.meta.url):new URL('https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/visual-viewers/vendor/rhwp/rhwp_bg.wasm');
   const direct=m.type==='open-full-pdf';
   if(direct){
    if(doc||boundedRuntime)throw Error('Large PDF export requires a fresh rHWP worker.');
    const response=await fetch(wasmUrl);
    if(!response.ok)throw Error('Could not load the bounded rHWP engine.');
    const binary=capRhwpMemory(new Uint8Array(await response.arrayBuffer()),RHWP_LARGE_HEAP_PAGES);
    boundedRuntime=await init({module_or_path:binary});
   }else await init({module_or_path:wasmUrl});
   doc?.free();doc=null;layout=null;regionFile=regionSession=null;
   // The upstream constructor needs a contiguous buffer for both preview and full export.
   if(direct)doc=await HwpDocument.fromFileChunks(m.file);
   else{
    const bytes=new Uint8Array(m.file.size);
    const chunk=Math.min(65536,Math.max(1,Math.ceil(bytes.length/2)));
    for(let p=0;p<bytes.length;p+=chunk)bytes.set(new Uint8Array(await m.file.slice(p,Math.min(p+chunk,bytes.length)).arrayBuffer()),p);
    doc=new HwpDocument(bytes);
   }
   const pages=doc.pageCount();if(!Number.isSafeInteger(pages)||pages<1)throw new Error('Invalid page count');
   self.postMessage({id:m.id,pages,metrics:{...metrics,heapBytes:boundedRuntime?.memory.buffer.byteLength}});
  }else if(m.type==='open-region'){
   doc?.free();doc=null;layout=null;regionFile=m.file;regionSession=await openHwpRegion(regionFile);
   const result=await readHwpRegion(regionFile,1,1,8,{session:regionSession});self.postMessage({id:m.id,...result});
  }else if(m.type==='range'){
   if(!regionFile)throw new Error('No HWP region');
   self.postMessage({id:m.id,...await readHwpRegion(regionFile,m.section,m.first,m.first+7,{session:regionSession})});
  }else if(m.type==='page'){
   if(layout){const r=await renderHwpxLayoutModel(layout,{page:m.page,viewport:m.viewport});self.postMessage({id:m.id,pdf:r.pdf,details:r.details});return;}
   if(!doc||!Number.isSafeInteger(m.page)||m.page<1||m.page>doc.pageCount())throw new Error('Invalid original page');
   const svg=doc.renderPageSvg(m.page-1),limit=largePdf?FULL_PDF_PAGE_SVG_LIMIT:MAXSVG;
   if(typeof svg!=='string'||!svg||svg.length>limit)throw new Error('Page '+m.page+' exceeds the '+limit/1048576+' Mi-character SVG budget.');
   self.postMessage({id:m.id,svg,metrics:{...metrics,heapBytes:boundedRuntime?.memory.buffer.byteLength}});
  }else if(m.type==='close'){doc?.free();doc=null;layout=null;regionFile=regionSession=null;self.postMessage({id:m.id,closed:true})}
  else throw new Error('Unknown request');
 }catch(e){
  const reason=String(e?.message??e);
  const error=boundedRuntime&&(e instanceof WebAssembly.RuntimeError||/allocat|out of memory/i.test(reason))
   ? 'The rHWP engine failed within the large-export WASM heap budget (768 MiB): '+reason
   : reason;
  self.postMessage({id:m.id,error});
 }
 finally{busy=false}
};
