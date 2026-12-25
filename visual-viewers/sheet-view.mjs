// Spreadsheet viewer entry point: CSV, TSV, XLSX/XLSM/XLTX, XLS/XLT, ODS/OTS/FODS all open in the same grid.
// A module worker (sheet-worker.mjs) does every file read; this side only draws.
import {mountGrid} from './sheet-grid.mjs';
import {sheetClient} from './sheet-client.mjs?v=0b675e2e';
const KIND={csv:'csv',tsv:'tsv',xlsx:'xlsx',xlsm:'xlsx',xltx:'xlsx',xltm:'xlsx',xls:'xls',xlt:'xls',ods:'ods',ots:'ods',fods:'ods'};
export const sheetExtensions=Object.keys(KIND);
export async function mountSheetFile(file,container,{signal}={}){
 signal?.throwIfAborted();
 const ext=file.name.split('.').pop().toLowerCase(),kind=KIND[ext];
 if(!kind)throw new Error('Not a spreadsheet');
 const c=sheetClient(file,kind);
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
  pictures:i=>c.pictures(i),picture:(i,k)=>c.picture(i,k),saveFile:o=>c.saveFile(o),async savePlan(){return (await import('./sheet-pictures.mjs?v=6f0f93f9')).savePlan(ext)},
  set onExtent(f){c.onExtent=f},set onRecalc(f){c.onRecalc=f},edit:msg=>c.edit(msg),exportSheet:(sh,o)=>c.exportSheet(sh,o),
 };
 const g=mountGrid(container,provider,{signal,title:file.name});
 try{await g.ready}catch(e){g.cleanup();throw e}
 container.dispatchEvent?.(new CustomEvent('hmp-sheet-ready'));
 return g.cleanup;
}
