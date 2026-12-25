// Word (.docx) page view: real formatting, tables, pictures, equations and page breaks (word-rich-region.mjs draws one page at a
// time in a worker). Only a few pages are kept in the DOM; far pages are replaced by an empty box of the same height, so memory
// does not grow with the document. Rejects if the first page cannot be drawn: the caller then falls back (text only).
import {removePrefixSession} from './zip-prefix-cache.mjs?v=6db3cd95';
const LIVE=5,AHEAD=1400;
// "In front of / behind text" pictures (data-ab spans from docx-html.mjs) are put at their own place on the page box: left/top in page px
// (the page box is the .hmp-dxp element; its width and margins come from the section). They are absolute, so page height never changes.
function placeFloating(page,inner,pr){
 const list=inner.querySelectorAll('[data-ab]');if(!list.length)return;
 // stacking: the pictures drawn in front of the text follow their relativeHeight (data-pz), not just the order they were found
 const front=[...list].filter(el=>el.style.zIndex==='2').map(el=>({el,z:+(el.querySelector('[data-pz]')?.dataset.pz)||0})).sort((a,b)=>a.z-b.z);
 front.forEach((f,i)=>{f.el.style.zIndex=String(2+i)});
 const z=parseFloat(page.style.zoom)||1,pageTop=page.getBoundingClientRect().top;
 for(const el of list){
  const br=el.getBoundingClientRect(),w=br.width/z,h=br.height/z,d=el.dataset;
  const para=el.closest('p');
  const pt=para?(para.getBoundingClientRect().top-pageTop)/z:0,line=(br.top-pageTop)/z;
  const colW=pr.w-pr.l-pr.r,colL=pr.l;
  let x=0,y=0;
  const H={page:[0,pr.w],margin:[pr.l,colW],column:[colL,colW],leftMargin:[0,pr.l],rightMargin:[pr.w-pr.r,pr.r],insideMargin:[0,pr.l],outsideMargin:[pr.w-pr.r,pr.r]}[d.abh];
  const V={page:[0,pr.h],margin:[pr.t,pr.h-pr.t-pr.b],topMargin:[0,pr.t],bottomMargin:[pr.h-pr.b,pr.b],insideMargin:[0,pr.t],outsideMargin:[pr.h-pr.b,pr.b],paragraph:[pt,0],line:[line,0]}[d.abv];
  if(!H||!V)continue;
  x=H[0]+(d.abha?({left:0,center:(H[1]-w)/2,right:H[1]-w,inside:0,outside:H[1]-w}[d.abha]??0):+d.abho);
  y=V[0]+(d.abva?({top:0,center:(V[1]-h)/2,bottom:V[1]-h,inside:0,outside:V[1]-h}[d.abva]??0):+d.abvo);
  el.style.left=x.toFixed(1)+'px';el.style.top=y.toFixed(1)+'px';
 }
}
export async function mountDocxPages(file,container,{signal}={}){
 signal?.throwIfAborted();
 const root=document.createElement('section'),holder=document.createElement('div'),column=document.createElement('div');
 root.dataset.hmpHtmlDoc='docx';
 Object.assign(root.style,{height:'100%',width:'100%',display:'flex',flexDirection:'column',minHeight:'0',overflow:'hidden'});
 Object.assign(holder.style,{position:'relative',flex:'1 1 0',minHeight:'0',overflow:'auto',background:'#d8d8d8'});
 Object.assign(column.style,{display:'flex',flexDirection:'column',alignItems:'center',padding:'10px 0'});
 const sheet=document.createElement('style');sheet.textContent='.hmp-dxp{background:#fff;width:794px;height:480px;flex:none;box-sizing:border-box;margin-top:10px;color:#111;overflow:hidden;position:relative;isolation:isolate}.hmp-dxs{margin-top:0}';
 holder.append(column);root.append(sheet,holder);container.append(root);
 const session=crypto.randomUUID?.()??null,worker=new Worker(new URL('./word-rich-worker.mjs?v=33244151',import.meta.url),{type:'module'});
 let closed=false,serial=0,busy=false,frame=0,done=false;const pages=[],pending=new Map();
 worker.onmessage=({data})=>{const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.t);data.type==='error'?p.rej(new Error(data.message)):p.res(data)};
 worker.onerror=e=>{for(const p of pending.values()){clearTimeout(p.t);p.rej(new Error(e.message||'worker failed'))}pending.clear()};
 const ask=(m)=>new Promise((res,rej)=>{const id=++serial,t=setTimeout(()=>{pending.delete(id);rej(new Error('timeout'))},180000);pending.set(id,{res,rej,t});worker.postMessage({...m,id})});
 function cleanup(){
  if(closed)return;closed=true;cancelAnimationFrame(frame);signal?.removeEventListener('abort',cleanup);ro.disconnect();
  for(const p of pages)p.urls?.forEach(u=>URL.revokeObjectURL(u));
  worker.terminate();if(session)void removePrefixSession(session).catch(()=>{});root.remove();
 }
 let syncNow=()=>{};const ro=new ResizeObserver(()=>syncNow());signal?.addEventListener('abort',cleanup,{once:true});
 try{
  await ask({type:'open',file,session});
  const fit=w=>Math.min(1,Math.max(.3,(holder.clientWidth-16)/w)||1);
  const descriptor=(start,state,prev)=>{
   const el=document.createElement('div');el.dataset.hmpDocxPage=String(pages.length+1);
   const p={start,state,el,live:false,urls:[],h:480,w:794,soft:!!prev&&!prev.hard,props:null,next:undefined,hard:true};
   el.className=p.soft?'hmp-dxp hmp-dxs':'hmp-dxp'; // shared class, not 8 inline styles: an inline-styled empty page box costs ~7 KB, a classed one ~2 KB
   column.append(el);pages.push(p);return p;
  };
  const near=p=>{const t=holder.scrollTop,b=t+holder.clientHeight,top=p.el.offsetTop,bot=top+p.el.offsetHeight;return bot>=t-AHEAD&&top<=b+AHEAD};
  async function load(p){
   if(p.live||closed)return;
   const r=await ask({type:'page',start:p.start,state:p.state});
   if(closed)return;
   if(r.empty&&r.eof){done=true;if(!p.props){p.el.remove();pages.splice(pages.indexOf(p),1)}return}
   p.pc=r.pc;const pr=r.page;p.props=pr;p.w=pr.w;p.hard=r.hard||r.eof;
   p.urls=[];const map=new Map();
   for(const im of r.images){
    let blob=new Blob([im.bytes],{type:im.mime});
    if(/x-(emf|wmf)/.test(im.mime)){try{const {renderMetafile}=await import('./emf-render.mjs?v=c4d20225');const m=await renderMetafile(new Uint8Array(im.bytes),{maxEdge:2048});blob=await new Promise(ok=>m.canvas.toBlob(ok,'image/png'));m.canvas.width=m.canvas.height=1}catch{blob=null}}
    if(blob){const u=URL.createObjectURL(blob);p.urls.push(u);map.set(im.part,u)}
   }
   const z=fit(pr.w);
   Object.assign(p.el.style,{width:pr.w+'px',height:'auto',minHeight:(p.soft?0:pr.h)+'px',zoom:String(z),padding:`${p.soft?0:pr.t}px ${pr.r}px ${r.hard?pr.b:0}px ${pr.l}px`,overflow:'visible'});
   const inner=document.createElement('div');if(pr.cols>1)Object.assign(inner.style,{columnCount:String(pr.cols),columnGap:'36px'});else Object.assign(inner.style,{display:'flex',flexDirection:'column'});
   inner.innerHTML=r.html;
   for(const img of inner.querySelectorAll('img[data-p]')){const u=map.get(img.dataset.p);if(u)img.src=u;else img.replaceWith(Object.assign(document.createElement('span'),{textContent:'[picture]',style:'color:#888;font:12px sans-serif'}))}
   p.el.replaceChildren(inner);placeFloating(p.el,inner,pr);p.live=true;p.next=r.next;p.nextState=r.state;
   p.h=p.el.offsetHeight;
   const i=pages.indexOf(p);
   if(r.eof||r.next===null||r.next===undefined)done=true;else if(!pages[i+1])descriptor(r.next,r.state,p);
  }
  function release(p){
   if(!p.live)return;p.urls.forEach(u=>URL.revokeObjectURL(u));p.urls=[];
   const h=p.el.offsetHeight;p.el.replaceChildren();p.el.style.height=h+'px';p.el.style.minHeight='0';p.el.style.overflow='hidden';p.live=false;
  }
  async function pump(){
   if(busy||closed)return;busy=true;
   try{
    for(;;){
     const c=holder.scrollTop+holder.clientHeight/2;
     const want=pages.filter(p=>near(p)).sort((a,b)=>Math.abs(a.el.offsetTop+a.el.offsetHeight/2-c)-Math.abs(b.el.offsetTop+b.el.offsetHeight/2-c));
     const live=pages.filter(p=>p.live);
     for(const p of live)if(!want.includes(p)&&live.length>LIVE)release(p);
     const todo=want.find(p=>!p.live&&(p.next!==undefined?true:true));
     if(!todo||closed)break;
     // pages are produced in order: a page can only be drawn after the one before it has told us where it starts
     await load(todo);
     if(todo.live===false&&!pages.includes(todo))continue;
     if(!todo.live)break;
    }
   }catch(e){
    if(!closed){const n=document.createElement('div');n.textContent='The rest of this document could not be drawn here.';Object.assign(n.style,{padding:'12px',font:'14px system-ui',color:'#444',textAlign:'center'});column.append(n);done=true}
   }finally{busy=false}
  }
  // Window / viewer resized: every page that has been drawn gets the zoom the open rule gives for the new width (fit()). Only the zoom
  // style changes (floating pictures sit inside the zoomed page box, so they follow exactly; far pages keep their frozen height, which is
  // zoomed the same way), nothing is drawn again. The paragraph at the top of the view is kept at the same place on screen.
  let lastW=holder.clientWidth;
  function refit(){
   const w=holder.clientWidth;if(w===lastW||!w)return;lastW=w;
   const top=holder.getBoundingClientRect().top;let anchor=null,off=0,zOld=1;
   for(const p of pages){ // first live paragraph whose bottom is below the top edge of the view; off = its distance from that edge in page units
    if(!p.live)continue;const pb=p.el.getBoundingClientRect();if(pb.bottom<=top)continue;zOld=parseFloat(p.el.style.zoom)||1;
    for(const q of p.el.querySelectorAll('p')){const r=q.getBoundingClientRect();if(r.bottom>top){anchor=q;off=(r.top-top)/zOld;break}}
    break;
   }
   for(const p of pages)if(p.props)p.el.style.zoom=String(fit(p.w));
   if(anchor?.isConnected){const z=parseFloat(anchor.closest('.hmp-dxp').style.zoom)||1;holder.scrollTop+=anchor.getBoundingClientRect().top-top-off*z}
  }
  function sync(){if(closed)return;if(!frame)frame=requestAnimationFrame(()=>{frame=0;refit();void pump()})}
  syncNow=sync;
  const first=descriptor(1,null,null);
  await load(first); // rejects when page 1 cannot be drawn
  holder.addEventListener('scroll',sync,{passive:true});ro.observe(holder);sync();
  // Ctrl+F: bring the page that holds paragraph number pc into view. Pages are produced in order, so the pages before it are walked
  // quickly (one at a time, each released again) and the pages after it are never drawn. Returns the page record, or null.
  async function reach(pc,cancelled){
   while(busy&&!closed&&!cancelled?.())await new Promise(r=>setTimeout(r,30));
   if(closed||cancelled?.())return null;busy=true;
   try{for(;;){
    if(closed||cancelled?.())return null;
    const hit=pages.find(p=>p.pc&&p.pc[0]<pc&&pc<=p.pc[1]);if(hit){if(!hit.live)await load(hit);return hit}
    const last=pages[pages.length-1];
    if(last.pc&&(done||last.next===null||last.next===undefined)){if(!last.live)await load(last);return last}
    if(!last.live){ // far reveal: one continuous scan tells where the next pages start (no picture reads, no DOM per page)
     const w=await ask({type:'walk',start:last.start,state:last.state,target:pc,max:256});let p=last;
     for(const rec of w.pages){p.pc=rec.pc;p.props=rec.page;p.w=rec.page.w;p.hard=rec.hard;p.next=rec.next;p.nextState=rec.nextState;if(rec.next===null){done=true;break}p=pages[pages.indexOf(p)+1]||descriptor(rec.next,rec.nextState,p)}
     if(!w.pages.length)await load(last)
    }
    if(!pages.includes(last))return pages[pages.length-1]||null;
   }}finally{busy=false;sync()}
  }
  root.hmpDocxPages={get count(){return pages.length},get done(){return done},pages,reach};
  return cleanup;
 }catch(e){cleanup();throw e}
}
