'use strict';
// Glue: opens huge JPEG / WebP through a worker (own decoders), returns a raster-region style session or null
// when the browser's own decoder is the better path (small images). Throws friendly errors only for huge files.
(function(g){
const LIMIT_PX=40e6,LIMIT_BYTES=128*1048576;
const base=document.currentScript?.src;
function load(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(Error('Image module missing: '+src));document.head.append(s)})}
let ready=null;const ensure=()=>ready??=(async()=>{if(!g.HMPRasterJpeg)await load(new URL('./raster-jpeg.js?v=5023a4e5',base));if(!g.HMPRasterWebp)await load(new URL('./raster-webp.js',base))})();
async function open(file,mime,lifetime){
 await ensure();const kind=mime==='image/webp'?'webp':'jpeg',mod=kind==='webp'?g.HMPRasterWebp:g.HMPRasterJpeg;
 const p=await mod.probe(file).catch(()=>null);
 const huge=file.size>LIMIT_BYTES||(p&&p.width*p.height>LIMIT_PX);
 if(!huge)return null;
 const direct=async()=>mod.open(file,lifetime.signal);
 if(typeof Worker!=='function'||!/^https?:/.test(base||''))return direct();
 let worker;try{worker=new Worker(new URL('./raster-img-worker.js?v=813549d2',base))}catch{return direct()}
 let seq=0,closed=false,dead=false;const pending=new Map();let timer;
 const fail=e=>{dead=true;for(const q of pending.values())q.reject(e);pending.clear();worker.terminate()};
 worker.onerror=e=>{const err=Error(e.message||'Image worker failed to start');err.workerFailure=true;fail(err)};
 worker.onmessage=({data:m})=>{if(m.type==='closed'){clearTimeout(timer);worker.terminate();return}const q=pending.get(m.id);if(!q)return;pending.delete(m.id);
  if(m.error){const e=m.aborted?new DOMException(m.error,'AbortError'):Error(m.error);e.hmpFriendly=m.friendly;e.hmpUnsupported=m.unsupported;q.reject(e)}else q.resolve(m)};
 function request(type,data,signal){if(closed||dead)return Promise.reject(Error('Image session closed'));if(signal?.aborted)return Promise.reject(signal.reason);const id=++seq;
  return new Promise((resolve,reject)=>{const ab=()=>{worker.postMessage({type:'cancel',id})};signal?.addEventListener('abort',ab,{once:true});pending.set(id,{resolve:v=>{signal?.removeEventListener('abort',ab);resolve(v)},reject:e=>{signal?.removeEventListener('abort',ab);reject(e)}});worker.postMessage({type,id,...data})})}
 function close(){if(closed)return;closed=true;for(const q of pending.values())q.reject(new DOMException('Closed','AbortError'));pending.clear();if(!dead){worker.postMessage({type:'close'});timer=setTimeout(()=>worker.terminate(),5000)}}
 lifetime.signal.addEventListener('abort',close,{once:true});
 try{const {meta}=await request('open',{file,kind},lifetime.signal);return {...meta,async render(rect,signal){const {pixels,stats}=await request('render',{rect},signal);g.hmpRasterStats=stats;return new Uint8ClampedArray(pixels)},close}}
 catch(e){close();if(e.workerFailure&&!lifetime.signal.aborted)return direct();throw e}
}
g.HMPRasterImg={open};
})(globalThis);
