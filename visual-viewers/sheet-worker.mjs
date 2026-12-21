// Spreadsheet data worker for the grid viewer (sheet-view.mjs / sheet-grid.mjs).
// Windowed readers only: CSV/TSV (own sparse row index, one offset per 256 rows), XLSX/ODS (existing region readers),
// XLS (existing legacy reader). Nothing here reads a whole file into memory.
import {encoding} from './local-text.mjs';
import {openZip,discoverSheets,readRegion} from './office-region/xlsx-region.mjs';
import {scanXml} from './office-region/ooxml-parts.mjs?v=220';
import {discoverOdfSheets,readOdfCells} from './office-region/odf-region.mjs';
import {openLegacyRegion} from './office-region/legacy-region.mjs';
import {createEngine,PENDING} from './sheet-formula.mjs';
import {bindPrefixCache,createPrefixCache,openOpfsPrefixStore,removePrefixSession,prefixBudget} from './office-region/zip-prefix-cache.mjs';
// Disk-backed (OPFS) store of the decompressed sheet, so any row can be reached without re-inflating from the start. RAM use stays bounded.
let prefixSession=null;
async function bindDiskPrefix(file){
 try{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('hmp-zip-prefix-v1',{create:true});for await(const [n] of root.entries()){if(!n.startsWith('sheet-'))continue;const t=parseInt(n.slice(6,6+8),36);if(Date.now()-t>2*3600e3)removePrefixSession(n)}}catch{}
 try{const budget=await prefixBudget();if(budget<64*1048576)return;const id='sheet-'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);const store=await openOpfsPrefixStore(id);if(!store)return;prefixSession=id;bindPrefixCache(file,createPrefixCache(store,{maxBytes:Math.min(budget,1536*1048576),maxMembers:4}))}catch{}
}

const NUM=/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?%?$/;
const MAXCELL=8192;
const A=(t,n)=>{const a=t.attributes;if(!a)return undefined;for(let i=0;i<a.length;i++)if(a[i].local===n&&!a[i].uri)return a[i].value;return undefined};
const cancelled=new Set();
const gone=id=>{if(cancelled.has(id))throw Object.assign(new Error('cancelled'),{name:'AbortError'})};
const extNow=new Map();
const post=(m,t)=>{if(m.t==='extent'){const e=extNow.get(m.sheet)||{rows:0,cols:0};if(m.rows)e.rows=Math.max(e.rows,m.rows);if(m.cols)e.cols=Math.max(e.cols,m.cols);extNow.set(m.sheet,e)}self.postMessage(m,t)};

