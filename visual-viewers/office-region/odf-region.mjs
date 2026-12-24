// ODF 1.x bounded logical preview. Not a complete ODF layout engine.
import {openZip} from './xlsx-region.mjs?v=328752b0';
import {scanXml} from './ooxml-parts.mjs?v=328752b0';
import {PX_PER_CM,PX_PER_MM,PX_PER_INCH,PX_PER_PT} from './office-units.mjs?v=effa3dc7';
const NS=Object.fromEntries(['office','text','table','drawing','svg-compatible','style'].map(k=>[k,`urn:oasis:names:tc:opendocument:xmlns:${k}:1.0`]));
NS.fo='urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';NS.xlink='http://www.w3.org/1999/xlink';
const is=(t,n,l)=>t.uri===NS[n]&&t.local===l;
const at=(t,n,l)=>t.attributes?.find(a=>a.uri===NS[n]&&a.local===l)?.value;
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
const MAX=1048576, MAXCELL=4096;
function count(t,n){const s=at(t,'table',n)??'1';const v=Number(s);check(/^[0-9]+$/.test(s)&&Number.isSafeInteger(v)&&v>=1,'Invalid ODF repeat count');return v}
function add(a,b){check(Number.isSafeInteger(a+b),'ODF coordinate overflow');return a+b}
function range(first,last){check(Number.isSafeInteger(first)&&Number.isSafeInteger(last)&&first>=1&&last>=first&&last-first<1024,'Invalid paragraph range')}
function bounded(s,b){check(s.length+b.length<=MAX,'Visible text budget');return s+b}
async function contentStream(file,signal){
 let stream;
 if(/^fod[tspg]$/i.test(file.name?.split('.').pop()??'')){
   let pos=0;
   stream=new ReadableStream({async pull(c){try{signal?.throwIfAborted();if(pos>=file.size){c.close();return}const end=Math.min(file.size,pos+65536);const b=new Uint8Array(await file.slice(pos,end).arrayBuffer());pos=end;c.enqueue(b)}catch(e){c.error(e)}}},{highWaterMark:1});
 }else{
   const z=await openZip(file,signal);stream=await z.stream((await z.find(['content.xml'])).get('content.xml'));
 }
 return stream;
}
async function content(file,visit,signal){return scanXml(await contentStream(file,signal),visit,signal)}
function textAppend(t,put){
 if(t.type==='text'){put(t.text);return}
 if(t.type!=='start')return;
 if(is(t,'text','s')){const raw=at(t,'text','c')??'1',n=Number(raw);check(/^[0-9]+$/.test(raw)&&Number.isSafeInteger(n)&&n>=1&&n<=MAX,'Invalid ODF space count');put(' '.repeat(n))}
 if(is(t,'text','tab'))put('\t');
 if(is(t,'text','line-break'))put('\n');
}
// ---- pictures (draw:frame / draw:image) for the preview views -----------------------------------------------------------------
// Reading is streamed like the text. A picture is {href|b64, w,h (px), clip (fo:clip text of its graphic style), name, z, anchor}; its bytes are fetched
// afterwards (loadPictureBlobs) and only for pictures that are really drawn. Styles come before the body in content.xml, so one pass is enough.
const IMG_MAX=24*1048576,B64_MAX=IMG_MAX*4/3+16;
// Styles: fo:clip of graphic styles (with their parents), page layouts and master pages. They come before the body in content.xml and in flat files;
// for a package the common ones are read from styles.xml (docInfo).
function styleInfo(){
 const clips=new Map(),parents=new Map(),layouts=new Map(),masters=new Map();let cur=null,lay=null,size=null,firstLayout=null,firstMaster=null;
 const px=v=>lengthPx(v)??0;
 return {clips,layouts,masters,get size(){return size},get firstMaster(){return firstMaster},get firstLayout(){return firstLayout},
  clipFor(name){for(let i=0;name&&i<8;i++){const c=clips.get(name);if(c)return c;name=parents.get(name)}return null},
  layoutOfMaster(m){return layouts.get(masters.get(m))??null},
  visit(t){
   if(t.type==='start'&&is(t,'style','style')){const fam=at(t,'style','family');cur=(fam==='graphic'||fam==='presentation')?at(t,'style','name'):null;const par=at(t,'style','parent-style-name');if(cur&&par)parents.set(cur,par)}
   else if(t.type==='end'&&is(t,'style','style'))cur=null;
   else if(t.type==='start'&&is(t,'style','graphic-properties')&&cur){const c=at(t,'fo','clip');if(c)clips.set(cur,c)}
   else if(t.type==='start'&&is(t,'style','page-layout'))lay=at(t,'style','name');
   else if(t.type==='end'&&is(t,'style','page-layout'))lay=null;
   else if(t.type==='start'&&is(t,'style','master-page')){const n=at(t,'style','name'),l=at(t,'style','page-layout-name');if(n&&l){masters.set(n,l);firstMaster??=n}}
   else if(t.type==='start'&&is(t,'style','page-layout-properties')){
    const w=lengthPx(at(t,'fo','page-width')),h=lengthPx(at(t,'fo','page-height'));
    if(w>0&&h>0){const m=at(t,'fo','margin'),all=m==null?null:px(m);const o={w,h,ml:px(at(t,'fo','margin-left'))||(all??0),mr:px(at(t,'fo','margin-right'))||(all??0),mt:px(at(t,'fo','margin-top'))||(all??0),mb:px(at(t,'fo','margin-bottom'))||(all??0)};
     if(lay)layouts.set(lay,o);if(!size){size={w,h};firstLayout=o}}
   }
  }};
}
// What the preview needs to know about the whole document, read once per file: whether it has any picture (documents without pictures keep their
// old drawing, pixel for pixel), and the styles of styles.xml. Memory stays at one piece of the stream.
const docCache=new WeakMap();
export function odfDocInfo(file,signal){
 let p=docCache.get(file);if(p)return p;
 p=(async()=>{
  const info=styleInfo();let has=false,tail='';
  const flat=/^fod[tspg]$/i.test(file.name?.split('.').pop()??'');
  if(!flat){try{const z=await openZip(file,signal),e=(await z.find(['styles.xml'])).get('styles.xml');if(e)await scanXml(await z.stream(e),t=>info.visit(t),signal)}catch(e){if(signal?.aborted)throw e}}
  const r=(await contentStream(file,signal)).getReader(),dec=new TextDecoder();
  try{for(;;){signal?.throwIfAborted();const {value,done}=await r.read();if(done)break;const text=tail+dec.decode(value,{stream:true});if(text.includes('<draw:image')){has=true;break}tail=text.slice(-12)}}finally{try{await r.cancel()}catch{}}
  if(flat)try{await scanXml(await contentStream(file,signal),t=>{info.visit(t);if(t.type==='start'&&is(t,'office','body'))return false},signal)}catch(e){if(signal?.aborted)throw e}
  return {hasPictures:has,style:info};
 })();
 p.catch(()=>docCache.delete(file));docCache.set(file,p);return p;
}
// A frame in progress: feed it every token inside the frame. Returns the picture when the frame closes (null when it is not a picture).
function frameTracker(clips,common){
 let f=null;
 return {get active(){return !!f},get picture(){return !!f&&f.hasImage&&!f.bad},
  start(t){f={depth:t.depth,bad:false,nested:0,href:null,b64:null,inBin:false,name:at(t,'drawing','name')??'',style:at(t,'drawing','style-name')??null,z:Number(at(t,'drawing','z-index')),anchor:at(t,'text','anchor-type')??null,w:lengthPx(at(t,'svg-compatible','width')),h:lengthPx(at(t,'svg-compatible','height')),x:lengthPx(at(t,'svg-compatible','x')),y:lengthPx(at(t,'svg-compatible','y')),transform:at(t,'drawing','transform')}},
  feed(t){
   if(!f)return null;
   if(t.type==='start'&&t.depth===f.depth+1){
    if(is(t,'drawing','image')){f.href=at(t,'xlink','href')??null;f.hasImage=true}
    else if(t.uri===NS.drawing&&['text-box','object','object-ole','applet','plugin','floating-frame'].includes(t.local))f.bad=true;
   }
   if(t.type==='start'&&t.depth===f.depth+2&&is(t,'office','binary-data')){f.b64='';f.inBin=true}
   if(t.type==='start'&&t.depth>f.depth+1&&is(t,'drawing','frame'))f.bad=true;
   if(t.type==='text'&&f.inBin&&f.b64!==null&&f.b64.length<B64_MAX)f.b64+=t.text.replace(/\s+/g,'');
   if(t.type==='end'&&is(t,'office','binary-data'))f.inBin=false;
   if(t.type==='end'&&t.depth===f.depth&&is(t,'drawing','frame')){
    const g=f;f=null;
    if(!g.hasImage||g.bad||!(g.w>0)||!(g.h>0))return null;
    return {name:g.name,href:g.href,b64:g.b64,w:g.w,h:g.h,x:g.x,y:g.y,z:Number.isFinite(g.z)?g.z:null,anchor:g.anchor,clip:g.style?(clips.clipFor?clips.clipFor(g.style):clips.get(g.style))??common?.clipFor(g.style)??null:null,transform:g.transform};
   }
   return null;
  }};
}
export async function loadPictureBlobs(file,pics,signal){
 const flat=/^fod[tsp]$/i.test(file.name?.split('.').pop()??'');let z=null;const cache=new Map();
 for(const p of pics){
  if(p.blob!==undefined)continue;p.blob=null;
  try{
   if(p.b64){const bin=atob(p.b64);if(bin.length>IMG_MAX)continue;const a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);p.blob=new Blob([a])}
   else if(p.href&&!flat&&!/^[a-z]+:/i.test(p.href)){
    const name=p.href.replace(/^\.\//,'');
    if(!cache.has(name)){
     z??=await openZip(file,signal);const found=(await z.find([name])).get(name);
     cache.set(name,found?await new Response(await z.stream(found)).blob():null);
    }
    const b=cache.get(name);if(b&&b.size<=IMG_MAX)p.blob=b;
   }
  }catch(e){if(signal?.aborted)throw e;p.blob=null}
  p.pre=null;
 }
}
export async function readOdfText(file,first,last,{signal}={}){
 range(first,last);let body=-1,p=null,idx=0,chars=0;
 const paragraphs=[],unsupported=new Set(['paper pagination, style inheritance, fonts and layout not implemented']);
 const di=await odfDocInfo(file,signal),sc=styleInfo(),fr=frameTracker(sc,di.style);let picCount=0;
 await content(file,t=>{
   sc.visit(t);
   if(t.type==='start'&&is(t,'office','text'))body=t.depth;
   if(body<0)return;
   if(t.type==='end'&&is(t,'office','text')&&t.depth===body)return false;
   if(t.type==='start'&&(is(t,'text','p')||is(t,'text','h'))&&!p){
     idx++;if(idx>last)return false;p={number:idx,depth:t.depth,text:'',visible:idx>=first,images:[]};return;
   }
   if(!p)return;
   if(p.visible){
     if(!fr.active&&t.type==='start'&&is(t,'drawing','frame'))fr.start(t);
     if(fr.active){const quiet=fr.picture,pic=fr.feed(t);if(pic){check(++picCount<=256,'Visible picture budget');p.images.push(pic)}if(quiet||pic)return}
   }
   if(t.type==='end'&&t.depth===p.depth&&(is(t,'text','p')||is(t,'text','h'))){
     if(p.visible)paragraphs.push({number:p.number,text:p.text,images:p.images});p=null;if(idx===last)return false;return;
   }
   if(p.visible)textAppend(t,s=>{chars+=s.length;check(chars<=MAX,'Visible text budget');p.text=bounded(p.text,s)});
 });
 await loadPictureBlobs(file,paragraphs.flatMap(q=>q.images),signal);
 // Documents with pictures are drawn at the real text width of their page layout (true picture sizes); others keep the old drawing.
 let layout=null;
 if(di.hasPictures){const l=di.style.layoutOfMaster(di.style.firstMaster)??di.style.firstLayout??{w:PX_PER_CM*21,ml:PX_PER_CM*2,mr:PX_PER_CM*2,mt:PX_PER_CM*2};layout={textW:Math.max(120,Math.min(3000,l.w-l.ml-l.mr)),ml:l.ml,mt:l.mt}}
 return {paragraphs,layout,unsupported:[...unsupported],complete:false};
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
export async function readOdfSlide(file,slide,rect,{signal,real=false}={}){
 check(Number.isSafeInteger(slide)&&slide>=1&&['x','y','w','h'].every(k=>Number.isFinite(rect[k]))&&rect.w>0&&rect.h>0,'Invalid ODF slide viewport');
 const shapes=[],images=[],unsupported=new Set(['master pages, styles, transforms and layout not implemented']);let body=-1,page=-1,index=0,s=null,chars=0;
 const di=await odfDocInfo(file,signal),sc=styleInfo(),fr=frameTracker(sc,di.style);let realSize=null;
 await content(file,t=>{
   sc.visit(t);
   if(t.type==='start'&&is(t,'office','presentation'))body=t.depth;
   if(body<0)return;
   if(t.type==='start'&&is(t,'drawing','page')&&t.depth===body+1){index++;if(index===slide){page=t.depth;if(real&&di.hasPictures){const m=at(t,'drawing','master-page-name'),l=di.style.layoutOfMaster(m)??sc.layoutOfMaster(m)??di.style.firstLayout??sc.firstLayout;if(l){realSize={w:l.w,h:l.h};rect={x:0,y:0,w:l.w,h:l.h}}}}return}
   if(page<0)return;
   if(t.type==='end'&&is(t,'drawing','page')&&t.depth===page)return false;
   if(t.type==='start'&&t.depth===page+1&&t.uri===NS.drawing){
     if(!['frame','rect','ellipse','custom-shape'].includes(t.local)||at(t,'drawing','transform')){unsupported.add(t.local);return}
     const [x,y,w,h]=['x','y','width','height'].map(k=>lengthPx(at(t,'svg-compatible',k)));
     if([x,y,w,h].some(v=>v===null)||w<=0||h<=0){unsupported.add('unsupported geometry');return}
     if(x>=rect.x+rect.w||x+w<=rect.x||y>=rect.y+rect.h||y+h<=rect.y)return;
     if(t.local==='frame'){fr.start(t);fr.box={x,y,w,h}}
     s={depth:t.depth,box:{x,y,w,h},text:'',p:-1,seen:false};return;
   }
   if(!s)return;
   if(fr.active){const quiet=fr.picture,pic=fr.feed(t);if(pic){check(images.length<256,'Visible picture budget');images.push({...pic,box:fr.box,order:images.length});shapes.push({box:fr.box,text:'',picture:true});s=null;return}if(quiet)return}
   if(t.type==='end'&&t.depth===s.depth){check(shapes.length<4096,'Visible shape budget');shapes.push({box:s.box,text:s.text});s=null;return}
   if(t.type==='start'&&(is(t,'text','p')||is(t,'text','h'))&&s.p<0){if(s.seen){chars++;check(chars<=MAX,'Visible text budget');s.text=bounded(s.text,'\n')}s.seen=true;s.p=t.depth;return}
   if(t.type==='end'&&t.depth===s.p&&(is(t,'text','p')||is(t,'text','h'))){s.p=-1;return}
   if(s.p>=0)textAppend(t,b=>{chars+=b.length;check(chars<=MAX,'Visible text budget');s.text=bounded(s.text,b)});
 });
 check(index>=slide,'ODF slide not found');
 await loadPictureBlobs(file,images,signal);
 return {shapes,images,size:realSize??di.style.size??sc.size,realSize,unsupported:[...unsupported],complete:false};
}
