/* Orthographic depth renderer. Larger world-forward depth is nearer.
   GPU depth test first; bounded CPU fallback if WebGL is unavailable. */
(function(g){'use strict';
const BG=[23,28,36],EDGE=[37,61,81],LINE=[154,201,232];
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
function software(width,height,w,h,triangles,lines){
 const rgba=new Uint8ClampedArray(width*height*4),z=new Float32Array(width*height);z.fill(Infinity);
 for(let i=0;i<rgba.length;i+=4){rgba[i]=BG[0];rgba[i+1]=BG[1];rgba[i+2]=BG[2];rgba[i+3]=255;}
 const sx=width/w,sy=height/h;
 const put=(x,y,d,r,g,b,bias=0)=>{if(x<0||x>=width||y<0||y>=height)return;const i=y*width+x;if(d<=z[i]+bias){z[i]=Math.min(z[i],d);const k=i*4;rgba[k]=r*255;rgba[k+1]=g*255;rgba[k+2]=b*255;}};
 for(let i=0;i<triangles.length;i+=18){const a=triangles.subarray(i,i+6),b=triangles.subarray(i+6,i+12),c=triangles.subarray(i+12,i+18),ax=a[0]*sx,ay=a[1]*sy,bx=b[0]*sx,by=b[1]*sy,cx=c[0]*sx,cy=c[1]*sy,ux=bx-ax,uy=by-ay,vx=cx-ax,vy=cy-ay,det=ux*vy-uy*vx;if(Math.abs(det)<1e-12)continue;
 const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))),x1=Math.min(width-1,Math.ceil(Math.max(ax,bx,cx))),y0=Math.max(0,Math.floor(Math.min(ay,by,cy))),y1=Math.min(height-1,Math.ceil(Math.max(ay,by,cy)));
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const dx=x+.5-ax,dy=y+.5-ay,u=(dx*vy-dy*vx)/det,v=(ux*dy-uy*dx)/det;if(u>=-1e-7&&v>=-1e-7&&u+v<=1+1e-7)put(x,y,a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]),a[3],a[4],a[5]);}}
 // Clip lines before iterating, including very distant off-screen vertices.
 for(let i=0;i<lines.length;i+=12){const a=lines.subarray(i,i+6),b=lines.subarray(i+6,i+12),ax=a[0]*sx,ay=a[1]*sy,dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy;let lo=0,hi=1;
 for(const [p,q] of [[-dx,ax],[dx,width-1-ax],[-dy,ay],[dy,height-1-ay]]){if(!p){if(q<0){lo=1;hi=0;break;}}else if(p<0)lo=Math.max(lo,q/p);else hi=Math.min(hi,q/p);}
 if(lo>hi)continue;const n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))*(hi-lo)));for(let j=0;j<=n;j++){const t=lo+(hi-lo)*j/n;put(Math.round(ax+t*dx),Math.round(ay+t*dy),a[2]+t*(b[2]-a[2]),a[3],a[4],a[5],1e-6);}}
 return rgba;
}
class Renderer{
 constructor(){this.canvas=document.createElement('canvas');try{this.gl=this.canvas.getContext('webgl',{alpha:false,antialias:true,depth:true,preserveDrawingBuffer:true});}catch{}if(!this.gl)return;try{const gl=this.gl,prog=gl.createProgram();for(const [type,src] of [[gl.VERTEX_SHADER,'attribute vec3 p; attribute vec3 c; uniform vec2 size; varying vec3 color; void main(){gl_Position=vec4(p.x/size.x*2.0-1.0,1.0-p.y/size.y*2.0,p.z,1.0);color=c;}'],[gl.FRAGMENT_SHADER,'precision mediump float; varying vec3 color;void main(){gl_FragColor=vec4(color,1.0);}']]){const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));gl.attachShader(prog,shader);gl.deleteShader(shader);}gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));this.program=prog;this.buffer=gl.createBuffer();this.p=gl.getAttribLocation(prog,'p');this.c=gl.getAttribLocation(prog,'c');this.size=gl.getUniformLocation(prog,'size');}catch(e){console.warn('CAD depth GPU unavailable:',e);this.close();}}
 draw(ctx,width,height,w,h,projected,forward){const {triangles,lines}=pack(projected,forward),gl=this.gl;if(!gl||gl.isContextLost()){
  // Cap CPU buffer to four megapixels. Draw scaled if viewport exceeds budget.
  const scale=Math.min(1,Math.sqrt(4194304/(width*height))),W=Math.max(1,Math.floor(width*scale)),H=Math.max(1,Math.floor(height*scale));const data=software(W,H,w,h,triangles,lines);
  if(W===width&&H===height)ctx.putImageData(new ImageData(data,W,H),0,0);else{const c=this.cpu??=document.createElement('canvas');c.width=W;c.height=H;c.getContext('2d').putImageData(new ImageData(data,W,H),0,0);ctx.drawImage(c,0,0,width,height);}return 'cpu';}
  if(this.canvas.width!==width)this.canvas.width=width;if(this.canvas.height!==height)this.canvas.height=height;gl.viewport(0,0,width,height);gl.clearColor(...BG.map(x=>x/255),1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.disable(gl.CULL_FACE);gl.useProgram(this.program);gl.uniform2f(this.size,w,h);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.enableVertexAttribArray(this.p);gl.enableVertexAttribArray(this.c);gl.vertexAttribPointer(this.p,3,gl.FLOAT,false,24,0);gl.vertexAttribPointer(this.c,3,gl.FLOAT,false,24,12);
  gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1,1);gl.bufferData(gl.ARRAY_BUFFER,triangles,gl.STREAM_DRAW);gl.drawArrays(gl.TRIANGLES,0,triangles.length/6);gl.disable(gl.POLYGON_OFFSET_FILL);gl.bufferData(gl.ARRAY_BUFFER,lines,gl.STREAM_DRAW);gl.drawArrays(gl.LINES,0,lines.length/6);ctx.drawImage(this.canvas,0,0,width,height);return 'gpu';}
 close(){const gl=this.gl;if(gl){gl.deleteBuffer(this.buffer);gl.deleteProgram(this.program);gl.getExtension('WEBGL_lose_context')?.loseContext();}this.gl=null;this.canvas.width=this.canvas.height=1;if(this.cpu)this.cpu.width=this.cpu.height=1;}
}
g.HMPCadDepth={Renderer,pack,software};
})(globalThis);
