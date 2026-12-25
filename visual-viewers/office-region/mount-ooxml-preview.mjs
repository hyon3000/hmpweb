// Experimental partial preview, not a standards-conformant Office renderer.
import {openRegionSession} from './region-client.mjs?v=69d89332';
export async function mountOoxmlPreview(file,container,kind,{awaitFirst=false}={}){
 const pdfjs=await import('../vendor/pdfjs/build/pdf.mjs');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('../vendor/pdfjs/build/pdf.worker.mjs',import.meta.url).href;
 const session=openRegionSession(file,{kind});
 const root=document.createElement('section'),bar=document.createElement('div'),status=document.createElement('div'),holder=document.createElement('div'),canvas=document.createElement('canvas');
 Object.assign(root.style,{width:'100%',height:'100%',display:'flex',flexDirection:'column',minHeight:'0'});
 Object.assign(bar.style,{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap'});
 Object.assign(holder.style,{position:'relative',flex:'1 1 0',minHeight:'0',overflow:'hidden',background:'white',touchAction:'none'});
 Object.assign(canvas.style,{display:'block',width:'100%',height:'100%'});
 // One fixed line: a status message that wraps would change the holder height and re-trigger the resize loop.
 status.setAttribute('role','status');Object.assign(status.style,{flex:'0 0 1.6em',height:'1.6em',lineHeight:'1.6em',overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'});
 const input=document.createElement('input');input.type='number';input.min='1';input.value='1';input.setAttribute('aria-label',(kind==='pptx'||kind==='odp')?'Slide number':'Paragraph number (not a page)');
 const go=document.createElement('button');go.textContent='Go';
 const prev=document.createElement('button');prev.textContent='Previous';
 const next=document.createElement('button');next.textContent='Next';
 const sectionInput=document.createElement('input');sectionInput.type='number';sectionInput.min='1';sectionInput.value='1';sectionInput.setAttribute('aria-label','HWPX section number');
 if(kind==='hwpx')bar.append('Section number',sectionInput);
 bar.append((kind==='pptx'||kind==='odp')?'Slide number':'Paragraph number (not a page)',input,go,prev,next);
 holder.append(canvas);root.append(bar,status,holder);container.append(root);
 // OpenDocument previews tell the picture editor where the page is and where each drawn picture sits (doc-picture-dom.mjs reads [data-hmp-page]; pic-scan/odf.mjs reads hmpOdfPics).
 let pageBox=null;
 if(kind==='odt'||kind==='odp'){root.dataset.hmpOdfView=kind;root.hmpOdfPics={kind,boxes:[],slide:null};pageBox=document.createElement('div');Object.assign(pageBox.style,{position:'absolute',left:'0',top:'0',width:'0',height:'0',pointerEvents:'none',visibility:'hidden'});holder.append(pageBox)}
 let index=1,x=0,y=0,zoom=1,epoch=0,closed=false,timer=null,task=null,paint=null,drag=null;
 const paragraphCount=8;
 function report(e){if(!closed&&e?.name!=='AbortError'&&e?.name!=='RenderingCancelledException'){if(kind==='hwpx'){status.textContent='Unable to display this section.';console.debug('HWPX preview:',e)}else status.textContent=String(e?.message??e)}}
 async function draw(){
  if(closed||!holder.clientWidth||!holder.clientHeight)return;
  const id=++epoch;paint?.cancel();paint=null;
  const old=task;task=null;if(old)await old.destroy().catch(()=>{});
  if(closed||id!==epoch)return;
  const w=holder.clientWidth/zoom,h=holder.clientHeight/zoom,scale=Math.min(zoom,4095/w,4095/h,Math.sqrt(4190000/(w*h)));
  status.textContent='Preparing an experimental preview, original layout not restored yet';
  const result=await session.render({x,y,w,h,scale,slide:index,section:Number(sectionInput.value),first:index,last:index+paragraphCount-1});
  if(closed||id!==epoch)return;
  const data=new Uint8Array(await result.pdf.arrayBuffer());
  if(closed||id!==epoch)return;
  const local=pdfjs.getDocument({data,disableAutoFetch:true,isEvalSupported:false});task=local;
  try{
   const doc=await local.promise;if(closed||id!==epoch)return;
   const page=await doc.getPage(1);if(closed||id!==epoch)return;
   const viewport=page.getViewport({scale:scale/.75});canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
   paint=page.render({canvas,viewport});await paint.promise;
   if(closed||id!==epoch)return;
   if(pageBox){
    const info=root.hmpOdfPics;info.boxes=result.details.boxes??[];
    if(kind==='odp'){const sz=result.details.slide??{w:28*96/2.54,h:15.75*96/2.54};info.slide=sz;pageBox.dataset.hmpPage=String(index);pageBox.dataset.hmpPtW=String(sz.w*.75);pageBox.dataset.hmpPtH=String(sz.h*.75);Object.assign(pageBox.style,{left:-x*zoom+'px',top:-y*zoom+'px',width:sz.w*zoom+'px',height:sz.h*zoom+'px'})}
    else{const v1=page.getViewport({scale:1});pageBox.dataset.hmpPage='1';pageBox.dataset.hmpPtW=String(v1.width);pageBox.dataset.hmpPtH=String(v1.height);Object.assign(pageBox.style,{left:'0',top:'0',width:'100%',height:'100%'})}
   }
   status.textContent=((kind==='pptx'||kind==='odp')?`Slide ${index} partial shape preview`:`${kind==='hwpx'?'Section '+result.details.section+' · ':''}paragraphs ${result.details.paragraphs.join(', ')} text preview (not pages)`)+(kind==='hwpx'?' · original page layout, tables and pictures not restored':' · Incomplete: '+result.details.unsupported.join(', '));
  }finally{if(task===local){task=null;paint=null;await local.destroy().catch(()=>{})}}
 }
 function schedule(){epoch++;session.cancel();paint?.cancel();clearTimeout(timer);timer=setTimeout(()=>draw().catch(report),120)}
 function jump(value){const n=Number(value);if(!Number.isSafeInteger(n)||n<1||n>Number.MAX_SAFE_INTEGER-8)return;index=n;input.value=n;x=y=0;schedule()}
 sectionInput.onchange=()=>jump(1);go.onclick=()=>jump(input.value);prev.onclick=()=>jump(Math.max(1,index-((kind==='pptx'||kind==='odp')?1:paragraphCount)));next.onclick=()=>jump(index+((kind==='pptx'||kind==='odp')?1:paragraphCount));
 input.addEventListener('keydown',e=>{if(e.key==='Enter')jump(input.value)});
 if((kind==='pptx'||kind==='odp')){
 holder.addEventListener('wheel',e=>{e.preventDefault();if(e.ctrlKey){const box=holder.getBoundingClientRect(),px=e.clientX-box.left,py=e.clientY-box.top,old=zoom;zoom=Math.max(.5,Math.min(8,zoom*Math.exp(-e.deltaY*.003)));x+=px/old-px/zoom;y+=py/old-py/zoom}else{x+=e.deltaX/zoom;y+=e.deltaY/zoom}x=Math.max(0,x);y=Math.max(0,y);schedule()},{passive:false});
 holder.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={id:e.pointerId,x:e.clientX,y:e.clientY};holder.setPointerCapture(e.pointerId)});
 holder.addEventListener('pointermove',e=>{if(drag?.id!==e.pointerId)return;x=Math.max(0,x-(e.clientX-drag.x)/zoom);y=Math.max(0,y-(e.clientY-drag.y)/zoom);drag.x=e.clientX;drag.y=e.clientY;schedule()});
 for(const event of ['pointerup','pointercancel','lostpointercapture'])holder.addEventListener(event,()=>{drag=null});
 }
 // Re-render only when the holder really changed size (a 1 px tolerance absorbs rounding).
 let sizeW=-1,sizeH=-1;
 const observer=new ResizeObserver(()=>{const w=holder.clientWidth,h=holder.clientHeight;if(Math.abs(w-sizeW)<=1&&Math.abs(h-sizeH)<=1)return;sizeW=w;sizeH=h;schedule()});
 const cleanup=()=>{closed=true;epoch++;clearTimeout(timer);observer.disconnect();session.close();paint?.cancel();task?.destroy().catch(()=>{});root.remove()};
 if(awaitFirst){let deadline;try{if(!holder.clientWidth||!holder.clientHeight)throw new Error('Preview viewport unavailable');await Promise.race([draw(),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(new Error('Preview timeout')),30000)})]);}catch(e){cleanup();throw e}finally{clearTimeout(deadline)}}
 sizeW=holder.clientWidth;sizeH=holder.clientHeight;observer.observe(holder);if(!awaitFirst)schedule();
 return cleanup;
}
