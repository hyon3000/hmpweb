
(() => {
'use strict';
const assets=new URL('./cad-assets/',document.currentScript.src);
const pagedSvgUrl=new URL('svg-paged.mjs?v=197',document.currentScript.src);
const moduleUrl=new URL('cadview/cadview.js',assets);
const registry=globalThis.hmpVisualViewers??=new Map();
const clampPx=x=>Number.isFinite(Number(x))?Math.max(0,Math.min(100,Number(x))):0;
// Friendly CAD errors: our own sentences pass through; raw JS/worker/OPFS text becomes a plain message.
const CAD_KNOWN=/^(This |No |Only |CAD modules need|DWG conversion failed|Empty DXF output|OPFS required|Unrecognized DWG header|LibreDWG could not convert)/;
function cadError(e,format){if(e?.hmpFriendly)return e;if(e&&e.name==='AbortError')return e;const m=String(e?.message??e??'');const ok=m&&CAD_KNOWN.test(m)&&m.length<=400;const r=Error(ok?m:'This '+String(format||'CAD').toUpperCase()+' file could not be opened. It may be damaged or use a variant this viewer does not support.');r.hmpFriendly=true;r.cause=e;return r;}
function cadStatus(m,format){return cadError(Error(String(m||'')),format).message;}
let minPx=0;try{const x=localStorage.getItem('hmp.cad.minPx');if(x!==null)minPx=clampPx(x);}catch{}
function setupGraphic(){const el=document.getElementById('cad-min-pixels');if(!el)return;el.value=String(minPx);el.addEventListener('change',()=>{minPx=clampPx(el.value);el.value=String(minPx);try{localStorage.setItem('hmp.cad.minPx',String(minPx));}catch{}window.dispatchEvent(new Event('hmp-cad-graphic-change'));});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setupGraphic,{once:true});else setupGraphic();
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0), plus=(a,b)=>a.map((x,i)=>x+b[i]), sub=(a,b)=>a.map((x,i)=>x-b[i]), mul=(a,k)=>a.map(x=>x*k);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>mul(a,1/(Math.hypot(...a)||1));
const rotate=(v,axis,a)=>plus(plus(mul(v,Math.cos(a)),mul(cross(axis,v),Math.sin(a))),mul(axis,dot(axis,v)*(1-Math.cos(a))));
function makeSurface(container,name){
 const canvas=document.createElement('canvas'), status=document.createElement('div');
 canvas.style.cssText='display:block;width:100%;height:100%;touch-action:none;cursor:grab;background:#171c24';
 canvas.setAttribute('aria-label',name);canvas.setAttribute('role','img');
 status.style.cssText='position:absolute;bottom:8px;left:10px;max-width:95%;pointer-events:none;background:#18212de6;color:white;padding:4px 8px;border-radius:4px;font:12px sans-serif';
 container.append(canvas,status);return {canvas,status};
}
function size(canvas){const r=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2);const w=Math.max(1,r.width),h=Math.max(1,r.height);const W=Math.round(w*d),H=Math.round(h*d);if(canvas.width!==W)canvas.width=W;if(canvas.height!==H)canvas.height=H;return {w,h,d};}
function controls(canvas, handlers){
 let drag=null;const ac=new AbortController(),opts={signal:ac.signal},offPinch=globalThis.HMPPinchWheel?.attach(canvas,.002);
 const loc=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
 canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();canvas.setPointerCapture(e.pointerId);const p=loc(e);drag={id:e.pointerId,p,pivot:handlers.pick?.(p)};canvas.style.cursor='grabbing';},opts);
 canvas.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;const p=loc(e);handlers.drag(p[0]-drag.p[0],p[1]-drag.p[1],drag.pivot);drag.p=p;},opts);
 const end=()=>{drag=null;canvas.style.cursor='grab';};
 for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,end,opts);
 canvas.addEventListener('wheel',e=>{e.preventDefault();handlers.zoom(loc(e),Math.exp(-Math.max(-500,Math.min(500,e.deltaY))*.002));},{...opts,passive:false});
 canvas.addEventListener('dblclick',()=>handlers.fit(),opts);
 return ()=>{offPinch?.();ac.abort();};
}
function convertDwg(file){
 return new Promise((resolve,reject)=>{
 const worker=new Worker(new URL('dwg-to-dxf.js',assets),{type:'module'});
 let done=false;
 function finish(error,value){if(done)return;done=true;worker.terminate();error?reject(error):resolve(value);}
 worker.onmessage=({data})=>data.dxf?finish(null,{file:data.dxf instanceof Blob?data.dxf:new Blob([data.dxf]),solidGeometry:data.solidGeometry,solidInfo:data.solidInfo,cacheName:data.cacheName}):finish(Error(data.error||'DWG conversion failed.'));
 worker.onerror=e=>{e.preventDefault();finish(Error(e.message||'DWG WASM worker could not start.'));};
 worker.postMessage(file);
 });
}

