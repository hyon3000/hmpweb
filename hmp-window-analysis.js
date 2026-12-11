/* Existing HMP chord worker, run against an absolute-time subregion of current window. */
(function(g){'use strict';
class Analysis{
 constructor(engine,{workerURL='./hmp-chord-worker.js',seconds=30,context=2,maxResults=24}={}){Object.assign(this,{engine,workerURL,seconds,context,maxResults,results:new Map(),generation:0,worker:null});}
 cancel(){++this.generation;if(this.worker){this.worker.terminate();this.worker=null;}this.reject?.(new DOMException('Cancelled','AbortError'));this.reject=null;}
 async at(t){
  const e=this.engine,slot=Math.floor(t/this.seconds),start=slot*this.seconds,end=Math.min(e.duration,start+this.seconds);
  if(this.results.has(slot))return this.results.get(slot);this.cancel();const gen=this.generation,check=()=>{if(gen!==this.generation)throw new DOMException('Cancelled','AbortError');};
  const lo=Math.max(e.start,start-this.context),hi=Math.min(e.duration,e.start+600,end+this.context);
  if(lo>=hi||t<lo||t>=hi)throw Error('Analysis cursor outside loaded window');
  const rate=Math.min(20000,e.rate),ratio=e.rate/rate,first=Math.floor(lo*e.rate),last=Math.floor(hi*e.rate),x=new Float32Array(Math.floor((last-first)/ratio));
  let idx=0;
  for(let i=Math.floor(first/e.page);i<=Math.floor((last-1)/e.page);i++){
   check();const p=await e.getPage(i);check();const off=i*e.page;
   while(idx<x.length){const a=Math.floor(first+idx*ratio),b=Math.min(last,Math.floor(first+(idx+1)*ratio));if(a>=off+p[0].length)break;
    // sample at the nearest source frame (playback source already resampled); bounded analysis-only mono.
    if(a>=off){let sum=0;for(const ch of p)sum+=ch[a-off];x[idx]=sum/p.length;}idx++;
   }
  }
  check();const result=await new Promise((resolve,reject)=>{this.reject=reject;const w=this.worker=new Worker(this.workerURL);w.onmessage=({data:d})=>{if(d.progress!==undefined||d.partial)return;this.worker=null;this.reject=null;w.terminate();d.ok?resolve(d.result):reject(Error(d.error||'Analysis failed'));};w.onerror=e=>{this.worker=null;this.reject=null;w.terminate();reject(Error(e.message));};w.postMessage({x,rate,pos:t-lo},[x.buffer]);});
  check();const absolute={...result,regionStart:start,regionEnd:end,chords:(result.chords||[]).map(c=>({...c,start:Math.max(start,c.start+lo),end:Math.min(end,c.end+lo)})).filter(c=>c.end>c.start),beats:(result.beats||[]).map(b=>typeof b==='number'?b+lo:b).filter(b=>typeof b!=='number'||b>=start&&b<end)};
  this.results.set(slot,absolute);while(this.results.size>this.maxResults)this.results.delete(this.results.keys().next().value);return absolute;
 }
 close(){this.cancel();this.results.clear();}
}
g.HMPWindowAnalysis={Analysis};
})(globalThis);
