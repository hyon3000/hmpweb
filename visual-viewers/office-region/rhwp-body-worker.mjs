// Optional locally bundled @rhwp/core. No network other than same-origin static assets.
// This upstream engine parses a complete *small* document. It is not a streaming engine.
import {installRhwpWorkerCanvas} from './rhwp-worker-canvas.mjs';
import {readHwpRegion,openHwpRegion} from './hwp-region.mjs?v=cbc97d05';
import {validateFullPdfInput,FULL_PDF_PAGE_SVG_LIMIT} from '../document-pdf-budget.mjs';
import {loadRhwp} from './rhwp-loader.mjs?v=0a33ae7b';
import {slimHwp} from './hwp-slim.mjs?v=f470de5d';
const RHWP_LARGE_HEAP_PAGES=768*1024/64;
let boundedRuntime;
let doc=null,layout=null,busy=false,regionFile=null,regionSession=null,metrics=null,largePdf=false;
const MAXFILE=8*1024*1024,MAXSVG=8*1024*1024;
// The region session keeps an open section cursor (sequential ranges continue): release it when the document changes.
const closeRegion=()=>{regionSession?.close().catch(()=>{});regionFile=regionSession=null};
export const MAX_SMALL_HWP_BYTES=MAXFILE;
export function checkSmallFile(file){if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAXFILE)throw new Error('The document view only works for files up to 8 MiB because it reads the whole file.');}
self.onmessage=async ({data:m})=>{
 if(busy){self.postMessage({id:m.id,error:'Worker busy'});return}
 busy=true;
 try{
  if(m.type==='open'||m.type==='open-full-pdf'){
   if(m.type==='open-full-pdf')validateFullPdfInput(m.file);
   else if(!m.file||!Number.isSafeInteger(m.file.size)||m.file.size<1)checkSmallFile(m.file);
   largePdf=m.type==='open-full-pdf'&&m.file.size>MAXFILE;
   if(!metrics)metrics=installRhwpWorkerCanvas();
   const direct=m.type==='open-full-pdf';
   if(direct&&(doc||boundedRuntime))throw Error('Large PDF export requires a fresh rHWP worker.');
   const {wasm,HwpDocument}=await loadRhwp(direct?RHWP_LARGE_HEAP_PAGES:null);   // one rHWP boot (rhwp-loader.mjs)
   if(direct)boundedRuntime=wasm;
   doc?.free();doc=null;layout=null;closeRegion();
   // The upstream constructor needs a contiguous buffer for both preview and full export.
   if(direct)doc=await HwpDocument.fromFileChunks(m.file);
   else{
    // A big file is not loaded as it is: its text and layout go to the engine with every picture swapped for a small marker (hwp-slim.mjs); the page view puts the real pictures back, one page at a time.
    const src=m.file.size>MAXFILE?(await slimHwp(m.file)).blob:m.file;
    const bytes=new Uint8Array(src.size);
    const chunk=Math.min(65536,Math.max(1,Math.ceil(bytes.length/2)));
    for(let p=0;p<bytes.length;p+=chunk)bytes.set(new Uint8Array(await src.slice(p,Math.min(p+chunk,bytes.length)).arrayBuffer()),p);
    doc=new HwpDocument(bytes);
   }
   const pages=doc.pageCount();if(!Number.isSafeInteger(pages)||pages<1)throw new Error('Invalid page count');
   self.postMessage({id:m.id,pages,metrics:{...metrics,heapBytes:boundedRuntime?.memory.buffer.byteLength}});
  }else if(m.type==='open-region'){
   doc?.free();doc=null;layout=null;closeRegion();regionFile=m.file;regionSession=await openHwpRegion(regionFile);
   const result=await readHwpRegion(regionFile,1,1,8,{session:regionSession});self.postMessage({id:m.id,...result});
  }else if(m.type==='range'){
   if(!regionFile)throw new Error('No HWP region');
   self.postMessage({id:m.id,...await readHwpRegion(regionFile,m.section,m.first,m.first+7,{session:regionSession})});
  }else if(m.type==='page'){
   if(!doc||!Number.isSafeInteger(m.page)||m.page<1||m.page>doc.pageCount())throw new Error('Invalid original page');
   const svg=doc.renderPageSvg(m.page-1),limit=largePdf?FULL_PDF_PAGE_SVG_LIMIT:MAXSVG;
   if(typeof svg!=='string'||!svg||svg.length>limit)throw new Error('Page '+m.page+' exceeds the '+limit/1048576+' Mi-character SVG budget.');
   self.postMessage({id:m.id,svg,metrics:{...metrics,heapBytes:boundedRuntime?.memory.buffer.byteLength}});
  }else if(m.type==='close'){doc?.free();doc=null;layout=null;closeRegion();self.postMessage({id:m.id,closed:true})}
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
