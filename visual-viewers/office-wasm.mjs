// HMP static Office adapter, no local server or network document upload.
import { validateFullPdfInput, FULL_PDF_BLOCK_SIZE } from './document-pdf-budget.mjs';
import { receiveOfficePdf } from './office-pdf-chunks.mjs';
import { inspectStagedPdf } from './staged-pdf-inspection.mjs';
// Same-origin engine: a service worker can only be registered for a same-origin script. Only the large bin/*.gz are read from hmpweb_storage (by the worker).
const engineBase = new URL('./vendor/office-wasm/', import.meta.url);
const OFFICE_STORAGE_BASE = location.protocol==='file:' ? null : 'https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/visual-viewers/vendor/office-wasm/';
const pdfBase = new URL('./vendor/pdfjs/build/', import.meta.url);
const version = 'v0.2.0';
// Explicit small-document compatibility limit; large inputs use region engines.
export const OFFICE_LAYOUT_LIMIT=8*1024*1024;
let boot, chain = Promise.resolve();
const groups = [
  ['writer_pdf_Export','doc docx docm dot dotx odt ott rtf txt wps wpd html htm fodt'],
  ['calc_pdf_Export','xls xlsx xlsm xlsb xlt xltx ods ots csv tsv fods'],
  ['impress_pdf_Export','ppt pptx pptm pps ppsx odp otp fodp'],
  ['draw_pdf_Export','odg otg fodg vsd vsdx pub']
];
export function rangeFilter(ext, start, end) {
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end<start||end-start>10)
    throw new RangeError('Invalid PDF page range (up to 11 pages)');
  const filter=groups.find(([,extensions])=>extensions.split(' ').includes(ext))?.[0];
  if(!filter)throw new Error('This file type is not supported: '+ext);
  return 'pdf:'+filter+':'+JSON.stringify({PageRange:{type:'string',value:`${start}-${end}`}});
}
async function prepare() {
  if(!isSecureContext||!navigator.serviceWorker)throw new Error('Opening Office documents needs HTTPS and Service Workers; please use a recent Chrome, Edge or Firefox.');
  if(typeof WebAssembly.Suspending!=='function'||typeof WebAssembly.promising!=='function')
    throw new Error('This browser cannot open Office documents. Please use a recent Chrome or Edge (137+) or Firefox (153+). Everything else still works.');
  if(typeof DecompressionStream!=='function')throw new Error('Your browser is too old to open Office documents. Please update it.');
  const manifest=await fetch(new URL('assets.json',engineBase),{cache:'no-cache'});
  if(!manifest.ok)throw new Error('The Office viewer files are not installed.');
  const data=await manifest.json();
  if(data.version!==version)throw new Error('The Office viewer is out of date. Please reload the page.');
  const swURL=new URL('office-assets-sw.js',engineBase);if(OFFICE_STORAGE_BASE)swURL.searchParams.set('storage',OFFICE_STORAGE_BASE);
  const reg=await navigator.serviceWorker.register(swURL,{scope:engineBase.href,updateViaCache:'none'});
  // navigator.serviceWorker.ready refers to the parent scope, not this engine scope.
  const until=Date.now()+30000;
  while(!reg.active || reg.active.state!=='activated') {
    if(Date.now()>until)throw new Error('Could not start the Office viewer. Please reload the page.');
    await new Promise(r=>setTimeout(r,100));
  }
}
function ensure() {
  return boot??=(prepare().catch(e=>{boot=null;throw e;}));
}
function run(file,filter,signal,{fullPdf=false,write}={}) {
  const job=async()=>{
    signal.throwIfAborted();
    await ensure();signal.throwIfAborted();
    const ext=file.name.split('.').at(-1).toLowerCase();
    const name='document.'+ext; // no untrusted file paths
    if(!fullPdf&&file.size>OFFICE_LAYOUT_LIMIT)throw new Error('Region view required');
    signal.throwIfAborted();
    const frame=document.createElement('iframe');
    frame.hidden=true;frame.title='Office WASM conversion';
    const url=new URL('engine.html',engineBase);url.searchParams.set('v',version);
    frame.src=url.href;
    const id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      let done=false,sent=false;
      function finish(error,value){
        if(done)return;done=true;clearTimeout(timer);window.removeEventListener('message',onMessage);
        signal.removeEventListener('abort',cancel);frame.remove();
        if(error)reject(error);else resolve(value);
      }
      function cancel(){finish(signal.reason??new DOMException('Aborted','AbortError'));}
      const timer=setTimeout(()=>finish(new Error('Office conversion took too long')), (write ? 5 : 3)*60*1000);
      const receive = write && receiveOfficePdf(write, data => {
        if (!done) frame.contentWindow.postMessage({...data,id},engineBase.origin);
      }, finish, signal, FULL_PDF_BLOCK_SIZE);
      function onMessage(e){
        if(e.origin!==engineBase.origin||e.source!==frame.contentWindow||!e.data)return;
        const d=e.data;
        if(d.id===id&&receive?.(d))return;
        if(d.type==='lo-ready'&&!sent){
          sent=true;
          const args=['--headless','--norestore','--convert-to',filter,'--outdir','/tmp/out','/tmp/in/'+name];
          frame.contentWindow.postMessage({type:'lo-run',id,args,files:[{name,blob:file}],fullPdf,chunkedPdf:!!write},engineBase.origin);
        }else if(d.type==='lo-done'&&d.id===id){
          const result=d.files?.find(f=>f.name==='document.pdf'&&Object.prototype.toString.call(f.bytes)==='[object ArrayBuffer]');// realm-safe: postMessage-cloned ArrayBuffers fail instanceof across realms (Firefox)
          if(d.code!==0||!result?.bytes.byteLength){
            const error=new Error(fullPdf?'LibreOffice could not produce a full PDF for this document.':'Could not convert the selected pages to PDF (check the page range or file type)');
            // The engine reports wasm allocation failures in its log (e.g. "InternalError: out of memory").
            error.outOfMemory=/out of memory|memory access out of bounds|Cannot enlarge memory|Cannot grow memory|OOM|allocation failed/i.test((d.log||[]).join('\n'));
            if(fullPdf&&error.outOfMemory)error.message='LibreOffice ran out of memory or trapped in its fixed WASM heap (1 GiB). Save the original document or convert it with desktop LibreOffice.';
            else if(fullPdf&&d.inputError)error.message=d.inputError;
            finish(error);
          }
          else if(write)finish(new Error('The installed Office engine did not provide chunked PDF output.'));
          else finish(null,result.bytes);
        }
      }
      signal.addEventListener('abort',cancel,{once:true});window.addEventListener('message',onMessage);
      if(signal.aborted){cancel();return;}
      document.body.append(frame);
    });
  };
  const task=chain.then(job,job);
  chain=task.catch(()=>{});
  return task;
}
async function inspectPdf(bytes,limit){
  await import('./pdfjs-compat.mjs');
  const pdf=await import(new URL('pdf.mjs',pdfBase).href);
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdfjs-worker-compat.mjs',import.meta.url).href;
  // retain output via Blob before transferring the ArrayBuffer to the PDF worker
  const blob=new Blob([bytes],{type:'application/pdf'});
  const task=pdf.getDocument({data:new Uint8Array(bytes),disableAutoFetch:true,disableStream:true,isEvalSupported:false});
  try{
    const doc=await task.promise,count=doc.numPages;
    if(!Number.isSafeInteger(count)||count<1||count>limit)
      throw new Error('The PDF converter returned an unexpected page range');
    return {blob,count};
  }finally{await task.destroy();}
}
export async function exportOfficePdf(file, signal, write) {
  const ext = file.name.split('.').at(-1).toLowerCase();
  const filter = groups.find(([, extensions]) => extensions.split(' ').includes(ext))?.[0];
  if (!filter) throw new Error('PDF conversion is unavailable for .' + ext + '.');
  validateFullPdfInput(file, signal);
  const bytes = await run(file, 'pdf:' + filter, signal, {fullPdf:true, write});
  signal.throwIfAborted();
  if (write) return;
  const { blob } = await inspectPdf(bytes, Infinity);
  signal.throwIfAborted();
  return blob;
}

export async function validateStagedOfficePdf(file, signal) {
  await import('./pdfjs-compat.mjs');
  const pdf=await import(new URL('pdf.mjs',pdfBase).href);
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdfjs-worker-compat.mjs',import.meta.url).href;
  return inspectStagedPdf(file, signal, pdf, FULL_PDF_BLOCK_SIZE);
}

export function openOfficeSession(file) {
  if(!file?.size)throw new Error('This file is empty.');
  if(file.size>OFFICE_LAYOUT_LIMIT)throw new Error('Region view required');
  const controller=new AbortController();
  const ext=file.name.split('.').at(-1).toLowerCase();
  return {
    pages:null,
    async range(start,end){
      controller.signal.throwIfAborted();
      const bytes=await run(file,rangeFilter(ext,start,end),controller.signal);
      controller.signal.throwIfAborted();
      const result=await inspectPdf(bytes,end-start+1);
      controller.signal.throwIfAborted();
      return result;
    },
    close(){controller.abort();}
  };
}
