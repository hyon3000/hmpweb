
(() => {
'use strict';
const assets=new URL('./cad-assets/',document.currentScript.src);
const pagedSvgUrl=new URL('svg-paged.mjs?v=f6a65419',document.currentScript.src);
const tempUrl=new URL('opfs-temp.mjs',document.currentScript.src);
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
function convertDwg(file,signal){
 return new Promise((resolve,reject)=>{
 const cancelled=()=>new DOMException('Cancelled','AbortError');if(signal?.aborted){reject(cancelled());return;}
 // The OPFS scratch folder name travels as the File name, so a conversion stopped mid-way can have its folder removed.
 const cache='hmp-dwg-'+crypto.randomUUID(),worker=new Worker(new URL('dwg-to-dxf.js?v=05661859',assets),{type:'module'});
 let done=false;
 const abort=()=>{if(done)return;finish(cancelled());const sweep=t=>setTimeout(()=>navigator.storage?.getDirectory?.().then(r=>r.removeEntry(cache,{recursive:true})).catch(()=>{if(t<8000)sweep(t*3);}),t);sweep(300);};signal?.addEventListener('abort',abort,{once:true});
 function finish(error,value){if(done)return;done=true;signal?.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve(value);}
 worker.onmessage=({data})=>data.dxf?finish(null,{file:data.dxf instanceof Blob?data.dxf:new Blob([data.dxf]),solidGeometry:data.solidGeometry,solidInfo:data.solidInfo,cacheName:data.cacheName}):finish(Error(data.error||'DWG conversion failed.'));
 worker.onerror=e=>{e.preventDefault();finish(Error(e.message||'DWG WASM worker could not start.'));};
 worker.postMessage(new File([file],cache+'.dwg'));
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
// MF3VIEW: 3MF that cannot be shown in 3D still opens: friendly note, package listing, plate preview, G-code preview when present.
async function mountThreeMfFallback(file,container,reason,signal){
 const box=document.createElement('div');box.dataset.hmpFallback='3mf';
 box.style.cssText='position:absolute;inset:0;overflow:auto;padding:14px 16px;background:#f4f6f8;color:#1d2530;font:14px/1.45 system-ui,sans-serif';
 const msg=document.createElement('p');msg.style.cssText='margin:0 0 8px;font-weight:600';msg.textContent=(reason&&reason.message)||'This 3MF file could not be shown in 3D.';
 const note=document.createElement('p');note.style.cssText='margin:0 0 10px;color:#44505c';note.textContent='The contents of the file are listed below. A plate preview is shown when the file includes one.';
 box.append(msg);container.append(box);
 const urls=[];let plateOff=null,gone=false;
 const cleanupFallback=()=>{if(gone)return;gone=true;urls.forEach(u=>URL.revokeObjectURL(u));plateOff?.();plateOff=null;box.remove();};
 try{
  const mod=await import(new URL('mesh-3mf.mjs?v=9eaa4bb2',assets).href);
  const info=await mod.inspectThreeMf(file);
  // A sliced-plate package without a 3D mesh ('Plate.gcode.3mf'): the toolpath of plate 1 opens straight away (a picker appears when there are several plates).
  if(info.ok&&info.gcodes.length&&!signal?.aborted){
   box.remove();
   const off=await mountPlates(file,container,info,{signal});
   if(off){if(signal?.aborted){off();throw new DOMException('Cancelled','AbortError');}gone=true;return off;}
   container.append(box);
  }
  if(info.ok){
   box.append(note);
   if(info.thumb){
    const blob=await new Response(await mod.streamZipEntry(info.zip,info.thumb)).blob();const u=URL.createObjectURL(blob);urls.push(u);
    const img=document.createElement('img');img.alt='Plate preview';img.src=u;img.style.cssText='display:block;max-width:100%;height:auto;border:1px solid #ccd;margin:0 0 10px';box.append(img);
   }
   const list=document.createElement('ul');list.style.cssText='margin:0;padding-left:18px;font:12px/1.5 ui-monospace,monospace';
   info.entries.slice(0,300).forEach(e=>{const li=document.createElement('li');li.textContent=e.name+'  ('+(e.size>=1048576?(e.size/1048576).toFixed(1)+' MB':Math.max(1,Math.round(e.size/1024))+' KB')+')';list.append(li);});
   box.append(list);
   if(info.entries.length>300){const more=document.createElement('p');more.textContent='and '+(info.entries.length-300)+' more files';box.append(more);}
  }else{const p=document.createElement('p');p.textContent='The file could not be read as a 3MF package, so there is nothing else to show.';box.append(p);}
 }catch{const p=document.createElement('p');p.textContent='The contents of this file could not be listed.';box.append(p);}
 if(signal?.aborted){cleanupFallback();throw new DOMException('Cancelled','AbortError');}
 return cleanupFallback;
}
// Sliced plates inside a 3MF (Metadata/plate_N.gcode): the toolpath is streamed straight out of the ZIP, never unpacked, so a plate of any size opens like a plain G-code file.
// A picker appears when there are several plates (plate 1 first). onModel (optional) adds a 'Show 3D model' button. Returns a close function, or null when the first plate cannot be shown.
async function mountPlates(file,container,info,{signal,start,onModel}={}){
 const plates=info.gcodes,bar=document.createElement('div');bar.dataset.hmpPlates='1';
 bar.style.cssText='position:absolute;top:8px;right:8px;z-index:6;display:flex;gap:8px;align-items:center;max-width:70%;flex-wrap:wrap;background:#18212de6;color:#fff;padding:4px 8px;border-radius:4px;font:12px system-ui,sans-serif';
 const label=document.createElement('span'),note=document.createElement('span');label.textContent='G-code toolpath';note.style.color='#ffd88a';bar.append(label);
 let cur=null,gone=false,ticket=0,sel=null;
 const show=async name=>{
  const t=++ticket,prev=cur;cur=null;prev?.();note.textContent='';
  try{const off=await mountCad(file,container,{signal,plate:name});if(gone||t!==ticket){off?.();return false;}cur=off;return true;}
  catch(e){if(e?.name==='AbortError'||signal?.aborted)throw e;if(!gone&&t===ticket)note.textContent='This plate could not be shown: '+cadError(e,'gcode').message;return false;}
 };
 const close=()=>{gone=true;ticket++;const c=cur;cur=null;c?.();bar.remove();};
 if(plates.length>1){
  sel=document.createElement('select');sel.setAttribute('aria-label','Plate');
  for(const p of plates){const o=document.createElement('option');o.value=p.name;o.textContent='Plate '+p.plate;sel.append(o);}
  sel.onchange=()=>{show(sel.value).catch(()=>{});};bar.append(sel);
 }
 if(onModel){const b=document.createElement('button');b.type='button';b.textContent='Show 3D model';b.onclick=()=>{close();onModel();};bar.append(b);}
 bar.append(note);container.append(bar);
 const first=(plates.find(p=>p.name===start)||plates[0]).name;if(sel)sel.value=first;
 let ok=false;try{ok=await show(first);}catch(e){close();throw e;}
 if(!ok&&!onModel){close();return null;}
 return close;
}
// G-code with no moves to draw (or a compressed/package file that cannot be drawn): the file is shown as text instead, never a dead end.
async function gcodeAsText(file,wrap,container,stop,signal,entry){stop();
 const {tempScope,SPILL_MIN}=await import(tempUrl.href),{mountCodeFile}=await import(new URL('../code/viewer.mjs?v=d81ec623',assets).href),{gcodeSource}=await import(new URL('extra-geometry.mjs?v=039d8c39',assets).href);
 const stem=file.name.replace(/\.[^.\\/]+$/,'')||file.name;let target=file;
 let scope=null;
 if(wrap){const src=await gcodeSource(file,wrap,entry);let blob=null;
  // A compressed / packaged G-code is unpacked to a disk temp file (OPFS) in small chunks, so a file of any size opens in the segmented text viewer.
  if(!(src.size<=SPILL_MIN&&file.size<=SPILL_MIN)){scope=tempScope();const sink=await scope.sink(src.size);
   if(sink){try{const rd=src.stream().getReader();for(;;){if(signal?.aborted)throw new DOMException('Cancelled','AbortError');const{done,value}=await rd.read();if(done)break;await sink.write(value);}blob=await sink.finish('text/plain');}catch(e){await sink.abort();await scope.dispose();scope=null;throw e;}}
   else{await scope.dispose();scope=null;}}
  if(!blob){if(!(src.size<=64*1048576)){const e=Error('This G-code file has no moves that can be drawn, and it is packed too large to show as text without temporary disk storage, which this browser does not offer.');e.hmpFriendly=true;throw e;}blob=await new Response(src.stream()).blob();}
  target=new File([blob],stem+'.gcode',{type:'text/plain'});}
 else if(!/\.(gcode|gco|gc|g|nc|ngc|tap|cnc|mpf|ncc|cam|eia|min|anc)$/i.test(file.name))target=new File([file],stem+'.gcode',{type:file.type});
 const close=await mountCodeFile(target,container,{});
 if(signal?.aborted){close?.();throw new DOMException('Cancelled','AbortError');}
 const note=document.createElement('div');note.textContent='No moves to draw in this G-code file, so it is shown as text.';note.style.cssText='position:absolute;bottom:8px;left:10px;max-width:95%;pointer-events:none;background:#18212de6;color:white;padding:4px 8px;border-radius:4px;font:12px sans-serif;z-index:5';container.append(note);
 return ()=>{note.remove();close?.();scope?.dispose();};
}
// A frame of primitives as typed arrays (3 or 2 points of 3 doubles each, optional colour); the worker transfers it without copying.
const EMPTY_FR={n:0,pts:new Float64Array(0),cnt:new Uint8Array(0),col:new Uint8Array(0)};
function frameFrom(objs){const n=objs.length,pts=new Float64Array(n*9),cnt=new Uint8Array(n),col=new Uint8Array(n*4);for(let i=0;i<n;i++){const p=objs[i],k=p.length;if(k===2||k===3){cnt[i]=k;for(let j=0;j<k;j++){pts[i*9+j*3]=p[j][0];pts[i*9+j*3+1]=p[j][1];pts[i*9+j*3+2]=p[j][2];}}if(p.c){col[i*4]=p.c[0];col[i*4+1]=p.c[1];col[i*4+2]=p.c[2];col[i*4+3]=1;}}return {n,pts,cnt,col};}
async function mountCad(file,container,{signal,plate,solid}={}){
 let format=plate?'gcode':/\.(gcode|gco|gc|g|nc|ngc|tap|cnc|mpf|ufp|bgcode|ncc|cam|eia|min|anc)(\.gz)?$/i.test(file.name)?'gcode':(((/\.(dxf|dwg|stl|obj|off|ply|3mf)$/i.exec(file.name))||[])[1]?.toLowerCase()||'cad');
 if(location.protocol==='file:')throw Error('CAD files can only be opened when this page is served from a web address (http or https), not from a local file.');
 const {canvas,status}=makeSurface(container,file.name);
 let cacheName=null,worker,observer,off,closed=false,resolveReady,rejectReady,ready=false,seq=0,raf=0,mode=0,meta,renderer,doc,vt,view,fr=EMPTY_FR,limited=false,paused=false,pauseButton=null,userMoved=false,latestMeta=null,stats=null,graphicOff=null,depthRenderer=null,gui=null,guiApi=null,uiMode=false;
 const gbus={last:null,fn:null,post:m=>worker?.postMessage(m)};
 const libPromise=!['dxf','dwg'].includes(format)?Promise.resolve(null):import(moduleUrl.href);
 const cleanCache=()=>{if(cacheName){const name=cacheName;cacheName=null;navigator.storage?.getDirectory?.().then(r=>r.removeEntry(name,{recursive:true})).catch(()=>{});}};
 const cleanup=()=>{if(closed)return;closed=true;signal?.removeEventListener('abort',onAbort);cleanCache();gui?.dispose();gui=null;observer?.disconnect();off?.();cancelAnimationFrame(raf);pauseButton?.remove();graphicOff?.();depthRenderer?.close();if(worker){worker.postMessage({type:'close'});const w=worker;setTimeout(()=>w.terminate(),2000);}container.querySelector('[data-hmp-parts]')?.remove();container.querySelector('[data-hmp-toolpath]')?.remove();canvas.remove();status.remove();};
 const onAbort=()=>{rejectReady?.(new DOMException('Cancelled','AbortError'));cleanup();};signal?.addEventListener('abort',onAbort,{once:true});
 try{
 if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
 status.textContent=format==='dwg'?'Converting DWG locally…':'Indexing drawing…';
 const directDwg=format==='dwg'&&(globalThis.hmpForceDirectDwg===true||file.size>128*1024*1024||((navigator.deviceMemory||1)<=1&&file.size>8*1024*1024));
 if(directDwg)status.textContent='Opening DWG in bounded-memory partial geometry mode…';
 // A '.3mf' that is really plain G-code text (no ZIP header) is drawn as G-code.
 if(format==='3mf'){const h=new Uint8Array(await file.slice(0,4096).arrayBuffer());if(h.length&&!(h[0]===0x50&&h[1]===0x4b)&&!h.includes(0)&&/^[\s;GgMm(%]/.test(String.fromCharCode(h[0])))format='gcode';}
 let wrap=null;if(format==='gcode'){const h=new Uint8Array(await file.slice(0,4).arrayBuffer());if(h[0]===0x1f&&h[1]===0x8b)wrap='gzip';else if(h[0]===0x50&&h[1]===0x4b)wrap='zip';}
 const input=format==='dwg'&&!directDwg?await convertDwg(file,signal):{file};cacheName=input.cacheName;
 if(!container.isConnected)throw Error('Viewer closed.');
 const lib=await libPromise;if(closed)throw new DOMException('Cancelled','AbortError');
 if(format==='gcode'&&!directDwg&&globalThis.hmpGcodeUi!==false){try{gui=await (await import(new URL('../gcode-ui/mount.mjs?v=0f738398',assets).href)).prepareGcodeUi(container);}catch{gui=null;}if(closed){gui?.dispose();throw new DOMException('Cancelled','AbortError');}}
 worker=new Worker(new URL(directDwg?'dwg-direct-worker.mjs?v=47db0380':'paged-cad-worker.js?v=24148b83',assets),{type:'module'});
 const initial=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 worker.onmessage=({data:m})=>{
  if(m.type==='closed'){worker.terminate();return;}
  if(closed){m.bitmap?.close();return;}
  if(m.type==='gmeta'||m.type==='gwindow'){if(m.type==='gmeta'&&!m.error)gbus.last=m;if(gbus.fn)gbus.fn(m);else if(m.error&&gui){if(ready)guiFallback();else{gui.dispose();gui=null;}}return;}
  if(m.type==='depthFrame'){if(m.id!==seq){m.bitmap.close();return;}limited=false;stats=m;fr=frameFrom(m.objects||[]);ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(m.bitmap,0,0,canvas.width,canvas.height);m.bitmap.close();canvas.dataset.cadDepth=m.backend+'-paged';canvas.dataset.cadDrawn=String(m.drawn);canvas.dataset.hmpSaveAsReady='true';info();return;}
  if(m.type==='error'){if(!ready)rejectReady(cadError(Error(m.error),format));else status.textContent=cadStatus(m.error,format);return;}
  if(m.type==='progress'){status.textContent=m.text;return;}
  if(m.type==='ready'){resolveReady(m);return;}
  if(m.type==='indexed'){latestMeta=m;if(ready){Object.assign(meta,m,{doc:meta.doc});canvas.dataset.cadCount=String(meta.total);if(pauseButton)pauseButton.hidden=!meta.indexing;if(format==='3mf')partsPanel(meta);if(uiMode)return;if(tpPanel)tpLayers();if(!userMoved)fit();else query();info();}return;}
  if(m.type==='frame'&&m.id===seq){limited=m.limited;stats=m;if(mode===2){doc.entities=m.entities;render2();}else{fr=m.fr||frameFrom(m.objects||[]);render3();}canvas.dataset.hmpSaveAsReady='true';info();}
 };
 worker.onerror=e=>{e.preventDefault();if(!ready)rejectReady(cadError(Error(e.message||'CAD worker could not start.'),format));else status.textContent=cadStatus(e.message||'CAD worker stopped.',format);};
 worker.postMessage({type:'open',format:directDwg?'dwg':format==='dwg'?'dxf':format,wrap,entry:plate,file:input.file,gmeta:!!gui,force3:!!input.solidInfo?.solidCount,solidGeometry:input.solidGeometry,solidInfo:input.solidInfo});
 meta=await initial;if(latestMeta)Object.assign(meta,latestMeta,{doc:meta.doc});cleanCache();ready=true;mode=meta.mode;
 if(format==='gcode'&&!meta.total)return await gcodeAsText(file,wrap,container,cleanup,signal,plate);
 canvas.dataset.cadMode=String(mode);canvas.dataset.cadCount=String(meta.total);canvas.dataset.cadStorage=meta.disk?'OPFS':'Blob';
 const ctx=mode===3?canvas.getContext('2d',{alpha:false}):null;
 if(mode===3){depthRenderer=new HMPCadDepth.Renderer();if(solid)depthRenderer.noEdges=true;} // B-rep solids (STEP/IGES) are finely tessellated: outlining every triangle would blacken the shading
  // OrcaSlicer-style preview (visual-viewers/gcode-ui): the worker streams layered rows (gmeta/gget); the old canvas and panel stay hidden. Any trouble hands back to the plain viewer below.
  function startGui(){uiMode=true;canvas.style.display='none';status.style.display='none';gui.start(gbus,{onFail:()=>guiFallback()});canvas.dataset.cadUi='gcode';}
  function guiFallback(){if(!uiMode&&!gui)return;uiMode=false;gui?.dispose();gui=null;gbus.fn=null;canvas.style.display='';status.style.display='';delete canvas.dataset.cadUi;if(closed)return;if(format==='gcode'&&mode===3&&!tpPanel)toolpathPanel();fit();info();}
  // G-code preview controls: travel moves are hidden by default; the Layer slider shows the print up to layer N. Colour runs bottom (blue) to top (red) in the worker.
  let tpTravel=false,tpLayer=null,tpPanel=null,tpSlider=null,tpLabel=null;
  function tpSend(){worker.postMessage({type:'gview',travel:tpTravel,zmax:tpLayer==null?null:(meta.layers||[])[tpLayer]??null});change();}
  function tpLayers(){if(!tpPanel)return;const L=meta.layers||[];tpSlider.parentElement.hidden=L.length<2;if(L.length<2)return;
   const wasTop=tpLayer==null||tpLayer>=Number(tpSlider.max);tpSlider.max=String(L.length-1);if(wasTop){tpLayer=null;tpSlider.value=tpSlider.max;}else tpSlider.value=String(Math.min(tpLayer,L.length-1));
   tpLabel.textContent='Layer '+(Number(tpSlider.value)+1)+' / '+L.length;}
  function toolpathPanel(){
   tpPanel=document.createElement('div');tpPanel.dataset.hmpToolpath='1';tpPanel.style.cssText='position:absolute;top:8px;left:8px;z-index:4;display:flex;flex-direction:column;gap:6px;background:#18212dd9;color:#fff;padding:6px 9px;border-radius:4px;font:12px/1.45 system-ui,sans-serif';
   const tl=document.createElement('label');tl.style.cssText='display:flex;align-items:center;gap:6px;cursor:pointer';const cb=document.createElement('input');cb.type='checkbox';cb.dataset.hmpTravel='1';
   cb.onchange=()=>{tpTravel=cb.checked;tpSend();};tl.append(cb,document.createTextNode('Show travel moves'));
   const ll=document.createElement('label');ll.style.cssText='display:flex;align-items:center;gap:6px';tpLabel=document.createElement('span');tpLabel.style.cssText='min-width:84px';
   tpSlider=document.createElement('input');tpSlider.type='range';tpSlider.min='0';tpSlider.max='0';tpSlider.step='1';tpSlider.dataset.hmpLayer='1';tpSlider.setAttribute('aria-label','Layer');tpSlider.style.cssText='width:130px';
   tpSlider.oninput=()=>{tpLayer=Number(tpSlider.value)>=Number(tpSlider.max)?null:Number(tpSlider.value);tpLabel.textContent='Layer '+(Number(tpSlider.value)+1)+' / '+(Number(tpSlider.max)+1);tpSend();};
   ll.append(tpLabel,tpSlider);tpPanel.append(tl,ll);container.append(tpPanel);tpLayers();
  }
  const partHidden=new Set();
  function partsPanel(m){
   const parts=(m?.parts||[]);let panel=container.querySelector('[data-hmp-parts]');
   if(parts.length<2){panel?.remove();return;}
   if(!panel){panel=document.createElement('div');panel.dataset.hmpParts='3mf';panel.style.cssText='position:absolute;top:8px;left:8px;z-index:4;max-width:46%;max-height:60%;overflow:auto;background:#18212dd9;color:#fff;padding:6px 9px;border-radius:4px;font:12px/1.45 system-ui,sans-serif';container.append(panel);}
   panel.textContent='';const det=document.createElement('details');det.open=true;const head=document.createElement('summary');det.append(head);
   const count=()=>{head.textContent='Parts ('+(parts.length-partHidden.size)+'/'+parts.length+')';};count();
   for(const p of parts){
    const row=document.createElement('label');row.style.cssText='display:flex;align-items:center;gap:6px;white-space:nowrap;cursor:pointer;padding:1px 0';
    const cb=document.createElement('input');cb.type='checkbox';cb.checked=!partHidden.has(p.index);
    const sw=document.createElement('span');sw.style.cssText='display:inline-block;flex:none;width:10px;height:10px;border-radius:2px;background:rgb('+p.color.join(',')+')';
    const t=document.createElement('span');t.textContent=p.name+' ('+p.triangles.toLocaleString()+')';
    cb.onchange=()=>{if(cb.checked)partHidden.delete(p.index);else partHidden.add(p.index);count();worker.postMessage({type:'parts',hidden:[...partHidden]});change();};
    row.append(cb,sw,t);det.append(row);
   }
   panel.append(det);
  }
 function info(){if(uiMode)return;status.textContent=`${format.toUpperCase()}${meta.partial?(format==='3mf'?' · Showing part of this model ('+meta.total.toLocaleString()+' triangles loaded)':' · PARTIAL GEOMETRY PREVIEW (not full drawing)'):mode===3&&format!=='gcode'?' · tessellated geometry preview':''} · ${mode}D · ${mode===2?doc.entities.length:(stats?.drawn??fr.n)} / ${meta.total} ${mode===2?'entities':'primitives'}${limited?' · detail budget':''}${mode===3&&stats?.occluded!==undefined?' · hidden '+stats.occluded+' · small '+stats.small+' · distance '+stats.distanceDropped+' · '+stats.minPx+' px':''}${meta.unsupported?(meta.partial&&directDwg?' · unrendered object records (incl. metadata): ':' · unsupported geometry: ')+meta.unsupported:''}${meta.solids?' · ACIS '+meta.decoded+'/'+meta.solids+' solids · faces '+meta.faces+'/'+meta.faceTotal:''}${meta.fittedFaces||meta.fittedEdges?' · stored ACIS fit: '+meta.fittedFaces+' faces / '+meta.fittedEdges+' edges · source fit tolerance '+meta.maxFitTolerance:''}${meta.unknownProfileFaces?' · ACIS profile fit tolerance unknown: '+meta.unknownProfileFaces+' faces':''}${meta.indexing?(paused?' · paused':' · indexing…'):''}${input.solidInfo?.solidCount?' · ACIS preview '+input.solidInfo.decoded+'/'+input.solidInfo.solidCount+' solids · faces '+input.solidInfo.faces+'/'+input.solidInfo.faceTotal:''}${input.solidInfo?.fittedFaces||input.solidInfo?.fittedEdges?' · stored ACIS fit: '+input.solidInfo.fittedFaces+' faces / '+input.solidInfo.fittedEdges+' edges · source fit tolerance '+input.solidInfo.maxFitTolerance:''}${input.solidInfo?.unknownProfileFaces?' · ACIS profile fit tolerance unknown: '+input.solidInfo.unknownProfileFaces+' faces':''}${meta.truncated?' · Preview: first '+meta.total.toLocaleString()+' moves (the rest of this file is not drawn)':''} · ${meta.disk?'disk pages':'Blob pages'} · drag / wheel / double-click fit`;}
 function render2(){renderer.updateSize();renderer.render(doc,vt,'dark',new Set([...doc.layers.keys(),...doc.entities.map(e=>e.layer)].filter(name=>!doc.layers.get(name)?.isOff&&!doc.layers.get(name)?.isFrozen)),-1);}
 function project(p){const d=sub(p,view.center);return [view.w/2+dot(d,view.right)*view.scale,view.h/2-dot(d,view.up)*view.scale,dot(d,view.forward)];}
 function render3(){
  const {w,h}=size(canvas);view.w=w;view.h=h;
  ctx.setTransform(1,0,0,1,0,0);
  depthRenderer.dots=limited&&format!=='gcode'; // over the detail budget: sub-pixel sampled primitives get a small dot so the overview stays visible
  canvas.dataset.cadDepth=depthRenderer.drawFrame(ctx,canvas.width,canvas.height,w,h,fr,view,minPx);
 }
 function query(){if(closed||uiMode)return;const {w,h}=size(canvas);let q;
  if(mode===2){q=[-vt.offsetX/vt.scale,(vt.offsetY-h)/vt.scale,(w-vt.offsetX)/vt.scale,vt.offsetY/vt.scale];}
  else {view.w=w;view.h=h;q={...view};}
  const heap=performance.memory,pressure=heap&&heap.usedJSHeapSize/heap.jsHeapSizeLimit>.7;const ram=navigator.deviceMemory||8;
  worker.postMessage({type:'view',id:++seq,view:q,typed:true,minPx,exactDepth:true,pixelWidth:canvas.width,pixelHeight:canvas.height,limit:pressure?3000:ram<=4?12000:100000});
 }
 function change(){if(uiMode)return;++seq;if(mode===2){render2();canvas.dataset.hmpSaveAsReady='true';}else if(!stats?.bitmap){render3();canvas.dataset.hmpSaveAsReady='true';}else delete canvas.dataset.hmpSaveAsReady;cancelAnimationFrame(raf);raf=requestAnimationFrame(query);}
 function fit(){const {w,h}=size(canvas),b=meta.bounds;canvas.dataset.cadBounds=b.map(x=>Math.round(x*100)/100).join(',');
  if(mode===2)vt=lib.fitToView(w,h,b[0],b[1],b[3],b[4]);
  else{const center=b.slice(0,3).map((x,i)=>(x+b[i+3])/2),r=Math.hypot(...sub(b.slice(3),b.slice(0,3)))||1;const flat=format==='gcode'&&b[5]-b[2]<1e-6,forward=flat?[0,0,1]:norm([1,-1,1]),right=flat?[1,0,0]:norm(cross([0,0,1],forward)),up=flat?[0,1,0]:norm(cross(forward,right));view={center,forward,right,up,scale:.85*Math.min(w,h)/r,w,h};}
  change();
 }
 // Find the actual world-space hit point on a displayed segment or triangle.
 function pick(q){let best=null,depth=-Infinity;const {n,pts,cnt}=fr,cx=view.center,R=view.right,U=view.up,F=view.forward,hw=view.w/2,hh=view.h/2,sc=view.scale;
  const P=(i,j)=>{const o=i*9+j*3,d0=pts[o]-cx[0],d1=pts[o+1]-cx[1],d2=pts[o+2]-cx[2];return [hw+(d0*R[0]+d1*R[1]+d2*R[2])*sc,hh-(d0*U[0]+d1*U[1]+d2*U[2])*sc,d0*F[0]+d1*F[1]+d2*F[2]];};
  for(let i=0;i<n;i++){const k=cnt[i];if(k!==2&&k!==3)continue;const s=[];for(let j=0;j<k;j++)s.push(P(i,j));
   let weights=null;
   if(k===2){const a=s[0],b=s[1],dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy)<=5)weights=[1-t,t];}
   else{const [a,b,c]=s,det=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(Math.abs(det)>1e-9){const u=((b[1]-c[1])*(q[0]-c[0])+(c[0]-b[0])*(q[1]-c[1]))/det,v=((c[1]-a[1])*(q[0]-c[0])+(a[0]-c[0])*(q[1]-c[1]))/det;if(u>=0&&v>=0&&u+v<=1)weights=[u,v,1-u-v];}}
   if(weights){const z=weights.reduce((a,x,j)=>a+x*s[j][2],0);if(z>depth){depth=z;best=[0,1,2].map(c=>weights.reduce((a,x,j)=>a+x*pts[i*9+j*3+c],0));}}
  }if(!best&&stats?.bitmap&&ctx){const xx=Math.floor(q[0]*canvas.width/view.w),yy=Math.floor(q[1]*canvas.height/view.h);if(xx>=0&&yy>=0&&xx<canvas.width&&yy<canvas.height){const rgb=ctx.getImageData(xx,yy,1,1).data;if(rgb[0]!==23||rgb[1]!==28||rgb[2]!==36)best=plus(view.center,plus(mul(view.right,(q[0]-view.w/2)/view.scale),mul(view.up,-(q[1]-view.h/2)/view.scale)));}}return best;
 }
 if(mode===2){doc=meta.doc;renderer=new lib.CanvasRenderer(canvas);}
 off=controls(canvas,{pick:p=>mode===3?pick(p):null,
  drag(dx,dy,pivot){userMoved=true;if(mode===2){vt.offsetX+=dx;vt.offsetY+=dy;}else if(pivot){const turn=(p,axis,a)=>rotate(p,axis,a);for(const [axis,ang] of [[view.up,-dx*.008],[view.right,-dy*.008]]){view.center=plus(pivot,turn(sub(view.center,pivot),axis,ang));view.right=norm(turn(view.right,axis,ang));view.up=norm(turn(view.up,axis,ang));view.forward=norm(turn(view.forward,axis,ang));}}else{view.center=plus(view.center,plus(mul(view.right,-dx/view.scale),mul(view.up,dy/view.scale)));}change();},
  zoom(p,f){userMoved=true;if(mode===2)vt=lib.zoomAtPoint(vt,p[0],p[1],f,1e-12,1e12);else{const old=view.scale,n=Math.max(1e-12,Math.min(1e12,old*f));const k=1/old-1/n;view.center=plus(view.center,plus(mul(view.right,(p[0]-view.w/2)*k),mul(view.up,-(p[1]-view.h/2)*k)));view.scale=n;}change();},fit});
 const graphicsChanged=()=>{if(mode===3)change();};window.addEventListener('hmp-cad-graphic-change',graphicsChanged);graphicOff=()=>window.removeEventListener('hmp-cad-graphic-change',graphicsChanged);
 if(directDwg){pauseButton=document.createElement('button');pauseButton.textContent='Pause indexing';pauseButton.hidden=!meta.indexing;pauseButton.style.cssText='position:absolute;right:8px;top:8px;z-index:4';container.append(pauseButton);pauseButton.onclick=()=>{paused=!paused;worker.postMessage({type:paused?'pause':'resume'});pauseButton.textContent=paused?'Resume indexing':'Pause indexing';info();};}if(format==='3mf')partsPanel(meta);observer=new ResizeObserver(change);observer.observe(canvas);fit();info();if(format==='gcode'&&mode===3){if(gui){try{startGui();}catch{guiFallback();}}else toolpathPanel();}
 if(format==='3mf'&&!plate){ // a package with both a model and sliced plates: a button switches to the toolpath
  let alt=null,btn=null,back=null;
  (async()=>{try{const mod=await import(new URL('mesh-3mf.mjs?v=9eaa4bb2',assets).href),inf=await mod.inspectThreeMf(file);if(closed||!inf.ok||!inf.gcodes.length)return;
   btn=document.createElement('button');btn.type='button';btn.textContent='Show G-code toolpath';btn.style.cssText='position:absolute;right:8px;top:8px;z-index:6;padding:3px 9px';
   btn.onclick=async()=>{btn.disabled=true;try{cleanup();btn.remove();btn=null;
    const toModel=async()=>{alt=null;back=await mountCad(file,container,{signal});};
    alt=await mountPlates(file,container,inf,{signal,onModel:toModel})||null;if(!alt)back=await mountCad(file,container,{signal});}catch{}};
   container.append(btn);}catch{}})();
  return ()=>{cleanup();btn?.remove();alt?.();back?.();};
 }
 return cleanup;
 }catch(e){cleanup();if(e?.name==='AbortError'||signal?.aborted)throw e?.name==='AbortError'?e:new DOMException('Cancelled','AbortError');if(format==='3mf')return mountThreeMfFallback(file,container,cadError(e,format),signal);throw cadError(e,format);}
}
registry.set('svg',mountSvg);for(const ext of ['stl','dxf','dwg','obj','off','ply','3mf','gcode','nc','ngc','gco','gc','g','tap','cnc','mpf','ncc','cam','eia','min','anc','ufp','bgcode'])registry.set(ext,mountCad);
})();
