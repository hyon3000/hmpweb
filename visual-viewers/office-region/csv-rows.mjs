// CSV / TSV rows: the one set of quote rules for the spreadsheet grid (sheet-worker.mjs) and for Ctrl+F (doc-find-adapters.mjs).
// Rules: a quote opens a quoted cell only at the start of a cell; "" inside quotes is one quote; text after the closing quote up to the
// next separator is kept and appended ("abc"def -> abcdef, as Excel and LibreOffice do); CR, LF and CRLF end a row (inside quotes they are cell text). The file's own BOM is skipped.
// Bytes are scanned directly (the separator, quote, CR and LF are single ASCII units in every encoding detectEncoding returns: UTF-8,
// EUC-KR/CP949, Shift_JIS, GBK/GB18030, Big5 and windows-125x never use them as trail bytes; UTF-16 is scanned as 16-bit units).
// Memory: one read window plus one offset per 256 rows (Float64Array); nothing grows with the cell count.
import {detectEncoding} from './text-regions.mjs?v=ef3a1d94';
const NUM=/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?%?$/;
export const STRIDE=256;
export class CsvRows{
 // onExtent(msg): row-count progress ({t:'extent',sheet:0,rows,cols,final,bytes,size}). check(): throws to cancel a read.
 constructor(file,{sep=44,onExtent=null}={}){this.file=file;this.sep=sep;this.onExtent=onExtent;this.rows=0;this.cols=1;this.final=false;this.offsets=new Float64Array(2048);this.nOff=0;this.closed=false;}
 async init(){
  const f=this.file;this.enc=f.size?await detectEncoding(f):'utf-8';this.ub=this.enc.startsWith('utf-16')?2:1;this.be=this.enc==='utf-16be';
  let start=0;if(f.size>=3){const b=new Uint8Array(await f.slice(0,3).arrayBuffer());if(this.ub===1&&b[0]===239&&b[1]===187&&b[2]===191)start=3;else if(this.ub===2&&((b[0]===255&&b[1]===254)||(b[0]===254&&b[1]===255)))start=2;}
  this.start=start;this.pushOff(start);this.dec=new TextDecoder(this.enc,this.enc==='utf-8'?{ignoreBOM:true}:undefined); // keep U+FEFF that starts a cell (the file BOM is skipped via start)
  const s=await this.read(1,200,1,100);this.cols=Math.max(1,s.maxCols);this.widths=this.fit(s.cells);
  if(!f.size)this.final=true;
  return s;
 }
 pushOff(o){if(this.nOff>=this.offsets.length){const n=new Float64Array(this.offsets.length*2);n.set(this.offsets);this.offsets=n}this.offsets[this.nOff++]=o}
 fit(cells){const w=[];for(const [,c,t] of cells){let n=0;for(let i=0;i<t.length&&i<80;i++)n+=t.charCodeAt(i)>0x2e7f?2:1;w[c-1]=Math.max(w[c-1]||0,n)}const o={};for(let i=0;i<w.length;i++)if(w[i]){const px=Math.min(400,Math.max(64,Math.round(w[i]*7.4+14)));if(px!==64)o[i]=px}return o}
 async units(off,len){const ab=await this.file.slice(off,off+len).arrayBuffer();if(this.ub===1)return new Uint8Array(ab);const n=ab.byteLength>>1;if(this.be){const b=new Uint8Array(ab);for(let i=0;i+1<b.length;i+=2){const x=b[i];b[i]=b[i+1];b[i+1]=x}}return new Uint16Array(ab,0,n)}
 // Counts rows in the background. Quote-aware, same state machine as read(). Memory: one chunk.
 async count(){
  const {file,sep,ub}=this,size=file.size;let pos=this.start,st=0,pcr=false,cols=1,rows=0,maxCols=1,last=Date.now(),rowStart=this.start,lastNext=this.start;
  const CH=1048576;
  // One reusable 1 MiB buffer (BYOB stream): the peak memory of counting does not depend on the file size.
  const rd=file.slice(this.start).stream().getReader({mode:'byob'});let ab=new ArrayBuffer(CH+2),carry=0;
  while(!this.closed){
   const {value,done}=await rd.read(new Uint8Array(ab,carry,CH));if(done)break;ab=value.buffer;
   const total=carry+value.length;let u,n;
   if(ub===1){u=new Uint8Array(ab,0,total);n=total}else{n=total>>1;if(this.be){const t8=new Uint8Array(ab,0,n*2);for(let q=0;q<t8.length;q+=2){const x=t8[q];t8[q]=t8[q+1];t8[q+1]=x}}u=new Uint16Array(ab,0,n)}
   const base=pos;
   for(let i=0;i<n;i++){
    const b=u[i];
    if(pcr){pcr=false;let nb=base+i*ub;if(b===10){nb+=ub;rows++;if(cols>maxCols)maxCols=cols;cols=1;st=0;lastNext=nb;if(rows%STRIDE===0)this.pushOff(nb);continue}rows++;if(cols>maxCols)maxCols=cols;cols=1;st=0;lastNext=nb;if(rows%STRIDE===0)this.pushOff(nb)}
    if(st===2){if(b===34)st=3;continue}
    if(st===3){if(b===34){st=2;continue}st=1}
    if(b===sep){cols++;st=0}
    else if(b===10){rows++;if(cols>maxCols)maxCols=cols;cols=1;st=0;lastNext=base+(i+1)*ub;if(rows%STRIDE===0)this.pushOff(lastNext)}
    else if(b===13)pcr=true;
    else if(b===34&&st===0)st=2;
    else st=1;
   }
   pos+=n*ub;carry=total-n*ub;if(carry)new Uint8Array(ab)[0]=new Uint8Array(ab)[n*2];
   const now=Date.now();if(now-last>120){last=now;this.rows=rows;this.cols=Math.max(this.cols,maxCols);this.onExtent?.({t:'extent',sheet:0,rows,cols:this.cols,final:false,bytes:pos,size})}
  }
  rd.cancel().catch(()=>{});
  if(this.closed)return;
  if(pcr){rows++;if(cols>maxCols)maxCols=cols;lastNext=size}
  else if(lastNext<size){rows++;if(cols>maxCols)maxCols=cols}
  this.rows=rows;this.cols=Math.max(this.cols,maxCols);this.final=true;this.onExtent?.({t:'extent',sheet:0,rows,cols:this.cols,final:true,bytes:size,size});
 }
 // Rows r1..r2 and columns c1..c2 (1-based, inclusive).
 async read(r1,r2,c1,c2,check){
  const {file,ub}=this,size=file.size,i0=r1-1,cells=[];let maxCols=1;
  const k=Math.max(0,Math.min(Math.floor(i0/STRIDE),this.nOff-1));let rowNo=k*STRIDE,pos=this.offsets[k]??this.start,len=1<<20;
  while(rowNo<r2&&pos<size){
   check?.();
   const take=Math.min(len,size-pos),u=await this.units(pos,take),eof=pos+take>=size;
   const res=this.parse(u,u.length,eof,rowNo,i0,r2,c1,c2,cells);
   if(res.maxCols>maxCols)maxCols=res.maxCols;
   if(res.used===0&&!eof){if(len>=64*1048576)break;len*=2;continue}
   rowNo=res.rowNo;pos+=res.used*ub;if(eof&&res.used<=0)break;if(eof)break;
  }
  return {r1,c1,cells,maxCols};
 }
 // One segment. Only complete rows are consumed (res.used units); rows outside i0..r2-1 are skipped without decoding.
 parse(u,n,eof,rowNo,i0,r2,c1,c2,cells){
  const sep=this.sep;let st=0,col=0,fs=0,fe=-1,qi=0,ts=0,quoted=false,used=0,maxCols=1,skipLF=false;
  let cur=rowNo>=i0&&rowNo<r2?[]:null;
  const field=end=>{if(cur&&col>=c1-1&&col<c2){const e=fe>=0?fe:(st===3?qi:end),te=fe>=0?end:0;if(e>fs||te>ts)cur.push([col,fs,e,quoted,fe>=0?ts:0,te])}col++};
  const row=next=>{
   if(col>maxCols)maxCols=col;
   if(cur)for(const [c,a,e,q,ta,te] of cur){let t=this.str(u,a,e);if(q&&t.indexOf('"')>=0)t=t.replace(/""/g,'"');if(te>ta)t+=this.str(u,ta,te);if(t!=='')cells.push([rowNo+1,c+1,t,NUM.test(t)?'r':''])}
   rowNo++;used=next;col=0;st=0;fs=next;fe=-1;quoted=false;cur=rowNo>=i0&&rowNo<r2?[]:null;
  };
  let i=0;
  for(;i<n&&rowNo<r2;i++){
   const b=u[i];
   if(skipLF){skipLF=false;if(b===10){used=i+1;fs=i+1;continue}}
   if(st===2){if(b===34){st=3;qi=i}continue}
   if(st===3){if(b===34){st=2;continue}st=4;fe=qi;ts=i}
   if(b===sep){field(i);fs=i+1;fe=-1;st=0;quoted=false}
   else if(b===10){field(i);row(i+1)}
   else if(b===13){if(i+1>=n&&!eof)break;field(i);row(i+1);skipLF=true}
   else if(b===34&&st===0){st=2;quoted=true;fs=i+1}
   else if(st===0)st=1;
  }
  if(eof&&i>=n&&rowNo<r2&&(fs<n||col>0||st!==0)&&!(st===0&&col===0&&fs>=n)){field(n);row(n)}
  return {used,rowNo,maxCols};
 }
 str(u,a,e){
  const lim=Math.min(e,a+8192);let t;
  if(this.ub===1)t=this.dec.decode(u.subarray(a,lim));else{t='';for(let i=a;i<lim;i+=4096)t+=String.fromCharCode.apply(null,u.subarray(i,Math.min(lim,i+4096)))}
  return lim<e?t+'…':t;
 }
}
// Ctrl+F: the whole file as searchable text, same rules as CsvRows.parse. Cells are joined by \u0001 and every row ends with \u0003
// (empty rows too), so a match never spans two cells or rows and a row number is a count of \u0003. Units end at a row end
// (a row longer than `flush` chars is cut there and continues in the next unit). \u0001/\u0003 inside cell text become spaces.
// Memory: one reused read buffer, the decoded chunk and the unit being built; no per-row or per-cell objects.
// Yields {text, row (number of the row text starts in), col (1-based column text starts in), pos (bytes read), size}.
export async function* csvSearchText(file,{sep=',',signal,encoding,chunk=1<<20,flush=1<<20}={}){
 const enc=encoding??(file.size?await detectEncoding(file):'utf-8'),dec=new TextDecoder(enc),S={st:0,cr:false},size=file.size;
 const rd=file.stream().getReader({mode:'byob'});let ab=new ArrayBuffer(chunk),pos=0,carry='',row=1,col=1;
 try{
  for(;;){
   signal?.throwIfAborted();
   const {value,done}=await rd.read(new Uint8Array(ab,0,chunk));
   let s;if(done)s=dec.decode();else{ab=value.buffer;pos+=value.length;s=dec.decode(value,{stream:true})}
   let text=carry+csvTextStep(s,S,sep);carry='';
   const cut=text.lastIndexOf('\u0003')+1;
   if(!done&&cut<text.length&&text.length-cut<=flush){carry=text.slice(cut);text=text.slice(0,cut)}
   if(text){yield {text,row,col,pos,size};for(let k=text.indexOf('\u0003'),last=-1;;k=text.indexOf('\u0003',k+1)){if(k<0){if(last<0)col+=count1(text,0);else col=1+count1(text,last+1);break}row++;last=k}}
   if(done)break;
  }
 }finally{rd.cancel().catch(()=>{})}
}
const count1=(t,from)=>{let n=0;for(let k=t.indexOf('\u0001',from);k>=0;k=t.indexOf('\u0001',k+1))n++;return n};
const ROW_END=/\r\n?|\n/g;
// One decoded piece of the file -> search text. S carries the state between pieces: st 0 start of a cell, 1 inside a plain cell,
// 2 inside quotes, 3 just after a quote inside quotes (closing, or the first of ""), 4 copying text after a closing quote (appended to the cell); cr: the piece
// ended with a row-ending CR (a LF that starts the next piece belongs to it). Plain runs are converted with two replaces, not per char.
export function csvTextStep(s,S,sep){
 if(s.indexOf('\u0001')>=0||s.indexOf('\u0003')>=0)s=s.replace(/[\u0001\u0003]/g,' ');
 const sc=sep.charCodeAt(0),n=s.length,plain=t=>t.replace(ROW_END,'\u0003').replaceAll(sep,'\u0001');let out='',i=0,st=S.st;
 if(S.cr){S.cr=false;if(n&&s.charCodeAt(0)===10)i=1}
 while(i<n){
  if(st===2){const q=s.indexOf('"',i);if(q<0){out+=s.slice(i);i=n;break}out+=s.slice(i,q);i=q+1;st=3;continue}
  if(st===3){if(s.charCodeAt(i)===34){out+='"';i++;st=2;continue}st=4}
  if(st===4){let j=i;for(;j<n;j++){const c=s.charCodeAt(j);if(c===sc||c===10||c===13)break}if(j>i)out+=s.slice(i,j);i=j;if(j<n)st=1;continue}
  // plain text up to the next quote that opens a quoted cell (one at the start of a cell; any other quote is cell text)
  let q=s.indexOf('"',i);
  while(q>=0){const c=q===i?-1:s.charCodeAt(q-1);if(q===i?st===0:(c===sc||c===10||c===13))break;q=s.indexOf('"',q+1)}
  const end=q<0?n:q;
  if(end>i){out+=plain(s.slice(i,end));const c=s.charCodeAt(end-1);st=c===sc||c===10||c===13?0:1;if(q<0&&c===13)S.cr=true}
  if(q<0)break;
  i=q+1;st=2;
 }
 S.st=st;return out;
}
