/* HMP app module "./score-repeats.js" - moved out of the page unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./score-repeats.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.measureIdentities = measureIdentities;
exports.repeatPlan = repeatPlan;
const midi_cursor_js_1 = require("./midi-cursor.js");
// Exact canonical event comparison, relative to the measure boundary. Ignore only structural end-of-track/name metadata.
const relevant = e => e[2] !== 255 || ![3, 4, 47].includes(e[5]);
// MurmurHash3 x86_128, streamed as little-endian 32-bit words.
// Equality is hash equality; no exact strings, collision checks or density cutoff.
const rotl=(x,n)=>(x<<n)|(x>>>(32-n));
function fmix128(x){x^=x>>>16;x=Math.imul(x,0x85ebca6b);x^=x>>>13;x=Math.imul(x,0xc2b2ae35);return x^(x>>>16);}
class MeasureHash128 {
 constructor(){this.reset();}
 reset(){this.h1=this.h2=this.h3=this.h4=this.n=this.k1=this.k2=this.k3=0;}
 add(x){x|=0;switch(this.n++&3){
 case 0:this.k1=x;break;case 1:this.k2=x;break;case 2:this.k3=x;break;
 case 3:{let a=this.h1,b=this.h2,c=this.h3,d=this.h4;
 a^=Math.imul(rotl(Math.imul(this.k1,0x239b961b),15),0xab0e9789);a=(Math.imul(rotl(a,19)+b,5)+0x561ccd1b)|0;
 b^=Math.imul(rotl(Math.imul(this.k2,0xab0e9789),16),0x38b34ae5);b=(Math.imul(rotl(b,17)+c,5)+0x0bcaa747)|0;
 c^=Math.imul(rotl(Math.imul(this.k3,0x38b34ae5),17),0xa1e38b93);c=(Math.imul(rotl(c,15)+d,5)+0x96cd1c35)|0;
 d^=Math.imul(rotl(Math.imul(x,0xa1e38b93),18),0x239b961b);d=(Math.imul(rotl(d,13)+a,5)+0x32ac3b17)|0;
 this.h1=a;this.h2=b;this.h3=c;this.h4=d;break;}}
 }
 digest(){let a=this.h1,b=this.h2,c=this.h3,d=this.h4;switch(this.n&3){
 case 3:c^=Math.imul(rotl(Math.imul(this.k3,0x38b34ae5),17),0xa1e38b93);
 case 2:b^=Math.imul(rotl(Math.imul(this.k2,0xab0e9789),16),0x38b34ae5);
 case 1:a^=Math.imul(rotl(Math.imul(this.k1,0x239b961b),15),0xab0e9789);}
 const len=this.n*4;a^=len;b^=len;c^=len;d^=len;a=(a+b+c+d)|0;b=(b+a)|0;c=(c+a)|0;d=(d+a)|0;
 a=fmix128(a);b=fmix128(b);c=fmix128(c);d=fmix128(d);a=(a+b+c+d)|0;b=(b+a)|0;c=(c+a)|0;d=(d+a)|0;return [a,b,c,d];}
}
function createMeasureHasher(c, onMeasure=null, hashEnabled=true) {
 const division=c.division&32768?((256-(c.division>>8))===29?29.97:256-(c.division>>8))*(c.division&255)/2:c.division;hashEnabled=hashEnabled&&!(c.division&32768);let noteCount=0;
 const ids=[], intern=new Map(), held=new Map(), state=new Map();
 let start=0,end=0,num=4,den=4,tempo=500000,key=0,minor=0,active=false,sysex=null;
 let hash=new MeasureHash128();const add=x=>hash.add(x);
    function event(e, origin){
        // Tick offsets use 1/16 tick units to retain fractional meter boundaries.
        const t=(e[0]-origin)*16;add(t);add(Math.floor(t/4294967296));
        add(e[1]);add(e[2]);add(e[3]);add(e[4]);add(e[5]);add(e[8]);
        const len=e[7];add(len);
        if(len){if(c.byteChunks){for(const b of c.byteChunks(e))for(let i=0;i<b.length;i++)add(b[i]);}else{const b=c.bytes(e);for(let i=0;i<len;i++)add(b[i]);}}
    }
    function begin(){active=true;noteCount=0;hash.reset();
        end=start+num*4/den*division;if(!hashEnabled)return;
        add(num);add(den);add(tempo);add(key);add(minor);
        add(held.size);for(const [k,v] of [...held].sort((a,b)=>a[0]-b[0])){add(k);add(v);}
        add(state.size);for(const [k,v] of [...state].sort((a,b)=>a[0]-b[0])){add(k);add(v);}
        add(sysex?1:0);if(sysex)for(const v of sysex)add(v);
    }
    function finish(){if(hashEnabled){const digest=hash.digest().map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');let id=intern.get(digest);if(id===undefined){id=ids.length;intern.set(digest,id);}ids.push(id);}if(onMeasure)onMeasure(start,end,noteCount);active=false;start=end;}
    function consume(e){const t=e[0],s=e[2],type=s>>4,meta=e[5];
        const sig=meta===88&&e[7]>=2?c.bytes(e):null;
        const valid=!!(sig&&sig[0]>0&&sig[0]<=32&&sig[1]<=6), changed=valid&&(sig[0]!==num||2**sig[1]!==den);
        while(active&&(t>=end||(changed&&t>start&&t<end))){if(changed&&t>start&&t<end)end=t;finish();}
        if(!active&&meta===47&&t<=start)return;
        if(!active)begin();
        while(t>=end){finish();if(meta===47&&t<=start)return;begin();}
        // A signature change after an empty measure still starts a new measure.
        if(changed&&t>start&&t<end){end=t;finish();begin();}
        if(type===9&&e[4])noteCount++;
        if(hashEnabled){if(relevant(e))event(e,start);
        const id=e[1]*2048+(s&15)*128+e[3];
        if(type===9&&e[4])held.set(id,(held.get(id)||0)+1);
        else if(type===8||type===9){const v=held.get(id)||0;if(v<=1)held.delete(id);else held.set(id,v-1);}
        if(type===11||type===12||type===13||type===14)state.set(s*128+(type===11?e[3]:0),e[3]*128+e[4]);
        if(s===240||s===247){const old=hash;hash=new MeasureHash128();event(e,0);sysex=hash.digest();hash=old;}}
        if(valid){num=sig[0];den=2**sig[1];if(t<=start)end=start+num*4/den*division;}
        if(meta===81&&e[8])tempo=e[8];if(meta===89&&e[7]>=2){const b=c.bytes(e);key=(b[0]<<24)>>24;minor=b[1];}
    }
    return {consume,get noteCount(){return noteCount;},finish(){if(active)finish();return ids;}};
}
exports.createMeasureHasher=createMeasureHasher;
async function measureIdentities(file,wasm,rate,duration,progress=()=>{}){const c=await (0,midi_cursor_js_1.midiCursor)(file,wasm,rate),scan=createMeasureHasher(c);let e,n=0;while(e=c.next()){scan.consume(e);if((++n&262143)===0)progress(c.progress);}const ids=scan.finish();progress(1);return ids;}
// Exact structural compression. Every accepted structure has a replayable tree.
function repeatPlan(ids) {
 const n=ids.length,positions=new Map(),prefixes=n>1000000?[]:ids.map((_,i)=>i+4<=n?ids.slice(i,i+4).join(':'):null);for(let i=0;i+4<=n;i++){const h=prefixes[i];if(!positions.has(h))positions.set(h,[]);positions.get(h).push(i);}const candidates=i=>positions.get(prefixes[i])||[];let hmpPairs=0;for(const a of positions.values())hmpPairs+=a.length*(a.length-1)/2;const hmpHuge=hmpPairs>1500000&&!(n>=8&&new Set(ids).size===1);if(hmpHuge)positions.clear();
 const empty=()=>({cost:0,complexity:0,nodes:[]}), memo=new Map();
 // Precompute longest exact common prefixes only where measures actually match.
 // Four-measure identity keys are exact (each individual measure has a 128-bit hash identity).
 const homogeneous=n>=8&&new Set(ids).size===1;
 const lcp=hmpHuge?[]:Array.from({length:n+1},()=>new Map());if(!homogeneous&&!hmpHuge)for(let i=n-4;i>=0;i--)for(const j of candidates(i))if(j>i)lcp[i].set(j,1+(lcp[i+1].get(j+1)||3));
 function solve(lo,hi,nav=true){
  if(lo>=hi)return empty();const key=lo+':'+hi+':'+(+nav);if(memo.has(key))return memo.get(key);
  // Avoid recursive calls for long literal-only stretches.
  const dp=Array(hi+1);dp[hi]=empty();
  for(let i=hi-1;i>=lo;i--){
   let next=dp[i+1],best={cost:1+next.cost,complexity:next.complexity,nodes:[{kind:'literal',i},...next.nodes]};
   const offer=(node,cost,complexity,end)=>{const suffix=dp[end],c=cost+suffix.cost,k=complexity+suffix.complexity;if(c<best.cost||(c===best.cost&&k<best.complexity))best={cost:c,complexity:k,nodes:[node,...suffix.nodes]};};
   for(const j of candidates(i)){if(j<=i)continue;if(j>=hi)break;const gap=j-i,match=Math.min(lcp[i].get(j)||0,hi-j);
    if(gap>=4&&match>=gap){const body=solve(i,j,false),max=1+Math.floor(match/gap);for(let count=2;count<=max;count++)offer({kind:'repeat',i,body:body.nodes,len:gap,count},body.cost,body.complexity+1,i+gap*count);}
    // Nonadjacent returns. Restrict the return target to a literal range so a D.S.
    // does not ambiguously replay an inner repeat. All independent returns compete.
    if(nav)for(let len=4;len<=Math.min(match,gap-1);len++){
     if(len>=8){const mid=solve(i+len,j,false);offer({kind:'jump',i,j,len,mid:mid.nodes},len+mid.cost,mid.complexity+4,j+len);}
     // Two endings: the first and second ending differ, after the shared body.
     // Try every legal second-ending length; ties prefer a short/parallel ending.
     if(j+len<hi&&gap-len<=4&&ids[i+len]!==ids[j+len]){
      const body=solve(i,i+len,false),e1=solve(i+len,j,false);
      for(let e=j+len+1;e<=Math.min(hi,j+len+4);e++){
       const e2=solve(j+len,e,false);const imbalance=Math.abs((gap-len)-(e-j-len));
       offer({kind:'volta',i,j,len,body:body.nodes,e1:e1.nodes,e2:e2.nodes,end:e},body.cost+e1.cost+e2.cost,body.complexity+e1.complexity+e2.complexity+2+imbalance/1000,e);
      }
     }
    }
   }
   dp[i]=best;
  }
  const result=dp[lo];memo.set(key,result);return result;
 }
 // Huge homogeneous runs have an exact closed form.
 let tree=hmpHuge?Array.from({length:n},(_,i)=>({kind:'literal',i})):homogeneous?[{kind:'repeat',i:0,body:Array.from({length:4},(_,i)=>({kind:'literal',i})),len:4,count:Math.floor(n/4)},...Array.from({length:n%4},(_,i)=>({kind:'literal',i:Math.floor(n/4)*4+i}))]:solve(0,n).nodes;
 const originalToRep=Array(n).fill(-1),marks=Array.from({length:n},()=>({})),keep=[];let serial=0,jumpSerial=0;
 const before=(i,s)=>{marks[i].before=marks[i].before?marks[i].before+' / '+s:s;},after=(i,s)=>{marks[i].after=marks[i].after?marks[i].after+' / '+s:s;};
 const retained=(a,b)=>keep.filter(i=>i>=a&&i<b);
 function repeatMarks(first,last,count){if(count<2)return;const label=++serial;marks[first].repeatStart=true;marks[last].repeatEnd=true;(marks[first].repeatOpen??=[]).push(label);(marks[last].repeatClose??=[]).push({label,count});marks[last].repeatCount=count;}
 function mapCopy(i,j,len){for(let k=0;k<len;k++){if(originalToRep[i+k]<0)throw Error('unmapped repeat body');originalToRep[j+k]=originalToRep[i+k];}}
 function ending(a,b,label){const ks=retained(a,b);for(let k=0;k<ks.length;k++)(marks[ks[k]].voltas??=[]).push({label,start:k===0,end:k===ks.length-1});}
 function emit(nodes){for(const node of nodes){const {i,kind}=node;if(kind==='literal'){originalToRep[i]=i;keep.push(i);continue;}
  if(kind==='repeat'){emit(node.body);const body=retained(i,i+node.len);repeatMarks(body[0],body.at(-1),node.count);for(let k=1;k<node.count;k++)mapCopy(i,i+node.len*k,node.len);continue;}
  if(kind==='volta'){emit(node.body);emit(node.e1);const body=retained(i,i+node.len),first=retained(i+node.len,node.j);repeatMarks(body[0],first.at(-1),2);ending(i+node.len,node.j,'1.');mapCopy(i,node.j,node.len);emit(node.e2);ending(node.j+node.len,node.end,'2.');continue;}
  if(kind==='jump'){const {j,len}=node;for(let k=0;k<len;k++){originalToRep[i+k]=i+k;keep.push(i+k);}emit(node.mid);mapCopy(i,j,len);const s=++jumpSerial,tail=j+len<n,mid=retained(i+len,j);const dc=i===0; if(!dc)before(i,'Segno '+s);after(mid.at(-1),(dc?'D.C.':'D.S. '+s)+(tail?' al Coda '+s:' al Fine '+s));after(i+len-1,tail?'To Coda '+s:'Fine '+s);if(tail)before(j+len,'Coda '+s);}
 }}
 emit(tree);
 // Replay structure independently, rather than only checking the map's identities.
 function expand(nodes){let out=[];for(const r of nodes){if(r.kind==='literal')out.push(r.i);else if(r.kind==='repeat'){const b=expand(r.body);for(let k=0;k<r.count;k++)out.push(...b);}else if(r.kind==='volta'){const b=expand(r.body);out.push(...b,...expand(r.e1),...b,...expand(r.e2));}else{const b=Array.from({length:r.len},(_,k)=>r.i+k);out.push(...b,...expand(r.mid),...b);}}return out;}
 const replay=expand(tree),display=new Map(keep.map((i,k)=>[i,k]));if(replay.length!==n||replay.some((v,i)=>ids[v]!==ids[i]||v!==originalToRep[i]))throw Error('repeat expansion mismatch');
 return {map:originalToRep.map(i=>display.get(i)),keep,marks,tree};
}

};
