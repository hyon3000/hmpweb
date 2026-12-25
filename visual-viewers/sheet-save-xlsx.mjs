// Spreadsheet save, Excel side: patch an existing .xlsx/.xlsm/.xltx package (cell edits + pictures) or build a new .xlsx from cells.
// Pure functions over a small package object (ZipPkg = source file + replaced parts, MemPkg = parts held in memory): no worker, no DOM.
import {readDirectory,readEntry,entryChunks,writePatched,crc32} from './doc-edit-zip.mjs?v=677f8fd7';
import {deflate} from './office-region/flate.mjs?v=7806cbf2';
import {resolvePart,relPart} from './office-region/ooxml-parts.mjs?v=328752b0';
import {zipBlob} from './office-region/zip-build.mjs?v=36bc7e2a';
import {dmlPicXml} from './doc-picture-xml.mjs?v=4a4b4283';
import {drawingTarget,picIsDirect,splitDrawing,joinDrawing,picId,parseId,cellPos,cropOf,editAnchor,dropRelAndMedia,applyZ} from './sheet-pic-xlsx.mjs?v=039290f0';

const td=new TextDecoder(),te=new TextEncoder();
export const MAXPART=160*1048576;   // one decompressed part (a sheet) that may be held as text while it is patched
export class SaveLimit extends Error{constructor(m){super(m);this.limit=true}}
export const txt=b=>b?td.decode(b):null;
export const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// characters XML 1.0 cannot hold are dropped from text written into a part
export const xmlText=s=>String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'');
export const colLetters=n=>{let s='';while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s};
export const colNumber=s=>{let c=0;for(let i=0;i<s.length;i++)c=c*26+s.charCodeAt(i)-64;return c};

export class ZipPkg{
 constructor(dir){this.dir=dir;this.repl=new Map()}
 static async open(file){return new ZipPkg(await readDirectory(file))}
 has(n){return this.repl.has(n)?this.repl.get(n)!==null:this.dir.byName.has(n)}
 async read(n){if(this.repl.has(n)){const v=this.repl.get(n);if(typeof v==='function'){const parts=[];let size=0;for await(const c of v()){size+=c.length;if(size>MAXPART)throw new SaveLimit('This sheet is too large to save with changes here. Please use a smaller sheet.');parts.push(c)}return new Uint8Array(await new Blob(parts).arrayBuffer())}return v}try{return await readEntry(this.dir,n,MAXPART)}catch(e){if(e?.message==='too large')throw new SaveLimit('This sheet is too large to save with changes here. Please use a smaller sheet.');throw e}}
 write(n,b){this.repl.set(n,typeof b==='string'?te.encode(b):b)}
 // pipe(name, fn): the part becomes fn(its old bytes as an async iterable) -> async iterable of bytes, run while the file is written (nothing is held whole)
 pipe(n,fn){
  const prev=this.repl.get(n);
  if(prev===null||(prev===undefined&&!this.dir.byName.has(n)))throw new Error('no such part');
  const src=typeof prev==='function'?prev:prev?async function*(){yield prev}:()=>entryChunks(this.dir,n);
  this.repl.set(n,()=>fn(src()));
 }
 remove(n){this.repl.set(n,null)} // a part nothing uses any more: writePatched leaves it out of the saved file
 names(){return [...new Set([...this.dir.byName.keys(),...this.repl.keys()])].filter(n=>this.has(n))}
 flush(write,signal){return writePatched(this.dir,this.repl,write,signal)}
}
export class MemPkg{
 constructor(){this.map=new Map()}
 has(n){return this.map.has(n)}
 async read(n){return this.map.get(n)||null}
 write(n,b){this.map.set(n,typeof b==='string'?te.encode(b):b)}
 async pipe(n,fn){const parts=[];async function* one(b){yield b}for await(const c of fn(one(this.map.get(n)||new Uint8Array(0))))parts.push(c);this.map.set(n,new Uint8Array(await new Blob(parts).arrayBuffer()))}
 remove(n){this.map.delete(n)}
 names(){return [...this.map.keys()]}
 // every part deflated; the zip is built as a Blob and handed over in slices
 async flush(write,signal){
  const entries=[];
  for(const [name,data] of this.map){signal?.throwIfAborted();let method=8,body=await deflate(data,{raw:true});if(!body||body.length>=data.length){method=0;body=data}entries.push({name,data:body,method,usize:data.length,checksum:crc32(data)})}
  const blob=zipBlob(entries,4*1024**3-1,{limit:'This workbook is too large to save with pictures here.',budget:'This workbook is too large to save with pictures here.'});
  for(let o=0;o<blob.size;o+=4<<20)await write(blob.slice(o,Math.min(blob.size,o+(4<<20))));
  return blob.size;
 }
}

