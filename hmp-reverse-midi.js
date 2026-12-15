/* Disk-backed MIDI reverse PCM. All synthesis is chronological; the disk snapshot
   is addressed in playback order. Never allocate duration-sized PCM arrays. */
(function(g){'use strict';
class ReversePCM {
 constructor(synth,onerror=()=>{},deps={}){Object.assign(this,{synth,onerror,deps,closed:false,pending:true,reusable:true,reverse:true,ready:0,startOffset:0,started:false,epoch:0,tailDone:false});}
 check(){if(this.closed)throw new DOMException('Cancelled','AbortError');}
 async init(song,position,speed,pitch,rate,reverse,progress=()=>{},mode='pcm'){
  if(!reverse||!song.streaming)throw Error('Disk reverse requires a paged MIDI source');
  this.speed=speed;this.rate=rate;this.stride=(this.synth.midiStereoMode==='stereo'||(this.synth.midiStereoMode!=='mono'&&song.file.size<16*1024*1024))?2:1;this.mode='disk-reverse';
  if(!navigator.storage?.getDirectory)throw Error('MIDI reverse playback requires OPFS disk storage');
  try{
   this.root=await navigator.storage.getDirectory();this.check();this.name='hmp-reverse-'+crypto.randomUUID();this.handle=await this.root.getFileHandle(this.name,{create:true});this.check();
   this.writer=await this.handle.createWritable();this.check();
   const {Pool,options,wasm}=this.deps,core=await wasm();this.check();this.pool=new Pool();
   const opts={...options(this.synth,rate,speed,pitch,0,song.duration,'pcm'),stereo:this.stride===2,exportCacheBytes:16*1048576};
   const {remaining}=await this.pool.init(song,this.synth,opts,core);this.check();
   if(!Number.isSafeInteger(remaining)||remaining<1||!Number.isSafeInteger(remaining*this.stride*4))throw Error('Invalid PCM frame count');
   this.fullTotal=this.total=remaining;await this.writer.truncate(remaining*this.stride*4);
   for(let done=0;done<remaining;){this.check();const n=Math.min(16384,remaining-done),{result}=await this.pool.chunk(n,false);this.check();if(result.length!==n*this.stride)throw Error('Short MIDI PCM chunk');
    // Reverse frames, never interleaved channel order.
    const block=new Float32Array(result.length);for(let i=0;i<n;i++)for(let c=0;c<this.stride;c++)block[(n-1-i)*this.stride+c]=result[i*this.stride+c];
    await this.writer.write({type:'write',position:(remaining-done-n)*this.stride*4,data:block});done+=n;progress(Math.min(.999,done/remaining),0,false,0,'Disk reverse PCM');
   }
   this.pool.close();this.pool=null;await this.writer.close();this.writer=null;this.check();this.file=await this.handle.getFile();this.check();if(this.file.size!==remaining*this.stride*4)throw Error('Incomplete reverse PCM file');
   const self=this,source={rate,channels:this.stride,frames:remaining,duration:remaining/rate,async decode(first,count,{signal}={}){signal?.throwIfAborted();const out=await self.readFrames(first,count);signal?.throwIfAborted();return out;},close(){}};
   this.engine=await g.HMPWindowEngine.Engine.open(source,this.synth.ctx,{ramBytes:32*1048576,diskBytes:0,destination:this.synth.master,onState:s=>{if(s.error&&!this.closed&&this.started)this.onerror(Error(s.error));}});this.check();
   this.ready=remaining;this.pending=false;this.tailDone=true;progress(1,0,false,0,'Disk reverse PCM');
  }catch(e){this.close();await this.cleanup();throw e;}
 }
 async readFrames(first,count){this.check();if(!this.file||!Number.isSafeInteger(first)||!Number.isInteger(count)||first<0||count<0||count>Math.max(this.rate,16384)||first+count>this.fullTotal)throw Error('Invalid reverse PCM read');const a=new Float32Array(await this.file.slice(first*this.stride*4,(first+count)*this.stride*4).arrayBuffer());this.check();if(a.length!==count*this.stride)throw Error('Short reverse PCM read');return Array.from({length:this.stride},(_,c)=>Float32Array.from({length:count},(_,i)=>a[i*this.stride+c]));}
 canReuse(){return !this.closed;}
 async waitForPosition(){this.check();}
 start(anchor,position=0){this.started=true;const epoch=++this.epoch;this.base=Math.min(this.fullTotal-1,Math.max(0,Math.floor(position/this.speed*this.rate)))/this.rate;this.engine.seek(this.base).then(()=>{if(!this.closed&&this.started&&epoch===this.epoch)return this.engine.play();}).catch(e=>{if(!this.closed&&this.started&&epoch===this.epoch)this.onerror(e);});}
 pump(){}
 get elapsed(){return this.started?Math.max(0,this.engine.time-(this.base||0)):0;}
 get remaining(){return this.engine&&this.started&&this.engine.atEnd&&!this.engine.playing?0:1;}
 get next(){return this.synth.ctx.currentTime;}
 detach(){this.started=false;++this.epoch;this.engine?.pause();}
 async cleanup(){const pool=this.pool;this.pool=null;try{pool?.close();}catch{}const writer=this.writer;this.writer=null;this.file=null;const engine=this.engine;this.engine=null;try{await writer?.abort();}catch{}try{await engine?.close();}catch{}try{if(this.name)await this.root?.removeEntry(this.name);}catch{}}
 close(){if(this.closed)return;this.closed=true;this.detach();void this.cleanup();}
}
g.HMPReversePCM=ReversePCM;
})(globalThis);
