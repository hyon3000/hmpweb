// DXF WCS/OCS model-space display geometry. Original document is never modified.
const xyz=p=>[Number(p?.x??0),Number(p?.y??0),Number(p?.z??0)];
const add=(a,b)=>a.map((x,i)=>x+b[i]),sub=(a,b)=>a.map((x,i)=>x-b[i]),mul=(a,k)=>a.map(x=>x*k);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>{const l=Math.hypot(...a);if(!Number.isFinite(l)||l===0)throw Error('Invalid OCS normal');return mul(a,1/l);};
const tau=2*Math.PI,rad=Math.PI/180;
export function ocs(normal=[0,0,1]){
 const z=norm(normal),x=norm(cross(Math.abs(z[0])<1/64&&Math.abs(z[1])<1/64?[0,1,0]:[0,0,1],z)),y=cross(z,x);
 return p=>add(add(mul(x,p[0]),mul(y,p[1])),mul(z,p[2]));
}
export function* insertTransforms(e,base){
 const p=xyz(e.insertionPoint),b=xyz(base),s=[e.scaleX??1,e.scaleY??1,e.scaleZ??1],t=(e.rotation??0)*rad,c=Math.cos(t),d=Math.sin(t),f=ocs(xyz(e.extrusion??{z:1})),cols=e.columnCount??1,rows=e.rowCount??1;
 if(![...p,...b,...s,t,e.columnSpacing??0,e.rowSpacing??0].every(Number.isFinite)||s.some(x=>x===0)||![cols,rows].every(x=>Number.isSafeInteger(x)&&x>=1&&x<=32767))throw Error('Invalid INSERT transform');
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++)yield q=>{const v=sub(q,b).map((x,k)=>x*s[k]);v[0]+=i*(e.columnSpacing??0);v[1]+=j*(e.rowSpacing??0);return f(add(p,[v[0]*c-v[1]*d,v[0]*d+v[1]*c,v[2]]));};
}
export function nurbsPoint(points,knots,weights,degree,t){
 const n=points.length-1,p=degree;if(!Number.isInteger(p)||p<1||p>64||n<p||knots.length!==n+p+2||weights.length!==n+1)throw Error('Invalid SPLINE data');
 if(t<knots[p]||t>knots[n+1])throw Error('SPLINE parameter outside domain');
 let lo=p,hi=n+1;while(lo+1<hi){const m=(lo+hi)>>1;if(knots[m]<=t)lo=m;else hi=m;}const k=t===knots[n+1]?n:lo;
 const d=Array.from({length:p+1},(_,j)=>{const i=k-p+j,w=weights[i];return [...mul(points[i],w),w];});
 for(let r=1;r<=p;r++)for(let j=p;j>=r;j--){const i=k-p+j,den=knots[i+p-r+1]-knots[i],alpha=den?(t-knots[i])/den:0;d[j]=d[j].map((v,h)=>(1-alpha)*d[j-1][h]+alpha*v);}
 const q=d[p];if(!q.every(Number.isFinite)||q[3]===0)throw Error('Invalid rational SPLINE weight');return q.slice(0,3).map(x=>x/q[3]);
}
function* sample(f,a,b,n){let prev=f(a);for(let i=1;i<=n;i++){const p=f(a+(b-a)*i/n);yield [prev,p];prev=p;}}
function* bulge(a,b,v){
 if(!v||Math.hypot(b[0]-a[0],b[1]-a[1])===0){yield [a,b];return;}
 const dx=b[0]-a[0],dy=b[1]-a[1],k=(1-v*v)/(4*v),c=[(a[0]+b[0])/2-dy*k,(a[1]+b[1])/2+dx*k,a[2]],r=Math.hypot(a[0]-c[0],a[1]-c[1]),start=Math.atan2(a[1]-c[1],a[0]-c[0]),sweep=4*Math.atan(v);
 yield* sample(t=>[c[0]+r*Math.cos(t),c[1]+r*Math.sin(t),a[2]],start,start+sweep,Math.max(1,Math.ceil(Math.abs(sweep)/(Math.PI/64))));
}
function* polyface(e,note){
 // Polyface mesh: VERTEX records without 71-74 are WCS vertices; face records list 1-based (signed) indices.
 const verts=[],faces=[];for(const v of e.vertices||[]){if(v.faceIdx)faces.push(v.faceIdx);else verts.push([Number(v.x)||0,Number(v.y)||0,Number(v.z)||0]);}
 let bad=0;
 for(const idx of faces){const pts=idx.filter(n=>Number.isInteger(n)&&n!==0).map(n=>verts[Math.abs(n)-1]);
  if(pts.length<3||pts.some(p=>!p||!p.every(Number.isFinite))){bad++;continue;}
  for(let k=1;k+1<pts.length;k++)yield [pts[0],pts[k],pts[k+1]];}
 if(bad)note('polyface face with invalid vertex index');
}
function* local(e,note){
 let basis;const f=p=>(basis??=ocs(xyz(e.extrusion??{z:1})))(p),th=e.thickness??0;
 if(th)note('thickness (center geometry only)');
 if(e.type==='LINE')yield [xyz(e.start),xyz(e.end)];
 else if(['3DFACE','SOLID','TRACE'].includes(e.type)){
  // SOLID/TRACE store corners in bow-tie order (1,2,4,3); 3DFACE stores polygon order. Reorder to polygon order first.
  let p=e.points.map(xyz).map(e.type==='3DFACE'?x=>x:f);if(e.type!=='3DFACE'&&p.length===4)p=[p[0],p[1],p[3],p[2]];yield [p[0],p[1],p[2]];
  if(p[3].some((x,i)=>x!==p[2][i])&&p[3].some((x,i)=>x!==p[1][i]))yield [p[0],p[2],p[3]];
 }else if(['CIRCLE','ARC','ELLIPSE'].includes(e.type)){
  const ell=e.type==='ELLIPSE',c=xyz(e.center),a=ell?xyz(e.majorAxis):[e.radius,0,0],b=ell?mul(cross(norm(xyz(e.extrusion??{z:1})),a),e.minorRatio):[0,e.radius,0];
  let start=ell?e.startParam:(e.type==='ARC'?e.startAngle*rad:0),end=ell?e.endParam:(e.type==='ARC'?e.endAngle*rad:tau);
  if(![start,end,...c,...a,...b].every(Number.isFinite)||Math.hypot(...a)===0||Math.hypot(...b)===0)throw Error('Invalid conic');
  if(end<start)end+=tau*Math.ceil((start-end)/tau);if(end===start)return;
  const at=t=>{const p=add(c,add(mul(a,Math.cos(t)),mul(b,Math.sin(t))));return ell?p:f(p);};
  yield* sample(at,start,end,Math.max(1,Math.min(4096,Math.ceil((end-start)/(Math.PI/64)))));
 }else if(e.type==='SPLINE'){
  const ps=e.controlPoints.map(xyz),k=e.knots,w=e.weights.length?e.weights:ps.map(()=>1),p=e.degree;
  if(!k.every((x,i)=>Number.isFinite(x)&&(!i||x>=k[i-1]))||!w.every(Number.isFinite)||!ps.flat().every(Number.isFinite)||!ps.length||k.length!==ps.length+p+1){note('SPLINE without valid control net');return;}
  for(let i=p;i<ps.length;i++)if(k[i+1]>k[i])yield* sample(t=>nurbsPoint(ps,k,w,p,t),k[i],k[i+1],Math.max(8,4*p));
 }else if(['LWPOLYLINE','POLYLINE'].includes(e.type)){
  if(e.type==='POLYLINE'&&(e.flags&64)){yield* polyface(e,note);return;}
  if(e.flags& 16){note('POLYLINE mesh topology');return;}
  if(e.flags&6)note('POLYLINE fitted topology');
  const vs=e.vertices||[],is3=e.type==='POLYLINE'&&e.is3d;
  if(e.constantWidth||vs.some(v=>v.startWidth||v.endWidth))note('POLYLINE width (centerline only)');
  for(let i=0;i<vs.length-(e.closed?0:1);i++){
   const x=vs[i],y=vs[(i+1)%vs.length],a=xyz(x),b=xyz(y);
   if(is3)yield [a,b];else{a[2]=b[2]=e.elevation??0;for(const p of bulge(a,b,x.bulge))yield p.map(f);}
  }
 }else note(e.type);
}
export function* displayPrimitives(e,doc,note=()=>{},transform=p=>p,stack=new Set(),layer='0'){
 const name=e.layer==='0'?layer:e.layer;const l=doc.layers.get((name||'0').toUpperCase())||doc.layers.get(name);if(e.visible===false||e.paperSpace||e.color<0||l?.isOff||l?.isFrozen)return;
 if(e.type==='INSERT'){
  const key=e.blockName.toUpperCase(),block=doc.blocks.get(key)||doc.blocks.get(e.blockName);
  if(!block||stack.has(key)||stack.size>=64){note('unresolved/cyclic INSERT');return;}
  if(block.flags&12){note('XREF');return;}if(e.attribs?.length)note('INSERT attributes');
  const next=new Set(stack);next.add(key);
  for(const f of insertTransforms(e,block.basePoint))for(const item of block.entities)yield* displayPrimitives(item,doc,note,p=>transform(f(p)),next,name);
 }else for(const p of local(e,note)){const q=p.map(transform);if(!q.every(v=>v.every(Number.isFinite)))throw Error('Invalid geometry coordinates');yield q;}
}
