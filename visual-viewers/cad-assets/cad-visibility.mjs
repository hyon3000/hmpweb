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
  for(const [xx,yy] of [[x*k,y*k],[Math.min(this.v.w,(x+1)*k),y*k],[x*k,Math.min(this.v.h,(y+1)*k)],[Math.min(this.v.w,(x+1)*k),Math.min(this.v.h,(y+1)*k)]]){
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
 add(o){const a=this.a;if(a.length<this.limit){let i=a.length;a.push(o);while(i){let p=(i-1)>>1;if(a[p].z<=o.z)break;a[i]=a[p];i=p;}a[i]=o;return;}if(o.z<=a[0].z)return;let i=0;while(2*i+1<a.length){let j=2*i+1;if(j+1<a.length&&a[j+1].z<a[j].z)j++;if(a[j].z>=o.z)break;a[i]=a[j];i=j;}a[i]=o;}
 objects(){return this.a.sort((a,b)=>b.z-a.z).map(x=>x.p);}
}
// scan(visitor) must enumerate the same snapshot twice; visitor receives
// world coordinates and already-projected screen coordinates.
export async function selectVisible3(scan,v,limit,minPx=0,abort=()=>false,occlusion=true){
 const t=threshold(minPx),grid=new OcclusionGrid(v),nearest=new Nearest(limit);
 let seen=0,small=0,occluded=0,eligible=0;
 if(occlusion&&!await scan((p,s)=>{const r=screenRect(s);if(!onScreen(r,v))return;if(!tooSmall(r,t))grid.add(s,r);},abort))return null;
 if(!await scan((p,s)=>{const r=screenRect(s);if(!onScreen(r,v))return;seen++;
  if(occlusion&&grid.hidden(r)){occluded++;return;}if(tooSmall(r,t)){small++;return;}eligible++;nearest.add({p,z:r.z});
 },abort))return null;
 return {objects:nearest.objects(),seen,occluded,small,eligible,limited:eligible>limit,distanceDropped:Math.max(0,eligible-limit),minPx:t,tilePx:grid.step};
}
