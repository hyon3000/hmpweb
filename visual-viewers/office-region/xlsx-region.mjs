// HMP experimental XLSX visible-region reader. No full-file reads, no external services.
// Scope: explicit worksheet cell rectangle, cached cell values. NOT an Excel print-layout engine.
import {prefixCacheFor} from './zip-prefix-cache.mjs?v=6db3cd95';
import {readZipRange as read,locateCentral,centralFields,u16,u32} from './zip-core.mjs?v=f42637e0';
import {decodeXml} from './xml-entities.mjs?v=8a250126';
const td=new TextDecoder('utf-8',{fatal:true}),tdLoose=new TextDecoder('utf-8');   // central names are decoded loosely: one legacy-codepage name elsewhere in the archive must not stop a lookup
const LIMIT=1024*1024, MAX_CELLS=4096, MAX_VALUE=65536;
const check=(x,msg)=>{if(!x)throw new Error(msg)};
export async function openZip(file,signal){
  // EOCD / ZIP64 location and per-record ZIP64 fields come from the one shared parser (zip-core.mjs).
  const {off,size,count}=await locateCentral(file,signal);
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
      const name=tdLoose.decode(b.subarray(0,n));pos+=46+n+x+c;
      if(wanted&&!wanted.has(name))continue;
      const {usize,csize,local}=centralFields(h,b,n);
      check(!(u16(h,8)&1),'Encrypted ZIP unsupported');
      const method=u16(h,10);check(method===0||method===8,'Unsupported ZIP compression');
      if(tally){
        expanded+=usize;
        check(expanded<=expandedBudget,'Expanded document archive exceeds the '+expandedBudget/1048576+' MiB PDF export budget.');
        if(repackLimit!==undefined){
          check(!out.has(name),'Duplicate ZIP entry; cannot repack without changing the package.');
          check(n>0&&!(b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf)&&!name.includes(String.fromCharCode(0))&&!name.includes('\ufffd'),'Unsupported ZIP entry name for repacking.');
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
import {scanXml,openPackage,attr} from './ooxml-parts.mjs?v=328752b0';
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
 const pkg=await openPackage(file,signal),sheets=[],rels=new Map();let date1904=false;   // Mac Excel workbooks count dates from 1904-01-01 (1462 days later than 1900)
 await pkg.scanPart(pkg.main,t=>{
  if(t.type==='start'&&S.has(t.uri)&&t.local==='workbookPr'){const v=attr(t,null,'date1904');date1904=v==='1'||v==='true'}
  if(t.type==='start'&&S.has(t.uri)&&t.local==='sheet'){
   check(sheets.length<4096,'Too many worksheet records');
   const id=attr(t,'r','id'),name=attr(t,null,'name')??'Sheet';
   check(name.length<=1024,'Sheet name budget');
   if(id)sheets.push({name,id});
  }
 });
 const wanted=new Set(sheets.map(x=>x.id));let sharedPart;
 const {resolvePart,relPart}=await import('./ooxml-parts.mjs?v=328752b0'),rel=relPart(pkg.main);
 await pkg.scanPart(rel,t=>{
  if(t.type!=='start'||t.uri!==R||t.local!=='Relationship'||attr(t,null,'TargetMode')==='External')return;
  const id=attr(t,null,'Id'),type=attr(t,null,'Type');
  if(type?.endsWith('/worksheet')&&wanted.has(id))rels.set(id,resolvePart(pkg.main,attr(t,null,'Target')));
  if(type?.endsWith('/sharedStrings'))sharedPart=resolvePart(pkg.main,attr(t,null,'Target'));
 });
 return sheets.filter(x=>rels.has(x.id)).map(x=>({name:x.name,sheetPart:rels.get(x.id),sharedPart:sharedPart??'xl/sharedStrings.xml',date1904}));
}

function coord(s){const m=/^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(s??'');if(!m)return null;let c=0;for(const x of m[1])c=c*26+x.charCodeAt(0)-64;const r=+m[2];return r<=1048576&&c<=16384?{r,c}:null}
function boundedAppend(a,b){check(a.length+b.length<=MAX_VALUE,'Cell text exceeds limit');return a+b}
function validRegion(r,cap=MAX_CELLS){check(['r1','r2','c1','c2'].every(k=>Number.isSafeInteger(r[k]))&&r.r1>=1&&r.c1>=1&&r.r2<=1048576&&r.c2<=16384&&r.r2>=r.r1&&r.c2>=r.c1&&(r.r2-r.r1+1)*(r.c2-r.c1+1)<=cap,'Visible region out of bounds (max '+cap+' cells)')}
// Byte-level seek to a far row: ONE pass over the inflated sheet that never tokenises (the general scanner allocates several objects per tag, which is what
// grew the heap by ~80 MB on a 200k-row sheet). It finds the first <row r="N"> with N>=target, then builds a normal scanXml resume point for it from the
// (small) sheet head, so the usual indexed resume path takes over and later seeks are O(1). Returns null whenever it cannot be sure (prefixed XML,
// rows without r, no sheetData in the first MiB): the caller then keeps the general scan.
export async function seekRowBytes(zip,entry,target,signal){
  const reader=(await zip.stream(entry,0)).getReader(),HEAD=1048576;
  let buf=new Uint8Array(0),base=0,pos=0,sd=-1,prev=0,plain=null,out=null,head=null;
  const seq=(b,s,from)=>{for(let i=b.indexOf(s.charCodeAt(0),from);i>=0;i=b.indexOf(s.charCodeAt(0),i+1)){let k=1;while(k<s.length&&b[i+k]===s.charCodeAt(k))k++;if(k===s.length)return i}return -1};
  try{
    for(;;){
      signal?.throwIfAborted();
      const {value,done}=await reader.read();
      if(value){const keep=buf.subarray(pos);base+=pos;pos=0;const nb=new Uint8Array(keep.length+value.length);nb.set(keep);nb.set(value,keep.length);buf=nb;
        try{if(value.byteOffset===0&&value.buffer.byteLength===value.byteLength)value.buffer.transfer?.(0)}catch{}}
      if(plain===null&&(buf.length>=4096||done)){const head=new TextDecoder().decode(buf.subarray(0,4096));plain=buf[0]!==0xff&&buf[0]!==0xfe&&buf[0]!==0xef&&/<worksheet[\s>]/.test(head)&&!/<[A-Za-z]+:(row|sheetData|worksheet)[\s>]/.test(head)}
      if(plain===false)return null;
      if(sd<0&&plain){const i=seq(buf,'<sheetData',0);if(i>=0){const g=buf.indexOf(62,i);if(g>=0){if(buf[g-1]===47)return null;sd=g+1;pos=sd;head=buf.slice(0,sd)}}if(sd<0&&buf.length>HEAD)return null}
      if(sd>=0){
        for(;;){
          const i=seq(buf,'<row',pos);if(i<0){pos=Math.max(pos,buf.length-4);break}
          if(i+5>buf.length)break;
          if(buf[i+4]!==32){pos=i+4;continue}
          const g=buf.indexOf(62,i);if(g<0){if(buf.length-i>8192)return null;pos=i;break}
          let a=-1;for(let k=i+5;k<g-2;k++)if(buf[k]===114&&buf[k+1]===61&&(buf[k-1]===32||buf[k-1]===9||buf[k-1]===10||buf[k-1]===13)&&(buf[k+2]===34||buf[k+2]===39)){a=k+3;break}
          if(a<0)return null;
          let n=0,d=0;for(;a<g&&buf[a]>=48&&buf[a]<=57&&d<8;a++,d++)n=n*10+buf[a]-48;
          if(!d||n<1||n>1048576||n<=prev)return null;
          if(n>=target){out={offset:base+i,prev};break}
          prev=n;pos=g+1;
        }
        if(out)break;
      }
      if(done)return null;
    }
  }finally{await reader.cancel().catch(()=>{})}
  // The head is a complete prefix: add one dummy row so scanXml reaches a row start and hands back the open-element stack and namespace scope.
  const dummy=new TextEncoder().encode('<row r="1"/>'),all=new Uint8Array(head.length+dummy.length);all.set(head);all.set(dummy,head.length);
  let snap=null;
  await scanXml(new ReadableStream({start(c){c.enqueue(all);c.close()}}),()=>{},signal,{onCheckpoint(t,create){if(!snap&&t.type==='start'&&S.has(t.uri)&&t.local==='row'&&t.depth===2){snap=create()}}}).catch(()=>{});
  if(!snap||snap.stack.length!==2||snap.encoding!=='utf-8')return null;
  return {...snap,offset:out.offset,previous:out.prev};
}
export async function readRegion(file,region,{sheetPart='xl/worksheets/sheet1.xml',sharedPart='xl/sharedStrings.xml',signal,cap=MAX_CELLS}={}){
  validRegion(region,cap);const zip=await openZip(file,signal),parts=await zip.find([sheetPart,sharedPart]);
  const cells=[],needed=new Set();let totalChars=0;let cell=null,field='',inSheet=false,inRow=false,row=0,col=0,phonetic=0;
  const sheetEntry=parts.get(sheetPart),index=getIndex(file,sheetPart);let resume=index.find(region.r1,cp=>zip.canSeek(sheetEntry,cp.offset));
  if(region.r1-(resume?.number??0)>2048&&prefixCacheFor(file)){const cp=await seekRowBytes(zip,sheetEntry,region.r1,signal).catch(e=>{if(signal?.aborted)throw e;return null});
      if(cp&&zip.canSeek(sheetEntry,cp.offset)){index.add(region.r1,cp.previous,()=>cp);resume=index.find(region.r1,c=>zip.canSeek(sheetEntry,c.offset))}}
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

// Whole-sheet text scan for Ctrl+F: ONE sequential stream over the sheet XML, no seek index and no checkpoints (those are what grows with
// the row count). Shared strings go into one compact UTF-8 byte buffer plus Uint32 offsets (no per-string objects); a table above
// SST_LIMIT bytes throws 'sst-big' and the caller falls back to the indexed reader. onRow(row,[col,text,col,text,...]) is called per row;
// gate() is awaited before every read of the sheet stream (backpressure).
const SST_LIMIT=96*1048576;
export async function scanSheetRows(file,{sheetPart,sharedPart,signal,onRow,gate}){
  const zip=await openZip(file,signal),parts=await zip.find([sheetPart,sharedPart]);
  let buf=new Uint8Array(1<<16),used=0,offs=new Uint32Array(1<<12),count=0;const enc=new TextEncoder(),dec=new TextDecoder();
  const sstEntry=parts.get(sharedPart);
  if(sstEntry){
    check(sstEntry.usize<=SST_LIMIT*4,'sst-big');
    let collect=false,field=false,text='',phonetic=0;
    const push=str=>{
      const room=str.length*3;
      if(used+room>buf.length){const n=new Uint8Array(Math.max(buf.length*2,used+room));n.set(buf.subarray(0,used));buf=n;check(buf.length<=SST_LIMIT*2,'sst-big')}
      if(count+2>offs.length){const n=new Uint32Array(offs.length*2);n.set(offs);offs=n}
      offs[count++]=used;used+=enc.encodeInto(str,buf.subarray(used)).written;
    };
    await scan(await zip.stream(sstEntry,0),t=>{
      if(t.text!==undefined){if(collect&&field)text=boundedAppend(text,t.text);return}
      if(t.name==='si'){if(!t.end){collect=true;text=''}else{if(collect)push(text);collect=false;text=''}return}
      if(t.name==='rPh'){phonetic+=t.end?-1:1;return}
      if(!phonetic&&t.name==='t')field=!t.end;
    },signal);
    offs[count]=used;
  }
  const shared=id=>id<count?dec.decode(buf.subarray(offs[id],id+1<count?offs[id+1]:used)):'';
  let cell=null,field='',inRow=false,row=0,col=0,phonetic=0,cur=[];
  const flush=()=>{if(cur.length){onRow(row,cur);cur.length=0}};   // cur is reused: onRow must copy what it keeps
  const raw=(await zip.stream(parts.get(sheetPart),0)).getReader();
  const gated=new ReadableStream({async pull(c){await gate?.();const r=await raw.read();if(r.done)c.close();else c.enqueue(r.value)},cancel(){return raw.cancel()}},{highWaterMark:0});
  // Fast path: a plain tag walk over the decoded text (unprefixed SpreadsheetML in UTF-8, which is what Excel and every common writer emit).
  // The general namespace-aware scanner allocates several objects per tag, which made the transient heap grow by ~200 MB on 200k rows.
  const reader=gated.getReader(),first=await reader.read();
  const head=first.done?'':new TextDecoder().decode(first.value.subarray(0,4096));
  const plain=!first.done&&first.value[0]!==0xff&&first.value[0]!==0xfe&&/<worksheet[\s>]/.test(head)&&!/<[A-Za-z]+:(row|sheetData|worksheet)[\s>]/.test(head);
  if(plain){
    const td2=new TextDecoder('utf-8');let text='',p=0,done=false,pend=first,field=0/*0 none,1 v,2 t*/,inRow2=false,ctype='n',ccol=0,cv='',ct='',has=false,ph=0,rowN=0,colN=0;
    const unesc=decodeXml;   // one entity decoder (xml-entities.mjs); a bad numeric reference becomes U+FFFD instead of aborting the scan
    const attrOf=(lt,gt,name)=>{let i=text.indexOf(' '+name+'=',lt);if(i<0||i>gt)return null;i+=name.length+2;const q=text[i];const j=text.indexOf(q,i+1);return text.slice(i+1,j)};
    const colOf=a=>{let c=0;for(let i=0;i<a.length;i++){const k=a.charCodeAt(i);if(k<65||k>90)break;c=c*26+k-64}return c};
    const addCell=()=>{
      let v=ctype==='s'?(/^\d+$/.test(cv)?shared(Number(cv)):''):ctype==='inlineStr'?unesc(ct):unesc(cv);
      if(ctype==='n'&&v.length>15&&Number.isFinite(Number(v))&&!Number.isInteger(Number(v)))v=String(Number(Number(v).toPrecision(15)));
      if(v)cur.push(ccol,v);has=false;
    };
    let finished=false;
    for(;;){
      const r=pend??await reader.read();pend=null;
      const val=r.done?null:r.value;let off=0;
      for(;;){
       // decode in <=256 KB slices so the working string stays small however large the inflated chunk is
       const piece=r.done?td2.decode():td2.decode(val.subarray(off,off+262144),{stream:true});off+=262144;
       text=p?text.slice(p)+piece:text+piece;p=0;
       if(off>262144)await gate?.();
      for(;;){
        const lt=text.indexOf('<',p);if(lt<0)break;
        let gt=text.indexOf('>',lt);
        while(gt>=0){let q=0,k=lt;while((k=text.indexOf('"',k+1))>=0&&k<gt)q++;if(!(q&1))break;gt=text.indexOf('>',gt+1)}
        if(gt<0)break;
        if(field&&lt>p){const tx=text.slice(p,lt);if(field===1)cv+=tx;else ct+=tx}
        p=gt+1;
        const c1=text.charCodeAt(lt+1);
        if(c1===63||c1===33)continue;                        // <? ... ?> and <! ... >
        const end=c1===47,selfc=text.charCodeAt(gt-1)===47;let ne=lt+(end?2:1);
        while(ne<gt){const k=text.charCodeAt(ne);if(k===32||k===47||k===10||k===13||k===9)break;ne++}
        const nm=text.slice(lt+(end?2:1),ne);
        if(nm==='c'){
          if(!end){const ra=attrOf(lt,gt,'r');ccol=ra?colOf(ra):colN+1;colN=ccol;ctype=attrOf(lt,gt,'t')??'n';cv='';ct='';field=0;has=true;if(selfc){has=false}}
          else if(has)addCell();
        }else if(nm==='row'){
          if(end){inRow2=false;flush()}
          else{const ra=attrOf(lt,gt,'r');rowN=ra?Number(ra):rowN+1;row=rowN;colN=0;inRow2=!selfc;if(selfc)flush()}
        }else if(nm==='v'){field=end||selfc?0:1}
        else if(nm==='t'){if(!ph)field=end||selfc?0:(ctype==='inlineStr'?2:0)}
        else if(nm==='rPh'){ph+=end?-1:selfc?0:1;if(ph>0)field=0}
        else if(nm==='sheetData'&&end){finished=true;break}
      }
      if(finished||r.done||off>=val.length)break;
      }
      if(val&&val.byteOffset===0&&val.buffer.byteLength===val.byteLength)try{val.buffer.transfer?.(0)}catch{} // consumed chunk: free its memory now
      if(finished||r.done)break;
    }
    if(!finished)flush();
    await reader.cancel().catch(()=>{});
    return;
  }
  const again=new ReadableStream({start(c){if(!first.done)c.enqueue(first.value)},async pull(c){const r=await reader.read();if(r.done)c.close();else c.enqueue(r.value)},cancel(){return reader.cancel()}},{highWaterMark:1});
  await scan(again,t=>{
    if(t.text!==undefined){if(cell&&field)cell[field]=boundedAppend(cell[field],t.text);return}
    if(t.name==='sheetData'){if(t.end){flush();return false}return}
    if(t.name==='row'){if(t.end){inRow=false;flush();return}inRow=true;row=t.attrs.r===undefined?row+1:Number(t.attrs.r);col=0;return}
    if(!inRow)return;
    if(t.name==='c'){
      if(!t.end){const p=t.attrs.r===undefined?{r:row,c:col+1}:coord(t.attrs.r);if(p)col=p.c;cell=p?{c:p.c,type:t.attrs.t??'n',v:'',text:''}:null;field=''}
      else if(cell){
        let v=cell.type==='s'?(/^\d+$/.test(cell.v)?shared(Number(cell.v)):''):cell.type==='inlineStr'?cell.text:cell.v;
        if(cell.type==='n'&&v.length>15&&Number.isFinite(Number(v))&&!Number.isInteger(Number(v)))v=String(Number(Number(v).toPrecision(15)));
        if(v)cur.push(cell.c,v);cell=null;field=''}
      return;
    }
    if(t.name==='rPh'){phonetic+=t.end?-1:1;return}
    if(phonetic)return;
    if(cell&&t.name==='v')field=t.end?'':'v';
    if(cell&&t.name==='t'&&cell.type==='inlineStr')field=t.end?'':'text';
  },signal);
}
