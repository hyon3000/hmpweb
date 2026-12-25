// Pictures in spreadsheets: Save As with pictures (all sheet formats) and reading the pictures a file already holds.
//   savePlan(ext)             -> {ext, note, mode}  which file type a sheet is saved as when it holds pictures, and what to tell the user first
//   saveSheetFile(opts)       -> {bytes, ext, note} writes the saved workbook through opts.write (Blob | Uint8Array parts, awaited in order)
//   readSheetPictures(file, ext, sheetIndex) -> pictures already in the file (cell, offset and size in pt)
// Picture = {image:{bytes,mime:'image/png'|'image/jpeg',pxWidth,pxHeight,name}, width, height (pt), at:{kind:'cell',sheet,row,col,dx,dy}}  (row/col 0-based, dx/dy pt inside the cell)
import {ZipPkg,MemPkg,patchXlsx,buildXlsx,builtSheetParts,readXlsxPictures,SaveLimit} from './sheet-save-xlsx.mjs?v=d10b1a04';
import {patchOds,openFlat,readOdsPictures} from './sheet-save-ods.mjs?v=977a3e2b';
import {discoverSheets} from './office-region/xlsx-region.mjs?v=328752b0';

const NOTE_XLS="Pictures can't be added to old .xls files, so this copy is saved as .xlsx.";
const NOTE_CSV="A CSV file can't hold pictures, so this copy is saved as an Excel workbook (.xlsx).";
const SAME={xlsx:'xlsx',xlsm:'xlsm',xltx:'xltx',xltm:'xltm',ods:'ods',ots:'ots',fods:'fods'};
export function savePlan(ext){
 ext=String(ext||'').toLowerCase();
 if(SAME[ext])return {ext,note:null,mode:/^xl/.test(ext)?'xlsx':ext==='fods'?'fods':'ods'};
 if(ext==='xls'||ext==='xlt')return {ext:'xlsx',note:NOTE_XLS,mode:'build'};
 if(ext==='csv'||ext==='tsv')return {ext:'xlsx',note:NOTE_CSV,mode:'build'};
 return {ext:'xlsx',note:null,mode:'build'};
}
export function checkPictures(pictures){
 for(const p of pictures||[]){
  const m=p?.image?.mime;
  if(!(p.image.bytes instanceof Uint8Array)||(m!=='image/png'&&m!=='image/jpeg'))throw new Error('Only PNG and JPEG pictures can be added.');
  const c=p.crop;if(c&&!(['l','t','r','b'].every(k=>c[k]>=0&&c[k]<1)&&c.l+c.r<=0.951&&c.t+c.b<=0.951))throw new Error('This crop is not valid.');
  if(!(p.width>0&&p.height>0)||p.at?.kind!=='cell'||!(p.at.sheet>=0&&p.at.row>=0&&p.at.col>=0))throw new Error('This picture has no valid place in the sheet.');
 }
}
const bySheet=list=>{const m=new Map();for(const o of list||[]){if(!m.has(o.s))m.set(o.s,[]);m.get(o.s).push(o)}return m};
// opts: {file, ext (extension of the open file), pictures, overlay:[{s,r,c,kind,v,f,fmt,text,cached}] (s 0-based, r/c 1-based),
//        sheets:[{name,rows,cols,colW}] and readCells(s,r1,r2,c1,c2) (needed for xls/csv/tsv sources), write, signal, onProgress}
export async function saveSheetFile(opts){
 const {file,pictures=[],overlay=[],write,signal}=opts,plan=savePlan(opts.ext),picEdits=opts.edits||null;
 checkPictures(pictures);const edits=bySheet(overlay);
 let bytes;
 if(plan.mode==='xlsx'){
  const pkg=await ZipPkg.open(file),list=await discoverSheets(file);
  await patchXlsx(pkg,{sheetParts:list.map(x=>x.sheetPart),edits,pictures,picEdits});bytes=await pkg.flush(write,signal);
 }else if(plan.mode==='ods'){
  const pkg=await ZipPkg.open(file);await patchOds(pkg,{edits,pictures,picEdits});bytes=await pkg.flush(write,signal);
 }else if(plan.mode==='fods'){
  const pkg=await openFlat(file);await patchOds(pkg,{edits,pictures,flat:true,picEdits});bytes=await pkg.flush(write,signal);
 }else{
  const pkg=new MemPkg();
  await buildXlsx(pkg,{sheets:opts.sheets,readCells:opts.readCells,signal,onProgress:opts.onProgress});
  await patchXlsx(pkg,{sheetParts:builtSheetParts(opts.sheets.length),edits:new Map(),pictures,picEdits:{pictures:[],zorder:picEdits?.zorder||[]}});
  bytes=await pkg.flush(write,signal);
 }
 return {bytes,ext:plan.ext,note:plan.note};
}
// pictures of one sheet: [{from:{col,row,dx,dy}, width,height | to:{...}, mime, name, part}] plus .bytes(item) -> Uint8Array
export async function readSheetPictures(file,ext,sheetIndex,{sheetPart}={}){
 ext=String(ext).toLowerCase();
 try{
  if(/^xl(sx|sm|tx|tm)$/.test(ext)){
   const part=sheetPart||(await discoverSheets(file))[sheetIndex]?.sheetPart;if(!part)return Object.assign([],{bytes:async()=>null});
   return await readXlsxPictures(file,part);
  }
  if(ext==='ods'||ext==='ots'||ext==='fods')return await readOdsPictures(file,sheetIndex,{flat:ext==='fods'});
 }catch(e){if(e?.name==='AbortError')throw e}
 return Object.assign([],{bytes:async()=>null});
}
export {SaveLimit};
