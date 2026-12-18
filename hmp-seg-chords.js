/* HMP chords for huge audio files: windowed, bounded-memory chord/key/BPM analysis.
   The file is analysed in windows of WIN seconds (plus a little context on both sides) decoded through the segmented
   source, one window at a time, with the existing analysis worker (passed in as source text). Only a compact result is kept:
   chord name + start/end per change, a few beats, key votes. Windows nearest to the playhead go first, so the chords appear
   around where you are listening at once and the rest fills in; playback has priority (the analysis waits while the player is
   buffering and rests between windows while playing). Own code, MIT. */
(function(g){'use strict';
const WIN=60,CTX=4,ABORT=()=>new DOMException('Cancelled','AbortError');
// Fast window: right after a jump to an unanalysed place a short piece around the playhead is analysed first, so chords show within seconds.
const FPRE=3,FPOST=11,FKEEP0=2,FKEEP1=10,RETARGET={retarget:true};
function start(o){
 const {src,rate,duration,workerSource,getTime,isPlaying,isBuffering,enabled,alive}=o;
 const nWin=Math.max(1,Math.ceil(duration/WIN)),done=new Uint8Array(nWin),wc=new Array(nWin),wb=new Array(nWin),wk=new Array(nWin),wbpm=new Array(nWin),fs=[];
 const job={progress:0,result:null,error:null,partial:null,rev:0,windows:nWin,doneWindows:0,firstChordMs:0,workMs:0,t0:performance.now(),dead:false,w:null};
 g.HMPSegChords.last=job; // handle for tests/diagnostics
 let worker=null,url=null,pending=null;
 const dead=()=>job.dead||(alive&&!alive());
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const kill=()=>{if(worker){worker.terminate();worker=null;}if(pending){pending(Error('cancelled'));pending=null;}if(url){URL.revokeObjectURL(url);url=null;}};
 job.cancel=()=>{job.dead=true;kill();};
 const ensureWorker=()=>{if(worker)return worker;url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));worker=new Worker(url);job.w=worker;return worker;};
 const analyse=(x,r)=>new Promise((resolve,reject)=>{const w=ensureWorker();pending=reject;
  w.onmessage=e=>{const d=e.data;if(d.progress!==undefined||d.partial)return;pending=null;d.ok?resolve(d.result):reject(Error(d.error||'analysis failed'));};
  w.onerror=e=>{pending=null;reject(Error(e.message||'analysis failed'));};
  w.postMessage({x,rate:r,pos:0,opts:{progressive:false}},[x.buffer]);});
 // mono, decimated to ~20 kHz (the same input the whole-file analysis uses)
 const fct=Math.max(1,Math.floor(rate/20000)),arate=rate/fct,chunk=2; // the decoders accept at most 2 s per call
 async function decodeWindow(a,b,guard){ // seconds [a,b) -> Float32Array at arate
  const n=Math.floor((b-a)*arate),x=new Float32Array(n);let j=0;
  for(let s=Math.floor(a*rate);s<Math.floor(b*rate)&&j<n;){
   while(!dead()&&enabled&&!enabled()||isBuffering&&isBuffering()){await sleep(400);if(dead())throw ABORT();}
   if(dead())throw ABORT();
   if(guard&&guard())throw RETARGET;
   const cnt=Math.min(Math.floor(chunk*rate),Math.floor(b*rate)-s,Math.ceil(duration*rate)-s);if(cnt<=0)break;
   const planes=await src.decode(s,cnt,{priority:5});if(dead())throw ABORT();
   const len=planes[0]?.length||0;if(!len)break;
   const ch=planes.length;
   for(let i=0;i+fct<=len&&j<n;i+=fct,j++){let v=0;for(let k=0;k<fct;k++)for(let c=0;c<ch;c++)v+=planes[c][i+k];x[j]=v/(fct*ch);}
   s+=len;
   if(isPlaying&&isPlaying())await sleep(20);
  }
  return x;
 }
 const publish=final=>{
  // chords of all finished windows in time order; same-name neighbours are joined, tiny ones absorbed
  const all=[];const src_=[];for(let w=0;w<nWin;w++)if(wc[w])for(const c of wc[w])src_.push(c);
  for(const f of fs)for(const c of f.chords)if(!done[Math.min(nWin-1,Math.max(0,Math.floor((c.start+c.end)/2/WIN)))])src_.push(c);
  src_.sort((x,y)=>x.start-y.start);
  for(const c of src_){const p=all[all.length-1];if(p&&p.name===c.name&&c.start-p.end<.05)p.end=c.end;else if(p&&c.end-c.start<.35&&c.start-p.end<.05)p.end=c.end;else all.push({start:c.start,end:c.end,name:c.name});}
  const votes=new Map();for(const k of wk)if(k?.name)votes.set(k.name,(votes.get(k.name)||0)+1);
  let key=null,bv=0;for(const [n,v] of votes)if(v>bv){bv=v;key={name:n};}
  const bp=wbpm.filter(v=>v>0).sort((a,b)=>a-b),bpm=bp.length?bp[bp.length>>1]:0;
  const beats=[];for(let w=0;w<nWin;w++)if(wb[w])for(const t of wb[w])beats.push(t);
  const r={bpm,beats,key:key||{name:''},chords:all.slice(0,60000),duration,v:2,cover:done.reduce((a,b)=>a+b,0)/nWin};
  if(final){job.result=r;job.progress=1;}else job.partial=r;job.rev++;
 };
 (async()=>{
  try{
   if(!workerSource)throw Error('no analysis worker');
   const winOf=t=>Math.min(nWin-1,Math.floor(Math.min(duration,Math.max(0,t))/WIN));
   const fastCovers=t=>fs.some(f=>t>=f.s&&t<=f.e-3);
   const uncovered=t=>!done[winOf(t)]&&!fastCovers(t);
   while(!dead()&&job.doneWindows<nWin){
    while(enabled&&!enabled()&&!dead())await sleep(500);
    if(dead())break;
    try{
    // jump into unanalysed ground: a short piece around the playhead first (debounced while paused, i.e. while dragging the slider)
    if(uncovered(getTime())){
     if(!(isPlaying&&isPlaying())){let lt=getTime(),st=performance.now();while(!dead()&&performance.now()-st<250){await sleep(60);const q=getTime();if(Math.abs(q-lt)>.05){lt=q;st=performance.now();}}if(dead())break;}
     const t0f=getTime(),fa=Math.max(0,t0f-FPRE),fb=Math.min(duration,t0f+FPOST);
     if(fb-fa>2&&uncovered(t0f)){
      const tf1=performance.now(),x=await decodeWindow(fa,fb,()=>Math.abs(getTime()-t0f)>(isPlaying&&isPlaying()?FPOST:.3)+1&&uncovered(getTime()));
      const r=await analyse(x,arate);if(dead())break;
      const k0=Math.max(0,t0f-FKEEP0),k1=Math.min(duration,t0f+FKEEP1);
      const ch=(r.chords||[]).map(c=>({start:Math.max(k0,c.start+fa),end:Math.min(k1,c.end+fa),name:c.name})).filter(c=>c.end-c.start>.02);
      fs.push({s:k0,e:k1,chords:ch});if(fs.length>48)fs.shift();
      job.fastMs=performance.now()-tf1;if(!job.firstChordMs)job.firstChordMs=performance.now()-job.t0;
      publish(false);
     }
    }
    // next window: the unfinished one nearest to the playhead, a little ahead preferred
    const t=getTime(),cur=Math.floor(Math.min(duration,Math.max(0,t))/WIN);let best=-1,bd=1e9;
    for(let w=0;w<nWin;w++){if(done[w])continue;const d=w>=cur?w-cur:(cur-w)*1.5;if(d<bd){bd=d;best=w;}}
    if(best<0)break;
    const ws=best*WIN,we=Math.min(duration,ws+WIN),a=Math.max(0,ws-CTX),b=Math.min(duration,we+CTX),t1=performance.now();
    const x=await decodeWindow(a,b,()=>{const q=winOf(getTime());return q!==best&&!done[q]&&(getTime()<ws-5||getTime()>we+5);});if(dead())break;
    const t2=performance.now(),r=await analyse(x,arate);if(dead())break;
    const t3=performance.now();job.workMs+=t3-t1;job.decodeMs=(job.decodeMs||0)+(t2-t1);job.analyseMs=(job.analyseMs||0)+(t3-t2);
    const lo=Math.max(ws,0);
    wc[best]=(r.chords||[]).map(c=>({start:c.start+a,end:c.end+a,name:c.name})).map(c=>({start:Math.max(lo,c.start),end:Math.min(we,c.end),name:c.name})).filter(c=>c.end-c.start>.02);
    wb[best]=(r.beats||[]).filter(v=>typeof v==='number').map(v=>v+a).filter(v=>v>=ws&&v<we);
    wk[best]=r.key&&r.key.confidence>.005?{name:r.key.name}:wk[best];wbpm[best]=r.bpm||0;
    done[best]=1;job.doneWindows++;job.progress=.9*job.doneWindows/nWin;
    if(!job.firstChordMs)job.firstChordMs=performance.now()-job.t0;
    publish(job.doneWindows>=nWin);
    // rest between windows: more while music is playing, so decoding and drawing keep their smoothness
    await sleep(uncovered(getTime())?0:isPlaying&&isPlaying()?Math.max(250,(t3-t2)*1.5):20);
    }catch(e){if(e!==RETARGET)throw e;}
   }
   if(!dead()&&job.doneWindows>=nWin&&!job.result)publish(true);
  }catch(e){if(!dead()&&e.name!=='AbortError'&&e.message!=='cancelled'){job.error='could not be completed for this file';console.warn('HMP chords (large file):',e);}}
  finally{kill();}
 })();
 return job;
}
g.HMPSegChords={start,WIN};
})(globalThis);
