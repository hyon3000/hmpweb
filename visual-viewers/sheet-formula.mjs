// Thin glue between the spreadsheet worker and the vendored fast-formula-parser (MIT, see vendor/formula/).
// Lazy: the 320 KB parser is only imported when a formula without a stored result (or an edited cell) is shown.
// Only formulas of cells that are being displayed are evaluated; the cells they use are read through host.raw()
// (windowed reads), never the whole sheet. Work per formula is capped; very large ranges are streamed.
import {BoundedMap} from './office-region/bounded-seek.mjs';
const MAXRANGE=400000,MAXEVAL=20000,BAND=100000;
export const PENDING={pending:true};
export function createEngine(host){
 let FP=null,parser=null,dep=null,cur=null,version=0,budget=0,queue=Promise.resolve();
 // memo: evaluated formula results (bounded: scrolling through a huge formula sheet must not grow it without end); blocks: raw 64x16 cell blocks, LRU.
 const memo=new BoundedMap(65536),busy=new Set(),blocks=new BoundedMap(64);
 const FE=()=>FP.FormulaError;
 const lower=host.names.map(n=>n.toLowerCase());
 const idxOf=n=>n==null?-1:lower.indexOf(String(n).toLowerCase());
 const K=(s,r,c)=>s+':'+r+':'+c;
 async function load(){
  if(parser)return;
  FP=(await import('./vendor/formula/fast-formula-parser.min.mjs')).FormulaParser;
  const onVariable=name=>host.defined.get(String(name).toUpperCase())??null;
  parser=new FP({onCell:ref=>cur?cur.cell(ref):0,onRange:ref=>cur?cur.range(ref):[[0]],onVariable,functions:{WEBSERVICE:()=>{throw FP.FormulaError.NA},FILTERXML:()=>{throw FP.FormulaError.NA},...extraFunctions(FP,()=>host.dateShift?.()||0)}});
  dep=new FP.DepParser({onVariable});
 }
 async function rawCell(s,r,c){
  const br=(r-1)>>6,bc=(c-1)>>4,k=s+':'+br+':'+bc;let b=blocks.get(k);
  if(!b){const r1=br*64+1,c1=bc*16+1,cells=await host.raw(s,r1,Math.min(1048576,r1+63),c1,c1+15);b=new Map();for(const x of cells){x.v=conv(x.v);b.set(x.r*32768+x.c,x)}blocks.set(k,b)}
  return b.get(r*32768+c);
 }
 const conv=v=>v&&typeof v==="object"&&v.err?new FP.FormulaError(v.err):v;
 const needsEval=x=>x.f&&(host.overlay.size>0||!x.cached);
 async function cellValue(s,r,c){
  const ov=host.overlay.get(host.key(s,r,c));
  if(ov)return ov.f?await evalFormula(s,r,c,ov.f,null):(ov.v??null);
  const x=await rawCell(s,r,c);if(!x)return null;
  return needsEval(x)?await evalFormula(s,r,c,x.f,x):x.v;
 }
 // Bands of a rectangle as 2D arrays (file values, edits applied, formulas evaluated within budget).
 async function* bands(s,r1,c1,r2,c2){
  const ext=await host.extent(s);r2=Math.min(r2,Math.max(ext.rows,1));c2=Math.min(c2,Math.max(ext.cols,1));
  if(r2<r1||c2<c1)return;
  const nc=c2-c1+1,per=Math.max(1,Math.floor(BAND/nc));
  for(let a=r1;a<=r2;a+=per){
   const b=Math.min(r2,a+per-1),arr=[];for(let i=a;i<=b;i++)arr.push(new Array(nc).fill(null));
   const cells=await host.raw(s,a,b,c1,c2),todo=[];for(const x of cells)x.v=conv(x.v);
   for(const x of cells){if(needsEval(x))todo.push(x);else arr[x.r-a][x.c-c1]=x.v}
   for(const x of todo){arr[x.r-a][x.c-c1]=await evalFormula(s,x.r,x.c,x.f,x)}
   for(const ov of host.overlay.values()){if(ov.s!==s)continue;const r=ov.r,c=ov.c;if(r<a||r>b||c<c1||c>c2)continue;arr[r-a][c-c1]=ov.f?await evalFormula(s,r,c,ov.f,null):(ov.v??null)}
   yield {r:a,arr};
  }
 }
 async function rangeValues(s,r1,c1,r2,c2){
  const ext=await host.extent(s),rr=Math.min(r2,Math.max(ext.rows,1)),cc=Math.min(c2,Math.max(ext.cols,1));
  if((rr-r1+1)*(cc-c1+1)>MAXRANGE)throw Object.assign(new Error('big'),{big:true});
  const out=[];for await(const b of bands(s,r1,c1,r2,c2))for(const row of b.arr)out.push(row);
  return out.length?out:[[null]];
 }
 async function aggregate(fn,s,r1,c1,r2,c2){
  let sum=0,n=0,na=0,mn=Infinity,mx=-Infinity,err=null;
  if(host.fastAgg&&host.overlay.size===0){const q=await host.fastAgg(s,r1,c1,r2,c2);if(q){if(q.err)return new (FE())(q.err);sum=q.sum;n=q.n;na=q.na;mn=q.mn;mx=q.mx;switch(fn){case 'SUM':return sum;case 'COUNT':return n;case 'COUNTA':return na;case 'AVERAGE':return n?sum/n:FE().DIV0;case 'MIN':return n?mn:0;default:return n?mx:0}}}
  for await(const b of bands(s,r1,c1,r2,c2))for(const row of b.arr)for(const v of row){
   if(v==null||v==='')continue;na++;
   if(typeof v==='number'){sum+=v;n++;if(v<mn)mn=v;if(v>mx)mx=v}else if(v instanceof FE()&&!err)err=v;
  }
  if(err)return err;
  switch(fn){case 'SUM':return sum;case 'COUNT':return n;case 'COUNTA':return na;case 'AVERAGE':return n?sum/n:FE().DIV0;case 'MIN':return n?mn:0;default:return n?mx:0}
 }
 async function evalFormula(s,r,c,f,fallback){
  const key=K(s,r,c);if(memo.has(key))return memo.get(key);
  if(busy.has(key))return FE().REF;
  if(++budget>MAXEVAL)throw Object.assign(new Error('budget'),{big:true});
  busy.add(key);const v0=version;
  try{
   const text=(f.startsWith('=')?f.slice(1):f).replace(/\bCHOOSE\(/gi,'XCHOOSE('),pos={sheet:host.names[s],row:r,col:c};let deps=[];
   try{deps=dep.parse(text,pos)}catch{}
   const cells=new Map(),ranges=new Map(),rlist=[];let result;
   const lone=/^\s*(SUM|COUNT|COUNTA|AVERAGE|MIN|MAX)\(\s*[^(),]+\)\s*$/i.exec(text);
   let streamed=false;
   for(const d of deps){
    const si=idxOf(d.sheet??pos.sheet);if(si<0)continue;
    if(d.from){
     const ex=await host.extent(si),rr=Math.min(d.to.row,Math.max(ex.rows,1)),cc=Math.min(d.to.col,Math.max(ex.cols,1));
     const area=(rr-d.from.row+1)*(cc-d.from.col+1);
     if(area>MAXRANGE||lone&&deps.length===1&&host.fastAgg&&host.overlay.size===0&&area>2000){
      if(lone&&deps.length===1){result=await aggregate(lone[1].toUpperCase(),si,d.from.row,d.from.col,d.to.row,d.to.col);streamed=true;break}
      throw Object.assign(new Error('big'),{big:true});
     }
     {const arr=await rangeValues(si,d.from.row,d.from.col,d.to.row,d.to.col);ranges.set(si+':'+d.from.row+':'+d.from.col+':'+d.to.row+':'+d.to.col,arr);rlist.push({si,r1:d.from.row,c1:d.from.col,r2:d.to.row,c2:d.to.col,arr})}
    }else if(d.row!=null)cells.set(K(si,d.row,d.col),await cellValue(si,d.row,d.col));
   }
   if(!streamed){
    cur={cell:ref=>{const si=idxOf(ref.sheet);if(si<0)return FE().REF;const k=K(si,ref.row,ref.col);if(cells.has(k))return cells.get(k);for(const g of rlist)if(g.si===si&&ref.row>=g.r1&&ref.row<=g.r2&&ref.col>=g.c1&&ref.col<=g.c2)return g.arr[ref.row-g.r1]?.[ref.col-g.c1]??null;return null},
     range:ref=>{const si=idxOf(ref.sheet);if(si<0)return [[FE().REF]];return ranges.get(si+':'+ref.from.row+':'+ref.from.col+':'+ref.to.row+':'+ref.to.col)??[[null]]}};
    try{result=parser.parse(text,pos)}catch(e){result=FE().NAME}finally{cur=null}
   }
   if(Array.isArray(result))result=result[0]?.[0];
   if(result===undefined||result===null)result=0;
   if(result instanceof FE()&&result.error==='#NAME?'&&fallback&&fallback.cached)result=fallback.v;
   if(v0===version)memo.set(key,result);
   return result;
  }finally{busy.delete(key)}
 }
 return {
  invalidate(){version++;memo.clear();busy.clear()},
  // Value of a formula cell: number|string|boolean|FormulaError|PENDING. Jobs run one at a time (cycle detection stays exact).
  evaluate(s,r,c,f,fallback){
   const job=async()=>{await load();budget=0;const my=version;
    try{const v=await evalFormula(s,r,c,f,fallback);return my===version?v:PENDING}
    catch(e){if(e.big)return PENDING;return FP.FormulaError.VALUE}};
   const p=queue.then(job);queue=p.catch(()=>{});return p;
  },
  isError:v=>FP&&v instanceof FP.FormulaError,
  idle:()=>queue,
 };
}

// The bundled engine leaves out a few common functions; these small additions follow Excel's rules.
function extraFunctions(FP,dateShift=()=>0){
 const E=FP.FormulaError;
 const flat=a=>a.isRangeRef||Array.isArray(a.value)?a.value.flat():[a.value];
 const direct=a=>!(a.isRangeRef||Array.isArray(a.value));
 const nums=args=>{const o=[];for(const a of args)for(const v of flat(a)){if(typeof v==='number')o.push(v);else if(direct(a)&&typeof v==='boolean')o.push(+v);else if(direct(a)&&typeof v==='string'&&v.trim()!==''&&Number.isFinite(Number(v)))o.push(Number(v))}return o};
 const num=a=>{const v=a.value;if(typeof v==='number')return v;if(typeof v==='boolean')return +v;if(v==null||v==='')return 0;const n=Number(v);if(Number.isFinite(n))return n;throw E.VALUE};
 const str=a=>{const v=a.value;return v==null?'':typeof v==='boolean'?(v?'TRUE':'FALSE'):String(v)};
 const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
 const varOf=(x,p)=>{if(x.length<(p?1:2))throw E.DIV0;const m=mean(x);return x.reduce((a,b)=>a+(b-m)**2,0)/(x.length-(p?0:1))};
 const sorted=args=>nums(args).sort((a,b)=>a-b);
 const eqv=(a,b)=>typeof a==='string'&&typeof b==='string'?a.toLowerCase()===b.toLowerCase():a===b;
 const crit=c=>{let op='=',v=c;if(typeof c==='string'){const m=/^(>=|<=|<>|>|<|=)(.*)$/.exec(c);if(m){op=m[1];v=m[2]}if(typeof v==='string'&&v!==''&&Number.isFinite(Number(v)))v=Number(v)}
  return x=>{let y=x;if(typeof v==='string'){y=x==null?'':String(x);const re=new RegExp('^'+v.replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*').replace(/\?/g,'.')+'$','i');const h=re.test(y);return op==='<>'?!h:op==='='?h:false}
   if(typeof x!=='number')return op==='<>';switch(op){case '=':return x===v;case '<>':return x!==v;case '>':return x>v;case '<':return x<v;case '>=':return x>=v;default:return x<=v}}};
 const ifsMask=(a)=>{let m=null;for(let i=0;i+1<a.length;i+=2){const t=flat(a[i]),f=crit(a[i+1].value);if(!m)m=new Array(t.length).fill(true);for(let j=0;j<m.length;j++)m[j]=m[j]&&f(t[j])}return m||[]};
 const f={
  MAX:(...a)=>{const x=nums(a);return x.length?Math.max(...x):0},
  MIN:(...a)=>{const x=nums(a);return x.length?Math.min(...x):0},
  MEDIAN:(...a)=>{const x=sorted(a);if(!x.length)throw E.NUM;const m=x.length>>1;return x.length%2?x[m]:(x[m-1]+x[m])/2},
  STDEV:(...a)=>Math.sqrt(varOf(nums(a),false)),STDEVP:(...a)=>Math.sqrt(varOf(nums(a),true)),
  VAR:(...a)=>varOf(nums(a),false),VARP:(...a)=>varOf(nums(a),true),
  MODE:(...a)=>{const x=nums(a),c=new Map();let b=null,n=1;for(const v of x){const k=(c.get(v)||0)+1;c.set(v,k);if(k>n){n=k;b=v}}if(b===null)throw E.NA;return b},
  LARGE:(r,k)=>{const x=sorted([r]),i=Math.ceil(num(k));if(i<1||i>x.length)throw E.NUM;return x[x.length-i]},
  SMALL:(r,k)=>{const x=sorted([r]),i=Math.ceil(num(k));if(i<1||i>x.length)throw E.NUM;return x[i-1]},
  RANK:(v,r,o)=>{const n=num(v),x=nums([r]);if(!x.includes(n))throw E.NA;const asc=o&&num(o)!==0;return 1+x.filter(y=>asc?y<n:y>n).length},
  COUNTA:(...a)=>{let n=0;for(const x of a)for(const v of flat(x))if(v!==null&&v!==undefined&&v!=='')n++;return n},
  COUNTBLANK:(...a)=>{let n=0;for(const x of a)for(const v of flat(x))if(v===null||v===undefined||v==='')n++;return n},
  UPPER:t=>str(t).toUpperCase(),
  VALUE:t=>{const v=t.value;if(typeof v==='number')return v;const s=String(v??'').trim().replace(/,/g,'');if(s!==''&&Number.isFinite(Number(s)))return Number(s);throw E.VALUE},
  SUBSTITUTE:(t,o,n,k)=>{const x=str(t),f=str(o),r=str(n);if(f==='')return x;if(!k||k.value===undefined)return x.split(f).join(r);const w=num(k);let i=-1,c=0;for(;;){i=x.indexOf(f,i+1);if(i<0)return x;if(++c===w)return x.slice(0,i)+r+x.slice(i+f.length)}},
  TRIM:t=>str(t).replace(/^ +| +$/g,'').replace(/ {2,}/g,' '),
  EDATE:(d,m)=>{const s0=Math.floor(num(d)),dt=new Date(Date.UTC(1899,11,30)+s0*864e5),mo=dt.getUTCMonth()+Math.trunc(num(m)),y=dt.getUTCFullYear()+Math.floor(mo/12),mm=((mo%12)+12)%12,last=new Date(Date.UTC(y,mm+1,0)).getUTCDate();return Math.round((Date.UTC(y,mm,Math.min(dt.getUTCDate(),last))-Date.UTC(1899,11,30))/864e5)},
  XCHOOSE:(i,...a)=>{const k=Math.floor(num(i));if(k<1||k>a.length)throw E.VALUE;const v=a[k-1].value;return Array.isArray(v)?v[0][0]:v},
  LOOKUP:(k,a,r)=>{const x=flat(a),y=r?flat(r):x,t=k.value;let best=-1;for(let i=0;i<x.length;i++){const v=x[i];if(v==null||typeof v!==typeof t)continue;if(v<=t)best=i;else break}if(best<0)throw E.NA;return y[best]},
  COUNTIFS:(...a)=>{const m=ifsMask(a,0);return m.filter(Boolean).length},
  SUMIFS:(sr,...a)=>{const m=ifsMask(a,0),v=flat(sr);let t=0;for(let i=0;i<m.length;i++)if(m[i]&&typeof v[i]==='number')t+=v[i];return t},
  AVERAGEIFS:(sr,...a)=>{const m=ifsMask(a,0),v=flat(sr);let t=0,n=0;for(let i=0;i<m.length;i++)if(m[i]&&typeof v[i]==='number'){t+=v[i];n++}if(!n)throw E.DIV0;return t/n},
  ISODD:v=>Math.abs(Math.trunc(num(v)))%2===1,
  MATCH:(v,r,t)=>{const x=flat(r),m=t?num(t):1,k=v.value;
   if(m===0){const i=x.findIndex(y=>eqv(y,k));if(i<0)throw E.NA;return i+1}
   let best=-1;for(let i=0;i<x.length;i++){const y=x[i];if(y==null||typeof y!==typeof k)continue;if(m>0?y<=k:y>=k)best=i;else break}
   if(best<0)throw E.NA;return best+1},
  XLOOKUP:(k,a,r,nf)=>{const x=flat(a),y=flat(r),i=x.findIndex(z=>eqv(z,k.value));if(i<0){if(nf)return nf.value;throw E.NA}return y[i]},
  TEXTJOIN:(d,ie,...a)=>{const sep=str(d),skip=!!ie.value,o=[];for(const x of a)for(const v of flat(x)){if(skip&&(v==null||v===''))continue;o.push(v==null?'':typeof v==='boolean'?(v?'TRUE':'FALSE'):String(v))}return o.join(sep)},
  SWITCH:(e,...a)=>{for(let i=0;i+1<a.length;i+=2)if(eqv(a[i].value,e.value))return a[i+1].value;if(a.length%2)return a[a.length-1].value;throw E.NA},
  // the built-in TODAY/NOW always count from 1900; a Mac (date1904) workbook counts from 1904, 1462 days fewer
  TODAY:()=>{const t=new Date;return Math.floor(Date.UTC(t.getFullYear(),t.getMonth(),t.getDate())/864e5)+25569-dateShift()},
  NOW:()=>{const t=new Date;return Date.UTC(t.getFullYear(),t.getMonth(),t.getDate(),t.getHours(),t.getMinutes(),t.getSeconds(),t.getMilliseconds())/864e5+25569-dateShift()},
 };
 return f;
}
