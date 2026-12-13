/* Sliding PCM cache and scheduler: absolute output frame positions.
   Bounded parallel page preparation; cursor priority over disk-only background work. */
(function(g){'use strict';
const WINDOW=600,HOP=300,abort=()=>new DOMException('Cancelled','AbortError');
function windowAt(t,duration,old){
 let a=old;
 if(!Number.isFinite(a)||t<a||t>a+WINDOW)a=Math.max(0,Math.floor((t-240)/HOP)*HOP);
 else if(t>a+540&&a+WINDOW<duration)a+=HOP;
 else if(t<a+60&&a>0)a-=HOP;
 return Math.max(0,Math.min(a,Math.max(0,Math.ceil((duration-WINDOW)/HOP)*HOP)));
}
class Disk{
 static async create(maxBytes,windowed=false){if(!maxBytes||!navigator.storage?.getDirectory)return null;
  try{const root=await navigator.storage.getDirectory(),name='hmp-session-'+crypto.randomUUID(),dir=await root.getDirectoryHandle(name,{create:true});return new Disk(root,name,dir,maxBytes,windowed);}catch{return null;}}
 constructor(root,name,dir,max,windowed=false){Object.assign(this,{root,name,dir,max,windowed,low:0,high:Infinity,bytes:0,reserved:0,writes:new Map(),keys:new Map(),removals:new Map(),closed:false});}
 inWindow(i){return !this.windowed||(i>=this.low&&i<this.high);}
 setWindow(low,high){if(!this.windowed)return;this.low=low;this.high=high;for(const [i,n] of this.keys){if(this.inWindow(i))continue;this.keys.delete(i);this.bytes-=n;const task=this.dir.removeEntry('p'+i).catch(()=>{}).finally(()=>{if(this.removals.get(i)===task)this.removals.delete(i);});this.removals.set(i,task);}}
 async get(i,channels){if(this.closed||!this.keys.has(i))return null;try{const f=await(await this.dir.getFileHandle('p'+i)).getFile(),a=new Float32Array(await f.arrayBuffer()),n=a.length/channels;if(!Number.isInteger(n))throw Error('invalid cache');return Array.from({length:channels},(_,c)=>a.slice(c*n,(c+1)*n));}catch{this.bytes-=this.keys.get(i)||0;this.keys.delete(i);return null;}}
 async put(i,planes){
  if(this.closed||!this.inWindow(i)||this.keys.has(i))return false;if(this.writes.has(i))return this.writes.get(i);
  const pendingRemoval=this.removals.get(i);if(pendingRemoval)await pendingRemoval;if(this.closed||!this.inWindow(i)||this.keys.has(i))return false;if(this.writes.has(i))return this.writes.get(i);
  const bytes=planes.reduce((n,p)=>n+p.byteLength,0);if(this.bytes+this.reserved+bytes>this.max)return false;this.reserved+=bytes;
  const task=(async()=>{let w;try{w=await(await this.dir.getFileHandle('p'+i,{create:true})).createWritable();for(const a of planes)await w.write(a);await w.close();if(this.closed||!this.inWindow(i)){try{await this.dir.removeEntry('p'+i);}catch{}return false;}this.keys.set(i,bytes);this.bytes+=bytes;return true;}catch{try{await w?.abort();}catch{}try{await this.dir.removeEntry('p'+i);}catch{}return false;}finally{this.reserved-=bytes;this.writes.delete(i);}})();
  this.writes.set(i,task);return task;
 }
 async close(){this.closed=true;await Promise.allSettled([...this.writes.values(),...this.removals.values()]);try{await this.root.removeEntry(this.name,{recursive:true});}catch{}}
}
class Engine{
 static async open(source,ctx,opts={}){const e=new Engine(source,ctx,opts);e.disk=await Disk.create(e.diskLimit,e.diskWindowOnly);if(e.diskWindowOnly)e.disk?.setWindow(0,Math.ceil(Math.min(e.total,WINDOW*e.rate)/e.page));return e;}
 constructor(source,ctx,{ramBytes=128*1024*1024,diskBytes=2*1024**3,onState=()=>{},destination=ctx.destination,background=false,stretch=null,diskWindowOnly=false}={}){
  this.diskWindowOnly=diskWindowOnly;this.source=source;this.parallelism=Math.max(1,Math.min(8,source.parallelism||1));this.ctx=ctx;this.destination=destination;this.rate=source.rate;this.channels=source.channels;this.duration=source.duration;
  this.total=Math.ceil(this.duration*this.rate);this.page=Math.max(1,Math.min(this.rate,Math.floor(ramBytes/Math.max(1,this.channels*4*8))));this.ramLimit=ramBytes;this.diskLimit=diskBytes;
  this.ram=new Map();this.bytes=0;this.onState=onState;this.pos=0;this.start=0;this.generation=0;this.queue=Promise.resolve();this.jobs=new Map();this.waiting=[];this.running=0;this.cancelGeneration=new AbortController();this.nodes=new Set();this.playing=false;this.closed=false;this.background=background;this.diskCursor=0;this.preparing=false;
  this.speed=1;this.pitch=0;this.stretch=stretch;this.gate=null;this.etaRate=0;this.scheduled=0;this.anchor=null;this.timer=null;this.bgTimer=null;
 }
 get time(){return this.anchor?Math.min(this.duration,Math.min(this.scheduled/this.rate,this.anchor.frame/this.rate+Math.max(0,this.ctx.currentTime-this.anchor.clock)*this.speed)):this.pos/this.rate;}
 state(){return {time:this.time,duration:this.duration,playing:this.playing,buffering:this.playing&&!this.anchor,start:this.start,end:Math.min(this.start+WINDOW,this.duration),ramBytes:this.bytes,diskBytes:this.disk?.bytes||0,decodeWallSecondsPerMediaSecond:this.etaRate,estimatedWindowRemainingSeconds:Math.max(0,Math.min(this.duration,this.start+WINDOW)-this.time)*this.etaRate,earlyStartEligible:this.gate?.eligible??false,preparation:this.gate,speed:this.speed,pitch:this.pitch,parallelism:this.parallelism,activePages:this.running,decoderWorkers:this.source.stats?.()};}
 notify(){this.onState(this.state());}
 updateWindow(t){const a=windowAt(t,this.duration,this.start),changed=a!==this.start;this.start=a;const lo=a*this.rate,hi=Math.min(this.total,(a+WINDOW)*this.rate);if(changed&&this.diskWindowOnly)this.disk?.setWindow(Math.floor(lo/this.page),Math.ceil(hi/this.page));for(const [i,p] of this.ram){if((i+1)*this.page<=lo||i*this.page>=hi){this.ram.delete(i);this.bytes-=p.reduce((n,x)=>n+x.byteLength,0);}}}
 inWindow(i){return i*this.page<(this.start+WINDOW)*this.rate&&(i+1)*this.page>this.start*this.rate;}
 remember(i,p){if(!this.inWindow(i)||this.closed||this.ram.has(i))return;const n=p.reduce((s,x)=>s+x.byteLength,0);while(this.bytes+n>this.ramLimit&&this.ram.size){const k=this.ram.keys().next().value;this.bytes-=this.ram.get(k).reduce((s,x)=>s+x.byteLength,0);this.ram.delete(k);}if(n<=this.ramLimit){this.ram.set(i,p);this.bytes+=n;}}
 getPage(i,{diskOnly=false,generation=this.generation,priority=diskOnly?10:0}={}){
  if(this.closed||generation!==this.generation)return Promise.reject(abort());
  const key=generation+':'+i,old=this.jobs.get(key);
  if(old){old.priority=Math.min(old.priority,priority);if(!diskOnly)old.diskOnly=false;return old.promise;}
  const signal=this.cancelGeneration.signal,job={priority,diskOnly};
  const task=async()=>{if(this.closed||generation!==this.generation)throw abort();if(i<0||i*this.page>=this.total)throw Error('Page outside audio');
   let p=this.ram.get(i);if(p){this.ram.delete(i);this.ram.set(i,p);if(job.diskOnly&&this.disk)await this.disk.put(i,p);return p;}
   p=await this.disk?.get(i,this.channels);if(!p){const start=performance.now(),count=Math.min(this.page,this.total-i*this.page);p=await this.source.decode(i*this.page,count,{signal,priority:job.priority});
    if(!Array.isArray(p)||p.length!==this.channels||!p[0]?.length||p.some(a=>a.length!==p[0].length||a.length>count))throw Error('Invalid decoder output');
    // Do not silently skip a short decoded page before the declared end.
    if(p[0].length!==count&&i*this.page+count<this.total)throw Error('Short decoded block');
    const r=(performance.now()-start)/1000/(p[0].length/this.rate);this.etaRate=this.etaRate?this.etaRate*.8+r*.2:r;
   }
   if(this.closed||generation!==this.generation)throw abort();
   if(!job.diskOnly)this.remember(i,p);if(this.disk)await this.disk.put(i,p);return p;
  };
  job.task=task;job.generation=generation;job.promise=new Promise((resolve,reject)=>Object.assign(job,{resolve,reject}));this.jobs.set(key,job);job.key=key;this.waiting.push(job);this.drain();return job.promise;
 }
 drain(){
  this.waiting.sort((a,b)=>a.priority-b.priority);
  while(this.running<this.parallelism&&this.waiting.length){
   const j=this.waiting.shift();if(this.closed||j.generation!==this.generation){this.jobs.delete(j.key);j.reject(abort());continue;}
   this.running++;Promise.resolve().then(j.task).then(j.resolve,j.reject).finally(()=>{this.running--;this.jobs.delete(j.key);this.drain();});
  }
 }
 async batch(indices,gen,priority=1,diskOnly=false){
  if(!indices.length)return;const fresh=indices.every(i=>!this.ram.has(i)&&!this.disk?.keys.has(i)&&!this.jobs.has(gen+':'+i));const start=performance.now();
  await Promise.all(indices.map(i=>this.getPage(i,{generation:gen,priority,diskOnly})));
  // End-to-end aggregate throughput, not the sum of per-worker wall times.
  // Only use a batch measurement when all pages were initially missing.
  if(fresh&&gen===this.generation&&indices.length>1){const seconds=indices.reduce((n,i)=>n+Math.min(this.page,this.total-i*this.page)/this.rate,0);
   const r=(performance.now()-start)/1000/seconds;this.etaRate=r;}
 }

 stopNodes(){for(const n of this.nodes){try{n.stop();}catch{}n.disconnect();}this.nodes.clear();this.anchor=null;this.scheduled=this.pos;}
 pause(){this.pos=Math.min(this.total,Math.floor(this.time*this.rate));this.playing=false;this.gate=null;++this.generation;this.cancelGeneration.abort();this.cancelGeneration=new AbortController();this.drain();this.stopNodes();clearTimeout(this.timer);this.notify();}
 seek(t){const was=this.playing;this.pause();this.pos=Math.max(0,Math.min(this.total,Math.floor(t*this.rate)));this.updateWindow(this.pos/this.rate);this.scheduled=this.pos;this.diskCursor=Math.floor(this.pos/this.page);this.notify();if(was)return this.play();return Promise.resolve();}
 async play(){if(this.closed||this.playing||this.pos>=this.total)return;await this.ctx.resume();this.playing=true;this.scheduled=this.pos;this.diskCursor=Math.floor(this.pos/this.page);const gen=++this.generation;this.updateWindow(this.pos/this.rate);this.pump(gen);}
 async setPlayback(speed=this.speed,pitch=this.pitch){
  if(!Number.isFinite(speed)||speed<.1||speed>5||!Number.isFinite(pitch)||Math.abs(pitch)>48)throw Error('Invalid playback setting');
  if((speed!==1||pitch!==0)&&!this.stretch)throw Error('MediaStretch adapter required');
  const was=this.playing;this.pause();this.speed=speed;this.pitch=pitch;this.notify();if(was)await this.play();
 }
 // Gate is scoped to the active 10-minute window, not to the entire file.
 // Estimate remaining missing media seconds from actual decode throughput.
 async prepareGate(gen,first){
  const last=Math.min(Math.ceil(this.total/this.page),Math.ceil((this.start+WINDOW)*this.rate/this.page));
  const from=this.scheduled,remaining=(Math.min(this.total,(this.start+WINDOW)*this.rate)-from)/this.rate;
  const present=k=>this.ram.has(k)||this.disk?.keys.has(k);
  for(let k=first;;){
   if(gen!==this.generation)throw abort();
   let missing=0;
   for(let j=first;j<last;j++)if(!present(j))missing+=Math.max(0,Math.min(this.total,(j+1)*this.page)-Math.max(from,j*this.page))/this.rate;
   const eta=missing*this.etaRate, eligible=missing===0||(this.etaRate>0&&eta<remaining/(2*this.speed));
   this.gate={eligible,estimatedSeconds:eta,remainingSeconds:remaining/this.speed,missingMediaSeconds:missing};this.notify();
   if(eligible)return;
   while(k<last&&present(k))k++;
   if(k>=last)throw Error('Preprocessing cannot satisfy start policy within available cache');
   // Fail explicitly if the cache cannot retain slow-source preparation.
   const indices=[];
   while(k<last&&indices.length<this.parallelism){if(!present(k))indices.push(k);k++;}
   await this.batch(indices,gen);
   if(indices.some(j=>!present(j)))throw Error('Insufficient RAM/OPFS for slow-source preprocessing');
  }
 }
 async renderPage(i,p,offset,n,gen){
  if(this.speed===1&&!this.pitch)return p.map(a=>a.subarray(offset,offset+n));
  // Reuse v120 WSOLA. Include lookahead for high pitch and alignment search.
  const need=Math.ceil(this.rate*.85),extra=Math.min(need,this.total-(i*this.page+p[0].length));
  const all=p.map(a=>{const b=new Float32Array(a.length+Math.max(0,extra));b.set(a);return b;});
  let copied=0;
  for(let k=i+1;copied<extra;k++){
   const next=await this.getPage(k,{generation:gen});const take=Math.min(extra-copied,next[0].length);
   if(!take)break;
   next.forEach((a,c)=>all[c].set(a.subarray(0,take),p[0].length+copied));copied+=take;
  }
  const st=new this.stretch(all,this.rate,offset,this.speed,this.pitch);
  const a=this.scheduled-this.anchor.frame, count=Math.max(1,Math.round((a+n)/this.speed)-Math.round(a/this.speed));
  const out=st.read(count);
  return out.map(x=>{if(x.length===count)return x;const b=new Float32Array(count);b.set(x.subarray(0,count));return b;});
 }
 async pump(gen){
  if(this.closed||!this.playing||gen!==this.generation)return;
  try{
   // Clock stops when a decoded block isn't available; never skip media on underrun.
   if(this.anchor&&this.time*this.rate>=this.scheduled){this.pos=this.scheduled;this.anchor=null;}
   if(this.scheduled>=this.total&&!this.anchor){this.pause();return;}
   this.updateWindow(this.time);
   const now=this.ctx.currentTime;
   while(this.scheduled<this.total&&(!this.anchor||this.anchor.clock+(this.scheduled-this.anchor.frame)/(this.rate*this.speed)-now<2)){
    const i=Math.floor(this.scheduled/this.page),offset=this.scheduled-i*this.page,p=await this.getPage(i,{generation:gen});if(gen!==this.generation||!this.playing)return;
    if(this.anchor&&this.ctx.currentTime>=this.anchor.clock+(this.scheduled-this.anchor.frame)/(this.rate*this.speed)){this.pos=this.scheduled;this.anchor=null;}
    const n=p[0].length-offset;if(n<=0){this.pos=this.total;this.pause();return;}
    if(!this.anchor){
     await this.prepareGate(gen,i);
     if(gen!==this.generation||!this.playing)return;
     this.anchor={frame:this.scheduled,clock:this.ctx.currentTime+.08};
    }
    const output=await this.renderPage(i,p,offset,n,gen);
    if(gen!==this.generation||!this.playing)return;
    // If render consumed the startup lead, move clock only, not media cursor.
    const at=this.anchor.clock+Math.round((this.scheduled-this.anchor.frame)/this.speed)/this.rate;
    if(at<this.ctx.currentTime+.008)this.anchor.clock+=this.ctx.currentTime+.02-at;
    const buf=this.ctx.createBuffer(this.channels,output[0].length,this.rate);output.forEach((a,c)=>buf.copyToChannel(a,c));
    const node=this.ctx.createBufferSource();node.buffer=buf;node.connect(this.destination);this.nodes.add(node);node.onended=()=>{this.nodes.delete(node);node.disconnect();};
    node.start(this.anchor.clock+Math.round((this.scheduled-this.anchor.frame)/this.speed)/this.rate);this.scheduled+=n;
    if(p[0].length<this.page&&i*this.page+p[0].length<this.total){this.total=i*this.page+p[0].length;this.duration=this.total/this.rate;}
   }
   if(this.parallelism>1&&this.anchor&&!this.prefetch){
    const first=Math.floor(this.scheduled/this.page),last=Math.min(Math.ceil(this.total/this.page),Math.ceil((this.start+WINDOW)*this.rate/this.page));
    const indices=[];for(let k=first;k<last&&k<first+this.parallelism;k++)if(!this.ram.has(k)&&!this.disk?.keys.has(k)&&!this.jobs.has(gen+':'+k))indices.push(k);
    if(indices.length){const promise=this.batch(indices,gen,2).catch(()=>{}).finally(()=>{if(this.prefetch===promise)this.prefetch=null;});this.prefetch=promise;}
   }
   this.notify();this.timer=setTimeout(()=>this.pump(gen),100);
  }catch(e){if(gen===this.generation){this.pause();this.onState({...this.state(),error:e.message});}}
 }
 // Explicit opt-in. Walk from cursor to end, then from start. Only disk is populated.
 startBackground(){this.background=true;clearTimeout(this.bgTimer);const loop=async()=>{if(this.closed||!this.background||!this.disk)return;
  if(this.playing&&(!this.anchor||this.scheduled/this.rate-this.time<1.8||this.etaRate>=.25)){this.bgTimer=setTimeout(loop,500);return;} // yield to playback
  if(this.disk.bytes>=this.disk.max||this.disk.keys.size>=Math.ceil(this.total/this.page))return;
  const indices=[],count=Math.ceil(this.total/this.page),n=this.playing?1:this.parallelism;
  for(let j=0;j<n;j++){const i=this.diskCursor++%count;if(!this.disk.keys.has(i)&&!indices.includes(i))indices.push(i);}
  try{await this.batch(indices,this.generation,10,true);if(indices.some(i=>!this.disk.keys.has(i)))return;}catch(e){if(e.name!=='AbortError'){this.onState({...this.state(),backgroundError:e.message});return;}}
  this.bgTimer=setTimeout(loop,this.playing?250:0);};loop();}
 async close(){if(this.closed)return;this.pause();this.closed=true;clearTimeout(this.bgTimer);const pending=[...this.jobs.values()].map(j=>j.promise);this.source.close();await Promise.allSettled(pending);this.ram.clear();this.bytes=0;await this.disk?.close();}
}
g.HMPWindowEngine={Engine,Disk,windowAt,WINDOW,HOP};
})(globalThis);
