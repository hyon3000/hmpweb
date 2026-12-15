
class HmpMidiFx extends AudioWorkletProcessor{
 constructor(options){super();const n=this.n=2048,h=this.h=1024;this.amount=0;this.eq=null;
  this.win=new Float32Array(n);for(let i=0;i<n;i++)this.win[i]=Math.sin(Math.PI*(i+.5)/n);
  this.cs=new Float32Array(n/2);this.sn=new Float32Array(n/2);for(let i=0;i<n/2;i++){this.cs[i]=Math.cos(2*Math.PI*i/n);this.sn[i]=-Math.sin(2*Math.PI*i/n);}
  this.rev=new Uint32Array(n);for(let i=0,j=0;i<n;i++){this.rev[i]=j;let b=n>>1;while(b&&(j&b)){j^=b;b>>=1;}j^=b;}
  this.re=new Float32Array(n);this.im=new Float32Array(n);this.vals=new Float32Array(48);
  this.reset();
  Object.assign(this,{active:false},options?.processorOptions);this.port.onmessage=e=>{const d=e.data;if('amount' in d)this.amount=d.amount;if('eq' in d)this.eq=d.eq;if('active' in d)this.active=d.active;if(d.reset)this.reset();};
 }
 reset(){const h=this.h;this.fill=0;this.frame=0;
  this.ch=[0,1].map(()=>({prev:new Float32Array(h),next:new Float32Array(h),tail:new Float32Array(h),gain:new Float32Array(h+1).fill(1),hist:Array.from({length:48},()=>new Float32Array(h+1)),histN:0,histI:0,floor:null,quiet:new Float32Array(h+1)}));
  this.q=[new Float32Array(4*h),new Float32Array(4*h)];this.qr=0;this.qw=h;this.qn=h;}
 fft(inv){const n=this.n,re=this.re,im=this.im,rev=this.rev;
  for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(let size=2;size<=n;size<<=1){const half=size>>1,step=n/size;
   for(let i=0;i<n;i+=size)for(let k=0;k<half;k++){const c=this.cs[k*step],sv=inv?-this.sn[k*step]:this.sn[k*step],a=i+k,b=a+half;
    const tr=re[b]*c-im[b]*sv,ti=re[b]*sv+im[b]*c;re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;}}
  if(inv){const f=1/n;for(let i=0;i<n;i++){re[i]*=f;im[i]*=f;}}}
 // Running noise floor: 20th percentile of a decimated ~9 s spectral history, then a local median (same rule as audio files).
 updateFloor(c){const h=this.h,N=c.histN,v=this.vals.subarray(0,N);
  for(let k=0;k<=h;k++){for(let f=0;f<N;f++)v[f]=c.hist[f][k];v.sort();c.quiet[k]=v[Math.floor((N-1)*.2)]*3.5;}
  const fl=c.floor||(c.floor=new Float32Array(h+1)),w=[];
  for(let k=0;k<=h;k++){w.length=0;for(let j=Math.max(0,k-4);j<=Math.min(h,k+4);j++)w.push(c.quiet[j]);w.sort((a,b)=>a-b);fl[k]=Math.min(c.quiet[k],w[w.length>>1]*1.8);}}
 step(ci,keep){const {n,h,win,re,im}=this,c=this.ch[ci];
  for(let i=0;i<h;i++){re[i]=c.prev[i]*win[i];re[i+h]=c.next[i]*win[i+h];}
  im.fill(0);this.fft(false);
  if(this.amount&&keep){const H=c.hist[c.histI];for(let k=0;k<=h;k++)H[k]=re[k]*re[k]+im[k]*im[k];c.histI=(c.histI+1)%48;c.histN=Math.min(48,c.histN+1);if(c.histN>=4)this.updateFloor(c);}
  for(let k=0;k<=h;k++){let g=1;
   if(this.amount&&c.floor){const p=re[k]*re[k]+im[k]*im[k];const target=Math.sqrt(Math.max(.025,1-1.8*c.floor[k]/Math.max(p,1e-12)));const wet=1-this.amount*(1-target);g=c.gain[k]=.25*c.gain[k]+.75*wet;}else c.gain[k]=1;
   if(this.eq)g*=this.eq[k];
   re[k]*=g;im[k]*=g;if(k&&k<h){re[n-k]*=g;im[n-k]*=g;}}
  this.fft(true);
  const q=this.q[ci],L=q.length;let w=this.qw;
  for(let i=0;i<h;i++){q[w]=c.tail[i]+re[i]*win[i];w=(w+1)%L;c.tail[i]=re[i+h]*win[i+h];c.prev[i]=c.next[i];}
  return w;}
 process(inputs,outputs){if(!this.active)return true;const inp=inputs[0]||[],out=outputs[0],N=out[0].length,h=this.h;
  let i=0;while(i<N){const k=Math.min(N-i,h-this.fill);
   for(let ci=0;ci<2;ci++){const src=inp[ci]||inp[0],dst=this.ch[ci].next;if(src)dst.set(src.subarray(i,i+k),this.fill);else dst.fill(0,this.fill,this.fill+k);}
   this.fill+=k;i+=k;
   if(this.fill===h){const keep=(this.frame++&7)===0;let w=this.qw;for(let ci=0;ci<2;ci++)w=this.step(ci,keep);this.qw=w;this.qn+=h;this.fill=0;}}
  const L=this.q[0].length;
  for(let ci=0;ci<out.length;ci++){const q=this.q[Math.min(ci,1)];let r=this.qr;for(let j=0;j<N;j++){out[ci][j]=this.qn>j?q[r]:0;r=(r+1)%L;}}
  const used=Math.min(N,this.qn);this.qr=(this.qr+used)%L;this.qn-=used;return true;}
}
registerProcessor('hmp-segment-fx',HmpMidiFx);
