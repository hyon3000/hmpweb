import {HOT_BLOCK} from './hotloops.mjs';
// RFC 4180-style byte scanner. Retain only the requested rectangle and a
// bounded sparse row-offset index. Supports CR/LF/CRLF, UTF-8 BOM and quotes.
const CHUNK=1024*1024, MAX_CHECKPOINTS=8192, MAX_CELL_BYTES=4096;
export class DelimitedRegion {
 constructor(file,{delimiter=',',diskIndex=null,blockPool=null}={}){this.file=file;this.sep=delimiter.charCodeAt(0);this.index=[{row:1,offset:0}];this.stride=1024;this.totalRows=null;this.diskIndex=diskIndex;this.blockPool=blockPool;}
 remember(row,offset){if(this.diskIndex){try{this.diskIndex.remember(row,offset)}catch{this.diskIndex=null}}if((row-1)%this.stride||row<=this.index.at(-1).row)return;this.index.push({row,offset});if(this.index.length>MAX_CHECKPOINTS){this.stride*=2;this.index=this.index.filter(x=>(x.row-1)%this.stride===0);}}
 async read({row=1,col=1,rows=40,cols=12,signal,onProgress}={}){
  for(const v of [row,col,rows,cols])if(!Number.isSafeInteger(v)||v<1)throw new RangeError('Invalid region');
  if(rows>200||cols>80||!Number.isSafeInteger(row+rows)||!Number.isSafeInteger(col+cols))throw new RangeError('Region too large');
  signal?.throwIfAborted();let start=this.index[0];if(this.diskIndex){try{start=this.diskIndex.find(row)}catch{this.diskIndex=null}}else{let a=0,b=this.index.length-1;while(a<b){const m=Math.ceil((a+b)/2);if(this.index[m].row<=row)a=m;else b=m-1;}start=this.index[a];}
  let r=start.row,c=1,off=start.offset,state=0,skipLF=false,record=false,clipped=false,fieldLen=0,physicalBytesRead=0,totalVisibleBytes=0;
  const out=[], bytes=new Uint8Array(MAX_CELL_BYTES),decoder=new TextDecoder('utf-8');let current=[];
  const visible=()=>r>=row&&r<row+rows&&c>=col&&c<col+cols;
  const add=b=>{record=true;if(visible()){if(fieldLen<bytes.length&&totalVisibleBytes<2*1024*1024){bytes[fieldLen++]=b;totalVisibleBytes++;}else clipped=true;}};
  const cell=()=>{if(visible())current.push(decoder.decode(bytes.subarray(0,fieldLen))+(clipped?'…':''));fieldLen=0;clipped=false;c++;};
  const endRow=()=>{cell();if(r>=row&&r<row+rows)out.push(current);current=[];r++;c=1;state=0;record=false;};
  // UTF-8 BOM only at the start of the file.
  if(off===0&&this.file.size>=3){const bom=new Uint8Array(await this.file.slice(0,3).arrayBuffer());physicalBytesRead+=bom.length;if(bom[0]===239&&bom[1]===187&&bom[2]===191)off=3;}
  // Distant sequential scans use at most two independent 256 KiB WASM jobs.
  // Their masks are consumed in file order, so quote/CRLF state crosses blocks correctly.
  while(off<this.file.size){
   signal?.throwIfAborted();const parallel=this.blockPool&&row-r>4096;
   const count=Math.min(this.file.size-off,parallel?this.blockPool.capacity:(r>=row?65536:this.blockPool?HOT_BLOCK:CHUNK));
   const batch=this.blockPool?await this.blockPool.batch(this.file,off,count,this.sep,{signal,parallel:!!parallel}):[{b:new Uint8Array(await this.file.slice(off,off+count).arrayBuffer()),mask:null}];
   signal?.throwIfAborted();physicalBytesRead+=batch.reduce((sum,x)=>sum+x.b.length,0);
   for(const {b:chunk,mask} of batch){
   for(let i=0;i<chunk.length;i++){
    const b=chunk[i], pos=off+i;
    if(skipLF){skipLF=false;if(b===10){this.remember(r,pos+1);continue;}this.remember(r,pos);}
    if(r>=row+rows)return {row,col,values:out,totalRows:this.totalRows,bytesRead:pos-start.offset,physicalBytesRead};
    if(mask&&!(mask[i>>>5]&(1<<(i&31)))){
     // Skip ordinary byte runs, retaining bytes only for the visible cell.
     let j=i+1;while(j<chunk.length){const m=mask[j>>>5]&(-1<<(j&31));if(m){j=(j&~31)+(31-Math.clz32(m&-m));break;}j=(j&~31)+32;}j=Math.min(j,chunk.length);
     if(state===3)throw new Error(`Unexpected data after closing quote at row ${r}, column ${c}`);
     if(state===0)state=1;record=true;
     if(visible()){const n=Math.min(j-i,bytes.length-fieldLen,2*1024*1024-totalVisibleBytes);bytes.set(chunk.subarray(i,i+n),fieldLen);fieldLen+=n;totalVisibleBytes+=n;if(n<j-i)clipped=true;}
     i=j-1;continue;
    }
    if(state===2){if(b===34)state=3;else add(b);continue;}
    if(state===3){if(b===34){add(b);state=2;continue;}if(b!==this.sep&&b!==10&&b!==13)throw new Error(`Unexpected data after closing quote at row ${r}, column ${c}`);}
    if(b===this.sep){cell();state=0;record=true;continue;}
    if(b===10||b===13){endRow();if(b===13)skipLF=true;else this.remember(r,pos+1);continue;}
    if(state===0&&b===34){state=2;record=true;continue;}
    if(b===34)throw new Error(`Unexpected quote at row ${r}, column ${c}`);
    state=1;add(b);
   }
   off+=chunk.length;
   }
   onProgress?.({offset:off,size:this.file.size});
  }
  if(state===2)throw new Error(`Unclosed quote at row ${r}, column ${c}`);
  if(record)endRow();this.totalRows=r-1;return {row,col,values:out,totalRows:this.totalRows,bytesRead:off-start.offset,physicalBytesRead};
 }
}
export async function mountDelimitedRegion(file,container,{signal}={}){
 const reader=createDelimitedSession(file);
 const root=document.createElement('section');root.style.cssText='height:100%;width:100%;display:flex;flex-direction:column;overflow:hidden;background:white;color:#222;font:13px system-ui';
 const bar=document.createElement('div');bar.style.cssText='display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px';
 const status=document.createElement('span');status.setAttribute('role','status');
 const grid=document.createElement('div');grid.style.cssText='flex:1;overflow:auto;min-height:0';
 const input=(label)=>{const l=document.createElement('label');l.textContent=label+' ';const i=document.createElement('input');i.type='number';i.min='1';i.value='1';i.style.width='110px';l.append(i);bar.append(l);return i;};
 const row=input('Row'),col=input('Column');let controller=null,closed=false,seq=0;
 function button(text,action){const b=document.createElement('button');b.textContent=text;b.onclick=action;bar.append(b);}
 button('Go',()=>draw());button('Previous rows',()=>{row.value=Math.max(1,Number(row.value)-40);draw()});button('Next rows',()=>{row.value=Number(row.value)+40;draw()});button('Previous columns',()=>{col.value=Math.max(1,Number(col.value)-12);draw()});button('Next columns',()=>{col.value=Number(col.value)+12;draw()});
 bar.append(status);root.append(bar,grid);container.append(root);
 const draw=async()=>{if(closed)return;controller?.abort();controller=new AbortController();const my=++seq;const r=Number(row.value),c=Number(col.value);status.textContent='Reading…';try{
  const result=await reader.read({row:r,col:c,signal:controller.signal,onProgress:p=>{if(my===seq)status.textContent=`Scanning ${(p.offset/1048576).toFixed(1)} / ${(p.size/1048576).toFixed(1)} MiB`;}});
  if(closed||my!==seq)return;const table=document.createElement('table');table.style.cssText='border-collapse:collapse;white-space:pre-wrap;table-layout:fixed';
  const tr=document.createElement('tr');const td=(parent,tag,text)=>{const e=document.createElement(tag);e.textContent=text;e.style.cssText='border:1px solid #ccc;padding:4px;min-width:100px;max-width:240px;overflow-wrap:anywhere';parent.append(e);};
  td(tr,'th','#');for(let i=0;i<12;i++)td(tr,'th',String(c+i));table.append(tr);
  result.values.forEach((v,i)=>{const t=document.createElement('tr');td(t,'th',String(r+i));for(let j=0;j<12;j++)td(t,'td',v[j]??'');table.append(t);});grid.replaceChildren(table);status.textContent=`Rows ${r}–${r+result.values.length-1} · ${result.totalRows??'unknown'} total · UTF-8 area preview`;
 }catch(e){if(my===seq&&!closed&&e.name!=='AbortError')status.textContent=e.message;}};
 const cleanup=()=>{closed=true;controller?.abort();reader.close();signal?.removeEventListener('abort',cleanup);root.remove();};signal?.addEventListener('abort',cleanup,{once:true});if(signal?.aborted){cleanup();signal.throwIfAborted();}await draw();return cleanup;
}

