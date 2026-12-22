import {selectVisible3} from './cad-visibility.mjs?v=32f7618d';
// Append-only disk BVH: a bounded fanout forest, leaf batches and no RAM directory.
const N=256,F=32,S=80,I=64;
const empty=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function extend(b,p){for(let k=0;k<3;k++){b[k]=Math.min(b[k],p[k]);b[k+3]=Math.max(b[k+3],p[k]);}}
function merge(b,c){extend(b,c.slice(0,3));extend(b,c.slice(3));}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const project=(p,v)=>{const q=p.map((x,i)=>x-v.center[i]);return [v.w/2+dot(q,v.right)*v.scale,v.h/2-dot(q,v.up)*v.scale,dot(q,v.forward)];};
function visible3(b,v){let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;for(let i=0;i<8;i++){const p=project([b[(i&1)?3:0],b[(i&2)?4:1],b[(i&4)?5:2]],v);xmin=Math.min(xmin,p[0]);xmax=Math.max(xmax,p[0]);ymin=Math.min(ymin,p[1]);ymax=Math.max(ymax,p[1]);}return xmin<=v.w&&xmax>=0&&ymin<=v.h&&ymax>=0;}
const visible2=(b,v)=>b[0]<=v[2]&&b[3]>=v[0]&&b[1]<=v[3]&&b[4]>=v[1];
export class GeometryDiskIndex{
 constructor(geo,tree){this.geo=geo;this.tree=tree;geo.truncate(0);tree.truncate(0);this.total=0;this.pages=0;this.nodes=0;this.bounds=empty();this.bb=empty();this.count=0;this.batch=new Uint8Array(N*S);this.levels=[];}
 add(p){if(![2,3].includes(p.length)||!p.every(q=>q.length===3&&q.every(Number.isFinite)))return;
 const d=dv(this.batch),o=this.count*S;d.setUint8(o,p.length);for(let j=0;j<p.length;j++){extend(this.bounds,p[j]);extend(this.bb,p[j]);for(let k=0;k<3;k++)d.setFloat64(o+8+j*24+k*8,p[j][k],true);}if(++this.count===N)this.flush();}
 encode(d,o,n){n.b.forEach((x,i)=>d.setFloat64(o+i*8,x,true));d.setBigUint64(o+48,BigInt(n.at),true);d.setUint32(o+56,n.n,true);d.setUint8(o+60,n.leaf?1:0);}
 push(node,l=0){const a=this.levels[l]??(this.levels[l]=[]);a.push(node);if(a.length<F)return;const b=empty(),buf=new Uint8Array(a.length*I),d=dv(buf);a.forEach((n,i)=>{merge(b,n.b);this.encode(d,i*I,n);});const at=this.nodes*I;this.tree.write(at,buf);this.nodes+=a.length;const parent={b,at,n:a.length,leaf:false};a.length=0;this.push(parent,l+1);}
 flush(){if(!this.count)return;const at=this.total*S;this.geo.write(at,this.batch.subarray(0,this.count*S));this.push({b:this.bb,at,n:this.count,leaf:true});this.total+=this.count;this.pages++;this.count=0;this.bb=empty();}
 async query(v,mode,limit,abort=()=>false,minPx=0){
 limit=Math.max(1,Math.min(100000,limit||3000));
 const vis=mode===2?visible2:visible3,roots=this.levels.flat().slice();
 let visited=0,leaves=0;
 const scan=async(visit,stop)=>{
  const stack=roots.slice();
  while(stack.length){if(stop())return false;const n=stack.pop();if(++visited%128===0)await new Promise(r=>setTimeout(r,0));if(!vis(n.b,v))continue;
   if(!n.leaf){const d=dv(this.tree.read(n.at,n.n*I));for(let j=0;j<n.n;j++){const o=j*I;stack.push({b:Array.from({length:6},(_,k)=>d.getFloat64(o+k*8,true)),at:Number(d.getBigUint64(o+48,true)),n:d.getUint32(o+56,true),leaf:!!d.getUint8(o+60)});}continue;}
   leaves++;const d=dv(this.geo.read(n.at,n.n*S));for(let j=0;j<n.n;j++){const o=j*S,p=Array.from({length:d.getUint8(o)},(_,i)=>[0,1,2].map(k=>d.getFloat64(o+8+i*24+k*8,true)));if(mode===3)visit(p,p.map(q=>project(q,v)));else{const b=empty();for(const q of p)extend(b,q);if(vis(b,v))visit(p);}}
  }return !stop();
 };
 if(mode===3){const r=await selectVisible3(scan,v,limit,minPx,abort);return r&&{...r,visited,leaves};}
 const objects=[];let seen=0;if(!await scan(p=>{seen++;if(objects.length<limit)objects.push(p);},abort))return null;
 return {objects,seen,limited:seen>limit,visited,leaves};
 }
}
