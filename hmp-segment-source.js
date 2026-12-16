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
async function open(file,{rate=48000,channels=2,bits=32,workerURL=new URL('./hmp-ffmpeg-worker.js',g.location.href).href,pcmWorkerURL='./hmp-pcm-worker.js',coreURL=new URL('./ffmpeg/ffmpeg-core.js',g.location.href).href,core,pcmWorkers,ffmpegWorkers=2,readAhead=true,audioStreamIndex,gapPolicy='strict',sourceKind='auto'}={}){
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
  pool=new Pool(workerURL,{file,coreURL,core,audioStreamIndex,gapPolicy},ffN,FFMPEG_WORKER_CALL_LIMIT);const info=await pool.first();
  return {...info,sourceRate:info.rate,sourceChannels:info.channels,rate,channels,bits,kind:'ffmpeg',parallelism:ffN,
   decode:(start,count,opts={})=>count===0?Promise.resolve(Array.from({length:channels},()=>new Float32Array(0))):pool.call('decode',{start,count,rate,channels,bits},opts),stats:()=>pool.stats(),close:()=>pool.close()};
 }catch(e){pool?.close();throw e;}
}
async function openVideo(file,{workerURL=new URL('./hmp-ffmpeg-worker.js',g.location.href).href,coreURL=new URL('./ffmpeg/ffmpeg-core.js',g.location.href).href,core,videoWorkers=2}={}){
 if(!core&&typeof g.hmpBundledCodecCore==='function')core=await g.hmpBundledCodecCore();// hosted pages: ffmpeg-core.wasm lives in hmpweb_storage
 const pool=new Pool(workerURL,{file,coreURL,core},limit(videoWorkers,Math.min(g.navigator?.hardwareConcurrency||2,(g.navigator?.deviceMemory||4)<=2?1:2)),FFMPEG_WORKER_CALL_LIMIT);try{const info=await pool.first();if(!info.video)throw Error('No video stream');return {...info,parallelism:pool.size,decode:(at,seconds,width,height,fps,opts={})=>pool.call('video',{at,seconds,width,height,fps,frameCount:opts.frameCount},opts),stats:()=>pool.stats(),close:()=>pool.close()};}catch(e){pool.close();throw e;}
}
g.HMPSegmentSource={open,openVideo,Pool};
})(globalThis);
