// Dev2 continuous view for large HWPX. Logical page descriptors outlive their
// rendered images; a single bounded worker window is active at a time.
import {readHwpxRange} from './hwpx-region.mjs';
import {readSavedHwpPreview} from './hwp-preview.mjs';
const COUNT=32,SVG_LIMIT=40*1048576,MAX_LIVE=5;
export async function mountHwpxWindow(file,container,options={}){
 // Prefer source-cached geometry when it fits the strict metadata budget. This
 // avoids paragraph-window repagination and has no WASM heap requirement.
 // Unsupported/large metadata uses the original bounded rHWP route instead.
 if(!options.workerFactory){try{const [{openHwpxCachedPages},{mountCachedPages}]=await Promise.all([import('./hwpx-cached-pages.mjs'),import('./mount-pptx-pages-dev2.mjs')]);return await mountCachedPages(file,container,{...options,openPages:openHwpxCachedPages,dataset:'hmpHwpxWindow',layoutLabel:'saved-position partial layout'});}catch(e){if(options.signal?.aborted||e.name==='AbortError')throw e;console.warn('HWPX cached page layout unavailable:',e.message);}}
 return mountRhwpWindows(file,container,options);
}
async function mountRhwpWindows(file,container,{signal,workerFactory=()=>new Worker(new URL('./hwpx-window-worker.mjs',import.meta.url),{type:'module'})}={}){
 signal?.throwIfAborted();
 const root=document.createElement('section'),bar=document.createElement('div'),status=document.createElement('div'),holder=document.createElement('div'),scroller=document.createElement('div'),column=document.createElement('div');root.dataset.hmpHwpxWindow='';
 Object.assign(root.style,{height:'100%',width:'100%',minHeight:'0',display:'flex',flexDirection:'column',overflow:'hidden'});Object.assign(bar.style,{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'6px',padding:'5px'});Object.assign(holder.style,{position:'relative',flex:'1 1 0',minHeight:'0',overflow:'hidden',background:'#ddd'});Object.assign(scroller.style,{position:'absolute',inset:'0',overflow:'auto',overflowAnchor:'none',background:'#ddd'});Object.assign(column.style,{position:'relative',display:'flex',flexDirection:'column',alignItems:'center',gap:'10px',padding:'10px 0',boxSizing:'border-box'});scroller.append(column);holder.append(scroller);status.setAttribute('role','status');status.style.overflowWrap='anywhere';
 const button=t=>{const b=document.createElement('button');b.textContent=t;bar.append(b);return b},number=label=>{const n=document.createElement('input');n.type='number';n.min='1';n.value='1';n.style.width='72px';n.setAttribute('aria-label',label);bar.append(label,n);return n};
 const sec=number('Section'),para=number('First paragraph'),go=button('Go'),preview=button('Saved cover'),text=button('Text fallback'),zoom=document.createElement('select');zoom.setAttribute('aria-label','Zoom');for(const [v,label] of [['fit','Fit width'],['1','100%'],['1.5','150%'],['2','200%'],['3','300%']]){const o=document.createElement('option');o.value=v;o.textContent=label;zoom.append(o)}bar.append(zoom);root.append(bar,status,holder);container.append(root);
 [sec,para,go].forEach(el=>el.hidden=true);
 let worker=null,pending=null,serial=0,closed=false,busy=false,mode='',frontier=null,history=[],descriptors=[],live=new Map(),active=null,savedUrl=null,estimate={width:816,height:1056},frame=0,loadEpoch=0,workerQueue=Promise.resolve();
 function serialized(fn){const p=workerQueue.then(fn,fn);workerQueue=p.catch(()=>{});return p}
 const ac=new AbortController();
 function stopWorker(){worker?.terminate();worker=null;if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(new DOMException('Worker stopped','AbortError'))}}
 function request(type,args){if(closed||pending)throw Error('HWPX viewer unavailable');if(!worker)worker=workerFactory();const w=worker,id=++serial;return new Promise((resolve,reject)=>{const finish=(err,value)=>{if(worker!==w||pending?.id!==id)return;clearTimeout(pending.timer);pending=null;err?reject(err):resolve(value)};pending={id,reject,timer:setTimeout(()=>{finish(Error('HWPX processing timed out'));stopWorker()},45000)};w.onmessage=({data:m})=>{if(m.id===id)finish(m.error?Error(m.error):null,m)};w.onerror=e=>finish(Error(e.message||'HWPX worker failed'));w.onmessageerror=()=>finish(Error('HWPX worker response could not be read'));try{w.postMessage({type,id,...args})}catch(e){finish(e)}})}
 function clearMedia(d){const m=live.get(d);if(!m)return;live.delete(d);if(m.url)URL.revokeObjectURL(m.url);d.el.replaceChildren(d.error&&!d.fallback?`Page ${d.ordinal}: ${d.error}`:`Page ${d.ordinal} · Section ${d.section}`);d.el.dataset.live='false'}
 function clearAll(){for(const d of [...live.keys()])clearMedia(d)}
 function fitSlot(d){const fit=zoom.value==='fit';Object.assign(d.el.style,{width:fit?'100%':`${Math.round(d.width*Number(zoom.value))}px`,maxWidth:fit?`${d.width}px`:'none',aspectRatio:`${d.width} / ${d.height}`})}
 function descriptor(section,first,count,page,pages,w,h){const el=document.createElement('div'),d={section,first,count,page,pages,ordinal:descriptors.length+1,width:w||estimate.width,height:h||estimate.height,el};el.dataset.hmpPage=String(d.ordinal);el.dataset.live='false';el.textContent=`Page ${page} · Section ${section}`;Object.assign(el.style,{flex:'none',display:'flex',alignItems:'center',justifyContent:'center',boxSizing:'border-box',background:'#fff',color:'#666',font:'13px system-ui'});fitSlot(d);column.append(el);descriptors.push(d);return d}
 function pageSize(svg){if(typeof svg!=='string'||svg.length>SVG_LIMIT)throw Error('Invalid HWPX page SVG');const x=new DOMParser().parseFromString(svg,'image/svg+xml'),r=x.documentElement;if(x.doctype||r.localName!=='svg'||r.namespaceURI!=='http://www.w3.org/2000/svg'||x.querySelector('parsererror'))throw Error('Invalid HWPX page SVG');let w=parseFloat(r.getAttribute('width')),h=parseFloat(r.getAttribute('height'));if(!(w>0&&h>0)){const v=(r.getAttribute('viewBox')||'').trim().split(/[ ,]+/).map(Number);if(v.length===4){w=v[2];h=v[3]}}if(!(w>0&&h>0&&w<=8192&&h<=8192&&w*h<=16777216))throw Error('HWPX page dimension budget');return{width:Math.ceil(w),height:Math.ceil(h)}}
 async function attach(d,svg,epoch){if(closed||epoch!==loadEpoch)return;const size=pageSize(svg),url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'})),img=new Image();try{img.src=url;img.alt=`HWPX section ${d.section}, page ${d.page}`;await img.decode();if(closed||epoch!==loadEpoch){URL.revokeObjectURL(url);return}const anchor=centered(),before=anchor?.el.offsetTop;d.width=size.width;d.height=size.height;estimate=size;fitSlot(d);if(anchor&&Number.isFinite(before))scroller.scrollTop+=anchor.el.offsetTop-before;Object.assign(img.style,{display:'block',width:'100%',height:'auto'});while(live.size>=MAX_LIVE){const victim=[...live.keys()].find(x=>x!==d);if(!victim)break;clearMedia(victim)}clearMedia(d);d.el.replaceChildren(img);d.el.dataset.live='true';live.set(d,{url});}catch(e){URL.revokeObjectURL(url);throw e}}
 function controls(){for(const x of [sec,para,go,preview,text])x.disabled=busy;zoom.disabled=busy;sec.max=String(frontier?.sections||'')}
 function label(d){if(!d)return;status.textContent=`Page ${d.ordinal} · Section ${d.section}${frontier?.sections?`/${frontier.sections}`:''} · local page ${d.page}/${d.pages} · scroll for nearby pages${d.error?' · '+d.error:d.fallback?' · partial text, not paper layout':''}`;sec.value=String(d.section);para.value=String(d.first)}
 function centered(){if(!descriptors.length)return null;const y=scroller.scrollTop+scroller.clientHeight/2;let lo=0,hi=descriptors.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(descriptors[m].el.offsetTop<=y)lo=m;else hi=m-1}return descriptors[lo]}
 async function ensureWindow(d){if(active&&active.section===d.section&&active.first===d.first&&active.count===d.count)return;stopWorker();active=null;const r=await request('open',{file,section:d.section,first:d.first,count:d.count,metadataOnly:true});if(closed)throw new DOMException('Closed','AbortError');if(r.countHint!==d.count)throw Error('HWPX saved window size changed');active={section:d.section,first:d.first,count:d.count,pages:r.pages,last:r.last,more:r.more,sections:r.sections,countHint:r.countHint};}
 // A WASM panic poisons its instance. Retry a smaller window only on a fresh
 // worker; if all attempts fail, retain a bounded logical text range and keep
 // advancing the source cursor. A failure is never interpreted as end of file.
 async function discover(section,first,count=COUNT){let error;for(let n=count;n>=1;n=Math.floor(n/2)){if(closed)throw new DOMException('Closed','AbortError');stopWorker();active=null;try{const r=await request('open',{file,section,first,count:n,metadataOnly:true});active={...r,count:r.countHint??n};return active}catch(e){if(e.name==='AbortError')throw e;error=e;if(/fetch|module|engine unavailable|timed out/i.test(e.message))break}}
  stopWorker();active=null;const t=await readHwpxRange(file,section,first,first+count-1,{signal:ac.signal,includeNested:true});if(!t.paragraphs.length)throw error??Error('Empty HWPX range');return {section,first,last:t.paragraphs.at(-1).number,sections:t.sections,more:t.more,pages:1,countHint:count,count,fallback:true,error:String(error?.message??error)};
 }
 async function attachFallback(d,epoch){const t=await readHwpxRange(file,d.section,d.first,d.first+d.count-1,{signal:ac.signal,includeNested:true});if(closed||epoch!==loadEpoch||!isNearby(d))return;const stage=document.createElement('div');stage.style.cssText='box-sizing:border-box;max-height:100%;width:100%;padding:16px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:#111';const warning=document.createElement('strong');warning.textContent='Partial text only — original page layout unavailable';stage.append(warning);for(const p of t.paragraphs){const el=document.createElement('p');el.textContent=p.text;stage.append(el)}while(live.size>=MAX_LIVE)clearMedia(live.keys().next().value);d.el.replaceChildren(stage);d.el.dataset.live='true';live.set(d,{});}
 function isNearby(d){
  const top=scroller.scrollTop;
  return d.el.offsetTop+d.el.offsetHeight>=top-900&&d.el.offsetTop<=top+scroller.clientHeight+900;
 }
 async function paint(d,epoch){
  const needed=()=>!closed&&epoch===loadEpoch&&!live.has(d)&&!d.failed&&isNearby(d);
  if(!needed())return;
  await serialized(async()=>{
   if(!needed())return;
   if(d.fallback){await attachFallback(d,epoch);return;}
   await ensureWindow(d);
   if(!needed())return;
   const r=await request('page',{page:d.page});
   if(needed())await attach(d,r.svg,epoch);
  });
 }
 let painting=false,queued=[];
 async function pump(){if(painting||closed)return;painting=true;try{while(queued.length&&!closed){const {d,epoch}=queued.shift();if(epoch!==loadEpoch||live.has(d))continue;try{await paint(d,epoch)}catch(e){if(e?.name==='AbortError')continue;stopWorker();active=null;d.failed=true;d.error=String(e?.message??e);d.el.textContent=`Page ${d.ordinal}: ${d.error}`;d.el.dataset.live='error';status.textContent=d.error;console.warn('HWPX page render:',e);continue}}}finally{painting=false;controls()}}
 function queueVisible(){if(closed||!descriptors.length)return;const top=scroller.scrollTop,bottom=top+scroller.clientHeight,c=centered();if(!c)return;const near=descriptors.filter(d=>d.el.offsetTop+d.el.offsetHeight>=top-900&&d.el.offsetTop<=bottom+900);queued=queued.filter(x=>x.epoch===loadEpoch&&near.includes(x.d));for(const d of near)if(!d.failed&&!live.has(d)&&!queued.some(x=>x.d===d))queued.push({d,epoch:loadEpoch});for(const d of [...live.keys()])if(!near.includes(d))clearMedia(d);queued.sort((a,b)=>Math.abs(a.d.el.offsetTop-(top+scroller.clientHeight/2))-Math.abs(b.d.el.offsetTop-(top+scroller.clientHeight/2)));label(c);void pump();if(c===descriptors.at(-1)||bottom>descriptors.at(-1).el.offsetTop-900)void extend();controls()}
 async function extend(){if(busy||closed||!frontier||frontier.extending||frontier.done)return;frontier.extending=true;const epoch=loadEpoch;try{await serialized(async()=>{if(epoch!==loadEpoch||closed)return;const s=frontier;let section=s.section,first=s.last+1;if(!s.more){section=s.section+1;first=1;if(section>s.sections){s.done=true;return}}history.push({section:s.section,first:s.first,count:s.countHint??COUNT});if(history.length>128)history.shift();const w=await discover(section,first,COUNT);if(epoch!==loadEpoch||closed)return;for(let i=1;i<=w.pages;i++){const d=descriptor(section,first,w.countHint??COUNT,i,w.pages,estimate.width,estimate.height);d.fallback=w.fallback;d.error=w.error;}frontier={...w,extending:false,done:false};queueVisible()})}catch(e){if(!closed){status.textContent=String(e?.message??e);console.warn('HWPX next window:',e)}}finally{if(frontier)frontier.extending=false}}
 async function open(s,f,{count=COUNT,lastPage=false,scroll=true}={}){if(!Number.isSafeInteger(s)||s<1||!Number.isSafeInteger(f)||f<1)throw Error('Invalid HWPX range');loadEpoch++;queued=[];clearAll();if(savedUrl){URL.revokeObjectURL(savedUrl);savedUrl=null}stopWorker();active=null;frontier=null;status.textContent=`Preparing HWPX section ${s} · paragraph ${f}`;const r=await discover(s,f,count);if(closed)return;frontier={...r,extending:false,done:false};descriptors=[];column.replaceChildren();for(let p=1;p<=r.pages;p++){const d=descriptor(s,f,r.countHint??count,p,r.pages,estimate.width,estimate.height);d.fallback=r.fallback;d.error=r.error;}const first=descriptors[lastPage?descriptors.length-1:0];mode='svg';if(scroll)scroller.scrollTop=first.el.offsetTop;label(first);queueVisible()}
 async function fallback(s,f,count=COUNT){loadEpoch++;queued=[];stopWorker();active=null;frontier=null;const r=await readHwpxRange(file,s,f,f+count-1,{signal:ac.signal,includeNested:true});if(closed)return;const stage=document.createElement('div');Object.assign(stage.style,{padding:'16px',background:'#fff',color:'#111',whiteSpace:'pre-wrap',overflowWrap:'anywhere',textAlign:'left'});for(const p of r.paragraphs){const el=document.createElement('p');el.textContent=p.text||'\u00a0';stage.append(el)}clearAll();descriptors=[];column.replaceChildren(stage);mode='text';status.textContent=`Section ${s} · paragraphs ${f}–${r.paragraphs.at(-1).number} · text fallback (not paper layout)`}
 async function saved(){
  const p=await readSavedHwpPreview(file,ac.signal),im=new Image(),nextUrl=URL.createObjectURL(p.blob);
  im.alt='Saved first-page preview';im.src=nextUrl;
  try{
   await im.decode();
   if(closed)throw new DOMException('Closed','AbortError');
  }catch(e){URL.revokeObjectURL(nextUrl);throw e}
  loadEpoch++;queued=[];clearAll();stopWorker();active=null;frontier=null;descriptors=[];
  if(savedUrl)URL.revokeObjectURL(savedUrl);
  savedUrl=nextUrl;column.replaceChildren(im);mode='saved';
  status.textContent='Saved first-page preview · not the whole document';
 }
 async function action(fn){if(busy||closed)return;busy=true;controls();try{await fn()}catch(e){if(!closed){status.textContent=String(e?.message??e);console.warn('HWPX:',e)}}finally{busy=false;if(!closed){controls();if(mode==='svg')queueVisible()}}}
 scroller.addEventListener('scroll',()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;queueVisible()})},{passive:true});
 go.onclick=()=>action(async()=>{const old=centered();await open(Number(sec.value),Number(para.value));if(old)history.push({section:old.section,first:old.first,count:COUNT})});for(const el of [sec,para])el.onkeydown=e=>{if(e.key==='Enter')go.click()};zoom.onchange=()=>{for(const d of descriptors)fitSlot(d);queueVisible()};preview.onclick=()=>action(saved);text.onclick=()=>action(()=>fallback(Number(sec.value),Number(para.value)));
 function cleanup(){if(closed)return;closed=true;loadEpoch++;cancelAnimationFrame(frame);signal?.removeEventListener('abort',cleanup);ac.abort();queued=[];stopWorker();clearAll();if(savedUrl)URL.revokeObjectURL(savedUrl);root.remove()}
 signal?.addEventListener('abort',cleanup,{once:true});busy=true;controls();try{try{await saved()}catch{};await open(1,1,{count:COUNT})}catch(e){cleanup();throw e}finally{busy=false;if(!closed){controls();queueVisible()}}return cleanup;
}
