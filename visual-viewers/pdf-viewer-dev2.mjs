// HMP host adapter; no CDN requests. The supplied container must have a height.
const DEFAULT_VIEWER = new URL('./vendor/pdfjs/web/viewer.html?file=', import.meta.url);
export function mountHmpPdfReader(container, {viewerUrl = DEFAULT_VIEWER.href} = {}) {
  if (!(container instanceof Element)) throw new TypeError('A document viewer container is required');
  const url = new URL(viewerUrl, document.baseURI);
  if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) throw new Error('Serve HMP and the bundled PDF viewer from the same HTTP(S) origin');
  url.searchParams.set('file', '');
  const root = document.createElement('section');
  Object.assign(root.style, {display:'flex', flexDirection:'column', width:'100%', height:'100%', minHeight:'0', minWidth:'0', overflow:'hidden', background:'#303134'});
  const bar = document.createElement('div');
  Object.assign(bar.style, {display:'flex', flexWrap:'wrap', alignItems:'center', gap:'6px', padding:'5px', flex:'0 0 auto', color:'white', font:'13px system-ui'});
  const picker = document.createElement('input'); picker.type='file'; picker.accept='.pdf,application/pdf'; picker.hidden=true;
  const status = document.createElement('span'); status.setAttribute('role','status'); status.style.overflowWrap='anywhere';
  const frame = document.createElement('iframe'); frame.title='PDF document reader';
  Object.assign(frame.style, {display:'block', border:'0', flex:'1 1 0', width:'100%', minHeight:'0', minWidth:'0', background:'#fff', pointerEvents:'auto'});
  frame.allowFullscreen = true;
  let destroyed = false, currentFile = null, sequence = 0, speechToken=0;
  function button(text, action) { const el=document.createElement('button'); el.type='button'; el.textContent=text; el.style.color='#111'; el.addEventListener('click',()=>Promise.resolve().then(action).catch(report)); bar.append(el); return el; }
  function report(error) { status.textContent=String(error?.message || error); }
  button('Open PDF',()=>picker.click());
  button('Save original',()=>{const file=frame.contentWindow?.HMPPdfBridge?.getFile();if(!file) return; const href=URL.createObjectURL(file);const a=document.createElement('a');a.href=href;a.download=file.name||'document.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(href),60000);});
  button('Read current page',()=>readPage());
  button('Stop reading',stopSpeech);
  button('Full screen',()=>root.requestFullscreen());
  bar.append(picker,status);root.append(bar,frame);container.append(root);
  frame.addEventListener('load',()=>{try {frame.contentWindow.addEventListener('hmp-pdf-error',e=>report(e.detail));globalThis.hmpPrint?.hook?.(frame.contentWindow);} catch(e) {report(e);}});
  function configureViewer(event) {
    if(event.detail?.source !== frame.contentWindow) return;
    const options = frame.contentWindow.PDFViewerApplicationOptions;
    options?.set('enableScripting', false);options?.set('localeProperties', {lang:'en-US'});
    options?.set('enableGuessAltText', false);
    options?.set('enableNewAltTextWhenAddingImage', false);
    options?.set('maxCanvasPixels', 4194304);
  }
  document.addEventListener('webviewerloaded',configureViewer);
  frame.src=url.href;
  async function bridge() { for(let i=0;i<300 && !destroyed;i++){const b=frame.contentWindow?.HMPPdfBridge;if(b)return b;await new Promise(r=>setTimeout(r,50));}throw new Error('The PDF viewer failed to start'); }
  function stopSpeech(){speechToken++;if('speechSynthesis' in window) window.speechSynthesis.cancel();}
  async function readPage(){
    if(!('speechSynthesis' in window)) throw new Error('This browser does not support reading aloud');
    stopSpeech(); const token=speechToken;
    const app=frame.contentWindow?.PDFViewerApplication;
    if(!app?.pdfDocument) return;
    const page=await app.pdfDocument.getPage(app.pdfViewer.currentPageNumber);
    const {items}=await page.getTextContent();
    if(token!==speechToken)return;
    const text=items.map(i=>typeof i.str==='string'?i.str+(i.hasEOL?'\n':' '):'').join('').trim();
    if(!text)throw new Error('No text found. Scanned documents need OCR first.');
    const voice=window.speechSynthesis.getVoices().find(v=>v.localService && (/[가-힣]/.test(text)?v.lang.startsWith('ko'):v.lang.startsWith('en')));
    if(!voice)throw new Error('No offline voice is installed on this device');
    const utterance=new SpeechSynthesisUtterance(text);utterance.voice=voice;utterance.lang=voice.lang;window.speechSynthesis.speak(utterance);
  }
  async function open(file){
    if(destroyed) throw new Error('PDF reader is disposed');
    const token=++sequence;stopSpeech();currentFile=file;status.textContent=`${file.name||'PDF'} — opening...`;
    try{const b=await bridge();if(token!==sequence)return;await b.openFile(file);if(token===sequence) status.textContent=file.name||'PDF';}
    catch(error){if(token===sequence) report(error);throw error;}
  }
  picker.addEventListener('change',()=>{const f=picker.files?.[0];picker.value='';if(f)open(f).catch(report);});
  root.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
  root.addEventListener('drop',e=>{const f=e.dataTransfer.files?.[0];if(f && /\.pdf$/i.test(f.name)){e.preventDefault();open(f).catch(report);}});
  return {element:root,open,async close(){sequence++;stopSpeech();currentFile=null;status.textContent='';await (await bridge()).closeFile();},destroy(){destroyed=true;sequence++;stopSpeech();document.removeEventListener('webviewerloaded',configureViewer);try{frame.contentWindow?.HMPPdfBridge?.closeFile().catch(()=>{});}catch{}root.remove();}};
}

// Existing HMP visual-viewer registration contract (drop-in replacement).
export async function mountPdfFile(file, container, {signal}={}) {
  signal?.throwIfAborted();
  if (!file || !file.size) throw new Error('Choose a nonempty PDF file.');
  const viewer = mountHmpPdfReader(container);
  const frame=viewer.element.querySelector('iframe');
  const hideNavigation=()=>{
    try{
      const doc=frame?.contentDocument,app=frame?.contentWindow?.PDFViewerApplication;
      if(!doc)return;
      if(app?.pdfViewer)try{app.pdfViewer.scrollMode=0;}catch{}
      // The viewer CSP (style-src 'self') blocks injected <style> elements, so hide the controls through the CSSOM.
      for(const id of ['previous','next','firstPage','lastPage','pageNumber','pageNumberLabel','secondaryToolbarToggle','secondaryToolbar']){const el=doc.getElementById(id);if(el)el.style.setProperty('display','none','important');}
    }catch{}
  };
  frame?.addEventListener('load',hideNavigation);
  const abort=()=>viewer.destroy();signal?.addEventListener('abort',abort,{once:true});
  try { await viewer.open(file);signal?.throwIfAborted(); }
  catch (error) { signal?.removeEventListener('abort',abort);viewer.destroy();throw error; }
  hideNavigation();
  return () => {signal?.removeEventListener('abort',abort);viewer.destroy()};
}
(globalThis.hmpVisualViewers ??= new Map()).set('pdf', mountPdfFile);

// Office conversions execute inside a same-origin browser WASM engine.
import { openOfficeSession, OFFICE_LAYOUT_LIMIT } from './office-wasm.mjs';
import { mountXlsxRegionPreview } from './office-region/mount-region-preview.mjs';
import { mountOoxmlPreview } from './office-region/mount-ooxml-preview.mjs';
import { mountContinuousOfficeDev2 } from './office-region/mount-continuous-office-dev2.mjs';
import { mountHwpReader } from './office-region/mount-hwp-reader.mjs';
import { mountHwpxWindow as mountLargeHwpxDev2 } from './office-region/mount-hwpx-window-dev2.mjs';
import { mountLegacyRegion } from './office-region/mount-legacy-region.mjs';
export const officeExtensions = new Set('hwp hwpx doc docx docm dot dotx odt ott rtf txt wps wpd html htm fodt xls xlsx xlsm xlsb xlt xltx ods ots csv tsv fods ppt pptx pptm pps ppsx odp otp fodp odg otg fodg vsd vsdx pub'.split(' '));
function extension(file) { return (file.name || '').split('.').at(-1).toLowerCase(); }
export async function mountOfficeWholeLayoutFile(file, container, { signal } = {}) {
  signal?.throwIfAborted();
  if (!officeExtensions.has(extension(file))) throw new Error('This file type is not supported');
  const root=document.createElement('section');
  Object.assign(root.style,{display:'flex',flexDirection:'column',width:'100%',height:'100%',minHeight:'0',overflow:'hidden'});
  const bar=document.createElement('div');
  Object.assign(bar.style,{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'6px',padding:'5px',flex:'0 0 auto'});
  const label=document.createElement('span');label.textContent=file.name+' — getting ready to convert in your browser';
  const input=document.createElement('input');input.type='number';input.min='1';input.value='1';input.style.width='72px';input.setAttribute('aria-label','Original page');
  const prev=document.createElement('button');prev.textContent='Previous range';
  const next=document.createElement('button');next.textContent='Next range';
  const jump=document.createElement('button');jump.textContent='Go to page';
  bar.append(prev,input,jump,next,label);
  const holder=document.createElement('div');Object.assign(holder.style,{flex:'1 1 0',minHeight:'0',overflow:'hidden'});
  root.append(bar,holder);container.append(root);
  const reader=mountHmpPdfReader(holder);
  const frame=holder.querySelector('iframe');
  holder.querySelector('button')?.setAttribute('hidden','');
  frame.addEventListener('load',()=>{
    try{
      const inner=frame.contentDocument;
      for(const id of ['openFile','secondaryOpenFile','fileInput']) {
        const el=inner.getElementById(id);if(el){el.hidden=true;el.disabled=true;}
      }
      frame.contentWindow.addEventListener('drop',e=>{if(e.dataTransfer?.types.includes('Files')){e.preventDefault();e.stopImmediatePropagation();}},true);
    }catch{}
  });
  // The original-file and Open buttons in the inner PDF viewer operate on the converted slice.
  let disposed=false,session=null,start=0,end=0,current=1,busy=false,epoch=0,bus=null,pageListener=null,wheelContainer=null,queuedPage=null;
  function report(e){if(!disposed){label.textContent='Unable to display this page range.';console.debug('Office range:',e);}}
  function setLabel(){label.textContent=`Original page ${current} of ${session.pages??'?'} · converted pages ${start}–${end} (saving, printing and search use this range)`;
    input.value=String(current);prev.disabled=busy||start<=1;next.disabled=busy||(session.pages!==null&&end>=session.pages);jump.disabled=false;}
  function detach(){if(bus&&pageListener)bus.off('pagechanging',pageListener);if(wheelContainer)wheelContainer.removeEventListener('wheel',onWheel);bus=null;wheelContainer=null;}
  function onWheel(e) {
    if(busy||!wheelContainer||e.ctrlKey||!session)return;
    const c=wheelContainer;
    if(e.deltaY>0 && current===end && (session.pages===null||end<session.pages) && c.scrollTop+c.clientHeight>=c.scrollHeight-2) {e.preventDefault();goto(end+1).catch(report);}
    else if(e.deltaY<0&&current===start&&start>1&&c.scrollTop<=2){e.preventDefault();goto(start-1).catch(report);}
  }
  async function goto(value) {
    if(disposed||!session)return;
    const requested=Number(value);
    if(!Number.isSafeInteger(requested)||requested<1)throw new Error('Please enter a valid page number.');
    const page=Math.min(session.pages??Number.MAX_SAFE_INTEGER-10,requested);
    if(busy){queuedPage=page;return;}
    if(start&&page>=start&&page<=end) {
      frame.contentWindow.PDFViewerApplication.pdfViewer.currentPageNumber=page-start+1;
      current=page;setLabel();return;
    }
    busy=true;setLabel();const token=++epoch;
    // Eleven-page aligned blocks. For every current page all resident pages lie within ±10.
    const low=Math.floor((page-1)/11)*11+1,high=Math.min(session.pages??Number.MAX_SAFE_INTEGER,low+10);
    label.textContent=`Converting pages ${low}–${high} to PDF`;
    try {
      const {blob,count}=await session.range(low,high);
      if(disposed||token!==epoch)return;
      if(count<high-low+1) {session.pages=low+count-1; input.max=String(session.pages);}
      const actualHigh=low+count-1;
      if(disposed||token!==epoch||queuedPage!==null)return;
      detach();
      const slice=new File([blob],`${file.name} [${low}-${actualHigh}].pdf`,{type:'application/pdf'});
      await reader.open(slice);
      if(disposed||token!==epoch)return;
      const app=frame.contentWindow.PDFViewerApplication;
      if(!app?.pdfDocument||app.pdfDocument.numPages!==count)throw new Error('The converter returned an unexpected page count');
      await app.pdfViewer.firstPagePromise;
      start=low;end=actualHigh;current=Math.min(page,end);
      app.pdfViewer.currentPageNumber=current-low+1;
      bus=app.eventBus;
      pageListener=evt=>{if(disposed||busy)return;current=start+evt.pageNumber-1;setLabel();};
      bus.on('pagechanging',pageListener);
      wheelContainer=app.pdfViewer.container;wheelContainer.addEventListener('wheel',onWheel,{passive:false});
    } finally {
      busy=false;
      if(!disposed&&session){
        setLabel();
        const pending=queuedPage;queuedPage=null;
        if(pending!==null) queueMicrotask(()=>goto(pending).catch(report));
      }
    }
  }
  prev.onclick=()=>goto(start-1).catch(report);next.onclick=()=>goto(end+1).catch(report);jump.onclick=()=>goto(input.value).catch(report);
  input.addEventListener('keydown',e=>{if(e.key==='Enter')goto(input.value).catch(report);});
  function cleanup(){
    if(disposed)return;
    disposed=true;epoch++;
    signal?.removeEventListener('abort',cleanup);
    session?.close();detach();reader.destroy();root.remove();
  }
  try {
    session=openOfficeSession(file);
    signal?.addEventListener('abort',cleanup,{once:true});
    await goto(1);
    signal?.throwIfAborted();
  } catch(error){cleanup();throw error;}
  return cleanup;
}
// Set by the first LibreOffice out-of-memory in this page session; later documents then skip LibreOffice (when a region preview exists).
let officeOutOfMemory=false;
const OFFICE_NOTE_LOW_MEMORY='This device has little memory, so a quick preview is shown instead of the full layout.';
const OFFICE_NOTE_OOM='LibreOffice ran out of memory, so a quick preview is shown instead of the full layout.';
function officeNote(container,text) {
  container.style.position='relative';
  const note=document.createElement('div');note.setAttribute('role','status');note.textContent=text;
  Object.assign(note.style,{position:'absolute',left:'0',right:'0',bottom:'0',padding:'3px 8px',background:'rgba(0,0,0,.75)',color:'#fff',font:'12px system-ui,sans-serif',pointerEvents:'none',zIndex:'1'});
  container.append(note);
}
// Quality-first for explicitly bounded small documents; region path for large files.
export async function mountOfficeFile(file,container,{signal}={}) {
  signal?.throwIfAborted();
  const ext=extension(file);
  if(ext==='pdf') return mountPdfFile(file,container,{signal});
  if(ext==='hwp'||ext==='hwpx') {
    const cleanup=await mountHwpReader(file,container,{mountPdf:mountPdfFile,signal,mountLargeHwpx:mountLargeHwpxDev2});
    for(const el of container.querySelectorAll('button,input[type="number"]')){
      const label=(el.textContent||el.getAttribute('aria-label')||'').trim().toLowerCase();
      if(el.matches('input[type="number"]')||label==='previous page'||label==='next page'||label==='go')el.hidden=true;
    }
    return cleanup;
  }
  const legacy=['doc','dot','xls','xlt','ppt','pps'].includes(ext);
  if(['xlsx','xlsm','xltx','xls','xlt','ods','ots','fods'].includes(ext)){try{return await (await import('./sheet-view.mjs?v=199')).mountSheetFile(file,container,{signal})}catch(e){signal?.throwIfAborted();console.debug('Sheet grid unavailable; using the page view:',e)}}
  let region=null;
  if(['xlsx','xlsm','xltx'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'xlsx',signal});
  else if(['pptx','pptm','ppsx'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'pptx',signal});
  else if(['odt','ott','fodt'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'odt',signal});
  else if(['ods','ots','fods'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'ods',signal});
  else if(['odp','otp','fodp'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'odp',signal});
  else if(['docx','docm','dotx'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'docx',signal});
  else if(legacy) region=()=>mountContinuousOfficeDev2(file,container,{kind:ext,signal});
  let note='',oomCause=false;
  const lowMemory=typeof navigator.deviceMemory==='number'&&navigator.deviceMemory<=2;
  if(false && file.size<=OFFICE_LAYOUT_LIMIT&&typeof WebAssembly.Suspending==='function'&&typeof WebAssembly.promising==='function'){
    // Low-memory devices, and sessions after one LibreOffice out-of-memory, go straight to the region preview when one exists.
    if(region&&lowMemory)note=OFFICE_NOTE_LOW_MEMORY;
    else if(region&&officeOutOfMemory){note=OFFICE_NOTE_OOM;oomCause=true}
    else try{return await mountOfficeWholeLayoutFile(file,container,{signal});}catch(e){
      signal?.throwIfAborted();
      if(e?.outOfMemory){officeOutOfMemory=true;oomCause=true;if(region)note=OFFICE_NOTE_OOM}
      console.debug('Office layout fallback:',e);
    }
  }
  if(region){try{const cleanup=await region();if(note)officeNote(container,note);return cleanup}catch(e){
    signal?.throwIfAborted();
    console.debug('Office region fallback:',e);
  }}
  throw new Error(oomCause?'Unable to display this document. Try closing other documents or reloading the page.':'Unable to display this document. Try reloading the page or saving the file again.');
}
export async function mountDocumentFile(file,container,options) {
  return extension(file)==='pdf'?mountPdfFile(file,container,options):mountOfficeFile(file,container,options);
}
// Types with no renderer are left unregistered so the router reports them as unsupported; text-like types get text mounts from the page.
const officeNoRenderer=new Set('wps wpd xlsb odg otg fodg vsd vsdx pub txt csv tsv rtf html htm'.split(' '));
for(const ext of officeExtensions) if(!officeNoRenderer.has(ext)) globalThis.hmpVisualViewers.set(ext,mountOfficeFile);
// RTF and HTML are shown as plain text (never executed); the bounded text reader handles both.
const textOnlyMount=async(file,container,opts)=>(await import('./office-region/mount-text-region.mjs')).mountTextRegion(file,container,opts);
for(const ext of ['rtf']) globalThis.hmpVisualViewers.set(ext,textOnlyMount);
// Illustrator (.ai) and EPS: PDF-compatible files open in the PDF reader; older PostScript-based files use
// the streamed legacy viewer (visual-viewers/ai-legacy-viewer.mjs). Loaded on first use only.
export async function mountAiFile(file, container, options = {}) {
  const { mountAiLegacyFile } = await import('./ai-legacy-viewer.mjs');
  return mountAiLegacyFile(file, container, { ...options, pdfMount: mountPdfFile });
}
globalThis.hmpVisualViewers.set('ai', mountAiFile);
globalThis.hmpVisualViewers.set('eps', mountAiFile);
