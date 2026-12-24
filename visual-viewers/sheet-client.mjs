// RPC client for sheet-worker.mjs, shared by the grid viewer (sheet-view.mjs) and Ctrl+F (doc-find-adapters.mjs).
// Request ids are always made here, so a caller's own read ids can never collide with open/sheet/edit/export ids
// (the grid numbers its reads itself and cancels them by that number). ext: latest known extent per sheet {rows, cols, final}.
// A worker that fails (error / undecodable message) rejects everything pending and every later call instead of leaving it waiting.
export function sheetClient(file, kind) {
 const worker=new Worker(new URL('./sheet-worker.mjs?v=e86d4739',import.meta.url),{type:'module'});
 let n=0,closed=false,dead=null,onExtent=null,onRecalc=null;const pending=new Map(),exp=new Map(),alias=new Map(),ext=new Map();
 const fail=(e)=>{for(const [,p] of pending)p.reject(e);pending.clear();alias.clear()};
 const die=(e)=>{dead=e;fail(e)};
 worker.onmessage=({data:m})=>{
  if(m.t==='extent'){const e=ext.get(m.sheet)||{rows:0,cols:0,final:false};if(m.rows)e.rows=Math.max(e.rows,m.rows);if(m.cols)e.cols=Math.max(e.cols,m.cols);if(m.final)e.final=true;ext.set(m.sheet,e);onExtent?.(m);return}
  if(m.t==='recalc'){onRecalc?.();return}
  if(m.t==='progress'){exp.get(m.id)?.onProgress?.(m.pct);return}
  if(m.t==='chunk'){const cb=exp.get(m.id);if(!cb)return;Promise.resolve().then(()=>cb.onChunk(new Uint8Array(m.data))).then(()=>worker.postMessage({t:'ack'}),e=>{const p=pending.get(m.id);if(p){pending.delete(m.id);p.reject(e)}worker.postMessage({t:'cancel',target:m.id})});return}
  const p=pending.get(m.id);if(!p)return;pending.delete(m.id);if(p.alias!==undefined&&alias.get(p.alias)===m.id)alias.delete(p.alias);
  if(m.error)p.reject(Object.assign(new Error(m.error),{detail:m.detail,limit:m.limit}));else if(m.aborted)p.reject(Object.assign(new Error('cancelled'),{aborted:true}));else p.resolve(m.result);
 };
 worker.onerror=e=>die(new Error(e.message||'Sheet reader failed'));
 worker.onmessageerror=()=>die(new Error('Sheet reader failed'));
 const call=(msg,as)=>new Promise((resolve,reject)=>{if(closed){reject(Object.assign(new Error('closed'),{aborted:true}));return}if(dead){reject(dead);return}const id=++n;pending.set(id,{resolve,reject,alias:as});if(as!==undefined)alias.set(as,id);worker.postMessage({...msg,id})});
 return {ext,open:()=>call({t:'open',kind,file}),sheet:i=>call({t:'sheet',index:i}),
  // id: the caller's own number for this read, used by cancel(id)
  read:(sheet,r1,r2,c1,c2,id)=>call({t:'read',sheet,r1,r2,c1,c2},id),
  cancel:as=>{const id=alias.get(as);if(id===undefined)return;alias.delete(as);worker.postMessage({t:'cancel',target:id});const p=pending.get(id);if(p){pending.delete(id);p.reject(Object.assign(new Error('cancelled'),{aborted:true}))}},
  set onExtent(f){onExtent=f},set onRecalc(f){onRecalc=f},edit:msg=>call({t:'edit',...msg}),
  exportSheet(sheet,{format,bom,onChunk,onProgress}){const id=n+1;exp.set(id,{onChunk,onProgress});return call({t:'export',sheet,format,bom}).finally(()=>exp.delete(id))},
  // Save As in the file's own kind of format (an .xls / .csv is saved as .xlsx) with pictures; resolves {bytes, ext, note}
  saveFile({pictures=[],edits=null,onChunk,onProgress}={}){const id=n+1;exp.set(id,{onChunk,onProgress});return call({t:'save',pictures,edits}).finally(()=>exp.delete(id))},
  pictures:sheet=>call({t:'pics',sheet}),picture:(sheet,index)=>call({t:'pic',sheet,index}),
  close(){if(closed)return;closed=true;fail(Object.assign(new Error('closed'),{aborted:true}));try{worker.postMessage({t:'close'})}catch{}setTimeout(()=>worker.terminate(),1500)}};
}