const REL_NS='http://schemas.openxmlformats.org/package/2006/relationships';
const T_DRAWING='http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing',T_IMAGE='http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const XML_DECL='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
function relsAdd(xml,id,type,target){
 const rel=`<Relationship Id="${id}" Type="${type}" Target="${esc(target)}"/>`;
 if(!xml)return `${XML_DECL}<Relationships xmlns="${REL_NS}">${rel}</Relationships>`;
 if(/<\/Relationships\s*>/.test(xml))return xml.replace(/<\/Relationships\s*>/,rel+'</Relationships>');
 return xml.replace(/<Relationships\b([^>]*?)\/>/,`<Relationships$1>${rel}</Relationships>`);
}
const nextRid=xml=>{let m=0;for(const x of (xml||'').matchAll(/\bId="rId(\d+)"/g))m=Math.max(m,+x[1]);return 'rId'+(m+1)};
function ctDefault(ct,ext,mime){return new RegExp(`<Default\\b[^>]*\\bExtension="${ext}"`,'i').test(ct)?ct:ct.replace(/(<Types\b[^>]*>)/,`$1<Default Extension="${ext}" ContentType="${mime}"/>`)}
function ctOverride(ct,part,type){return ct.includes(`PartName="/${part}"`)?ct:ct.replace(/<\/Types\s*>/,`<Override PartName="/${part}" ContentType="${type}"/></Types>`)}

/* ------------------------------------------------------------------ styles: a number format for typed dates / percentages */
function styleAdder(stylesXml){
 let xml=stylesXml,count=0;const cache=new Map();
 return {
  get xml(){return xml},get changed(){return count>0},
  index(code){
   if(!xml)return null;if(cache.has(code))return cache.get(code);
   const builtin={'0%':9,'0.00%':10}[code];let id=builtin;
   if(id===undefined){
    let max=163;for(const m of xml.matchAll(/<numFmt\b[^>]*\bnumFmtId="(\d+)"/g))max=Math.max(max,+m[1]);id=max+1;
    const nf=`<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`;
    if(/<numFmts\b[^>]*\bcount="(\d+)"/.test(xml))xml=xml.replace(/(<numFmts\b[^>]*\bcount=")(\d+)(")/,(_,a,n,b)=>a+(+n+1)+b).replace(/<\/numFmts>/,nf+'</numFmts>');
    else if(/<numFmts\b[^>]*\/>/.test(xml))xml=xml.replace(/<numFmts\b([^>]*?)\/>/,`<numFmts count="1">${nf}</numFmts>`);
    else if(/<numFmts\b/.test(xml))xml=xml.replace(/<\/numFmts>/,nf+'</numFmts>');
    else xml=xml.replace(/(<styleSheet\b[^>]*>)/,`$1<numFmts count="1">${nf}</numFmts>`);
   }
   const xf=`<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`;
   const m=/<cellXfs\b[^>]*\bcount="(\d+)"[^>]*>/.exec(xml);let idx;
   if(m){idx=+m[1];xml=xml.replace(/(<cellXfs\b[^>]*\bcount=")(\d+)(")/,(_,a,n,b)=>a+(+n+1)+b).replace(/<\/cellXfs>/,xf+'</cellXfs>')}
   else if(/<cellXfs\b[^>]*\/>/.test(xml)){idx=0;xml=xml.replace(/<cellXfs\b[^>]*\/>/,`<cellXfs count="1">${xf}</cellXfs>`)}
   else {cache.set(code,null);return null}
   count++;cache.set(code,idx);return idx;
  },
 };
}

