/* Exact source/output clock pairs from the emitted integer MIDI tempo events.
   Storage: 16-byte records, 64 KiB pages, bounded LRU. */
(function(g){'use strict';
const RECORD=16,PAGE=4096;
class Writer{
 constructor(sink){this.sink=sink;this.bytes=new Uint8Array(RECORD*PAGE);this.view=new DataView(this.bytes.buffer);this.used=0;this.count=0;this.last=[-1,-1];}
 async point(source,output){if(!Number.isFinite(source)||!Number.isFinite(output)||source<0||output<0||source<=this.last[0]||output<=this.last[1])throw Error('Non-monotone MIDI automation clock');if(!this.count&&(source!==0||output!==0))throw Error('MIDI automation clock must start at zero');this.view.setFloat64(this.used,source,true);this.view.setFloat64(this.used+8,output,true);this.used+=RECORD;this.count++;this.last=[source,output];if(this.used===this.bytes.length)await this.flush();}
 async flush(){if(this.used){await this.sink.write(this.bytes.subarray(0,this.used));this.used=0;}}
}
class Clock{
 constructor(file,onError=()=>{}){if(!Number.isSafeInteger(file.size)||file.size<2*RECORD||file.size%RECORD)throw Error('Invalid automation clock file');this.file=file;this.count=file.size/RECORD;this.pages=Math.ceil(this.count/PAGE);this.cache=new Map();this.pending=new Map();this.epoch=0;this.lastSource=0;this.onError=onError;}
 async page(i){if(this.closed)throw new DOMException('Closed','AbortError');let p=this.cache.get(i);if(p){this.cache.delete(i);this.cache.set(i,p);return p;}if(this.pending.has(i))return this.pending.get(i);if(i<0||i>=this.pages)throw Error('Automation clock page out of bounds');
  const start=i*PAGE,n=Math.min(PAGE+1,this.count-start),task=(async()=>{const a=await this.file.slice(start*RECORD,(start+n)*RECORD).arrayBuffer();if(this.closed)throw new DOMException('Closed','AbortError');if(a.byteLength!==n*RECORD)throw Error('Short automation clock page');const v=new DataView(a);const pairs=new Float64Array(n*2);for(let k=0;k<pairs.length;k++)pairs[k]=v.getFloat64(k*8,true);p={i,n,pairs};this.cache.set(i,p);while(this.cache.size>4){const victim=[...this.cache.keys()].find(k=>k!==this.current?.i&&k!==i);if(victim===undefined)break;this.cache.delete(victim);}return p;})();this.pending.set(i,task);try{return await task;}finally{this.pending.delete(i);}}
 contains(p,value,axis){return p&&value>=p.pairs[axis]&&value<=p.pairs[(p.n-1)*2+axis];}
 interpolate(p,value,axis){const a=p.pairs,other=1-axis;if(value<=a[axis])return a[other];if(value>=a[(p.n-1)*2+axis])return a[(p.n-1)*2+other];let lo=0,hi=p.n-1;while(hi-lo>1){const m=Math.floor((hi+lo)/2);if(a[2*m+axis]<=value)lo=m;else hi=m;}const x=a[2*lo+axis],y=a[2*hi+axis];if(!(y>x))throw Error('Invalid automation clock segment');return a[2*lo+other]+(value-x)/(y-x)*(a[2*hi+other]-a[2*lo+other]);}
 async locate(value,axis){let lo=0,hi=this.pages-1;while(lo<=hi){const m=Math.floor((lo+hi)/2),p=await this.page(m);if(value<p.pairs[axis]&&m>0)hi=m-1;else if(value>p.pairs[(p.n-1)*2+axis]&&m+1<this.pages)lo=m+1;else return p;}throw Error('Automation clock search failed');}
 async seek(source){const epoch=++this.epoch;this.search=null;const p=await this.locate(source,0);if(epoch!==this.epoch||this.closed)throw new DOMException('Cancelled','AbortError');this.current=p;this.lastSource=this.interpolate(p,this.interpolate(p,source,0),1);this.prefetch(p);return this.interpolate(p,source,0);}
 prefetch(p){if(p.i+1<this.pages&&!this.cache.has(p.i+1)&&!this.pending.has(p.i+1))this.page(p.i+1).catch(e=>{if(!this.closed)this.onError(e);});}
 sample(output){if(this.closed)return this.lastSource;let p=this.current;if(!this.contains(p,output,1)){for(const x of this.cache.values())if(this.contains(x,output,1)){p=x;break;}}
  if(p&&p.i===this.pages-1&&output>=p.pairs[(p.n-1)*2+1]){this.current=p;this.lastSource=p.pairs[(p.n-1)*2];return this.lastSource;}
  if(this.contains(p,output,1)){this.current=p;this.lastSource=this.interpolate(p,output,1);if(p.pairs[(p.n-1)*2+1]-output<1)this.prefetch(p);return this.lastSource;}
  // Audio never blocks on storage I/O. If a page is late, hold the displayed
  // clock rather than extrapolating from a wrong tempo. A seek invalidates it.
  if(!this.search){const epoch=this.epoch,task=this.locate(output,1).then(p=>{if(!this.closed&&epoch===this.epoch){this.current=p;this.lastSource=this.interpolate(p,output,1);this.prefetch(p);}}).catch(e=>{if(!this.closed&&epoch===this.epoch)this.onError(e);}).finally(()=>{if(this.search===task)this.search=null;});this.search=task;}return this.lastSource;
 }
 close(){this.closed=true;++this.epoch;this.cache.clear();this.current=null;}
}
g.HMPAutomationClock={Writer,Clock};
})(globalThis);