async function mountSvg(file,container){
 // Files above 2 MB use the paged viewer (streamed index, per-view Blob slices); smaller files keep the whole-document path below.
 if(file.size>2*1024*1024){try{const paged=await import(pagedSvgUrl.href);return await paged.mountPagedSvg(file,container,{makeSurface,controls,size});}catch(e){throw cadError(e,'svg');}}
 const {canvas,status}=makeSurface(container,file.name),ctx=canvas.getContext('2d');
 canvas.style.background='#fff';
 let observer,off,closed=false,scale=1,x=0,y=0,generation=0,raf=0,activeUrl=null;
 const cleanup=()=>{closed=true;generation++;observer?.disconnect();off?.();cancelAnimationFrame(raf);if(activeUrl)URL.revokeObjectURL(activeUrl);canvas.remove();status.remove();};
 try{
 const xml=new DOMParser().parseFromString(await file.text(),'image/svg+xml'),root=xml.documentElement;
 if(root.localName!=='svg'||root.namespaceURI!=='http://www.w3.org/2000/svg'||xml.querySelector('parsererror'))throw Error('This SVG file could not be read: it is not a valid SVG drawing.');
 const vb=(root.getAttribute('viewBox')||'').trim().split(/[\s,]+/).map(Number);
 const dim=(str,fallback)=>{const m=/^\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(str||'');if(!m)return fallback;return Number(m[1])*({pt:96/72,pc:16,mm:96/25.4,cm:96/2.54,in:96,px:1}[m[2]?.toLowerCase()]||1);};
 const W=dim(root.getAttribute('width'),vb.length===4&&vb[2]>0?vb[2]:300),H=dim(root.getAttribute('height'),vb.length===4&&vb[3]>0?vb[3]:150);
 if(!(W>0&&H>0&&Number.isFinite(W)&&Number.isFinite(H)))throw Error('This SVG file has no usable width or height.');
 root.setAttribute('width',String(W));root.setAttribute('height',String(H));root.setAttribute('x','0');root.setAttribute('y','0');
 // The original vector document remains nested at its native viewport. Only
 // the outer viewport is rasterized, at screen resolution, not source size.
 const vector=new XMLSerializer().serializeToString(root);
 function draw(){
  if(closed)return;cancelAnimationFrame(raf);const ticket=++generation;
  raf=requestAnimationFrame(async()=>{
   if(closed||ticket!==generation)return;
   delete canvas.dataset.hmpSaveAsReady;
   const {w,h,d}=size(canvas);
   const xml=`<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="${-x/scale} ${-y/scale} ${w/scale} ${h/scale}" preserveAspectRatio="none">${vector}</svg>`;
   if(activeUrl)URL.revokeObjectURL(activeUrl);
   const u=URL.createObjectURL(new Blob([xml],{type:'image/svg+xml'}));activeUrl=u;const img=new Image();img.src=u;
   try{await img.decode();if(closed||ticket!==generation)return;
    ctx.setTransform(d,0,0,d,0,0);ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
    canvas.dataset.hmpSaveAsReady = "true";
    status.textContent=`SVG · 2D · ${Math.round(scale*100)}% · drag / wheel / double-click fit`;
   }catch(e){if(!closed&&ticket===generation)status.textContent='SVG viewport render failed.';}
   finally{URL.revokeObjectURL(u);if(activeUrl===u)activeUrl=null;}
  });
 }
 function fit(){const {w,h}=size(canvas);scale=.95*Math.min(w/W,h/H);x=(w-W*scale)/2;y=(h-H*scale)/2;draw();}
 off=controls(canvas,{drag(dx,dy){x+=dx;y+=dy;draw();},zoom(p,f){const n=Math.max(1e-12,Math.min(1e12,scale*f));x=p[0]-(p[0]-x)*n/scale;y=p[1]-(p[1]-y)*n/scale;scale=n;draw();},fit});
 observer=new ResizeObserver(draw);observer.observe(canvas);fit();return cleanup;
 }catch(e){cleanup();throw cadError(e,'svg');}
}
async function mountCad(file,container){
 const format=((/\.(dxf|dwg|stl|obj|off|ply|3mf|gcode|nc|ngc)$/i.exec(file.name))||[])[1]?.toLowerCase()||'cad';
 if(location.protocol==='file:')throw Error('CAD files can only be opened when this page is served from a web address (http or https), not from a local file.');
 const {canvas,status}=makeSurface(container,file.name);
 let cacheName=null,worker,observer,off,closed=false,resolveReady,rejectReady,ready=false,seq=0,raf=0,mode=0,meta,renderer,doc,vt,view,objects=[],projected=[],limited=false,paused=false,pauseButton=null,userMoved=false,latestMeta=null,stats=null,graphicOff=null,depthRenderer=null;
 const libPromise=!['dxf','dwg'].includes(format)?Promise.resolve(null):import(moduleUrl.href);
 const cleanCache=()=>{if(cacheName){const name=cacheName;cacheName=null;navigator.storage?.getDirectory?.().then(r=>r.removeEntry(name,{recursive:true})).catch(()=>{});}};
 const cleanup=()=>{if(closed)return;closed=true;cleanCache();observer?.disconnect();off?.();cancelAnimationFrame(raf);pauseButton?.remove();graphicOff?.();depthRenderer?.close();if(worker){worker.postMessage({type:'close'});const w=worker;setTimeout(()=>w.terminate(),2000);}canvas.remove();status.remove();};
 try{
 status.textContent=format==='dwg'?'Converting DWG locally…':'Indexing drawing…';
 const directDwg=format==='dwg'&&(globalThis.hmpForceDirectDwg===true||file.size>128*1024*1024||((navigator.deviceMemory||1)<=1&&file.size>8*1024*1024));
 if(directDwg)status.textContent='Opening DWG in bounded-memory partial geometry mode…';
 const input=format==='dwg'&&!directDwg?await convertDwg(file):{file};cacheName=input.cacheName;
 if(!container.isConnected)throw Error('Viewer closed.');
 const lib=await libPromise;
 worker=new Worker(new URL(directDwg?'dwg-direct-worker.mjs':'paged-cad-worker.js',assets),{type:'module'});
 const initial=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 worker.onmessage=({data:m})=>{
  if(m.type==='closed'){worker.terminate();return;}
  if(closed){m.bitmap?.close();return;}
  if(m.type==='depthFrame'){if(m.id!==seq){m.bitmap.close();return;}limited=false;stats=m;objects=m.objects;projected=objects.map(p=>({p,s:p.map(project)}));ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(m.bitmap,0,0,canvas.width,canvas.height);m.bitmap.close();canvas.dataset.cadDepth=m.backend+'-paged';canvas.dataset.cadDrawn=String(m.drawn);canvas.dataset.hmpSaveAsReady='true';info();return;}
  if(m.type==='error'){if(!ready)rejectReady(cadError(Error(m.error),format));else status.textContent=cadStatus(m.error,format);return;}
  if(m.type==='progress'){status.textContent=m.text;return;}
  if(m.type==='ready'){resolveReady(m);return;}
  if(m.type==='indexed'){latestMeta=m;if(ready){Object.assign(meta,m,{doc:meta.doc});canvas.dataset.cadCount=String(meta.total);if(pauseButton)pauseButton.hidden=!meta.indexing;if(!userMoved)fit();else query();info();}return;}
  if(m.type==='frame'&&m.id===seq){limited=m.limited;stats=m;if(mode===2){doc.entities=m.entities;render2();}else{objects=m.objects;render3();}canvas.dataset.hmpSaveAsReady='true';info();}
 };
 worker.onerror=e=>{e.preventDefault();if(!ready)rejectReady(cadError(Error(e.message||'CAD worker could not start.'),format));else status.textContent=cadStatus(e.message||'CAD worker stopped.',format);};
 worker.postMessage({type:'open',format:directDwg?'dwg':format==='dwg'?'dxf':format,file:input.file,force3:!!input.solidInfo?.solidCount,solidGeometry:input.solidGeometry,solidInfo:input.solidInfo});
 meta=await initial;if(latestMeta)Object.assign(meta,latestMeta,{doc:meta.doc});cleanCache();ready=true;mode=meta.mode;
 canvas.dataset.cadMode=String(mode);canvas.dataset.cadCount=String(meta.total);canvas.dataset.cadStorage=meta.disk?'OPFS':'Blob';
 const ctx=mode===3?canvas.getContext('2d',{alpha:false}):null;
 if(mode===3)depthRenderer=new HMPCadDepth.Renderer();
 function info(){status.textContent=`${format.toUpperCase()}${meta.partial?' · PARTIAL GEOMETRY PREVIEW (not full drawing)':mode===3?' · tessellated geometry preview':''} · ${mode}D · ${mode===2?doc.entities.length:(stats?.drawn??objects.length)} / ${meta.total} ${mode===2?'entities':'primitives'}${limited?' · detail budget':''}${mode===3&&stats?.occluded!==undefined?' · hidden '+stats.occluded+' · small '+stats.small+' · distance '+stats.distanceDropped+' · '+stats.minPx+' px':''}${meta.unsupported?(meta.partial&&directDwg?' · unrendered object records (incl. metadata): ':' · unsupported geometry: ')+meta.unsupported:''}${meta.solids?' · ACIS '+meta.decoded+'/'+meta.solids+' solids · faces '+meta.faces+'/'+meta.faceTotal:''}${meta.fittedFaces||meta.fittedEdges?' · stored ACIS fit: '+meta.fittedFaces+' faces / '+meta.fittedEdges+' edges · source fit tolerance '+meta.maxFitTolerance:''}${meta.unknownProfileFaces?' · ACIS profile fit tolerance unknown: '+meta.unknownProfileFaces+' faces':''}${meta.indexing?(paused?' · paused':' · indexing…'):''}${input.solidInfo?.solidCount?' · ACIS preview '+input.solidInfo.decoded+'/'+input.solidInfo.solidCount+' solids · faces '+input.solidInfo.faces+'/'+input.solidInfo.faceTotal:''}${input.solidInfo?.fittedFaces||input.solidInfo?.fittedEdges?' · stored ACIS fit: '+input.solidInfo.fittedFaces+' faces / '+input.solidInfo.fittedEdges+' edges · source fit tolerance '+input.solidInfo.maxFitTolerance:''}${input.solidInfo?.unknownProfileFaces?' · ACIS profile fit tolerance unknown: '+input.solidInfo.unknownProfileFaces+' faces':''} · ${meta.disk?'disk pages':'Blob pages'} · drag / wheel / double-click fit`;}
 function render2(){renderer.updateSize();renderer.render(doc,vt,'dark',new Set([...doc.layers.keys(),...doc.entities.map(e=>e.layer)].filter(name=>!doc.layers.get(name)?.isOff&&!doc.layers.get(name)?.isFrozen)),-1);}
 function project(p){const d=sub(p,view.center);return [view.w/2+dot(d,view.right)*view.scale,view.h/2-dot(d,view.up)*view.scale,dot(d,view.forward)];}
 function render3(){
  const {w,h,d}=size(canvas);view.w=w;view.h=h;
  ctx.setTransform(1,0,0,1,0,0);
  projected=objects.map(p=>({p,s:p.map(project)})).filter(o=>{const xs=o.s.map(p=>p[0]),ys=o.s.map(p=>p[1]);return Math.min(...xs)<=w&&Math.max(...xs)>=0&&Math.min(...ys)<=h&&Math.max(...ys)>=0&&Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys))>=minPx;});
  canvas.dataset.cadDepth=depthRenderer.draw(ctx,canvas.width,canvas.height,w,h,projected,view.forward);
 }
 function query(){if(closed)return;const {w,h}=size(canvas);let q;
  if(mode===2){q=[-vt.offsetX/vt.scale,(vt.offsetY-h)/vt.scale,(w-vt.offsetX)/vt.scale,vt.offsetY/vt.scale];}
  else {view.w=w;view.h=h;q={...view};}
  const heap=performance.memory,pressure=heap&&heap.usedJSHeapSize/heap.jsHeapSizeLimit>.7;const ram=navigator.deviceMemory||8;
  worker.postMessage({type:'view',id:++seq,view:q,minPx,exactDepth:true,pixelWidth:canvas.width,pixelHeight:canvas.height,limit:pressure?3000:ram<=4?12000:100000});
 }
 function change(){++seq;if(mode===2){render2();canvas.dataset.hmpSaveAsReady='true';}else if(!stats?.bitmap){render3();canvas.dataset.hmpSaveAsReady='true';}else delete canvas.dataset.hmpSaveAsReady;cancelAnimationFrame(raf);raf=requestAnimationFrame(query);}
 function fit(){const {w,h}=size(canvas),b=meta.bounds;
  if(mode===2)vt=lib.fitToView(w,h,b[0],b[1],b[3],b[4]);
  else{const center=b.slice(0,3).map((x,i)=>(x+b[i+3])/2),r=Math.hypot(...sub(b.slice(3),b.slice(0,3)))||1;const forward=norm([1,-1,1]),right=norm(cross([0,0,1],forward)),up=norm(cross(forward,right));view={center,forward,right,up,scale:.85*Math.min(w,h)/r,w,h};}
  change();
 }
 // Find the actual world-space hit point on a displayed segment or triangle.
 function pick(q){let best=null,depth=-Infinity;
  for(const {p,s} of projected){
   let weights=null;
   if(s.length===2){const a=s[0],b=s[1],dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy)<=5)weights=[1-t,t];}
   else{const [a,b,c]=s,det=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(Math.abs(det)>1e-9){const u=((b[1]-c[1])*(q[0]-c[0])+(c[0]-b[0])*(q[1]-c[1]))/det,v=((c[1]-a[1])*(q[0]-c[0])+(a[0]-c[0])*(q[1]-c[1]))/det;if(u>=0&&v>=0&&u+v<=1)weights=[u,v,1-u-v];}}
   if(weights){const z=weights.reduce((a,x,i)=>a+x*s[i][2],0);if(z>depth){depth=z;best=[0,1,2].map(k=>weights.reduce((a,x,i)=>a+x*p[i][k],0));}}
  }if(!best&&stats?.bitmap&&ctx){const xx=Math.floor(q[0]*canvas.width/view.w),yy=Math.floor(q[1]*canvas.height/view.h);if(xx>=0&&yy>=0&&xx<canvas.width&&yy<canvas.height){const rgb=ctx.getImageData(xx,yy,1,1).data;if(rgb[0]!==23||rgb[1]!==28||rgb[2]!==36)best=plus(view.center,plus(mul(view.right,(q[0]-view.w/2)/view.scale),mul(view.up,-(q[1]-view.h/2)/view.scale)));}}return best;
 }
 if(mode===2){doc=meta.doc;renderer=new lib.CanvasRenderer(canvas);}
 off=controls(canvas,{pick:p=>mode===3?pick(p):null,
  drag(dx,dy,pivot){userMoved=true;if(mode===2){vt.offsetX+=dx;vt.offsetY+=dy;}else if(pivot){const turn=(p,axis,a)=>rotate(p,axis,a);for(const [axis,ang] of [[view.up,-dx*.008],[view.right,-dy*.008]]){view.center=plus(pivot,turn(sub(view.center,pivot),axis,ang));view.right=norm(turn(view.right,axis,ang));view.up=norm(turn(view.up,axis,ang));view.forward=norm(turn(view.forward,axis,ang));}}else{view.center=plus(view.center,plus(mul(view.right,-dx/view.scale),mul(view.up,dy/view.scale)));}change();},
  zoom(p,f){userMoved=true;if(mode===2)vt=lib.zoomAtPoint(vt,p[0],p[1],f,1e-12,1e12);else{const old=view.scale,n=Math.max(1e-12,Math.min(1e12,old*f));const k=1/old-1/n;view.center=plus(view.center,plus(mul(view.right,(p[0]-view.w/2)*k),mul(view.up,-(p[1]-view.h/2)*k)));view.scale=n;}change();},fit});
 const graphicsChanged=()=>{if(mode===3)change();};window.addEventListener('hmp-cad-graphic-change',graphicsChanged);graphicOff=()=>window.removeEventListener('hmp-cad-graphic-change',graphicsChanged);
 if(directDwg){pauseButton=document.createElement('button');pauseButton.textContent='Pause indexing';pauseButton.hidden=!meta.indexing;pauseButton.style.cssText='position:absolute;right:8px;top:8px;z-index:4';container.append(pauseButton);pauseButton.onclick=()=>{paused=!paused;worker.postMessage({type:paused?'pause':'resume'});pauseButton.textContent=paused?'Resume indexing':'Pause indexing';info();};}observer=new ResizeObserver(change);observer.observe(canvas);fit();info();return cleanup;
 }catch(e){cleanup();throw cadError(e,format);}
}
registry.set('svg',mountSvg);for(const ext of ['stl','dxf','dwg','obj','off','ply','3mf','gcode','nc','ngc'])registry.set(ext,mountCad);
})();
