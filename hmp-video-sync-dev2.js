/* Native reverse seek, or a bounded source-resolution CFR FFmpeg fallback. */
(function(g){'use strict';
const MAX_BLOCK=32*1048576;
function geometry(meta){
 const width=Number(meta?.width),height=Number(meta?.height),rate=r=>{const q=String(r||'').split('/').map(Number);return q[0]/(q[1]??1);},fps=[meta?.avg_frame_rate,meta?.r_frame_rate].map(rate).find(x=>Number.isFinite(x)&&x>0)??NaN;// avg_frame_rate is 0/0 for IVF and some raw streams: use the container's base rate then
 if(!Number.isInteger(width)||width<2||!Number.isInteger(height)||height<2||!Number.isFinite(fps)||fps<=0||fps>1000)throw Error('Unknown or unsupported source video geometry');
 const bytes=width*height*4;if(!Number.isSafeInteger(bytes)||bytes>MAX_BLOCK)throw Error('A source-resolution frame exceeds the 32 MiB decode budget');
 return {width,height,fps,framesPerBlock:Math.max(1,Math.min(Math.max(1,Math.floor(fps)),Math.floor(MAX_BLOCK/bytes)))};
}
class VideoSync{
 constructor(video,engine,file,opts={}){
  Object.assign(this,{video,engine,file,opts,closed:false,mode:'native',lastPlay:false,blocks:new Map(),loading:new Set(),epoch:0});
  // Adopt the already loaded element when changing playback direction.
  this.ownsURL=!opts.reuseVideo;this.url=this.ownsURL?URL.createObjectURL(file):video.src;video.muted=true;video.preload='metadata';
  // MediaElement reports MEDIA_ERR_ABORTED when the engine intentionally
  // pauses/restarts while applying a playback curve. It is not a decode
  // failure and must not switch the bounded video path into fallback mode.
  this.error=()=>{if(this.video.error?.code===1)return;this.fallback().catch(e=>{if(!this.closed){this.mode='error';opts.onError?.(e);}});};
  video.addEventListener('error',this.error);if(this.ownsURL)video.src=this.url;this.timer=setInterval(()=>this.tick(),16);
 }
 get keepsNativePicture(){return this.mode==='native'||this.mode==='opening'||!this.canvas||this.canvas.hidden;}
 async fallback(){
  if(this.closed||this.mode!=='native')return;this.mode='opening';this.video.pause();
  const src=await HMPSegmentSource.openVideo(this.file,this.opts);
  if(this.closed){src.close();return;}this.src=src;
  try{Object.assign(this,geometry(src.videoInfo));}catch(e){src.close();throw e;}
  const canvas=this.canvas=this.opts.canvas||document.createElement('canvas');canvas.width=this.width;canvas.height=this.height;canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000';canvas.style.filter=this.video.style.filter;if(!g.HMPVideoFx)canvas.style.transform=this.video.style.transform;
  if(!this.opts.canvas)this.video.after(canvas);canvas.hidden=true;this.mode='wasm';this.tick();
 }
 tick(){if(this.closed)return;const v=this.video,e=this.engine,t=e.time,active=e.playing&&!!e.anchor&&(!e.ctx||e.ctx.currentTime>=e.anchor.clock);
  if(this.mode==='native'){
   if(!Number.isFinite(v.duration)||!v.readyState)return;
   if(e.speed<0){v.pause();const target=Math.max(0,Math.min(v.duration,t));if(!v.seeking&&Math.abs(v.currentTime-target)>.008)v.currentTime=target;return;}
   if(Math.abs(v.currentTime-t)>.18&&!v.seeking)v.currentTime=Math.min(v.duration,t);
   let rate=Math.abs(e.speed)||1;
   if(e.speed>0&&e.automationClock){const lo=Math.max(0,t-.005),hi=Math.min(e.duration,t+.005),dt=e.automationClock.output(hi)-e.automationClock.output(lo);if(dt>0)rate=Math.max(.1,Math.min(5,(hi-lo)/dt));}
   if(Math.abs(v.playbackRate-rate)>.001)v.playbackRate=rate;
   if(!active)this.playBlocked=false;
   if(active&&v.paused&&!this.lastPlay&&!this.playBlocked){this.lastPlay=true;v.play().then(()=>{if(this.closed||!e.playing||!e.anchor||e.speed<0)v.pause();}).catch(err=>{if(err?.name==='AbortError')return;if(!this.closed&&e.playing&&e.anchor&&e.speed>=0){this.opts.onError?.(err);this.playBlocked=true;}}).finally(()=>{this.lastPlay=false;});}
   else if(!active&&!v.paused)v.pause();return;
  }
  if(this.mode!=='wasm')return;
  if(!g.HMPVideoFx&&this.canvas.style.transform!==v.style.transform)this.canvas.style.transform=v.style.transform;if(this.canvas.style.filter!==v.style.filter)this.canvas.style.filter=v.style.filter;
  const n=this.framesPerBlock,frame=Math.max(0,Math.min(Math.ceil(e.duration*this.fps)-1,Math.floor(t*this.fps+1e-6))),k=Math.floor(frame/n),dir=e.speed<0?-1:1;
  if(this.lastBlock!==undefined&&(Math.abs(k-this.lastBlock)>1||this.lastDir!==dir)){this.epoch++;this.decodeAbort?.abort();this.decodeAbort=new AbortController();this.loading.clear();this.drawn=null;}
  this.lastBlock=k;this.lastDir=dir;this.decodeAbort??=new AbortController();
  for(const key of this.blocks.keys())if(key!==k&&key!==k+dir)this.blocks.delete(key);
  const b=this.blocks.get(k);if(b){const stride=b.width*b.height*4,j=Math.min(b.bytes.length/stride-1,frame-k*n);
   if(j>=0&&this.drawn!==k+':'+j){this.drawn=k+':'+j;const a=new Uint8ClampedArray(b.bytes.buffer,b.bytes.byteOffset+j*stride,stride);this.canvas.getContext('2d').putImageData(new ImageData(a,b.width,b.height),0,0);if(this.canvas.hidden){this.canvas.hidden=false;v.hidden=true;}}}
  // At most two 32 MiB decoded blocks, with stale work cancelled on discontinuous seek.
  for(const target of [k,k+dir]){
   if(this.loading.size>=this.src.parallelism)break;
   const at=target*n/this.fps;if(target<0||at>=e.duration||this.blocks.has(target)||this.loading.has(target))continue;
   const count=Math.min(n,Math.ceil(e.duration*this.fps)-target*n);if(count<1)continue;
   this.loading.add(target);const epoch=this.epoch;
   this.src.decode(at,Math.min(count/this.fps,e.duration-at),this.width,this.height,this.fps,{frameCount:count,priority:target===k?0:2,signal:this.decodeAbort.signal}).then(x=>{if(!this.closed&&epoch===this.epoch&&(target===this.lastBlock||target===this.lastBlock+this.lastDir))this.blocks.set(target,x);}).catch(err=>{if(!this.closed&&epoch===this.epoch&&err?.name!=='AbortError'){this.mode='error';this.decodeAbort?.abort();this.src?.close();this.blocks.clear();this.opts.onError?.(err);}}).finally(()=>{if(epoch===this.epoch)this.loading.delete(target)});
  }
 }
 close(){this.closed=true;this.decodeAbort?.abort();clearInterval(this.timer);this.src?.close();this.blocks.clear();this.video.removeEventListener('error',this.error);this.video.pause();if(this.ownsURL){this.video.removeAttribute('src');this.video.load();URL.revokeObjectURL(this.url);}if(this.canvas){if(this.opts.canvas)this.canvas.hidden=true;else this.canvas.remove();}}
}
g.HMPVideoSync=VideoSync;g.HMPVideoGeometry=geometry;
})(globalThis);
