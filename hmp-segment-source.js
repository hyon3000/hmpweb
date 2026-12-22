/* Bounded, priority-aware Worker pool. Each FFmpeg instance has its own FS. */
(function(g){'use strict';
const abort=()=>new DOMException('Cancelled','AbortError');
const fatalWasm=e=>/memory access out of bounds|unreachable executed|RuntimeError/i.test(String(e?.message||e));
// FFmpeg.wasm's reusable core traps after repeated invocations on some builds.
// Retire it before accumulation reaches the observed failure; PCM workers are unaffected.
const FFMPEG_WORKER_CALL_LIMIT=32;
class RPC{
 constructor(url){this.worker=new Worker(url);this.id=0;this.pending=new Map();
  this.worker.onmessage=({data:m})=>{const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error)):p.resolve(m.result);};
  this.worker.onerror=e=>this.close(Error(e.message||'Worker failed'));this.worker.onmessageerror=()=>this.close(Error('Decoder response could not be decoded'));}
 call(op,data={}){if(!this.worker)return Promise.reject(Error('Closed decoder'));return new Promise((resolve,reject)=>{const id=++this.id;const timer=null;this.pending.set(id,{resolve,reject,timer});try{this.worker.postMessage({id,op,...data});}catch(e){this.pending.delete(id);clearTimeout(timer);reject(e);}});}
 close(error=abort()){this.worker?.terminate();this.worker=null;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(error);}this.pending.clear();}
}
function limit(n,max){return Math.max(1,Math.min(max,Math.floor(Number(n)||1)));}
class Pool{
 constructor(url,init,size,maxCalls=Infinity){this.url=url;this.init=init;this.size=size;this.maxCalls=maxCalls;this.slots=[];this.queue=[];this.closed=false;this.active=0;this.peak=0;this.recycled=0;}
 async first(){const s=this.make();s.busy=true;try{return await s.ready;}finally{s.busy=false;this.pump();}}
 make(){const rpc=new RPC(this.url),s={rpc,busy:false,calls:0,ready:rpc.call('open',this.init).catch(e=>{rpc.close(e);throw e;})};this.slots.push(s);return s;}
 call(op,data,opts={}){
  if(this.closed||opts.signal?.aborted)return Promise.reject(abort());
  if(this.queue.length>=64)return Promise.reject(Error('Decoder queue full'));
  return new Promise((resolve,reject)=>{
   const j={op,data,opts,resolve,reject,started:false};
   j.cancel=()=>{if(j.started){j.slot?.rpc.close(abort());return;}const k=this.queue.indexOf(j);if(k>=0)this.queue.splice(k,1);opts.signal?.removeEventListener('abort',j.cancel);reject(abort());};
   opts.signal?.addEventListener('abort',j.cancel,{once:true});
   this.queue.push(j);this.queue.sort((a,b)=>(a.opts.priority??0)-(b.opts.priority??0));this.pump();
  });
 }
 pump(){
  while(!this.closed&&this.queue.length){
   let s=this.slots.find(x=>!x.busy&&x.rpc.worker);
   if(!s){this.slots=this.slots.filter(x=>x.busy||x.rpc.worker);}if(!s&&this.slots.length<this.size){try{s=this.make();}catch(e){const j=this.queue.shift();j.opts.signal?.removeEventListener('abort',j.cancel);j.reject(e);continue;}}
   if(!s){if(!this.slots.some(x=>x.busy)){for(const j of this.queue.splice(0)){j.opts.signal?.removeEventListener('abort',j.cancel);j.reject(Error('No decoder worker available'));}}return;}
   const j=this.queue.shift();j.started=true;j.slot=s;s.busy=true;this.active++;this.peak=Math.max(this.peak,this.active);
   let retry=false;
   s.ready.then(()=>{j.opts.signal?.throwIfAborted();return s.rpc.call(j.op,j.data);}).then(x=>{j.opts.signal?.throwIfAborted();j.resolve(x);}).catch(e=>{
    if(!this.closed&&!j.opts.signal?.aborted&&!j.retried&&fatalWasm(e)){j.retried=true;retry=true;s.rpc.close(e);}
    else j.reject(e);
   }).finally(()=>{
    j.opts.signal?.removeEventListener('abort',j.cancel);s.busy=false;this.active--;s.calls++;
    if(!s.rpc.worker||this.closed||s.calls>=this.maxCalls){s.rpc.close();this.slots=this.slots.filter(x=>x!==s);this.recycled++;}
    if(retry){if(this.closed||j.opts.signal?.aborted)j.reject(abort());else{j.started=false;j.slot=null;j.opts.signal?.addEventListener('abort',j.cancel,{once:true});this.queue.push(j);this.queue.sort((a,b)=>(a.opts.priority??0)-(b.opts.priority??0));}}
    this.pump();
   });
  }
 }
 close(){this.closed=true;for(const j of this.queue.splice(0)){j.opts.signal?.removeEventListener('abort',j.cancel);j.reject(abort());}for(const s of this.slots)s.rpc.close();}
 stats(){return {workers:this.slots.length,active:this.active,peak:this.peak,queued:this.queue.length,limit:this.size,recycled:this.recycled};}
}
// Raw .mp3 files: FFmpeg finds a position without a seek table by reading the file from the start, so each short decode
// far into a long file re-reads tens of MB (measured: 1 to 3 s per 1 s block at 2 h). hmp-mp3-index-worker.js records the
// byte offset of every 4th frame once (sequential reads, O(1) memory); decode() then hands FFmpeg only the few KB of the
// wanted range. Verified once against the plain path on the first part of the file; any doubt switches it off for the file.
class Mp3Index{
 constructor(file,url,startTime){this.file=file;this.offs=new Float64Array(4096);this.n=0;this.done=false;this.ok=true;this.good=false;this.checked=false;this.skip=0;this.startTime=startTime||0;this.listeners=[];
  try{this.worker=new Worker(url);}catch{this.worker=null;return;}
  this.worker.onmessage=({data:m})=>{
   if(m.type==='info'){this.spf=m.spf;this.rate=m.rate;this.skip=Math.max(0,Math.round(this.startTime*m.rate));}
   else if(m.type==='offs'){
    if(m.at!==this.n){this.dead();return;}
    if(this.n+m.offs.length>this.offs.length){const o=new Float64Array(Math.max(this.offs.length*2,this.n+m.offs.length));o.set(this.offs.subarray(0,this.n));this.offs=o;}
    this.offs.set(m.offs,this.n);this.n+=m.offs.length;
   }
   else if(m.type==='done'){this.done=true;this.frames=m.frames;this.worker?.terminate();this.worker=null;}
   else if(m.type==='fail'){this.dead();return;}
   for(const f of this.listeners)f(this);
  };
  this.worker.onerror=()=>this.dead();
  this.worker.postMessage({file});}
 dead(){this.ok=false;this.good=false;this.checked=true;this.n=0;this.worker?.terminate();this.worker=null;}
 close(){this.dead();this.listeners=[];}
 // {blob,trim} for output samples [start,start+count) at `rate`, or null (not indexed yet, not verified, or near the end).
 plan(start,count,rate){
  if(!this.ok||!this.n||!this.spf)return null;
  const sr=this.rate,spf=this.spf,raw=start*sr/rate+this.skip,end=raw+count*sr/rate;
  if(this.done&&end>(this.frames*spf)-2*sr)return null;
  const lead=Math.ceil(.25*sr/spf)+4,f0=Math.max(0,Math.floor((Math.floor(raw/spf)-lead)/4)*4),k0=f0/4,k1=Math.ceil((Math.floor(end/spf)+4)/4);
  if(k1>=this.n)return null;
  return {blob:this.file.slice(this.offs[k0],this.offs[k1]),trim:(raw-f0*spf)*rate/sr};
 }
}
// Core chain: main core -> "extra" core (AV1 via libdav1d, tracker/game music, JPEG 2000 ...). Formats only the extra core
// reads (hmpPreferExtraCore) start there; a main-core open that fails, or that finds a codec only the extra core decodes
// (AV1), is retried once on the other core. mk(extraCore|null) builds a Pool; the extra core is loaded on demand.
const EXTRA_ONLY_CODECS=new Set(['av1']);
const wantsExtra=i=>!!i&&(EXTRA_ONLY_CODECS.has(i.videoInfo?.codec_name)||(i.audioTracks||[]).some(t=>EXTRA_ONLY_CODECS.has(t.codec_name)));
async function startPool(mk,file,mainCore){
 const loadExtra=()=>typeof g.hmpBundledExtraCore==='function'?g.hmpBundledExtraCore():Promise.reject(Error('No extra decoder'));
 let order=g.hmpPreferExtraCore?.(file)?['extra','main']:['main','extra'],lastErr=null;
 for(let k=0;k<order.length;k++){
  let c=null;
  if(order[k]==='extra'){try{c=await loadExtra();}catch(e){if(e?.name==='AbortError')throw e;lastErr||=e;continue;}}
  const pool=mk(c);
  try{
   const info=await pool.first();
   if(order[k]==='main'&&wantsExtra(info)&&order.includes('extra')){pool.close();order=['extra'];k=-1;continue;}
   return {pool,info};
  }catch(e){pool.close();if(e?.name==='AbortError')throw e;lastErr=e;}
 }
 throw lastErr||Error('No decoder could open this file');
}
async function open(file,{rate=48000,channels=2,bits=32,workerURL=new URL('./hmp-ffmpeg-worker.js?v=5232c116',g.location.href).href,pcmWorkerURL='./hmp-pcm-worker.js',coreURL=new URL('./ffmpeg/ffmpeg-core.js',g.location.href).href,core,pcmWorkers,ffmpegWorkers=2,readAhead=true,audioStreamIndex,gapPolicy='strict',sourceKind='auto',mp3Index=true}={}){
 if(!core&&typeof g.hmpBundledCodecCore==='function')core=await g.hmpBundledCodecCore();// hosted pages: ffmpeg-core.wasm lives in hmpweb_storage, not next to the page
 const hw=g.navigator?.hardwareConcurrency||2,mem=g.navigator?.deviceMemory||4;
 const pcmN=limit(pcmWorkers??Math.min(hw>2?hw-1:hw,mem<=2?2:4),8);
 const ffN=limit(ffmpegWorkers,Math.min(hw,mem<=2?1:2));
 const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
 const type=String.fromCharCode(...head.slice(0,4));
 let pool;
 try{
  if(sourceKind!=='ffmpeg'&&(type==='caff'||type==='riff'||(type==='FORM'&&['AIFF','AIFC'].includes(String.fromCharCode(...head.slice(8,12))))||(['RIFF','RIFX','RF64','BW64'].includes(type)&&String.fromCharCode(...head.slice(8,12))==='WAVE'))){
   pool=new Pool(pcmWorkerURL,{file,readAhead},pcmN);
   try{
    const info=await pool.first();
    // Very high byte-rate sources are often bandwidth-bound; two workers
    // are a conservative default. Explicit configuration may use up to eight.
    if(pcmWorkers===undefined&&info.rate*info.align>=512*1024**2)pool.size=Math.min(pcmN,2);
    return {...info,sourceRate:info.rate,sourceChannels:info.channels,rate,channels,bits,kind:'pcm',parallelism:pool.size,
     async decode(start,count,opts={}){
      // Split expensive PCM requests at absolute output sample boundaries.
      // Small jobs stay whole; concurrent cache pages occupy the other workers.
      if(!Number.isSafeInteger(start)||start<0||!Number.isInteger(count)||count<0||count>rate*2)throw Error('Invalid output block');
      count=Math.max(0,Math.min(count,Math.ceil(info.duration*rate)-start));
      const rawBytes=count*info.rate/rate*info.align;
      const n=Math.min(pool.size,Math.max(1,count),Math.max(1,Math.ceil(rawBytes/(16*1024**2))));
      if(n===1)return pool.call('decode',{start,count,rate,channels,bits},opts);
      const out=Array.from({length:channels},()=>new Float32Array(count));
      await Promise.all(Array.from({length:n},(_,i)=>{
       const a=Math.floor(i*count/n),b=Math.floor((i+1)*count/n);
       return pool.call('decode',{start:start+a,count:b-a,rate,channels,bits},opts).then(planes=>{
        if(planes.some(x=>x.length!==b-a))throw Error('Short parallel PCM block');
        planes.forEach((x,c)=>out[c].set(x,a));
       });
      }));return out;
     },stats:()=>pool.stats(),close:()=>pool.close()};
   }catch(e){pool.close();if(sourceKind==='pcm'||!/^Unsupported (WAVE|CAF|AIFF) codec/.test(String(e?.message||e)))throw e;}
  }
  if(sourceKind==='pcm')throw Error('Not a PCM container (paged PCM decoder not applicable)');
  let info;({pool,info}=await startPool(c=>new Pool(workerURL,{file,coreURL:c?undefined:coreURL,core:c||core,audioStreamIndex,gapPolicy},ffN,FFMPEG_WORKER_CALL_LIMIT),file,core));
  let ix=null;
  const tr=info.audioTracks?.find(t=>t.index===info.audioStreamIndex);
  if(mp3Index&&tr?.codec_name==='mp3'&&info.audio&&!info.video&&(type.slice(0,3)==='ID3'||(head[0]===0xFF&&(head[1]&0xE0)===0xE0))){
   ix=new Mp3Index(file,new URL('./hmp-mp3-index-worker.js',g.location.href).href,Number(tr.start_time));
   // First use: the indexed range must decode to the same samples as the plain path (checked ~10 s in, at low priority).
   const verify=async()=>{
    if(ix.checked||ix.n<8)return;ix.checked=true;
    try{
     const n=Math.max(1,Math.floor(rate*.5)),st=Math.floor(Math.min(10,Math.max(0,(ix.n*4*ix.spf/ix.rate)/2-2))*rate),sl=ix.plan(st,n,rate);
     if(!sl){ix.checked=false;return;}
     const a=await pool.call('decode',{start:st,count:n,rate,channels,bits},{priority:9}),b=await pool.call('decode',{start:st,count:n,rate,channels,bits,slice:sl},{priority:9});
     let worst=0;for(let c=0;c<channels;c++)for(let i=0;i<n;i++)worst=Math.max(worst,Math.abs(a[c][i]-b[c][i]));
     ix.good=ix.ok&&worst<1e-4;ix.worst=worst;
    }catch{ix.good=false;}
   };
   ix.listeners.push(()=>{if(!ix.checked&&ix.n>=8)verify();});
  }
  return {...info,sourceRate:info.rate,sourceChannels:info.channels,rate,channels,bits,kind:'ffmpeg',parallelism:ffN,mp3Index:ix,
   decode:(start,count,opts={})=>{if(count===0)return Promise.resolve(Array.from({length:channels},()=>new Float32Array(0)));
    const sl=ix&&ix.good?ix.plan(start,count,rate):null;
    const plain=()=>pool.call('decode',{start,count,rate,channels,bits},opts);
    return sl?pool.call('decode',{start,count,rate,channels,bits,slice:sl},opts).catch(e=>{if(e?.name==='AbortError'||opts.signal?.aborted)throw e;ix.good=false;return plain();}):plain();},stats:()=>pool.stats(),close:()=>{ix?.close();pool.close();}};
 }catch(e){pool?.close();throw e;}
}
async function openVideo(file,{workerURL=new URL('./hmp-ffmpeg-worker.js?v=5232c116',g.location.href).href,coreURL=new URL('./ffmpeg/ffmpeg-core.js',g.location.href).href,core,videoWorkers=2}={}){
 if(!core&&typeof g.hmpBundledCodecCore==='function')core=await g.hmpBundledCodecCore();// hosted pages: ffmpeg-core.wasm lives in hmpweb_storage
 let pool;try{let info;({pool,info}=await startPool(c=>new Pool(workerURL,{file,coreURL:c?undefined:coreURL,core:c||core},limit(videoWorkers,Math.min(g.navigator?.hardwareConcurrency||2,(g.navigator?.deviceMemory||4)<=2?1:2)),FFMPEG_WORKER_CALL_LIMIT),file,core));if(!info.video)throw Error('No video stream');return {...info,parallelism:pool.size,decode:(at,seconds,width,height,fps,opts={})=>pool.call('video',{at,seconds,width,height,fps,frameCount:opts.frameCount},opts),stats:()=>pool.stats(),close:()=>pool.close()};}catch(e){pool?.close();throw e;}
}
g.HMPSegmentSource={open,openVideo,Pool};
})(globalThis);
