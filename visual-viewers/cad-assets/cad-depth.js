/* Orthographic depth renderer. Larger world-forward depth is nearer.
   GPU depth test first; bounded CPU fallback if WebGL is unavailable. */
(function(g){'use strict';
const DOT_PX=1.5,DOT_AREA=3,DOT_SIZE=2,BG=[23,28,36],EDGE=[37,61,81],LINE=[154,201,232];
function pack(projected,forward){
 let lo=Infinity,hi=-Infinity,nt=0,nl=0;
 for(const {s} of projected){for(const q of s){lo=Math.min(lo,q[2]);hi=Math.max(hi,q[2]);}if(s.length===3){nt+=3;nl+=6;}else if(s.length===2)nl+=2;}
 if(!Number.isFinite(lo))lo=hi=0;const mid=lo+(hi-lo)/2,half=(hi-lo)/2||1;
 const triangles=new Float32Array(nt*6),lines=new Float32Array(nl*6);let ti=0,li=0;
 const write=(a,i,q,c)=>{a[i++]=q[0];a[i++]=q[1];a[i++]=-(q[2]-mid)/half*.99;a[i++]=c[0]/255;a[i++]=c[1]/255;a[i++]=c[2]/255;return i;};
 for(const {p,s} of projected){if(s.length===3){const a=p[1].map((x,i)=>x-p[0][i]),b=p[2].map((x,i)=>x-p[0][i]),n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],light=.35+.55*Math.abs(n.reduce((sum,x,i)=>sum+x*forward[i],0)/(Math.hypot(...n)||1)),color=(p.c||[118,185,238]).map(x=>Math.round(x*light));
  for(const q of s)ti=write(triangles,ti,q,color);for(let i=0;i<3;i++){li=write(lines,li,s[i],EDGE);li=write(lines,li,s[(i+1)%3],EDGE);}
 }else if(s.length===2){for(const q of s)li=write(lines,li,q,LINE);}}
 return {triangles,lines};
}
// Same output as pack(), straight from a typed frame {n,pts,cnt,col}: projects, culls and writes the vertex buffers without per-primitive objects.
function packFrame(fr,v,minPx,pk){
 const {n,pts,cnt,col}=fr,c=v.center,R=v.right,U=v.up,F=v.forward,hw=v.w/2,hh=v.h/2,sc=v.scale,W=v.w,H=v.h,F0=F[0],F1=F[1],F2=F[2];
 pk=pk||{};if(!pk.keep||pk.keep.length<n){pk.keep=new Uint8Array(n);pk.pr=new Float64Array(n*9);}else pk.keep.fill(0,0,n);const keep=pk.keep,pr=pk.pr;
 let lo=Infinity,hi=-Infinity,nt=0,nl=0,nd=0;const dots=!!pk.dots;
 for(let i=0;i<n;i++){const k=cnt[i];if(k!==2&&k!==3)continue;let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(let j=0;j<k;j++){const o=i*9+j*3,d0=pts[o]-c[0],d1=pts[o+1]-c[1],d2=pts[o+2]-c[2],x=hw+(d0*R[0]+d1*R[1]+d2*R[2])*sc,y=hh-(d0*U[0]+d1*U[1]+d2*U[2])*sc,z=d0*F0+d1*F1+d2*F2;pr[o]=x;pr[o+1]=y;pr[o+2]=z;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(!(x0<=W&&x1>=0&&y0<=H&&y1>=0&&Math.max(x1-x0,y1-y0)>=minPx))continue;
  const o0=i*9;keep[i]=1;if(dots&&k===3&&(Math.max(x1-x0,y1-y0)<DOT_PX||Math.abs((pr[o0+3]-pr[o0])*(pr[o0+7]-pr[o0+1])-(pr[o0+4]-pr[o0+1])*(pr[o0+6]-pr[o0]))<DOT_AREA)){keep[i]=2;nd++;}for(let j=0;j<k;j++){const z=pr[i*9+j*3+2];if(z<lo)lo=z;if(z>hi)hi=z;}
  if(k===3){nt+=3;nl+=pk.noEdges?0:6;}else nl+=2;}
 if(!Number.isFinite(lo))lo=hi=0;const mid=lo+(hi-lo)/2,half=(hi-lo)/2||1;
 if(!pk.tri||pk.tri.length<nt*6)pk.tri=new Float32Array(Math.max(nt*6,1<<16));if(!pk.lin||pk.lin.length<nl*6)pk.lin=new Float32Array(Math.max(nl*6,1<<16));
 const triangles=pk.tri.subarray(0,nt*6),lines=pk.lin.subarray(0,nl*6);let ti=0,li=0,di=0,points=null;
 if(dots){if(!pk.dot||pk.dot.length<nd*6)pk.dot=new Float32Array(Math.max(nd*6,1<<12));points=pk.dot.subarray(0,nd*6);}
 const write=(a,i,o,cr,cg,cb)=>{a[i++]=pr[o];a[i++]=pr[o+1];a[i++]=-(pr[o+2]-mid)/half*.99;a[i++]=cr/255;a[i++]=cg/255;a[i++]=cb/255;return i;};
 for(let i=0;i<n;i++){if(!keep[i])continue;const k=cnt[i],b=i*9;
  if(k===3){const a0=pts[b+3]-pts[b],a1=pts[b+4]-pts[b+1],a2=pts[b+5]-pts[b+2],b0=pts[b+6]-pts[b],b1=pts[b+7]-pts[b+1],b2=pts[b+8]-pts[b+2],n0=a1*b2-a2*b1,n1=a2*b0-a0*b2,n2=a0*b1-a1*b0,
    light=.35+.55*Math.abs((0+n0*F0+n1*F1+n2*F2)/(Math.hypot(n0,n1,n2)||1)),cc=col[i*4+3]?[col[i*4],col[i*4+1],col[i*4+2]]:[118,185,238],cr=Math.round(cc[0]*light),cg=Math.round(cc[1]*light),cb=Math.round(cc[2]*light);
   for(let j=0;j<3;j++)ti=write(triangles,ti,b+j*3,cr,cg,cb);
   if(keep[i]===2){const o=b,mx=(pr[o]+pr[o+3]+pr[o+6])/3,my=(pr[o+1]+pr[o+4]+pr[o+7])/3,mz=(pr[o+2]+pr[o+5]+pr[o+8])/3;points[di++]=mx;points[di++]=my;points[di++]=-(mz-mid)/half*.99;points[di++]=cr/255;points[di++]=cg/255;points[di++]=cb/255;}
   if(!pk.noEdges)for(let j=0;j<3;j++){li=write(lines,li,b+j*3,EDGE[0],EDGE[1],EDGE[2]);li=write(lines,li,b+((j+1)%3)*3,EDGE[0],EDGE[1],EDGE[2]);}
  }else{const lc=col[i*4+3]?[col[i*4],col[i*4+1],col[i*4+2]]:LINE;for(let j=0;j<2;j++)li=write(lines,li,b+j*3,lc[0],lc[1],lc[2]);}} // a segment with its own colour (G-code layers) keeps it
 return points?{triangles,lines,points}:{triangles,lines};
}
function software(width,height,w,h,triangles,lines,points){
 const rgba=new Uint8ClampedArray(width*height*4),z=new Float32Array(width*height);z.fill(Infinity);
 for(let i=0;i<rgba.length;i+=4){rgba[i]=BG[0];rgba[i+1]=BG[1];rgba[i+2]=BG[2];rgba[i+3]=255;}
 const sx=width/w,sy=height/h;
 const put=(x,y,d,r,g,b,bias=0)=>{if(x<0||x>=width||y<0||y>=height)return;const i=y*width+x;if(d<=z[i]+bias){z[i]=Math.min(z[i],d);const k=i*4;rgba[k]=r*255;rgba[k+1]=g*255;rgba[k+2]=b*255;}};
 for(let i=0;i<triangles.length;i+=18){const a=triangles.subarray(i,i+6),b=triangles.subarray(i+6,i+12),c=triangles.subarray(i+12,i+18),ax=a[0]*sx,ay=a[1]*sy,bx=b[0]*sx,by=b[1]*sy,cx=c[0]*sx,cy=c[1]*sy,ux=bx-ax,uy=by-ay,vx=cx-ax,vy=cy-ay,det=ux*vy-uy*vx;if(Math.abs(det)<1e-12)continue;
 const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))),x1=Math.min(width-1,Math.ceil(Math.max(ax,bx,cx))),y0=Math.max(0,Math.floor(Math.min(ay,by,cy))),y1=Math.min(height-1,Math.ceil(Math.max(ay,by,cy)));
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const dx=x+.5-ax,dy=y+.5-ay,u=(dx*vy-dy*vx)/det,v=(ux*dy-uy*dx)/det;if(u>=-1e-7&&v>=-1e-7&&u+v<=1+1e-7)put(x,y,a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]),a[3],a[4],a[5]);}}
 // Dots of sub-pixel primitives (only passed when the detail budget limited the frame): 2x2 pixels, same depth rule.
 if(points)for(let i=0;i<points.length;i+=6){const x=Math.round(points[i]*sx),y=Math.round(points[i+1]*sy);for(let dy=-1;dy<=0;dy++)for(let dx=-1;dx<=0;dx++)put(x+dx,y+dy,points[i+2],points[i+3],points[i+4],points[i+5]);}
 // Clip lines before iterating, including very distant off-screen vertices.
 for(let i=0;i<lines.length;i+=12){const a=lines.subarray(i,i+6),b=lines.subarray(i+6,i+12),ax=a[0]*sx,ay=a[1]*sy,dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy;let lo=0,hi=1;
 for(const [p,q] of [[-dx,ax],[dx,width-1-ax],[-dy,ay],[dy,height-1-ay]]){if(!p){if(q<0){lo=1;hi=0;break;}}else if(p<0)lo=Math.max(lo,q/p);else hi=Math.min(hi,q/p);}
 if(lo>hi)continue;const n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))*(hi-lo)));for(let j=0;j<=n;j++){const t=lo+(hi-lo)*j/n;put(Math.round(ax+t*dx),Math.round(ay+t*dy),a[2]+t*(b[2]-a[2]),a[3],a[4],a[5],1e-6);}}
 return rgba;
}
class Renderer{
 constructor(){this.canvas=document.createElement('canvas');try{this.gl=this.canvas.getContext('webgl',{alpha:false,antialias:true,depth:true,preserveDrawingBuffer:true});}catch{}if(!this.gl)return;try{const gl=this.gl,prog=gl.createProgram();for(const [type,src] of [[gl.VERTEX_SHADER,'attribute vec3 p; attribute vec3 c; uniform vec2 size; uniform float ps; varying vec3 color; void main(){gl_Position=vec4(p.x/size.x*2.0-1.0,1.0-p.y/size.y*2.0,p.z,1.0);gl_PointSize=ps;color=c;}'],[gl.FRAGMENT_SHADER,'precision mediump float; varying vec3 color;void main(){gl_FragColor=vec4(color,1.0);}']]){const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));gl.attachShader(prog,shader);gl.deleteShader(shader);}gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));this.program=prog;this.buffer=gl.createBuffer();this.p=gl.getAttribLocation(prog,'p');this.c=gl.getAttribLocation(prog,'c');this.size=gl.getUniformLocation(prog,'size');this.ps=gl.getUniformLocation(prog,'ps');}catch(e){console.warn('CAD depth GPU unavailable:',e);this.close();}}
 draw(ctx,width,height,w,h,projected,forward){const {triangles,lines}=pack(projected,forward);return this.paint(ctx,width,height,w,h,triangles,lines);}
 drawFrame(ctx,width,height,w,h,fr,view,minPx){this.pk??={};this.pk.noEdges=!!this.noEdges;this.pk.dots=!!this.dots;const {triangles,lines,points}=packFrame(fr,view,minPx,this.pk);return this.paint(ctx,width,height,w,h,triangles,lines,points);}
 paint(ctx,width,height,w,h,triangles,lines,points){const gl=this.gl;if(!gl||gl.isContextLost()){
  // Cap CPU buffer to four megapixels. Draw scaled if viewport exceeds budget.
  const scale=Math.min(1,Math.sqrt(4194304/(width*height))),W=Math.max(1,Math.floor(width*scale)),H=Math.max(1,Math.floor(height*scale));const data=software(W,H,w,h,triangles,lines,points);
  if(W===width&&H===height)ctx.putImageData(new ImageData(data,W,H),0,0);else{const c=this.cpu??=document.createElement('canvas');c.width=W;c.height=H;c.getContext('2d').putImageData(new ImageData(data,W,H),0,0);ctx.drawImage(c,0,0,width,height);}return 'cpu';}
  if(this.canvas.width!==width)this.canvas.width=width;if(this.canvas.height!==height)this.canvas.height=height;gl.viewport(0,0,width,height);gl.clearColor(...BG.map(x=>x/255),1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.disable(gl.CULL_FACE);gl.useProgram(this.program);gl.uniform2f(this.size,w,h);gl.uniform1f(this.ps,1);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.enableVertexAttribArray(this.p);gl.enableVertexAttribArray(this.c);gl.vertexAttribPointer(this.p,3,gl.FLOAT,false,24,0);gl.vertexAttribPointer(this.c,3,gl.FLOAT,false,24,12);
  gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1,1);gl.bufferData(gl.ARRAY_BUFFER,triangles,gl.STREAM_DRAW);gl.drawArrays(gl.TRIANGLES,0,triangles.length/6);gl.disable(gl.POLYGON_OFFSET_FILL);gl.bufferData(gl.ARRAY_BUFFER,lines,gl.STREAM_DRAW);gl.drawArrays(gl.LINES,0,lines.length/6);if(points?.length){gl.uniform1f(this.ps,DOT_SIZE*width/w);gl.bufferData(gl.ARRAY_BUFFER,points,gl.STREAM_DRAW);gl.drawArrays(gl.POINTS,0,points.length/6);}ctx.drawImage(this.canvas,0,0,width,height);return 'gpu';}
 close(){this.pk=null;const gl=this.gl;if(gl){gl.deleteBuffer(this.buffer);gl.deleteProgram(this.program);gl.getExtension('WEBGL_lose_context')?.loseContext();}this.gl=null;this.canvas.width=this.canvas.height=1;if(this.cpu)this.cpu.width=this.cpu.height=1;}
}
g.HMPCadDepth={Renderer,pack,packFrame,software};
})(globalThis);
