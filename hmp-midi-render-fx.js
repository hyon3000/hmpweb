/* Offline version of the MIDI listening chain for Save As WAV (volume, noise reduction, EQ, chorus, reverb,
   compressor, balance), with the time graphs of the Play settings evaluated at 100 Hz on the SOURCE timeline.
   Streaming and bounded: PCM comes in 16384-frame pulls, the chain runs on ~20 s pieces (3 s of warm-up before each
   piece, so the reverb, chorus and compressor state carry over), nothing is proportional to the song length and
   nothing is per note. The nodes are the live ones: createMediaEffects() of the player (same chorus, reverb,
   compressor and balance), and the noise reduction / EQ is a streaming copy of the live worklet (HMP_MIDI_FX_WORKLET). */
(function(g){'use strict';
const H=1024,N=2048,DT=.01,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),pct=v=>clamp(Number(v)||0,0,100)/100;
const opts={chunkSeconds:20,prerollSeconds:3};
// Streaming copy of the live noise reduction / EQ worklet. Same algorithm; the amount can change on every hop (1024 frames).
class Spectral{
 constructor(eq,amountAt){this.eq=eq;this.amountAt=amountAt;this.amount=0;this.pushed=0;
  const n=N,h=H;this.win=new Float32Array(n);for(let i=0;i<n;i++)this.win[i]=Math.sin(Math.PI*(i+.5)/n);
  this.cs=new Float32Array(n/2);this.sn=new Float32Array(n/2);for(let i=0;i<n/2;i++){this.cs[i]=Math.cos(2*Math.PI*i/n);this.sn[i]=-Math.sin(2*Math.PI*i/n);}
  this.rev=new Uint32Array(n);for(let i=0,j=0;i<n;i++){this.rev[i]=j;let b=n>>1;while(b&&(j&b)){j^=b;b>>=1;}j^=b;}
  this.re=new Float32Array(n);this.im=new Float32Array(n);this.vals=new Float32Array(48);
  this.fill=0;this.frame=0;
  this.ch=[0,1].map(()=>({prev:new Float32Array(h),next:new Float32Array(h),tail:new Float32Array(h),gain:new Float32Array(h+1).fill(1),hist:Array.from({length:48},()=>new Float32Array(h+1)),histN:0,histI:0,floor:null,quiet:new Float32Array(h+1)}));
  this.q=[new Float32Array(4*h),new Float32Array(4*h)];this.qr=0;this.qw=h;this.qn=h;}
 fft(inv){const n=N,re=this.re,im=this.im,rev=this.rev;
  for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t;}}
  for(let size=2;size<=n;size<<=1){const half=size>>1,step=n/size;
   for(let i=0;i<n;i+=size)for(let k=0;k<half;k++){const c=this.cs[k*step],sv=inv?-this.sn[k*step]:this.sn[k*step],a=i+k,b=a+half;
    const tr=re[b]*c-im[b]*sv,ti=re[b]*sv+im[b]*c;re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;}}
  if(inv){const f=1/n;for(let i=0;i<n;i++){re[i]*=f;im[i]*=f;}}}
 updateFloor(c){const h=H,Nn=c.histN,v=this.vals.subarray(0,Nn);
  for(let k=0;k<=h;k++){for(let f=0;f<Nn;f++)v[f]=c.hist[f][k];v.sort();c.quiet[k]=v[Math.floor((Nn-1)*.2)]*3.5;}
  const fl=c.floor||(c.floor=new Float32Array(h+1)),w=[];
  for(let k=0;k<=h;k++){w.length=0;for(let j=Math.max(0,k-4);j<=Math.min(h,k+4);j++)w.push(c.quiet[j]);w.sort((a,b)=>a-b);fl[k]=Math.min(c.quiet[k],w[w.length>>1]*1.8);}}
 step(ci,keep){const n=N,h=H,{win,re,im}=this,c=this.ch[ci];
  for(let i=0;i<h;i++){re[i]=c.prev[i]*win[i];re[i+h]=c.next[i]*win[i+h];}
  im.fill(0);this.fft(false);
  if(this.amount&&keep){const Hh=c.hist[c.histI];for(let k=0;k<=h;k++)Hh[k]=re[k]*re[k]+im[k]*im[k];c.histI=(c.histI+1)%48;c.histN=Math.min(48,c.histN+1);if(c.histN>=4)this.updateFloor(c);}
  for(let k=0;k<=h;k++){let gn=1;
   if(this.amount&&c.floor){const p=re[k]*re[k]+im[k]*im[k];const target=Math.sqrt(Math.max(.025,1-1.8*c.floor[k]/Math.max(p,1e-12)));const wet=1-this.amount*(1-target);gn=c.gain[k]=.25*c.gain[k]+.75*wet;}else c.gain[k]=1;
   if(this.eq)gn*=this.eq[k];
   re[k]*=gn;im[k]*=gn;if(k&&k<h){re[n-k]*=gn;im[n-k]*=gn;}}
  this.fft(true);
  const q=this.q[ci],L=q.length;let w=this.qw;
  for(let i=0;i<h;i++){q[w]=c.tail[i]+re[i]*win[i];w=(w+1)%L;c.tail[i]=re[i+h]*win[i+h];c.prev[i]=c.next[i];}
  return w;}
 // Processes len (<=512) frames in place; the output is the input delayed by H frames (zeros first).
 run(a,b,off,len){const inp=[a,b],h=H;let i=0;
  while(i<len){const k=Math.min(len-i,h-this.fill);
   for(let ci=0;ci<2;ci++)this.ch[ci].next.set(inp[ci].subarray(off+i,off+i+k),this.fill);
   this.fill+=k;i+=k;this.pushed+=k;
   if(this.fill===h){this.amount=this.amountAt(Math.max(0,this.pushed-h));const keep=(this.frame++&7)===0;let w=this.qw;for(let ci=0;ci<2;ci++)w=this.step(ci,keep);this.qw=w;this.qn+=h;this.fill=0;}}
  const L=this.q[0].length;
  for(let ci=0;ci<2;ci++){const q=this.q[ci],out=inp[ci];let r=this.qr;for(let j=0;j<len;j++){out[off+j]=this.qn>j?q[r]:0;r=(r+1)%L;}}
  const used=Math.min(len,this.qn);this.qr=(this.qr+used)%L;this.qn-=used;}
}
const val=(s,f)=>s.pts?.length?g.HMPPlaybackGraph.value(s.pts,f,s.base):s.base;
function isNeutral(p){
 return !p||!(p.master.pts?.length||p.balance.pts?.length||p.chorus.pts?.length||p.reverb.pts?.length||p.noise.pts?.length||p.compressor.pts?.length||
  p.balance.base||p.chorus.base||p.reverb.base||p.noise.base||p.compressor.base||p.eq);
}
function range(s,fn,lo,hi){ // largest value of a setting over the whole song (true when only the static value is set)
 if(!s.pts?.length)return fn(s.base);let m=fn(s.base);for(const q of s.pts)m=Math.max(m,fn(q.y));return m;}
