// Helper for test-pic-edit-sheet-real.py: opens a workbook (made by LibreOffice or by hand), lists its pictures the way the sheet scanner
// sees them, applies one fixed set of picture edits and saves. Prints one JSON line: {before:[...], after:[...]}.
// Usage: node test-pic-edit-sheet-real.mjs <in> <ext> <out>   (pictures are found by their name P2 P3 P4 P8)
import {readFileSync,writeFileSync} from 'node:fs';
import {saveSheetFile,readSheetPictures} from './visual-viewers/sheet-pictures.mjs?v=6f0f93f9';
import {picId} from './visual-viewers/sheet-pic-xlsx.mjs?v=039290f0';
import {odsId} from './visual-viewers/sheet-pic-ods.mjs?v=cf91b527';
const [,, inp, ext, outp]=process.argv;
const file=Object.assign(new Blob([readFileSync(inp)]),{name:'in.'+ext});
const isX=/^xl/.test(ext),brief=l=>l.map(p=>({name:p.name,index:p.index,anchor:p.anchor||null,abs:p.abs||null,from:p.from||null,w:p.width??null,h:p.height??null,z:p.z,crop:p.crop,drawing:p.drawing||null}));
const before=await readSheetPictures(file,ext,0),B=brief(before);
const by=n=>before.find(p=>p.name===n);
const id=p=>isX?picId(0,p.drawing,p.index):odsId(0,p.index);
const zero={l:0,t:0,r:0,b:0},pictures=[],ed=(p,o)=>({id:id(p),ref:{width:o.rw,height:o.rh,crop:zero},width:o.w,height:o.h,crop:o.crop||zero,...(o.at?{at:o.at}:{}),...(o.deleted?{deleted:true}:{})});
// a two-cell anchor has no size of its own in the file: the grid measures it, so the helper plays the grid with these
const size=(p,w,h)=>p&&{...p,width:p.width??w,height:p.height??h};
const p3=size(by('P3'),40,40),p4=size(by('P4'),96,38),p8=size(by('P8'),40,40);
if(p3)pictures.push(ed(p3,{rw:p3.width,rh:p3.height,w:p3.width/2,h:p3.height,crop:{l:0.5,t:0,r:0,b:0},at:{kind:'cell',sheet:0,row:11,col:3,dx:0,dy:0}}));
if(p4){const w=p4.width??96,h=p4.height??38;pictures.push(ed(p4,{rw:w,rh:h,w:60,h:30}))}
if(p8)pictures.push(ed(p8,{rw:p8.width,rh:p8.height,w:p8.width,h:p8.height,deleted:true}));
const zorder=p4?[{page:0,id:id(p4),to:'front'}]:[];
const parts=[],r=await saveSheetFile({file,ext,pictures:[],edits:{pictures,zorder},overlay:[],write:async b=>parts.push(b instanceof Blob?new Uint8Array(await b.arrayBuffer()):b)});
const out=Object.assign(new Blob(parts),{name:'out.'+r.ext});writeFileSync(outp,Buffer.from(await out.arrayBuffer()));
const after=brief(await readSheetPictures(out,r.ext,0));
console.log(JSON.stringify({before:B,after,ext:r.ext}));