/* ---------------------------------------------------------------- CSV / TSV */
const STRIDE=256;
class Csv{
 constructor(file,ext){this.file=file;this.sep=ext==='tsv'?9:44;this.rows=0;this.cols=1;this.final=false;this.offsets=new Float64Array(2048);this.nOff=0;this.closed=false;}
 async init(){
  const f=this.file;this.enc=f.size?await encoding(f):'utf-8';this.ub=this.enc.startsWith('utf-16')?2:1;this.be=this.enc==='utf-16be';
  let start=0;if(f.size>=3){const b=new Uint8Array(await f.slice(0,3).arrayBuffer());if(this.ub===1&&b[0]===239&&b[1]===187&&b[2]===191)start=3;else if(this.ub===2&&((b[0]===255&&b[1]===254)||(b[0]===254&&b[1]===255)))start=2;}
  this.start=start;this.pushOff(start);this.dec=new TextDecoder(this.enc==='utf-16be'?'utf-16be':this.enc);
  const s=await this.read(1,200,1,100,0,true);this.cols=Math.max(1,s.maxCols);this.widths=this.fit(s.cells);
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
   const now=Date.now();if(now-last>120){last=now;this.rows=rows;this.cols=Math.max(this.cols,maxCols);post({t:'extent',sheet:0,rows,cols:this.cols,final:false,bytes:pos,size})}
  }
  rd.cancel().catch(()=>{});
  if(this.closed)return;
  if(pcr){rows++;if(cols>maxCols)maxCols=cols;lastNext=size}
  else if(lastNext<size){rows++;if(cols>maxCols)maxCols=cols}
  this.rows=rows;this.cols=Math.max(this.cols,maxCols);this.final=true;post({t:'extent',sheet:0,rows,cols:this.cols,final:true,bytes:size,size});
 }
 // Rows r1..r2 and columns c1..c2 (1-based, inclusive).
 async read(r1,r2,c1,c2,id){
  const {file,ub}=this,size=file.size,i0=r1-1,cells=[];let maxCols=1;
  const k=Math.max(0,Math.min(Math.floor(i0/STRIDE),this.nOff-1));let rowNo=k*STRIDE,pos=this.offsets[k]??this.start,len=1<<20;
  while(rowNo<r2&&pos<size){
   if(id)gone(id);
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
  const sep=this.sep;let st=0,col=0,fs=0,fe=-1,qi=0,quoted=false,used=0,maxCols=1,skipLF=false;
  let cur=rowNo>=i0&&rowNo<r2?[]:null;
  const field=end=>{if(cur&&col>=c1-1&&col<c2){const e=fe>=0?fe:(st===3?qi:end);if(e>fs)cur.push([col,fs,e,quoted])}col++};
  const row=next=>{
   if(col>maxCols)maxCols=col;
   if(cur)for(const [c,a,e,q] of cur){let t=this.str(u,a,e);if(q&&t.indexOf('"')>=0)t=t.replace(/""/g,'"');if(t!=='')cells.push([rowNo+1,c+1,t,NUM.test(t)?'r':''])}
   rowNo++;used=next;col=0;st=0;fs=next;fe=-1;quoted=false;cur=rowNo>=i0&&rowNo<r2?[]:null;
  };
  let i=0;
  for(;i<n&&rowNo<r2;i++){
   const b=u[i];
   if(skipLF){skipLF=false;if(b===10){used=i+1;fs=i+1;continue}}
   if(st===2){if(b===34){st=3;qi=i}continue}
   if(st===3){if(b===34){st=2;continue}st=4;fe=qi}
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

/* ---------------------------------------------------------------- number formats */
const BUILTIN={0:'General',1:'0',2:'0.00',3:'#,##0',4:'#,##0.00',9:'0%',10:'0.00%',11:'0.00E+00',12:'# ?/?',13:'# ??/??',14:'yyyy-mm-dd',15:'d-mmm-yy',16:'d-mmm',17:'mmm-yy',18:'h:mm AM/PM',19:'h:mm:ss AM/PM',20:'h:mm',21:'h:mm:ss',22:'yyyy-mm-dd h:mm',37:'#,##0',38:'#,##0',39:'#,##0.00',40:'#,##0.00',45:'mm:ss',46:'[h]:mm:ss',47:'mm:ss.0',49:'@'};
const MON=['January','February','March','April','May','June','July','August','September','October','November','December'],DAY=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const p2=n=>String(n).padStart(2,'0');
function stripCode(code){return code.split(';')[0].replace(/\[[^\]]*\]/g,m=>/^\[\$/.test(m)?(m.slice(2).split('-')[0]):'').replace(/_./g,'').replace(/\*./g,'')}
function isDateCode(code){if(!code||/^general$/i.test(code))return false;const c=code.split(';')[0].replace(/"[^"]*"/g,'').replace(/\\./g,'').replace(/\[[^\]]*\]/g,'');return /[ymdhs]/i.test(c)&&!/^[#0?.,%\s$]*$/.test(c)}
function fmtDate(v,code){
 const ms=Math.round((v-25569)*86400000),d=new Date(ms);if(!Number.isFinite(ms)||Math.abs(ms)>8.64e15)return String(v);
 const Y=d.getUTCFullYear(),M=d.getUTCMonth(),D=d.getUTCDate(),h=d.getUTCHours(),mi=d.getUTCMinutes(),s=d.getUTCSeconds(),wd=d.getUTCDay();
 const c=stripCode(code),ampm=/AM\/PM|A\/P/i.test(c);let out='',prevH=false;
 const re=/"([^"]*)"|\\(.)|(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|AM\/PM|A\/P|\.0+)|(.)/gi;let m;
 const toks=[];while((m=re.exec(c)))toks.push(m);
 for(let i=0;i<toks.length;i++){
  const t=toks[i];if(t[1]!==undefined){out+=t[1];continue}if(t[2]!==undefined){out+=t[2];continue}
  if(t[4]!==undefined){out+=t[4];continue}
  const x=t[3].toLowerCase();
  if(x==='yyyy')out+=String(Y).padStart(4,'0');else if(x==='yy')out+=p2(Y%100);
  else if(x==='mmmm')out+=MON[M];else if(x==='mmm')out+=MON[M].slice(0,3);
  else if(x==='mm'||x==='m'){
   let minute=false;for(let j=i-1;j>=0;j--){const y=(toks[j][3]||'').toLowerCase();if(y){minute=y==='h'||y==='hh';break}}
   if(!minute)for(let j=i+1;j<toks.length;j++){const y=(toks[j][3]||'').toLowerCase();if(y){minute=y==='s'||y==='ss';break}}
   out+=minute?(x==='mm'?p2(mi):mi):(x==='mm'?p2(M+1):M+1)}
  else if(x==='dddd')out+=DAY[wd];else if(x==='ddd')out+=DAY[wd].slice(0,3);else if(x==='dd')out+=p2(D);else if(x==='d')out+=D;
  else if(x==='hh'||x==='h'){const hh=ampm?(h%12||12):h;out+=x==='hh'?p2(hh):hh}
  else if(x==='ss')out+=p2(s);else if(x==='s')out+=s;
  else if(x==='am/pm'||x==='a/p')out+=h<12?'AM':'PM';
  else out+=t[0];
 }
 return out;
}
function fmtNumber(v,code){
 if(!code||/^general$/i.test(code)){if(Number.isInteger(v))return String(v);const t=String(Number(v.toPrecision(15)));return t}
 const sec=code.split(';');let c=sec[0];if(v<0&&sec.length>1){c=sec[1]}
 c=stripCode(c.replace(/\[[^\]]*\]/g,m=>/^\[\$/.test(m)?m:''));
 if(c==='@')return String(v);
 const pct=/%/.test(c.replace(/"[^"]*"/g,'')),sci=/E[+-]0/i.test(c);
 const lit=c.replace(/\\(.)/g,'$1');const i1=lit.search(/[0#?]/),i2=lit.length-[...lit].reverse().join('').search(/[0#?]/);
 if(i1<0)return String(v);
 const core=lit.slice(i1,i2),pre=lit.slice(0,i1).replace(/"/g,'').replace(/%/g,''),post=lit.slice(i2).replace(/"/g,'').replace(/%/g,'').replace(/_./g,'').replace(/\*./g,'');
 const dot=core.indexOf('.');const dec=dot<0?0:core.slice(dot+1).replace(/[^0#?]/g,'').length;
 const thousands=/,/.test(dot<0?core:core.slice(0,dot));
 let x=v;if(pct)x*=100;
 if(sci)return pre+x.toExponential(dec).replace(/e\+?/i,'E+').replace('E+-','E-')+post;
 let neg=x<0&&sec.length<2;if(sec.length>1&&v<0)x=-x;else x=Math.abs(x);
 let s=x.toFixed(Math.min(dec,20));
 if(dot>=0){const optional=core.slice(dot+1).replace(/[^0#?]/g,'').match(/[#?]*$/)[0].length;if(optional){s=s.replace(new RegExp('0{1,'+optional+'}$'),'');if(s.endsWith('.'))s=s.slice(0,-1)}}
 if(thousands){const [a,b]=s.split('.');s=a.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(b?'.'+b:'')}
 return (neg?'-':'')+pre+s+(pct?'%':'')+post;
}
function formatValue(value,type,xf){
 if(value==null||value==='')return '';
 if(type==='b')return value==='1'?'TRUE':'FALSE';
 if(type==='e'||type==='s'||type==='str'||type==='inlineStr')return String(value);
 if(type==='d')return String(value).replace('T',' ').replace(/Z$/,'').replace(/ 00:00:00(\.0+)?$/,'');
 const v=Number(value);if(!Number.isFinite(v))return String(value);
 const code=xf?.code;
 if(xf?.date)return fmtDate(v,code||'yyyy-mm-dd');
 return fmtNumber(v,code);
}

/* ---------------------------------------------------------------- XLSX */
async function parseStyles(file,id){
 const out={xfs:[],table:[0]};
 try{
  const zip=await openZip(file);const e=(await zip.find(['xl/styles.xml'])).get('xl/styles.xml');if(!e)return out;
  const numFmts=new Map(),fonts=[],fills=[],xfs=[];let sec='',font=null,fill=null,xf=null;
  await scanXml(await zip.stream(e),t=>{
   gone(id);
   if(t.type==='text')return;
   const L=t.local;
   if(t.type==='end'){if(L==='fonts'||L==='fills'||L==='cellXfs'||L==='dxfs'||L==='cellStyleXfs')sec='';if(L==='font')font=null;if(L==='fill')fill=null;if(L==='xf')xf=null;return}
   if(L==='fonts'||L==='fills'||L==='cellXfs'||L==='dxfs'||L==='cellStyleXfs'){sec=L;return}
   if(L==='numFmt'){numFmts.set(A(t,'numFmtId'),A(t,'formatCode'));return}
   if(sec==='fonts'){if(L==='font'){font={};fonts.push(font)}else if(font){if(L==='b')font.b=A(t,'val')!=='0';else if(L==='i')font.i=A(t,'val')!=='0';else if(L==='u')font.u=1;else if(L==='color'){const r=A(t,'rgb');if(r&&r.length===8&&r!=='FF000000')font.k='#'+r.slice(2)}}}
   else if(sec==='fills'){if(L==='fill'){fill={};fills.push(fill)}else if(fill){if(L==='patternFill')fill.p=A(t,'patternType');else if(L==='fgColor'){const r=A(t,'rgb');if(r&&r.length===8)fill.c='#'+r.slice(2)}}}
   else if(sec==='cellXfs'){if(L==='xf'){xf={n:A(t,'numFmtId')||'0',f:+(A(t,'fontId')||0),l:+(A(t,'fillId')||0)};xfs.push(xf)}else if(xf&&L==='alignment'){xf.a=A(t,'horizontal');xf.w=A(t,'wrapText')==='1'||A(t,'wrapText')==='true'}}
  },undefined);
  xfs.forEach((x,i)=>{
   const code=numFmts.get(x.n)??BUILTIN[x.n]??null,idn=+x.n;
   const date=(idn>=14&&idn<=22)||(idn>=27&&idn<=36)||(idn>=45&&idn<=47)||(idn>=50&&idn<=58)||(numFmts.has(x.n)&&isDateCode(code));
   out.xfs[i]={code,date};
   const f=fonts[x.f]||{},fl=fills[x.l]||{};const st={};
   if(f.b)st.b=1;if(f.i)st.i=1;if(f.u)st.u=1;if(f.k)st.k=f.k;if(fl.p==='solid'&&fl.c&&!/^#FFFFFF$/i.test(fl.c))st.g=fl.c;
   if(x.a&&x.a!=='general'&&x.a!=='fill'){st.a=x.a==='center'||x.a==='centerContinuous'?'c':x.a==='right'?'r':x.a==='left'?'l':''}
   if(x.w)st.w=1;
   out.table[i]=Object.keys(st).length?st:0;
  });
 }catch(e){if(e.name==='AbortError')throw e}
 return out;
}
const colNum=s=>{let c=0;for(let i=0;i<s.length;i++)c=c*26+s.charCodeAt(i)-64;return c};
class Xlsx{
 constructor(file){this.file=file;this.heads=new Map()}
 async init(id){await bindDiskPrefix(this.file);this.list=await discoverSheets(this.file);if(!this.list.length)throw new Error('No sheets');this.styles=await parseStyles(this.file,id);return {sheets:this.list.map(s=>({name:s.name})),styles:this.styles.table}}
 async sheet(i,id){
  const sh=this.list[i],meta={rows:0,cols:0,final:false,colW:{},defW:64,merges:[],freeze:null};
  const zip=await openZip(this.file),e=(await zip.find([sh.sheetPart])).get(sh.sheetPart);
  let dimRows=0,dimCols=0;
  await scanXml(await zip.stream(e),t=>{
   gone(id);if(t.type!=='start')return;
   const L=t.local;
   if(L==='dimension'){const r=A(t,'ref')||'',m=/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(r);if(m){dimCols=colNum(m[3]||m[1]);dimRows=+(m[4]||m[2])}}
   else if(L==='sheetFormatPr'){const w=parseFloat(A(t,'defaultColWidth'));if(w>0)meta.defW=Math.max(8,Math.round(w*7+5))}
   else if(L==='col'){const a=+A(t,'min'),b=+A(t,'max'),w=parseFloat(A(t,'width'));if(a>=1&&w>=0&&A(t,'hidden')!=='1'){const px=Math.max(8,Math.round(w*7+5));for(let c=a;c<=Math.min(b,a+16383);c++)meta.colW[c-1]=px}}
   else if(L==='pane'){if(A(t,'state')==='frozen'||A(t,'state')==='frozenSplit')meta.freeze={x:+(A(t,'xSplit')||0),y:+(A(t,'ySplit')||0)}}
   else if(L==='sheetData')return false;
  });
  meta.rows=Math.min(1048576,dimRows);meta.cols=Math.min(16384,dimCols);
  return meta;
 }
 // Raw (inflate-only) pass for merged cells and, when no dimension is declared, the real extent.
 async background(i,meta,id){
  const sh=this.list[i],zip=await openZip(this.file),e=(await zip.find([sh.sheetPart])).get(sh.sheetPart);
  if(e.usize>600*1048576){post({t:'extent',sheet:i,rows:meta.rows,cols:meta.cols,final:true});return}
  const reader=(await zip.stream(e)).getReader(),dec=new TextDecoder('latin1');
  let tail='',inMerge=false,mbuf='',maxRow=0,maxCol=0,noSpans=false,read=0,last=Date.now();const merges=[];
  try{for(;;){
   if(this.cur!==i)return;
   const {value,done}=await reader.read();if(done)break;read+=value.length;
   const chunk=dec.decode(value,{stream:true});
   if(inMerge)mbuf+=chunk;
   else{
    const txt=tail+chunk,k=txt.indexOf('<mergeCells'),end=k>=0?k:Math.max(0,txt.length-300),scan=txt.slice(0,end);let m;
    const re=/<row\b[^>]*?\br="(\d+)"/g;while((m=re.exec(scan)))if(+m[1]>maxRow)maxRow=+m[1];
    const rs=/<row\b[^>]*?\bspans="\d+:(\d+)"/g;while((m=rs.exec(scan)))if(+m[1]>maxCol)maxCol=+m[1];
    if(!maxCol||noSpans){noSpans=true;const rc=/<c\b[^>]*?\br="([A-Z]{1,3})\d/g;while((m=rc.exec(scan))){const n=colNum(m[1]);if(n>maxCol)maxCol=n}}
    if(k>=0){inMerge=true;mbuf=txt.slice(k);tail=''}else tail=txt.slice(end);
   }
   if(inMerge){const z=mbuf.indexOf('</mergeCells>');if(z>=0){const re=/<mergeCell\b[^>]*?\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g;let m;while((m=re.exec(mbuf))&&merges.length<20000)merges.push([+m[2],colNum(m[1]),+m[4],colNum(m[3])]);break}}
   const now=Date.now();if(now-last>200){last=now;post({t:'extent',sheet:i,rows:maxRow||undefined,cols:maxCol||undefined,final:false,bytes:read,size:e.usize})}
  }}finally{reader.cancel().catch(()=>{})}
  if(this.cur!==i)return;
  {let m;const t=tail,re=/<row\b[^>]*?\br="(\d+)"/g;while((m=re.exec(t)))if(+m[1]>maxRow)maxRow=+m[1];const rc=/<c\b[^>]*?\br="([A-Z]{1,3})\d/g;while((m=rc.exec(t))){const n=colNum(m[1]);if(n>maxCol)maxCol=n}}
  post({t:'extent',sheet:i,rows:Math.min(1048576,Math.max(meta.rows,maxRow)),cols:Math.min(16384,Math.max(meta.cols,maxCol)),merges,final:true});
 }
 async read(i,r1,r2,c1,c2,id){
  const sh=this.list[i],cells=[],per=Math.max(1,Math.floor(3800/(c2-c1+1)));
  for(let a=r1;a<=r2;a+=per){
   gone(id);const b=Math.min(r2,a+per-1);
   const ac=new AbortController();this.ac=ac;
   const got=await readRegion(this.file,{r1:a,r2:b,c1,c2},{sheetPart:sh.sheetPart,sharedPart:sh.sharedPart,signal:ac.signal});
   for(const c of got){const xf=this.styles.xfs[+c.s||0],t=formatValue(c.value,c.type,xf);if(t===''&&!c.f)continue;const st=this.styles.table[+c.s||0];
    const al=st&&st.a!==undefined?st.a:(c.type==='b'||c.type==='e'?'c':(c.type==='n'||c.type===undefined||c.type==='d')?'r':'l');
    const tup=[c.row,c.col,t,al,+c.s||0,0];if(c.f){tup[6]='='+c.f;tup[7]=t!==''?1:0}cells.push(tup)}
  }
  return {r1,c1,cells};
 }
}

/* ---------------------------------------------------------------- ODS */
class Ods{
 constructor(file){this.file=file}
 async init(){this.list=await discoverOdfSheets(this.file);if(!this.list.length)throw new Error('No sheets');return {sheets:this.list.map(s=>({name:s.name})),styles:[0]}}
 async sheet(i){return {rows:100,cols:26,final:false,colW:{},defW:80,merges:[]}}
 async background(i,meta,id){
  const T='urn:oasis:names:tc:opendocument:xmlns:table:1.0',O='urn:oasis:names:tc:opendocument:xmlns:office:1.0';
  const file=this.file;let stream;
  if(/\.fod[tsp]$/i.test(file.name))stream=file.stream();else{const z=await openZip(file);stream=await z.stream((await z.find(['content.xml'])).get('content.xml'))}
  let tno=0,inT=false,tDepth=-1,row=0,col=0,rowEnd=0,rowHas=false,maxRow=0,maxCol=0,last=Date.now(),merges=[],mrow=0;
  const rep=(t,n)=>{const v=parseInt(A2(t,n)||'1',10);return v>=1?v:1};
  const A2=(t,n)=>{const a=t.attributes;if(!a)return undefined;for(const x of a)if(x.local===n&&x.uri===T)return x.value;return undefined};
  const has=(t,n)=>{const a=t.attributes;if(!a)return false;for(const x of a)if(x.local===n&&x.uri===O)return true;return false};
  await scanXml(stream,t=>{
   gone(id);if(back.cur!==i)throw Object.assign(new Error('x'),{name:'AbortError'});if(t.type==='text')return;
   if(t.uri!==T)return;
   if(t.type==='start'&&t.local==='table'&&!inT){tno++;if(tno===i+1){inT=true;tDepth=t.depth}return}
   if(!inT)return;
   if(t.type==='end'&&t.local==='table'&&t.depth===tDepth)return false;
   if(t.type==='start'&&t.local==='table-row'){rowEnd=row+rep(t,'number-rows-repeated');col=0;rowHas=false;mrow=row+1;return}
   if(t.type==='end'&&t.local==='table-row'){if(rowHas)maxRow=rowEnd;row=rowEnd;const now=Date.now();if(now-last>250){last=now;post({t:'extent',sheet:i,rows:Math.max(maxRow,1),cols:Math.max(maxCol,1),final:false})}return}
   if(t.type==='start'&&(t.local==='table-cell'||t.local==='covered-table-cell')){
    const n=rep(t,'number-columns-repeated'),c0=col+1;col+=n;
    if(has(t,'value-type')||has(t,'string-value')){rowHas=true;maxCol=Math.max(maxCol,Math.min(col,16384))}
    const cs=parseInt(A2(t,'number-columns-spanned')||'1',10),rs=parseInt(A2(t,'number-rows-spanned')||'1',10);
    if((cs>1||rs>1)&&t.local==='table-cell'&&merges.length<20000)merges.push([mrow,c0,mrow+rs-1,c0+cs-1]);
   }
  });
  post({t:'extent',sheet:i,rows:Math.max(maxRow,1),cols:Math.max(maxCol,1),merges,final:true});
 }
 async read(i,r1,r2,c1,c2,id){
  const cells=[],per=Math.max(1,Math.floor(3800/(c2-c1+1)));
  for(let a=r1;a<=r2;a+=per){gone(id);const b=Math.min(r2,a+per-1);
   const got=await readOdfCells(this.file,i+1,{r1:a,r2:b,c1,c2},{});
   for(const c of got){const t=String(c.value);if(t==='')continue;cells.push([c.row,c.col,t,NUM.test(t)?'r':'',0])}}
  return {r1,c1,cells};
 }
}

/* ---------------------------------------------------------------- XLS (legacy BIFF) */
function xlsFmt(v,f){if(f===undefined)return formatValue(String(v),'n',null);const id=typeof f==='number'?f:-1,code=typeof f==='number'?BUILTIN[f]:f;const date=(id>=14&&id<=22)||(id>=27&&id<=36)||(id>=45&&id<=47)||(id>=50&&id<=58)||(id<0&&isDateCode(code));return formatValue(String(v),'n',{code:code||null,date})}
class Xls{
 constructor(file){this.file=file;this.blocks=new Map()}
 async init(){this.s=await openLegacyRegion(this.file);const first=await this.s.range(1,1,1);const n=first.sections||1;const sheets=[{name:first.name||'Sheet1'}];this.rowsOf=[first.rows??first.total*32];this.colsOf=[first.cols||256];this.blocks.set('1:1:1',first);
  for(let k=2;k<=Math.min(n,64);k++){try{const r=await this.s.range(k,1,1);sheets.push({name:r.name||'Sheet'+k});this.rowsOf[k-1]=r.rows??r.total*32;this.colsOf[k-1]=r.cols||256;this.blocks.set(k+':1:1',r)}catch{sheets.push({name:'Sheet'+k});this.rowsOf[k-1]=100}}
  return {sheets,styles:[0]}}
 async sheet(i){return {rows:Math.min(65536,this.rowsOf[i]||100),cols:this.colsOf[i]||256,final:true,colW:{},defW:64,merges:[]}}
 async background(i,meta){post({t:'extent',sheet:i,rows:meta.rows,cols:meta.cols,final:true})}
 async block(sec,fb,cb,id){const key=sec+':'+fb+':'+cb;if(this.blocks.has(key)){const v=this.blocks.get(key);this.blocks.delete(key);this.blocks.set(key,v);return v}gone(id);const v=await this.s.range(sec,fb,cb);this.blocks.set(key,v);if(this.blocks.size>48)this.blocks.delete(this.blocks.keys().next().value);return v}
 async read(i,r1,r2,c1,c2,id){
  const cells=[];
  for(let fb=Math.floor((r1-1)/32)+1;fb<=Math.floor((r2-1)/32)+1&&fb<=2048;fb++)
   for(let cb=Math.floor((c1-1)/12);cb*12+1<=Math.min(c2,256);cb++){
    const b=await this.block(i+1,fb,cb*12+1,id);
    for(const c of b.cells||[]){if(c.row<r1||c.row>r2||c.col<c1||c.col>c2)continue;const v=c.value;if(v===''||v==null)continue;const t=typeof v==='boolean'?(v?'TRUE':'FALSE'):typeof v==='number'?xlsFmt(v,c.fmt):String(v);cells.push([c.row,c.col,t,typeof v==='number'?'r':typeof v==='boolean'?'c':NUM.test(t)?'r':'',0])}
   }
  return {r1,c1,cells};
 }
}

/* ---------------------------------------------------------------- protocol */
/* ---------------------------------------------------------------- edits (sparse overlay) and formulas */
const tOf=t=>/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)?Number(t):/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)?Number(t.replace(/,/g,'')):t;
function typedXlsx(c){const v=c.value;if(c.type==='b')return v==='1';if(c.type==='e')return {err:v};if(c.type==='s'||c.type==='str'||c.type==='inlineStr'||c.type==='d')return v;if(v===''||v==null)return null;const n=Number(v);return Number.isFinite(n)?n:v}
Xlsx.prototype.rawTyped=async function(i,r1,r2,c1,c2){const sh=this.list[i];const got=await readRegion(this.file,{r1,r2,c1,c2},{sheetPart:sh.sheetPart,sharedPart:sh.sharedPart,cap:110000});return got.map(c=>({r:c.row,c:c.col,v:typedXlsx(c),f:c.f||undefined,cached:c.value!==''&&c.value!=null}))};
Csv.prototype.rawTyped=async function(s,r1,r2,c1,c2){const rd=await this.read(r1,r2,c1,c2);return rd.cells.map(t=>({r:t[0],c:t[1],v:tOf(t[2])}))};
for(const C of [Ods,Xls])C.prototype.rawTyped=async function(s,r1,r2,c1,c2){const rd=await this.read(s,r1,r2,c1,c2);return rd.cells.map(t=>({r:t[0],c:t[1],v:t[3]==='c'&&(t[2]==='TRUE'||t[2]==='FALSE')?t[2]==='TRUE':tOf(t[2])}))};
const serial=(y,m,d,hh=0,mi=0,ss=0)=>Date.UTC(y,m-1,d,hh,mi,ss)/86400000+25569;
function parseInput(raw){
 if(raw==='')return {kind:'e',v:null};
 if(raw[0]==="'")return {kind:'s',v:raw.slice(1)};
 if(raw[0]==='='&&raw.length>1)return {kind:'f',f:raw.slice(1)};
 const t=raw.trim(),lc=t.toLowerCase();let m;
 if(lc==='true'||lc==='false')return {kind:'b',v:lc==='true'};
 if(/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t))return {kind:'n',v:Number(t.replace(/,/g,''))};
 if(/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t))return {kind:'n',v:Number(t)};
 if((m=/^([-+]?(?:\d+\.?\d*|\.\d+))\s*%$/.exec(t)))return {kind:'n',v:Number(m[1])/100,fmt:{code:m[1].includes('.')?'0.00%':'0%'}};
 if((m=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t))&&+m[2]>=1&&+m[2]<=12&&+m[3]>=1&&+m[3]<=31)return {kind:'n',v:serial(+m[1],+m[2],+m[3],+(m[4]||0),+(m[5]||0),+(m[6]||0)),fmt:{code:m[4]?'yyyy-mm-dd hh:mm':'yyyy-mm-dd',date:true}};
 if((m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))&&+m[1]>=1&&+m[1]<=12&&+m[2]>=1&&+m[2]<=31)return {kind:'n',v:serial(+m[3],+m[1],+m[2]),fmt:{code:'yyyy-mm-dd',date:true}};
 return {kind:'s',v:raw};
}
// One pass over the sheet XML with a byte-level scanner and a running accumulator: O(1) memory, no cell objects.
Xlsx.prototype.fastAgg=async function(i,r1,c1,r2,c2){
 const sh=this.list[i],zip=await openZip(this.file),e=(await zip.find([sh.sheetPart])).get(sh.sheetPart);
 const reader=(await zip.stream(e)).getReader(),dec=new TextDecoder('latin1');
 let tail='',sum=0,n=0,na=0,mn=Infinity,mx=-Infinity,err=null,done2=false;
 const re=/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
 try{for(;;){
  const {value,done}=await reader.read();if(done&&!tail)break;
  const txt=tail+(value?dec.decode(value,{stream:true}):'');
  const lastOpen=done?txt.length:txt.lastIndexOf('<c ');let end=lastOpen<0?txt.length:lastOpen;
  // keep an unfinished cell (open tag without its closing tag) for the next chunk
  if(!done){const lc=txt.lastIndexOf('</c>'),sc=txt.lastIndexOf('/>');const lim=Math.max(lc>=0?lc+4:0,sc>=0?sc+2:0);if(lastOpen>=0&&lastOpen>lim)end=lastOpen;else end=Math.max(lim,0)}
  const seg=txt.slice(0,end);tail=txt.slice(end);re.lastIndex=0;let m;
  while((m=re.exec(seg))){
   const at=m[1],rm=/\br="([A-Z]{1,3})(\d+)"/.exec(at);if(!rm)continue;const row=+rm[2];
   if(row>r2){done2=true;break}if(row<r1)continue;const col=colNum(rm[1]);if(col<c1||col>c2)continue;
   const body=m[2];if(!body)continue;const vm=/<v>([^<]*)<\/v>/.exec(body);const tm=/\bt="(\w+)"/.exec(at),t=tm?tm[1]:'n';
   if(t==='e'){if(!err)err=vm?vm[1]:'#VALUE!';continue}
   if(t==='inlineStr'||t==='s'||t==='str'){na++;continue}
   if(!vm||vm[1]==='')continue;na++;
   if(t==='b'||t==='d'){continue}
   const x=Number(vm[1]);if(Number.isFinite(x)){sum+=x;n++;if(x<mn)mn=x;if(x>mx)mx=x}
  }
  if(done2||done)break;
 }}finally{reader.cancel().catch(()=>{})}
 return err?{err}:{sum,n,na,mn,mx};
};
const MAXEDITS=200000;
const overlay=new Map(),ovExt=new Map();let engine=null;
const okey=(s,r,c)=>(s*1048577+r)*32768+c;
const host={names:[],defined:new Map(),overlay,key:okey,
 fastAgg:(s,r1,c1,r2,c2)=>kind==='xlsx'&&back.fastAgg?back.fastAgg(s,r1,c1,r2,c2):null,
 raw:(s,r1,r2,c1,c2)=>back.rawTyped(s,r1,r2,c1,c2),
 async extent(s){let b;if(kind==='csv'||kind==='tsv')b={rows:back.rows,cols:back.cols};else{let e=extNow.get(s);if(!e){const m=await back.sheet(s);e={rows:m.rows||0,cols:m.cols||0};extNow.set(s,e)}b=e}const o=ovExt.get(s)||{rows:0,cols:0};return {rows:Math.max(b.rows,o.rows),cols:Math.max(b.cols,o.cols)}}};
function showVal(v,xf,fm){
 if(v===PENDING)return ['…','c'];
 if(engine&&engine.isError(v))return [String(v.error),'c'];
 if(typeof v==='number'){if(!Number.isFinite(v))return ['#NUM!','c'];return [formatValue(String(v),'n',xf||(fm?{code:fm.code,date:!!fm.date}:null)),'r']}
 if(typeof v==='boolean')return [v?'TRUE':'FALSE','c'];
 if(v==null)return ['','l'];
 return [String(v),'l'];
}
const AUTODATE=/^\s*(DATE|TODAY|NOW|EDATE|EOMONTH|DATEVALUE)\(/i;
const sleep=(ms,v)=>new Promise(r=>setTimeout(()=>r(v),ms));
let recalcT=0;const recalcSoon=()=>{clearTimeout(recalcT);recalcT=setTimeout(()=>post({t:'recalc'}),200)};
// Applies edits and computes formula results for the cells of one window. Slow formulas show an ellipsis and arrive later ('recalc').
async function finalize(sheet,r1,r2,c1,c2,tuples,noDeadline){
 const hasOv=overlay.size>0,need=tuples.filter(t=>t[6]&&(!t[7]||hasOv));
 if(!hasOv&&!need.length)return tuples;
 host.names=back.names||host.names;
 if(!engine)engine=createEngine(host);
 const deadline=noDeadline?Infinity:Date.now()+1200,out=new Map();for(const t of tuples)out.set(t[0]*32768+t[1],t);
 const run=async(r,c,f,fallback)=>{
  const p=engine.evaluate(sheet,r,c,f,fallback),rem=deadline-Date.now();
  if(rem===Infinity)return p;
  if(rem<=0){p.then(recalcSoon);return PENDING}
  const v=await Promise.race([p,sleep(rem,PENDING)]);if(v===PENDING)p.then(recalcSoon);return v;
 };
 for(const t of need){
  if(overlay.has(okey(sheet,t[0],t[1])))continue;
  const v=await run(t[0],t[1],t[6].slice(1),{cached:!!t[7],v:tOf(t[2])});
  if(v===PENDING){if(!t[7]){t[2]='…';t[3]='c'}continue}
  const xf=back.styles?.xfs?.[t[4]],stl=back.styles?.table?.[t[4]],[tx,al]=showVal(v,xf);t[2]=tx;if(!(stl&&stl.a!==undefined))t[3]=al;
 }
 for(const o of overlay.values()){
  if(o.s!==sheet||o.r<r1||o.r>r2||o.c<c1||o.c>c2)continue;
  const k=o.r*32768+o.c;if(o.kind==='e'){out.delete(k);continue}
  let tx,al;
  if(o.f){const v=await run(o.r,o.c,o.f,null);[tx,al]=showVal(v,null,AUTODATE.test(o.f)?{code:/^\s*(NOW)/i.test(o.f)?'yyyy-mm-dd hh:mm':'yyyy-mm-dd',date:true}:null)}
  else if(o.kind==='n'||o.kind==='b')[tx,al]=showVal(o.v,null,o.fmt);else{tx=o.v;al='l'}
  out.set(k,[o.r,o.c,tx,al,0,1,o.f?'='+o.f:o.raw]);
 }
 return [...out.values()];
}
async function doExport(m,id){
 const fmt=m.format==='tsv'?'\t':',',s=m.sheet||0,enc=new TextEncoder();
 if(kind==='csv'||kind==='tsv')while(!back.final&&!back.closed)await sleep(100);
 const ext=await host.extent(s),R=ext.rows,C=Math.max(1,ext.cols),per=Math.max(1,Math.floor(20000/C));
 let buf=m.bom?'﻿':'',bytes=0,credits=2,waiter=null;
 back.ackExport=()=>{credits++;if(waiter){const w=waiter;waiter=null;w()}};
 const flush=async()=>{if(!buf)return;const u=enc.encode(buf);buf='';bytes+=u.length;while(credits<=0)await new Promise(r=>waiter=r);credits--;post({t:'chunk',id,data:u.buffer},[u.buffer])};
 const q=v=>(v.indexOf(fmt)>=0||/["\r\n]/.test(v))?'"'+v.replace(/"/g,'""')+'"':v;
 for(let a=1;a<=R;a+=per){
  gone(id);const b=Math.min(R,a+per-1);
  let tup=(kind==='csv'||kind==='tsv')?(await back.read(a,b,1,C,id)).cells:(await back.read(s,a,b,1,C,id)).cells;
  tup=await finalize(s,a,b,1,C,tup,true);
  const rows=new Array(b-a+1);for(const t of tup){const i=t[0]-a;if(i<0||i>=rows.length)continue;(rows[i]??=[])[t[1]-1]=t[2]}
  for(let i=0;i<rows.length;i++){const r=rows[i];if(!r){buf+='\r\n';continue}let line='';for(let c=0;c<r.length;c++){if(c)line+=fmt;const v=r[c];if(v)line+=q(v)}buf+=line+'\r\n'}
  if(buf.length>1<<20)await flush();
  post({t:'progress',id,pct:Math.round(b/Math.max(1,R)*100)});
 }
 await flush();
 return {rows:R,bytes};
}
let back=null,kind='',activeSheet=0;
const friendly=e=>/Protected|encrypt/i.test(e?.message||'')?'This file is protected, so it cannot be shown here.':'This part of the sheet could not be read.';
self.onmessage=async({data:m})=>{
 const id=m.id;
 try{
  if(m.t==='cancel'){cancelled.add(m.target);setTimeout(()=>cancelled.delete(m.target),30000);if(back?.ac)back.ac.abort();back?.ackExport?.();return}
  if(m.t==='ack'){back?.ackExport?.();return}
  if(m.t==='close'){if(back){back.closed=true;back.cur=-1}if(prefixSession){const id=prefixSession;prefixSession=null;setTimeout(()=>removePrefixSession(id),100)}setTimeout(()=>self.close(),400);return}
  if(m.t==='open'){
   kind=m.kind;
   if(kind==='csv'||kind==='tsv'){back=new Csv(m.file,kind);const s=await back.init();back.names=[m.file.name.replace(/\.[^.]+$/,'')||'Sheet1'];post({id,result:{sheets:[{name:back.names[0]}],styles:[0],enc:back.enc,sample:s.cells.length}});}
   else{back=kind==='xlsx'?new Xlsx(m.file):kind==='ods'?new Ods(m.file):new Xls(m.file);const r=await back.init(id);back.names=r.sheets.map(x=>x.name);post({id,result:r})}
   host.names=back.names;
   return;
  }
  if(m.t==='sheet'){
   activeSheet=m.index;
   if(kind==='csv'||kind==='tsv'){const b=back;extNow.set(0,{rows:b.rows,cols:b.cols});post({id,result:{rows:b.rows,cols:b.cols,final:b.final,colW:b.widths,defW:64,merges:[],enc:b.enc,empty:!b.file.size}});if(!b.counting){b.counting=true;b.count().catch(e=>{post({t:'extent',sheet:0,rows:b.rows,cols:b.cols,final:true,error:true})})}return}
   back.cur=m.index;
   const meta=await back.sheet(m.index,id);extNow.set(m.index,{rows:meta.rows||0,cols:meta.cols||0});post({id,result:meta});
   back.background(m.index,meta,id).catch(e=>{if(e?.name!=='AbortError')post({t:'extent',sheet:m.index,rows:meta.rows,cols:meta.cols,final:true,error:true})});
   return;
  }
  if(m.t==='read'){
   if(!back)throw new Error('closed');
   const csv=kind==='csv'||kind==='tsv',sh=csv?0:m.sheet;
   const r=csv?await back.read(m.r1,m.r2,m.c1,m.c2,id):await back.read(m.sheet,m.r1,m.r2,m.c1,m.c2,id);
   const cells=await finalize(sh,m.r1,m.r2,m.c1,m.c2,r.cells);
   gone(id);post({id,result:{r1:r.r1,c1:r.c1,cells}});return;
  }
  if(m.t==='edit'){
   if(m.clear){overlay.clear();ovExt.clear();engine?.invalidate();post({id,result:{count:0}});return}
   let added=0;for(const [s,r,c,raw] of m.changes)if(raw!==null&&!overlay.has(okey(s,r,c)))added++;
   if(overlay.size+added>MAXEDITS){post({id,error:'You have edited a very large number of cells. Please save your changes first.',limit:true});return}
   const before=[];
   for(const [s,r,c,raw] of m.changes){
    const k=okey(s,r,c),old=overlay.get(k);before.push(old?old.raw:null);
    if(raw===null)overlay.delete(k);else{overlay.set(k,{s,r,c,raw:String(raw).slice(0,32768),...parseInput(String(raw).slice(0,32768))});const e=ovExt.get(s)||{rows:0,cols:0};if(r>e.rows)e.rows=r;if(c>e.cols)e.cols=c;ovExt.set(s,e)}
   }
   engine?.invalidate();
   const s0=m.changes[0]?.[0]??0;post({id,result:{before,count:overlay.size,ext:ovExt.get(s0)||null}});return;
  }
  if(m.t==='export'){const r=await doExport(m,id);post({id,result:r});return}
 }catch(e){if(id!==undefined&&e?.name!=='AbortError')post({id,error:friendly(e),detail:String(e?.message||e)});else if(id!==undefined)post({id,aborted:true})}
};
