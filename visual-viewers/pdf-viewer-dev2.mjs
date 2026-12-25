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
  button('Save',()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}));});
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
  // Scanned PDFs: offer text recognition (OCR). Lazy: nothing but this small module is fetched, and the models only after consent.
  let ocr=null;import('./ocr/ocr-ui.mjs?v=08805b78').then(m=>{if(!signal?.aborted)ocr=m.attachOcr({frame,root:viewer.element,container,file,signal});}).catch(e=>console.debug('Text recognition unavailable',e));
  return () => {signal?.removeEventListener('abort',abort);try{ocr?.destroy()}catch{}viewer.destroy()};
}
(globalThis.hmpVisualViewers ??= new Map()).set('pdf', mountPdfFile);

import { mountXlsxRegionPreview } from './office-region/mount-region-preview.mjs?v=99ec1e98';
import { mountOoxmlPreview } from './office-region/mount-ooxml-preview.mjs?v=21447f61';
import { mountContinuousOfficeDev2 } from './office-region/mount-continuous-office-dev2.mjs?v=618266f9';
import { mountHwpReader } from './office-region/mount-hwp-reader.mjs?v=3c495373';
import { mountHwpxWindow as mountLargeHwpxDev2 } from './office-region/mount-hwpx-window-dev2.mjs?v=e3ad6047';
import { mountLegacyRegion } from './office-region/mount-legacy-region.mjs?v=4face1d1';
export const officeExtensions = new Set('hwp hwpx doc docx docm dot dotx odt ott rtf txt html htm fodt xls xlsx xlsm xlt xltx ods ots csv tsv fods ppt pptx pptm pps ppsx odp otp fodp odg otg fodg'.split(' '));
function extension(file) { return (file.name || '').split('.').at(-1).toLowerCase(); }
function officeNote(container,text) {
  container.style.position='relative';
  const note=document.createElement('div');note.setAttribute('role','status');note.textContent=text;
  Object.assign(note.style,{position:'absolute',left:'0',right:'0',bottom:'0',padding:'3px 8px',background:'rgba(0,0,0,.75)',color:'#fff',font:'12px system-ui,sans-serif',pointerEvents:'none',zIndex:'1'});
  container.append(note);
}
// Word documents: page view with real formatting, tables, pictures and equations (any size: pages are streamed). If it cannot
// draw the document, the text is still shown automatically, clearly labelled as text only.
async function mountDocxPageView(file,container,signal) {
  try { return await (await import('./office-region/mount-docx-html.mjs?v=4663b23e')).mountDocxPages(file,container,{signal}); }
  catch(e) { signal?.throwIfAborted(); console.debug('Word page view unavailable; showing text only:',e); }
  const cleanup=await mountContinuousOfficeDev2(file,container,{kind:'docx',signal});
  officeNote(container,'Text only: the page layout of this document could not be drawn, so only its text is shown.');
  return cleanup;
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
  if(['xlsx','xlsm','xltx','xls','xlt','ods','ots','fods'].includes(ext)){try{return await (await import('./sheet-view.mjs?v=956dc741')).mountSheetFile(file,container,{signal})}catch(e){signal?.throwIfAborted();console.debug('Sheet grid unavailable; using the page view:',e)}}
  if(['ppt','pps','pot'].includes(ext)){try{const v=await (await import('./office-region/mount-ppt-pictures.mjs?v=cc1112ae')).mountPptWithPictures(file,container,{signal});if(v)return v}catch(e){signal?.throwIfAborted();console.debug('PPT slide view unavailable; using the text view:',e)}}   // decks with pictures: slides (pictures can be clicked)
  let region=null,pictureView=false;
  if(['xlsx','xlsm','xltx'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'xlsx',signal});
  else if(['pptx','pptm','ppsx'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'pptx',signal});
  else if(['odt','ott','fodt'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'odt',signal});
  else if(['ods','ots','fods'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'ods',signal});
  else if(['odp','otp','fodp'].includes(ext)) region=()=>mountContinuousOfficeDev2(file,container,{kind:'odp',signal});
  else if(['docx','docm','dotx'].includes(ext)) region=()=>mountDocxPageView(file,container,signal);
  else if(legacy&&(ext==='doc'||ext==='dot')) region=async()=>{const c=await (await import('./office-region/mount-legacy-doc.mjs?v=49c82a79')).mountLegacyDoc(file,container,{signal,fallback:()=>mountContinuousOfficeDev2(file,container,{kind:ext,signal})});if(c?.pictures)pictureView=true;return c}; // Word files with pictures: drawn with their pictures; others: text preview
  else if(legacy) region=()=>mountContinuousOfficeDev2(file,container,{kind:ext,signal});
  // These types have no page renderer yet: their text is shown, and the label says so plainly.
  const textOnly=['doc','dot'].includes(ext), odfText=['odt','ott','fodt'].includes(ext);
  if(region){try{const cleanup=await region();if(textOnly&&!pictureView)officeNote(container,'Text only: pictures, tables and page layout are not drawn for this file type.');else if(odfText)officeNote(container,'Pictures are shown under their paragraph; tables and page layout are not drawn for this file type.');return cleanup}catch(e){
    signal?.throwIfAborted();
    console.debug('Office region fallback:',e);
  }}
  throw new Error('Unable to display this document. Try reloading the page or saving the file again.');
}
export async function mountDocumentFile(file,container,options) {
  return extension(file)==='pdf'?mountPdfFile(file,container,options):mountOfficeFile(file,container,options);
}
// Types with no renderer are left unregistered so the router reports them as unsupported; text-like types get text mounts from the page.
const officeNoRenderer=new Set('odg otg fodg txt csv tsv rtf html htm'.split(' '));
for(const ext of officeExtensions) if(!officeNoRenderer.has(ext)) globalThis.hmpVisualViewers.set(ext,mountOfficeFile);
// RTF and HTML are shown as plain text (never executed); the bounded text reader handles both.
const textOnlyMount=async(file,container,opts)=>(await import('./office-region/mount-text-region.mjs?v=cf8711b3')).mountTextRegion(file,container,opts);
for(const ext of ['rtf']) globalThis.hmpVisualViewers.set(ext,textOnlyMount);
// Illustrator (.ai) and EPS: PDF-compatible files open in the PDF reader; older PostScript-based files use
// the streamed legacy viewer (visual-viewers/ai-legacy-viewer.mjs). Loaded on first use only.
export async function mountAiFile(file, container, options = {}) {
  const { mountAiLegacyFile } = await import('./ai-legacy-viewer.mjs');
  return mountAiLegacyFile(file, container, { ...options, pdfMount: mountPdfFile });
}
globalThis.hmpVisualViewers.set('ai', mountAiFile);
globalThis.hmpVisualViewers.set('eps', mountAiFile);
