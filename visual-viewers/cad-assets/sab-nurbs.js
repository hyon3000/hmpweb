
// ACIS nonperiodic explicit NUBS/NURBS 3D intersection curves.
// Validate knot structure and endpoints before accepting a record layout.
export function sampleSplineCurve(record,start,end,a,b){
 const type=record[9]?.value;if(record[0]?.value!=='intcurve-curve'||!['nubs','nurbs'].includes(type))return null;
 const rational=type==='nurbs',p=record[10]?.value,k=record[12]?.value;
 if(!Number.isInteger(p)||p<1||p>12||record[11]?.value!==0||!Number.isInteger(k)||k<2||k>4096)return null;
 let i=13,knots=[],previous=-Infinity;
 for(let j=0;j<k;j++){const x=record[i++]?.value,m=record[i++]?.value;if(!Number.isFinite(x)||x<=previous||!Number.isInteger(m)||m<1||m>p)return null;previous=x;for(let n=0;n<m;n++)knots.push(x);}
 // ACIS omits one duplicated knot at each end.
 knots.unshift(knots[0]);knots.push(knots.at(-1));const count=knots.length-p-1;if(count<=p||count>8192)return null;
 const ctrl=[];for(let j=0;j<count;j++){const q=[];for(let c=0;c<(rational?4:3);c++){const t=record[i++];if(t?.tag!==6||!Number.isFinite(t.value))return null;q.push(t.value);}const w=rational?q[3]:1;if(!(w>0))return null;ctrl.push([q[0]*w,q[1]*w,q[2]*w,w]);}
 const lo=knots[p],hi=knots[count],eps=Math.max(1e-9,(hi-lo)*1e-8);
 function evaluate(t){if(t<lo-eps||t>hi+eps)return null;t=Math.max(lo,Math.min(hi,t));let l=p,h=count;if(t===hi)l=count-1;else{while(h-l>1){const m=(l+h)>>1;if(knots[m]<=t)l=m;else h=m;}}
  const d=ctrl.slice(l-p,l+1).map(q=>[...q]);for(let r=1;r<=p;r++)for(let j=p;j>=r;j--){const index=l-p+j,den=knots[index+p-r+1]-knots[index],alpha=den?(t-knots[index])/den:0;d[j]=d[j].map((x,c)=>d[j-1][c]*(1-alpha)+x*alpha);}
  return d[p].slice(0,3).map(x=>x/d[p][3]);
 }
 const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));const tolerance=Math.max(1e-5,dist(a,b)*1e-5);
 let u,v,found=false;for(const [s,t] of [[start,end],[end,start],[-start,-end],[-end,-start]]){const x=evaluate(s),y=evaluate(t);if(x&&y&&dist(x,a)<=tolerance&&dist(y,b)<=tolerance){u=s;v=t;found=true;break;}}
 if(!found)return null;
 const ps=[a],steps=Math.min(256,Math.max(8,k*4));for(let j=1;j<steps;j++){const q=evaluate(u+(v-u)*j/steps);if(!q?.every(Number.isFinite))return null;ps.push(q);}ps.push(b);return ps;
}
