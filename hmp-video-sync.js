/* Native video first, local FFmpeg bounded RGBA fallback. */
(function(g){'use strict';
class VideoSync{
 constructor(video,engine,file,opts={}){
  Object.assign(this,{video,engine,file,opts,closed:false,mode:'native',lastPlay:false,blocks:new Map(),loading:new Set(),epoch:0});
  this.url=URL.createObjectURL(file);video.muted=true;video.preload='metadata';
  this.error=()=>this.fallback().catch(e=>{this.mode='error';opts.onError?.(e);});
  video.addEventListener('error',this.error);video.src=this.url;
  this.timer=setInterval(()=>this.tick(),40);
 }
 async fallback(){
  if(this.closed||this.mode!=='native')return;this.mode='opening';this.video.pause();
  const canvas=this.canvas=this.opts.canvas||document.createElement('canvas');canvas.width=640;canvas.height=360;canvas.style.cssText='width:100%;max-height:60vh;object-fit:contain';if(!this.opts.canvas)this.video.after(canvas);
  this.video.hidden=true;canvas.hidden=false;const src=await HMPSegmentSource.openVideo(this.file,this.opts);
  if(this.closed){src.close();return;}this.src=src;this.mode='wasm';this.width=640;this.height=360;this.fps=12;this.tick();
 }
 tick(){if(this.closed)return;const v=this.video,e=this.engine,t=e.time,active=e.playing&&!!e.anchor;
  if(this.mode==='native'){
   if(!Number.isFinite(v.duration)||!v.readyState)return;
   if(Math.abs(v.currentTime-t)>.18&&!v.seeking)v.currentTime=Math.min(v.duration,t);
   v.playbackRate=e.speed||1;
   if(active&&v.paused&&!this.lastPlay){this.lastPlay=true;v.play().catch(()=>{}).finally(()=>{this.lastPlay=false;});}
   else if(!active&&!v.paused)v.pause();return;
  }
  if(this.mode!=='wasm')return;
  const k=Math.floor(t);
  for(const key of this.blocks.keys())if(key<k-1||key>k+1)this.blocks.delete(key);
  const b=this.blocks.get(k);if(b){
   const stride=b.width*b.height*4,n=b.bytes.length/stride,j=Math.min(n-1,Math.max(0,Math.floor((t-k)*b.fps)));
   if(j>=0&&this.drawn!==k+':'+j){this.drawn=k+':'+j;const a=new Uint8ClampedArray(b.bytes.buffer,b.bytes.byteOffset+j*stride,stride);this.canvas.getContext('2d').putImageData(new ImageData(a,b.width,b.height),0,0);}
  }
  // Bounded concurrent current/next-second decodes. Each FFmpeg
  // worker owns a separate filesystem and codec state.
  for(const target of [k,k+1]){
   if(this.loading.size>=this.src.parallelism)break;
   if(target>=e.duration||this.blocks.has(target)||this.loading.has(target))continue;
   this.loading.add(target);
   this.src.decode(target,Math.min(1,e.duration-target),this.width,this.height,this.fps,{priority:target===k?0:2}).then(x=>{if(!this.closed&&Math.abs(Math.floor(e.time)-target)<=1)this.blocks.set(target,x);}).catch(err=>{if(!this.closed){this.mode='error';this.opts.onError?.(err);}}).finally(()=>this.loading.delete(target));
  }
 }
 close(){this.closed=true;clearInterval(this.timer);this.src?.close();this.blocks.clear();this.video.removeEventListener('error',this.error);this.video.pause();this.video.removeAttribute('src');this.video.load();URL.revokeObjectURL(this.url);if(this.canvas){if(this.opts.canvas)this.canvas.hidden=true;else this.canvas.remove();}}
}
g.HMPVideoSync=VideoSync;
})(globalThis);