function createDelimitedSession(file){
 const worker=new Worker(new URL('./delimited-worker.mjs?v=221',import.meta.url),{type:'module'});
 let id=0, pending=null,closed=false;
 worker.postMessage({type:'open',file});
 worker.onmessage=({data:m})=>{if(!pending||m.id!==pending.id)return;if(m.type==='progress'){pending.progress?.(m.progress);return;}const p=pending;pending=null;p.signal?.removeEventListener('abort',p.abort);if(m.error)p.reject(new Error(m.error));else p.resolve(m.result)};
 worker.onerror=e=>{if(pending){const p=pending;pending=null;p.signal?.removeEventListener('abort',p.abort);p.reject(new Error(e.message||'CSV worker error'));}};
 return {read({signal,onProgress,...args}){if(closed)return Promise.reject(new Error('CSV worker closed'));signal?.throwIfAborted();return new Promise((resolve,reject)=>{if(pending)pending.abort();const n=++id;const abort=()=>{worker.postMessage({type:'cancel',id:n});signal?.removeEventListener('abort',abort);if(pending?.id===n)pending=null;reject(new DOMException('Aborted','AbortError'))};pending={id:n,resolve,reject,progress:onProgress,signal,abort};signal?.addEventListener('abort',abort,{once:true});worker.postMessage({type:'read',id:n,args});});},close(){if(closed)return;closed=true;pending?.abort();worker.postMessage({type:'close'});setTimeout(()=>worker.terminate(),2000);}};
}
