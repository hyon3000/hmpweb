/* Disk-backed forward MIDI PCM. Automation is compiled using exactly the
   Save As MID event writer; original score and source time stay untouched. */
(function(g){'use strict';
const abort=()=>new DOMException('Cancelled','AbortError');
// Above this PCM size the piece is rendered lazily around the playhead (O(1) disk and memory) instead of pre-rendered to one file.
const EAGER_BYTES=256*1048576,LAZY_SKIP_S=8;
// Seek index of a very large MIDI file: checkpoints (reading position of every track + the small playback state, see seek-index.js in the MIDI
// worker) taken about every 32 MB, so a far seek replays only the bytes after the nearest checkpoint instead of every earlier event.
// The quick scan indexes the part it reached; run() continues in one background worker (cancellable) while a seek that lands in the
// not-yet-indexed part waits (ready()) with a friendly progress note. Table size is capped by the worker (O(1) in the file size).
const SEEK_MARGIN_S=.05;
class SeekIndex{
 #waiters=new Set();#client=null;   // private: a song object holding this index must stay structured-cloneable
 constructor(seek,file){this.file=file;this.cps=[];this.done=!!seek?.done;this.failed=false;this.running=false;this.cancelled=false;this.fraction=this.done?1:0;if(seek?.cps)this.add(seek.cps);}
 get covered(){return this.cps.length?this.cps[this.cps.length-1].secs:0;}
 get settled(){return this.done||this.failed||this.cancelled||!this.running;}
 add(list){for(const cp of list||[])if(!this.cps.length||cp.secs>=this.covered)this.cps.push(cp);if(this.cps.length&&this.file?.size)this.fraction=Math.max(this.fraction,this.cps[this.cps.length-1].used/this.file.size);this.wake();}
 // The checkpoint to restore from for a source position (seconds): the latest one safely before it, or null (replay from the start).
 find(position){let lo=0,hi=this.cps.length;const limit=position-SEEK_MARGIN_S;while(lo<hi){const mid=(lo+hi)>>1;if(this.cps[mid].secs<=limit)lo=mid+1;else hi=mid;}return lo?this.cps[lo-1]:null;}
 wake(){for(const w of [...this.#waiters])w();}
 // Resolves when the index reaches `position` (or no more indexing is going to happen); never rejects except on cancel.
 ready(position,{note,signal}={}){
  if(this.covered>=position||this.settled)return Promise.resolve();
  return new Promise((resolve,reject)=>{
   const finish=e=>{this.#waiters.delete(check);signal?.removeEventListener('abort',onAbort);e?reject(e):resolve();},onAbort=()=>finish(signal.reason||abort());
   let shown=-1;const check=()=>{if(this.covered>=position||this.settled)return finish();const pct=Math.floor(this.fraction*100);if(pct!==shown){shown=pct;note?.('Preparing this very large file so you can jump anywhere… '+pct+'%');}};
   this.#waiters.add(check);signal?.addEventListener('abort',onAbort,{once:true});check();
  });
 }
 // Background pass from the last checkpoint to the end of the file. deps: {wasm(), makeClient(), alive(), onDone(index)}.
 async run(deps){
  if(this.running||this.done)return;this.running=true;let client=null;
  try{
   client=this.#client=deps.makeClient();const wasm=await deps.wasm();
   const r=await client.request('seekIndex',{file:this.file,wasm,resume:this.cps[this.cps.length-1]||null},p=>{if(!deps.alive()){this.cancelled=true;client.close();return;}this.add(p.seekCps);this.fraction=Math.max(this.fraction,p.progress||0);this.wake();});
   this.add(r.result.seekCps);this.done=true;this.fraction=1;this.duration=r.result.duration;try{deps.onDone?.(this);}catch{}
  }catch{this.failed=!this.cancelled;}   // a failed or cancelled build only means seeks fall back to the slower replay; nothing is shown
  finally{this.running=false;try{client?.close();}catch{}this.#client=null;this.wake();}
 }
 disable(){this.cps=[];this.done=this.failed=true;this.wake();}
 close(){this.cancelled=true;this.#client?.close();this.wake();}
}
class DiskPCM{
 constructor(synth,onerror=()=>{},deps={}){Object.assign(this,{synth,onerror,deps,closed:false,pending:true,reusable:true,reverse:false,ready:0,startOffset:0,started:false,epoch:0,tailDone:false});this.cancel=new AbortController();}
 check(){this.cancel.signal.throwIfAborted();}
 async init(song,position,speed,pitch,rate,reverse,progress=()=>{},mode='pcm'){
  if(reverse||!song.streaming||!navigator.storage?.getDirectory)throw Error('Disk MIDI playback requires OPFS and a forward paged MIDI source');
  this.transportSpeed=speed;this.speed=this.deps.curves?1:speed;this.automated=!!this.deps.curves;this.curves=this.deps.curves;this.rate=rate;this.duration=song.duration;
  this.stride=(this.synth.midiStereoMode==='stereo'||(this.synth.midiStereoMode!=='mono'&&song.file.size<16*1048576))?2:1;this.mode=this.automated?'disk-automation':'disk-forward';
  this.initTask=this.prepare(song,speed,pitch,rate,progress);try{await this.initTask;}catch(e){this.close();throw e;}
 }
 async prepare(song,speed,pitch,rate,progress){
  const signal=this.cancel.signal,{Pool,options,wasm,scan}=this.deps;
  this.root=await navigator.storage.getDirectory();this.check();this.name='hmp-midi-pcm-'+crypto.randomUUID();this.dir=await this.root.getDirectoryHandle(this.name,{create:true});this.check();
  let target=song,actualSpeed=speed,actualPitch=pitch;
  if(this.automated){
   if(this.curves.speed.some(p=>p.y<=0))throw Error('A zero speed keyframe has no finite MIDI tempo; set a positive value for prepared MIDI automation playback.');
   const mid=await this.dir.getFileHandle('automation.mid',{create:true});this.check();this.midiWriter=await mid.createWritable();this.check();let cw=null,mapHandle=null;
   if(this.curves.speed.length){mapHandle=await this.dir.getFileHandle('clock.f64',{create:true});this.check();this.mapWriter=await mapHandle.createWritable();this.check();cw=new HMPAutomationClock.Writer(this.mapWriter);}
   await HMPMidiAutomation.exportMidi(song.file,this.curves,signal,this.midiWriter,text=>progress(.01,0,false,0,text),cw?(a,b)=>cw.point(a,b):null);this.check();
   if(cw){await cw.flush();await this.mapWriter.close();this.mapWriter=null;this.check();this.clock=new HMPAutomationClock.Clock(await mapHandle.getFile(),e=>this.fail(e));}
   await this.midiWriter.close();this.midiWriter=null;this.check();const file=await mid.getFile();this.check();
   const core=await wasm();this.check();const result=await scan(file,rate,core,signal,p=>progress(.02,0,false,0,'Scanning automated MIDI'));this.check();target={...result,file,streaming:true};this.core=core;actualSpeed=1;actualPitch=0;
  }
  const lazy=Math.ceil(target.duration/actualSpeed*rate)*this.stride*4>EAGER_BYTES;this.lazy=lazy;let handle=null;
  if(!lazy){handle=await this.dir.getFileHandle('pcm.f32',{create:true});this.check();this.writer=await handle.createWritable();this.check();}
  const core=this.core||await wasm();this.core=lazy?core:null;this.check();this.pool=new Pool();
  const opts={...options(this.synth,rate,actualSpeed,actualPitch,0,target.duration,'pcm'),stereo:this.stride===2,exportCacheBytes:16*1048576};
  const {remaining}=await this.pool.init(target,this.synth,opts,core);this.check();if(!Number.isSafeInteger(remaining)||remaining<1||!Number.isSafeInteger(remaining*this.stride*4))throw Error('Invalid disk MIDI PCM frame count');
  this.fullTotal=this.total=remaining;
  if(lazy)return this.openLazy(target,actualSpeed,rate,core,opts,remaining,progress);
  for(let done=0;done<remaining;){this.check();const n=Math.min(16384,remaining-done),{result}=await this.pool.chunk(n,false);this.check();if(result.length!==n*this.stride)throw Error('Short disk MIDI PCM chunk');await this.writer.write(result);done+=n;progress(Math.min(.999,done/remaining),0,false,0,this.automated?'Automated MIDI PCM':'Disk forward MIDI PCM');}
  this.pool.close();this.pool=null;await this.writer.close();this.writer=null;this.check();this.file=await handle.getFile();this.check();if(this.file.size!==remaining*this.stride*4)throw Error('Incomplete disk MIDI PCM');
  const self=this,source={rate,channels:this.stride,frames:remaining,duration:remaining/rate,async decode(first,count,{signal}={}){signal?.throwIfAborted();const data=await self.readFrames(first,count);signal?.throwIfAborted();return data;},close(){}};
  this.engineSource=source;this.engineOpts={ramBytes:32*1048576,diskBytes:0};await this.ensureEngine();this.check();
  this.ready=remaining;this.pending=false;this.tailDone=true;progress(1,0,false,0,this.mode);
 }
 // Lazy path: no whole-piece pre-render. The engine asks for one-second pages around the playhead; a sequential read continues the
 // running render, a seek (or a gap larger than LAZY_SKIP_S) restarts the render workers at that frame (state restore), so a 144 h piece
 // costs a bounded window of RAM/OPFS and the first sound comes after one page, not after rendering the whole piece.
 async openLazy(target,speed,rate,core,opts,remaining,progress){
  Object.assign(this,{target,lazyCore:core,lazyOpts:opts,lazySpeed:speed,at:0,lazyTail:Promise.resolve()});
  const self=this,source={rate,channels:this.stride,frames:remaining,duration:remaining/rate,decode(first,count,{signal}={}){return self.lazyDecode(first,count,signal);},close(){}};
  this.engineSource=source;this.engineOpts={ramBytes:32*1048576,diskBytes:512*1048576,diskWindowOnly:true};await this.ensureEngine();this.check();
  this.ready=remaining;this.pending=false;this.tailDone=true;progress(1,0,false,0,this.mode);
 }
 lazyDecode(first,count,signal){const run=this.lazyTail.then(()=>this.lazyRead(first,count,signal));this.lazyTail=run.catch(()=>{});return run;}
 async lazyRestart(first,signal){
  try{this.pool?.close();}catch{}this.pool=null;this.at=-1;this.check();
  const pool=new this.deps.Pool();this.pool=pool;
  // Restoring state at a far position re-reads every earlier event unless a seek index has a checkpoint near it. If the index has not reached
  // that far yet, wait for it (progress note); otherwise say it takes a while. Never show a raw error.
  let timer=null;const position=(first+.5)/this.rate*this.lazySpeed,index=this.target.seekIndex;
  // A newer seek aborts `signal`, so a long wait for the index never blocks the next request.
  const sig=signal&&globalThis.AbortSignal?.any?AbortSignal.any([signal,this.cancel.signal]):(signal||this.cancel.signal);
  const go=async p=>{timer=setTimeout(()=>this.deps.note?.('Jumping far into a very large file takes a while…'),3000);try{await p.init(this.target,this.synth,{...this.lazyOpts,position},this.lazyCore);}finally{clearTimeout(timer);}};
  try{
   if(index){await index.ready(position,{note:m=>this.deps.note?.(m),signal:sig});this.check();}
   try{await go(pool);}
   catch(e){
    // A checkpoint that cannot be used (damaged table, changed file) must never break the seek: drop the index and replay from the start.
    if(e.name==='AbortError'||e.hmpStall||this.closed||!index?.cps.length)throw e;
    index.disable();try{pool.close();}catch{}const again=new this.deps.Pool();this.pool=again;await go(again);
   }
  }
  catch(e){if(e.hmpStall)throw Error('That position in this very large file could not be reached in time. Try a position nearer the start.');throw e;}
  this.check();this.at=first;
 }
 async lazyChunk(n,signal){
  for(let attempt=0;;attempt++){
   try{const {result}=await this.pool.chunk(n,false);this.check();signal?.throwIfAborted();if(result.length!==n*this.stride)throw Error('Short disk MIDI PCM chunk');this.at+=n;return result;}
   catch(e){if(!e.hmpStall||this.closed||attempt>=2)throw e;await this.lazyRestart(this.at,signal);}
  }
 }
 async lazyRead(first,count,signal){
  this.check();signal?.throwIfAborted();
  if(!Number.isSafeInteger(first)||!Number.isInteger(count)||first<0||count<0||count>Math.max(this.rate,16384)||first+count>this.fullTotal)throw Error('Invalid disk MIDI PCM read');
  const gap=first-this.at;
  if(!this.pool||this.at<0||gap<0||gap>this.rate*LAZY_SKIP_S)await this.lazyRestart(first,signal);
  else for(let skip=gap;skip>0;){const n=Math.min(16384,skip);await this.lazyChunk(n,signal);skip-=n;}
  const stride=this.stride,out=Array.from({length:stride},()=>new Float32Array(count));
  for(let done=0;done<count;){const n=Math.min(16384,count-done),r=await this.lazyChunk(n,signal);for(let c=0;c<stride;c++){const o=out[c];for(let i=0;i<n;i++)o[done+i]=r[i*stride+c];}done+=n;}
  return out;
 }
 // The live AudioContext replaces the initial offline one at the first user gesture. An engine prepared before that (the speculative
 // prepare at file open) must be rebuilt on the live context, or Play fails with "Can't resume OfflineAudioContext".
 ensureEngine(){const run=async()=>{const e=this.engine;if(e&&e.ctx===this.synth.ctx&&e.destination===this.synth.master)return;this.engine=null;if(e){try{await e.close();}catch{}}if(this.closed)throw abort();
   const n=await HMPWindowEngine.Engine.open(this.engineSource,this.synth.ctx,{...this.engineOpts,destination:this.synth.master,onState:s=>{if(s.error)this.fail(Error(s.error));}});if(this.closed){try{await n.close();}catch{}throw abort();}this.engine=n;};
  const p=(this.engineTask||Promise.resolve()).then(run);this.engineTask=p.catch(()=>{});return p;}
 fail(e){if(!this.closed&&this.started)this.onerror(e);}
 async readFrames(first,count){this.check();if(!this.file||!Number.isSafeInteger(first)||!Number.isInteger(count)||first<0||count<0||count>Math.max(this.rate,16384)||first+count>this.fullTotal)throw Error('Invalid disk MIDI PCM read');const a=new Float32Array(await this.file.slice(first*this.stride*4,(first+count)*this.stride*4).arrayBuffer());this.check();if(a.length!==count*this.stride)throw Error('Short disk MIDI PCM read');return Array.from({length:this.stride},(_,c)=>Float32Array.from({length:count},(_,i)=>a[i*this.stride+c]));}
 canReuse(){return !this.closed;}
 async waitForPosition(position){this.check();const out=this.clock?await this.clock.seek(position):position/this.speed;this.check();this.preparedPosition=position;this.preparedOutput=out;}
 previewPosition(position){if(this.started||this.pending||this.closed||this.previewing||this.preparedPosition===position)return;this.previewing=true;const epoch=this.epoch;this.waitForPosition(position).then(()=>{if(!this.closed&&!this.started&&epoch===this.epoch)return this.engine?.seek(this.preparedOutput);}).catch(e=>{if(e.name!=='AbortError')this.fail(e);}).finally(()=>{this.previewing=false;});}
 start(anchor,position=0){this.started=true;this.position=position;const epoch=++this.epoch;
  const run=async()=>{await this.ensureEngine();if(this.closed||!this.started||epoch!==this.epoch)return;if(this.preparedPosition!==position)await this.waitForPosition(position);if(this.closed||!this.started||epoch!==this.epoch)return;this.base=Math.min((this.fullTotal-1)/this.rate,Math.max(0,this.preparedOutput));await this.engine.seek(this.base);if(this.closed||!this.started||epoch!==this.epoch)return;await this.engine.play();};run().catch(e=>{if(!this.closed&&this.started&&epoch===this.epoch)this.onerror(e);});}
 pump(){}
 get outputTime(){return this.engine?.time??this.preparedOutput??0;}
 get elapsed(){if(!this.started||!this.engine)return 0;const src=this.clock?this.clock.sample(this.engine.time):this.engine.time*this.speed;return Math.max(0,(Math.min(this.duration,src)-this.position)/this.transportSpeed);}
 get remaining(){return this.engine&&this.started&&this.engine.atEnd&&!this.engine.playing?0:1;}
 get next(){return this.synth.ctx.currentTime;}
 detach(){this.started=false;++this.epoch;this.engine?.pause();}
 async cleanup(){for(const key of ['writer','midiWriter','mapWriter']){const w=this[key];this[key]=null;try{await w?.abort();}catch{}}this.clock?.close();this.file=null;try{await this.engine?.close();}catch{}this.engine=null;try{if(this.name)await this.root?.removeEntry(this.name,{recursive:true});}catch{}}
 close(){if(this.closed)return;this.closed=true;this.cancel.abort(abort());this.detach();try{this.pool?.close();}catch{}this.pool=null;void Promise.resolve(this.initTask).catch(()=>{}).then(()=>this.cleanup());}
}
g.HMPDiskMidiPCM=DiskPCM;g.HMPSeekIndex=SeekIndex;
})(globalThis);
