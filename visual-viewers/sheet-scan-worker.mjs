// Ctrl+F row scanner for .xlsx: a small worker that streams each sheet once (see scanSheetRows) and posts rows in bounded batches.
// It never opens the sheet index or the OPFS prefix cache, so its memory does not grow with the row count. The caller terminates it when done.
import {discoverSheets,scanSheetRows} from './office-region/xlsx-region.mjs?v=328752b0';
let queued=0,waiter=null;
const wake=()=>{if(waiter){const w=waiter;waiter=null;w()}};
const gate=async()=>{while(queued>=4)await new Promise(r=>waiter=r)};
self.onmessage=async({data:m})=>{
 if(m.t==='ack'){queued=Math.max(0,queued-1);wake();return}
 if(m.t==='stop'){queued=-1e9;wake();return}
 if(m.t!=='scan')return;
 try{
  const sheets=await discoverSheets(m.file);
  self.postMessage({t:'sheets',n:sheets.length});
  for(let si=0;si<sheets.length;si++){
   // One message = one searchable text: rows joined as  cell1 \u0001 cell2 ... \u0003  (a cell gap keeps its \u0001s, so a match never spans cells or rows),
   // plus where each row starts. The main thread then does one regex pass per message instead of allocating several strings per row.
   let batch='',starts=[],nums=[],c0=[];
   const send=()=>{if(!batch)return;const msg={t:'rows',sheet:si,text:batch,starts,nums,c0};batch='';starts=[];nums=[];c0=[];queued++;self.postMessage(msg)};
   await scanSheetRows(m.file,{sheetPart:sheets[si].sheetPart,sharedPart:sheets[si].sharedPart,gate,onRow:(r,c)=>{
    let t='',prev=0,col0=0;for(let i=0;i<c.length;i+=2){const col=c[i];if(prev)t+='\u0001'.repeat(Math.max(1,col-prev));else col0=col;prev=col;t+=c[i+1]}
    if(!t.trim())return;t=t.normalize('NFC');starts.push(batch.length);nums.push(r);c0.push(col0);batch+=t+'\u0003';if(batch.length>262144||starts.length>=500)send()}});
   send();
  }
  self.postMessage({t:'done'});
 }catch(e){self.postMessage({t:'error',error:String(e&&e.message||e)})}
};
