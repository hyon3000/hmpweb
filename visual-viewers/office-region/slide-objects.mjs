// Bounded PresentationML picture/table extraction. Coordinates are EMU.
// Only ungrouped, unrotated pictures and ordinary tables; no claim of complete drawing fidelity.
import {is,attr} from './ooxml-parts.mjs?v=220';
const budget=8*1024*1024;
const number=v=>{const n=Number(v);if(v==null||!Number.isSafeInteger(n))throw Error('Invalid DrawingML coordinate');return n};
function imageSize(b){
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length>=24&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a&&v.getUint32(12)===0x49484452)return {mime:'image/png',w:v.getUint32(16),h:v.getUint32(20)};
 if(b[0]===255&&b[1]===216){
  let i=2;while(i+4<b.length){if(b[i++]!==255)break;while(b[i]===255)i++;const m=b[i++];if(m===0xda||m===0xd9)break;const n=v.getUint16(i);if(n<2||i+n>b.length)break;
   if([0xc0,0xc1,0xc2].includes(m)&&n>=8)return {mime:'image/jpeg',h:v.getUint16(i+3),w:v.getUint16(i+5)};i+=n}
 }throw Error('Unsupported embedded image format');
}
export async function readSlideObjects(pkg,part,rect){
 const objects=[],warnings=new Set();let groups=0,s=null,cell=null,row=null,inText=false,total=0,images=0,tableCells=0;
 const overlap=b=>b&&b.w>0&&b.h>0&&b.x<rect.x+rect.w&&b.x+b.w>rect.x&&b.y<rect.y+rect.h&&b.y+b.h>rect.y;
 const visit=t=>{
  if(t.type==='text'){if(cell&&inText){total+=t.text.length;if(total>1048576)throw Error('Slide table text budget');cell.text+=t.text}return}
  const start=t.type==='start';
  if(is(t,'p','grpSp')){groups+=start?1:-1;return}
  if(groups)return;
  if(start&&(is(t,'p','pic')||is(t,'p','graphicFrame'))){
   s={kind:is(t,'p','pic')?'image':'table',depth:t.depth,off:null,ext:null,rel:null,cols:[],rows:[],bad:false,transformDepth:-1,table:false,rowY:0};return;
  }
  if(!s)return;
  if(!start&&t.depth===s.depth&&(is(t,'p','pic')||is(t,'p','graphicFrame'))){
   const box=s.off&&s.ext?{...s.off,...s.ext}:null;
   if(overlap(box)&&!s.bad){
    if(s.kind==='image'&&s.rel)objects.push({kind:'image',box,rel:s.rel});
    if(s.kind==='table'&&s.table&&s.rows.length&&s.cols.length)objects.push({kind:'table',box,cols:s.cols,rows:s.rows});
    if(objects.length>128)throw Error('Visible slide object budget');
   }
   if(s.invalid)warnings.add('picture or table with invalid geometry skipped');
   else if(s.bad)warnings.add('transformed or cropped picture/table not supported');
   s=null;cell=null;row=null;inText=false;return;
  }
  if(is(t,'a','xfrm')||is(t,'p','xfrm')){
   if(start){s.transformDepth=t.depth;if(Number(attr(t,null,'rot')??0)!==0||['1','true'].includes(attr(t,null,'flipH'))||['1','true'].includes(attr(t,null,'flipV')))s.bad=true}
   else if(t.depth===s.transformDepth)s.transformDepth=-1;
  }
  if(start&&s.transformDepth>=0&&t.depth===s.transformDepth+1){
   if(is(t,'a','off'))s.off={x:number(attr(t,null,'x')),y:number(attr(t,null,'y'))};
   if(is(t,'a','ext'))s.ext={w:number(attr(t,null,'cx')),h:number(attr(t,null,'cy'))};
  }
  if(s.kind==='image'){
   if(start&&is(t,'a','blip'))s.rel=attr(t,'r','embed');
   if(start&&is(t,'a','srcRect')&&['l','t','r','b'].some(k=>Number(attr(t,null,k)??0)!==0))s.bad=true;
   return;
  }
  if(start&&is(t,'a','tbl'))s.table=true;
  if(!s.table||!overlap(s.off&&s.ext?{...s.off,...s.ext}:null))return;
  if(start&&is(t,'a','gridCol')){if(s.cols.length>=256)throw Error('Table column budget');s.cols.push(number(attr(t,null,'w')))}
  if(is(t,'a','tr')){
   if(start){row={h:number(attr(t,null,'h')),y:s.rowY,cells:[],x:0,i:0};if(row.h<0)throw Error('Invalid table height')}
   else if(row){if(row.cells.length){if(s.rows.length>=512)throw Error('Visible table row budget');s.rows.push({h:row.h,y:row.y,cells:row.cells})}s.rowY+=row.h;row=null}return
  }
  if(row&&is(t,'a','tc')){
   if(start){
    const w=s.cols[row.i++]??0,x=row.x;row.x+=w;
    if(['gridSpan','rowSpan','hMerge','vMerge'].some(k=>attr(t,null,k)!=null))warnings.add('merged table cells not resolved');
    if(overlap({x:s.off.x+x,y:s.off.y+row.y,w,h:row.h})){
     if(++tableCells>4096)throw Error('Visible table cell budget');cell={text:'',x,w}
    }else cell=null;
   }else if(cell){row.cells.push(cell);cell=null;inText=false}return
  }
  if(cell&&is(t,'a','t'))inText=start;
  if(cell&&start&&is(t,'a','p')&&cell.text)cell.text+='\n';
 };
 await pkg.scanPart(part,t=>{
  try{visit(t)}catch(e){
   // A malformed picture/table skips only that object; budget errors still fail the slide.
   if(/budget/i.test(String(e?.message)))throw e;
   if(s){s.bad=true;s.invalid=true}else warnings.add(String(e?.message??e));
  }
 });
 let bytes=0,pixels=0;
 for(const o of objects)if(o.kind==='image'){
  try{
   if(++images>16||bytes>=budget)throw Error('Visible image count/byte budget');
   const path=await pkg.relationship(part,(id,type)=>id===o.rel&&type?.endsWith('/image'));
   const b=await pkg.readPart(path,budget-bytes);bytes+=b.length;
   const info=imageSize(b);if(!info.w||!info.h||info.w>4096||info.h>4096||pixels+info.w*info.h>4194304)throw Error('Visible image pixel budget');
   pixels+=info.w*info.h;o.blob=new Blob([b],{type:info.mime});
  }catch(e){warnings.add(String(e.message??e))}
 }
 return {objects:objects.filter(o=>o.kind!=='image'||o.blob),warnings:[...warnings]};
}
