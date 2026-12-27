/* Bounded APNG (animated PNG) player, same shape as raster-webp-anim.js and played by the same controls (HMPGif.mount).
   The chunk list is indexed lazily through 1 MiB windows (frame rectangle, delay, dispose / blend and the byte ranges of its
   IDAT / fdAT chunks: no pixel data is kept). Frames are never all decoded: one frame's compressed data is wrapped into a tiny
   standalone PNG (fdAT -> IDAT, shared PLTE / tRNS / colour chunks), decoded by createImageBitmap one frame at a time (the next
   one prefetched) and composited with the APNG rules (HmpApng.compositor, shared with Paint). Looping and seeking re-composite
   from the last key frame. Canvases above 64 MP play at reduced size (about 16 MP; frames are decoded straight to their reduced size).
   A file that is cut off plays the frames that are complete, with a short note. Needs apng-core.js, raster-gif.js and hmp-crc32.js. */
(function(g){'use strict';
const MiB=1048576,MAX_PIXELS=64*MiB,WORK_PIXELS=16*MiB,BAND=4*MiB,MAX_SHARED=MiB,DETECT_LIMIT=8*MiB;
const fail=m=>{throw Object.assign(Error(m),{friendly:true})};
const friendly=e=>e?.name==='AbortError'?e:(e?.friendly?e:Object.assign(Error('This animated PNG could not be read safely.'),{friendly:true,cause:e}));
const tick=()=>new Promise(z=>{const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();z()};c.port2.postMessage(0)});
const loadCrc=()=>g.HmpCrc32?Promise.resolve():new Promise(done=>{const s=document.createElement('script');s.src=new URL('../hmp-crc32.js?v=8886fe34',(document.currentScript&&document.currentScript.src)||BASE).href;s.onload=s.onerror=()=>done();document.head.append(s)});
const BASE=(g.document&&g.document.currentScript&&g.document.currentScript.src)||(g.location&&g.location.href)||'';
// Cheap check used by the viewer before choosing this path: an acTL chunk with more than one frame before the first IDAT.
async function isAnimated(file){
 try{const A=g.HmpApng,rd=g.HMPGif.reader(file);const sig=await rd.get(0,8);if(!A.isPngBytes(new Uint8Array([...sig,0])))return false;
  let p=8;
  while(p+8<=file.size&&p<DETECT_LIMIT){const h=await rd.get(p,8),n=A.u32(h,0),t=A.typeOf(h,4);
   if(t==='acTL')return n>=8&&A.parseActl(await rd.get(p+8,8)).frames>1;
   if(t==='IDAT'||t==='IEND')return false;
   p+=12+n}}catch{}
 return false}
async function open(file,signal){
 if(!await isAnimated(file))return null;
 if(typeof createImageBitmap!=='function'||typeof OffscreenCanvas!=='function')return null;
 await loadCrc();if(!g.HmpCrc32)return null;
 const A=g.HmpApng,rd=g.HMPGif.reader(file,signal);
 const ih=await rd.get(8,8+13);if(A.u32(ih,0)!==13||A.typeOf(ih,4)!=='IHDR')fail('This PNG file is damaged');
 const ihdr=ih.slice(8,21),LW=A.u32(ihdr,0),LH=A.u32(ihdr,4);
 if(!LW||!LH||LW>0x7fffffff||LH>0x7fffffff)fail('This PNG file is damaged');
 const f=LW*LH>MAX_PIXELS?Math.sqrt(WORK_PIXELS/(LW*LH)):1,CW=f===1?LW:Math.max(1,Math.round(LW*f)),CH=f===1?LH:Math.max(1,Math.round(LH*f));
 const sx=v=>f===1?v:Math.round(v*f);
 // Index: one entry per complete frame (rectangle, delay, dispose, blend, first chunk and chunk count); chunk entries hold the payload offset and length.
 const fr={x:[],y:[],w:[],h:[],dur:[],disp:[],blend:[],cs:[],cn:[],key:[]},ck={off:[],len:[]},shared=[];
 const ix={get n(){return fr.x.length}};
 const rectOf=k=>{const x=sx(fr.x[k]),y=sx(fr.y[k]);return f===1?[x,y,fr.w[k],fr.h[k]]:[x,y,Math.max(1,sx(fr.x[k]+fr.w[k])-x),Math.max(1,sx(fr.y[k]+fr.h[k])-y)]};
 const s={p:33,done:false,total:0,plays:0,cur:null,sawIdat:false,truncated:false,cut:false};
 function closeCur(){const c=s.cur;s.cur=null;
  if(!c||!c.cn||(s.total&&ix.n>=s.total))return;
  fr.x.push(c.x);fr.y.push(c.y);fr.w.push(c.w);fr.h.push(c.h);fr.dur.push(A.delayMs(c.num,c.den));fr.disp.push(c.dispose);fr.blend.push(c.blend);fr.cs.push(c.cs);fr.cn.push(c.cn);
  const k=ix.n-1;fr.key.push(A.isKeyFrame({x:c.x,y:c.y,w:c.w,h:c.h,dispose:c.dispose,blend:c.blend},k,LW,LH)?1:0)}
 function addChunk(off,len){if(!s.cur)return;if(!s.cur.cn)s.cur.cs=ck.off.length;ck.off.push(off);ck.len.push(len);s.cur.cn++}
 // Index chunks from s.p until `want` frames exist, `ms` of work is used, or the end is reached.
 async function scan(want,ms){const t0=performance.now();
  try{while(!s.done&&ix.n<want&&(performance.now()-t0<ms||ix.n===0)){
   if(s.p+8>file.size){s.truncated=true;s.done=true;break}
   const h=await rd.get(s.p,8),n=A.u32(h,0),t=A.typeOf(h,4),body=s.p+8,whole=body+n+4<=file.size,len=whole?n:Math.max(0,file.size-body);
   if(t==='IEND'){s.done=true;break}
   if(t==='acTL'&&n>=8&&whole){const a=A.parseActl(await rd.get(body,8));s.total=a.frames;s.plays=a.plays}
   else if(t==='fcTL'&&n>=26&&whole){closeCur();const d=A.parseFctl(await rd.get(body,26));
    if(d.w&&d.h&&d.x<LW&&d.y<LH&&d.x+d.w<=LW&&d.y+d.h<=LH)s.cur={...d,cs:0,cn:0};}
   else if(t==='IDAT'){s.sawIdat=true;if(s.cur&&!s.cur.fd)addChunk(body,len)}
   else if(t==='fdAT'&&len>4){if(s.cur){s.cur.fd=true;addChunk(body+4,len-4)}}
   else if(!s.sawIdat&&A.SHARED.has(t)&&whole&&n<=MAX_SHARED)shared.push((await rd.get(s.p,n+12)).slice());
   if(!whole){s.truncated=true;s.done=true;break}
   s.p=body+n+4;
   if(s.done)break}
  }catch(e){if(e?.name==='AbortError')throw e;s.truncated=true;s.done=true}
  if(s.done)closeCur()}
 // A frame is complete when the next fcTL (or the end) has been seen: scan one past `want`.
 await scan(1,50);
 if(!ix.n&&!s.done)await scan(1,1e9);
 if(!ix.n)fail('This animated PNG has no frames');
 const comp=A.compositor(CW,CH);
 let shown=-1,closed=false,chain=Promise.resolve(),pass=0,finished=false,pre=null,scratch=null,sctx=null,due=0;
 const ac=new AbortController(),sig=ac.signal;
 const onAbort=()=>ac.abort(signal?.reason);if(signal){if(signal.aborted)onAbort();else signal.addEventListener('abort',onAbort,{once:true})}
 async function bitmapOf(k){const cs=fr.cs[k],last=cs+fr.cn[k]-1,start=ck.off[cs],end=ck.off[last]+ck.len[last],rr=f===1?null:rectOf(k);
  const buf=new Uint8Array(await file.slice(start,end).arrayBuffer()),payloads=[];
  for(let i=cs;i<=last;i++)payloads.push(buf.subarray(ck.off[i]-start,ck.off[i]-start+ck.len[i]));
  const blob=new Blob(A.framePieces(ihdr,fr.w[k],fr.h[k],shared,payloads),{type:'image/png'});
  return createImageBitmap(blob,rr?{premultiplyAlpha:'none',resizeWidth:rr[2],resizeHeight:rr[3],resizeQuality:'medium'}:{premultiplyAlpha:'none'})}
 function prefetch(k){if(f!==1)return;if(pre&&pre.k===k)return;dropPre();if(k<ix.n&&!closed){const p=bitmapOf(k);p.catch(()=>{});pre={k,p}}}
 function dropPre(){if(pre){const p=pre.p;pre=null;p.then(b=>b.close?.(),()=>{})}}
 async function compose(k){
  const bmp=(pre&&pre.k===k)?await pre.p:await bitmapOf(k);if(pre&&pre.k===k)pre=null;else dropPre();
  try{
   const [x,y,w,h]=rectOf(k),fm={x,y,w,h,dispose:fr.disp[k],blend:fr.blend[k]};
   const cw=Math.min(w,CW-x),rows=Math.max(1,Math.floor(BAND/Math.max(1,w))),chh=Math.min(h,CH-y);
   comp.begin(fm);
   if(!scratch||scratch.width!==w){scratch=new OffscreenCanvas(w,Math.min(rows,h));sctx=scratch.getContext('2d',{willReadFrequently:true})}
   for(let r0=0;r0<chh;r0+=rows){const rh=Math.min(rows,chh-r0);
    if(scratch.height!==rh)scratch.height=rh;
    sctx.globalCompositeOperation='copy';sctx.drawImage(bmp,0,r0,w,rh,0,0,w,rh);
    comp.draw(fm,sctx.getImageData(0,0,w,rh).data,r0,rh);
    if(r0+rows<chh)await tick()}
  }finally{bmp.close?.()}
  shown=k}
 async function seek(k){let j=k;while(j>0&&!fr.key[j])j--;comp.reset();for(let i=j;i<=k;i++)await compose(i)}
 // A frame that cannot be decoded ends the animation there (a cut-off file): the frames before it stay playable.
 function cut(k){if(k<ix.n){for(const a of Object.values(fr))a.length=k;s.cut=true;s.done=true}}
 try{await compose(0)}catch(e){if(e?.name==='AbortError')throw e;fail('The first picture of this animated PNG could not be read')}
 const dur=k=>fr.dur[k];
 due=performance.now()+dur(0);
 const info={width:LW,height:LH,kind:'apng',format:'APNG',warnings:f===1?[]:['This animated PNG is very large, so it plays at reduced size.'],
  get note(){const r=f===1?'':'plays at reduced size (very large picture)',c=(s.done&&(s.truncated||s.cut))?`cut off, ${ix.n} complete frame${ix.n===1?'':'s'} shown`:'';return [r,c].filter(Boolean).join(' · ')},
  get frameCount(){return ix.n},get scanned(){return s.done},get loopCount(){return s.plays},canAnimate:true,get frameIndex(){return Math.max(0,shown)},holdMs(){return dur(Math.max(0,shown))},indexTo(n){return info._queue(async()=>{while(ix.n<n&&!s.done)await scan(n,50)})},
  get animated(){return !finished&&(ix.n>1||!s.done)},
  delayMs(){return Math.max(0,Math.round(due-performance.now()))},
  stats:()=>({mode:f===1?'ram':'ram-reduced',frames:ix.n,workWidth:CW,workHeight:CH,scale:f}),
  // Shows one more frame; at the end loops (num_plays 0 = forever) or stops on the last frame.
  next(){if(closed||finished)return Promise.resolve(false);return info._queue(async()=>{
   if(ix.n<=shown+2&&!s.done)await scan(shown+3+64,8);
   let to=-1;
   if(shown+1<ix.n){to=shown+1;try{await compose(to);prefetch(to+1)}catch(e){if(e?.name==='AbortError'||closed)throw e;cut(to);to=-1}}
   if(to<0){pass++;if(s.plays>0&&pass>=s.plays){finished=true;return false}
    if(ix.n<2){finished=true;return false}
    await seek(0);to=0;prefetch(1)}
   const now=performance.now();let base=due;if(now-base>250)base=now;due=base+dur(to);
   if(!s.done&&ix.n<shown+3000)await scan(ix.n+256,4);
   return true})},
  _queue(fn){const p=chain.then(fn);chain=p.catch(()=>{});return p},
  async seekTo(k){return info._queue(async()=>{while(ix.n<=k&&!s.done)await scan(k+1,50);if(!ix.n||closed)return;k=Math.max(0,Math.min(k,ix.n-1));finished=false;pass=0;
   try{if(k===shown+1)await compose(k);else await seek(k)}catch(e){if(e?.name==='AbortError'||closed)throw e;cut(k);await seek(Math.max(0,k-1))}
   dropPre()})},
  async render(r){
   if(!r.cols||!r.rows||r.cols*r.rows>1048576||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0)fail('This view of the picture is not valid');
   if(closed)fail('This picture was closed');
   await chain;
   const c32=new Uint32Array(comp.canvas.buffer),out=new Uint8ClampedArray(r.cols*r.rows*4),xs=new Int32Array(r.cols),ys=new Int32Array(r.rows);
   for(let i=0;i<r.cols;i++){const v=Math.floor(r.x+(i+.5)*r.w/r.cols);xs[i]=v>=0&&v<LW?(f===1?v:Math.min(CW-1,Math.floor(v*f))):-1}
   for(let j=0;j<r.rows;j++){const v=Math.floor(r.y+(j+.5)*r.h/r.rows);ys[j]=v>=0&&v<LH?(f===1?v:Math.min(CH-1,Math.floor(v*f))):-1}
   const o32=new Uint32Array(out.buffer);
   for(let j=0;j<r.rows;j++){const Y=ys[j];if(Y<0)continue;for(let i=0;i<r.cols;i++){const X=xs[i];if(X<0)continue;o32[j*r.cols+i]=c32[Y*CW+X]}}
   return out},
  async close(){if(closed)return;closed=true;ac.abort();try{await chain}catch{}dropPre();scratch=null}};
 // Index the rest in the background (in short slices between playback ticks) so the slider reaches the last frame.
 (async function rest(){try{while(!s.done&&!closed&&ix.n<100000){await info._queue(()=>closed?0:scan(ix.n+512,6));await new Promise(r=>setTimeout(r,20))}}catch{}})();
 return info}
g.HMPApng={isAnimated,open:async(file,signal)=>{try{return await open(file,signal)}catch(e){throw friendly(e)}}};
})(globalThis);
