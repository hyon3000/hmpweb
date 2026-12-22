import {sampleSplineCurve} from './sab-nurbs.js';
import {exactAsmCurve,exactAsmSurface,storedAsmCurve,storedAsmSurface,proceduralAsmSurface,splineScopeIndex,tessellateNurbsTrim} from './sab-exact-nurbs.mjs';
import {tessellateTrim} from './analytic-surface.js';

// Minimal tagged ACIS/ASM SAB reader. Exact straight edges, sampled ellipse edges,
// chord approximation for unsupported curves, convex single-loop planar faces.
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const sub=(a,b)=>a.map((x,i)=>x-b[i]),add=(a,b)=>a.map((x,i)=>x+b[i]),mul=(a,n)=>a.map(x=>x*n);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>mul(a,1/(Math.hypot(...a)||1));
const dist=(a,b)=>Math.hypot(...sub(a,b));
function decode(bytes){
 const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),td=new TextDecoder(),sig=td.decode(bytes.subarray(0,15));
 if(sig!=='ASM BinaryFile4'&&sig!=='ASM BinaryFile8'&&sig!=='ACIS BinaryFile')throw Error('Unsupported SAB header');
 let pos=15;const wide=sig==='ASM BinaryFile8',u8=()=>dv.getUint8(pos++),i16=()=>{const n=dv.getInt16(pos,true);pos+=2;return n;},u16=()=>{const n=dv.getUint16(pos,true);pos+=2;return n;},word=()=>{if(!wide){const n=dv.getInt32(pos,true);pos+=4;return n;}const n=dv.getBigInt64(pos,true);pos+=8;if(n>BigInt(Number.MAX_SAFE_INTEGER)||n<BigInt(Number.MIN_SAFE_INTEGER))throw Error('SAB integer outside safe index range');return Number(n);},f32=()=>{const n=dv.getFloat32(pos,true);pos+=4;return n;},f64=()=>{const n=dv.getFloat64(pos,true);pos+=8;return n;};
 const text=n=>{if(n<0||n>dv.byteLength-pos)throw Error('Invalid SAB string');const s=td.decode(bytes.subarray(pos,pos+n));pos+=n;return s;};
 const version=word();word();word();word();for(let i=0;i<3;i++){if(u8()!==7)throw Error('Invalid SAB header string');text(u8());}for(let i=0;i<3;i++){if(u8()!==6)throw Error('Invalid SAB header float');f64();}
 const records=[];let rec=[],parts=[];
 while(pos<dv.byteLength){const tag=u8();let value;
 switch(tag){
 case 2:value=u8();break;case 3:value=i16();break;case 4:case 12:case 21:value=word();break;case 5:value=f32();break;
 case 6:case 23:value=f64();break;
 case 7:value=text(u8());break;
 case 8:value=text(u16());break;case 9:case 18:value=text(word());break;
 case 10:value=true;break;case 11:value=false;break;
 case 14:parts.push(text(u8()));continue;
 case 13:parts.push(text(u8()));value=parts.join('-');parts=[];break;
 case 19:case 20:value=[f64(),f64(),f64()];break;case 22:value=[f64(),f64()];break;
 case 15:case 16:value=null;break;
 case 17:if(rec.length)records.push(rec);rec=[];parts=[];continue;
 default:throw Error('Unsupported SAB tag '+tag);
 }
 rec.push({tag,value});
 }
 if(rec.length||parts.length)throw Error('Truncated SAB record');return {version,records};
}
export function sabPrimitives(bytes,emit=null){
 const {records,version}=decode(bytes),objects=[],edges=new Map();let approx=0,faces=0,faceTotal=0,primitiveCount=0;const surfaceStats={};let fittedFaces=0,fittedEdges=0,maxFitTolerance=0,unknownProfileFaces=0;const scopes=splineScopeIndex(records);
 const name=r=>r?.[0]?.value||'',v=(r,i)=>r?.[i]?.value,ref=(r,i)=>records[v(r,i)];
 const is=(r,s)=>name(r)===s||name(r).endsWith('-'+s);
 const offset=version>=700?0:-1; // modern ASM record layouts
 if(offset)throw Error('Old SAB layouts are not supported');
 const transforms=records.filter(r=>is(r,'transform'));
 if(transforms.length>1)throw Error('Multiple body transforms require separate traversal');
 let transform=p=>p;
 if(transforms.length){const r=transforms[0],m=r.filter(t=>t.tag===20).map(t=>t.value);
 // ACIS transform = (p * matrix) * scale + translation; the uniform scale is the float after the four vectors (1 when absent).
 if(m.length>=4){const last=r.map(t=>t.tag).lastIndexOf(20),sc=r.slice(last+1).find(t=>t.tag===6)?.value,S=Number.isFinite(sc)&&sc>1e-9&&sc<1e9?sc:1;transform=p=>[0,1,2].map(k=>m[3][k]+S*(p[0]*m[0][k]+p[1]*m[1][k]+p[2]*m[2][k]));}
 else {const a=r.find(t=>t.tag===18)?.value?.trim().split(/\s+/).slice(0,13).map(Number),S=a?.length===13&&Number.isFinite(a[12])&&a[12]>1e-9&&a[12]<1e9?a[12]:1;if(a?.length>=12&&a.slice(0,12).every(Number.isFinite))transform=p=>[0,1,2].map(k=>a[9+k]+S*(p[0]*a[k]+p[1]*a[3+k]+p[2]*a[6+k]));else throw Error('Unsupported SAB transform');}}
 function vertex(r){if(!is(r,'vertex'))return null;for(const t of r.slice(4)){if(t.tag===12){const p=records[t.value];if(is(p,'point'))return p.find(t=>t.tag===19)?.value;}}return null;}
 function push(p){if(p.every(q=>q?.every(Number.isFinite))){const q=p.map(transform);if(emit)emit(q);else objects.push(q);primitiveCount++;}}
 for(let i=0;i<records.length;i++){const r=records[i];if(!is(r,'edge'))continue;
 const a=vertex(ref(r,4)),b=vertex(ref(r,6)),curve=ref(r,9);if(!a||!b){approx++;continue;}
 let ps=[a,b],straight=is(curve,'straight-curve'),spline=false,fitTolerance=0;
 if(is(curve,'ellipse-curve')){
  const o=v(curve,4),n=v(curve,5),major=v(curve,6),ratio=v(curve,7);
  if(Array.isArray(o)&&Array.isArray(n)&&Array.isArray(major)&&Number.isFinite(ratio)){
   const minor=mul(norm(cross(n,major)),Math.hypot(...major)*ratio),aa=dot(major,major),bb=dot(minor,minor);
   if(aa>0&&bb>0){let t0=Math.atan2(dot(sub(a,o),minor)/bb,dot(sub(a,o),major)/aa),t1=Math.atan2(dot(sub(b,o),minor)/bb,dot(sub(b,o),major)/aa);const rev=v(r,10)===true;
    if(rev){while(t1>=t0)t1-=2*Math.PI;}else{while(t1<=t0)t1+=2*Math.PI;}
    const arc=Math.abs(t1-t0),steps=Math.max(4,Math.min(64,Math.ceil(arc*10)));ps=[a];for(let j=1;j<steps;j++){const t=t0+(t1-t0)*j/steps;ps.push(add(o,add(mul(major,Math.cos(t)),mul(minor,Math.sin(t)))));}ps.push(b);
   }else approx++;
  }else approx++;
 }else if(is(curve,'intcurve-curve')){const q=exactAsmCurve(curve,version,v(r,5),v(r,7),a,b)||storedAsmCurve(curve,version,scopes,v(r,5),v(r,7),a,b);if(q){ps=q;spline=true;fitTolerance=q.fitTolerance||0;if(fitTolerance){fittedEdges++;maxFitTolerance=Math.max(maxFitTolerance,fitTolerance);}}else {ps=sampleSplineCurve(curve,v(r,5),v(r,7),a,b)||ps;approx++;}}else if(!straight)approx++;
 edges.set(i,{ps,straight,fitTolerance,exact:straight||spline||is(curve,'ellipse-curve')&&ps.length>2});for(let j=1;j<ps.length;j++)if(dist(ps[j-1],ps[j])>1e-10)push([ps[j-1],ps[j]]);
 }

 for(const r of records){if(!is(r,'face'))continue;faceTotal++;const surface=ref(r,8),type=name(surface),stats=surfaceStats[type]??={total:0,meshed:0};stats.total++;
  const spline=type==='spline-surface'?(exactAsmSurface(surface,version)||proceduralAsmSurface(surface,version,scopes)||storedAsmSurface(surface,version,scopes)):null;
  if(!spline&&!['plane-surface','cone-surface','sphere-surface','torus-surface'].includes(type))continue;
  let l=v(r,5),loops=[],ok=true,edgeFit=0,visitedLoops=new Set();
  while(l>=0){if(visitedLoops.has(l)||visitedLoops.size>256){ok=false;break;}visitedLoops.add(l);const loop=records[l];if(!is(loop,'loop')){ok=false;break;}
   const first=v(loop,5);let k=first,poly=[],visited=new Set();
   do{if(visited.has(k)||visited.size>2048){ok=false;break;}visited.add(k);const co=records[k],ed=edges.get(v(co,7));if(!is(co,'coedge')||!ed?.exact){ok=false;break;}
    edgeFit=Math.max(edgeFit,ed.fitTolerance||0);const ps=v(co,8)?[...ed.ps].reverse():ed.ps;
    if(poly.length&&dist(poly.at(-1),ps[0])>1e-5){ok=false;break;}
    if(!poly.length)poly.push(ps[0]);poly.push(...ps.slice(1));k=v(co,4);
   }while(k!==first);
   if(!ok||poly.length<3||dist(poly[0],poly.at(-1))>1e-5){ok=false;break;}
   loops.push(poly);l=v(loop,4);
  }
  if(ok&&(spline?tessellateNurbsTrim(spline,loops,push):tessellateTrim(type,surface,loops,push))){faces++;stats.meshed++;if(spline?.unknownProfileTolerance){unknownProfileFaces++;stats.unknownProfile=(stats.unknownProfile||0)+1;}const fit=Math.max(edgeFit,spline?.fitTolerance||0);if(fit){fittedFaces++;maxFitTolerance=Math.max(maxFitTolerance,fit);stats.fitted=(stats.fitted||0)+1;}}
 }
 return {objects,primitiveCount,approx,faces,faceTotal,surfaceStats,fittedFaces,fittedEdges,maxFitTolerance,unknownProfileFaces};
}
