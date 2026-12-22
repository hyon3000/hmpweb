// Read one stored shape at a time, using OCCT for its exact BREP and writing bounded STL pages.
import {openZip,readZipEntry} from './fcstd-zip.mjs?v=e6a131cf';
const FACETS=4096,FALLBACK=64*1024*1024,MAX_FLOAT=3.4028234663852886e38;
export async function emitFcstd(occt,file,parts,params,dir,{inputBudget=48*1024*1024,progress=()=>{}}={}){
 if(!Array.isArray(parts)||!parts.length||parts.length>10000)throw Error('Choose 1–10,000 stored FreeCAD solids');
 const zip=await openZip(file),header=new Uint8Array(84),chunk=new Uint8Array(FACETS*50),view=new DataView(chunk.buffer);
 const chunks=[];let handle,writer,used=0,count=0,faces=0;
 const write=async b=>{if(writer)await writer.write(b);else chunks.push(b.slice())};
 try{
  if(dir){handle=await dir.getFileHandle('mesh.stl',{create:true});writer=await handle.createWritable();}
  await write(header);
  // Pass 1: coarse meshes only to learn the whole model size, so the final detail follows the model and not each tiny part
  // (a thread or knurl measured against its own box would get hundreds of thousands of needless facets).
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let pi=0;pi<parts.length;pi++){
   const part=parts[pi],m=part.matrix;if(!Array.isArray(m)||m.length!==12||!m.every(Number.isFinite)||!zip.entries.has(part.file)||!/\.(brp|brep)$/i.test(part.file))throw Error('Invalid FreeCAD part reference');
   progress('Measuring stored BREP '+(pi+1)+' / '+parts.length+': '+part.label);
   let bytes=await readZipEntry(zip,part.file,{maxBytes:inputBudget}),probe;
   try{probe=occt.ReadBrepFile(bytes,{...params,linearDeflectionType:'bounding_box_ratio',linearDeflection:.05,angularDeflection:.6});}catch{probe=null;}finally{bytes=null;}
   for(const mesh of probe?.meshes||[]){const pos=mesh.attributes?.position?.array;if(!pos)continue;for(let i=0;i+2<pos.length;i+=3){const x=pos[i],y=pos[i+1],z=pos[i+2];for(let axis=0;axis<3;axis++){const k=axis*4,v=m[k]*x+m[k+1]*y+m[k+2]*z+m[k+3];if(Number.isFinite(v)){if(v<lo[axis])lo[axis]=v;if(v>hi[axis])hi[axis]=v;}}}}
   probe=null;
  }
  const diag=Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2]);
  const mesher=Number.isFinite(diag)&&diag>0?{...params,linearDeflectionType:'absolute_value',linearDeflection:diag*params.linearDeflection*10,angularDeflection:Math.max(params.angularDeflection,.25)}:params;
  for(let pi=0;pi<parts.length;pi++){
   const part=parts[pi],m=part.matrix;if(!Array.isArray(m)||m.length!==12||!m.every(Number.isFinite)||!zip.entries.has(part.file)||!/\.(brp|brep)$/i.test(part.file))throw Error('Invalid FreeCAD part reference');
   progress('Tessellating stored BREP '+(pi+1)+' / '+parts.length+': '+part.label);
   let bytes=await readZipEntry(zip,part.file,{maxBytes:inputBudget}),result;
   try{result=occt.ReadBrepFile(bytes,mesher);}finally{bytes=null;}
   if(!result?.success||!Array.isArray(result.meshes))throw Error('OCCT could not read FreeCAD shape: '+part.label);
   let partFaces=0;
   for(const mesh of result.meshes){
    const idx=mesh.index?.array,pos=mesh.attributes?.position?.array;if(!idx||!pos||idx.length%3||pos.length%3)throw Error('Invalid FreeCAD tessellation: '+part.label);
    const n=idx.length/3;if(n&&(count+n>0xffffffff||!dir&&84+(count+n)*50>FALLBACK))throw Error('FreeCAD STL preview exceeds the current disk/mesh budget');
    let end=0;for(const f of mesh.brep_faces||[]){if(!Number.isInteger(f.first)||!Number.isInteger(f.last)||f.first!==end||f.last<f.first||f.last>=n)throw Error('Incomplete FreeCAD face tessellation: '+part.label);end=f.last+1;faces++;}
    if(end!==n||(!n&&(mesh.brep_faces?.length||pos.length)))throw Error('Incomplete FreeCAD face tessellation: '+part.label);
    partFaces+=n;
    for(let i=0;i<idx.length;i+=3){
     for(let j=0;j<3;j++){const id=idx[i+j];if(!Number.isInteger(id)||id<0||id*3+2>=pos.length)throw Error('Invalid FreeCAD vertex index');const x=pos[id*3],y=pos[id*3+1],z=pos[id*3+2];for(let axis=0;axis<3;axis++){const k=axis*4,v=m[k]*x+m[k+1]*y+m[k+2]*z+m[k+3];if(!Number.isFinite(v)||Math.abs(v)>MAX_FLOAT)throw Error('Invalid FreeCAD transformed coordinate');view.setFloat32(used*50+12+12*j+4*axis,v,true);}}
     count++;used++;if(used===FACETS){await write(chunk);used=0;}
    }
   }
   result=null;if(!partFaces)throw Error('No tessellated faces in '+part.label+'; select a solid object instead.');
  }
  if(!count)throw Error('No FreeCAD solid geometry to display');if(used)await write(chunk.subarray(0,used*50));
  new DataView(header.buffer).setUint32(80,count,true);
  if(writer){await writer.write({type:'write',position:0,data:header});await writer.close();writer=null;return {mesh:await handle.getFile(),count,faces,disk:true};}
  chunks[0]=header;return {mesh:new Blob(chunks,{type:'model/stl'}),count,faces,disk:false};
 }catch(e){await writer?.abort().catch(()=>{});throw e;}
}
