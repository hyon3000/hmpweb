// Spreadsheet save, OpenDocument side: patch content.xml of an .ods/.ots package or a flat .fods (cell edits + pictures).
// A picture is a draw:frame INSIDE the table:table-cell it is anchored to; svg:x / svg:y are offsets from that cell's top-left corner.
import {ZipPkg,txt,esc,xmlText,SaveLimit,mimeOfName} from './sheet-save-xlsx.mjs?v=6c134737';
import {odfFrameXml} from './doc-picture-xml.mjs?v=dec7fd42';
import {TINY_PNG,TINY_JPG} from './sheet-pic-xlsx.mjs?v=0';
import {editTable,stackTable,shapeList,parseOdsId,graphicStyles,cropOfFrame,naturalPt,getAttr,cropToClip,clippedStyle} from './sheet-pic-ods.mjs?v=0';

const T_NS='urn:oasis:names:tc:opendocument:xmlns';
const NEED_NS={office:`${T_NS}:office:1.0`,table:`${T_NS}:table:1.0`,text:`${T_NS}:text:1.0`,draw:`${T_NS}:drawing:1.0`,svg:`${T_NS}:svg-compatible:1.0`,xlink:'http://www.w3.org/1999/xlink',style:`${T_NS}:style:1.0`,fo:`${T_NS}:xsl-fo-compatible:1.0`};
const repN=(attrs,w)=>{const m=new RegExp(`table:number-${w}-repeated="(\\d+)"`).exec(attrs);return m?Math.max(1,+m[1]):1};
const attr=(s,n)=>{const m=new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(s);return m?m[1]:null};
const pt=n=>(Math.round(n*1000)/1000)+'pt';
const LEN={cm:72/2.54,mm:72/25.4,in:72,pt:1,pc:12,px:0.75};
const lenPt=v=>{const m=/^(-?[\d.]+)(cm|mm|in|pt|pc|px)$/.exec(v||'');return m?+m[1]*LEN[m[2]]:0};

// the table:table elements at the top level of the body, as [start,end) offsets in the document
function tableSpans(xml){
 const out=[];let depth=0,start=-1;
 for(const m of xml.matchAll(/<(\/?)table:table(?=[\s>\/])([^>]*?)(\/?)>/g)){
  if(m[1]){depth--;if(depth===0&&start>=0){out.push([start,m.index+m[0].length]);start=-1}}
  else if(m[3]){if(depth===0)out.push([m.index,m.index+m[0].length])}
  else{if(depth===0)start=m.index;depth++}
 }
 return out;
}
const b64=u=>{let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s)};
const unb64=s=>{const bin=atob(s.replace(/\s+/g,'')),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u};

