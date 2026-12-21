// HMP experimental XLSX visible-region reader. No full-file reads, no external services.
// Scope: explicit worksheet cell rectangle, cached cell values. NOT an Excel print-layout engine.
import {prefixCacheFor} from './zip-prefix-cache.mjs';
const td=new TextDecoder('utf-8',{fatal:true});
const LIMIT=1024*1024, MAX_CELLS=4096, MAX_VALUE=65536;
const check=(x,msg)=>{if(!x)throw new Error(msg)};
const u16=(b,o)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint16(o,true);
const u32=(b,o)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(o,true);
function u64(b,o){const n=new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(o,true);check(n<=BigInt(Number.MAX_SAFE_INTEGER),'ZIP offset too large');return Number(n)}
async function read(file,offset,len,signal){
  signal?.throwIfAborted();check(Number.isSafeInteger(offset)&&Number.isSafeInteger(len)&&offset>=0&&len>=0&&len<=LIMIT&&offset+len<=file.size,'ZIP read bounds');
  const b=new Uint8Array(await file.slice(offset,offset+len).arrayBuffer());signal?.throwIfAborted();return b;
}
export async function openZip(file,signal){
  check(file.size>=22,'Invalid ZIP');
  const at=Math.max(0,file.size-65557),tail=await read(file,at,file.size-at,signal);
  let i=tail.length-22;
  for(;i>=0;i--)if(u32(tail,i)===0x06054b50&&i+22+u16(tail,i+20)===tail.length)break;
  check(i>=0,'ZIP EOCD missing');
  check(u16(tail,i+4)===0&&u16(tail,i+6)===0,'Multi-disk ZIP unsupported');
  let size=u32(tail,i+12),off=u32(tail,i+16),count=u16(tail,i+10);
  if(size===0xffffffff||off===0xffffffff||count===65535){
    const loc=await read(file,at+i-20,20,signal);check(u32(loc,0)===0x07064b50&&u32(loc,4)===0&&u32(loc,16)===1,'Invalid ZIP64 locator');
    const e=await read(file,u64(loc,8),56,signal);check(u32(e,0)===0x06064b50&&u32(e,16)===0&&u32(e,20)===0,'Invalid ZIP64 EOCD');
    count=u64(e,32);size=u64(e,40);off=u64(e,48);
  }
  check(Number.isSafeInteger(off+size)&&off+size<=file.size,'Invalid central directory');
  // Scan central directory, keeping only matching entries. No global entry table.
  async function find(names,expandedBudget,repackLimit){
    const tally=expandedBudget!==undefined;
    const wanted=tally?null:new Set(names),out=new Map();let expanded=0,k=0;
    if(repackLimit!==undefined)check(count<=repackLimit,'Too many ZIP entries for lossless PDF input repacking.');
    let pos=off,cache=null,base=-1;
    async function directoryRead(at,n){
      if(n===0)return new Uint8Array();
      if(cache&&at>=base&&at+n<=base+cache.length)return cache.subarray(at-base,at-base+n);
      if(n>65536)return read(file,at,n,signal);
      base=at;cache=await read(file,at,Math.min(off+size-at,65536),signal);
      check(cache.length>=n,'Truncated central directory');
      return cache.subarray(0,n);
    }
    for(;k<count&&pos<off+size&&(tally||out.size<wanted.size);k++){
      const h=await directoryRead(pos,46);check(u32(h,0)===0x02014b50,'Invalid central directory entry');
      const n=u16(h,28),x=u16(h,30),c=u16(h,32);
      check(pos+46+n+x+c<=off+size,'Truncated central directory');
      const b=await directoryRead(pos+46,n+x);
      const name=td.decode(b.subarray(0,n));pos+=46+n+x+c;
      if(wanted&&!wanted.has(name))continue;
      let usize=u32(h,24),csize=u32(h,20),local=u32(h,42);
      check(u16(h,34)===0,'Multi-disk entry unsupported');
      if([usize,csize,local].includes(0xffffffff)){
        let j=n;for(;j+4<=b.length;){const type=u16(b,j),len=u16(b,j+2);j+=4;check(j+len<=b.length,'Invalid ZIP extra');if(type===1){let p=j;const get=()=>{check(p+8<=j+len,'Invalid ZIP64 extra');const v=u64(b,p);p+=8;return v};if(usize===0xffffffff)usize=get();if(csize===0xffffffff)csize=get();if(local===0xffffffff)local=get();break}j+=len}
        check(![usize,csize,local].includes(0xffffffff),'Missing or ambiguous ZIP64 field');
      }
      check(!(u16(h,8)&1),'Encrypted ZIP unsupported');
      const method=u16(h,10);check(method===0||method===8,'Unsupported ZIP compression');
      if(tally){
        expanded+=usize;
        check(expanded<=expandedBudget,'Expanded document archive exceeds the '+expandedBudget/1048576+' MiB PDF export budget.');
        if(repackLimit!==undefined){
          check(!out.has(name),'Duplicate ZIP entry; cannot repack without changing the package.');
          check(n>0&&!(b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf)&&!name.includes(String.fromCharCode(0)),'Unsupported ZIP entry name for repacking.');
          check(method!==0||csize===usize,'Invalid stored ZIP member size.');
          out.set(name,{local,csize,usize,method,crc:u32(h,16),attributes:u32(h,38)});
        }
      }else out.set(name,{local,csize,usize,method,crc:u32(h,16)});
    }
    if(tally)check(k===count&&pos===off+size,'Incomplete ZIP central directory');
    return out;
  }
  const cacheKey=e=>`${e.local}:${e.csize}:${e.usize}`;
  function canSeek(e,offset){return !!e&&Number.isSafeInteger(offset)&&offset>=0&&offset<=e.usize&&(e.method===0||!!prefixCacheFor(file)?.canSeek(cacheKey(e),e.usize,offset))}
  async function memberStart(entry,expectedName){
    check(entry,'ZIP member not found');
    const h=await read(file,entry.local,30,signal);check(u32(h,0)===0x04034b50,'Invalid local ZIP header');
    check(u16(h,8)===entry.method&&!(u16(h,6)&1),'ZIP header mismatch');
    const start=entry.local+30+u16(h,26)+u16(h,28);
    check(Number.isSafeInteger(start+entry.csize)&&start+entry.csize<=off,'ZIP member out of range');
    if(expectedName!==undefined){
      const name=td.decode(await read(file,entry.local+30,u16(h,26),signal));
      check(name===expectedName,'ZIP local and central names differ; cannot repack the package.');
    }
    return start;
  }
  async function stream(entry,offset=0){
    check(offset===0||canSeek(entry,offset),'ZIP seek unavailable');
    const start=await memberStart(entry);
    function sourceFor(inputSignal,block=65536){
      let pos=start+(entry.method===0?offset:0);
      const source=new ReadableStream({async pull(ctrl){
        try{inputSignal?.throwIfAborted();if(pos>=start+entry.csize){ctrl.close();return}
        const n=Math.min(block,start+entry.csize-pos);const b=await read(file,pos,n,inputSignal);pos+=n;ctrl.enqueue(b)}catch(e){ctrl.error(e)}
      }},{highWaterMark:0});
      return entry.method===8?source.pipeThrough(new DecompressionStream('deflate-raw')):source;
    }
    const cache=entry.method===8?prefixCacheFor(file):null;
    if(cache)return cache.stream(cacheKey(entry),entry.usize,()=>sourceFor(undefined,4096),signal,offset);
    return sourceFor(signal);
  }
  return {find,stream,canSeek,memberStart,assertExpandedBudget:limit=>find(null,limit),
    repackEntries:(limit,maxEntries)=>find(null,limit,maxEntries)};
}
// Shared namespace-aware XML scanner, with OPC root relationship discovery.
import {scanXml,openPackage,attr} from './ooxml-parts.mjs?v=220';
import {getIndex} from './xml-position-index.mjs';
const S=new Set(['http://schemas.openxmlformats.org/spreadsheetml/2006/main','http://purl.oclc.org/ooxml/spreadsheetml/main']);
const R='http://schemas.openxmlformats.org/package/2006/relationships';
async function scan(stream,visit,signal,options){
 return scanXml(stream,t=>{
  if(t.type==='start'&&t.depth===0)check(S.has(t.uri),'Invalid SpreadsheetML namespace');
  if(t.type==='text')return visit({text:t.text});
  if(!S.has(t.uri))return;
  const attrs=Object.create(null);
  for(const a of t.attributes??[])if(!a.uri)attrs[a.local]=a.value;
  return visit({name:t.local,attrs,end:t.type==='end',depth:t.depth});
 },signal,options);
}
export async function discoverSheets(file,signal){
 const pkg=await openPackage(file,signal),sheets=[],rels=new Map();
 await pkg.scanPart(pkg.main,t=>{
  if(t.type==='start'&&S.has(t.uri)&&t.local==='sheet'){
   check(sheets.length<4096,'Too many worksheet records');
   const id=attr(t,'r','id'),name=attr(t,null,'name')??'Sheet';
   check(name.length<=1024,'Sheet name budget');
   if(id)sheets.push({name,id});
  }
 });
 const wanted=new Set(sheets.map(x=>x.id));let sharedPart;
 const i=pkg.main.lastIndexOf('/'),rel=pkg.main.slice(0,i+1)+'_rels/'+pkg.main.slice(i+1)+'.rels';
 const {resolvePart}=await import('./ooxml-parts.mjs?v=220');
 await pkg.scanPart(rel,t=>{
  if(t.type!=='start'||t.uri!==R||t.local!=='Relationship'||attr(t,null,'TargetMode')==='External')return;
  const id=attr(t,null,'Id'),type=attr(t,null,'Type');
  if(type?.endsWith('/worksheet')&&wanted.has(id))rels.set(id,resolvePart(pkg.main,attr(t,null,'Target')));
  if(type?.endsWith('/sharedStrings'))sharedPart=resolvePart(pkg.main,attr(t,null,'Target'));
 });
 return sheets.filter(x=>rels.has(x.id)).map(x=>({name:x.name,sheetPart:rels.get(x.id),sharedPart:sharedPart??'xl/sharedStrings.xml'}));
}

