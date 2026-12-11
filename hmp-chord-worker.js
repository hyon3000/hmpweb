// HMP audio analysis worker: BPM, beats, key and chords straight from FFT spectra (no MIDI step).
// Progressive: the per-frame spectral work (onset flux, spectral peaks of the long and the half window) is cached per ~2 s block and
// the blocks can be computed in any order (the block at the playback position first). The global stages (tempo, beats, tuning, key,
// chord Viterbi) are one function of a time REGION = a run of finished blocks, so partial results are posted while the work goes on.
// The final result is the same code on the whole file, so it is identical to a one-shot analysis.
let HJOB=null;
self.onmessage=e=>{const d=e.data;
 if(d.x){try{HJOB=analyzeJob(d.x,d.rate,d.opts||{},+d.pos||0);HJOB.run().catch(err=>postMessage({ok:false,error:String(err&&err.message||err)}));}catch(err){postMessage({ok:false,error:String(err&&err.message||err)});}}
 else if(HJOB&&d.focus!==undefined)HJOB.focus=+d.focus||0;};
function tables(n){const cs=new Float64Array(n/2),sn=new Float64Array(n/2),rev=new Uint32Array(n),win=new Float64Array(n);
 for(let i=0;i<n/2;i++){cs[i]=Math.cos(2*Math.PI*i/n);sn[i]=-Math.sin(2*Math.PI*i/n);}
 for(let i=0,j=0;i<n;i++){rev[i]=j;let b=n>>1;while(b&&(j&b)){j^=b;b>>=1;}j^=b;}
 for(let i=0;i<n;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/n);
 return {n,cs,sn,rev,win,re:new Float64Array(n),im:new Float64Array(n),mag:new Float64Array(n/2+1)};}
function spectrum(T,x,at){const {n,cs,sn,rev,win,re,im,mag}=T;
 for(let i=0;i<n;i++){const v=x[at+i]||0;re[rev[i]]=v*win[i];im[rev[i]]=0;}
 for(let size=2;size<=n;size<<=1){const half=size>>1,step=n/size;
  for(let i=0;i<n;i+=size)for(let k=0;k<half;k++){const c=cs[k*step],s=sn[k*step],a=i+k,b=a+half;
   const tr=re[b]*c-im[b]*s,ti=re[b]*s+im[b]*c;re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;}}
 for(let k=0;k<=n/2;k++)mag[k]=Math.hypot(re[k],im[k]);return mag;}
