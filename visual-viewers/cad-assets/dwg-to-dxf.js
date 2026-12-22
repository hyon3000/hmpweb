
import {LibreDwg,Dwg_Object_Type,Dwg_Error} from './libredwg/dist/libredwg-web.js';
import {sabPrimitives} from './sab-wireframe.js?v=98cf285d';
import {createDwgIO} from './dwg-disk-io.js';
self.onmessage=async({data})=>{
 let l,ptr,io,keep=false;
 try{
  const file=data instanceof Blob?data:new Blob([data]);
  const signature=new TextDecoder().decode(await file.slice(0,6).arrayBuffer());
  if(!/^(?:AC\d{4}|MC0\.0)$/.test(signature))throw Error('This file is not a DWG drawing: its header is not recognized.');
  const directory=new URL('./libredwg/wasm/',import.meta.url).href.slice(0,-1);
  l=await LibreDwg.create(directory);const native=l.wasmInstance,FS=native.FS;
  // A caller that names the File 'hmp-dwg-<uuid>.dwg' picks the OPFS scratch folder, so it can remove it if it stops this worker mid-way.
  io=await createDwgIO(FS,file,/^hmp-dwg-[0-9a-f-]{36}\.dwg$/.test(file.name||'')?file.name.slice(0,-4):undefined);
  let solidCount=0,decoded=0,approx=0,faces=0,faceTotal=0,fittedFaces=0,fittedEdges=0,maxFitTolerance=0,unknownProfileFaces=0,failed=0;const surfaceStats={};
  try{
   const result=native.dwg_read_file('/hmp-input.dwg');ptr=result.data;
   if(result.error&Dwg_Error.OUTOFMEM){native.dwg_abandon(ptr);ptr=null;throw Error('DWG native decoder exhausted WASM memory');}
   if(!ptr)throw Error('DWG decode returned no drawing');
   const types=new Set(['3DSOLID','BODY','REGION','SURFACE','EXTRUDEDSURFACE','LOFTEDSURFACE','REVOLVEDSURFACE','SWEPTSURFACE'].map(x=>Dwg_Object_Type['DWG_TYPE_'+x]).filter(x=>x!==undefined));
   const count=native.dwg_get_num_objects(ptr);
   for(let i=0;i<count;i++){
    const obj=native.dwg_get_object(ptr,i);if(!obj||!types.has(native.dwg_object_get_fixedtype(obj)))continue;
    solidCount++;
    try{
     const entity=native.dwg_object_to_entity_tio(obj);
     const size=entity&&l.dwg_dynapi_entity_data(entity,'sab_size'),address=entity&&l.dwg_dynapi_entity_data(entity,'acis_data');
     let sab=size&&address?l.dwg_copy_bytes_from_heap(address,size):null;
     if(!sab?.length)sab=l.dwg_object_get_acds_sab(obj);
     if(!sab?.length){failed++;continue;}
     const r=sabPrimitives(sab);if(!r.objects.length){failed++;continue;}decoded++;approx+=r.approx;faces+=r.faces;faceTotal+=r.faceTotal;fittedFaces+=r.fittedFaces;fittedEdges+=r.fittedEdges;maxFitTolerance=Math.max(maxFitTolerance,r.maxFitTolerance);unknownProfileFaces+=r.unknownProfileFaces||0;
     for(const [k,v] of Object.entries(r.surfaceStats)){const s=surfaceStats[k]??={total:0,meshed:0};s.total+=v.total;s.meshed+=v.meshed;s.fitted=(s.fitted||0)+(v.fitted||0);}
     for(let j=0;j<r.objects.length;j+=4096)await io.writeSolid(new Blob([JSON.stringify(r.objects.slice(j,j+4096))+'\n']));
    }catch(e){failed++;console.warn('SAB preview skipped:',e.message);}
   }
  }finally{if(ptr){l.dwg_free(ptr);ptr=null;}}
  // The legacy native API performs a second decode internally, but the first
  // Dwg_Data has already been freed. Input and output remain disk-backed.
  const error=native.dwg_write_dxf('/hmp-input.dwg','/hmp-output.dxf');
  if(error)throw Error('This DWG drawing could not be converted (version '+signature+', error '+error+'). It may be damaged or from an unsupported version.');
  const solidGeometry=await io.solidResult();const dxf=await io.result();if(!dxf.size)throw Error('Empty DXF output');
  keep=true;
  self.postMessage({dxf,cacheName:io.name,disk:io.disk,solidGeometry,solidInfo:{solidCount,decoded,approx,faces,faceTotal,fittedFaces,fittedEdges,maxFitTolerance,unknownProfileFaces,failed,surfaceStats}});
 }catch(e){self.postMessage({error:e.message||String(e)});}
 finally{if(ptr)l?.dwg_free(ptr);await io?.close(keep);}
};
