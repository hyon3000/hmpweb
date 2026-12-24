// Dev2-only continuous document view.  It deliberately keeps a small number
// of logical ranges alive; the document-specific readers remain bounded.
import {openRegionSession} from './region-client.mjs?v=319d94d0';

const LIVE=5, AHEAD=900, CHUNK=8;
const isSlide=k=>k==='pptx'||k==='odp';
const isSheet=k=>k==='xlsx'||k==='ods';
// Newer pdf.js: a document proxy has no destroy(); the loading task owns it.
const killDoc=d=>{try{const t=d?.loadingTask;const r=t?.destroy?t.destroy():d?.destroy?.();r?.catch?.(()=>{})}catch{}};

function shell(container,label){
  const root=document.createElement('section'),status=document.createElement('div'),holder=document.createElement('div'),column=document.createElement('div');
  Object.assign(root.style,{height:'100%',width:'100%',display:'flex',flexDirection:'column',minHeight:'0',overflow:'hidden'});
  Object.assign(status.style,{flex:'0 0 auto',padding:'5px',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'});
  Object.assign(holder.style,{position:'relative',flex:'1 1 0',minHeight:'0',overflow:'auto',background:'#ddd'});
  Object.assign(column.style,{display:'flex',flexDirection:'column',alignItems:'center',gap:'10px',padding:'10px 0'});
  status.textContent=label;holder.append(column);root.append(status,holder);container.append(root);return {root,status,holder,column};
}

export async function mountContinuousOfficeDev2(file,container,{kind='docx',sheetPart,sharedPart,signal}={}){
  signal?.throwIfAborted();
  if(kind==='pptx'){try{const {mountPptxPages}=await import('./mount-pptx-pages-dev2.mjs?v=a5b61281');return await mountPptxPages(file,container,{signal});}catch(e){if(signal?.aborted||e.name==='AbortError')throw e;console.warn('Native slide layout unavailable; using existing bounded preview:',e.message);}}
  await import('../pdfjs-compat.mjs');
  const pdfjs=await import('../vendor/pdfjs/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('../pdfjs-worker-compat.mjs',import.meta.url).href;
  const ui=shell(container,`${file.name} · continuous scroll`);
  if(kind==='odt'||kind==='odp')ui.root.dataset.hmpOdfView=kind; // the picture editor reads the pictures of these views (pic-scan/odf.mjs)
  let session=null,worker=null,closed=false,serial=0,painting=false,frame=0,done=false;
  const live=new Map();let queue=[];
  const descriptors=[];
  const pageHeight=isSlide(kind)?720:isSheet(kind)||kind==='xls'?760:1056, pageWidth=isSlide(kind)?1280:isSheet(kind)||kind==='xls'?1200:816;
  function descriptor(n){const el=document.createElement('div');el.dataset.hmpPage=String(n);el.dataset.live='false';el.textContent=`${isSlide(kind)?'Slide':'Range'} ${n}`;Object.assign(el.style,{width:`${pageWidth}px`,maxWidth:'100%',height:`${pageHeight}px`,flex:'none',display:'flex',alignItems:'center',justifyContent:'center',background:'#fff',color:'#666',font:'13px system-ui'});ui.column.append(el);const d={n,el};descriptors.push(d);return d}
  function release(d){const m=live.get(d);if(m){killDoc(m.doc);live.delete(d)}d.el.style.height=`${pageHeight}px`;d.el.replaceChildren(`${isSlide(kind)?'Slide':'Range'} ${d.n}`);d.el.dataset.live='false';d.el.hmpOdfPics=null}
  function near(d){const t=ui.holder.scrollTop,b=t+ui.holder.clientHeight;return d.el.offsetTop+d.el.offsetHeight>=t-AHEAD&&d.el.offsetTop<=b+AHEAD}
  function requestLegacy(type,args){if(!worker)worker=new Worker(new URL('./legacy-worker.mjs?v=01a9f587',import.meta.url),{type:'module'});const id=++serial;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{reject(Error('Document processing timed out'));worker?.terminate();worker=null},120000);const on=({data:m})=>{if(m.id!==id)return;clearTimeout(timer);worker.removeEventListener('message',on);m.error?reject(Error(m.error)):resolve(m.result)};worker.addEventListener('message',on);worker.postMessage({id,type,...args})})}
  async function pdfCanvas(blob,w=pageWidth,h=pageHeight,text=false,drawSize=null){const doc=await pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),disableAutoFetch:true,isEvalSupported:false}).promise;try{const page=await doc.getPage(1),vp=page.getViewport({scale:1}),cw=Math.ceil(vp.width),ch=Math.ceil(vp.height);if(!(cw>0&&ch>0&&cw<=4096&&ch<=4096&&cw*ch<=4194304))throw Error('Rendered page exceeds the canvas budget');const c=document.createElement('canvas');c.width=cw;c.height=ch;c.style.cssText='position:relative;inset:auto;touch-action:auto;display:block;width:100%;height:auto';await page.render({canvas:c,viewport:vp}).promise;if(text){const wrap=document.createElement('div');wrap.style.cssText='position:relative;width:100%';wrap.append(c);try{const tl=await import('./text-layer.mjs');if(Array.isArray(text))tl.addRunsTextLayer(text,drawSize?drawSize.w:cw,drawSize?drawSize.h:ch,wrap);else await tl.addPdfTextLayer(pdfjs,page,vp,wrap)}catch{}return {c:wrap,doc}}return {c,doc}}catch(e){killDoc(doc);throw e}}
  function textBlock(r,d){const box=document.createElement('div');Object.assign(box.style,{width:'min(100%,816px)',minHeight:'100%',boxSizing:'border-box',padding:'28px',background:'#fff',color:'#111',whiteSpace:'pre-wrap',overflowWrap:'anywhere',font:'14px system-ui'});if(r.kind==='xls'){const table=document.createElement('table');table.style.borderCollapse='collapse';for(const c of r.cells??[]){let tr=table.querySelector(`tr[data-r="${c.row}"]`);if(!tr){tr=document.createElement('tr');tr.dataset.r=c.row;table.append(tr)}const td=document.createElement('td');td.textContent=String(c.value??'');td.style.cssText='border:1px solid #aaa;padding:4px;min-width:72px';tr.append(td)}box.append(table)}else box.textContent=(r.text||r.paragraphs?.map(p=>p.text).join('\n')||r.text||'No text found.');return box}
  async function render(d){if(closed||done||!near(d)||live.has(d))return;let r,visual;
    if(isSlide(kind)||kind==='docx'||kind==='odt'||kind==='ott'||kind==='fodt'||kind==='odp'){
      if(!session)session=openRegionSession(file,{kind,sheetPart,sharedPart});
      const first=isSlide(kind)?d.n:(d.n-1)*CHUNK+1;
      r=await session.render({x:0,y:0,w:pageWidth,h:kind==='docx'?160:pageHeight,scale:1,slide:isSlide(kind)?d.n:1,section:1,first,last:isSlide(kind)?d.n:first+CHUNK-1,realWidth:kind==='odt',realSize:kind==='odp'});
      if(closed||!near(d))return;visual=await pdfCanvas(r.pdf,pageWidth,pageHeight,r.textRuns||true,r.details?.drawSize||null)
    }else if(isSheet(kind)){
      if(!session)session=openRegionSession(file,{kind,sheetPart,sharedPart});
      r=await session.render({x:0,y:(d.n-1)*720,w:1200,h:720,scale:1,colWidth:100,rowHeight:24});
      if(closed||!near(d))return;visual=await pdfCanvas(r.pdf,pageWidth,pageHeight,r.textRuns||true)
    }else{
      const first=kind==='xls'?(d.n-1)*32+1:d.n;
      r=await requestLegacy(d.n===1?'open':'range',d.n===1?{file}:{section:1,first,col:1});
      if(closed||!near(d))return;visual={c:textBlock(r,d)}
    }
    if(!near(d)){killDoc(visual.doc);return}d.el.style.height='auto';d.el.replaceChildren(visual.c);d.el.dataset.live='true';if(kind==='odt'||kind==='odp')d.el.hmpOdfPics={kind,boxes:r.details?.boxes??[],tops:r.details?.tops??[],textLeft:r.details?.textLeft??48,real:!!(r.details?.layout||r.details?.slideReal)};live.set(d,visual);ui.status.textContent=`${file.name} · scroll to read · ${live.size} nearby ranges`;
    const empty=(!r)||(r.details?.paragraphs&&r.details.paragraphs.length===0)||(r.kind==='doc'&&!(r.text||r.paragraphs?.length))||(r.kind==='ppt'&&!(r.text||r.total&&d.n<=r.total))||(Number.isSafeInteger(r.total)&&d.n>=r.total);
    if(empty)done=true;
  }
  // Print source: any logical page n can be rendered on demand (nothing else is loaded); legacy text kinds fall back to the pages on screen.
  if(isSlide(kind)||isSheet(kind)||kind==='docx'||kind==='odt'||kind==='ott'||kind==='fodt'){ui.root.hmpPrintSource={count:null,
    current(){const m=ui.holder.scrollTop+ui.holder.clientHeight/2;let best=1,bd=Infinity;for(const d of descriptors){const dd=Math.abs(d.el.offsetTop+d.el.offsetHeight/2-m);if(dd<bd){bd=dd;best=d.n}}return best},
    async render(n){if(closed)return null;if(!session)session=openRegionSession(file,{kind,sheetPart,sharedPart});let r;
      if(isSheet(kind))r=await session.render({x:0,y:(n-1)*720,w:1200,h:720,scale:1,colWidth:100,rowHeight:24});
      else{const first=isSlide(kind)?n:(n-1)*CHUNK+1;r=await session.render({x:0,y:0,w:pageWidth,h:pageHeight,scale:1,slide:isSlide(kind)?n:1,section:1,first,last:isSlide(kind)?n:first+CHUNK-1});}
      if(!r||(r.details?.paragraphs&&r.details.paragraphs.length===0)||(Number.isSafeInteger(r.total)&&n>r.total))return null;
      const v=await pdfCanvas(r.pdf);killDoc(v.doc);return v.c}};}
  async function pump(){if(painting||closed)return;painting=true;try{while(queue.length&&!closed){const d=queue.shift();if(!near(d)||live.has(d))continue;try{await render(d)}catch(e){if(!closed&&e?.name!=='AbortError'){done=true;const firstFailed=d.n===1&&!live.size;ui.status.textContent=firstFailed?`${file.name} · could not be read`:`${file.name} · end of document or unsupported range`;if(firstFailed){const why=String(e?.message||e||'').replace(/\s+/g,' ').slice(0,160);const msg=`This file could not be shown yet. It may be empty, damaged, or protected (${file.name}).${why?` Details: ${why}`:''}`;d.el.replaceChildren(msg);container.dispatchEvent(new CustomEvent('hmp-viewer-failed',{detail:msg}))}console.debug('continuous document range',e)}}}}finally{painting=false}}
  function sync(){if(closed)return;const t=ui.holder.scrollTop,b=t+ui.holder.clientHeight,c=t+ui.holder.clientHeight/2;const wanted=descriptors.filter(near).sort((a,b)=>Math.abs(a.el.offsetTop+a.el.offsetHeight/2-c)-Math.abs(b.el.offsetTop+b.el.offsetHeight/2-c)).slice(0,LIVE);queue=queue.filter(d=>wanted.includes(d)&&!live.has(d));for(const d of wanted)if(!live.has(d)&&!queue.includes(d))queue.push(d);for(const d of [...live.keys()])if(!wanted.includes(d))release(d);const last=descriptors.at(-1);if(!done&&last&&last.el.offsetTop< b+AHEAD){for(let i=0;i<4;i++)descriptor(descriptors.length+1)}ui.status.textContent=`${file.name} · scroll to read · ${live.size} nearby ranges`;queue.sort((a,b)=>Math.abs(a.el.offsetTop-(t+ui.holder.clientHeight/2))-Math.abs(b.el.offsetTop-(t+ui.holder.clientHeight/2)));void pump()}
  function cleanup(){if(closed)return;closed=true;cancelAnimationFrame(frame);signal?.removeEventListener('abort',cleanup);ro.disconnect();session?.close();worker?.terminate();for(const d of [...live.keys()])release(d);ui.root.remove()}
  const ro=new ResizeObserver(sync);signal?.addEventListener('abort',cleanup,{once:true});
  for(let i=1;i<=6;i++)descriptor(i);ui.holder.addEventListener('scroll',()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})},{passive:true});ro.observe(ui.holder);sync();
  return cleanup;
}