// Frames added after the last MIDI frame so the reverb/chorus tail rings out like the player does (1.5 s / 35 ms), only if still on at the end.
function tailFrames(p,rate){
 if(isNeutral(p))return 0;const end=s=>val(s,1);
 return pct(end(p.reverb))>0?Math.ceil(rate*1.5):pct(end(p.chorus))>0?Math.ceil(rate*.035):0;
}
function createStage(o){
 const {plan:p,rate,channels,frames,pull:rawPull,signal,check=()=>{},createMediaEffects}=o,limit=p.limited?o.limit:null;
 const verify=()=>{signal?.throwIfAborted();check();};
 const total=frames+tailFrames(p,rate);
 const frac=t=>clamp(p.clock(t)/p.duration,0,1);
 const needNoise=range(p.noise,v=>pct(v))>0,needEq=!!p.eq,needSpectral=needNoise||needEq;
 const needChain=!!(p.balance.pts?.length||p.balance.base||range(p.chorus,pct)>0||range(p.reverb,pct)>0||p.compressor.pts?.length||p.compressor.base);
 const chunk=Math.max(rate,Math.round(opts.chunkSeconds*rate)),pre=Math.round(opts.prerollSeconds*rate);
 // Per-sample gain: master volume (curve or static) x automatic song gain, linear between the 100 Hz control ticks.
 const tickGain=k=>clamp(val(p.master,frac(k*DT)),-1,1)*p.songGain;
 const staticGain=p.master.pts?.length?null:clamp(p.master.base,-1,1)*p.songGain;
 let gk=-2,g0=0,g1=0;const per=rate*DT;
 const gainAt=f=>{if(staticGain!==null)return staticGain;const k=Math.floor(f/per);if(k!==gk){if(k===gk+1){g0=g1;g1=tickGain(k+1);}else{g0=tickGain(k);g1=tickGain(k+1);}gk=k;}return g0+(g1-g0)*(f/per-k);};
 let rawLeft=frames,gainFrame=0;
 async function gainBlock(m){
  const L=new Float32Array(m),R=new Float32Array(m);
  for(let at=0;at<m;){const take=Math.min(m-at,rawLeft,16384);if(take<1)break;
   const pcm=await rawPull(take);verify();rawLeft-=take;if(!pcm||pcm.length!==take*channels)throw Error('Incomplete PCM render chunk');
   for(let i=0;i<take;i++){const gn=gainAt(gainFrame+at+i);let a=pcm[i*channels]*gn,b=channels===2?pcm[i*channels+1]*gn:a;
    if(!Number.isFinite(a)||!Number.isFinite(b))throw Error('Non-finite PCM sample');
    if(limit){a=limit(a);b=limit(b);}L[at+i]=a;R[at+i]=b;}
   at+=take;}
  gainFrame+=m;return {L,R};
 }
 // Noise reduction / EQ with the latency compensated (output frame i = input frame i).
 const spectral=needSpectral?new Spectral(p.eq||null,f=>needNoise?pct(val(p.noise,frac(f/rate)))||0:0):null;
 let pieces=[],avail=0,discard=H;
 async function stereo(m){
  if(!spectral)return gainBlock(m);
  while(avail<m){const gb=await gainBlock(16384);verify();
   for(let off=0;off<gb.L.length;off+=512)spectral.run(gb.L,gb.R,off,Math.min(512,gb.L.length-off));
   let L=gb.L,R=gb.R;if(discard){const d=Math.min(discard,L.length);discard-=d;L=L.subarray(d);R=R.subarray(d);}
   if(L.length){pieces.push({L,R,at:0});avail+=L.length;}}
  const L=new Float32Array(m),R=new Float32Array(m);let done=0;
  while(done<m){const pc=pieces[0],k=Math.min(m-done,pc.L.length-pc.at);L.set(pc.L.subarray(pc.at,pc.at+k),done);R.set(pc.R.subarray(pc.at,pc.at+k),done);pc.at+=k;done+=k;if(pc.at===pc.L.length)pieces.shift();}
  avail-=m;return {L,R};
 }
 const grid=(s0,len,fn)=>{const n=Math.ceil(len/rate/DT)+2,a=new Float64Array(n);for(let k=0;k<n;k++)a[k]=fn(frac(s0/rate+k*DT));return a;};
 const ramp=(param,a)=>{param.cancelScheduledValues(0);param.setValueAtTime(a[0],0);let last=a[0],lastK=0;
  for(let k=1;k<a.length;k++)if(Math.abs(a[k]-last)>1e-7){if(lastK!==k-1)param.setValueAtTime(last,(k-1)*DT);param.linearRampToValueAtTime(a[k],k*DT);last=a[k];lastK=k;}};
 let hist=null,next=0,phaseFrames=0;const out=[];let outAvail=0;
 async function render(S,s0,len){ // S: stereo (pre+L frames) planar, returns the processed planar stereo
  const ctx=new OfflineAudioContext(2,len,rate),buf=ctx.createBuffer(2,len,rate);buf.getChannelData(0).set(S.L);buf.getChannelData(1).set(S.R);
  const bal=grid(s0,len,f=>clamp(val(p.balance,f),-100,100)/100),cho=grid(s0,len,f=>pct(val(p.chorus,f))),rev=grid(s0,len,f=>pct(val(p.reverb,f))),cmp=grid(s0,len,f=>val(p.compressor,f)>=.5?1:0);
  const mx=a=>a.reduce((m,v)=>Math.max(m,v),0),anyOn=mx(cmp)>0;
  const route=createMediaEffects(ctx,ctx.destination,0,mx(cho)*100,mx(rev)*100,s0/rate),pr=route.params;
  if(anyOn)route.setCompressor(true,p.threshold,p.ratio);
  ramp(pr.balanceLeft,bal.map(v=>1-Math.max(0,v)));ramp(pr.balanceRight,bal.map(v=>1+Math.min(0,v)));
  ramp(pr.chorus,cho.map(v=>v*.45));ramp(pr.reverb,rev.map(v=>v*.65));
  if(anyOn){for(const q of [pr.threshold,pr.ratio,pr.dry,pr.wet])q.cancelScheduledValues(0);
   pr.threshold.setValueAtTime(clamp(p.threshold,-60,0),0);pr.ratio.setValueAtTime(clamp(p.ratio,1,20),0);
   pr.dry.setValueAtTime(cmp[0]?0:1,0);pr.wet.setValueAtTime(cmp[0]?1:0,0);
   for(let k=1;k<cmp.length;k++)if(cmp[k]!==cmp[k-1]){pr.dry.setTargetAtTime(cmp[k]?0:1,k*DT,.015);pr.wet.setTargetAtTime(cmp[k]?1:0,k*DT,.015);}}
  const src=ctx.createBufferSource();src.buffer=buf;src.connect(route.input);src.start(0);
  const done=await ctx.startRendering();verify();route.close();
  return {L:done.getChannelData(0),R:done.getChannelData(1)};
 }
 async function produce(){
  const a=next,L=Math.min(chunk,total-a);verify();
  const fresh=await stereo(L);let res=fresh,pn=0;
  if(needChain){pn=hist?hist.L.length:0;const S={L:new Float32Array(pn+L),R:new Float32Array(pn+L)};
   if(pn){S.L.set(hist.L);S.R.set(hist.R);}S.L.set(fresh.L,pn);S.R.set(fresh.R,pn);
   const done=await render(S,a-pn,pn+L);res={L:done.L.subarray(pn),R:done.R.subarray(pn)};
   const keep=Math.min(pre,pn+L);hist={L:S.L.slice(pn+L-keep),R:S.R.slice(pn+L-keep)};}
  const pcm=new Float32Array(L*channels);
  if(channels===2)for(let i=0;i<L;i++){pcm[i*2]=res.L[i];pcm[i*2+1]=res.R[i];}else for(let i=0;i<L;i++)pcm[i]=(res.L[i]+res.R[i])*.5;
  out.push({pcm,at:0});outAvail+=L;next+=L;
 }
 return {frames:total,async pull(n){
  while(outAvail<n)await produce();
  const r=new Float32Array(n*channels);let done=0;
  while(done<n){const pc=out[0],k=Math.min(n-done,pc.pcm.length/channels-pc.at);r.set(pc.pcm.subarray(pc.at*channels,(pc.at+k)*channels),done*channels);pc.at+=k;done+=k;if(pc.at*channels===pc.pcm.length)out.shift();}
  outAvail-=n;return r;}};
}
g.HMPMidiRenderFx={createStage,isNeutral,tailFrames,opts};
})(globalThis);
