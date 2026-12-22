// ODF 1.x bounded logical preview. Not a complete ODF layout engine.
import {openZip} from './xlsx-region.mjs?v=328752b0';
import {scanXml} from './ooxml-parts.mjs?v=328752b0';
import {PX_PER_CM,PX_PER_MM,PX_PER_INCH,PX_PER_PT} from './office-units.mjs?v=effa3dc7';
const NS=Object.fromEntries(['office','text','table','drawing','svg-compatible'].map(k=>[k,`urn:oasis:names:tc:opendocument:xmlns:${k}:1.0`]));
const is=(t,n,l)=>t.uri===NS[n]&&t.local===l;
const at=(t,n,l)=>t.attributes?.find(a=>a.uri===NS[n]&&a.local===l)?.value;
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
const MAX=1048576, MAXCELL=4096;
function count(t,n){const s=at(t,'table',n)??'1';const v=Number(s);check(/^[0-9]+$/.test(s)&&Number.isSafeInteger(v)&&v>=1,'Invalid ODF repeat count');return v}
function add(a,b){check(Number.isSafeInteger(a+b),'ODF coordinate overflow');return a+b}
function range(first,last){check(Number.isSafeInteger(first)&&Number.isSafeInteger(last)&&first>=1&&last>=first&&last-first<1024,'Invalid paragraph range')}
function bounded(s,b){check(s.length+b.length<=MAX,'Visible text budget');return s+b}
async function content(file,visit,signal){
 let stream;
 if(/^fod[tsp]$/i.test(file.name?.split('.').pop()??'')){
   let pos=0;
   stream=new ReadableStream({async pull(c){try{signal?.throwIfAborted();if(pos>=file.size){c.close();return}const end=Math.min(file.size,pos+65536);const b=new Uint8Array(await file.slice(pos,end).arrayBuffer());pos=end;c.enqueue(b)}catch(e){c.error(e)}}},{highWaterMark:1});
 }else{
   const z=await openZip(file,signal);stream=await z.stream((await z.find(['content.xml'])).get('content.xml'));
 }
 return scanXml(stream,visit,signal);
}
function textAppend(t,put){
 if(t.type==='text'){put(t.text);return}
 if(t.type!=='start')return;
 if(is(t,'text','s')){const raw=at(t,'text','c')??'1',n=Number(raw);check(/^[0-9]+$/.test(raw)&&Number.isSafeInteger(n)&&n>=1&&n<=MAX,'Invalid ODF space count');put(' '.repeat(n))}
 if(is(t,'text','tab'))put('\t');
 if(is(t,'text','line-break'))put('\n');
}
export async function readOdfText(file,first,last,{signal}={}){
 range(first,last);let body=-1,p=null,idx=0,chars=0;
 const paragraphs=[],unsupported=new Set(['paper pagination, style inheritance, fonts and layout not implemented']);
 await content(file,t=>{
   if(t.type==='start'&&is(t,'office','text'))body=t.depth;
   if(body<0)return;
   if(t.type==='end'&&is(t,'office','text')&&t.depth===body)return false;
   if(t.type==='start'&&(is(t,'text','p')||is(t,'text','h'))&&!p){
     idx++;if(idx>last)return false;p={number:idx,depth:t.depth,text:'',visible:idx>=first};return;
   }
   if(!p)return;
   if(t.type==='end'&&t.depth===p.depth&&(is(t,'text','p')||is(t,'text','h'))){
     if(p.visible)paragraphs.push({number:p.number,text:p.text});p=null;if(idx===last)return false;return;
   }
   if(p.visible)textAppend(t,s=>{chars+=s.length;check(chars<=MAX,'Visible text budget');p.text=bounded(p.text,s)});
 });
 return {paragraphs,unsupported:[...unsupported],complete:false};
}
export async function discoverOdfSheets(file,signal){
 const sheets=[];let body=-1;
 await content(file,t=>{
   if(t.type==='start'&&is(t,'office','spreadsheet'))body=t.depth;
   if(body>=0&&t.type==='end'&&t.depth===body)return false;
   if(body>=0&&t.type==='start'&&t.depth===body+1&&is(t,'table','table')){
      check(sheets.length<4096,'ODF sheet budget');const name=at(t,'table','name')??'Sheet';check(name.length<=1024,'ODF sheet name budget');
      sheets.push({name,kind:'ods',sheetPart:String(sheets.length+1)});
   }
 });
 return sheets;
}
export async function readOdfCells(file,sheet,r,{signal}={}){
 check(Number.isSafeInteger(sheet)&&sheet>=1,'Invalid sheet');
 check(['r1','r2','c1','c2'].every(k=>Number.isSafeInteger(r[k]))&&r.r1>=1&&r.c1>=1&&r.r2>=r.r1&&r.c2>=r.c1&&(r.r2-r.r1+1)*(r.c2-r.c1+1)<=MAXCELL,'Visible cell budget');
 let body=-1,table=-1,index=0,row=1,col=1,rr=null,cc=null,chars=0;const cells=[];
 await content(file,t=>{
   if(t.type==='start'&&is(t,'office','spreadsheet'))body=t.depth;
   if(body<0)return;
   if(t.type==='start'&&t.depth===body+1&&is(t,'table','table')){index++;if(index===sheet)table=t.depth;return}
   if(table<0)return;
   if(t.type==='end'&&is(t,'table','table')&&t.depth===table)return false;
   if(t.type==='start'&&is(t,'table','table-row')&&!rr){
     if(row>r.r2)return false;const n=count(t,'number-rows-repeated'),end=add(row,n)-1;
     rr={depth:t.depth,end,lo:Math.max(row,r.r1),hi:Math.min(end,r.r2)};col=1;return;
   }
   if(!rr)return;
   if(t.type==='end'&&is(t,'table','table-row')&&t.depth===rr.depth){row=add(rr.end,1);rr=null;if(row>r.r2)return false;return}
   if(t.type==='start'&&t.depth===rr.depth+1&&(is(t,'table','table-cell')||is(t,'table','covered-table-cell'))){
     const n=count(t,'number-columns-repeated'),end=add(col,n)-1,lo=Math.max(col,r.c1),hi=Math.min(end,r.c2);
     const visible=lo<=hi&&rr.lo<=rr.hi&&!is(t,'table','covered-table-cell');
     const value=visible?(at(t,'office','string-value')??at(t,'office','value')??at(t,'office','date-value')??at(t,'office','time-value')??at(t,'office','boolean-value')??''):'';
     cc={depth:t.depth,end,lo,hi,visible,value,text:'',inP:-1,seenP:false};return;
   }
   if(!cc)return;
   if(t.type==='end'&&t.depth===cc.depth&&(is(t,'table','table-cell')||is(t,'table','covered-table-cell'))){
     if(cc.visible){
       const value=cc.seenP?cc.text:cc.value;
       // Expand only the intersection of repeats with the viewport, never the complete repeat.
       if(value!=='')for(let i=rr.lo;i<=rr.hi;i++)for(let j=cc.lo;j<=cc.hi;j++){
         chars+=value.length;check(chars<=2*MAX&&cells.length<MAXCELL,'Visible cell/text budget');
         if(value!=='')cells.push({row:i,col:j,value,type:'odf'});
       }
     }
     col=add(cc.end,1);cc=null;return;
   }
   if(!cc.visible)return;
   if(t.type==='start'&&(is(t,'text','p')||is(t,'text','h'))&&cc.inP<0){if(cc.seenP)cc.text=bounded(cc.text,'\n');cc.seenP=true;cc.inP=t.depth;return}
   if(t.type==='end'&&t.depth===cc.inP&&(is(t,'text','p')||is(t,'text','h'))){cc.inP=-1;return}
   if(cc.inP>=0)textAppend(t,s=>{cc.text=bounded(cc.text,s)});
 });
 check(index>=sheet,'ODF sheet not found');return cells;
}
function lengthPx(v){
 const m=/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(cm|mm|in|pt|pc|px)$/.exec(v??'');
 if(!m)return null;const n=Number(m[1])*({cm:PX_PER_CM,mm:PX_PER_MM,in:PX_PER_INCH,pt:PX_PER_PT,pc:16,px:1}[m[2]]);
 return Number.isFinite(n)&&Math.abs(n)<=1e9?n:null;
}
export async function readOdfSlide(file,slide,rect,{signal}={}){
 check(Number.isSafeInteger(slide)&&slide>=1&&['x','y','w','h'].every(k=>Number.isFinite(rect[k]))&&rect.w>0&&rect.h>0,'Invalid ODF slide viewport');
 const shapes=[],unsupported=new Set(['master pages, styles, transforms, images and layout not implemented']);let body=-1,page=-1,index=0,s=null,chars=0;
 await content(file,t=>{
   if(t.type==='start'&&is(t,'office','presentation'))body=t.depth;
   if(body<0)return;
   if(t.type==='start'&&is(t,'drawing','page')&&t.depth===body+1){index++;if(index===slide)page=t.depth;return}
   if(page<0)return;
   if(t.type==='end'&&is(t,'drawing','page')&&t.depth===page)return false;
   if(t.type==='start'&&t.depth===page+1&&t.uri===NS.drawing){
     if(!['frame','rect','ellipse','custom-shape'].includes(t.local)||at(t,'drawing','transform')){unsupported.add(t.local);return}
     const [x,y,w,h]=['x','y','width','height'].map(k=>lengthPx(at(t,'svg-compatible',k)));
     if([x,y,w,h].some(v=>v===null)||w<=0||h<=0){unsupported.add('unsupported geometry');return}
     if(x>=rect.x+rect.w||x+w<=rect.x||y>=rect.y+rect.h||y+h<=rect.y)return;
     s={depth:t.depth,box:{x,y,w,h},text:'',p:-1,seen:false};return;
   }
   if(!s)return;
   if(t.type==='end'&&t.depth===s.depth){check(shapes.length<4096,'Visible shape budget');shapes.push({box:s.box,text:s.text});s=null;return}
   if(t.type==='start'&&(is(t,'text','p')||is(t,'text','h'))&&s.p<0){if(s.seen){chars++;check(chars<=MAX,'Visible text budget');s.text=bounded(s.text,'\n')}s.seen=true;s.p=t.depth;return}
   if(t.type==='end'&&t.depth===s.p&&(is(t,'text','p')||is(t,'text','h'))){s.p=-1;return}
   if(s.p>=0)textAppend(t,b=>{chars+=b.length;check(chars<=MAX,'Visible text budget');s.text=bounded(s.text,b)});
 });
 check(index>=slide,'ODF slide not found');return {shapes,unsupported:[...unsupported],complete:false};
}
