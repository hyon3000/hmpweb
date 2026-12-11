// Disk-resident linear spatial directory, with bounded batches.
const N=1024,STRIDE=48,IDX=64;
const bounds=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
function extend(b,p){for(let k=0;k<3;k++){b[k]=Math.min(b[k],p[k]);b[k+3]=Math.max(b[k+3],p[k]);}}
const viewOf=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const project=(p,v)=>{const q=p.map((x,i)=>x-v.center[i]);return [v.w/2+dot(q,v.right)*v.scale,v.h/2-dot(q,v.up)*v.scale,dot(q,v.forward)];};
function visible3(b,v){let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;for(let i=0;i<8;i++){const p=project([b[(i&1)?3:0],b[(i&2)?4:1],b[(i&4)?5:2]],v);xmin=Math.min(xmin,p[0]);xmax=Math.max(xmax,p[0]);ymin=Math.min(ymin,p[1]);ymax=Math.max(ymax,p[1]);}return xmin<=v.w&&xmax>=0&&ymin<=v.h&&ymax>=0;}
const visible2=(b,v)=>b[0]<=v[2]&&b[3]>=v[0]&&b[1]<=v[3]&&b[4]>=v[1];
export class LineDiskIndex{
 constructor(geo,index){this.geo=geo;this.index=index;geo.truncate(0);index.truncate(0);this.total=0;this.pages=0;this.bounds=bounds();this.bb=bounds();this.count=0;this.batch=new Uint8Array(N*STRIDE);}
 add(p){const d=viewOf(this.batch);for(let j=0;j<2;j++){extend(this.bounds,p[j]);extend(this.bb,p[j]);for(let k=0;k<3;k++)d.setFloat64(this.count*STRIDE+j*24+k*8,p[j][k],true);}this.count++;if(this.count===N)this.flush();}
 flush(){if(!this.count)return;const b=new Uint8Array(IDX),d=viewOf(b);this.bb.forEach((x,i)=>d.setFloat64(i*8,x,true));d.setBigUint64(48,BigInt(this.total*STRIDE),true);d.setUint32(56,this.count,true);this.geo.write(this.total*STRIDE,this.batch.subarray(0,this.count*STRIDE));this.index.write(this.pages*IDX,b);this.total+=this.count;this.pages++;this.count=0;this.bb=bounds();}
 // Bounded scan of the on-disk directory. No per-page objects retained.
 async query(v,mode,limit,abort=()=>false){
  limit=Math.max(1,Math.min(12000,limit||3000));let seen=0;const out=[],cells=new Map(),vis=mode===2?visible2:visible3;
  // Fixed maximum 4096 screen cells; preserve nearest line per cell.
  const cell=Math.max(24,Math.ceil(Math.max(v.w||1,v.h||1)/64));
  for(let start=0;start<this.pages;start+=1024){
   if(abort())return null;
   const d=viewOf(this.index.read(start*IDX,Math.min(1024,this.pages-start)*IDX));
   for(let o=0;o<d.byteLength;o+=IDX){
    const bb=Array.from({length:6},(_,k)=>d.getFloat64(o+k*8,true));if(!vis(bb,v))continue;
    const n=d.getUint32(o+56,true),at=Number(d.getBigUint64(o+48,true)),g=viewOf(this.geo.read(at,n*STRIDE));
    for(let j=0;j<n;j++){
     const p=[0,1].map(i=>[0,1,2].map(k=>g.getFloat64(j*STRIDE+i*24+k*8,true))),b=bounds();extend(b,p[0]);extend(b,p[1]);if(!vis(b,v))continue;seen++;
     if(mode===2){if(out.length<limit)out.push(p);continue;}
     const a=project(p[0],v),c=project(p[1],v),z=(a[2]+c[2])/2,x=Math.max(0,Math.min(v.w-1,(a[0]+c[0])/2)),y=Math.max(0,Math.min(v.h-1,(a[1]+c[1])/2));
     const key=Math.floor(x/cell)+':'+Math.floor(y/cell),length=Math.hypot(a[0]-c[0],a[1]-c[1]),candidate={p,z,length,key};
     const prior=cells.get(key);if(!prior||z>prior.z)cells.set(key,candidate);
     out.push(candidate);if(out.length>=limit*3){out.sort((a,b)=>b.z-a.z||b.length-a.length);out.length=limit;}
    }
   }
   await new Promise(r=>setTimeout(r,0));
  }
  if(mode===2)return {lines:out,seen,limited:seen>limit};
  let picked=[...cells.values()].sort((a,b)=>b.z-a.z||b.length-a.length).slice(0,limit);
  const ids=new Set(picked);out.sort((a,b)=>b.z-a.z||b.length-a.length);
  for(const x of out){if(picked.length>=limit)break;if(!ids.has(x)){ids.add(x);picked.push(x);}}
  return {lines:picked.map(x=>x.p),seen,limited:seen>limit};
 }
}