/* ------------------------------------------------------------------ cells */
// o: {kind:'e'|'s'|'n'|'b'|'f', v, f, fmt:{code}}; sIdx: style index to write or null
export function xlsxCell(ref,o,sIdx){
 const s=sIdx!=null?` s="${sIdx}"`:'';
 switch(o.kind){
  case 'e':return `<c r="${ref}"${s}/>`;
  case 'b':return `<c r="${ref}"${s} t="b"><v>${o.v?1:0}</v></c>`;
  case 'n':return `<c r="${ref}"${s}><v>${Number.isFinite(o.v)?o.v:0}</v></c>`;
  case 'f':{const c=o.cached,f=`<f>${esc(xmlText(o.f))}</f>`;
   if(typeof c==='number'&&Number.isFinite(c))return `<c r="${ref}"${s}>${f}<v>${c}</v></c>`;
   if(typeof c==='boolean')return `<c r="${ref}"${s} t="b">${f}<v>${c?1:0}</v></c>`;
   if(typeof c==='string')return `<c r="${ref}"${s} t="str">${f}<v>${esc(xmlText(c))}</v></c>`;
   return `<c r="${ref}"${s}>${f}</c>`}
  case 'err':return `<c r="${ref}"${s} t="e"><v>${esc(o.v)}</v></c>`;
  default:{const t=xmlText(o.v??'');return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(t).replace(/&quot;/g,'"')}</t></is></c>`}
 }
}
// edits: Map(row -> Map(col -> fn(oldOpenTag|null) => cell xml)); rows and columns are 1-based. Returns the new sheet XML.
export function patchSheetData(xml,edits){
 const a=xml.search(/<sheetData\b/);if(a<0)throw new Error('no sheetData');
 const openEnd=xml.indexOf('>',a);let head,inner,tail;
 if(xml[openEnd-1]==='/'){head=xml.slice(0,openEnd-1).replace(/\s*$/,'')+'>';inner='';tail='</sheetData>'+xml.slice(openEnd+1)}
 else{const b=xml.indexOf('</sheetData>',openEnd);if(b<0)throw new Error('bad sheetData');head=xml.slice(0,openEnd+1);inner=xml.slice(openEnd+1,b);tail=xml.slice(b)}
 const pend=[...edits.keys()].sort((x,y)=>x-y);let pi=0,last=0,implicit=0;const out=[];
 const sortedCells=(r,list,ops)=>{
  for(const [c,fn] of ops){const i=list.findIndex(x=>x.col===c),old=i>=0?list[i].open:null,x={col:c,xml:fn(old)};if(i>=0)list[i]=x;else list.push(x)}
  list.sort((p,q)=>p.col-q.col);return list.map(x=>x.xml).join('');
 };
 const newRow=r=>`<row r="${r}">${sortedCells(r,[],edits.get(r))}</row>`;
 for(const m of inner.matchAll(/<row\b([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g)){
  const ra=/\br="(\d+)"/.exec(m[1]),r=ra?+ra[1]:implicit+1;implicit=r;
  out.push(inner.slice(last,m.index));last=m.index+m[0].length;
  while(pi<pend.length&&pend[pi]<r)out.push(newRow(pend[pi++]));
  if(pi<pend.length&&pend[pi]===r){
   const ops=edits.get(r);pi++;const list=[];let ic=0;
   for(const cm of (m[3]||'').matchAll(/<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g)){const rc=/\br="([A-Z]+)\d+"/.exec(cm[1]),col=rc?colNumber(rc[1]):ic+1;ic=col;list.push({col,xml:cm[0],open:'<c'+cm[1]+'>'})}
   const attrs=m[1].replace(/\s+spans="[^"]*"/,'');
   out.push(`<row${attrs}>${sortedCells(r,list,ops)}</row>`);
  }else out.push(m[0]);
 }
 out.push(inner.slice(last));
 while(pi<pend.length)out.push(newRow(pend[pi++]));
 return head+out.join('')+tail;
}
function updateDimension(xml,maxR,maxC){
 const m=/<dimension\b([^>]*?)\bref="([^"]*)"/.exec(xml);if(!m)return xml;
 const p=/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(m[2]);if(!p)return xml;
 const c1=colNumber(p[1]),r1=+p[2],c2=Math.max(p[3]?colNumber(p[3]):c1,maxC),r2=Math.max(p[4]?+p[4]:r1,maxR);
 return xml.replace(m[0],`<dimension${m[1]}ref="${colLetters(c1)}${r1}:${colLetters(c2)}${r2}"`);
}
// the schema's slot for <drawing>: before these (CT_Worksheet order), otherwise at the end
const AFTER_DRAWING=['legacyDrawing','legacyDrawingHF','drawingHF','picture','oleObjects','controls','webPublishItems','tableParts','extLst'];
const R_NS='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const drawingTag=rid=>`<drawing r:id="${rid}"/>`;
// the tag goes into the text that follows </sheetData> (the head of a worksheet never holds any of these elements)
function insertDrawingTail(tail,rid){
 let at=-1;for(const n of AFTER_DRAWING){const i=tail.search(new RegExp(`<${n}[\\s>/]`));if(i>=0&&(at<0||i<at))at=i}
 if(at<0)at=tail.lastIndexOf('</worksheet>');
 if(at<0)throw new Error('bad worksheet');
 return tail.slice(0,at)+drawingTag(rid)+tail.slice(at);
}
const withRNs=head=>/<worksheet\b[^>]*\sxmlns:r=/.test(head)?head:head.replace(/<worksheet\b/,`<worksheet xmlns:r="${R_NS}"`);
// Streamed: the sheet passes through unchanged up to </sheetData> (only its root tag may gain xmlns:r), and only the small text after it is held.
export async function* insertDrawingStream(src,rid){
 const dec=new TextDecoder(),enc=new TextEncoder();let buf='',phase=0,opened=false;const TAILMAX=64*1048576,HEADMAX=16*1048576;let tail='';
 const tooBig=()=>new SaveLimit('This sheet is too large to save with changes here. Please use a smaller sheet.');
 const feed=async function*(text){
  buf+=text;
  if(phase===0){
   const m=/<sheetData(?=[\s>/])/.exec(buf);
   if(!m){if(buf.length>HEADMAX)throw tooBig();return}
   yield enc.encode(withRNs(buf.slice(0,m.index)));buf=buf.slice(m.index);phase=1;
  }
  if(phase===1){
   if(!opened){
    const sc=/^<sheetData\b[^>]*?\/>/.exec(buf);
    if(sc){yield enc.encode(sc[0]);tail=buf.slice(sc[0].length);buf='';phase=2;return}
    if(!/^<sheetData\b[^>]*>/.test(buf)){if(buf.length<65536)return;throw new Error('bad worksheet')}   // the opening tag itself is not complete yet
    opened=true;
   }
   const e=buf.indexOf('</sheetData>');
   if(e>=0){const end=e+'</sheetData>'.length;yield enc.encode(buf.slice(0,end));tail=buf.slice(end);buf='';phase=2;return}
   const keep=Math.min(buf.length,16);yield enc.encode(buf.slice(0,buf.length-keep));buf=buf.slice(buf.length-keep);return;
  }
  tail+=buf;buf='';if(tail.length>TAILMAX)throw tooBig();
 };
 for await(const c of src)yield*feed(dec.decode(c,{stream:true}));
 yield*feed(dec.decode());
 if(phase===0){yield enc.encode(withRNs(insertDrawingTail(buf,rid)));return}   // no sheetData at all: the whole (small) text
 if(phase===1)throw new Error('bad worksheet');
 yield enc.encode(insertDrawingTail(tail,rid));
}

/* ------------------------------------------------------------------ pictures */
export const EMU_PER_PT=12700;
const emu=pt=>Math.max(0,Math.round(pt*EMU_PER_PT));
// One oneCellAnchor holding a picture (the picture element itself is doc-picture-xml.mjs's one builder).
function anchorXml(p,id,rid,n){
 const at=p.at,cx=emu(p.width),cy=emu(p.height);
 return `<xdr:oneCellAnchor xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`+
  `<xdr:from><xdr:col>${at.col}</xdr:col><xdr:colOff>${emu(at.dx||0)}</xdr:colOff><xdr:row>${at.row}</xdr:row><xdr:rowOff>${emu(at.dy||0)}</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/>`+
  withCrop(dmlPicXml({style:'xdr',id,name:`Picture ${n}`,descr:xmlText(p.image.name||''),rid,cx,cy,crop:p.crop}),p.crop)+`<xdr:clientData/></xdr:oneCellAnchor>`;
}
// a crop on a new picture: a:srcRect after the blip (unless the shared builder already wrote one)
function withCrop(xml,c){
 const f=k=>Math.round(Math.max(0,c?.[k]||0)*100000);
 if(!c||!(f('l')||f('t')||f('r')||f('b'))||/srcRect/.test(xml))return xml;
 return xml.replace(/(<a:blip\b[^>]*?\/>)/,`$1<a:srcRect${['l','t','r','b'].map(k=>f(k)?` ${k}="${f(k)}"`:'').join('')}/>`);
}
const imgExt=m=>m==='image/png'?'png':'jpg';
async function addPictures(pkg,ct,sheetPart,list,counters){
 const relsName=relPart(sheetPart);let sheetRels=txt(await pkg.read(relsName));
 let drawingPart=await drawingPartOf(pkg,sheetPart);
 let dxml;
 if(drawingPart){dxml=txt(await pkg.read(drawingPart))}
 else{
  let n=1;for(const x of pkg.names()){const m=/^xl\/drawings\/drawing(\d+)\.xml$/.exec(x);if(m)n=Math.max(n,+m[1]+1)}
  drawingPart=`xl/drawings/drawing${n}.xml`;
  const rid=nextRid(sheetRels);
  sheetRels=relsAdd(sheetRels,rid,T_DRAWING,'../drawings/drawing'+n+'.xml');
  ct=ctOverride(ct,drawingPart,'application/vnd.openxmlformats-officedocument.drawing+xml');
  dxml=`${XML_DECL}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"></xdr:wsDr>`;
  pkg.write(relsName,sheetRels);await pkg.pipe(sheetPart,src=>insertDrawingStream(src,rid));
 }
 const dRels=relPart(drawingPart);let drels=txt(await pkg.read(dRels));
 let id=1;for(const m of dxml.matchAll(/<(?:\w+:)?cNvPr\b[^>]*?\bid="(\d+)"/g))id=Math.max(id,+m[1]+1);
 let add='';
 for(const p of list){
  const ext=imgExt(p.image.mime);
  let k=counters.media;for(;;k++)if(!pkg.has(`xl/media/image${k}.png`)&&!pkg.has(`xl/media/image${k}.jpg`)&&!pkg.has(`xl/media/image${k}.jpeg`))break;
  counters.media=k+1;
  const name=`xl/media/image${k}.${ext}`;pkg.write(name,p.image.bytes);
  ct=ctDefault(ct,ext,p.image.mime);
  const rid=nextRid(drels);drels=relsAdd(drels,rid,T_IMAGE,'../media/image'+k+'.'+ext);
  add+=anchorXml(p,id,rid,id);id++;
 }
 pkg.write(dRels,drels);
 const close=/<\/(?:\w+:)?wsDr\s*>\s*$/.exec(dxml);
 if(close)dxml=dxml.slice(0,close.index)+add+dxml.slice(close.index);
 else{const sc=/<(?:\w+:)?wsDr\b([^>]*?)\/>\s*$/.exec(dxml);if(!sc)throw new Error('bad drawing');const pre=/^<(\w+:)?wsDr/.exec(sc[0])[1]||'';dxml=dxml.slice(0,sc.index)+`<${pre}wsDr${sc[1]}>${add}</${pre}wsDr>`}
 pkg.write(drawingPart,dxml);
 return ct;
}


