// A single tiered store per document worker, shared by all disk indexes.
const bindings=new WeakMap();
export function bindDocumentStore(file,store,budget){if(store)bindings.set(file,{store,budget,next:0});}
export function documentStore(file){return bindings.get(file);}
export async function temporaryFile(file,prefix){const x=documentStore(file);if(!x||x.budget<65536)return null;const name=`${prefix}-${++x.next}.bin`;try{const disk=await x.store.open(name);return {disk,name,budget:x.budget,async remove(){try{disk.close()}finally{await x.store.remove(name)}}};}catch{return null;}}
