// Orthographic projection; larger forward depth is nearer.
// Conservative tile occlusion: only a triangle covering all four tile corners
// may establish a depth for that tile. No center-only guesses.
export function threshold(x){return Number.isFinite(Number(x))?Math.max(0,Math.min(100,Number(x))):0;}
export function screenRect(s){let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,z0=Infinity,z1=-Infinity,z=0;for(const p of s){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1]);z0=Math.min(z0,p[2]);z1=Math.max(z1,p[2]);z+=p[2];}return {x0,y0,x1,y1,z0,z1,z:z/s.length};}
export function onScreen(r,v){return r.x0<=v.w&&r.x1>=0&&r.y0<=v.h&&r.y1>=0;}
export function tooSmall(r,t){return t>0&&Math.max(r.x1-r.x0,r.y1-r.y0)<t;}
export class OcclusionGrid {
 constructor(v){this.v=v;this.step=Math.max(2,Math.ceil(Math.sqrt(v.w*v.h/65536)));this.cols=Math.ceil(v.w/this.step);this.rows=Math.ceil(v.h/this.step);this.depth=new Float64Array(this.cols*this.rows);this.depth.fill(-Infinity);}
 range(r){const k=this.step;return [Math.max(0,Math.min(this.cols-1,Math.floor(r.x0/k))),Math.max(0,Math.min(this.rows-1,Math.floor(r.y0/k))),Math.max(0,Math.min(this.cols-1,Math.floor(r.x1/k))),Math.max(0,Math.min(this.rows-1,Math.floor(r.y1/k)))];}
 add(s,r){if(s.length!==3)return;const [a,b,c]=s,ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],det=ux*vy-uy*vx;if(Math.abs(det)<1e-12)return;
 const k=this.step,[x0,y0,x1,y1]=this.range(r);
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){let min=Infinity,full=true;
  for(let j=0;j<4;j++){const xx=(j&1)?Math.min(this.v.w,(x+1)*k):x*k,yy=(j&2)?Math.min(this.v.h,(y+1)*k):y*k;
   const dx=xx-a[0],dy=yy-a[1],u=(dx*vy-dy*vx)/det,w=(ux*dy-uy*dx)/det;
   if(u<0||w<0||u+w>1){full=false;break;}min=Math.min(min,a[2]+u*(b[2]-a[2])+w*(c[2]-a[2]));
  }
  if(full){const i=y*this.cols+x;this.depth[i]=Math.max(this.depth[i],min);}
 }}
 hidden(r){const [x0,y0,x1,y1]=this.range(r),eps=1e-9*Math.max(1,Math.abs(r.z1));for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)if(!(this.depth[y*this.cols+x]>r.z1+eps))return false;return true;}
}
// Bounded min-heap: if still over budget after visibility/size rejection,
// keep nearest primitives. No area or other score overrides depth.
export class Nearest {
 constructor(limit){this.limit=limit;this.a=[];}
 accepts(z){return this.a.length<this.limit||z>this.a[0].z;}
 add(o){const a=this.a;if(a.length<this.limit){let i=a.length;a.push(o);while(i){let p=(i-1)>>1;if(a[p].z<=o.z)break;a[i]=a[p];i=p;}a[i]=o;return;}if(o.z<=a[0].z)return;let i=0;while(2*i+1<a.length){let j=2*i+1;if(j+1<a.length&&a[j+1].z<a[j].z)j++;if(a[j].z>=o.z)break;a[i]=a[j];i=j;}a[i]=o;}
 objects(){return this.a.sort((a,b)=>b.z-a.z).map(x=>x.p);}
}
// A scan with scan.reuses=true passes the same scratch arrays to every visit; the one that is kept is copied here.
const clonePrim=p=>{const q=p.map(x=>x.slice());if(p.c)q.c=p.c.slice();return q;};
// scan(visitor) must enumerate the same snapshot twice; visitor receives
// world coordinates and already-projected screen coordinates.
export async function selectVisible3(scan,v,limit,minPx=0,abort=()=>false,occlusion=true){
 const t=threshold(minPx),grid=new OcclusionGrid(v),nearest=new Nearest(limit);
 let seen=0,small=0,occluded=0,eligible=0;
 if(occlusion&&!await scan((p,s)=>{const r=screenRect(s);if(!onScreen(r,v))return;if(!tooSmall(r,t))grid.add(s,r);},abort))return null;
 if(!await scan((p,s)=>{const r=screenRect(s);if(!onScreen(r,v))return;seen++;
  if(occlusion&&grid.hidden(r)){occluded++;return;}if(tooSmall(r,t)){small++;return;}eligible++;if(nearest.accepts(r.z))nearest.add({p:scan.reuses?clonePrim(p):p,z:r.z});
 },abort))return null;
 return {objects:nearest.objects(),seen,occluded,small,eligible,limited:eligible>limit,distanceDropped:Math.max(0,eligible-limit),minPx:t,tilePx:grid.step};
}

