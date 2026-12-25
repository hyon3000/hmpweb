// Experimental fixed-grid viewport preview. Explicit opt-in only.
import {openRegionSession} from './region-client.mjs?v=69d89332';
import {discoverSheets} from './xlsx-region.mjs?v=328752b0';
export async function mountXlsxRegionPreview(file,container,{sheetPart,sharedPart,kind='xlsx'}={}){
  const pdfjs=await import('../vendor/pdfjs/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('../vendor/pdfjs/build/pdf.worker.mjs',import.meta.url).href;
  const sheets=sheetPart?[{name:'Selected sheet',sheetPart,sharedPart,kind}]:kind==='ods'?[{name:'First sheet',kind:'ods',sheetPart:'1'}]:await discoverSheets(file);
  if(!sheets.length)throw new Error('No worksheets were found');
  let session=openRegionSession(file,sheets[0]);
  const root=document.createElement('section'),bar=document.createElement('div'),status=document.createElement('span'),holder=document.createElement('div'),canvas=document.createElement('canvas');
  Object.assign(root.style,{width:'100%',height:'100%',display:'flex',flexDirection:'column',minHeight:'0'});
  Object.assign(bar.style,{flex:'0 0 auto',display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap'});
  Object.assign(holder.style,{position:'relative',flex:'1 1 0',minHeight:'0',overflow:'hidden',background:'white',touchAction:'none',cursor:'grab'});
  Object.assign(canvas.style,{display:'block',width:'100%',height:'100%'});
  const select=document.createElement('select');select.setAttribute('aria-label','Worksheet');
  sheets.forEach((sh,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=sh.name;select.append(option)});
  const sheetNumber=document.createElement('input');sheetNumber.type='number';sheetNumber.min='1';sheetNumber.value='1';sheetNumber.setAttribute('aria-label','Sheet number');
  if(kind==='ods')bar.append('Sheet number',sheetNumber);else bar.append(select);
  const row=document.createElement('input'),col=document.createElement('input'),go=document.createElement('button');
  for(const [el,label,max] of [[row,'Row',1048576],[col,'Column',16384]]){el.type='number';el.min=1;el.max=max;el.value=1;el.style.width='85px';el.setAttribute('aria-label',label);bar.append(label,el)}
  go.textContent='Go';status.setAttribute('role','status');bar.append(go,status);
  holder.append(canvas);root.append(bar,holder);container.append(root);
  let x=0,y=0,zoom=1,serial=0,closed=false,task=null,renderTask=null,timer=null,drag=null;
  const cw=100,rh=24;
  function clamp(){x=Math.max(0,Math.min(x,16384*cw-holder.clientWidth/zoom));y=Math.max(0,Math.min(y,1048576*rh-holder.clientHeight/zoom))}
  function report(e){if(!closed&&e?.name!=='AbortError'&&e?.name!=='RenderingCancelledException')status.textContent=String(e?.message??e)}
  async function draw(){
    if(closed||!holder.clientWidth||!holder.clientHeight)return;
    const seq=++serial;clamp();
    renderTask?.cancel();renderTask=null;
    const old=task;task=null;if(old)await old.destroy().catch(()=>{});
    if(closed||seq!==serial)return;
    const w=holder.clientWidth/zoom,h=holder.clientHeight/zoom,scale=Math.min(zoom,4095/w,4095/h,Math.sqrt(4190000/(w*h)));
    status.textContent='Processing only the visible area (simple cell layout)';
    let result;
    try{result=await session.render({x,y,w,h,scale,colWidth:cw,rowHeight:rh})}catch(e){if(seq===serial)report(e);return}
    if(closed||seq!==serial)return;
    const bytes=await result.pdf.arrayBuffer();
    if(closed||seq!==serial)return;
    const local=pdfjs.getDocument({data:new Uint8Array(bytes),disableAutoFetch:true,isEvalSupported:false});
    task=local;
    try{
      const doc=await local.promise;if(closed||seq!==serial)return;
      const page=await doc.getPage(1);if(closed||seq!==serial)return;
      const viewport=page.getViewport({scale:scale/0.75});
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      renderTask=page.render({canvas,viewport});
      await renderTask.promise;
      if(closed||seq!==serial)return;
      row.value=result.region.r1;col.value=result.region.c1;
      status.textContent=`Quick PDF area: rows ${result.region.r1}–${result.region.r2}, columns ${result.region.c1}–${result.region.c2} · not the original print layout`;
    }catch(e){if(seq===serial)report(e)}
    finally{if(task===local){task=null;renderTask=null;await local.destroy().catch(()=>{})}}
  }
  function schedule(){serial++;session.cancel();renderTask?.cancel();clearTimeout(timer);timer=setTimeout(()=>draw().catch(report),120)}
  select.onchange=()=>{session.close();session=openRegionSession(file,sheets[Number(select.value)]);x=y=0;schedule()};
  sheetNumber.onchange=()=>{const n=Number(sheetNumber.value);if(!Number.isSafeInteger(n)||n<1){report(new Error('Please enter a valid sheet number'));return}session.close();session=openRegionSession(file,{kind:'ods',sheetPart:String(n)});x=y=0;schedule()};
  go.onclick=()=>{x=(Math.max(1,Number(col.value)||1)-1)*cw;y=(Math.max(1,Number(row.value)||1)-1)*rh;schedule()};
  holder.addEventListener('wheel',e=>{e.preventDefault();if(e.ctrlKey){const box=holder.getBoundingClientRect(),px=e.clientX-box.left,py=e.clientY-box.top,old=zoom;zoom=Math.max(0.5,Math.min(4,zoom*Math.exp(-e.deltaY*0.003)));x+=px/old-px/zoom;y+=py/old-py/zoom}else{x+=e.deltaX/zoom;y+=e.deltaY/zoom}schedule()},{passive:false});
  holder.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={id:e.pointerId,x:e.clientX,y:e.clientY};holder.setPointerCapture(e.pointerId)});
  holder.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;x-=(e.clientX-drag.x)/zoom;y-=(e.clientY-drag.y)/zoom;drag.x=e.clientX;drag.y=e.clientY;schedule()});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])holder.addEventListener(event,()=>{drag=null});
  const observer=new ResizeObserver(schedule);observer.observe(holder);schedule();
  return ()=>{closed=true;serial++;clearTimeout(timer);observer.disconnect();session.close();renderTask?.cancel();task?.destroy().catch(()=>{});root.remove()};
}
