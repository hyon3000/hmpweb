/* Bounded GIF reader and viewer. Blocks are indexed through 1 MiB windows (never the whole file), each frame's
   LZW data is decoded one sub-block at a time, and frames are composited into an RGBA canvas. Canvases up to
   8 MP stay in RAM and animate (at most the shown frame plus one disposal save). Larger canvases keep only the
   first frame, as palette indices in a row store (RAM or temporary OPFS), and are shown without animation. */
(function(g){'use strict';
const MiB=1048576, WIN=MiB, RAM_PIXELS=8*MiB, PICK=1048576;
const fail=m=>{throw Object.assign(Error(m),{friendly:true})};
const friendly=e=>e?.name==='AbortError'?e:(e?.friendly?e:Object.assign(Error('This picture could not be read safely.'),{friendly:true,cause:e}));
// Macrotask yield every few window loads so the browser collects 1 MiB buffers as they are dropped.
const tick=()=>new Promise(z=>{const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();z()};c.port2.postMessage(0)});
function reader(file,signal){let base=0,buf=new Uint8Array(0),loads=0;
 return {async get(p,n){if(p<0||n<0||p+n>file.size)fail('This picture ends early');signal?.throwIfAborted();
   if(p<base||p+n>base+buf.length){base=p;const m=Math.max(n,Math.min(WIN,file.size-p));buf=new Uint8Array(await file.slice(p,p+m).arrayBuffer());if(++loads%8===0)await tick()}
   return buf.subarray(p-base,p-base+n)}}}
async function skipSub(rd,q){for(;;){const n=(await rd.get(q,1))[0];if(n===0)return q+1;q+=n+1}}
// Parses blocks from s.p. Each frame's data offset is recorded; sub-block data is not read here.
async function scan(s,stopAt){
 try{while(!s.done&&(stopAt<0||s.frames.length<stopAt)){
  const b=(await s.rd.get(s.p,1))[0];
  if(b===0x21){const label=(await s.rd.get(s.p+1,1))[0];
   if(label===0xF9){const q=s.p+2,e=await s.rd.get(q,6);s.gce={disp:(e[1]>>2)&7,delay:e[2]|(e[3]<<8),trans:(e[1]&1)?e[4]:-1};s.p=q+6}
   else s.p=await skipSub(s.rd,s.p+2);
   continue}
  if(b===0x2C){const d=(await s.rd.get(s.p+1,9)).slice(),fl=d[8];let q=s.p+10,lctPos=-1,lctLen=0;
   if(fl&0x80){lctLen=3*(1<<((fl&7)+1));lctPos=q;q+=lctLen}
   const frame={x:d[0]|(d[1]<<8),y:d[2]|(d[3]<<8),w:d[4]|(d[5]<<8),h:d[6]|(d[7]<<8),il:(fl&0x40)?1:0,lctPos,lctLen,dataPos:q,
    disp:s.gce?.disp??0,delay:s.gce?.delay??0,trans:s.gce?.trans??-1};
   if(!frame.w||!frame.h)fail('This GIF frame has no size');
   s.gce=null;s.p=await skipSub(s.rd,q+1);s.frames.push(frame);continue}
  s.done=true}}catch(e){if(e?.name==='AbortError')throw e;s.done=true}
 s.scanned=s.done}
// LZW decode of one frame. Each sub-block's output is passed to emit(bytes, streamStart) before the next block.
async function decodeFrame(rd,f,emit,signal){
 const mcs=(await rd.get(f.dataPos,1))[0];if(mcs<1||mcs>11)fail('This GIF frame uses an invalid code size');
 const clear=1<<mcs,eoi=clear+1,prefix=new Int32Array(4096),suffix=new Uint8Array(4096),stack=new Uint8Array(4097);
 let width=mcs+1,next=eoi+1,prev=-1,first=0,acc=0,nb=0,out=new Uint8Array(65536),op=0,start=0,q=f.dataPos+1,sent=0;
 const put=v=>{out[op++]=v};
 const expand=code=>{let c=code,k=0;while(c>=clear){stack[k++]=suffix[c];c=prefix[c]}stack[k++]=c;const ch=c;while(k)put(stack[--k]);return ch};
 for(;;){const n=(await rd.get(q,1))[0];q++;if(n===0)break;const blk=(await rd.get(q,n)).slice();q+=n;
  const need=op+n*4*4096+4096;if(need>out.length){const bigger=new Uint8Array(Math.max(need,out.length*2));bigger.set(out.subarray(0,op));out=bigger}
  let stop=false;
  for(let i=0;i<n&&!stop;i++){acc|=blk[i]<<nb;nb+=8;
   while(nb>=width){const code=acc&((1<<width)-1);acc>>>=width;nb-=width;
    if(code===clear){width=mcs+1;next=eoi+1;prev=-1;continue}
    if(code===eoi){stop=true;break}
    if(prev<0){if(code>=clear)fail('This GIF frame data is damaged');first=code;put(code);prev=code;continue}
    if(code<next){first=expand(code);prefix[next]=prev;suffix[next]=first}
    else if(code===next){expand(prev);put(first);prefix[next]=prev;suffix[next]=first}
    else fail('This GIF frame data is damaged');
    if(next<4096){next++;if(next===(1<<width)&&width<12)width++}
    prev=code}}
  if(op>0){await emit(out.subarray(0,op),sent);sent+=op;op=0}
  if(stop)break}
 if(op>0){await emit(out.subarray(0,op),sent);sent+=op}
 return sent}
// Frame rows in stream order: identity, or the four Adam7-like GIF interlace passes.
function rowOrder(fh,il){if(!il)return null;const o=new Uint32Array(fh);let k=0;for(const [st,step] of [[0,8],[4,8],[2,4],[1,2]])for(let r=st;r<fh;r+=step)o[k++]=r;return o}
async function open(file,signal,opts={}){
 const rd=reader(file,signal),head=await rd.get(0,13),hs=String.fromCharCode(...head.subarray(0,6));
 if(hs!=='GIF87a'&&hs!=='GIF89a')fail('This GIF header is damaged');
 const LW=head[6]|(head[7]<<8),LH=head[8]|(head[9]<<8),fl=head[10];
 if(!LW||!LH)fail('This GIF size is not valid');
 let gct=null;if(fl&0x80){const n=3*(1<<((fl&7)+1));gct=(await rd.get(13,n)).slice()}
 const s={rd,p:13+(gct?gct.length:0),frames:[],done:false,scanned:false,gce:null};
 const ramPixels=opts.ramPixels??RAM_PIXELS,inRam=LW*LH<=ramPixels;
 const warnings=[];let closed=false;const ac=new AbortController();
 const onAbort=()=>ac.abort(signal?.reason);if(signal){if(signal.aborted)onAbort();else signal.addEventListener('abort',onAbort,{once:true})}
 const sig=ac.signal;
 // The first frame must be ready before anything is shown; the rest of the index fills in later.
 await scan(s,1);
 if(!s.frames.length)fail('This GIF has no picture frames');
 const canvas=inRam?new Uint8ClampedArray(LW*LH*4):null;let shown=-1,saved=null,chain=Promise.resolve();
 let store=null,storeFrame=null,storePal=null,preview=null;
 async function readPal(f){return f.lctLen?(await rd.get(f.lctPos,f.lctLen)).slice():gct}
 function orderOf(f){return f._order??=rowOrder(f.h,f.il)}
 function compose(f,pal,bytesIn,start){const order=orderOf(f),fw=f.w,total=fw*f.h;
  for(let i=0;i<bytesIn.length;i++){const p=start+i;if(p>=total)break;const sr=(p/fw)|0,col=p-sr*fw,fr=order?order[sr]:sr;
   const X=f.x+col,Y=f.y+fr;if(X>=LW||Y>=LH)continue;const idx=bytesIn[i];if(idx===f.trans)continue;
   const q=(Y*LW+X)*4,c=idx*3;canvas[q]=pal[c];canvas[q+1]=pal[c+1];canvas[q+2]=pal[c+2];canvas[q+3]=255}}
 function saveRect(f){const n=f.w*f.h*4;if(!saved||saved.length<n)saved=new Uint8ClampedArray(n);const cw=Math.min(f.w,LW-f.x),ch=Math.min(f.h,LH-f.y);if(cw<=0||ch<=0)return;for(let r=0;r<ch;r++){const src=((f.y+r)*LW+f.x)*4;saved.set(canvas.subarray(src,src+cw*4),r*f.w*4)}}
 function clearRect(f,restore){const cw=Math.min(f.w,LW-f.x),ch=Math.min(f.h,LH-f.y);if(cw<=0||ch<=0)return;for(let r=0;r<ch;r++){const dst=((f.y+r)*LW+f.x)*4,row=r*f.w*4;if(restore)canvas.set(saved.subarray(row,row+cw*4),dst);else canvas.fill(0,dst,dst+cw*4)}}
 async function drawFrame(k){const f=s.frames[k];if(!f)return false;const pal=await readPal(f);if(!pal)fail('This GIF has no colour table');
  if(f.disp===3)saveRect(f);
  await decodeFrame(rd,f,async(bytesIn,start)=>compose(f,pal,bytesIn,start),sig);shown=k;return true}
 async function drawStore(){const f=s.frames[0];storePal=await readPal(f);if(!storePal)fail('This GIF has no colour table');
  const mod=g.HMPRasterStore;if(!mod)fail('Picture store missing');
  store=await mod.createStore(f.w*f.h,sig);
  if(store){await decodeFrame(rd,f,async b=>store.write(b),sig);storeFrame=await store.finish();storeFrame.f=f;shown=0;return}
  // No temporary storage: keep exact samples at multiples of S (bounded to 2048 px a side).
  const S=Math.max(1,Math.ceil(Math.max(LW,LH)/2048)),OW=Math.ceil(LW/S),OH=Math.ceil(LH/S),px=new Uint8ClampedArray(OW*OH*4),order=orderOf(f),fw=f.w,total=fw*f.h;
  warnings.push('Showing a reduced preview of this very large picture');
  await decodeFrame(rd,f,async(bytesIn,start)=>{for(let i=0;i<bytesIn.length;i++){const p=start+i;if(p>=total)break;const sr=(p/fw)|0,col=p-sr*fw,fr=order?order[sr]:sr,X=f.x+col,Y=f.y+fr;if(X%S||Y%S||X>=LW||Y>=LH)continue;const idx=bytesIn[i];if(idx===f.trans)continue;const q=((Y/S)*OW+X/S)*4,c=idx*3;px[q]=storePal[c];px[q+1]=storePal[c+1];px[q+2]=storePal[c+2];px[q+3]=255}},sig);
  preview={S,OW,px};shown=0}
 if(inRam){await drawFrame(0);}else{await drawStore()}
 const info={width:LW,height:LH,kind:'gif',format:'GIF',warnings,
  get frameCount(){return s.frames.length},get scanned(){return s.scanned},canAnimate:inRam,get frameIndex(){return shown<0?0:shown},holdMs(){return info.delayMs()},indexTo(n){return info._queue(async()=>{if(inRam&&!closed&&!s.scanned&&s.frames.length<n)await scan(s,n)})},
  get animated(){return inRam&&(s.frames.length>1||!s.scanned)},
  delayMs(){const f=s.frames[shown<0?0:shown];return f&&f.delay>1?f.delay*10:100},
  stats:()=>({mode:inRam?'ram':preview?'preview':'store',frames:s.frames.length}),
  async next(){if(!inRam||closed)return false;return info._queue(async()=>{
   while(s.frames.length<=shown+1&&!s.scanned)await scan(s,shown+2);
   if(shown+1<s.frames.length){const f=s.frames[shown];if(f){if(f.disp===2)clearRect(f,false);else if(f.disp===3)clearRect(f,true)}return drawFrame(shown+1)}
   // loop back to the first frame
   canvas.fill(0);shown=-1;return drawFrame(0)})},
  seekTo(k){if(!inRam||closed)return Promise.resolve();return info._queue(async()=>{while(s.frames.length<=k&&!s.scanned)await scan(s,k+1);if(!s.frames.length)return;k=Math.max(0,Math.min(k,s.frames.length-1));if(k===shown+1){const f=s.frames[shown];if(f){if(f.disp===2)clearRect(f,false);else if(f.disp===3)clearRect(f,true)}await drawFrame(k);return}let j=k;while(j>0&&!(s.frames[j].x===0&&s.frames[j].y===0&&s.frames[j].w>=LW&&s.frames[j].h>=LH&&s.frames[j].trans<0))j--;canvas.fill(0);for(let i=j;i<=k;i++){if(i>j){const f=s.frames[i-1];if(f.disp===2)clearRect(f,false);else if(f.disp===3)clearRect(f,true)}await drawFrame(i)}})},
  _queue(fn){const p=chain.then(fn);chain=p.catch(()=>{});return p},
  async render(r,abort){
   if(!r.cols||!r.rows||r.cols*r.rows>1048576||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0)fail('This view of the picture is not valid');
   if(closed)fail('This picture was closed');
   await chain;
   const out=new Uint8ClampedArray(r.cols*r.rows*4);
   const {xs,ys}=sample(r,LW,LH);
   if(inRam){
    for(let j=0;j<r.rows;j++){const Y=ys[j];if(Y<0)continue;for(let i=0;i<r.cols;i++){const X=xs[i];if(X<0)continue;const q=(Y*LW+X)*4,o=(j*r.cols+i)*4;out[o]=canvas[q];out[o+1]=canvas[q+1];out[o+2]=canvas[q+2];out[o+3]=canvas[q+3]}}
    return out}
   if(preview){const {S,OW,px}=preview;for(let j=0;j<r.rows;j++){const Y=ys[j];if(Y<0)continue;for(let i=0;i<r.cols;i++){const X=xs[i];if(X<0)continue;const q=(Math.floor(Y/S)*OW+Math.floor(X/S))*4,o=(j*r.cols+i)*4;out[o]=px[q];out[o+1]=px[q+1];out[o+2]=px[q+2];out[o+3]=px[q+3]}}return out}
   if(!storeFrame)return out;
   const f=storeFrame.f,fw=f.w,order=orderOf(f),inv=order?invert(order):null;
   for(let j=0;j<r.rows;j++){const Y=ys[j];if(Y<0||Y<f.y||Y>=f.y+f.h)continue;const fr=Y-f.y,sr=inv?inv[fr]:fr;
    const ks=[],ii=[];for(let i=0;i<r.cols;i++){const X=xs[i];if(X>=f.x&&X<f.x+fw){ks.push(X-f.x);ii.push(i)}}
    if(!ks.length)continue;
    await rowWindows(storeFrame,sr*fw,fw,Int32Array.from(ks),(t,b,wb)=>{const idx=b[ks[t]-wb];if(idx===f.trans)return;const o=(j*r.cols+ii[t])*4,c=idx*3;out[o]=storePal[c];out[o+1]=storePal[c+1];out[o+2]=storePal[c+2];out[o+3]=255},abort)}
   return out},
  async close(){if(closed)return;closed=true;ac.abort();try{await chain}catch{}if(store)await store.remove?.()}};
 return info}
function sample(r,W,H){const xs=new Int32Array(r.cols),ys=new Int32Array(r.rows);
 for(let i=0;i<r.cols;i++){const v=Math.floor(r.x+(i+.5)*r.w/r.cols);xs[i]=v>=0&&v<W?v:-1}
 for(let j=0;j<r.rows;j++){const v=Math.floor(r.y+(j+.5)*r.h/r.rows);ys[j]=v>=0&&v<H?v:-1}
 return {xs,ys}}
function invert(order){const inv=new Uint32Array(order.length);for(let i=0;i<order.length;i++)inv[order[i]]=i;return inv}
// Reads sorted pixel indices from one stored row (1 byte per pixel), in windows of at most 64 KiB.
async function rowWindows(store,rowOff,rowBytes,ks,visit,signal){let ws=-1,we=-1,buf=null;
 for(let t=0;t<ks.length;t++){const k=ks[t];if(!buf||k<ws||k>=we){signal?.throwIfAborted();ws=k;const n=Math.min(65536,rowBytes-k);buf=await store.read(rowOff+ws,n);we=ws+n}
  visit(t,buf,ws)}}
// Viewer: fit, wheel zoom, drag pan and (for RAM canvases) animation. Used by image-viewer-dev2.js.
function mountGif(info,container,lifetime,file){
 container.style.position='relative';
 const cv=document.createElement('canvas');Object.assign(cv.style,{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:'grab'});container.append(cv);
 const ctx=cv.getContext('2d');
 const labelText=()=>`${file.name} · ${info.width.toLocaleString()}×${info.height.toLocaleString()} · ${file.size.toLocaleString()} bytes${info.note?' · '+info.note:''}`;const label=document.createElement('div');label.textContent=labelText();
 Object.assign(label.style,{position:'absolute',top:'6px',left:'8px',zIndex:'4',padding:'3px 6px',background:'#18212dcc',color:'#fff',font:'12px Segoe UI,sans-serif',pointerEvents:'none'});container.append(label);
 let scale=0,x=0,y=0,drag=null,timer=0,busy=false,again=false,disposed=false;
 async function paint(){if(busy){again=true;return}busy=true;
  try{do{again=false;const r=cv.getBoundingClientRect();if(r.width<1||r.height<1)return;
    let w=Math.max(1,Math.round(r.width)),h=Math.max(1,Math.round(r.height));const k=Math.min(1,Math.sqrt(1048576/(w*h)));w=Math.max(1,Math.floor(w*k));h=Math.max(1,Math.floor(h*k));
    if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}
    if(!scale){scale=Math.min(w/info.width,h/info.height);x=(info.width-w/scale)/2;y=(info.height-h/scale)/2}
    const px=await info.render({x,y,w:w/scale,h:h/scale,cols:w,rows:h},lifetime.signal);if(disposed)return;
    ctx.putImageData(new ImageData(px,w,h),0,0);cv.dataset.hmpRasterFrame='final'}while(again&&!disposed)}
  catch(e){if(!disposed&&e?.name!=='AbortError'){label.textContent=file.name+' · '+(e?.message??'picture error')}}
  finally{busy=false}}
 let ticking=false,paused=false,seeking=null,seekWant=-1,scrub=false,ctl=null;
 function schedule(ms){if(disposed||paused||ticking||timer||!info.animated)return;timer=setTimeout(tick,Math.max(0,ms))}
 // One frame per tick. Pause, a finished loop or an error ends the chain; only one tick is in flight at a time.
 async function tick(){timer=0;if(disposed||paused||ticking)return;ticking=true;let ok=false;
  try{if(await info.next()){await paint();ok=true}else paused=true}catch{paused=true}
  finally{ticking=false}
  if(!disposed){sync();if(ok)schedule(info.delayMs())}}
 // Seeks run one at a time; while one runs, further requests only remember the latest frame.
 function goTo(k){if(disposed||k<0)return Promise.resolve();seekWant=k;if(!seeking)seeking=run();return seeking;
  async function run(){
   try{while(seekWant>=0&&!disposed){const t=seekWant;seekWant=-1;await info.seekTo(t)}}catch{paused=true}
   finally{seeking=null}
   if(disposed)return;await paint();sync();if(!paused)schedule(info.holdMs())}}
 function togglePlay(){if(disposed)return;if(paused){paused=false;if(info.animated)schedule(info.holdMs());else goTo(0)}else{paused=true;clearTimeout(timer);timer=0}sync()}
 function sync(){if(!ctl)return;const n=Math.max(1,info.frameCount),cur=Math.max(0,Math.min(n-1,info.frameIndex));
  ctl.play.textContent=paused?'Play':'Pause';ctl.slider.max=n-1;if(!scrub)ctl.slider.value=cur;
  ctl.count.textContent=(cur+1)+' / '+n+(info.scanned?'':'+');if(info.note){const t=labelText();if(label.textContent!==t)label.textContent=t}}   // a note that appears later (a cut-off animation found while indexing)
 function stepBy(d){const k=info.frameIndex+d;if(k<0||(info.scanned&&k>=info.frameCount))return;goTo(k)}
 function mediaLoaded(){return [...document.querySelectorAll('audio,video')].some(m=>m.getAttribute('src')||m.currentSrc)}
 // Keys only when the viewer itself has focus (a click on the picture focuses it). Player shortcuts stay untouched otherwise.
 function onKey(e){const t=e.target;
  if(disposed||e.ctrlKey||e.altKey||e.metaKey||!(t===container||container.contains(t)))return;
  if(t.isContentEditable||t.tagName==='TEXTAREA'||t.tagName==='SELECT'||(t.tagName==='INPUT'&&t.type!=='range'))return;
  if(document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)')||mediaLoaded())return;
  if(e.code==='Space'){if(t.tagName==='BUTTON')return;e.preventDefault();e.stopPropagation();if(!e.repeat)togglePlay();return}
  if(paused&&(e.code==='ArrowLeft'||e.code==='ArrowRight')){e.preventDefault();e.stopPropagation();stepBy(e.code==='ArrowRight'?1:-1)}}
 function buildBar(){if(disposed||ctl)return;
  const bar=document.createElement('div');bar.setAttribute('role','group');bar.setAttribute('aria-label','Animation controls');
  Object.assign(bar.style,{position:'absolute',left:'0',right:'0',bottom:'0',height:'48px',boxSizing:'border-box',zIndex:'4',display:'flex',alignItems:'center',gap:'10px',padding:'6px 10px',background:'#18212d',color:'#fff',font:'13px Segoe UI,sans-serif'});
  const play=document.createElement('button');play.type='button';Object.assign(play.style,{minWidth:'88px',minHeight:'36px',fontSize:'14px',background:'#e8eaed',color:'#111',border:'1px solid #9aa0a6',borderRadius:'3px'}); // own colours: the bar's white text must not reach a light button
  const slider=document.createElement('input');slider.type='range';slider.min='0';slider.step='1';slider.setAttribute('aria-label','Frame');
  Object.assign(slider.style,{flex:'1 1 auto',minWidth:'60px',height:'36px',margin:'0',cursor:'pointer'});
  const count=document.createElement('span');Object.assign(count.style,{minWidth:'96px',textAlign:'right',whiteSpace:'nowrap',fontVariantNumeric:'tabular-nums'});
  bar.append(play,slider,count);container.append(bar);
  ctl={bar,play,slider,count,tab:container.getAttribute('tabindex'),outline:container.style.outline};
  container.tabIndex=-1;container.style.outline='none';container.addEventListener('keydown',onKey);
  cv.style.height='calc(100% - 48px)';
  play.addEventListener('click',togglePlay);
  slider.addEventListener('pointerdown',()=>{scrub=true});
  slider.addEventListener('pointerup',()=>{scrub=false});
  slider.addEventListener('change',()=>{scrub=false});
  slider.addEventListener('input',()=>{scrub=true;goTo(+slider.value)});
  scale=0;sync();paint()}
 function unmountBar(){if(!ctl)return;const c=ctl;ctl=null;container.removeEventListener('keydown',onKey);c.bar.remove();cv.style.height='100%';
  if(c.tab===null)container.removeAttribute('tabindex');else container.setAttribute('tabindex',c.tab);container.style.outline=c.outline}
 function stop(){disposed=true;clearTimeout(timer);timer=0;ro.disconnect();unmountBar()}
 const xy=e=>{const r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height]};
 cv.addEventListener('wheel',e=>{e.preventDefault();const [px,py]=xy(e),ax=x+px/scale,ay=y+py/scale;scale=Math.max(Math.min(cv.width/info.width,cv.height/info.height)/8,Math.min(64,scale*Math.exp(-e.deltaY*.0015)));x=ax-px/scale;y=ay-py/scale;paint()},{passive:false});
 cv.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={p:xy(e),x,y};cv.setPointerCapture(e.pointerId);cv.style.cursor='grabbing'});
 cv.addEventListener('pointermove',e=>{if(!drag)return;const p=xy(e);x=drag.x-(p[0]-drag.p[0])/scale;y=drag.y-(p[1]-drag.p[1])/scale;paint()});
 const up=()=>{drag=null;cv.style.cursor='grab'};cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
 const ro=new ResizeObserver(()=>paint());ro.observe(cv);
 lifetime.signal.addEventListener('abort',()=>{stop();info.close()},{once:true});
 paint().then(()=>schedule(info.delayMs()));if(info.canAnimate)info.indexTo(2).then(()=>{if(!disposed&&info.frameCount>1)buildBar()},()=>{});
 return ()=>{stop();cv.remove();label.remove();info.close()}}
g.HMPGif={open:async(file,signal,opts)=>{try{return await open(file,signal,opts)}catch(e){throw friendly(e)}},mount:mountGif,reader};
})(globalThis);
