/* Bounded model input; callbacks invoke the existing v120 model APIs. */
(function(g){'use strict';
const cancel=()=>new DOMException('Cancelled','AbortError');
async function pcm(engine,start,end,rate,channels,signal){
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>32||start<engine.start||end>Math.min(engine.duration,engine.start+600)+1e-8)throw Error('AI input outside active window or >32 seconds');
 const from=Math.floor(start*engine.rate),to=Math.min(engine.total,Math.floor(end*engine.rate)),n=to-from;
 if(n<1)throw Error('Empty segment');
 const a=Array.from({length:channels},()=>new Float32Array(n));
 for(let i=Math.floor(from/engine.page);i<=Math.floor((to-1)/engine.page);i++){
  signal?.throwIfAborted();const p=await engine.getPage(i);signal?.throwIfAborted();
  const lo=Math.max(from,i*engine.page),hi=Math.min(to,i*engine.page+p[0].length);
  for(let f=lo;f<hi;f++){
   const off=f-i*engine.page,k=f-from;
   if(channels===1){let s=0;for(const c of p)s+=c[off];a[0][k]=s/p.length;}
   else {let extra=0;for(let c=2;c<p.length;c++)extra+=.5*p[c][off];a[0][k]=Math.max(-1,Math.min(1,p[0][off]+extra));a[1][k]=Math.max(-1,Math.min(1,(p[1]||p[0])[off]+extra));}
  }
 }
 // Anti-alias downsampling via weighted integration. Linear upsampling.
 const ratio=engine.rate/rate,count=Math.floor(n/ratio);
 return a.map(x=>{const y=new Float32Array(count);for(let k=0;k<count;k++){
  const lo=k*ratio,hi=Math.min(n,(k+1)*ratio);
  if(ratio>=1){let s=0;for(let j=Math.floor(lo);j<Math.ceil(hi)&&j<n;j++)s+=x[j]*Math.max(0,Math.min(hi,j+1)-Math.max(lo,j));y[k]=s/(hi-lo);}
  else {const j=Math.floor(lo),f=lo-j;y[k]=x[j]*(1-f)+(x[Math.min(j+1,n-1)]||0)*f;}
 }return y;});
}
class WindowAI{
 constructor(engine,{lyrics,separate,cancelSeparation}={}){Object.assign(this,{engine,lyrics,separate,cancelSeparation,controller:null,busy:null});}
 cancel(){this.controller?.abort();if(this.busy==='separate')this.cancelSeparation?.();}
 async run(kind,t,options={}){
  if(this.busy)throw Error('AI job already in progress; cancel first');if(!['lyrics','separate'].includes(kind)||!this[kind])throw Error('Model adapter not configured');
  const e=this.engine;if(!Number.isFinite(t)||t<e.start||t>=Math.min(e.duration,e.start+600))throw Error('Cursor outside active window');
  const size=kind==='lyrics'?25:12,start=Math.max(e.start,Math.floor(t/size)*size),end=Math.min(e.duration,e.start+600,start+size);
  const lo=Math.max(e.start,start-1),hi=Math.min(e.duration,e.start+600,end+1),rate=kind==='lyrics'?16000:44100;
  const ac=this.controller=new AbortController();this.busy=kind;
  const check=()=>{if(ac.signal.aborted)throw cancel();};
  try{
   const planes=await pcm(e,lo,hi,rate,kind==='lyrics'?1:2,ac.signal);check();
   if(kind==='lyrics'){
    const r=await this.lyrics(planes[0],{...options,signal:ac.signal});check();
    // v120 LyricsTranscriber lines use start/end in seconds; preserve additional fields.
    const lines=(r.lines||[]).filter(l=>Number.isFinite(l.start)&&l.start+lo>=start&&l.start+lo<end).map(l=>({...l,start:l.start+lo,...(Number.isFinite(l.end)?{end:Math.min(end,l.end+lo)}:{})}));
    return {...r,lines,regionStart:start,regionEnd:end,modelInputStart:lo};
   }
   const r=await this.separate(planes[0],planes[1],{...options,signal:ac.signal});check();
   const a=Math.round((start-lo)*rate),b=Math.round((end-lo)*rate);
   for(const k of ['mr','vocals'])if(!Array.isArray(r[k])||r[k].length!==2)throw Error('Invalid Demucs result');
   return {rate,start,end,mr:r.mr.map(x=>x.slice(a,b)),vocals:r.vocals.map(x=>x.slice(a,b))};
  }finally{this.busy=null;this.controller=null;}
 }
}
g.HMPWindowAI={WindowAI,pcm};
})(globalThis);
