import {openPptxPages} from './pptx-page-renderer.mjs?v=7b9a06ea';
export {openPptxPages};
// Fixed paper geometry, known slide count, bounded live canvases.
export async function mountPptxPages(file,container,opts={}){return mountCachedPages(file,container,{...opts,openPages:openPptxPages,label:'Slide',layoutLabel:opts.layoutLabel??'native partial layout',dataset:'hmpPptxPages'});}
export async function mountCachedPages(file,container,{signal,openPages,label='Page',layoutLabel='saved-position partial layout',dataset='hmpCachedPages'}={}){
 const ac=new AbortController();signal?.throwIfAborted();const stop=()=>ac.abort();signal?.addEventListener('abort',stop,{once:true});let doc;try{doc=await openPages(file,{signal:ac.signal})}catch(e){signal?.removeEventListener('abort',stop);throw e}
 const root=document.createElement('section'),status=document.createElement('div'),scroller=document.createElement('div'),column=document.createElement('div');root.dataset[dataset]='';root.style.cssText='height:100%;width:100%;display:flex;flex-direction:column;min-height:0';status.style.cssText='flex:none;padding:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';scroller.style.cssText='position:relative;flex:1;min-height:0;overflow:auto;background:#ddd';column.style.cssText='position:relative;margin:auto;display:flex;flex-direction:column;align-items:center;gap:10px;padding:10px 0';scroller.append(column);root.append(status,scroller);container.append(root);
 let closed=false,busy=false,frame=0,queue=[],wanted=new Set(),current=1;const live=new Map(),failed=new Map(),slots=[];const MAX=5;
 const skips=new Map();root.hmpSlideSkips=skips; // slide number -> Set of picture ids drawn left out (picture editing); the picture module calls hmpRedrawSlide
 root.hmpRedrawSlide=async(n,ids)=>{if(ids&&ids.size)skips.set(n,new Set(ids));else skips.delete(n);const r0=live.get(n);if(!r0||closed)return;const r=await doc.render(n,{skip:skips.get(n)});if(closed||live.get(n)!==r0){r.canvas.width=r.canvas.height=1;return}const g=r0.canvas.getContext('2d',{alpha:false});g.setTransform(1,0,0,1,0,0);g.drawImage(r.canvas,0,0,r0.canvas.width,r0.canvas.height);r.canvas.width=r.canvas.height=1};
 root.hmpPrintSource={count:doc.count,current:()=>current,render:async n=>(await doc.render(n)).canvas};
 for(let n=1;n<=doc.count;n++){const el=document.createElement('div'),dims=doc.dimensions?.[n-1]??doc;el.dataset.hmpPage=String(n);el.dataset.hmpPxW=String(dims.width);el.dataset.hmpPxH=String(dims.height);el.dataset.live='false';el.style.cssText=`position:relative;flex:none;width:min(100%,${dims.width}px);aspect-ratio:${dims.width}/${dims.height};background:white;display:flex;align-items:center;justify-content:center;overflow:hidden;color:#666`;el.textContent=label+' '+n;column.append(el);slots.push(el)}
 function release(n){const r=live.get(n);if(r){r.textLayer?.destroy();r.canvas.width=r.canvas.height=1;live.delete(n)}const el=slots[n-1];el.dataset.live='false';el.textContent=failed.has(n)?`${label} ${n}: ${failed.get(n)}`:`${label} ${n}`}
 function updateLabel(){const r=live.get(current);status.textContent=`${label} ${current}/${doc.count} · ${layoutLabel}${r?.warnings.length?' · '+r.warnings.join('; '):failed.has(current)?' · '+failed.get(current):''}`}
 async function pump(){
  if(busy||closed)return;
  busy=true;
  try{
   while(queue.length&&!closed){
    const n=queue.shift();
    if(!wanted.has(n)||live.has(n)||failed.has(n))continue;
    try{
     const r=await doc.render(n,{skip:skips.get(n)});
     if(closed||!wanted.has(n)){r.canvas.width=r.canvas.height=1;continue}
     while(live.size>=MAX)release(live.keys().next().value);
     const el=slots[n-1];
     // The player uses absolute canvases. Anchor each document canvas to its paper slot.
     Object.assign(r.canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',touchAction:'auto'});
     el.replaceChildren(r.canvas);try{r.textLayer=(await import('./text-layer.mjs')).addRunsTextLayer(r.textRuns,r.width,r.height,el)}catch{}
     el.dataset.live='true';
     live.set(n,r);
    }catch(e){
     if(!closed&&e.name!=='AbortError'){failed.set(n,String(e.message??e));release(n)}
    }
    updateLabel();
   }
  }finally{busy=false}
 }
 function sync(){if(closed)return;const t=scroller.scrollTop,b=t+scroller.clientHeight,mid=(t+b)/2;let lo=0,hi=slots.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(slots[m].offsetTop<=mid)lo=m;else hi=m-1}current=lo+1;const candidates=[];for(let i=Math.max(0,lo-3);i<=Math.min(slots.length-1,lo+3);i++){const e=slots[i];if(e.offsetTop+e.offsetHeight>=t-900&&e.offsetTop<=b+900)candidates.push(i+1)}candidates.sort((a,b)=>Math.abs(a-current)-Math.abs(b-current));wanted=new Set(candidates.slice(0,MAX));for(const n of live.keys())if(!wanted.has(n))release(n);queue=candidates.filter(n=>wanted.has(n)&&!live.has(n)&&!failed.has(n));updateLabel();void pump()}
 const ro=new ResizeObserver(sync);ro.observe(scroller);scroller.addEventListener('scroll',()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})},{passive:true});function cleanup(){if(closed)return;closed=true;ac.abort();signal?.removeEventListener('abort',stop);signal?.removeEventListener('abort',cleanup);ro.disconnect();cancelAnimationFrame(frame);for(const n of live.keys())release(n);root.remove()}signal?.addEventListener('abort',cleanup,{once:true});if(signal?.aborted){cleanup();signal.throwIfAborted()}sync();return cleanup;
}
