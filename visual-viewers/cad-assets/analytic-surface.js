
// ACIS analytic surfaces: inverse/forward maps and trim tessellation.
// Unsupported topology is reported, never silently replaced by an untrimmed solid.
const add=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),mul=(a,k)=>a.map(v=>v*k);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const len=a=>Math.hypot(...a),norm=a=>mul(a,1/(len(a)||1)),TAU=2*Math.PI;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const unwrap=(v,prev)=>v+TAU*Math.round((prev-v)/TAU);
export function surfaceMap(type,r,loops=[]){
 const v=i=>r[i]?.value,o=v(4);if(!Array.isArray(o))return null;
 let z,x,y,R=1,ratio=1,slope=0,minor=0;
 if(type==='sphere-surface'){
  R=Math.abs(v(5));let m=[0,0,0];for(const loop of loops)for(const p of loop)m=add(m,norm(sub(p,o)));
  // Select a pole away from small trimmed patches.
  z=norm(v(6));if(len(m)>1e-6){const n=norm(m),axis=Math.abs(n[2])<.8?[0,0,1]:[1,0,0];z=norm(cross(n,axis));}
  x=norm(cross(Math.abs(z[2])<.8?[0,0,1]:[1,0,0],z));
 }else{
  z=norm(v(5));x=norm(type==='torus-surface'?v(8):v(6));
  if(type==='cone-surface'){R=len(v(6));ratio=Math.abs(v(7));if(Math.abs(v(11))<1e-10)return null;slope=v(10)/v(11);}
  if(type==='torus-surface'){R=Math.abs(v(6));minor=Math.abs(v(7));if(!(R>minor&&minor>0))return null;}
 }
 x=norm(sub(x,mul(z,dot(x,z))));y=norm(cross(z,x));
 if(![...o,...x,...y,...z,R,ratio,slope,minor].every(Number.isFinite)||len(x)<.9||len(z)<.9||!(R>0&&ratio>0))return null;
 const coord=p=>{const q=sub(p,o);return [dot(q,x),dot(q,y),dot(q,z)];};
 const world=(a,b,c)=>add(o,add(mul(x,a),add(mul(y,b),mul(z,c))));
 if(type==='plane-surface')return {inverse:p=>coord(p).slice(0,2),eval:(u,v)=>world(u,v,0),scale:1,periodic:[false,false],step:[Infinity,Infinity]};
 if(type==='cone-surface')return {inverse:p=>{const [a,b,c]=coord(p);return [Math.atan2(b/ratio,a),c];},eval:(u,v)=>world((R+v*slope)*Math.cos(u),(R+v*slope)*ratio*Math.sin(u),v),scale:R,periodic:[true,false],step:[Math.PI/24,Infinity]};
 if(type==='sphere-surface')return {inverse:p=>{const [a,b,c]=coord(p);return [Math.atan2(b,a),Math.asin(clamp(c/R,-1,1))];},eval:(u,v)=>world(R*Math.cos(v)*Math.cos(u),R*Math.cos(v)*Math.sin(u),R*Math.sin(v)),scale:R,periodic:[true,false],step:[Math.PI/24,Math.PI/24]};
 if(type==='torus-surface')return {inverse:p=>{const [a,b,c]=coord(p);return [Math.atan2(b,a),Math.atan2(c,Math.hypot(a,b)-R)];},eval:(u,v)=>world((R+minor*Math.cos(v))*Math.cos(u),(R+minor*Math.cos(v))*Math.sin(u),minor*Math.sin(v)),scale:R+minor,periodic:[true,true],step:[Math.PI/24,Math.PI/24]};
 return null;
}
export function tessellateTrim(type,record,loops,emit){
 const map=surfaceMap(type,record,loops);if(!map||!loops.length)return false;
 const uv=[];for(const loop of loops){const a=[];for(const p of loop){let q=map.inverse(p);if(!q.every(Number.isFinite)||len(sub(map.eval(...q),p))>Math.max(1e-5,map.scale*1e-5))return false;
  if(a.length)q=q.map((n,k)=>map.periodic[k]?unwrap(n,a.at(-1)[k]):n);a.push(q);
 }uv.push(a);}
 const equal=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6;
 let polys=[];
 // Two noncontractible horizontal rings bound a complete cylinder/cone band.
 const rings=uv.filter(a=>Math.abs(Math.abs(a.at(-1)[0]-a[0][0])-TAU)<1e-5&&a.every(p=>Math.abs(p[1]-a[0][1])<1e-5));
 if(rings.length===2&&uv.length===2&&type==='cone-surface'){
  const lo=Math.min(rings[0][0][1],rings[1][0][1]),hi=Math.max(rings[0][0][1],rings[1][0][1]);if(hi-lo<1e-10)return false;
  polys=[[[0,lo],[TAU,lo],[TAU,hi],[0,hi]]];
 }else{
  if(uv.some(a=>!equal(a[0],a.at(-1))))return false;
  const anchor=uv[0].reduce((s,p)=>s+p[0],0)/uv[0].length;
  polys=uv.map(a=>{const p=a.slice(0,-1);const mean=p.reduce((s,q)=>s+q[0],0)/p.length;const shift=map.periodic[0]?TAU*Math.round((anchor-mean)/TAU):0;return p.map(q=>[q[0]+shift,q[1]]);});
 }
 const edges=[],ys=[];for(const a of polys){if(a.length<3)return false;for(let i=0;i<a.length;i++){const p=a[i],q=a[(i+1)%a.length];ys.push(p[1]);if(Math.abs(p[1]-q[1])>1e-10)edges.push([p,q]);}}
 ys.sort((a,b)=>a-b);const cuts=ys.filter((x,i)=>!i||x-ys[i-1]>1e-9);
 if(cuts.length>2048||edges.length>4096)return false;
 const triangles=[];const at=(e,y)=>e[0][0]+(e[1][0]-e[0][0])*(y-e[0][1])/(e[1][1]-e[0][1]);
 const tri=(a,b,c)=>{if(len(cross(sub(b,a),sub(c,a)))>1e-14)triangles.push([a,b,c]);};
 for(let i=1;i<cuts.length;i++){
  const lo=cuts[i-1],hi=cuts[i],mid=(lo+hi)/2;
  const active=edges.filter(e=>mid>Math.min(e[0][1],e[1][1])&&mid<Math.max(e[0][1],e[1][1])).sort((a,b)=>at(a,mid)-at(b,mid));
  if(active.length%2)return false;
  const ny=Math.max(1,Math.ceil((hi-lo)/map.step[1]));
  for(let j=0;j<ny;j++){const ya=lo+(hi-lo)*j/ny,yb=lo+(hi-lo)*(j+1)/ny;
   for(let k=0;k<active.length;k+=2){const l=active[k],r=active[k+1],la=at(l,ya),ra=at(r,ya),lb=at(l,yb),rb=at(r,yb),nx=Math.max(1,Math.ceil(Math.max(ra-la,rb-lb)/map.step[0]));
    for(let u=0;u<nx;u++){const a=map.eval(la+(ra-la)*u/nx,ya),b=map.eval(la+(ra-la)*(u+1)/nx,ya),c=map.eval(lb+(rb-lb)*(u+1)/nx,yb),d=map.eval(lb+(rb-lb)*u/nx,yb);tri(a,b,c);tri(a,c,d);if(triangles.length>16384)return false;}
   }
  }
 }
 if(!triangles.length)return false;for(const t of triangles)emit(t);return true;
}
