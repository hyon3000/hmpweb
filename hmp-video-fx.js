/* Time-varying (graph) parameters shared by the preview and by Save As.
 * Curves are lists of {x: 0..1 of the source duration, y: value}, linear between points.
 * Everything here is pure: the same functions drive the preview canvas and the export filters. */
(function(g){'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const num=v=>{v=Number(v);if(!Number.isFinite(v))throw Error('Invalid curve value');return String(+v.toPrecision(15));};
// Sorted, finite, de-duplicated (the last point at one time wins), times clamped to 0..1.
function norm(points){
 const m=new Map();for(const p of points||[]){const x=Number(p?.x),y=Number(p?.y);if(Number.isFinite(x)&&Number.isFinite(y))m.set(clamp(x,0,1),{y,m:p.m==='s'||p.m==='c'?p.m:''});}
 return flatten([...m].sort((a,b)=>a[0]-b[0]).map(([x,v])=>v.m?{x,y:v.y,m:v.m}:{x,y:v.y}));
}
// Interpolation modes. A point may carry m='s' (step: hold its value until the next point) or m='c' (smooth:
// monotone cubic, Fritsch-Carlson) for the segment that STARTS at it; no m = linear. Both are turned into dense
// piecewise-linear points here, so value(), expr(), clock() and the colour/geometry code stay linear-only and the
// preview (HMPPlaybackGraph.value) and the export agree by construction. Input must be sorted by x.
function flatten(p){
 if(!p.some(q=>q.m==='s'||q.m==='c'))return p;
 const n=p.length,K=Math.max(1,Math.min(16,Math.floor(4000/n))),out=[{x:p[0].x,y:p[0].y}];
 const d=[],t=new Array(n).fill(0);for(let i=0;i+1<n;i++)d.push((p[i+1].y-p[i].y)/(p[i+1].x-p[i].x));
 if(n>1){t[0]=d[0];t[n-1]=d[n-2];for(let i=1;i<n-1;i++)t[i]=d[i-1]*d[i]<=0?0:(d[i-1]+d[i])/2;
  for(let i=0;i+1<n;i++){if(d[i]===0){t[i]=0;t[i+1]=0;continue;}const a=t[i]/d[i],b=t[i+1]/d[i],h=Math.hypot(a,b);if(h>3){t[i]=3*a/h*d[i];t[i+1]=3*b/h*d[i];}}}
 for(let i=0;i+1<n;i++){
  const a=p[i],b=p[i+1],w=b.x-a.x;
  if(a.m==='s'){const e=b.x-Math.min(1e-7,w/4);if(e>a.x)out.push({x:e,y:a.y});}
  else if(a.m==='c')for(let k=1;k<K;k++){const s=k/K,s2=s*s,s3=s2*s;
   out.push({x:a.x+w*s,y:(2*s3-3*s2+1)*a.y+(s3-2*s2+s)*w*t[i]+(-2*s3+3*s2)*b.y+(s3-s2)*w*t[i+1]});}
  out.push({x:b.x,y:b.y});
 }
 return out;
}
// The same curve seen from the other end (reverse playback): x -> 1-x. p must come from norm() (so linear).
function mirror(p){return p.map(({x,y})=>({x:1-x,y})).reverse();}
// The curve moved earlier by dx (so shift(p,dx) at x equals p at x+dx); p from norm(). Used for reversed video, whose frame i
// shows the source frame one frame before the mirrored time.
function shift(p,dx){return [{x:0,y:valueN(p,dx,0)},...p.filter(q=>q.x>dx).map(q=>({x:q.x-dx,y:q.y}))];}
// Same rule as the player's HMPPlaybackGraph.value: flat before the first and after the last point.
// valueN takes points that norm() has already sorted, so loops can normalise a curve once.
function valueN(p,x,base){
 if(!p.length)return base;if(x<=p[0].x)return p[0].y;if(x>=p.at(-1).x)return p.at(-1).y;
 let lo=0,hi=p.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(p[mid].x<=x)lo=mid;else hi=mid;}
 const a=p[lo],b=p[hi];return a.y+(b.y-a.y)*(x-a.x)/(b.x-a.x);
}
function value(points,x,base){return valueN(norm(points),x,base);}
// Balanced if() tree over pieces [{end, expr}] (last end = Infinity): depth ~log2(n), size O(n).
function tree(pieces,tv){
 const go=(a,b)=>{if(a===b)return pieces[a].expr;const m=(a+b)>>1;return 'if(lt('+tv+','+num(pieces[m].end)+'),'+go(a,m)+','+go(m+1,b)+')';};
 return go(0,pieces.length-1);
}
// FFmpeg expression of a piecewise-linear curve in seconds (tv = time variable in source seconds).
function expr(points,D,base,tv='t'){
 const p=norm(points);if(!p.length)return num(base);if(p.length===1)return num(p[0].y);
 const pieces=[{end:p[0].x*D,expr:num(p[0].y)}];
 for(let i=1;i<p.length;i++){const a=p[i-1],b=p[i],x0=a.x*D,x1=b.x*D;if(!(x1>x0))continue;pieces.push({end:x1,expr:'('+num(a.y)+'+'+num((b.y-a.y)/(x1-x0))+'*('+tv+'-'+num(x0)+'))'});}
 pieces.push({end:Infinity,expr:num(p.at(-1).y)});
 return tree(pieces,tv);
}
// Speed curve (percent) -> exact output clock. Same maths as HMPPlaybackGraph.audioClock.
function clock(points,D,basePercent,lo=.1,hi=5){
 const p=norm(points),knots=[...new Set([0,...p.map(q=>q.x),1])],segs=[];let elapsed=0;
 const sp=x=>clamp(value(p,x,basePercent)/100,lo,hi);
 for(let i=1;i<knots.length;i++){
  const start=knots[i-1]*D,end=knots[i]*D;if(!(end>start))continue;
  const initial=sp(knots[i-1]),final=sp(knots[i]),slope=(final-initial)/(end-start),flat=Math.abs(final-initial)<1e-8;
  const length=flat?(end-start)/initial:Math.log1p((final-initial)/initial)/slope;
  segs.push({start,end,initial,slope,flat,at:elapsed,until:elapsed+length});elapsed+=length;
 }
 const locate=(t,edge)=>{let lo2=0,hi2=segs.length-1;while(lo2<hi2){const m=(lo2+hi2)>>1;if(segs[m][edge]<t)lo2=m+1;else hi2=m;}return segs[lo2];};
 return {total:elapsed,segs,
  output(u){const t=clamp(u,0,D),s=locate(t,'end'),d=t-s.start;return s.at+(s.flat?d/s.initial:Math.log1p(d*s.slope/s.initial)/s.slope);},
  source(T){const t=clamp(T,0,elapsed),s=locate(t,'until'),d=t-s.at;return clamp(s.start+(s.flat?d*s.initial:s.initial*Math.expm1(d*s.slope)/s.slope),s.start,s.end);},
  // Inverse: source seconds as a function of output seconds tv (the sound's final stage runs on the output clock).
  invExpr(tv='t'){
   const pieces=segs.map(s=>({end:s.until,expr:s.flat?'('+num(s.start)+'+('+tv+'-'+num(s.at)+')*'+num(s.initial)+')':'('+num(s.start)+'+'+num(s.initial/s.slope)+'*(exp('+num(s.slope)+'*('+tv+'-'+num(s.at)+'))-1))'}));
   pieces[pieces.length-1].end=Infinity;return tree(pieces,tv);
  },
  // setpts expression: output seconds as a function of source seconds tv.
  expr(tv='t'){
   if(segs.length===1&&segs[0].flat)return '('+num(1/segs[0].initial)+'*'+tv+')';
   const pieces=segs.map(s=>({end:s.end,expr:s.flat?'('+num(s.at)+'+('+tv+'-'+num(s.start)+')/'+num(s.initial)+')':'('+num(s.at)+'+log(1+'+num(s.slope/s.initial)+'*('+tv+'-'+num(s.start)+'))/'+num(s.slope)+')'}));
   pieces[pieces.length-1].end=Infinity;return tree(pieces,tv);
  }};
}
// Output frame (canvas) geometry. Scale first, then rotate clockwise about the centre (the CSS order
// rotate() scale() used before), black outside the picture. The box is the largest bounding box
// over the whole timeline so the output size never changes between frames.
const even=n=>Math.max(2,Math.ceil(n/2-1e-9)*2);
function bbox(w,h,deg,sx,sy){const a=deg*Math.PI/180,c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a)),W=w*sx,H=h*sy;return [W*c+H*s,W*s+H*c];}
// Largest output canvas: 64 megapixels (256 MB as RGBA). Above it the whole composition is scaled by k < 1.
const MAX_AREA=64e6;
function frameSize(w,h,rot,sx,sy,D){
 // rot: degrees, sx/sy: percent. Each is {points, base}. Returns [cw, ch, k]; k = 1 unless the canvas was capped.
 const R=norm(rot.points),X=norm(sx.points),Y=norm(sy.points);
 const knots=new Set([0,1]);for(const p of [R,X,Y])for(const q of p)knots.add(q.x);
 const xs=[...knots].sort((a,b)=>a-b),samples=[];
 for(let i=0;i<xs.length;i++){samples.push(xs[i]);if(i&&xs[i]>xs[i-1])for(let k=1;k<64;k++)samples.push(xs[i-1]+(xs[i]-xs[i-1])*k/64);}
 let mw=0,mh=0;
 for(const x of samples){const [bw,bh]=bbox(w,h,valueN(R,x,rot.base),valueN(X,x,sx.base)/100,valueN(Y,x,sy.base)/100);mw=Math.max(mw,bw);mh=Math.max(mh,bh);}
 const W=Math.min(16384,mw),H=Math.min(16384,mh);
 if(W*H<=MAX_AREA)return [even(W),even(H),1];
 // Too large: shrink picture, box and canvas by the same factor s (floored to even, so the area stays under the cap).
 const s=Math.sqrt(MAX_AREA/(W*H))*(1-1e-9);
 return [Math.max(2,Math.floor(W*s/2)*2),Math.max(2,Math.floor(H*s/2)*2),s];
}
// Draw one frame of src (w x h) into ctx of size cw x ch with the given transform. Used by the preview
// (and by anything that must reproduce it from pixels). k = output scale from frameSize (1 unless capped).
// filter (optional CSS filter string) colours the picture only, as the export does, so the black padding stays black.
// Returns true when that worked; false means no ctx.filter support, and the caller colours the canvas with CSS instead.
function draw(ctx,src,w,h,cw,ch,deg,sxPct,syPct,filter='',k=1){
 ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#000';ctx.fillRect(0,0,cw,ch);
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 const canFilter='filter' in ctx;let onPicture=false;
 if(canFilter&&filter){ctx.filter=filter;onPicture=ctx.filter!=='none';}
 ctx.translate(cw/2,ch/2);ctx.rotate(deg*Math.PI/180);ctx.scale(sxPct/100*k,syPct/100*k);ctx.drawImage(src,-w/2,-h/2,w,h);
 if(canFilter)ctx.filter='none';
 ctx.setTransform(1,0,0,1,0,0);
 return onPicture;
}
// FFmpeg filter-graph fragments for per-frame geometry, all driven by the source clock tv.
// Order = the preview: scale (sx, sy about the centre) then rotate clockwise about the centre, black outside.
// The scaled copy is overlaid on a black canvas of the fixed output size, then the canvas is rotated.
function geometryGraph(cw,ch,rot,sx,sy,D,tv='t',k=1){
 const X='('+expr(sx.points,D,sx.base,tv)+')/100',Y='('+expr(sy.points,D,sy.base,tv)+')/100',a='('+expr(rot.points,D,rot.base,tv)+')*PI/180';
 return {
  bg:`scale=${cw}:${ch}:flags=neighbor,lutyuv=y=0:u=128:v=128`,
  scale:`scale=w='max(2,trunc(iw*(${X})*${k}/2)*2)':h='max(2,trunc(ih*(${Y})*${k}/2)*2)':eval=frame:flags=bilinear`,
  overlay:`overlay=x='(W-w)/2':y='(H-h)/2':eval=frame:shortest=1`,
  rotate:`rotate=a='${a}':ow=iw:oh=ih:c=black:bilinear=1`};
}
// Per-frame colour as ONE geq filter (gbrp in). Same stages and clipping as the constant-colour export and the
// CSS preview: brightness, contrast, saturate, hue-rotate, gamma. The 6 per-frame coefficients are computed once
// per frame at pixel (0,0) and kept in expression slots. c = {brightness,contrast,saturation,gamma,hue}:{points,base}.
function colorGeq(c,D,tv='T'){
 const DEF={brightness:100,contrast:100,saturation:100,gamma:1,hue:0};
 const act=k=>c[k].points.length>0||c[k].base!==DEF[k];
 const E=k=>'('+expr(c[k].points,D,c[k].base,tv)+')';
 const L=[.213,.715,.072],A=[.787,-.715,-.072,-.213,.285,-.072,-.213,-.715,.928],Z=[-.213,-.715,.928,.143,.140,-.283,-.787,.715,.072];
 const clip=x=>'clip('+x+',0,255)',v=['r(X,Y)','g(X,Y)','b(X,Y)'],ld=n=>'ld('+n+')';
 const frame=[];
 if(act('brightness'))frame.push('st(0,'+E('brightness')+'/100)');
 if(act('contrast'))frame.push('st(1,'+E('contrast')+'/100)');
 if(act('saturation'))frame.push('st(2,'+E('saturation')+'/100)');
 if(act('hue'))frame.push('st(3,cos('+E('hue')+'*PI/180))','st(4,sin('+E('hue')+'*PI/180))');
 if(act('gamma'))frame.push('st(5,1/'+E('gamma')+')');
 const mix=act('saturation')||act('hue');
 const stage=j=>{let x=v[j];if(act('brightness'))x=clip(x+'*'+ld(0));if(act('contrast'))x=clip('('+x+'-127.5)*'+ld(1)+'+127.5');return x;};
 const plane=i=>{
  let w,pre='';
  if(mix){
   pre='('+[0,1,2].map(j=>'st('+(6+j)+','+stage(j)+')').join('+')+(act('saturation')?'+st(9,'+L.map((l,j)=>l+'*'+ld(6+j)).join('+')+')':'')+')*0+';
   const sat=j=>act('saturation')?clip(ld(9)+'*(1-'+ld(2)+')+'+ld(2)+'*'+ld(6+j)):ld(6+j);
   w=act('hue')?clip([0,1,2].map(j=>'('+L[j]+'+'+ld(3)+'*'+A[i*3+j]+'+'+ld(4)+'*'+Z[i*3+j]+')*'+sat(j)).join('+')):sat(i);
  }else w=stage(i);
  return (frame.length?'if(eq(X+Y,0),'+frame.join('+')+',0);':'')+pre+(act('gamma')?'255*pow('+w+'/255,'+ld(5)+')':w);
 };
 return "geq=r='"+plane(0)+"':g='"+plane(1)+"':b='"+plane(2)+"'";
}
// Fast per-frame colour: the same stages as colorGeq (brightness, contrast, saturate, hue-rotate, gamma, 8-bit gbrp),
// but built from lutrgb / colorchannelmixer, whose settings are changed per frame by a sendcmd command file
// (one interval per output frame, evaluated at the frame time). Those filters are table/matrix look-ups, so they run
// at a normal filter speed (geq evaluates an expression for every pixel). c as for colorGeq. Returns
// {filters, commands}: put `sendcmd=f=<file>` before the filters and write `commands` to that file. Intervals are
// centred on k*dt (frame times of a constant-rate clip); dt = one source frame, widened so the file stays small.
function colorFast(c,D,fps,file){
 const DEF={brightness:100,contrast:100,saturation:100,gamma:1,hue:0};
 const P={};for(const k of Object.keys(DEF))P[k]=norm(c[k].points);
 const act=k=>P[k].length>0||c[k].base!==DEF[k],val=(k,t)=>valueN(P[k],clamp(t/D,0,1),c[k].base);
 const curved=k=>P[k].length>1;
 const L=[.213,.715,.072],A=[.787,-.715,-.072,-.213,.285,-.072,-.213,-.715,.928],Z=[-.213,-.715,.928,.143,.140,-.283,-.787,.715,.072];
 const n6=v=>String(+v.toFixed(6));
 const stages=[
  {k:['brightness'],id:'lutrgb@b',on:act('brightness'),opts:t=>{const e='val*'+n6(val('brightness',t)/100);return {r:e,g:e,b:e};}},
  {k:['contrast'],id:'lutrgb@c',on:act('contrast'),opts:t=>{const e='(val-maxval/2)*'+n6(val('contrast',t)/100)+'+maxval/2';return {r:e,g:e,b:e};}},
  {k:['saturation'],id:'colorchannelmixer@s',on:act('saturation'),opts:t=>{const s=val('saturation',t)/100,o={};
   ['rr','rg','rb','gr','gg','gb','br','bg','bb'].forEach((q,i)=>{o[q]=n6(L[i%3]*(1-s)+(Math.floor(i/3)===i%3?s:0));});return o;}},
  {k:['hue'],id:'colorchannelmixer@h',on:act('hue'),opts:t=>{const h=val('hue',t)*Math.PI/180,co=Math.cos(h),si=Math.sin(h),o={};
   ['rr','rg','rb','gr','gg','gb','br','bg','bb'].forEach((q,i)=>{o[q]=n6(L[i%3]+co*A[i]+si*Z[i]);});return o;}},
  {k:['gamma'],id:'lutrgb@g',on:act('gamma'),opts:t=>{const e='maxval*exp(log(val/maxval)*'+n6(1/val('gamma',t))+')';return {r:e,g:e,b:e};}},
 ].filter(s=>s.on);
 const filters=['format=gbrp10le'];
 for(const s of stages)filters.push(s.id+'='+Object.entries(s.opts(0)).map(([q,v])=>q+'='+v).join(':'));
 const moving=stages.filter(s=>s.k.some(curved));
 const dt=Math.max(1/(fps>0?fps:30),D/40000),lines=[];
 const last={};
 if(moving.length)for(let k=0;;k++){
  const t=k*dt,a=k?t-dt/2:0,b=t+dt/2,parts=[];
  for(const s of moving){const o=s.opts(t),key=JSON.stringify(o);if(last[s.id]===key)continue;last[s.id]=key;
   for(const [q,v] of Object.entries(o))parts.push(s.id+' '+q+" '"+v+"'");}
  if(parts.length)lines.push(a.toFixed(6)+'-'+b.toFixed(6)+' '+parts.join(', ')+';');
  if(b>=D+dt)break;
 }
 filters.push('format=yuv420p');return {filters,commands:lines.length?lines.join('\n')+'\n':''};
}
// Streaming time-warp + pitch of interleaved f32 audio, disk to disk. The source is read through a sliding
// window (about 8 s), so memory does not grow with the duration. read(start,count)->planes, write(planes).
// Uses the same grain/overlap-add stretcher as the media editor (HMPMediaStretch).
async function warpAudio({read,write,total,rate,channels,clock,pitch,outFrames,progress,signal}){
 const Base=g.HMPMediaStretch;if(!Base)throw Error('Audio stretcher is not loaded');
 const WINDOW=Math.max(rate*8,65536);
 class Stream extends Base{
  constructor(){super(Array.from({length:channels},()=>({length:total})),rate,0,1,0,{frames:outFrames,
   position:f=>clamp(clock.source(f/rate),0,Math.max(0,total/rate))*rate,pitch:f=>2**(pitch(clock.source(f/rate))/12)});
   this.lo=0;this.hi=0;this.buf=[];}
  load(i){const lo=Math.max(0,i-(rate>>1)),hi=Math.min(total,lo+WINDOW);this.buf=read(lo,hi-lo);this.lo=lo;this.hi=hi;}
  sample(c,x){const i=Math.floor(x),f=x-i;return this.at(c,i)*(1-f)+this.at(c,i+1)*f;}
  at(c,i){if(i<0||i>=total)return 0;if(i<this.lo||i>=this.hi)this.load(i);return this.buf[c][i-this.lo]||0;}
 }
 const st=new Stream();
 for(let done=0;done<outFrames;){
  signal?.throwIfAborted();
  const n=Math.min(16384,outFrames-done);write(st.read(n));done+=n;progress?.(done/outFrames);
  if(!(done%(16384*16)))await new Promise(r=>setTimeout(r,0));
 }
}
g.HMPVideoFx={warpAudio,clamp,norm,flatten,mirror,shift,value,expr,tree,clock,bbox,frameSize,draw,geometryGraph,colorGeq,colorFast,even,num};
})(globalThis);
