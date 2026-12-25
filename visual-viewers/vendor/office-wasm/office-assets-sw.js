// Narrow-scope virtual static asset server. No document requests or uploads.
const version='v0.2.0';
const base=new URL('./',self.location.href);
// Shared hosted-storage fetch (retry + fallback sources). A missing helper must never stop the worker from installing.
try{importScripts(new URL('../../../hmp-storage-fetch.js?v=aab2be74',self.location.href).href);}catch{}
// Hosted pages pass ?storage=<hmpweb_storage office-wasm folder>: used only when a bin/*.gz is missing from the Pages build.
const storageBase=new URL(self.location.href).searchParams.get('storage');
const types={'soffice.js':'text/javascript','soffice.wasm':'application/wasm','soffice.data':'application/octet-stream','soffice.data.js.metadata':'application/json'};
// Same cross-origin-isolation headers as hmp-coi-sw.js: this SW has the more specific scope, so
// without them engine.html would be blocked by the page's COEP and conversion would hang.
function iso(r){if(r.status===0||r.type==='opaqueredirect')return r;const h=new Headers(r.headers);
  h.set('Cross-Origin-Embedder-Policy','require-corp');h.set('Cross-Origin-Opener-Policy','same-origin');h.set('Cross-Origin-Resource-Policy','cross-origin');
  return new Response(r.body,{status:r.status,statusText:r.statusText,headers:h});}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  const path=url.pathname.slice(base.pathname.length);
  if(event.request.method==='GET'&&url.origin===base.origin&&url.pathname.startsWith(base.pathname)&&!url.pathname.startsWith(base.pathname+'bin/')){
    if(event.request.cache==='only-if-cached'&&event.request.mode!=='same-origin')return;
    event.respondWith(fetch(event.request).then(iso));return;
  }
  if(event.request.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname+'bin/'))return;
  const name=path.slice(4);
  if(!Object.hasOwn(types,name))return;
  event.respondWith((async()=>{
    const asset=new URL('bin/'+name+'.gz',base);
    const manifestResponse=await fetch(new URL('assets.json',base));
    if(!manifestResponse.ok)throw new Error('Missing Office manifest');
    const manifest=await manifestResponse.json();
    const meta=manifest.files[name];
    if(manifest.version!==version||!meta)throw new Error('Invalid Office manifest');
    // Store compressed bytes only; cache is optional and quota dependent.
    let cache,response;
    try{cache=await caches.open('hmp-office-wasm-'+base.pathname+'-'+version);response=await cache.match(asset);}catch{}
    if(!response){
      response=await fetch(asset);
      if(!response.ok&&storageBase){const sp=new URL('bin/'+name+'.gz',storageBase).href;
        response=self.hmpStorage?await self.hmpStorage.fetchStorage(sp):await fetch(sp);}
      if(!response.ok||!response.body)throw new Error('Missing Office asset: '+name);
      if(cache){const copy=response.clone();event.waitUntil(cache.put(asset,copy).catch(()=>{}));}
    }
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip')),{
      headers:{'Content-Type':types[name],'Content-Length':String(meta.rawSize),'Cache-Control':'no-store',
      'Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'cross-origin'}
    });
  })().catch(()=>new Response('Office WASM asset unavailable',{status:503})));
});
