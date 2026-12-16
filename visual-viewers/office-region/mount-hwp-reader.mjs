import {mountHwpxWindow} from './mount-hwpx-window.mjs';
import {mountOoxmlPreview} from './mount-ooxml-preview.mjs';
import {readSavedHwpPreview} from './hwp-preview.mjs';
import {imageToPdf} from './hwp-raster-pdf.mjs';
const SMALL_LIMIT=8*1024*1024,MAXPIX=4194304;
// No DOM insertion. The SVG is used in image mode, never as executable markup.
export function pageSvgSize(svg,limit=8*1024*1024){
 if(typeof svg!=='string'||svg.length>limit)throw new Error('Invalid page SVG');
 const d=new DOMParser().parseFromString(svg,'image/svg+xml'),r=d.documentElement;
 if(r.localName!=='svg'||r.namespaceURI!=='http://www.w3.org/2000/svg'||d.querySelector('parsererror')||d.doctype)throw new Error('Invalid page SVG');
 const parse=s=>{const m=/^([0-9]+(?:\.[0-9]+)?)(px)?$/.exec(s??'');return m?Number(m[1]):NaN};
 let w=parse(r.getAttribute('width')),h=parse(r.getAttribute('height'));
 const vb=(r.getAttribute('viewBox')??'').trim().split(/[\s,]+/).map(Number);
 if(!(w>0&&h>0)&&vb.length===4&&vb.every(Number.isFinite)){w=vb[2];h=vb[3]}
 if(![w,h].every(n=>Number.isFinite(n)&&n>0&&n<=4096)||w*h>MAXPIX)throw new Error('Page raster budget exceeded');
 return {width:Math.ceil(w),height:Math.ceil(h),widthPt:w*.75,heightPt:h*.75};
}
export async function mountHwpReader(file,container,{mountPdf,signal,mountLargeHwpx=mountHwpxWindow,workerFactory=()=>new Worker(new URL('./rhwp-body-worker.mjs',import.meta.url),{type:'module'})}={}){
 if(/\.hwpx$/i.test(file.name))return mountLargeHwpx(file,container,{signal}).catch(e=>{if(signal?.aborted||e?.name==='AbortError')throw e;console.debug('HWPX open',e);throw new Error('This HWPX file could not be read. It may be empty, damaged, or not a real HWPX document.')});
 if(!mountPdf){({mountPdfFile:mountPdf}=await import('../pdf-viewer.mjs'))}
 const root=document.createElement('section'),bar=document.createElement('div'),holder=document.createElement('div'),status=document.createElement('span');
 Object.assign(root.style,{display:'flex',flexDirection:'column',width:'100%',height:'100%',minHeight:'0',overflow:'hidden'});
 Object.assign(bar.style,{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'6px',padding:'5px'});
 Object.assign(holder.style,{flex:'1 1 0',minHeight:'0',overflow:'hidden',position:'relative'});
 status.setAttribute('role','status');
 const button=t=>{const b=document.createElement('button');b.textContent=t;b.style.color='#111';return b};
 const isHwpx=/\.hwpx$/i.test(file.name),native=button('XML text (experimental)'),saved=button('Saved preview'),body=button('Document view'),region=button('Quick section view'),prev=button('Previous page'),next=button('Next page'),go=button('Go'),input=document.createElement('input');
 const zoom=document.createElement('select');zoom.setAttribute('aria-label','Zoom');zoom.style.color='#111';for(const [v,t] of [['fit','Fit width'],['1','100%'],['1.5','150%'],['2','200%'],['3','300%']]){const o=document.createElement('option');o.value=v;o.textContent=t;zoom.append(o)}zoom.hidden=true;bar.append(zoom);
 const sectionInput=document.createElement('input'),sectionLabel=document.createElement('label');sectionInput.type='number';sectionInput.min='1';sectionInput.value='1';sectionInput.style.width='64px';sectionInput.style.color='#111';sectionInput.setAttribute('aria-label','HWP section number');sectionLabel.textContent='Section';
 input.type='number';input.min='1';input.value='1';input.style.width='72px';input.style.color='#111';input.setAttribute('aria-label','Original page number');
 if(isHwpx)bar.append(native);bar.append(body,region,saved,prev,input,go,next,status);bar.insertBefore(sectionLabel,prev);bar.insertBefore(sectionInput,prev);root.append(bar,holder);container.append(root);
 // Dev2 document navigation is scroll-only. Keep the controls in the internal
 // state machine for compatibility, but never expose page/range navigation UI.
 for(const el of [prev,input,go,next,sectionInput,sectionLabel])el.hidden=true;
 let closed=false,worker=null,pending=null,serial=0,cleanupPdf=null,busy=false,pages=0,page=1,mode='',previewPdf=null,previewUnavailable=false,section=1,first=1,cleanupRegion=null,view=null;
 const ac=new AbortController();
 const report=e=>{if(!closed){status.textContent='Unable to display this part.';console.debug('HWP viewer:',e)}};
 function controls(){
  zoom.hidden=mode!=='rhwp'||!view;zoom.disabled=busy;
  const ranged=mode==='hwp-region';body.disabled=busy||mode==='rhwp'||file.size>SMALL_LIMIT;native.disabled=busy||mode==='layout';region.disabled=busy||mode==='region'||ranged;saved.disabled=busy||previewUnavailable||mode==='preview';
  prev.textContent=ranged?'Previous paragraph':'Previous page';next.textContent=ranged?'Next paragraph':'Next page';prev.disabled=busy||(ranged?first<=1:page<=1||!pages);next.disabled=busy||(!ranged&&(page>=pages||!pages));go.disabled=input.disabled=busy||(!ranged&&!pages);input.value=String(ranged?first:page);if(ranged)input.removeAttribute('max');else input.max=String(pages||1);
  input.setAttribute('aria-label',ranged?'Paragraph number':'Original page number');sectionInput.disabled=busy||!ranged;sectionInput.hidden=!ranged;sectionLabel.hidden=!ranged;
 }
 function disposeWorker(){worker?.terminate();worker=null;const p=pending;pending=null;if(p){clearTimeout(p.timer);p.reject(new DOMException('Worker stopped','AbortError'))}}
 function request(type,args={}){
  if(closed||pending)throw new Error('HWP worker unavailable');
  if(!worker)worker=workerFactory();
  const w=worker,id=++serial;
  return new Promise((resolve,reject)=>{
   const finish=(err,value)=>{if(w!==worker||!pending)return;clearTimeout(pending.timer);pending=null;err?reject(err):resolve(value)};
   const timer=setTimeout(()=>{finish(new Error('Document processing timed out'));w.terminate();if(worker===w){worker=null;pages=0;mode=''}},30000);
   pending={reject,timer};
   w.onmessage=({data:m})=>{if(m.id===id)finish(m.error?new Error(m.error):null,m)};
   w.onerror=e=>finish(new Error(e.message||'HWP WASM worker error'));
   try{w.postMessage({type,id,...args})}catch(e){finish(e)}
  });
 }
 // Do not discard existing preview until the new PDF opens successfully.
 async function show(pdf,label){
  if(closed)return;
  const stage=document.createElement('div');Object.assign(stage.style,{width:'100%',height:'100%',position:'absolute',inset:'0',visibility:'hidden'});
  holder.style.position='relative';holder.append(stage);
  let fn;try{
   fn=await mountPdf(new File([pdf],`${file.name} — ${label}.pdf`,{type:'application/pdf'}),stage);
   if(closed){fn?.();stage.remove();return}
   cleanupRegion?.();cleanupRegion=null;cleanupPdf?.();for(const el of [...holder.children])if(el!==stage)el.remove();
   cleanupPdf=()=>{fn?.();stage.remove()};stage.style.visibility='visible';
  }catch(e){fn?.();stage.remove();throw e}
 }
 function resizeVector(){view?.setZoom(zoom.value)}
 zoom.onchange=resizeVector;
 function setCurrent(n){page=n;status.textContent=`Original page ${n}/${pages} · rendered with rHWP · ${view?.ready(n)?'sharp vector (SVG) output':'rendering this page'}`;controls()}
 function fail(e){console.debug('HWP page:',e);cleanupPdf?.();void fallback([openRegion,openPreview])}
 // rHWP body: one placeholder per page. Only the viewport pages plus one neighbour per side hold an SVG; the rest are released.
 function pageView(size){
  const scroller=document.createElement('div'),column=document.createElement('div'),slots=[],live=new Set();
  let zoomValue=zoom.value,lo=0,hi=-1,queue=[],pumping=false,inflight=-1,dead=false,frame=0;
  scroller.tabIndex=0;scroller.dataset.hmpScroll='hwp-pages';scroller.setAttribute('role','region');scroller.setAttribute('aria-label','Original document pages');
  Object.assign(scroller.style,{position:'absolute',inset:'0',overflow:'auto',background:'#eee'});
  Object.assign(column.style,{position:'relative',display:'flex',flexDirection:'column',alignItems:'center',gap:'10px',padding:'10px 0',boxSizing:'border-box'});
  scroller.append(column);holder.append(scroller);
  for(let i=0;i<pages;i++){const el=document.createElement('div');el.dataset.page=String(i+1);el.textContent=`Page ${i+1}`;Object.assign(el.style,{flex:'none',display:'flex',alignItems:'center',justifyContent:'center',boxSizing:'border-box',background:'#fff',color:'#666',font:'13px system-ui'});column.append(el);slots.push({el,w:size.width,h:size.height,url:null,state:0})}
  // state: 0 empty, 1 wanted or loading, 2 attached
  const inWindow=i=>i>=lo&&i<=hi;
  function layoutSlot(s){const fit=zoomValue==='fit';Object.assign(s.el.style,{width:fit?'100%':`${Math.round(s.w*Number(zoomValue))}px`,maxWidth:fit?`${s.w}px`:'none',aspectRatio:`${s.w} / ${s.h}`})}
  slots.forEach(layoutSlot);
  function release(i){const s=slots[i];if(s.url)URL.revokeObjectURL(s.url);s.url=null;s.state=0;live.delete(i);s.el.replaceChildren(`Page ${i+1}`)}
  function pageAt(y){let a=0,b=slots.length-1;while(a<b){const m=(a+b+1)>>1;if(slots[m].el.offsetTop<=y)a=m;else b=m-1}return a}
  async function attach(i,svg){
   if(dead)return;const s=slots[i],size=pageSvgSize(svg);let url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
   try{
    const img=new Image();img.alt='Original document page';img.src=url;await img.decode();
    if(dead)return;
    s.w=size.width;s.h=size.height;layoutSlot(s);Object.assign(img.style,{display:'block',width:'100%',height:'auto'});
    if(s.url)URL.revokeObjectURL(s.url);s.url=url;url=null;s.state=2;live.add(i);s.el.replaceChildren(img);
    if(i+1===page)setCurrent(page);
   }finally{if(url)URL.revokeObjectURL(url)}
  }
  function sync(){
   frame=0;if(dead||!slots.length)return;
   const top=scroller.scrollTop,bottom=top+scroller.clientHeight,c=pageAt(top+scroller.clientHeight/2);
   let a=pageAt(top);if(a<slots.length-1&&slots[a].el.offsetTop+slots[a].el.offsetHeight<=top)a++;
   lo=Math.max(0,a-1);hi=Math.min(slots.length-1,pageAt(Math.max(top,bottom-1))+1);
   for(const i of [...live])if(!inWindow(i)&&i!==inflight)release(i);
   for(let i=lo;i<=hi;i++)if(slots[i].state===0){slots[i].state=1;live.add(i)}
   queue=[...live].filter(i=>slots[i].state===1&&i!==inflight).sort((a,b)=>Math.abs(a-c)-Math.abs(b-c));
   setCurrent(c+1);void pump();
  }
  async function pump(){
   if(pumping)return;pumping=true;
   try{
    while(!dead&&queue.length){
     const i=queue.shift(),s=slots[i];
     if(s.state!==1||i===inflight)continue;
     if(!inWindow(i)){release(i);continue}
     inflight=i;
     try{const r=await request('page',{page:i+1});if(!dead&&inWindow(i))await attach(i,r.svg)}
     catch(e){
      if(dead||closed)return;
      release(i);
      if(e?.name==='AbortError'){queue=[];return}
      fail(e);return;
     }
     finally{inflight=-1}
     if(dead)return;
     if(!inWindow(i)||s.state!==2)release(i);
    }
   }finally{pumping=false}
  }
  const schedule=()=>{if(!frame&&!dead)frame=requestAnimationFrame(sync)};
  scroller.addEventListener('scroll',schedule,{passive:true});
  const ro=new ResizeObserver(schedule);ro.observe(scroller);
  scroller.addEventListener('keydown',e=>{
   const step=Math.max(40,scroller.clientHeight*.9);
   const moves={PageDown:()=>scroller.scrollBy(0,step),PageUp:()=>scroller.scrollBy(0,-step),Home:()=>{scroller.scrollTop=0},End:()=>{scroller.scrollTop=scroller.scrollHeight}};
   if(e.altKey||e.ctrlKey||e.metaKey||!Object.hasOwn(moves,e.key))return;
   e.preventDefault();moves[e.key]();schedule();
  });
  function dispose(){if(dead)return;dead=true;cancelAnimationFrame(frame);ro.disconnect();queue=[];for(const i of [...live])release(i);scroller.remove()}
  return {scroller,attach,sync,ready:n=>slots[n-1]?.state===2,goto(n){scroller.scrollTop=slots[n-1].el.offsetTop;sync()},setZoom(v){const c=pageAt(scroller.scrollTop+scroller.clientHeight/2);zoomValue=v;slots.forEach(layoutSlot);scroller.scrollTop=slots[c].el.offsetTop;schedule()},dispose};
 }
 async function draw(n){
  if(mode!=='layout'||!pages||!Number.isSafeInteger(n)||n<1||n>pages)throw new Error('Please enter a valid page number.');
  const result=await request('page',{page:n});if(closed)return;await show(result.pdf,`page ${n}`);
  if(closed)return;page=n;status.textContent=`Estimated page ${page}/${pages} · experimental layout from the XML text · tables and fonts may differ · shown as an image`;
 }
 async function action(fn){if(closed||busy)return;busy=true;controls();try{await fn()}catch(e){report(e)}finally{busy=false;controls()}}
 async function openLayout(){
  disposeWorker();pages=0;mode='';status.textContent='Preparing document';
  const r=await request('open-saved-layout',{file});if(closed)return;mode='layout';pages=r.pages;await draw(1);
 }
 async function openBody(){
  disposeWorker();pages=0;mode='';status.textContent='Preparing document';
  const r=await request('open',{file});if(closed)return;pages=r.pages;mode='rhwp';page=1;await startView();
 }
 // Page 1 is rendered first: its size shapes the placeholders. The previous preview stays until this succeeds.
 async function startView(){
  const first=await request('page',{page:1});if(closed)return;
  const size=pageSvgSize(first.svg);
  cleanupRegion?.();cleanupRegion=null;cleanupPdf?.();cleanupPdf=null;for(const el of [...holder.children])el.remove();
  const v=pageView(size);view=v;cleanupPdf=()=>{v.dispose();if(view===v)view=null};
  try{await v.attach(0,first.svg);if(closed)return;v.sync();v.scroller.focus({preventScroll:true})}
  catch(e){cleanupPdf?.();cleanupPdf=null;throw e}
 }
 function displayText(r){
  if(closed)return;const stage=document.createElement('div');Object.assign(stage.style,{height:'100%',overflow:'auto',padding:'12px',whiteSpace:'pre-wrap',overflowWrap:'anywhere'});
  for(const p of r.paragraphs){const line=document.createElement('p');line.textContent=`${p.number}. ${p.text}`;stage.append(line)}
  if(!r.paragraphs.length)stage.textContent='No paragraphs in this range.';
  cleanupPdf?.();cleanupPdf=null;cleanupRegion?.();cleanupRegion=null;holder.replaceChildren(stage);section=r.section;first=r.first;sectionInput.value=String(section);mode='hwp-region';pages=0;
  status.textContent=`Section ${section} · paragraphs ${first}–${first+7} · Text preview, not original layout`;
 }
 async function openRegion(){
  disposeWorker();pages=0;mode='';status.textContent='Preparing section preview';
  if(isHwpx){
   const stage=document.createElement('div');Object.assign(stage.style,{height:'100%',width:'100%',minHeight:'0',position:'absolute',inset:'0',visibility:'hidden'});holder.append(stage);
   let fn;try{fn=await mountOoxmlPreview(file,stage,'hwpx',{awaitFirst:true});if(closed){fn?.();stage.remove();return}cleanupPdf?.();cleanupPdf=null;cleanupRegion?.();for(const el of [...holder.children])if(el!==stage)el.remove();cleanupRegion=()=>{fn?.();stage.remove()};stage.style.visibility='visible';mode='region';status.textContent='Section preview';}catch(e){fn?.();stage.remove();throw e}
  }else{displayText(await request('open-region',{file}))}
 }
 async function openPreview(){if(!previewPdf){if(previewUnavailable)throw new Error('No saved preview');try{const p=await readSavedHwpPreview(file,ac.signal);previewPdf=await imageToPdf(p.blob)}catch(e){previewUnavailable=true;throw e}}await show(previewPdf,'Saved first-page preview');disposeWorker();mode='preview';pages=0;page=1;status.textContent='Saved first-page preview only.';}
 async function fallback(paths){for(const fn of paths){if(closed)return;try{await fn();return}catch(e){console.debug('HWP fallback:',e);disposeWorker();pages=0;mode=''}}
  if(!closed)status.textContent='Unable to display this document.';
 }
 native.onclick=()=>action(()=>fallback([openLayout,...(file.size<=SMALL_LIMIT?[openBody]:[]),openRegion,openPreview]));
 body.onclick=()=>action(()=>fallback([openBody,openRegion,openPreview]));
 region.onclick=()=>action(()=>fallback([openRegion,openPreview]));
 saved.onclick=()=>action(openPreview);
 async function navigate(n){if(mode==='hwp-region'){if(!Number.isSafeInteger(n)||n<1||n>Number.MAX_SAFE_INTEGER-7)throw new Error('Invalid range');displayText(await request('range',{section:Number(sectionInput.value),first:n}));}else{if(!Number.isSafeInteger(n)||n<1||n>pages){status.textContent='Enter a valid page number.';return}if(view){view.goto(n);return}try{await draw(n)}catch(e){console.debug('HWP page:',e);await fallback([openRegion,openPreview])}}}
 prev.onclick=()=>action(()=>navigate(mode==='hwp-region'?Math.max(1,first-8):page-1));next.onclick=()=>action(()=>navigate(mode==='hwp-region'?first+8:page+1));go.onclick=()=>{const n=Number(input.value);return action(()=>navigate(n))};sectionInput.onchange=()=>action(()=>navigate(1));
 input.onkeydown=e=>{if(e.key==='Enter')go.click()};
 busy=true;controls();
 try{
  if(file.size<=SMALL_LIMIT)try{await openPreview()}catch(e){console.debug('HWP saved preview:',e)}
  await fallback([...(file.size<=SMALL_LIMIT?[openBody]:[]),...(isHwpx?[openLayout]:[]),openRegion,openPreview]);
 }finally{busy=false;controls()}
 return ()=>{closed=true;ac.abort();disposeWorker();cleanupPdf?.();cleanupRegion?.();root.remove()};
}
