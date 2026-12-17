/* Bounded animated-WebP player. The RIFF chunk list is indexed lazily through 1 MiB windows into compact typed arrays
   (offset, size, duration, x, y, w, h, flags: about 38 bytes per frame, so 100k frames stay small). Frames are never
   all decoded: each ANMF payload (ALPH/VP8/VP8L) is wrapped in a tiny standalone WebP, decoded by createImageBitmap
   one frame at a time (the next one is prefetched) and composited into one RGBA canvas using libwebp's rules
   (blend / overwrite, dispose to transparent, key frames). Looping and seeking re-composite from the last key frame.
   Canvases above 64 MP are not animated: open() returns null and the caller shows the first frame as before. */
(function(g){'use strict';
const MiB=1048576,WIN=MiB,MAX_PIXELS=64*MiB,BAND=4*MiB;
const fail=m=>{throw Object.assign(Error(m),{friendly:true})};
const friendly=e=>e?.name==='AbortError'?e:(e?.friendly?e:Object.assign(Error('This animated WebP could not be read safely.'),{friendly:true,cause:e}));
const u24=(b,o)=>b[o]|(b[o+1]<<8)|(b[o+2]<<16);
const tag=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
const tick=()=>new Promise(z=>{const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();z()};c.port2.postMessage(0)});
function reader(file,signal){let base=0,buf=new Uint8Array(0),loads=0;
 return {async get(p,n){if(p<0||n<0||p+n>file.size)fail('This WebP ends early');signal?.throwIfAborted();
  if(p<base||p+n>base+buf.length){base=p;const m=Math.max(n,Math.min(WIN,file.size-p));buf=new Uint8Array(await file.slice(p,p+m).arrayBuffer());if(++loads%8===0)await tick()}
  return buf.subarray(p-base,p-base+n)}}}
// Cheap check used by the viewer before choosing this path.
async function isAnimated(file){try{const b=new Uint8Array(await file.slice(0,32).arrayBuffer());
 return b.length>=30&&tag(b,0)==='RIFF'&&tag(b,8)==='WEBP'&&tag(b,12)==='VP8X'&&!!(b[20]&2)}catch{return false}}
function index(){const x={n:0,cap:256,
 off:new Float64Array(256),size:new Uint32Array(256),dur:new Uint32Array(256),fx:new Uint32Array(256),fy:new Uint32Array(256),fw:new Uint32Array(256),fh:new Uint32Array(256),fl:new Uint8Array(256)};
 x.grow=()=>{const c=x.cap*2;for(const k of ['off','size','dur','fx','fy','fw','fh','fl']){const a=new x[k].constructor(c);a.set(x[k]);x[k]=a}x.cap=c};return x}
// flags: 1 dispose-to-background, 2 no-blend (overwrite), 4 has alpha, 8 key frame
async function open(file,signal){
 if(!await isAnimated(file))return null;
 const rd=reader(file,signal),head=await rd.get(0,30);
 const LW=u24(head,24)+1,LH=u24(head,27)+1;
 if(LW*LH>MAX_PIXELS)return null;
 if(typeof createImageBitmap!=='function'||typeof OffscreenCanvas!=='function')return null;
 const ix=index(),s={p:12+8+((head[16]|(head[17]<<8)|(head[18]<<16)|(head[19]<<24))>>>0)+((head[16]&1)?1:0),done:false,loop:0,bg:0};
 const riffEnd=Math.min(file.size,8+(((head[4]|(head[5]<<8)|(head[6]<<16)|(head[7]<<24))>>>0)));
 // Index frames from s.p until `want` frames exist, `ms` of work is used, or the end is reached.
 async function scan(want,ms){const t0=performance.now();
  try{while(!s.done&&(ix.n<want)&&(performance.now()-t0<ms||ix.n===0)){
   if(s.p+8>riffEnd){s.done=true;break}
   const h=await rd.get(s.p,8),t=tag(h,0),sz=(h[4]|(h[5]<<8)|(h[6]<<16)|(h[7]<<24))>>>0,body=s.p+8,next=body+sz+(sz&1);
   if(t==='ANIM'&&sz>=6){const b=await rd.get(body,6);s.bg=b[0]|(b[1]<<8)|(b[2]<<16)|(b[3]<<24);s.loop=b[4]|(b[5]<<8)}
   else if(t==='ANMF'&&sz>16&&body+sz<=file.size){const b=(await rd.get(body,16)).slice();
    const fx=u24(b,0)*2,fy=u24(b,3)*2,fw=u24(b,6)+1,fh=u24(b,9)+1,dur=u24(b,12),fl=b[15];
    let alpha=0;const dp=body+16,dsz=sz-16;
    if(dsz>=8){const sub=await rd.get(dp,Math.min(dsz,13)),st=tag(sub,0);
     if(st==='ALPH')alpha=4;else if(st==='VP8L'&&sub.length>=13&&(sub[12]&0x10))alpha=4}
    if(fw*fh>0&&fx<LW&&fy<LH){
     if(ix.n===ix.cap)ix.grow();const i=ix.n;
     ix.off[i]=dp;ix.size[i]=dsz;ix.dur[i]=dur;ix.fx[i]=fx;ix.fy[i]=fy;ix.fw[i]=fw;ix.fh[i]=fh;
     let f=(fl&1)|((fl&2)?2:0)|alpha;
     const full=ix.fx[i]===0&&ix.fy[i]===0&&fw>=LW&&fh>=LH;
     let key;
     if(i===0)key=true;
     else if((!alpha||(f&2))&&full)key=true;
     else{const pf=ix.fl[i-1],pfull=ix.fx[i-1]===0&&ix.fy[i-1]===0&&ix.fw[i-1]>=LW&&ix.fh[i-1]>=LH;key=!!(pf&1)&&(pfull||!!(pf&8))}
     ix.fl[i]=f|(key?8:0);ix.n++}}
   s.p=next}
  }catch(e){if(e?.name==='AbortError')throw e;s.done=true}
  if(s.p+8>riffEnd)s.done=true}
 await scan(1,50);
 if(!ix.n)fail('This animated WebP has no frames');
 const canvas=new Uint8ClampedArray(LW*LH*4),c32=new Uint32Array(canvas.buffer);
 let shown=-1,closed=false,chain=Promise.resolve(),pass=0,finished=false,pre=null,scratch=null,sctx=null;
 const ac=new AbortController(),sig=ac.signal;
 const onAbort=()=>ac.abort(signal?.reason);if(signal){if(signal.aborted)onAbort();else signal.addEventListener('abort',onAbort,{once:true})}
 let due=0;
 // One standalone WebP per frame; a VP8X header is only needed when an ALPH chunk precedes a lossy VP8 bitstream.
 async function bitmapOf(k){const off=ix.off[k],sz=ix.size[k],w=ix.fw[k],h=ix.fh[k];
  const data=new Uint8Array(await file.slice(off,off+sz).arrayBuffer());
  const x=tag(data,0)==='ALPH',parts=[];let total=4+sz;
  if(x){const v=new Uint8Array(18);v.set([86,80,56,88,10,0,0,0,0x10,0,0,0,(w-1)&255,((w-1)>>8)&255,((w-1)>>16)&255,(h-1)&255,((h-1)>>8)&255,((h-1)>>16)&255]);parts.push(v);total+=18}
  const hd=new Uint8Array(12);hd.set([82,73,70,70,total&255,(total>>8)&255,(total>>16)&255,(total>>>24)&255,87,69,66,80]);
  return createImageBitmap(new Blob([hd,...parts,data],{type:'image/webp'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'})}
 function prefetch(k){if(pre&&pre.k===k)return;dropPre();if(k<ix.n&&!closed){const p=bitmapOf(k);p.catch(()=>{});pre={k,p}}}
 function dropPre(){if(pre){const p=pre.p;pre=null;p.then(b=>b.close?.(),()=>{})}}
 // libwebp's non-premultiplied "source over" for one pixel (little-endian 0xAABBGGRR words).
 function blend(sp,dp){const sa=sp>>>24;if(sa===255)return sp;if(sa===0)return dp;
  const da0=dp>>>24,da=(da0*(256-sa))>>8,ba=sa+da,sc=Math.floor(16777216/ba);
  const ch=sh=>{const a=(sp>>>sh)&255,b=(dp>>>sh)&255;return Math.floor(((a*sa+b*da)*sc)/16777216)&255};
  return ((ba<<24)|(ch(16)<<16)|(ch(8)<<8)|ch(0))>>>0}
 function zeroRect(x,y,w,h){const x1=Math.min(LW,x+w),y1=Math.min(LH,y+h);for(let r=y;r<y1;r++)c32.fill(0,r*LW+x,r*LW+x1)}
 async function compose(k){
  const bmp=(pre&&pre.k===k)?await pre.p:await bitmapOf(k);if(pre&&pre.k===k)pre=null;else dropPre();
  try{
   const f=ix.fl[k],key=!!(f&8),fx=ix.fx[k],fy=ix.fy[k],fw=ix.fw[k],fh=ix.fh[k];
   let px=-1,py=-1,pw=0,ph=0;
   if(key)c32.fill(0);else if(k>0&&(ix.fl[k-1]&1)){px=ix.fx[k-1];py=ix.fy[k-1];pw=ix.fw[k-1];ph=ix.fh[k-1];zeroRect(px,py,pw,ph)}
   const doBlend=!key&&!(f&2),rows=Math.max(1,Math.floor(BAND/fw));
   const cw=Math.min(fw,LW-fx),chh=Math.min(fh,LH-fy);
   if(!scratch||scratch.width!==cw||scratch.height<1){scratch=new OffscreenCanvas(cw,Math.min(rows,chh));sctx=scratch.getContext('2d',{willReadFrequently:true})}
   for(let r0=0;r0<chh;r0+=rows){const rh=Math.min(rows,chh-r0);
    if(scratch.height!==rh){scratch.height=rh}
    sctx.globalCompositeOperation='copy';sctx.drawImage(bmp,0,r0,cw,rh,0,0,cw,rh);
    const src=new Uint32Array(sctx.getImageData(0,0,cw,rh).data.buffer);
    for(let r=0;r<rh;r++){const Y=fy+r0+r,drow=Y*LW+fx,srow=r*cw;
     if(!doBlend){c32.set(src.subarray(srow,srow+cw),drow);continue}
     const inPrevRow=Y>=py&&Y<py+ph;
     for(let c=0;c<cw;c++){const sp=src[srow+c];
      if(inPrevRow&&fx+c>=px&&fx+c<px+pw)c32[drow+c]=sp;else c32[drow+c]=blend(sp,c32[drow+c])}}
    if(r0+rows<chh)await tick()}
  }finally{bmp.close?.()}
  shown=k}
 async function seek(k){let j=k;while(j>0&&!(ix.fl[j]&8))j--;
  for(let i=j;i<=k;i++)await compose(i);}
 await compose(0);
 due=performance.now()+dur(0);
 function dur(k){const d=ix.dur[k];return d<1?100:Math.max(d,10)}
 const info={width:LW,height:LH,kind:'webp-anim',format:'WebP (animated)',warnings:[],
  get frameCount(){return ix.n},get scanned(){return s.done},get loopCount(){return s.loop},canAnimate:true,get frameIndex(){return Math.max(0,shown)},holdMs(){return dur(Math.max(0,shown))},indexTo(n){return info._queue(async()=>{while(ix.n<n&&!s.done)await scan(n,50)})},
  get animated(){return !finished&&(ix.n>1||!s.done)},
  delayMs(){return Math.max(0,Math.round(due-performance.now()))},
  stats:()=>({mode:'ram',frames:ix.n,indexBytes:ix.cap*38}),
  // Shows one more frame; at the end loops (loop count 0 = forever) or stops on the last frame.
  next(){if(closed||finished)return Promise.resolve(false);return info._queue(async()=>{
   if(ix.n<=shown+1&&!s.done)await scan(shown+2+64,8);
   let to;
   if(shown+1<ix.n){to=shown+1;await compose(to);prefetch(to+1)}
   else{pass++;if(s.loop>0&&pass>=s.loop){finished=true;return false}
    if(ix.n<2){finished=true;return false}
    await seek(0);to=0;prefetch(1)}
   const now=performance.now();let base=due;if(now-base>250)base=now;due=base+dur(to);
   // Keep the index growing a little each tick, bounded in time.
   if(!s.done&&ix.n<shown+3000)await scan(ix.n+256,4);
   return true})},
  _queue(fn){const p=chain.then(fn);chain=p.catch(()=>{});return p},
  async seekTo(k){return info._queue(async()=>{while(ix.n<=k&&!s.done)await scan(k+1,50);if(!ix.n||closed)return;k=Math.max(0,Math.min(k,ix.n-1));finished=false;pass=0;if(k===shown+1)await compose(k);else await seek(k);dropPre()})},
  async render(r){
   if(!r.cols||!r.rows||r.cols*r.rows>1048576||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0)fail('This view of the picture is not valid');
   if(closed)fail('This picture was closed');
   await chain;
   const out=new Uint8ClampedArray(r.cols*r.rows*4),xs=new Int32Array(r.cols),ys=new Int32Array(r.rows);
   for(let i=0;i<r.cols;i++){const v=Math.floor(r.x+(i+.5)*r.w/r.cols);xs[i]=v>=0&&v<LW?v:-1}
   for(let j=0;j<r.rows;j++){const v=Math.floor(r.y+(j+.5)*r.h/r.rows);ys[j]=v>=0&&v<LH?v:-1}
   const o32=new Uint32Array(out.buffer);
   for(let j=0;j<r.rows;j++){const Y=ys[j];if(Y<0)continue;for(let i=0;i<r.cols;i++){const X=xs[i];if(X<0)continue;o32[j*r.cols+i]=c32[Y*LW+X]}}
   return out},
  async close(){if(closed)return;closed=true;ac.abort();try{await chain}catch{}dropPre();scratch=null}};
 return info}
g.HMPWebpAnim={isAnimated,open:async(file,signal)=>{try{return await open(file,signal)}catch(e){throw friendly(e)}}};
})(globalThis);
