const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const file=process.argv[2]||'C:/Users/1jd92/Downloads/같이 한번 춤춰볼까요 신나는 EDM 음악 Shall We Dance by Plum.mid';
const h=fs.readFileSync('index_dev2.html','utf8');
const fa=h.indexOf('function hmpQuantize'),ka=h.lastIndexOf('"reverse-worker.js":"',fa);
assert(fa>=0&&ka>=0);
const valueStart=ka+'"reverse-worker.js":"'.length, re=/","[a-z0-9-]+\.js":"/g; re.lastIndex=valueStart;
const z=re.exec(h), worker=Function('return "'+h.slice(valueStart,z.index)+'"')();
const guarded=worker.replace(/let prior=-1;for\(const c of clusters\)\{/,'let prior=-Infinity;const minRestore=Math.max(1,Math.round(unit\/4));for(const c of clusters){').replace(/if\(t<=prior\)t=prior\+1;/,'if(t<=prior)t=prior+minRestore;').replace(/if\(n\.collisionRestored\)\{len=Math\.max\(1,Math\.min\(n\.tbRaw,lim\)-n\.ta\);\}/,'if(n.collisionRestored){const maxLen=Math.min(lim-n.ta,Math.max(unit,n.tbRaw-n.ta));len=fit(Math.max(unit,n.tbRaw-n.ta,maxLen),maxLen);}');
const qs=guarded.indexOf('function hmpQuantize'), qe=guarded.indexOf('\n\nfunction quantizeTranscription',qs);
const context={clamp:(x,a,b)=>Math.max(a,Math.min(b,x))};
require('node:vm').createContext(context);
require('node:vm').runInContext(guarded.slice(qs,qe)+'\nglobalThis.hmpQuantize=hmpQuantize;',context);

const b=fs.readFileSync(file), u16=o=>b.readUInt16BE(o), u32=o=>b.readUInt32BE(o);
assert(b.toString('ascii',0,4)==='MThd'); const division=u16(12), tracks=u16(10); let p=8+u32(4), events=[];
const vlq=()=>{let v=0;for(let i=0;i<4;i++){const x=b[p++];v=v*128+(x&127);if(!(x&128))return v;}throw Error('vlq');};
for(let tr=0;tr<tracks;tr++){assert(b.toString('ascii',p,p+4)==='MTrk');const end=p+8+u32(p+4);p+=8;let tick=0,status=0;
 while(p<end){tick+=vlq();let x=b[p++];if(x<128){p--;x=status}else if(x<240)status=x;
  if(x===255){const type=b[p++],n=vlq(),at=p;p+=n;if(type===81&&n===3)events.push({tick,tempo:b.readUIntBE(at,3)});continue}
  if(x===240||x===247){p+=vlq();p+=b[p-1];continue}
  const ch=x&15,a=b[p++],bb=((x>>4)===12||(x>>4)===13)?0:b[p++];
  if((x>>4)===9&&bb)events.push({tick,ch,pitch:a,velocity:bb,on:true});
  if((x>>4)===8||(x>>4)===9&&bb===0)events.push({tick,ch,pitch:a,off:true});
 } p=end;
}
events.sort((a,c)=>a.tick-c.tick); const tempoEvents=events.filter(e=>e.tempo); let us=500000, lastTick=0, sec=0;
const tempoAt=[]; for(const e of tempoEvents){sec+=(e.tick-lastTick)*us/(division*1e6); tempoAt.push({tick:e.tick,sec,us:e.tempo});us=e.tempo;lastTick=e.tick;}
function seconds(t){let s=0,lt=0,u=500000;for(const e of tempoEvents){if(e.tick>t)break;s+=(e.tick-lt)*u/(division*1e6);lt=e.tick;u=e.tempo;}return s+(t-lt)*u/(division*1e6)}
const open=new Map(),notes=[];for(const e of events){if(e.on){const k=e.ch+':'+e.pitch;let a=open.get(k);if(!a)open.set(k,a=[]);a.push(e)}else if(e.off){const k=e.ch+':'+e.pitch,a=open.get(k);if(a?.length){const q=a.shift();notes.push({start:seconds(q.tick),end:Math.max(seconds(e.tick),seconds(q.tick)+1e-4),pitch:e.pitch,velocity:q.velocity,program:e.ch,channel:e.ch,confidence:1,drum:e.ch===9});}}}
notes.sort((a,c)=>a.start-c.start); const duration=Math.max(...notes.map(n=>n.end));
const beats=[];let t=0,ti=0,u=500000;for(const e of tempoEvents){while(ti<e.tick){beats.push(t);t+=(e.tick-ti)*u/(division*1e6);ti=e.tick;}u=e.us;}while(t<duration+2){beats.push(t);t+=u/(division*1e6);}
const q=context.hmpQuantize(notes,{beats},duration,{});
const sections=Array.from({length:4},(_,i)=>({from:i/4,to:(i+1)/4,notes:0,uniqueOnsets:0,minGapTicks:Infinity,durationMedianTicks:0,duration64thRatio:0,collisionRestored:0,oneTick:0,tieProxy:0}));
const onsetBySec=new Map();for(const n of notes){const sec=n.start/duration,x=sections[Math.min(3,Math.floor(sec*4))];x.notes++;const tick=Math.round(n.start*division*1e6/(500000));let a=onsetBySec.get(Math.min(3,Math.floor(sec*4)));if(!a)onsetBySec.set(Math.min(3,Math.floor(sec*4)),a=[]);a.push(tick);}
for(let si=0;si<4;si++){const x=sections[si],a=[...new Set(onsetBySec.get(si)||[])].sort((a,b)=>a-b),g=a.slice(1).map((v,i)=>v-a[i]).filter(v=>v>0);x.uniqueOnsets=a.length;x.minGapTicks=g.length?Math.min(...g):0;}
const qDur=Array.from({length:4},()=>[]), q64=Array(4).fill(0), qCollision=Array(4).fill(0), qOne=Array(4).fill(0), qTie=Array(4).fill(0);
for(const n of q.notes){const sec=n.start/duration,si=Math.min(3,Math.max(0,Math.floor(sec*4))),d=n.tb-n.ta;qDur[si].push(d);if(d<=30)q64[si]++;if(n.collisionRestored)qCollision[si]++;if(d===1)qOne[si]++;}
const byPitchForTie=new Map();for(const n of q.notes){const key=`${n.program}:${n.pitch}`;const a=byPitchForTie.get(key)||[];a.push(n);byPitchForTie.set(key,a)}
const tieCandidates=[];
for(const [pitch,a] of byPitchForTie){a.sort((x,y)=>x.ta-y.ta);for(let i=1;i<a.length;i++)if(a[i].ta-a[i-1].ta<=1){const si=Math.min(3,Math.floor((a[i].start||0)/duration*4));qTie[si]++;tieCandidates.push({pitch,previous:{ta:a[i-1].ta,tb:a[i-1].tb,start:a[i-1].start,end:a[i-1].end,collisionRestored:!!a[i-1].collisionRestored},current:{ta:a[i].ta,tb:a[i].tb,start:a[i].start,end:a[i].end,collisionRestored:!!a[i].collisionRestored},delta:a[i].ta-a[i-1].ta,section:si});}}
for(let i=0;i<4;i++){const a=qDur[i].sort((a,b)=>a-b);sections[i].durationMedianTicks=a.length?a[a.length>>1]:0;sections[i].duration64thRatio=a.length?q64[i]/a.length:0;sections[i].collisionRestored=qCollision[i];sections[i].oneTick=qOne[i];sections[i].tieProxy=qTie[i];}
console.log(JSON.stringify({file,bytes:b.length,division,tracks,duration,tempoEvents:tempoEvents.length,inputNotes:notes.length,grid:q.grid,bpm:q.bpm,sigma:q.sigma,coverage:q.coverage,sections,tieCandidates},null,2));