// Typed variant for meshes: same selection and the same heap and order as selectVisible3, but the nearest primitives are kept in fixed typed arrays
// (no per-primitive objects; the scan may reuse its arrays). Returns {fr:{n,pts,cnt,col},seen,occluded,small,eligible,limited,distanceDropped,minPx,tilePx}.
export async function selectVisibleFrame(scan,v,limit,minPx=0,abort=()=>false,occlusion=true){
 const t=threshold(minPx),grid=new OcclusionGrid(v);
 const z=new Float64Array(limit),pts=new Float64Array(limit*9),cnt=new Uint8Array(limit),col=new Uint8Array(limit*4),heap=new Int32Array(limit);let size=0;
 const fill=(slot,p,zz)=>{z[slot]=zz;const k=p.length,o=slot*9;cnt[slot]=k===2||k===3?k:0;if(cnt[slot])for(let j=0;j<k;j++){const q=p[j];pts[o+j*3]=q[0];pts[o+j*3+1]=q[1];pts[o+j*3+2]=q[2];}if(p.c){col[slot*4]=p.c[0];col[slot*4+1]=p.c[1];col[slot*4+2]=p.c[2];col[slot*4+3]=1;}else col[slot*4+3]=0;};
 const accepts=zz=>size<limit||zz>z[heap[0]];
 const add=(p,zz)=>{
  if(size<limit){const slot=size;fill(slot,p,zz);let i=size++;while(i){const q=(i-1)>>1;if(z[heap[q]]<=zz)break;heap[i]=heap[q];i=q;}heap[i]=slot;return;}
  if(zz<=z[heap[0]])return;
  const slot=heap[0];fill(slot,p,zz);let i=0;while(2*i+1<size){let j=2*i+1;if(j+1<size&&z[heap[j+1]]<z[heap[j]])j++;if(z[heap[j]]>=zz)break;heap[i]=heap[j];i=j;}heap[i]=slot;
 };
 let seen=0,small=0,occluded=0,eligible=0;
 if(occlusion&&!await scan((p,s)=>{const r=screenRect(s);if(!onScreen(r,v))return;if(!tooSmall(r,t))grid.add(s,r);},abort))return null;
 if(!await scan((p,s)=>{const r=screenRect(s);if(!onScreen(r,v))return;seen++;
  if(occlusion&&grid.hidden(r)){occluded++;return;}if(tooSmall(r,t)){small++;return;}eligible++;if(accepts(r.z))add(p,r.z);
 },abort))return null;
 const order=Array.from(heap.subarray(0,size)).sort((a,b)=>z[b]-z[a]),n=order.length,fp=new Float64Array(n*9),fc=new Uint8Array(n),fl=new Uint8Array(n*4);
 for(let i=0;i<n;i++){const sl=order[i];fp.set(pts.subarray(sl*9,sl*9+9),i*9);fc[i]=cnt[sl];fl.set(col.subarray(sl*4,sl*4+4),i*4);}
 return {fr:{n,pts:fp,cnt:fc,col:fl},seen,occluded,small,eligible,limited:eligible>limit,distanceDropped:Math.max(0,eligible-limit),minPx:t,tilePx:grid.step};
}
