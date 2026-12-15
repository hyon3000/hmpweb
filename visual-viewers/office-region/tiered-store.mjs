// Per-worker RAM-first write-back cache for ephemeral OPFS files. Fixed page count.
// All handles are private to one worker; close/discard removes only temporary state.
const PAGE=65536,MiB=1048576;
export function ramBudget(deviceMemory=globalThis.navigator?.deviceMemory){
 return Number.isFinite(deviceMemory)&&deviceMemory>=4? (deviceMemory>=8?32:16)*MiB:8*MiB;
}
export async function diskBudget(storage=globalThis.navigator?.storage){
 try{const {quota,usage=0}=await storage.estimate();if(Number.isFinite(quota)&&Number.isFinite(usage)){
  const free=Math.max(0,quota-usage);return Math.floor(Math.max(0,Math.min(free*.7,free-256*MiB))/PAGE)*PAGE;
 }}catch{}return 128*MiB;
}
export function createTieredStore(raw,{maxRamBytes=ramBudget()}={}){
 if(!Number.isSafeInteger(maxRamBytes)||maxRamBytes<PAGE)throw Error('RAM cache budget');
 const maxPages=Math.floor(maxRamBytes/PAGE),cache=new Map(),handles=new Map();let next=0;
 const metrics={hits:0,misses:0,spills:0,readBytes:0,writeBytes:0,peakPages:0};
 function flush(p){if(!p.dirty)return;const h=p.h,n=Math.min(PAGE,h.size-p.at);if(n>0){h.disk.write(p.at,p.b.subarray(0,n));h.persisted=Math.max(h.persisted,p.at+n);metrics.writeBytes+=n;}p.dirty=false;metrics.spills++;}
 function evict(){const [key,p]=cache.entries().next().value;flush(p);cache.delete(key);}
 function page(h,at){const k=h.id+':'+at;let p=cache.get(k);if(p){cache.delete(k);cache.set(k,p);metrics.hits++;return p;}
  metrics.misses++;if(cache.size>=maxPages)evict();const b=new Uint8Array(PAGE),n=Math.min(PAGE,Math.max(0,h.persisted-at));if(n){const v=h.disk.read(at,n);if(v.length!==n)throw Error('Short disk read');b.set(v);metrics.readBytes+=n;}
  p={h,at,b,dirty:false};cache.set(k,p);metrics.peakPages=Math.max(metrics.peakPages,cache.size);return p;
 }
 function range(at,n){if(!Number.isSafeInteger(at)||!Number.isSafeInteger(n)||at<0||n<0||n>MiB||!Number.isSafeInteger(at+n))throw Error('Tiered IO bounds');}
 return {async open(name){if(handles.has(name))throw Error('Duplicate temporary handle');const disk=await raw.open(name),h={disk,id:++next,size:0,persisted:0,closed:false};handles.set(name,h);
  const check=()=>{if(h.closed)throw Error('Closed temporary handle')};
  function close(){if(h.closed)return;h.closed=true;for(const [k,p] of cache)if(p.h===h)cache.delete(k);handles.delete(name);disk.close();}
  return {read(at,n){check();range(at,n);if(at+n>h.size)throw Error('Temporary read outside logical length');const out=new Uint8Array(n);let i=0;while(i<n){const pos=at+i,start=Math.floor(pos/PAGE)*PAGE,k=Math.min(n-i,PAGE-(pos-start));out.set(page(h,start).b.subarray(pos-start,pos-start+k),i);i+=k;}return out;},
   write(at,b){check();range(at,b.length);h.size=Math.max(h.size,at+b.length);let i=0;while(i<b.length){const pos=at+i,start=Math.floor(pos/PAGE)*PAGE,k=Math.min(b.length-i,PAGE-(pos-start)),p=page(h,start);p.b.set(b.subarray(i,i+k),pos-start);p.dirty=true;i+=k;}},
   resize(n){check();if(!Number.isSafeInteger(n)||n<0)throw Error('Temporary resize');if(n<h.size){for(const [key,p] of cache){if(p.h!==h)continue;if(p.at>=n)cache.delete(key);else if(p.at+PAGE>n)p.b.fill(0,n-p.at);}if(h.persisted>n){disk.resize(n);h.persisted=n;}}h.size=n;},
   close};},
  async remove(name){if(handles.has(name))throw Error('Close before remove');await raw.remove(name)},
  stats(){return {...metrics,ramBytes:cache.size*PAGE,peakRamBytes:metrics.peakPages*PAGE,maxRamBytes:maxPages*PAGE,files:handles.size}},
  async close(){for(const [name,h] of handles){h.closed=true;try{h.disk.close()}catch{}try{await raw.remove(name)}catch{}}handles.clear();cache.clear();}
 };
}
