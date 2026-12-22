// Bounded streaming index for assembly navigation (labels, procedures, address anchors). MIT, original code.
import {parseAsmLine,branchOf,isInstruction,DATA,DIRS,fnv,mixScope,stripPlt,looksLikeRegister} from './asm-core.mjs?v=f2a5f52e';
export const LIMITS={labels:2000000,procs:1000000,anchors:1<<18,addrAnchors:500000,runs:4096,longLine:16000};
class Grow{constructor(){this.a=new Uint32Array(1024);this.n=0}push(v){if(this.n===this.a.length){const b=new Uint32Array(this.a.length*2);b.set(this.a);this.a=b}this.a[this.n++]=v}}
// maxLine bounds memory: a line longer than that is yielded unfinished (the rest of the file is not read), so a file without
// line breaks never builds one huge string.
export async function* lineStream(file,offset,chunk,signal,maxLine=Infinity){
 const dec=new TextDecoder('windows-1252');let tail='',tailOff=offset,pos=offset;
 while(pos<file.size||tail){
  signal?.throwIfAborted();let s=tail,eof=true;
  if(pos<file.size){const end=Math.min(file.size,pos+chunk);const b=new Uint8Array(await file.slice(pos,end).arrayBuffer());pos=end;s=tail+dec.decode(b);eof=pos>=file.size}
  const base=tailOff,n=s.length,cr=s.indexOf('\r')>=0;let i=0;
  while(i<n){
   let j,nx;
   if(!cr){j=s.indexOf('\n',i);if(j<0)break;nx=j+1}
   else{j=i;while(j<n){const c=s.charCodeAt(j);if(c===10||c===13)break;j++}if(j>=n)break;nx=j+1;if(s.charCodeAt(j)===13){if(nx>=n&&!eof)break;if(s.charCodeAt(nx)===10)nx++}}
   yield {text:s.slice(i,j),off:base+i};i=nx;
  }
  if(i<n&&eof){yield {text:s.slice(i),off:base+i};i=n}
  if(i>=n){tail='';tailOff=base+n}else{tail=s.slice(i);tailOff=base+i}
  if(tail.length>maxLine){yield {text:tail,off:tailOff,cut:true};return}
  if(eof&&!tail)break;
 }
}
const isLocal=n=>n.charCodeAt(0)===46||/^\d+$/.test(n)||n==='@@';
export class AsmIndex{
 constructor(file,post){
  this.file=file;this.post=post;this.done=false;this.unavailable='';this.lines=0;this.truncated=false;
  this.cap=1<<16;this.keys=new Uint32Array(this.cap);this.vals=new Uint32Array(this.cap);this.nl=0;
  this.step=64;this.anch=new Float64Array(4096);this.na=0;
  this.sc=new Grow();this.scH=new Grow();this.ps=new Grow();this.pe=new Grow();this.sent=0;
  this.aHi=new Grow();this.aLo=new Grow();this.aLn=new Grow();this.runStart=[];this.rEndHi=[];this.rEndLo=[];this.aCount=0;this.lastHi=-1;this.lastLo=-1;this.hasAddr=false;
  this.scope=0;this.open=null;this.lastLabel=null;this.lastSig=0;this.prevTerm=false;this.pend=0;this.funcNames=new Set();this.nameCache=new Map();
 }
 // ---- label table (open addressing, bounded) ----
 addLabel(key,line){
  if(this.nl>=LIMITS.labels){this.truncated=true;return}
  if(this.nl*2>=this.cap){const oc=this.cap,ok=this.keys,ov=this.vals;this.cap=oc*2;this.keys=new Uint32Array(this.cap);this.vals=new Uint32Array(this.cap);const m=this.cap-1;for(let i=0;i<oc;i++)if(ov[i]){let j=ok[i]&m;while(this.vals[j])j=(j+1)&m;this.keys[j]=ok[i];this.vals[j]=ov[i]}}
  const m=this.cap-1;let i=key&m,same=0;while(this.vals[i]){if(this.keys[i]===key&&++same>=4)return;i=(i+1)&m}
  this.keys[i]=key;this.vals[i]=line;this.nl++;
 }
 *find(key){const m=this.cap-1;let i=key&m;while(this.vals[i]){if(this.keys[i]===key)yield this.vals[i];i=(i+1)&m}}
 // ---- procedures ----
 closeOpen(end){const o=this.open;this.open=null;if(o&&end>o.start&&this.ps.n<LIMITS.procs){this.ps.push(o.start);this.pe.push(end)}}
 flushProcs(final){
  const n=this.ps.n;if(n<=this.sent)return;if(!final&&n-this.sent<500)return;
  const s=this.ps.a.slice(this.sent,n),e=this.pe.a.slice(this.sent,n);this.sent=n;this.post({t:'procs',s,e},[s.buffer,e.buffer]);
 }
 procAt(line){const n=this.ps.n,a=this.ps.a;let lo=0,hi=n-1,r=-1;while(lo<=hi){const m=(lo+hi)>>1;if(a[m]<=line){r=m;lo=m+1}else hi=m-1}return r>=0&&line<=this.pe.a[r]?r:-1}
 // ---- indexing ----
 async run(signal){
  const t0=performance.now();let lastPost=0,line=0;
  try{
   for await(const {text,off} of lineStream(this.file,0,1<<20,signal,LIMITS.longLine)){
    line++;
    if((line-1)%this.step===0){
     if(this.na===this.anch.length){if(this.na<LIMITS.anchors){const b=new Float64Array(this.anch.length*2);b.set(this.anch);this.anch=b}else{for(let i=0;i<this.na;i+=2)this.anch[i>>1]=this.anch[i];this.na>>=1;this.step*=2}}
     if((line-1)%this.step===0)this.anch[this.na++]=off;
    }
    if(text.length>LIMITS.longLine){this.unavailable='Navigation is turned off because this file has very long lines.';this.post({t:'unavailable',reason:this.unavailable});return}
    if(text.length>1)this.process(line,text);
    if((line&0x1fff)===0){const now=performance.now();if(now-lastPost>200){lastPost=now;this.lines=line;this.flushProcs(false);this.post({t:'progress',pct:Math.min(99,Math.floor(100*off/Math.max(1,this.file.size))),labels:this.nl,procs:this.ps.n})}}
   }
   this.lines=line;
   if(this.open?.endHint)this.closeOpen(this.open.endHint);else this.closeOpen(this.lastSig);
   this.flushProcs(true);this.done=true;
   this.post({t:'done',labels:this.nl,procs:this.ps.n,lines:line,truncated:this.truncated,anchors:this.aLn.n,hasAddr:this.hasAddr,ms:Math.round(performance.now()-t0)});
  }catch(e){if(e?.name==='AbortError')return;this.unavailable='Navigation could not be prepared for this file.';this.post({t:'unavailable',reason:this.unavailable})}
 }
 defineLabel(name,L){
  if(isLocal(name)){
   if(/^\d+$/.test(name)||name==='@@')return;
   this.addLabel(name.startsWith('.L')?fnv(name):mixScope(this.scope,fnv(name)),L);return;
  }
  const h=fnv(name);this.addLabel(h,L);this.sc.push(L);this.scH.push(h);this.scope=h;this.lastLabel={line:L,name};
 }
 process(L,text){
  const r=parseAsmLine(text);
  if(text.startsWith('Disassembly of section')){if(this.open&&this.open.kind!=='proc')this.closeOpen(this.lastSig);this.pend=0;return}
  if(!r.code)return;
  if(this.open?.endHint){if(r.proc?.t==='size'){this.closeOpen(L);this.lastSig=L;return}this.closeOpen(this.open.endHint)}
  const base=r.mnem?r.mnem.split('.')[0]:'';
  const isSection=r.mnem==='section'||r.mnem==='segment'||r.mnem==='.section'||r.mnem==='.text'||r.mnem==='.data'||r.mnem==='.bss'||r.mnem==='sect'||r.mnem==='.rodata';
  const labelStart=!!r.labels&&r.labels.some(n=>!isLocal(n));
  if(this.pend){const p=this.pend;this.pend=0;if(this.open?.kind==='fb'&&(labelStart||isSection||(r.mnem&&(r.mnem[0]==='.'||DIRS.has(base)))))this.closeOpen(p)}
  if(isSection&&this.open&&this.open.kind!=='proc'&&this.open.kind!=='cfi')this.closeOpen(this.lastSig);
  if(r.addr){
   this.hasAddr=true;let hi=0,lo=0;const a=r.addr;if(a.length>8){hi=parseInt(a.slice(0,a.length-8),16);lo=parseInt(a.slice(-8),16)}else lo=parseInt(a,16);
   const newRun=this.lastHi<0||hi<this.lastHi||(hi===this.lastHi&&lo<this.lastLo);
   if(newRun&&this.runStart.length<LIMITS.runs){this.runStart.push(this.aLn.n);this.rEndHi.push(hi);this.rEndLo.push(lo);this.aCount=1e9}
   if(this.runStart.length&&this.runStart.length<=LIMITS.runs){this.rEndHi[this.runStart.length-1]=hi;this.rEndLo[this.runStart.length-1]=lo;
    if(++this.aCount>=32&&this.aLn.n<LIMITS.addrAnchors&&(!newRun||this.runStart.length<=LIMITS.runs)){this.aCount=0;this.aHi.push(hi);this.aLo.push(lo);this.aLn.push(L)}}
   this.lastHi=hi;this.lastLo=lo;
  }
  const p=r.proc;
  if(p){
   if(p.t==='obj'){this.closeOpen(this.lastSig);this.open={start:L,kind:'obj'}}
   else if(p.t==='start'){if(!this.open||this.open.kind!=='proc'){this.closeOpen(this.lastSig);this.open={start:L,kind:'proc'}}}
   else if(p.t==='end'){if(this.open)this.closeOpen(L)}
   else if(p.t==='type'){if(this.funcNames.size<100000)this.funcNames.add(p.name)}
   else if(p.t==='cfiStart'){
    const lb=this.lastLabel;
    if(this.open&&lb&&this.open.start===lb.line)this.open.kind='cfi';
    else{this.closeOpen(this.lastSig);this.open={start:lb&&L-lb.line<64?lb.line:L,kind:'cfi'}}
   }
   else if(p.t==='cfiEnd'){if(this.open&&(this.open.kind==='cfi'||this.open.kind==='type'))this.open.endHint=L}
   else if(p.t==='size'){if(this.open&&this.open.kind==='type'&&this.open.name===p.name)this.closeOpen(L)}
  }
  if(r.labels){
   for(const name of r.labels){
    const local=isLocal(name);
    if(!local&&!r.obj&&this.open?.kind==='fb'&&this.open.code&&this.prevTerm)this.closeOpen(this.lastSig);
    this.defineLabel(name,L);
    if(!local&&!r.obj&&!(p&&p.t==='start')){
     if(this.funcNames.has(name)){if(!(this.open&&this.open.kind==='cfi'&&this.open.start===L)){this.closeOpen(this.lastSig);this.open={start:L,kind:'type',name}}}
     else if(!this.open)this.open={start:L,kind:'fb',name,code:false};
    }
   }
  }
  if(this.open?.kind==='fb'&&!this.open.code){
   if(isInstruction(r))this.open.code=true;
   else if(r.mnem&&DATA.has(base))this.open=null;
  }
  if(isInstruction(r)){const b=branchOf(r);this.prevTerm=!!(b&&b.term);if(b&&b.kind==='ret'&&this.open?.kind==='fb')this.pend=L}
  this.lastSig=L;
 }
 // ---- random access ----
 async getLines(first,count){
  if(first<1)first=1;const k=Math.floor((first-1)/this.step);if(k>=this.na)return [];
  let ln=k*this.step+1;const out=[];
  for await(const {text} of lineStream(this.file,this.anch[k],65536,undefined,LIMITS.longLine)){if(ln>=first){out.push(text);if(out.length>=count)break}ln++}
  return out;
 }
 scopeAt(line){const a=this.sc.a;let lo=0,hi=this.sc.n-1,r=-1;while(lo<=hi){const m=(lo+hi)>>1;if(a[m]<=line){r=m;lo=m+1}else hi=m-1}return r>=0?this.scH.a[r]:0}
 async procName(idx){
  if(idx<0)return '';const s=this.ps.a[idx];let n=this.nameCache.get(s);
  if(n===undefined){const t=(await this.getLines(s,1))[0]||'';const r=parseAsmLine(t);n=(r.labels&&r.labels[0])||'';if(this.nameCache.size>4096)this.nameCache.clear();this.nameCache.set(s,n)}
  return n;
 }
 async hit(line){const t=(await this.getLines(line,1))[0]||'';return {line,text:t.replace(/\s+$/,'').slice(0,200),proc:await this.procName(this.procAt(line))}}
 async verify(line,name){const t=(await this.getLines(line,1))[0];if(t==null)return false;const r=parseAsmLine(t);return !!r.labels&&r.labels.includes(name)}
 async resolve(it){
  const miss=why=>({line:0,why});
  if(it.form==='sym'){
   const raw=it.name,cands=[raw];const st=stripPlt(raw);if(st!==raw)cands.push(st);
   for(const c of cands){
    const keys=c.charCodeAt(0)===46?(c.startsWith('.L')?[fnv(c)]:[mixScope(this.scopeAt(it.ref),fnv(c)),fnv(c)]):[fnv(c)];
    for(const key of keys){let best=0;for(const ln of [...this.find(key)]){if(!best||Math.abs(ln-it.ref)<Math.abs(best-it.ref))if(await this.verify(ln,c))best=ln}
     if(best)return this.hit(best)}
   }
   if(!this.done)return {line:0,pending:true};
   if(this.truncated)return miss('partial');
   return miss(looksLikeRegister(stripPlt(raw))?'dyn':'ext');
  }
  if(it.form==='local'){
   const fwd=it.dir==='f',span=1500,name=it.name;
   const first=fwd?it.ref+1:Math.max(1,it.ref-span),cnt=fwd?span:it.ref-first;
   if(cnt<=0)return miss('ext');
   const ls=await this.getLines(first,cnt);
   const test=t=>{const r=parseAsmLine(t);return !!r.labels&&r.labels.includes(name)};
   if(fwd){for(let i=0;i<ls.length;i++)if(test(ls[i]))return this.hit(first+i)}
   else for(let i=ls.length-1;i>=0;i--)if(test(ls[i]))return this.hit(first+i);
   return (!this.done&&fwd)?{line:0,pending:true}:miss('ext');
  }
  if(it.form==='addr'){
   const h=it.hex;if(h.length>16)return miss('ext');
   const hi=h.length>8?parseInt(h.slice(0,h.length-8),16):0,lo=parseInt(h.slice(-8),16);
   const cmp=(ah,al)=>ah!==hi?(ah<hi?-1:1):(al<lo?-1:al>lo?1:0);
   const runs=this.runStart.length;let checked=0;
   for(let r=runs-1;r>=0&&checked<16;r--){
    const s=this.runStart[r],e=r+1<runs?this.runStart[r+1]:this.aLn.n;if(s>=this.aLn.n)continue;
    if(cmp(this.aHi.a[s],this.aLo.a[s])>0)continue;
    if(cmp(this.rEndHi[r],this.rEndLo[r])<0)continue;
    checked++;
    let l=s,h2=e-1,k=s;while(l<=h2){const m=(l+h2)>>1;if(cmp(this.aHi.a[m],this.aLo.a[m])<0){k=m;l=m+1}else h2=m-1}
    const start=this.aLn.a[k],stop=k+1<e?this.aLn.a[k+1]:start+80,count=Math.min(4096,stop-start+2);
    const ls=await this.getLines(start,count);
    for(let i=0;i<ls.length;i++){const rr=parseAsmLine(ls[i]);if(rr.addr){const a=rr.addr.replace(/^0+(?=.)/,'');if(a===h)return this.hit(start+i)}}
   }
   if(!this.done)return {line:0,pending:true};
   return miss('ext');
  }
  return miss('dyn');
 }
 // Second pass: who calls the procedure that starts at `procLine`. Bounded: keeps at most `cap` entries, counts the rest.
 async callers(procLine,signal,progress,cap=200){
  const idx=this.procAt(procLine);if(idx<0)return {total:0,items:[],name:''};
  const startT=(await this.getLines(procLine,1))[0]||'',pr=parseAsmLine(startT);
  const name=(pr.labels&&pr.labels[0])||'',addr=pr.addr?pr.addr.replace(/^0+(?=.)/,''):null;
  const ps=this.ps.a[idx],pe=this.pe.a[idx];let total=0,calls=0;const items=[];let line=0,last=0;
  if(!name&&!addr)return {total:0,items:[],name:''};
  for await(const {text,off} of lineStream(this.file,0,1<<20,signal,LIMITS.longLine)){
   line++;
   if(text.length<4)continue;
   const r=parseAsmLine(text);if(!r.mnem)continue;const b=branchOf(r);if(!b||!b.tgt)continue;
   const t=b.tgt;let ok=false;
   if(t.form==='sym')ok=t.name===name||stripPlt(t.name)===name;
   else if(t.form==='addr'){const h=t.hex;ok=(addr&&h===addr)||(t.ann&&(t.ann===name))}
   if(!ok)continue;
   if(b.kind==='jump'&&line>=ps&&line<=pe)continue;
   total++;if(b.kind==='call')calls++;
   if(items.length<cap)items.push({line,kind:b.kind,text:text.replace(/\s+$/,'').slice(0,160)});
   if((line&0x3fff)===0){const n=performance.now();if(n-last>200){last=n;progress(Math.floor(100*off/Math.max(1,this.file.size)))}}
  }
  return {total,calls,items,name};
 }
}
