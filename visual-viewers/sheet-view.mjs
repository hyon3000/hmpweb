// Spreadsheet viewer entry point: CSV, TSV, XLSX/XLSM/XLTX, XLS/XLT, ODS/OTS/FODS all open in the same grid.
// A module worker (sheet-worker.mjs) does every file read; this side only draws.
import {mountGrid} from './sheet-grid.mjs';
const KIND={csv:'csv',tsv:'tsv',xlsx:'xlsx',xlsm:'xlsx',xltx:'xlsx',xltm:'xlsx',xls:'xls',xlt:'xls',ods:'ods',ots:'ods',fods:'ods'};
export const sheetExtensions=Object.keys(KIND);
function client(file,kind){
 const worker=new Worker(new URL('./sheet-worker.mjs',import.meta.url),{type:'module'});
 let n=0,closed=false,onExtent=null,onRecalc=null;const pending=new Map(),exp=new Map();
 const fail=(e)=>{for(const [,p] of pending)p.reject(e);pending.clear()};
 worker.onmessage=({data:m})=>{
  if(m.t==='extent'){onExtent?.(m);return}
  if(m.t==='recalc'){onRecalc?.();return}
  if(m.t==='progress'){exp.get(m.id)?.onProgress?.(m.pct);return}
  if(m.t==='chunk'){const cb=exp.get(m.id);if(!cb)return;Promise.resolve().then(()=>cb.onChunk(new Uint8Array(m.data))).then(()=>worker.postMessage({t:'ack'}),e=>{const p=pending.get(m.id);if(p){pending.delete(m.id);p.reject(e)}worker.postMessage({t:'cancel',target:m.id})});return}
  const p=pending.get(m.id);if(!p)return;pending.delete(m.id);
  if(m.error)p.reject(Object.assign(new Error(m.error),{detail:m.detail,limit:m.limit}));else if(m.aborted)p.reject(Object.assign(new Error('cancelled'),{aborted:true}));else p.resolve(m.result);
 };
 worker.onerror=e=>fail(new Error(e.message||'Sheet reader failed'));
 worker.onmessageerror=()=>fail(new Error('Sheet reader failed'));
 const call=(msg,id=++n)=>new Promise((resolve,reject)=>{if(closed){reject(Object.assign(new Error('closed'),{aborted:true}));return}pending.set(id,{resolve,reject});worker.postMessage({...msg,id})});
 return {open:()=>call({t:'open',kind,file}),sheet:i=>call({t:'sheet',index:i}),
  read:(sheet,r1,r2,c1,c2,id)=>call({t:'read',sheet,r1,r2,c1,c2},id),cancel:id=>{worker.postMessage({t:'cancel',target:id});const p=pending.get(id);if(p){pending.delete(id);p.reject(Object.assign(new Error('cancelled'),{aborted:true}))}},
  set onExtent(f){onExtent=f},set onRecalc(f){onRecalc=f},edit:msg=>call({t:'edit',...msg}),
  exportSheet(sheet,{format,bom,onChunk,onProgress}){const id=++n;exp.set(id,{onChunk,onProgress});return call({t:'export',sheet,format,bom},id).finally(()=>exp.delete(id))},close(){if(closed)return;closed=true;fail(Object.assign(new Error('closed'),{aborted:true}));try{worker.postMessage({t:'close'})}catch{}setTimeout(()=>worker.terminate(),1500)}};
}
export async function mountSheetFile(file,container,{signal}={}){
 signal?.throwIfAborted();
 const ext=file.name.split('.').pop().toLowerCase(),kind=KIND[ext];
 if(!kind)throw new Error('Not a spreadsheet');
 const c=client(file,kind);
 let opened;
 try{opened=await c.open()}catch(e){c.close();throw e}
 signal?.throwIfAborted();
 const csv=kind==='csv'||kind==='tsv';
 let styles=opened.styles||[0];
 const sheetNames=opened.sheets;
 const provider={
  sheets:sheetNames,styles,csv,empty:csv&&!file.size,counting:csv?'Counting rows…':'Reading sheet…',
  maxRows:csv?100000000:kind==='xls'?65536:1048576,maxCols:csv?30000:kind==='xls'?256:16384,
  async openSheet(i){const m=await c.sheet(i);return m},
  read:(sheet,r1,r2,c1,c2,id)=>c.read(sheet,r1,r2,c1,c2,id),cancel:id=>c.cancel(id),close:()=>c.close(),
  set onExtent(f){c.onExtent=f},set onRecalc(f){c.onRecalc=f},edit:msg=>c.edit(msg),exportSheet:(sh,o)=>c.exportSheet(sh,o),
 };
 const g=mountGrid(container,provider,{signal,title:file.name});
 try{await g.ready}catch(e){g.cleanup();throw e}
 container.dispatchEvent?.(new CustomEvent('hmp-sheet-ready'));
 return g.cleanup;
}