/* ------------------------------------------------------------------ pictures the file already holds: edits and stacking */
async function drawingPartOf(pkg,sheetPart){
 const p=drawingTarget(sheetPart,txt(await pkg.read(relPart(sheetPart))));return p&&pkg.has(p)?p:null;
}
// Runs after the new pictures of the sheet were appended: edits the old anchors (ids by their index in the file), then stacks everything.
async function finishDrawing(pkg,sheetPart,sheet,{list,ops,newKeys}){
 const dp=await drawingPartOf(pkg,sheetPart);if(!dp){if(list.length)throw new Error('This picture is no longer in the sheet.');return}
 const d=splitDrawing(txt(await pkg.read(dp)));if(!d)throw new Error('bad drawing');
 const base=d.kids.length-newKeys.length,byIdx=new Map();
 for(const e of list){const p=parseId(e.id);if(p&&p.part===dp&&p.index<base)byIdx.set(p.index,e)}
 const rids=[];let removed=0,items=[];
 d.kids.forEach((k,i)=>{
  const id=i>=base?newKeys[i-base]:picId(sheet,dp,i),e=byIdx.get(i);
  if(!e){items.push({id,xml:k});return}
  if(e.deleted){removed++;const m=/<(?:\w+:)?blip\b[^>]*?\b\w+:embed="([^"]+)"/.exec(k);if(m)rids.push(m[1]);return}
  items.push({id,xml:editAnchor(k,e)});
 });
 if(ops.length)items=applyZ(items,ops);
 d.kids=items.map(x=>x.xml);pkg.write(dp,joinDrawing(d));
 if(removed)await dropRelAndMedia(pkg,dp,rids,d.kids);
}