function coord(s){const m=/^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(s??'');if(!m)return null;let c=0;for(const x of m[1])c=c*26+x.charCodeAt(0)-64;const r=+m[2];return r<=1048576&&c<=16384?{r,c}:null}
function boundedAppend(a,b){check(a.length+b.length<=MAX_VALUE,'Cell text exceeds limit');return a+b}
function validRegion(r,cap=MAX_CELLS){check(['r1','r2','c1','c2'].every(k=>Number.isSafeInteger(r[k]))&&r.r1>=1&&r.c1>=1&&r.r2<=1048576&&r.c2<=16384&&r.r2>=r.r1&&r.c2>=r.c1&&(r.r2-r.r1+1)*(r.c2-r.c1+1)<=cap,'Visible region out of bounds (max '+cap+' cells)')}
export async function readRegion(file,region,{sheetPart='xl/worksheets/sheet1.xml',sharedPart='xl/sharedStrings.xml',signal,cap=MAX_CELLS}={}){
  validRegion(region,cap);const zip=await openZip(file,signal),parts=await zip.find([sheetPart,sharedPart]);
  const cells=[],needed=new Set();let totalChars=0;let cell=null,field='',inSheet=false,inRow=false,row=0,col=0,phonetic=0;
  const sheetEntry=parts.get(sheetPart),index=getIndex(file,sheetPart),resume=index.find(region.r1,cp=>zip.canSeek(sheetEntry,cp.offset));
  if(resume){inSheet=true;row=resume.previous}
  let lastMark=resume?.number??-128;
  await scan(await zip.stream(sheetEntry,resume?.offset??0),t=>{
    if(t.text!==undefined){if(cell&&field)cell[field]=boundedAppend(cell[field],t.text);return}
    if(t.name==='sheetData'){inSheet=!t.end;if(t.end)return false;return}
    if(!inSheet)return;
    if(t.name==='row'){inRow=!t.end;if(!t.end){row=t.attrs.r===undefined?row+1:Number(t.attrs.r);check(Number.isSafeInteger(row)&&row>=1&&row<=1048576,'Invalid row reference');col=0;if(row>region.r2)return false;}return}
    if(!inRow)return;
    if(t.name==='c'){
      if(!t.end){const p=t.attrs.r===undefined?{r:row,c:col+1}:coord(t.attrs.r);check(p&&p.c<=16384,'Cell reference invalid');col=p.c;cell=p&&p.r>=region.r1&&p.r<=region.r2&&p.c>=region.c1&&p.c<=region.c2?{...p,type:t.attrs.t??'n',s:t.attrs.s,v:'',text:'',f:'',fsi:undefined}:null;field=''}
      else if(cell){if(cell.type==='s'){const id=Number(cell.v);check(/^\d+$/.test(cell.v)&&Number.isSafeInteger(id),'Invalid shared string index');needed.add(id);cell.id=id}totalChars+=cell.v.length+cell.text.length+cell.f.length;check(totalChars<=2*1024*1024*Math.max(1,cap/MAX_CELLS),'Visible cell text budget exceeded');cells.push(cell);check(cells.length<=cap,'Too many cells');cell=null;field=''}return;
    }
    if(t.name==='rPh'){phonetic+=t.end?-1:1;return}
    if(phonetic)return;
    if(cell&&t.name==='v')field=t.end?'':'v';
    if(cell&&t.name==='f'){field=t.end?'':'f';if(!t.end)cell.fsi=t.attrs.si}
    if(cell&&t.name==='t'&&cell.type==='inlineStr')field=t.end?'':'text';
  },signal,{resume,onCheckpoint(t,snapshot){
    if(t.type!=='start'||!inSheet||!S.has(t.uri)||t.local!=='row'||t.depth!==2)return;
    const number=Number(attr(t,null,'r')??row+1);
    if(number-lastMark>=128&&Number.isSafeInteger(number)&&number>=1&&number<=1048576){
      index.add(number,row,snapshot);lastMark=number;
    }
  }});
  const shared=new Map();
  if(needed.size){let id=-1,collect=false,field=false,text='',phonetic=0;
    const entry=parts.get(sharedPart),siIndex=getIndex(file,sharedPart),target=Math.min(...needed),saved=siIndex.find(target,cp=>zip.canSeek(entry,cp.offset));
    if(saved)id=saved.previous;
    let lastSi=saved?.number??-128;
    await scan(await zip.stream(entry,saved?.offset??0),t=>{
      if(t.text!==undefined){if(collect&&field)text=boundedAppend(text,t.text);return}
      if(t.name==='si'){if(!t.end){id++;collect=needed.has(id);text=''}else{if(collect){totalChars+=text.length;check(totalChars<=2*1024*1024*Math.max(1,cap/MAX_CELLS),'Shared text budget exceeded');shared.set(id,text);needed.delete(id)}collect=false;if(!needed.size)return false}}
      if(t.name==='rPh'){phonetic+=t.end?-1:1;return}
      if(!phonetic&&t.name==='t')field=!t.end;
    },signal,{resume:saved,onCheckpoint(t,snapshot){
      if(t.type==='start'&&S.has(t.uri)&&t.local==='si'&&t.depth===1&&id+1-lastSi>=128){siIndex.add(id+1,id,snapshot);lastSi=id+1}
    }});check(!needed.size,'Shared strings missing');
  }
  let expandedChars=0;
  return cells.map(c=>{const value=c.type==='s'?shared.get(c.id):c.type==='inlineStr'?c.text:(c.v!=null&&(!c.type||c.type==='n')&&String(c.v).length>15&&Number.isFinite(Number(c.v))&&!Number.isInteger(Number(c.v))?String(Number(Number(c.v).toPrecision(15))):c.v);expandedChars+=value.length;check(expandedChars<=2*1024*1024*Math.max(1,cap/MAX_CELLS),'Expanded visible cell text budget exceeded');return {row:c.r,col:c.c,value,type:c.type,s:c.s,f:c.f,fsi:c.fsi}});
}
