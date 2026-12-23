/* On-demand unmodified occt-import-js 0.0.23 (LGPL-2.1).
 * https://github.com/kovacsv/occt-import-js/tree/0.0.23
 * Install the pinned dist JS/WASM in ./occt/ for offline use. Existing pinned CDN fallback.
 * OCCT importer itself is in-memory. STL emission is now bounded/disk-backed. */
'use strict';
const runtime='https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';
const methods={step:'ReadStepFile',stp:'ReadStepFile',iges:'ReadIgesFile',igs:'ReadIgesFile',brep:'ReadBrepFile'};
const FACETS=4096,MAX_FALLBACK=64*1024*1024;
// Relative sag and angular deflection in radians. Preserve trimmed topology via OCCT,
// never approximate a B-rep by merely triangulating its edge vertices.
const defaults={linearUnit:'millimeter',linearDeflectionType:'bounding_box_ratio',linearDeflection:0.0001,angularDeflection:0.1};
async function openKernel(){let base=new URL('./occt/',self.location.href).href;try{importScripts(base+'occt-import-js.js');return await occtimportjs({locateFile:n=>base+n});}catch{base=runtime;importScripts(base+'occt-import-js.js');return occtimportjs({locateFile:n=>base+n});}}
async function emitMesh(result,dir){
 if(!result?.success||!Array.isArray(result.meshes))throw Error('Open CASCADE could not parse this drawing.');
 let count=0,faces=0,skipped=0;for(const m of result.meshes){const idx=m.index?.array,pos=m.attributes?.position?.array;if(!idx||!pos||idx.length%3||pos.length%3)throw Error('Invalid OCCT mesh.');const n=idx.length/3;let end=0;for(const f of m.brep_faces||[]){if(!Number.isInteger(f.first)||!Number.isInteger(f.last)||f.first!==end||f.last<f.first-1||f.last>=n)throw Error('OCCT returned an invalid face triangulation.');if(f.last<f.first)skipped++;else faces++;end=f.last+1;}if(n&&end!==n)throw Error('OCCT face ranges do not cover every triangle.');count+=n;if(!Number.isSafeInteger(count)||count>0xffffffff)throw Error('Mesh exceeds the binary STL 32-bit facet count.');}
 if(count<1)throw Error('This drawing contains no tessellated surfaces to display.');const note=skipped?`${skipped} of ${skipped+faces} surfaces could not be meshed and are left out.`:undefined;const size=84+count*50;if(!dir&&size>MAX_FALLBACK)throw Error('OPFS is required for this tessellated mesh.');
 const header=new Uint8Array(84);new DataView(header.buffer).setUint32(80,count,true);const coloured=result.meshes.some(m=>m.color||(m.brep_faces||[]).some(f=>f.color));if(coloured)header.set(new TextEncoder().encode('HMPSTLCOLOR1'));const chunks=[];let writer,handle,offset=0,part=new Uint8Array(FACETS*50),view=new DataView(part.buffer),used=0;
 const write=async b=>{if(writer)await writer.write(b);else chunks.push(b.slice())};
 try{if(dir){handle=await dir.getFileHandle('mesh.stl',{create:true});writer=await handle.createWritable();}await write(header);for(const m of result.meshes){const idx=m.index.array,pos=m.attributes.position.array,bf=m.brep_faces||[];let fi=0;for(let i=0;i<idx.length;i+=3){while(fi<bf.length-1&&i/3>bf[fi].last)fi++;const c=(bf[fi]&&bf[fi].color)||m.color;view.setUint16(used*50+48,coloured&&c?(0x8000|Math.round(c[0]*31)<<10|Math.round(c[1]*31)<<5|Math.round(c[2]*31)):0,true);for(let vertex=0;vertex<3;vertex++){const id=idx[i+vertex];if(!Number.isInteger(id)||id<0||id*3+2>=pos.length)throw Error('OCCT returned an invalid vertex index.');for(let axis=0;axis<3;axis++){const x=pos[id*3+axis];if(!Number.isFinite(x)||Math.abs(x)>3.4028234663852886e38)throw Error('The drawing contains invalid coordinates.');view.setFloat32(used*50+12+12*vertex+4*axis,x,true);}}used++;offset++;if(used===FACETS){await write(part);used=0;}if(offset%65536===0)self.postMessage({progress:`Writing tessellated geometry: ${offset.toLocaleString()} / ${count.toLocaleString()} facets`});}}
 if(used)await write(part.subarray(0,used*50));if(writer){await writer.close();writer=null;return {mesh:await handle.getFile(),count,faces,skipped,note,disk:true};}return {mesh:new Blob(chunks,{type:'model/stl'}),count,faces,skipped,note,disk:false};
 }catch(e){await writer?.abort().catch(()=>{});throw e;}
}
// The optional local HMP OCCT build exports a path reader and WORKERFS. It
// avoids materializing the encoded file in either JS or a WASM byte vector.
// Stock importer remains compatible, but must have enough RAM for both copies
// and OCCT's B-rep; never try a terabyte allocation as a fallback.
function legacyBudget(){const gib=Number(self.navigator?.deviceMemory)||1;return Math.floor(Math.min(256,Math.max(48,gib*1024/12))*1024*1024);}
// A planar or trimmed surface can come back with no triangles at one tolerance and mesh fine at
// another (and the result differs between JS engines). Keep the default mesh, and for every empty
// surface borrow that surface's triangles from a run at another tolerance. Whatever stays empty is
// left out and reported, never fatal.
const RETRY=[[0.0001,0.35],[0.00005,0.35],[0.0002,0.5],[0.0003,0.2],[0.001,0.8],[0.00003,0.05],[0.01,0.5]];
function emptyFaces(r){let e=0;if(!r?.success||!Array.isArray(r.meshes))return Infinity;for(const m of r.meshes)for(const f of m.brep_faces||[])if(f.last<f.first)e++;return e;}
function fillFaces(base,donor){
 if(!donor?.success||donor.meshes.length!==base.meshes.length)return base;
 const meshes=base.meshes.map((m,k)=>{const d=donor.meshes[k],bf=m.brep_faces||[],df=d.brep_faces||[];if(bf.length!==df.length)return m;
  const need=bf.map((f,i)=>f.last<f.first&&df[i].last>=df[i].first);if(!need.some(Boolean))return m;
  const pos=Array.from(m.attributes.position.array),nor=m.attributes.normal?Array.from(m.attributes.normal.array):null,dp=d.attributes.position.array,dn=d.attributes.normal?.array,remap=new Map(),idx=[],faces=[];
  const vert=id=>{let v=remap.get(id);if(v===undefined){v=pos.length/3;remap.set(id,v);pos.push(dp[id*3],dp[id*3+1],dp[id*3+2]);if(nor)nor.push(dn?dn[id*3]:0,dn?dn[id*3+1]:0,dn?dn[id*3+2]:1);}return v;};
  bf.forEach((f,i)=>{const first=idx.length/3;if(need[i]){for(let t=df[i].first*3;t<=df[i].last*3+2;t++)idx.push(vert(d.index.array[t]));}else for(let t=f.first*3;t<=f.last*3+2;t++)idx.push(m.index.array[t]);faces.push({first,last:idx.length/3-1,color:need[i]?df[i].color:f.color});});
  const out={...m,index:{array:Uint32Array.from(idx)},attributes:{...m.attributes,position:{array:Float32Array.from(pos)}},brep_faces:faces};if(nor)out.attributes.normal={array:Float32Array.from(nor)};return out;});
 return {...base,meshes};}