/* ------------------------------------------------------------------ patch an existing workbook */
// edits: Map(sheetIndex -> array of {r,c,kind,v,f,fmt}); pictures: array of Picture; sheetParts: part names in tab order
export async function patchXlsx(pkg,{sheetParts,edits,pictures,picEdits}){
 let ct=txt(await pkg.read('[Content_Types].xml'));if(!ct)throw new Error('not an xlsx package');
 const styles=styleAdder(txt(await pkg.read('xl/styles.xml')));
 const byPic=new Map();for(const p of pictures||[]){if(!sheetParts[p.at.sheet])throw new Error('picture sheet out of range');if(!byPic.has(p.at.sheet))byPic.set(p.at.sheet,[]);byPic.get(p.at.sheet).push(p)}
 const exist=new Map(),zops=new Map();   // sheet -> edits of pictures the file holds / stacking ops
 for(const e of picEdits?.pictures||[]){const p=parseId(e.id);if(!p||!sheetParts[p.sheet])throw new Error('This picture is no longer in the sheet.');if(!exist.has(p.sheet))exist.set(p.sheet,[]);exist.get(p.sheet).push(e)}
 for(const o of picEdits?.zorder||[]){
  const p=parseId(o.id),s=p?p.sheet:Number.isInteger(o.page)?o.page:null;
  if(s==null||!sheetParts[s])continue;if(!zops.has(s))zops.set(s,[]);zops.get(s).push(o);
 }
 const sheets=new Set([...byPic.keys(),...exist.keys(),...zops.keys(),...[...edits.keys()].filter(s=>edits.get(s).length)]);
 const counters={media:1};let anyFormula=false,anyEdit=false;
 for(const s of [...sheets].sort((a,b)=>a-b)){
  const part=sheetParts[s];if(!part)continue;
  const list=edits.get(s)||[];
  if(list.length){
   anyEdit=true;let xml=txt(await pkg.read(part));const m=new Map();let maxR=0,maxC=0;
   for(const o of list){
    if(o.kind==='f')anyFormula=true;
    if(!m.has(o.r))m.set(o.r,new Map());maxR=Math.max(maxR,o.r);maxC=Math.max(maxC,o.c);
    const ref=colLetters(o.c)+o.r,si=o.fmt?.code?styles.index(o.fmt.code):null;
    m.get(o.r).set(o.c,old=>{const om=old&&/\ss="(\d+)"/.exec(old);return xlsxCell(ref,o,si!=null?si:om?+om[1]:null)});
   }
   xml=updateDimension(patchSheetData(xml,m),maxR,maxC);pkg.write(part,xml);
  }
  if(byPic.has(s))ct=await addPictures(pkg,ct,part,byPic.get(s),counters);
  if(exist.has(s)||zops.has(s)){
   const ops=(zops.get(s)||[]).filter(o=>(o.page==null||o.page===s));
   if(exist.has(s)||ops.length)await finishDrawing(pkg,part,s,{list:exist.get(s)||[],ops,newKeys:(byPic.get(s)||[]).map(p=>p.key||null)});
  }
 }
 pkg.write('[Content_Types].xml',ct);
 if(styles.changed)pkg.write('xl/styles.xml',styles.xml);
 if(anyEdit){
  // a calc chain naming cells that no longer hold formulas makes Excel "repair" the file: leave an empty (valid) chain
  if(pkg.has('xl/calcChain.xml'))pkg.write('xl/calcChain.xml',`${XML_DECL}<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>`);
  if(anyFormula&&pkg.has('xl/workbook.xml')){
   let wb=txt(await pkg.read('xl/workbook.xml'));
   if(/<calcPr\b/.test(wb))wb=/<calcPr\b[^>]*\bfullCalcOnLoad=/.test(wb)?wb.replace(/(<calcPr\b[^>]*\bfullCalcOnLoad=")[^"]*"/,'$11"'):wb.replace(/<calcPr\b/,'<calcPr fullCalcOnLoad="1"');
   else{let at=-1;for(const n of ['oleSize','customWorkbookViews','pivotCaches','smartTagPr','smartTagTypes','webPublishing','fileRecoveryPr','webPublishObjects','extLst']){const i=wb.search(new RegExp(`<${n}[\\s>/]`));if(i>=0&&(at<0||i<at))at=i}if(at<0)at=wb.lastIndexOf('</workbook>');if(at>=0)wb=wb.slice(0,at)+'<calcPr fullCalcOnLoad="1"/>'+wb.slice(at)}
   pkg.write('xl/workbook.xml',wb);
  }
 }
}

/* ------------------------------------------------------------------ build a new workbook from cells (xls, csv, tsv sources) */
// sheets: [{name, rows, cols, colW?:{col0:px}}]; readCells(s,r1,r2,c1,c2) -> [{r,c,v,f?,fmt?:{code}}] (1-based, v number|string|boolean|{err}|null)
export async function buildXlsx(pkg,{sheets,readCells,maxCells=6e6,signal,onProgress}){
 const styles=styleAdder(`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
 let total=0;
 for(let s=0;s<sheets.length;s++){
  const {rows,cols}=sheets[s],C=Math.max(1,cols),per=Math.max(1,Math.floor(20000/C)),parts=[];let maxR=0,maxC=0;
  for(let a=1;a<=rows;a+=per){
   signal?.throwIfAborted();const b=Math.min(rows,a+per-1),got=await readCells(s,a,b,1,C),byRow=new Map();
   for(const x of got){if(x.v==null&&!x.f)continue;(byRow.get(x.r)||byRow.set(x.r,[]).get(x.r)).push(x)}
   total+=got.length;if(total>maxCells)throw new SaveLimit('This spreadsheet is too large to save as an Excel workbook with pictures here.');
   for(const r of [...byRow.keys()].sort((p,q)=>p-q)){
    const cs=byRow.get(r).sort((p,q)=>p.c-q.c);let line=`<row r="${r}">`;
    for(const x of cs){
     const ref=colLetters(x.c)+r,si=x.fmt?.code&&x.fmt.code!=='General'?styles.index(x.fmt.code):null;
     const v=x.v,o=x.f?{kind:'f',f:x.f,cached:x.v}:typeof v==='number'?{kind:'n',v}:typeof v==='boolean'?{kind:'b',v}:v&&typeof v==='object'?{kind:'err',v:v.err}:{kind:'s',v};
     line+=xlsxCell(ref,o,si);if(x.r>maxR)maxR=x.r;if(x.c>maxC)maxC=x.c;
    }
    parts.push(line+'</row>');
   }
   onProgress?.(Math.round((s+b/Math.max(1,rows))/sheets.length*100));
  }
  const colW=sheets[s].colW||{},ck=Object.keys(colW).map(Number).sort((p,q)=>p-q);
  const colsXml=ck.length?'<cols>'+ck.map(k=>`<col min="${k+1}" max="${k+1}" width="${Math.max(1,(colW[k]-5)/7).toFixed(2)}" customWidth="1"/>`).join('')+'</cols>':'';
  const dim=maxR?`<dimension ref="A1:${colLetters(maxC)}${maxR}"/>`:'<dimension ref="A1"/>';
  pkg.write(`xl/worksheets/sheet${s+1}.xml`,`${XML_DECL}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${dim}<sheetViews><sheetView workbookViewId="0"${s===0?' tabSelected="1"':''}/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${colsXml}<sheetData>${parts.join('')}</sheetData></worksheet>`);
 }
 const used=new Set();
 const nm=(n,i)=>{let b=xmlText(String(n||'Sheet'+(i+1))).replace(/[\\/?*[\]:]/g,'_').slice(0,31)||'Sheet'+(i+1),k=b,j=2;while(used.has(k.toLowerCase()))k=b.slice(0,28)+'~'+j++;used.add(k.toLowerCase());return k};
 pkg.write('[Content_Types].xml',`${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
 pkg.write('_rels/.rels',`${XML_DECL}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
 pkg.write('xl/workbook.xml',`${XML_DECL}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s,i)=>`<sheet name="${esc(nm(s.name,i))}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
 pkg.write('xl/_rels/workbook.xml.rels',`${XML_DECL}<Relationships xmlns="${REL_NS}">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
 pkg.write('xl/styles.xml',styles.xml);
}
export const builtSheetParts=n=>Array.from({length:n},(_,i)=>`xl/worksheets/sheet${i+1}.xml`);
export {addPictures as addXlsxPicturesToSheet};

/* ------------------------------------------------------------------ read the pictures of a sheet (display and checks) */
const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',bmp:'image/bmp',webp:'image/webp',svg:'image/svg+xml'};
export const mimeOfName=n=>MIME[(n.split('.').pop()||'').toLowerCase()]||null;
// -> [{from:{col,row,dx,dy} (0-based cell, pt offsets), width, height (pt) | to:{col,row,dx,dy} for two-cell anchors, part, name}]
export async function readXlsxPictures(pkgOrFile,sheetPart,{max=2000}={}){
 const pkg=typeof pkgOrFile.read==='function'?pkgOrFile:await ZipPkg.open(pkgOrFile);
 const dpart=drawingTarget(sheetPart,txt(await pkg.read(relPart(sheetPart))));if(!dpart)return [];
 const dxml=txt(await pkg.read(dpart));if(!dxml)return [];
 const drels=txt(await pkg.read(relPart(dpart)))||'',out=[];
 const attr=(s,n)=>{const m=new RegExp(`\\b${n}="([^"]*)"`).exec(s);return m?m[1]:null};
 const num=(x,t)=>{const m=new RegExp(`<(?:\\w+:)?${t}>\\s*(-?\\d+)\\s*</`).exec(x);return m?+m[1]:0};
 const pos=cellPos;
 const sp=splitDrawing(dxml);if(!sp)return [];
 sp.kids.forEach((kid,index)=>{
  const am=/^<(?:\w+:)?(oneCellAnchor|twoCellAnchor|absoluteAnchor)\b/.exec(kid);if(!am||out.length>=max)return;
  const kindA=am[1],body=kid;if(!picIsDirect(kid))return;const pm=/<(?:\w+:)?pic\b[\s\S]*?<\/(?:\w+:)?pic>/.exec(body);if(!pm)return;
  const em=/<(?:\w+:)?blip\b[^>]*?\b\w+:embed="([^"]+)"/.exec(pm[0]);if(!em)return;
  const rr=new RegExp(`<Relationship\\b[^>]*\\bId="${em[1]}"[^>]*>`).exec(drels),t2=rr&&/\bTarget="([^"]+)"/.exec(rr[0]);if(!t2)return;
  let part;try{part=resolvePart(dpart,t2[1])}catch{return}
  const mime=mimeOfName(part);if(!mime)return;
  const nm=/<(?:\w+:)?cNvPr\b([^>]*)>/.exec(pm[0]);
  const fm=/<(?:\w+:)?from>([\s\S]*?)<\/(?:\w+:)?from>/.exec(body);
  const o={part,mime,name:nm?attr(nm[1],'descr')||attr(nm[1],'name')||'':'',index,drawing:dpart,anchor:kindA,crop:cropOf(pm[0]),z:index,locked:/\blocked="1"/.test(nm?nm[0]:''),group:false};
  if(kindA==='absoluteAnchor'){const pp=/<(?:\w+:)?pos\b[^>]*>/.exec(body);o.abs={x:pp?+attr(pp[0],'x')/EMU_PER_PT:0,y:pp?+attr(pp[0],'y')/EMU_PER_PT:0}}
  else if(!fm)return;else o.from=pos(fm[1]);
  if(kindA==='twoCellAnchor'){const to=/<(?:\w+:)?to>([\s\S]*?)<\/(?:\w+:)?to>/.exec(body);if(!to)return;o.to=pos(to[1])}
  if(kindA!=='twoCellAnchor'){const ex=/<(?:\w+:)?ext\b[^>]*>/.exec(body);if(!ex)return;o.width=+attr(ex[0],'cx')/EMU_PER_PT;o.height=+attr(ex[0],'cy')/EMU_PER_PT}
  out.push(o);
 });
 out.bytes=async x=>pkg.read(typeof x==='string'?x:x.part);
 return out;
}