const SHARP=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'],FLAT=['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
function analyzeJob(x,rate,opts,pos0){
 const len=x.length,dur=len/rate,prog=opts.progressive===true,MARGIN=.4;
 // ---------- cached per-frame work ----------
 const n1=1024,h1=256,T1=tables(n1),kmax1=Math.min(n1/2,Math.floor(8000*n1/rate));
 const F1all=Math.max(0,Math.floor((len-n1)/h1)+1),fps=rate/h1;
 // 40 mel bands (30 Hz .. 8 kHz) so broadband hi-hats do not outweigh kick/bass/chord onsets
 const NB=40,mel=f=>2595*Math.log10(1+f/700),imel=m=>700*(10**(m/2595)-1),edges=[];
 for(let i=0;i<=NB+1;i++)edges.push(imel(mel(30)+(mel(Math.min(8000,rate/2-1))-mel(30))*i/(NB+1))*n1/rate);
 // Pass A (long window, 8192 at 22 kHz = 0.37 s) gives tuning, bass and beat-level chroma. Pass B (half that window)
 // is only used for sub-beat chord segments: it resolves chord changes shorter than one beat.
 const n2=8192*(rate>32000?2:1),useB=(opts.shortWin??1)!==0&&(opts.sub??2)>1;
 const peakCfg=(n,h)=>({n,h,T:tables(n),F:Math.max(0,Math.floor((len-n)/h)+1),kLo:Math.max(2,Math.floor(40*n/rate)),kHi:Math.min(n/2-1,Math.ceil(2100*n/rate))});
 const CA_=peakCfg(n2,n2/8),CB_=useB?peakCfg(n2/2,n2/16):null;
 const envAll=new Float64Array(F1all),enAll=new Float64Array(CA_.F),pfA=new Array(CA_.F),pmA=new Array(CA_.F),pfB=new Array(CB_?CB_.F:0),pmB=new Array(CB_?CB_.F:0);
 const BL=2048*Math.max(1,Math.round(2*rate/2048)),NBLK=Math.max(1,Math.ceil(len/BL)),done=new Uint8Array(NBLK);
 const bandVec=(f,out)=>{const m=spectrum(T1,x,f*h1);
  for(let b=0;b<NB;b++){const lo=edges[b],mid=edges[b+1],hi=edges[b+2];let e=0;
   for(let k=Math.max(1,Math.ceil(lo));k<=Math.min(kmax1,Math.floor(hi));k++){const w=k<=mid?(k-lo)/(mid-lo):(hi-k)/(hi-mid);e+=w*m[k]*m[k];}
   out[b]=Math.log(1+1000*e);}};
 let bvPrev=new Float64Array(NB),bvCur=new Float64Array(NB);
 const peakFrame=(C,f)=>{const {n,h,T,kLo,kHi}=C,m=spectrum(T,x,f*h);let mx=0,e=0;for(let k=kLo;k<=kHi;k++){if(m[k]>mx)mx=m[k];e+=m[k]*m[k];}
  const pf=[],pm=[];
  for(let k=kLo;k<=kHi;k++){const b=m[k];if(b<=mx*.02||b<=m[k-1]||b<m[k+1])continue;
   const la=Math.log(m[k-1]+1e-12),lb=Math.log(b+1e-12),lc=Math.log(m[k+1]+1e-12),d=la-2*lb+lc,delta=d<0?.5*(la-lc)/d:0;
   pf.push((k+delta)*rate/n);pm.push(b);}
  return {pf:Float64Array.from(pf),pm:Float64Array.from(pm),e};};
 const doBlock=b=>{
  // onset strength (spectral flux) of the frames that start in this block
  const fa=b*BL/h1,fb=Math.min(F1all,(b+1)*BL/h1);
  if(fa<fb){let prv=bvPrev,cur=bvCur;if(fa>0)bandVec(fa-1,prv);
   for(let f=fa;f<fb;f++){bandVec(f,cur);let flux=0;if(f>0)for(let q=0;q<NB;q++){const d=cur[q]-prv[q];if(d>0)flux+=d;}envAll[f]=flux;const t=prv;prv=cur;cur=t;}
   bvPrev=prv;bvCur=cur;}
  const ga=b*BL/CA_.h,gb=Math.min(CA_.F,(b+1)*BL/CA_.h);
  for(let f=ga;f<gb;f++){const r=peakFrame(CA_,f);pfA[f]=r.pf;pmA[f]=r.pm;enAll[f]=r.e;}
  if(CB_){const ha=b*BL/CB_.h,hb=Math.min(CB_.F,(b+1)*BL/CB_.h);for(let f=ha;f<hb;f++){const r=peakFrame(CB_,f);pfB[f]=r.pf;pmB[f]=r.pm;}}};
 // Region peaks: frames whose centre lies in [ra,rb], concatenated in frame order.
 const regionPeaks=(C,pfc,pmc,ra,rb,atS,atE)=>{const {n,h,F}=C,fA=atS?0:Math.max(0,Math.ceil((ra*rate-n/2)/h)),fB=atE?F:Math.min(F,Math.floor((rb*rate-n/2)/h)+1),Fr=Math.max(0,fB-fA);
  let tot=0;for(let f=0;f<Fr;f++)tot+=pfc[fA+f].length;
  const pf=new Float64Array(tot),pm=new Float64Array(tot),pi=new Uint32Array(Fr+1);
  for(let f=0,o=0;f<Fr;f++){pf.set(pfc[fA+f],o);pm.set(pmc[fA+f],o);o+=pfc[fA+f].length;pi[f+1]=o;}
  return {n,h,F:Fr,fA,fB,pf,pm,pi,ft:f=>((f+fA)*h+n/2)/rate};};
 // ---------- the global stages on a time region [ra,rb] (atS/atE: the region touches the start/end of the file) ----------
 const stage=(ra,rb,atS,atE)=>{
  const fa1=atS?0:Math.ceil(ra*rate/h1),fb1=atE?F1all:Math.min(F1all,Math.floor((rb*rate-n1)/h1)+1);
  const F1=Math.max(0,fb1-fa1),env=envAll.subarray(fa1,fb1);
 // high-pass (subtract ~1 s moving mean), rectify, unit variance
  const W=Math.max(1,Math.round(fps*.5));const cum=new Float64Array(F1+1);for(let i=0;i<F1;i++)cum[i+1]=cum[i]+env[i];
  const on=new Float64Array(F1);let ss=0;
  for(let i=0;i<F1;i++){const a=Math.max(0,i-W),b=Math.min(F1,i+W+1);const v=Math.max(0,env[i]-(cum[b]-cum[a])/(b-a));on[i]=v;ss+=v*v;}
  const sd=Math.sqrt(ss/Math.max(1,F1))||1;for(let i=0;i<F1;i++)on[i]/=sd;
  // ---------- tempo: autocorrelation with a log-tempo prior around 120 BPM ----------
  const minL=Math.max(2,Math.floor(fps*60/240)),maxL=Math.min(F1-1,Math.ceil(fps*60/40));
  const ac=new Float64Array(maxL+2);
  for(let l=minL-1;l<=maxL+1&&l<F1;l++){let s=0;for(let i=0;i+l<F1;i++)s+=on[i]*on[i+l];ac[l]=s/(F1-l);}
  let best=-1,bl=0;
  for(let l=minL;l<=maxL;l++){const bpm=60*fps/l,w=Math.exp(-.5*(Math.log2(bpm/120)/.9)**2);
   // comb: a true beat period also correlates at 2x and 3x the lag
   const comb=ac[l]+.5*(ac[2*l]||0)+.33*(ac[3*l]||0);const sc=comb*w;if(sc>best){best=sc;bl=l;}}
  let lag=bl;if(bl>minL&&bl<maxL){const a=ac[bl-1],b=ac[bl],c=ac[bl+1],d=a-2*b+c;if(d<0)lag=bl+.5*(a-c)/d;}
  const bpm=F1>fps*4&&bl?60*fps/lag:0;
  // ---------- beat tracking: dynamic programming (Ellis 2007) ----------
  const track=p=>{const out=[],tight=100,score=new Float64Array(F1),back=new Int32Array(F1).fill(-1);
   for(let t=0;t<F1;t++){let bv=-Infinity,arg=-1;const lo=Math.max(0,Math.round(t-2*p)),hi=Math.min(t-1,Math.round(t-p/2));
    for(let u=lo;u<=hi;u++){const v=score[u]-tight*Math.log((t-u)/p)**2;if(v>bv){bv=v;arg=u;}}
    if(arg>=0&&bv>0){score[t]=on[t]+bv;back[t]=arg;}else score[t]=on[t];}
   let end=0,ev=-Infinity;for(let t=Math.max(0,F1-Math.round(p));t<F1;t++)if(score[t]>ev){ev=score[t];end=t;}
   for(let t=end;t>=0;t=back[t])out.push(t);return out.reverse();};
  let beatFrames=bpm?track(lag):[],finalBpm=bpm;
  // Strong/weak alternation means the tracked pulse is the half-beat: use the slower tempo when it stays >= 50 BPM.
  if(bpm&&60*fps/(2*lag)>=50&&beatFrames.length>8){const strength=fr=>{let s=0;for(let d=-2;d<=2;d++)s+=on[Math.min(F1-1,Math.max(0,fr+d))];return s;};
   let ev=0,od=0;beatFrames.forEach((fr,i)=>{if(i&1)od+=strength(fr);else ev+=strength(fr);});
   if(Math.max(ev,od)>1.6*Math.min(ev,od)){const keep=ev>=od?0:1;beatFrames=beatFrames.filter((_,i)=>(i&1)===keep);finalBpm=bpm/2;}}
  const beats=beatFrames.map(t=>((t+fa1)*h1+n1/2)/rate);
  // ---------- spectral peaks -> tuning -> chroma ----------
  const PA=regionPeaks(CA_,pfA,pmA,ra,rb,atS,atE);let tw=0,tc=0,ts=0;
  for(let j=0;j<PA.pf.length;j++){const hz=PA.pf[j];if(hz>100&&hz<2000){const b=PA.pm[j],q=12*Math.log2(hz/440),dev=q-Math.round(q);tc+=b*Math.cos(2*Math.PI*dev);ts+=b*Math.sin(2*Math.PI*dev);tw+=b;}}
  const toChroma=(P,tune)=>{const chroma=new Float64Array(P.F*12),bass=new Float64Array(P.F*12);
   for(let f=0;f<P.F;f++)for(let j=P.pi[f];j<P.pi[f+1];j++){const hz=P.pf[j],q=12*Math.log2(hz/440)+69-tune,r=Math.round(q),pc=((r%12)+12)%12,w=P.pm[j]*Math.cos(Math.PI*(q-r))**2;
    if(hz>=(opts.trebleLo??110)&&hz<=(opts.trebleHi??1000))chroma[f*12+pc]+=w;if(hz<=(opts.bassHi??220))bass[f*12+pc]+=w;}
   return {chroma,bass};};
  const tune=tw?Math.atan2(ts,tc)/(2*Math.PI):0,CA=toChroma(PA,tune);
  const F2=PA.F,chroma=CA.chroma,bass=CA.bass,energy=enAll.subarray(PA.fA,PA.fB),ftime=PA.ft;
  let PB=null,CB=null;if(useB){PB=regionPeaks(CB_,pfB,pmB,ra,rb,atS,atE);CB=toChroma(PB,tune);}
  // ---------- beat-synchronous segments ----------
  let grid=beats.length>=8?beats.slice():[],tracked=grid.length>0;
  if(!grid.length)for(let t=ra;t<rb;t+=.5)grid.push(t);
  if(grid[0]>ra+.05)grid.unshift(ra);if(grid[grid.length-1]<rb-.05)grid.push(rb);
  // Average frames whose centre lies inside each segment [g[s], g[s+1]).
  const segAvg=(g,ft,F,arr)=>{const S=g.length-1,out=new Float64Array(S*12),en=new Float64Array(S);let f=0;
   for(let s=0;s<S;s++){const a=g[s],b=g[s+1];while(f<F&&ft(f)<a)f++;let q=f,cnt=0;
    for(;q<F&&ft(q)<b;q++,cnt++)for(let c=0;c<12;c++)out[s*12+c]+=arr[q*12+c];
    if(cnt)for(let c=0;c<12;c++)out[s*12+c]/=cnt;}
   return out;};
  const segEnergy=(g,ft,F,e)=>{const S=g.length-1,out=new Float64Array(S);let f=0;for(let s=0;s<S;s++){const a=g[s],b=g[s+1];while(f<F&&ft(f)<a)f++;let q=f,cnt=0;for(;q<F&&ft(q)<b;q++,cnt++)out[s]+=e[q];if(cnt)out[s]/=cnt;}return out;};
  const S=grid.length-1,sc=segAvg(grid,ftime,F2,chroma),sb=segAvg(grid,ftime,F2,bass),se=segEnergy(grid,ftime,F2,energy);
  const sortedE=Array.from(se).filter(v=>v>0).sort((a,b)=>a-b),medE=sortedE[sortedE.length>>1]||0;
  const unit=(arr,s)=>{let n=0;for(let c=0;c<12;c++){arr[s*12+c]=Math.sqrt(arr[s*12+c]);n+=arr[s*12+c]**2;}n=Math.sqrt(n)||1;for(let c=0;c<12;c++)arr[s*12+c]/=n;};
  for(let s=0;s<S;s++){unit(sc,s);unit(sb,s);}
  // ---------- key: Krumhansl-Kessler profiles on the duration-weighted chroma ----------
  const KMAJ=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],KMIN=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
  const gc=new Float64Array(12);for(let s=0;s<S;s++)if(se[s]>medE*.05)for(let c=0;c<12;c++)gc[c]+=sc[s*12+c]*(grid[s+1]-grid[s]);
  const corr=(prof,r)=>{const m1=gc.reduce((a,b)=>a+b)/12,m2=prof.reduce((a,b)=>a+b)/12;let xy=0,xx=0,yy=0;for(let c=0;c<12;c++){const a=gc[(c+r)%12]-m1,b=prof[c]-m2;xy+=a*b;xx+=a*a;yy+=b*b;}return xy/Math.sqrt(xx*yy||1);};
  const keys=[];for(let r=0;r<12;r++){keys.push({tonic:r,mode:'major',r:corr(KMAJ,r)});keys.push({tonic:r,mode:'minor',r:corr(KMIN,r)});}
  keys.sort((a,b)=>b.r-a.r);const key=keys[0];
  const flats=key.mode==='major'?[5,10,3,8,1].includes(key.tonic):[2,7,0,5,10,3].includes(key.tonic);
  const NAMES=flats?FLAT:SHARP;
  const keyName=(key.mode==='major'?['C','Db','D','Eb','E','F','F#','G','Ab','A','Bb','B']:['C','C#','D','Eb','E','F','F#','G','G#','A','Bb','B'])[key.tonic]+(key.mode==='major'?' major':' minor');
  // ---------- chords: triad templates + bass, Viterbi smoothing ----------
  // Segment unit: a half beat (sub=2; one beat when the tempo is >166 BPM, when there is no tracked beat grid, or sub=1).
  // Before: one segment per beat, so a chord could never be shorter than a beat (and the 0.37 s chroma window blurred it further).
  const gdur=[];for(let i=0;i<S;i++)gdur.push(grid[i+1]-grid[i]);gdur.sort((a,b)=>a-b);const medBeat=gdur[gdur.length>>1]||.5;
  const sub=(opts.sub??2)>1&&tracked&&medBeat>=.36&&PB?2:1;
  let fg=grid,fsc=sc,fsb=sb,fse=se;
  if(sub===2){fg=[];for(let i=0;i<S;i++){fg.push(grid[i]);fg.push((grid[i]+grid[i+1])/2);}fg.push(grid[S]);
   fsc=segAvg(fg,PB.ft,PB.F,CB.chroma);fsb=(opts.bassB??0)?segAvg(fg,PB.ft,PB.F,CB.bass):segAvg(fg,ftime,F2,bass);fse=segEnergy(fg,ftime,F2,energy);
   for(let s=0;s<fg.length-1;s++){unit(fsc,s);unit(fsb,s);}}
  const FS=fg.length-1;
  const states=[];for(let r=0;r<12;r++){states.push({root:r,iv:[0,4,7],q:''});states.push({root:r,iv:[0,3,7],q:'m'});}
  const K=states.length,NS=K+1,change=opts.change??.12,ew=sub===2?(opts.ew??.5):1,emit=new Float64Array(FS*NS);
  for(let s=0;s<FS;s++){const quiet=!(fse[s]>medE*.02);
   for(let k=0;k<K;k++){const st=states[k];let v=0;for(const i of st.iv)v+=fsc[s*12+(st.root+i)%12];v/=Math.sqrt(3);v+=(opts.bassW??.5)*fsb[s*12+st.root];emit[s*NS+k]=ew*(quiet?0:v);}
   emit[s*NS+K]=ew*(quiet?2:.55);}
  // Tie-break prior (progression formulas). Observation first: this is only an EXTRA switch cost of 0..PM (PM=0.04, about a third of the
  // normal switch cost .12 and far below a clear chroma difference, which also accumulates over every segment of the chord). It never rewards
  // a switch, so it cannot create chords; it only decides between candidates whose evidence is nearly equal, preferring the one that
  // follows the previous chord (and leads to the next one) by a common progression in the detected key.
  // Plausibility 0..1 of root-position triad p -> k, in the relative-major frame (A minor = C major shifted by 3): degrees I=0 ii=2 iii=4 IV=5 V=7 vi=9.
  //   named: V-I, ii-V, IV-V, I-IV, IV-I, I-V, vi-IV, I-vi, vi-ii, iii-vi, V-vi, circle of fifths (root up a fourth) .9, minor: V(major)-i, iv-V, VI-III-VII;
  //   secondary dominant V/x -> x: major chord a fifth above a diatonic chord, resolving to it .9; borrowed chords bVII bIII bVI iv .55; other chromatic .4; N neutral .6.
  const PM=opts.prior??.04,pen=new Float64Array(NS*NS);
  // plausibility of root-position triad p -> k (see above); the same table is used for the MIDI chords
  const progPlaus=(rp,mp,rk,mk,tonic,minorKey)=>{
   const ton=minorKey?(tonic+3)%12:tonic,dp_=(rp-ton+12)%12,dk=(rk-ton+12)%12,iv=(dk-dp_+12)%12;
   const dia=(d,m)=>(d===0||d===5||d===7)?!m:(d===2||d===4||d===9)?(m||(minorKey&&d===4)):false,bor=(d,m)=>((d===10||d===3||d===8)&&!m)||((d===5||d===7)&&m);
   const gen=[.2,.15,.65,.6,.5,.9,.15,.8,.5,.7,.5,.2],named={'7M>0M':1,'2m>7M':1,'5M>7M':.9,'0M>5M':.9,'5M>0M':.85,'0M>7M':.85,'9m>5M':.9,'0M>9m':.8,'9m>2m':.85,'4m>9m':.8,'7M>9m':.7,'4M>9m':1,'2m>4M':.9};
   let pl=gen[iv];const nv=named[dp_+(mp?'m':'M')+'>'+dk+(mk?'m':'M')];if(nv!==undefined)pl=Math.max(pl,nv);
   const a=dia(dp_,mp),b=dia(dk,mk);
   if(!a&&!mp&&b&&iv===5)return Math.max(pl,.9);
   return (a&&b)?pl:pl*(((a||bor(dp_,mp))&&(b||bor(dk,mk)))?.55:.4);};
  if(PM>0){const minorKey=key.mode==='minor';
   for(let p=0;p<K;p++)for(let k=0;k<K;k++)if(p!==k)pen[p*NS+k]=PM*(1-progPlaus(states[p].root,states[p].q==='m',states[k].root,states[k].q==='m',key.tonic,minorKey));
   for(let i=0;i<K;i++){pen[i*NS+K]=PM*.4;pen[K*NS+i]=PM*.4;}}
  const dp=new Float64Array(NS),nd=new Float64Array(NS),bp=new Uint8Array(FS*NS);
  for(let k=0;k<NS;k++)dp[k]=emit[k];
  // A switch at a half-beat position that is not a beat boundary costs change*1.3 (chords rather change on the beat; keeps real-music noise down).
  for(let s=1;s<FS;s++){const cs=change*(sub===2&&(s&1)?(opts.chSub??1.3):1);
   for(let k=0;k<NS;k++){let bv=dp[k],bi=k;for(let p=0;p<NS;p++){if(p===k)continue;const v=dp[p]-cs-pen[p*NS+k];if(v>bv){bv=v;bi=p;}}nd[k]=bv+emit[s*NS+k];bp[s*NS+k]=bi;}
   dp.set(nd);}
  let last=0;for(let k=1;k<NS;k++)if(dp[k]>dp[last])last=k;
  const path=new Uint8Array(FS);for(let s=FS-1;s>=0;s--){path[s]=last;last=bp[s*NS+last];}
  const chords=[];for(let s=0;s<FS;s++){const k=path[s],name=k===K?'N':NAMES[states[k].root]+states[k].q;
   const prevC=chords[chords.length-1];if(prevC&&prevC.name===name)prevC.end=fg[s+1];else chords.push({start:fg[s],end:fg[s+1],name});}
  return {bpm:Math.round(finalBpm*10)/10,beats,key:{tonic:key.tonic,mode:key.mode,name:keyName,confidence:key.r-keys[1].r},chords,tuningCents:Math.round(tune*1000)/10,duration:dur,v:2,unit:medBeat/sub};
 };
 // ---------- scheduling: which block next, partial results ----------
 const job={focus:pos0};
 const pick=()=>{const P=Math.min(NBLK-1,Math.max(0,Math.floor(job.focus*rate/BL)));
  if(!done[P]){if(P>0&&!done[P-1]&&job.focus*rate-P*BL<MARGIN*rate)return P-1;return P;}
  for(let q=P+1;q<NBLK;q++)if(!done[q])return q;
  for(let q=0;q<NBLK;q++)if(!done[q])return q;
  return -1;};
 const runs=()=>{const out=[];for(let b=0;b<NBLK;b++)if(done[b]){let e=b;while(e+1<NBLK&&done[e+1])e++;out.push([b,e]);b=e;}return out;};
 const MINB=opts.minBlocks??3,FREEZE=opts.freeze??6,rstate=new Map();let stageMs=0,stages=0;
 // Partial chords must not churn between emissions: chords that ended more than FREEZE s before the previous end of the run are kept
 // as they were emitted (snapped to a chord boundary); the new output only replaces the tail, stitched at the seam.
 const stitch=(prev,res)=>{if(!prev||!FREEZE)return res;const lim=prev.rb-FREEZE;let k=prev.out.chords.length;while(k>0&&prev.out.chords[k-1].end>lim)k--;
  if(k===0)return res;const C=prev.out.chords[k-1].end,nc=res.chords;let i=0;while(i<nc.length&&nc[i].end<=C+.12)i++;
  if(i>=nc.length)return res;
  const out=prev.out.chords.slice(0,k),first={start:C,end:nc[i].end,name:nc[i].name},last=out[k-1];
  if(last.name===first.name)out[k-1]={start:last.start,end:first.end,name:last.name};else out.push(first);
  for(let j=i+1;j<nc.length;j++)out.push(nc[j]);
  return {...res,chords:out,beats:prev.out.beats.filter(t=>t<=C).concat(res.beats.filter(t=>t>C))};};
 const runResult=(b0,b1)=>{const old=rstate.get(b0);if(old&&old.b1===b1)return old;
  const atS=b0===0,atE=b1===NBLK-1,S=b0*BL,E=Math.min(len,(b1+1)*BL),ra=atS?0:S/rate+MARGIN,rb=atE?dur:E/rate-MARGIN,t=performance.now();
  const res=stage(ra,rb,atS,atE);stageMs+=performance.now()-t;stages++;
  const st={b1,ra,rb,res,out:stitch(old,res)};rstate.set(b0,st);return st;};
 let nDone=0,lastEmit=-1e9,tStart=performance.now(),emits=0;
 const emit=()=>{const rs=runs().filter(([b0,b1])=>b1-b0+1>=MINB||(b0===0&&b1===NBLK-1));if(!rs.length)return false;
  const outs=rs.map(([b0,b1])=>runResult(b0,b1));let act=outs[0],bd=1e9;
  outs.forEach(o=>{const d=job.focus<o.ra?o.ra-job.focus:job.focus>o.rb?job.focus-o.rb:0;if(d<bd){bd=d;act=o;}});
  const chords=[],beats=[];for(const o of outs){for(const c of o.out.chords)chords.push(c);for(const t of o.out.beats)beats.push(t);}
  const a=act.out;
  postMessage({partial:{bpm:a.bpm,beats,key:a.key,chords,tuningCents:a.tuningCents,duration:dur,v:2,unit:a.unit,cover:nDone/NBLK,activeRun:[act.ra,act.rb],stageMs,stages,workMs:performance.now()-tStart,emits:++emits}});
  lastEmit=performance.now();return true;};
 const mc=new MessageChannel();let wake=null;mc.port1.onmessage=()=>{const f=wake;wake=null;if(f)f();};
 const tick=()=>new Promise(r=>{wake=r;mc.port2.postMessage(0);});
 job.run=async()=>{const emitMs=opts.emitMs??1000,delay=opts.blockDelayMs||0;
  while(nDone<NBLK){const b=pick();doBlock(b);done[b]=1;nDone++;
   if(prog&&nDone<NBLK){postMessage({progress:.9*nDone/NBLK});
    if(performance.now()-lastEmit>=emitMs)emit();
    if(delay)await new Promise(r=>setTimeout(r,delay));else await tick();}
   else if(!prog&&(nDone&7)===0)postMessage({progress:.9*nDone/NBLK});}
  const t=performance.now(),result=stage(0,dur,true,true);if(opts.debug){result.finalStageMs=performance.now()-t;result.workMs=performance.now()-tStart;}
  postMessage({ok:true,result});};
 return job;
}