function readBest(occt,method,bytes,params){let best=occt[method](bytes,params);
 for(const [lin,ang] of RETRY){if(!emptyFaces(best))break;let r;try{r=occt[method](bytes,{...params,linearDeflectionType:'bounding_box_ratio',linearDeflection:lin,angularDeflection:ang});}catch{continue;}best=best?.success?fillFaces(best,r):r;}
 return best;}
async function importExchange(occt,file,extension,params,dir){
 const step=extension==='step'||extension==='stp';
 if(step&&typeof occt.HmpReadStepPath==='function'&&occt.FS&&(occt.WORKERFS||occt.FS.filesystems?.WORKERFS)&&dir){
  const fs=occt.FS,where='/hmp-step-input';let mounted=false,handle,access,count=0,at=84;
  try{fs.mkdir(where);fs.mount(occt.WORKERFS||fs.filesystems.WORKERFS,{blobs:[{name:'input.step',data:file}]},where);mounted=true;
   handle=await dir.getFileHandle('mesh.stl',{create:true});access=await handle.createSyncAccessHandle();access.truncate(0);
   const header=new Uint8Array(84);if(access.write(header,{at:0})!==84)throw Error('Short STL header write');
   const sink=b=>{if(!(b instanceof Uint8Array)||!b.length||b.length%50||b.length>FACETS*50)throw Error('Invalid native mesh page');const n=b.length/50;if(count+n>0xffffffff)throw Error('Mesh exceeds binary STL facet count');if(access.write(b,{at})!==b.length)throw Error('Short native STL write');at+=b.length;count+=n;};
   const result=occt.HmpReadStepPath(where+'/input.step',params.linearDeflection,params.angularDeflection,sink);
   if(!result?.success||!count||result.count!==count||!Number.isSafeInteger(result.faces)||result.faces<1)throw Error(result?.error||'OCCT path reader returned incomplete geometry');
   new DataView(header.buffer).setUint32(80,count,true);if(access.write(header,{at:0})!==84)throw Error('Short final STL header write');access.truncate(at);access.flush();access.close();access=null;
   return {mesh:await handle.getFile(),count,faces:result.faces,disk:true,inputMode:'workerfs'};
  }catch(e){try{access?.close();}catch{}try{await dir.removeEntry('mesh.stl');}catch{}throw e;}
  finally{if(mounted)fs.unmount(where);try{fs.rmdir(where);}catch{}}
 }
 if(file.size>legacyBudget())throw Error(`Stock OCCT needs complete input and B-rep in memory. This ${file.size.toLocaleString()}-byte file exceeds the current legacy input budget (${legacyBudget().toLocaleString()} bytes). Install the local HMP path-reader WASM build with OPFS. No geometry was silently omitted.`);
 let bytes=new Uint8Array(await file.arrayBuffer());let result;try{result=readBest(occt,methods[extension],bytes,params);}finally{bytes=null;}
 return {...await emitMesh(result,dir),inputMode:'legacy-buffer'};
}

self.onmessage=async({data:{file,extension,dir,quality,parts}})=>{try{
 if(extension!=='fcstd'&&!Object.hasOwn(methods,extension))throw Error('Unknown CAD exchange format.');
 const params={...defaults};if(Number.isFinite(quality?.linearDeflection)&&quality.linearDeflection>0&&quality.linearDeflection<=.01)params.linearDeflection=quality.linearDeflection;if(Number.isFinite(quality?.angularDeflection)&&quality.angularDeflection>0&&quality.angularDeflection<=.5)params.angularDeflection=quality.angularDeflection;
 self.postMessage({progress:'Loading Open CASCADE B-rep importer…'});const occt=await openKernel();self.postMessage({progress:'Restoring B-rep topology and tessellating trimmed surfaces…'});const output=extension==='fcstd'?await (await import('./fcstd-mesh.mjs?v=1ff4d0db')).emitFcstd(occt,file,parts,params,dir,{inputBudget:legacyBudget(),progress:progress=>self.postMessage({progress})}):await importExchange(occt,file,extension,params,dir);self.postMessage(output);
 }catch(e){self.postMessage({error:e.message||String(e)});}};