/* ------------------------------------------------------------------ cell content */
function odfFormula(f){   // Excel-style text typed in the grid -> OpenFormula (best effort for references and separators)
 let out='',i=0;
 while(i<f.length){
  if(f[i]==='"'){let j=i+1;while(j<f.length&&(f[j]!=='"'||f[j+1]==='"'))j+=f[j]==='"'?2:1;out+=f.slice(i,j+1);i=j+1;continue}
  const m=/^(?:('[^']+'|[A-Za-z_][\w.]*)!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?(?![\w(])/.exec(f.slice(i));
  if(m&&(i===0||!/[\w.]/.test(f[i-1]))){const sh=m[1]?'$'+m[1].replace(/^'|'$/g,'')+'.':'.';out+='['+sh+m[2]+(m[3]?':.'+m[3]:'')+']';i+=m[0].length;continue}
  out+=f[i]===','?';':f[i];i++;
 }
 return 'of:='+out;
}
function isoDate(v){
 const ms=Math.round((v-25569+(v>=1&&v<60?1:0))*86400000),d=new Date(ms);if(!Number.isFinite(ms))return null;
 const p=n=>String(n).padStart(2,'0'),day=`${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())}`;
 return v%1?`${day}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`:day;
}
const para=s=>xmlText(s).split(/\r\n|\r|\n/).map(l=>`<text:p>${esc(l).replace(/&quot;/g,'"').replace(/\t/g,'<text:tab/>').replace(/ {2,}/g,m=>` <text:s text:c="${m.length-1}"/>`)}</text:p>`).join('');
function cellContent(o){
 const text=o.text??(o.v==null?'':typeof o.v==='boolean'?(o.v?'TRUE':'FALSE'):String(o.v));
 const val=(v,t)=>typeof v==='number'?` office:value-type="${/%$/.test(t||'')?'percentage':'float'}" office:value="${Number.isFinite(v)?v:0}"`:typeof v==='boolean'?` office:value-type="boolean" office:boolean-value="${v}"`:` office:value-type="string"`;
 switch(o.kind){
  case 'e':return {attrs:'',inner:''};
  case 'b':return {attrs:val(!!o.v),inner:para(text)};
  case 'n':{
   if(o.fmt?.code&&/[ymdhs]/i.test(o.fmt.code.replace(/"[^"]*"/g,''))&&!/^[#0?.,%\s$]*$/.test(o.fmt.code)){const d=isoDate(o.v);if(d)return {attrs:` office:value-type="date" office:date-value="${d}"`,inner:para(text)}}
   return {attrs:val(o.v,text),inner:para(text)};
  }
  case 'f':{const c=o.cached,a=` table:formula="${esc(odfFormula(o.f))}"`;return {attrs:a+(c===undefined||c===null||typeof c==='object'?'':val(c,text)),inner:c===undefined||c===null?'':para(text)}}
  default:return {attrs:' office:value-type="string"',inner:para(o.v??'')};
 }
}
function frameXml(p,n,flat,styleName){   // the frame itself is doc-picture-xml.mjs's one builder; a cell picture is anchored to its paragraph inside the cell
 return odfFrameXml({...(flat?{base64:b64(p.image.bytes)}:{href:'Pictures/'+p.__name}),name:xmlText(p.image.name||'Picture '+n),anchor:'paragraph',x:p.at.dx||0,y:p.at.dy||0,w:p.width,h:p.height,zIndex:100000+n,styleName});
}

/* ------------------------------------------------------------------ patch one table */
function newCell(op,base){
 const style=base&&/table:style-name="[^"]*"/.exec(base.attrs),keepFrames=base?shapeList(base.inner).filter(f=>!f.nested).map(f=>base.inner.slice(f.a,f.b)).join(''):'';
 const c=op.edit?cellContent(op.edit):null;
 let attrs=style?' '+style[0]:'',inner;
 if(op.edit){attrs+=c.attrs;inner=keepFrames+(op.frames||'')+c.inner}
 else{ // pictures only: the cell keeps everything it had
  const a=base?base.attrs.replace(/\s*table:number-columns-repeated="\d+"/,''):'';
  return `<table:table-cell${a}>${base?base.inner:''}${op.frames}</table:table-cell>`;
 }
 return `<table:table-cell${attrs}>${inner}</table:table-cell>`;
}
function editedRow(attrs,content,colOps){
 const cells=[];
 for(const m of content.matchAll(/<table:(table-cell|covered-table-cell)\b([^>]*?)(\/>|>([\s\S]*?)<\/table:\1>)/g))cells.push({tag:m[1],attrs:m[2],inner:m[4]||'',n:repN(m[2],'columns')});
 const cols=[...colOps.keys()].sort((a,b)=>a-b);let ci=0,col=1,out='';
 const piece=(c,k)=>k<=0?'':`<table:${c.tag}${c.attrs.replace(/\s*table:number-columns-repeated="\d+"/,'')}${k>1?` table:number-columns-repeated="${k}"`:''}${c.inner?`>${c.inner}</table:${c.tag}>`:'/>'}`;
 for(const c of cells){
  const c0=col,c1=col+c.n-1;let cur=c0;
  while(ci<cols.length&&cols[ci]<=c1){const k=cols[ci++];out+=piece(c,k-cur);out+=newCell(colOps.get(k),c);cur=k+1}
  out+=piece(c,c1-cur+1);col=c1+1;
 }
 while(ci<cols.length){const k=cols[ci++];if(k>col)out+=`<table:table-cell${k-col>1?` table:number-columns-repeated="${k-col}"`:''}/>`;out+=newCell(colOps.get(k),null);col=k+1}
 return `<table:table-row${attrs}>${out}</table:table-row>`;
}
// ops: Map(row -> Map(col -> {edit?, frames?})), 1-based
export function patchTable(t,ops){
 const need=[...ops.keys()].sort((a,b)=>a-b),reps=[];let row=1;
 for(const m of t.matchAll(/<table:table-row\b([^>]*?)(\/>|>([\s\S]*?)<\/table:table-row>)/g)){
  const n=repN(m[1],'rows'),r0=row,r1=row+n-1;row=r1+1;
  const hit=need.filter(r=>r>=r0&&r<=r1);if(!hit.length)continue;
  const attrs=m[1].replace(/\s*table:number-rows-repeated="\d+"/,'').replace(/\/\s*$/,''),content=m[3]||'';
  const piece=k=>k<=0?'':`<table:table-row${attrs}${k>1?` table:number-rows-repeated="${k}"`:''}>${content}</table:table-row>`;
  let out='',cur=r0;for(const r of hit){out+=piece(r-cur)+editedRow(attrs,content,ops.get(r));cur=r+1}
  reps.push({start:m.index,end:m.index+m[0].length,text:out+piece(r1-cur+1)});
 }
 let add='',cur=row;
 for(const r of need.filter(r=>r>=row)){const g=r-cur;if(g>0)add+=`<table:table-row${g>1?` table:number-rows-repeated="${g}"`:''}><table:table-cell/></table:table-row>`;add+=editedRow('','',ops.get(r));cur=r+1}
 let res=t;
 for(let i=reps.length-1;i>=0;i--)res=res.slice(0,reps[i].start)+reps[i].text+res.slice(reps[i].end);
 if(add){const e=res.lastIndexOf('</table:table>');if(e<0)throw new Error('bad table');res=res.slice(0,e)+add+res.slice(e)}
 return res;
}

/* ------------------------------------------------------------------ save */
function ensureNs(xml){
 return xml.replace(/<office:document(?:-content)?\b[^>]*>/,m=>{let r=m;for(const [p,u] of Object.entries(NEED_NS))if(!new RegExp(`xmlns:${p}=`).test(r))r=r.replace(/>$/,` xmlns:${p}="${u}">`);return r});
}
// edits: Map(sheetIndex -> [{r,c,kind,v,f,fmt,text,cached}]); pictures: Picture[]; flat: .fods
export async function patchOds(pkg,{edits,pictures,flat,picEdits}){
 const cname=flat?'doc':'content.xml';
 let xml=flat?pkg.text:txt(await pkg.read(cname));if(!xml)throw new Error('not an ods package');
 let spans=tableSpans(xml);const per=new Map();
 const op=(s,r,c)=>{if(!per.has(s))per.set(s,new Map());const m=per.get(s);if(!m.has(r))m.set(r,new Map());const rm=m.get(r);if(!rm.has(c))rm.set(c,{});return rm.get(c)};
 for(const [s,list] of edits)for(const o of list)op(s,o.r,o.c).edit=o;
 // pictures the file holds: edits per sheet, stacking ops per sheet
 const exist=new Map(),zops=new Map(),styleCtx={styles:graphicStyles(xml),cache:new Map(),n:0,styles2:[]};
 for(const e of picEdits?.pictures||[]){const p=parseOdsId(e.id);if(!p||!spans[p.sheet])throw new Error('This picture is no longer in the sheet.');(exist.get(p.sheet)||exist.set(p.sheet,[]).get(p.sheet)).push(e)}
 for(const o of picEdits?.zorder||[]){const p=parseOdsId(o.id),s=p?p.sheet:Number.isInteger(o.page)?o.page:null;if(s==null||!spans[s])continue;(zops.get(s)||zops.set(s,[]).get(s)).push(o)}
 const goneHrefs=[],unb64l=u=>{const bin=atob(u.replace(/\s+/g,'')),b=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return b};
 for(const s of [...exist.keys()].sort((a,b)=>b-a)){
  const [a,b]=spans[s],r=await editTable(xml.slice(a,b),s,exist.get(s),{ctx:styleCtx,pkg:flat?{}:pkg,unb64:unb64l});
  xml=xml.slice(0,a)+r.text+xml.slice(b);goneHrefs.push(...r.gone);
  for(const m of r.moved){const o=op(s,m.at.row+1,m.at.col+1);o.frames=(o.frames||'')+m.xml}
 }
 spans=tableSpans(xml);
 let manifest=null,k=1,z=1;
 if(!flat)manifest=txt(await pkg.read('META-INF/manifest.xml'));
 for(const p of pictures||[]){
  if(!spans[p.at.sheet])throw new Error('picture sheet out of range');
  const ext=p.image.mime==='image/png'?'png':'jpg';
  if(!flat){
   for(;pkg.has(`Pictures/hmpPicture${k}.${ext}`)||pkg.has(`Pictures/hmpPicture${k}.png`)||pkg.has(`Pictures/hmpPicture${k}.jpg`);)k++;
   p.__name=`hmpPicture${k}.${ext}`;pkg.write('Pictures/'+p.__name,p.image.bytes);
   if(manifest)manifest=manifest.replace(/<\/manifest:manifest\s*>/,`<manifest:file-entry manifest:full-path="Pictures/${p.__name}" manifest:media-type="${p.image.mime}"/></manifest:manifest>`);
   k++;
  }
  let sn;
  if(p.crop&&['l','t','r','b'].some(c=>(p.crop[c]||0)>1e-6)){
   const nat={w:p.image.pxWidth*0.75,h:p.image.pxHeight*0.75};sn=clippedStyle(styleCtx,null,cropToClip(p.crop,nat));
  }
  let fx=frameXml(p,z++,flat,sn);if(p.key)fx=fx.replace('<draw:frame ',`<draw:frame data-hmpid="${p.key}" `);
  const o=op(p.at.sheet,p.at.row+1,p.at.col+1);o.frames=(o.frames||'')+fx;
 }
 const work=new Set([...per.keys()].filter(s=>[...per.get(s).values()].some(m=>[...m.values()].some(c=>c.frames))));
 for(const s of [...exist.keys(),...zops.keys()])work.add(s);
 for(const s of [...per.keys()].sort((a,b)=>b-a)){
  const [a,b]=spans[s];if(!spans[s])continue;
  let t=patchTable(xml.slice(a,b),per.get(s));
  if(work.has(s))t=stackTable(t,(zops.get(s)||[]).filter(o=>o.page==null||o.page===s),true);
  xml=xml.slice(0,a)+t+xml.slice(b);
 }
 for(const s of [...work].filter(s=>!per.has(s)).sort((a,b)=>b-a)){
  const [a,b]=tableSpans(xml)[s];xml=xml.slice(0,a)+stackTable(xml.slice(a,b),(zops.get(s)||[]).filter(o=>o.page==null||o.page===s),true)+xml.slice(b);
 }
 if(styleCtx.styles2.length){
  const add=styleCtx.styles2.join(''),body=xml.search(/<office:body\b/),head=body>=0?xml.slice(0,body):xml,close=head.lastIndexOf('</office:automatic-styles>');
  if(close>=0)xml=xml.slice(0,close)+add+xml.slice(close);
  else{const m=/<office:automatic-styles\s*\/>/.exec(head);if(m)xml=xml.slice(0,m.index)+`<office:automatic-styles>${add}</office:automatic-styles>`+xml.slice(m.index+m[0].length);else xml=xml.slice(0,body>=0?body:xml.indexOf('>',xml.indexOf('<office:document'))+1)+`<office:automatic-styles>${add}</office:automatic-styles>`+xml.slice(body>=0?body:xml.indexOf('>',xml.indexOf('<office:document'))+1)}
 }
 // pictures deleted from the file: the picture part goes when no other frame uses it (bytes of a package part are replaced by a 1 x 1 picture)
 if(!flat&&goneHrefs.length){
  for(const h of new Set(goneHrefs)){
   if(xml.includes(`"${h}"`)||!pkg.has(h))continue;
   const ext=h.split('.').pop().toLowerCase();
   if(ext==='png')pkg.write(h,TINY_PNG);else if(ext==='jpg'||ext==='jpeg')pkg.write(h,TINY_JPG);
  }
 }
 xml=ensureNs(xml);
 if(flat)pkg.text=xml;else{pkg.write(cname,xml);if(manifest)pkg.write('META-INF/manifest.xml',manifest)}
 for(const p of pictures||[])delete p.__name;
}
// the same writer on a flat file: the "package" is the file text itself
export class FlatPkg{
 constructor(text){this.text=text}
 async flush(write){const u=new TextEncoder().encode(this.text);for(let o=0;o<u.length;o+=4<<20)await write(u.subarray(o,o+(4<<20)));return u.length}
}
export const FODS_LIMIT=200*1048576;
export async function openFlat(file){
 if(file.size>FODS_LIMIT)throw new SaveLimit('This spreadsheet is too large to save with changes here. Please use a smaller file.');
 return new FlatPkg(await file.text());
}

/* ------------------------------------------------------------------ read pictures */
// -> [{from:{col,row,dx,dy} | abs:{x,y}, width, height, part, mime, name, data?, index, anchor, z, crop}]  (0-based cell, pt)
// A picture in <table:shapes> is anchored to the sheet, not to a cell: abs = {x, y} in pt from the sheet's top-left corner.
// Pictures inside a group or inside another frame are not listed (they are not placed on their own) but still count for `index`.
// The text is read as a stream, a chunk at a time: no size cap, only the current frame (with a picture inside it, in a flat file) is held.
export async function readOdsPictures(file,sheetIndex,{flat=/\.fod[tsp]$/i.test(file.name||''),max=2000}={}){
 let pkg=null,stream;
 if(flat)stream=file.stream();
 else{
  pkg=await ZipPkg.open(file);const e=pkg.dir.byName.get('content.xml');if(!e)return [];
  const {openZip}=await import('./office-region/xlsx-region.mjs?v=328752b0');
  const z=await openZip(file),m=await z.find(['content.xml']);const en=m.get('content.xml');if(!en)return [];
  stream=await z.stream(en);
 }
 const out=[],dec=new TextDecoder();let buf='',head='',styles=null,bodyStarted=false;
 let tIdx=-1,tDepth=0,inShapes=false,row=1,cur=0,col=1,cstart=0,cellOpen=false,rowAttrs='',cellN=1,ord=0,nest=0,done=false;
 const crops=[];
 const TOK=/<(\/?)(table:table|table:shapes|table:table-row|table:table-cell|table:covered-table-cell|draw:frame|draw:g)(?=[\s>/])((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|<office:body\b/g;
 const target=()=>tIdx===sheetIndex&&tDepth>0;
 const handle=async(t,final)=>{   // process the complete tokens of t; returns the index from which the text is carried over
  const re=new RegExp(TOK.source,'g');let m,carry=-1;
  while((m=re.exec(t))){
   if(m[0].startsWith('<office:body')){if(!bodyStarted){bodyStarted=true;styles=graphicStyles(head+t.slice(0,m.index))}continue}
   const close=m[1]==='/',self=m[4]==='/',tag=m[2],attrs=m[3];
   if(tag==='table:table'){
    if(close){tDepth--;if(tDepth===0&&tIdx===sheetIndex){done=true;return -1}}
    else if(self){if(tDepth===0)tIdx++}
    else{if(tDepth===0){tIdx++;row=1;cur=0;col=1;cellOpen=false;ord=0;nest=0;inShapes=false}tDepth++}
    continue;
   }
   if(!target())continue;
   if(tag==='table:shapes'){inShapes=!close&&!self;continue}
   if(tag==='table:table-row'){if(close||self){row+=close?repN(rowAttrs,'rows'):repN(attrs,'rows')}else{rowAttrs=attrs;cur=row;col=1}continue}
   if(tag==='table:table-cell'||tag==='table:covered-table-cell'){
    if(close){cellOpen=false;col+=cellN;continue}
    cstart=col;cellN=repN(attrs,'columns');if(self){col+=cellN;cellOpen=false}else cellOpen=true;continue;
   }
   if(tag==='draw:g'){if(close)nest=Math.max(0,nest-1);else if(!self)nest++;continue}
   // draw:frame
   if(close){nest=Math.max(0,nest-1);continue}
   let body='';
   if(!self){
    const e=t.indexOf('</draw:frame>',re.lastIndex);
    if(e<0&&!final){carry=m.index;break}
    body=t.slice(re.lastIndex,e<0?t.length:e);
   }
   const fi=ord++,topLevel=nest===0;
   if(!self)nest++;
   if(!topLevel||out.length>=max)continue;
   if(!inShapes&&!cellOpen)continue;
   const hm=/xlink:href="([^"]+)"/.exec(body),bm=/<office:binary-data>([\s\S]*?)<\/office:binary-data>/.exec(body);
   const w=lenPt(attr(attrs,'svg:width')),h=lenPt(attr(attrs,'svg:height'));if(!(w>0&&h>0))continue;
   const o={width:w,height:h,name:attr(attrs,'draw:name')||'',index:fi,anchor:attr(attrs,'text:anchor-type')||'',zIndex:attr(attrs,'draw:z-index'),styleName:attr(attrs,'draw:style-name'),open:attrs};
   if(inShapes)o.abs={x:lenPt(attr(attrs,'svg:x')),y:lenPt(attr(attrs,'svg:y'))};
   else o.from={col:cstart-1,row:cur-1,dx:lenPt(attr(attrs,'svg:x')),dy:lenPt(attr(attrs,'svg:y'))};
   if(hm&&!/^(https?:|file:|\/\/)/.test(hm[1])){o.part=hm[1].replace(/^\.\//,'');o.mime=mimeOfName(o.part)}
   else if(bm){const d=unb64(bm[1]);o.data=d;o.mime=d[0]===0x89?'image/png':d[0]===0xff?'image/jpeg':d[0]===0x47?'image/gif':d[0]===0x42?'image/bmp':d[0]===0x52?'image/webp':/^\s*(<\?xml|<svg)/.test(new TextDecoder().decode(d.subarray(0,64)))?'image/svg+xml':null}
   if(!o.mime)continue;
   o.z=o.zIndex!=null&&o.zIndex!==''?+o.zIndex:fi;o.crop={l:0,t:0,r:0,b:0};
   if(o.styleName&&styles?.get(o.styleName)&&/fo:clip=/.test(styles.get(o.styleName).xml))crops.push(o);
   out.push(o);
   void final;
  }
  if(carry>=0)return carry;
  // an unfinished tag at the end: carry it over
  const lt=t.lastIndexOf('<');return lt>=0&&t.indexOf('>',lt)<0?lt:t.length;
 };
 const reader=stream.getReader();
 for(;;){
  const {done:d,value}=await reader.read();
  if(d)break;
  buf+=dec.decode(value,{stream:true});
  if(!bodyStarted){const i=buf.indexOf('<office:body');if(i<0){head+=buf;buf='';continue}head+=buf.slice(0,i);buf=buf.slice(i)}
  const keep=await handle(buf,false);
  if(done){try{await reader.cancel()}catch{}break}
  buf=buf.slice(keep);
 }
 if(!done&&buf)await handle(buf,true);
 for(const o of crops){const by=o.data||(pkg&&o.part?await pkg.read(o.part):null);o.crop=cropOfFrame(o.open,styles,naturalPt(by))}
 out.bytes=async o=>o.data||(pkg?await pkg.read(o.part):null);
 return out;
}
