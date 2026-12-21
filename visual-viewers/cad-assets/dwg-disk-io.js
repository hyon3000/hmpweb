
// Bridge Emscripten MEMFS directory entries to synchronous random-access files.
// OPFS SyncAccessHandle works inside dedicated workers. The native decoder still
// owns its internal Dwg_Data and decompressed section memory.
const BLOCK=1024*1024;
export function attachDiskFile(FS,path,handle){
 FS.writeFile(path,new Uint8Array(0));
 const node=FS.lookupPath(path).node,base=node.node_ops;
 node.usedBytes=handle.getSize();
 node.node_ops={...base,getattr(n){n.usedBytes=handle.getSize();return base.getattr(n);},
  setattr(n,attr){const {size,...rest}=attr;base.setattr(n,rest);if(size!==undefined){handle.truncate(size);n.usedBytes=size;}}};
 node.stream_ops={...node.stream_ops,
  read(stream,buffer,offset,length,position){return handle.read(buffer.subarray(offset,offset+length),{at:position});},
  write(stream,buffer,offset,length,position){const n=handle.write(buffer.subarray(offset,offset+length),{at:position});node.usedBytes=Math.max(node.usedBytes,position+n);return n;},
  // The bundled LibreDWG uses stdio; mmap must not silently return an empty file.
  mmap(){throw new FS.ErrnoError(52);},
  msync(){handle.flush();return 0;}
 };
}
async function copyBlob(file,write){for(let p=0;p<file.size;p+=BLOCK){const b=new Uint8Array(await file.slice(p,p+BLOCK).arrayBuffer());await write(b,p);}}
export async function createDwgIO(FS,file,cache){
 let root,dir,name,ih,oh,input,output;
 try{
  root=await navigator.storage.getDirectory();name=cache||'hmp-dwg-'+crypto.randomUUID();dir=await root.getDirectoryHandle(name,{create:true});
  input=await dir.getFileHandle('input.dwg',{create:true});output=await dir.getFileHandle('output.dxf',{create:true});
  ih=await input.createSyncAccessHandle();oh=await output.createSyncAccessHandle();
  await copyBlob(file,(b,p)=>{if(ih.write(b,{at:p})!==b.length)throw Error('Short OPFS write');});ih.flush();
  attachDiskFile(FS,'/hmp-input.dwg',ih);attachDiskFile(FS,'/hmp-output.dxf',oh);
 }catch(e){
  try{ih?.close();}catch{}try{oh?.close();}catch{}
  if(root&&name)await root.removeEntry(name,{recursive:true}).catch(()=>{});
  for(const p of ['/hmp-input.dwg','/hmp-output.dxf']){try{FS.unlink(p);}catch{}}
  // If OPFS is unavailable, retain compatibility for modest files only.
  if(file.size>128*1024*1024)throw Error('Large DWG requires OPFS synchronous access: '+e.message);
  const stream=FS.open('/hmp-input.dwg','w');
  try{await copyBlob(file,(b,p)=>FS.write(stream,b,0,b.length,p));}finally{FS.close(stream);}
  const parts=[];return {disk:false,async writeSolid(blob){parts.push(blob);},async solidResult(){return parts.length?new Blob(parts,{type:'application/x-ndjson'}):null;},async result(){const size=FS.stat('/hmp-output.dxf').size,parts=[],s=FS.open('/hmp-output.dxf','r');try{for(let p=0;p<size;p+=BLOCK){const b=new Uint8Array(Math.min(BLOCK,size-p));const n=FS.read(s,b,0,b.length,p);parts.push(new Blob([b.subarray(0,n)]));}}finally{FS.close(s);}return new Blob(parts);},async close(){}};
 }
 let handlesOpen=true,solidFile=null,solidWriter=null;
 async function writeSolid(blob){if(!solidWriter){solidFile=await dir.getFileHandle('solids.ndjson',{create:true});solidWriter=await solidFile.createWritable();}await solidWriter.write(blob);}
 async function solidResult(){if(!solidWriter)return null;await solidWriter.close();solidWriter=null;return solidFile.getFile();}
 const closeHandles=()=>{if(handlesOpen){handlesOpen=false;ih.close();oh.close();}};
 return {disk:true,name,writeSolid,solidResult,async result(){oh.flush();closeHandles();await dir.removeEntry('input.dwg').catch(()=>{});return output.getFile();},
  async close(keep=false){if(solidWriter){await solidWriter.close().catch(()=>{});solidWriter=null;}closeHandles();if(!keep)await root.removeEntry(name,{recursive:true}).catch(()=>{});}};
}
