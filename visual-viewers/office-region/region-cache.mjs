// Session-local OPFS cache. No raw source or offscreen PDF retained in JS memory.
// Exact request keys only: no guesses based on filename or modification time.
const MAX_BYTES=32*1024*1024, MAX_ENTRIES=32, MAX_TILE=8*1024*1024;
const FIELDS=['x','y','w','h','scale','colWidth','rowHeight','slide','section','first','last'];
export function viewportKey(v){
 const values=FIELDS.map(k=>v[k]??null);
 if(values.some(n=>n!==null&&!Number.isFinite(n)))throw new Error('Invalid viewport key');
 return JSON.stringify(values);
}
export function createRegionCache({storage=globalThis.navigator?.storage,uuid=()=>globalThis.crypto.randomUUID(),maxBytes=MAX_BYTES,maxEntries=MAX_ENTRIES}={}){
 let dir=null,parent=null,name=null,disabled=false,closed=false,clock=0,bytes=0,tail=Promise.resolve();
 const index=new Map();
 function queue(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p}
 async function ensure(){
  if(disabled||closed)return false;
  if(dir)return true;
  if(!storage?.getDirectory){disabled=true;return false}
  try{
   parent=await (await storage.getDirectory()).getDirectoryHandle('hmp-region-cache-v2',{create:true});
   name=uuid();dir=await parent.getDirectoryHandle(name,{create:true});return true;
  }catch{disabled=true;return false}
 }
 async function remove(k){
  const e=index.get(k);if(!e)return;
  try{await dir.removeEntry(e.name)}catch(e){if(e?.name!=='NotFoundError')throw e}
  index.delete(k);bytes-=e.size;
 }
 return {
  get(key){return queue(async()=>{
   if(closed||disabled)return null;
   const e=index.get(key);if(!e)return null;
   try{
    const pdf=await (await dir.getFileHandle(e.name)).getFile();
    if(pdf.size!==e.size)throw new Error('Cache size changed');
    index.delete(key);index.set(key,e);
    return {type:'tile',pdf:pdf.slice(0,pdf.size,'application/pdf'),region:e.region,details:e.details,cacheHit:true};
   }catch{try{await remove(key)}catch{disabled=true}return null}
  })},
  put(key,result){return queue(async()=>{
   if(closed||disabled||!(result.pdf instanceof Blob)||result.pdf.size>Math.min(MAX_TILE,maxBytes)||maxEntries<1)return false;
   if(!await ensure()||closed)return false;
   let fileName=null,writer=null;
   try{
    if(index.has(key))await remove(key);
    while(index.size>=maxEntries||bytes+result.pdf.size>maxBytes){
     await remove(index.keys().next().value);
    }
    fileName=`${++clock}.pdf`;
    const h=await dir.getFileHandle(fileName,{create:true});writer=await h.createWritable();
    await writer.write(result.pdf);await writer.close();writer=null;
    const entry={name:fileName,size:result.pdf.size,region:result.region,details:result.details};
    index.set(key,entry);bytes+=entry.size;return true;
   }catch{
    try{await writer?.abort()}catch{}
    if(fileName)try{await dir.removeEntry(fileName)}catch{}
    disabled=true;return false;
   }
  })},
  stats(){return {entries:index.size,bytes,disabled}},
  close(){closed=true;return queue(async()=>{
   index.clear();bytes=0;
   if(parent&&name)try{await parent.removeEntry(name,{recursive:true})}catch{}
   dir=parent=null;
  })}
 }
}
