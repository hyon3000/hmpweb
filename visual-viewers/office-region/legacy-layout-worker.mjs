import {buildLegacyPptSlide} from './legacy-ppt-package.mjs';import {buildHwpSection} from './hwp-section-package.mjs';
const MAX_BYTES=8*1024*1024,ROOT='hmp-legacy-layout-v1';let doc=null,busy=false;
self.onmessage=async({data:m})=>{if(busy){self.postMessage({id:m.id,error:'Busy'});return;}busy=true;try{
 if(m.type==='open'){
  if(!/^[a-z0-9-]{1,80}$/i.test(m.session)||!['ppt','hwp'].includes(m.kind))throw Error('Invalid layout session');
  const root=await (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT,{create:true}),dir=await root.getDirectoryHandle(m.session,{create:true}),handle=await dir.getFileHandle('selected.'+m.kind,{create:true}),disk=await handle.createSyncAccessHandle();let r;
  try{disk.truncate(0);const sink={resize:n=>disk.truncate(n),write(at,b){if(disk.write(b,{at})!==b.length)throw Error('Short OPFS write')}};r=await (m.kind==='ppt'?buildLegacyPptSlide:buildHwpSection)(m.file,m.number,sink,{maxBytes:MAX_BYTES,...(m.kind==='hwp'?{contextBefore:m.contextBefore??0,contextAfter:m.contextAfter??0}:{})});disk.flush();}finally{disk.close();}
  const derived=await handle.getFile();if(derived.size!==r.bytes||derived.size>MAX_BYTES)throw Error('Derived document budget');
  if(m.kind==='ppt'){self.postMessage({id:m.id,...r,file:derived});return;}
  // rHWP only receives the selected section package. Enforce a maximum WASM heap.
  const {capRhwpMemory}=await import('./rhwp-memory-limit.mjs');const {installRhwpWorkerCanvas}=await import('./rhwp-worker-canvas.mjs');installRhwpWorkerCanvas();
  const {default:init,HwpDocument}=await import('../vendor/rhwp/rhwp.js');const response=await fetch(location.protocol==='file:'?new URL('../vendor/rhwp/rhwp_bg.wasm',import.meta.url):new URL('https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/visual-viewers/vendor/rhwp/rhwp_bg.wasm'));if(!response.ok)throw Error('rHWP engine unavailable');const wasm=capRhwpMemory(new Uint8Array(await response.arrayBuffer()),2048);await init({module_or_path:wasm});
  if(typeof HwpDocument.fromFileChunks!=='function')throw Error('Chunked rHWP constructor unavailable');doc=await HwpDocument.fromFileChunks(derived);const pages=doc.pageCount();if(!Number.isSafeInteger(pages)||pages<1)throw Error('Invalid HWP page count');self.postMessage({id:m.id,...r,pages});
 }else if(m.type==='page'){
  if(!doc||!Number.isSafeInteger(m.page)||m.page<1||m.page>doc.pageCount())throw Error('HWP section page');const svg=doc.renderPageSvg(m.page-1);if(typeof svg!=='string'||svg.length>8*1024*1024)throw Error('HWP SVG budget');self.postMessage({id:m.id,svg});
 }else throw Error('Invalid layout request');
 }catch(e){self.postMessage({id:m.id,error:String(e.message??e)})}finally{busy=false}};
