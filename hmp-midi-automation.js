/* Global MIDI automation export; bounded read/write windows. No note retiming. */
(function(g){'use strict';
const MAX_POINTS=512;
const specs={speed:{min:0,max:5,base:1},pitch:{min:-48,max:48,base:0},chorus:{min:0,max:127,base:0},reverb:{min:0,max:127,base:0}};
const fail=m=>{throw Error(m)}, check=(v,m)=>{if(!v)fail(m)}, clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function curves(input={}){const out={};for(const [k,s] of Object.entries(specs)){const a=input[k]||[];check(Array.isArray(a)&&a.length<=MAX_POINTS,'Too many automation points');const b=new Map();for(const p of a){check(Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=1&&p.y>=s.min&&p.y<=s.max,'Invalid '+k+' point');b.set(p.x,p.y)}out[k]=[...b].sort((a,b)=>a[0]-b[0]).map(([x,y])=>({x,y}));}return out;}
function value(a,x){let l=0,r=a.length-1;if(x<=a[l].x)return a[l].y;if(x>=a[r].x)return a[r].y;while(r-l>1){const m=(l+r)>>1;if(a[m].x<=x)l=m;else r=m}return a[l].y+(a[r].y-a[l].y)*(x-a[l].x)/(a[r].x-a[l].x)}
function varlen(v){check(Number.isInteger(v)&&v>=0&&v<=0xfffffff,'MIDI delta exceeds VLQ range');const a=[v&127];while((v=Math.floor(v/128)))a.unshift((v&127)|128);return a}
// One read window per cursor, no event list and no full-track allocation.
const WINDOW=65536, U32=0xffffffff;
class Reader {
 constructor(file,pos,end,signal){Object.assign(this,{file,pos,end,signal,base:-1,buf:null});}
 async ensure(){this.signal?.throwIfAborted();check(this.pos<this.end,'Truncated MIDI');if(this.base<0||this.pos<this.base||this.pos>=this.base+this.buf.length){this.base=this.pos;this.buf=new Uint8Array(await this.file.slice(this.pos,Math.min(this.end,this.pos+WINDOW)).arrayBuffer());check(this.buf.length===Math.min(this.end-this.base,WINDOW),'Short MIDI read');this.signal?.throwIfAborted();}}
 async byte(){if(this.base<0||this.pos>=this.base+this.buf.length||this.pos>=this.end)await this.ensure();return this.buf[this.pos++-this.base]}
 async vlq(){let n=0;for(let i=0;i<4;i++){const b=await this.byte();n=n*128+(b&127);if(!(b&128))return n}fail('Invalid MIDI VLQ')}
 skip(n){check(this.pos+n<=this.end,'Truncated MIDI payload');this.pos+=n;}
}
async function layout(file,signal){const head=new Uint8Array(await file.slice(0,14).arrayBuffer()),d=new DataView(head.buffer);check(head.length===14&&String.fromCharCode(...head.slice(0,4))==='MThd'&&d.getUint32(4)===6,'Invalid MIDI header');const format=d.getUint16(8),count=d.getUint16(10),division=d.getUint16(12);check((format===0||format===1)&&count>0&&(format!==0||count===1),'Automation supports format 0/1 MIDI only');let ppq=division,baseTempo=500000,smpte=false;if(division&32768){const fps=256-(division>>8),tpf=division&255;check([24,25,29,30].includes(fps)&&tpf>0,'Invalid SMPTE division');smpte=true;ppq=tpf;baseTempo=1e6/(fps===29?30000/1001:fps);}else check(ppq>0,'Invalid PPQ division');let p=14;const tracks=[];for(let i=0;i<count;i++){signal?.throwIfAborted();const a=new Uint8Array(await file.slice(p,p+8).arrayBuffer());check(a.length===8&&String.fromCharCode(...a.slice(0,4))==='MTrk','Invalid MIDI track');const len=new DataView(a.buffer).getUint32(4);p+=8;check(p+len<=file.size,'Truncated MIDI track');tracks.push({start:p,end:p+len});p+=len;}check(p===file.size,'Unexpected trailing MIDI data');return {head,tracks,ppq,baseTempo,smpte};}
async function* events(file,t,signal){const r=new Reader(file,t.start,t.end,signal);let tick=0,run=0;while(r.pos<t.end){signal?.throwIfAborted();tick+=await r.vlq();check(Number.isSafeInteger(tick),'MIDI tick overflow');let s=await r.byte(),first=-1;if(s<128){check(run>=128&&run<240,'Invalid running status');first=s;s=run}if(s<240){run=s;const a=first<0?await r.byte():first,b=(s>>4)===12||(s>>4)===13?null:await r.byte();check(a<128&&(b===null||b<128),'Invalid channel data');yield {tick,s,a,b,bytes:b===null?[s,a]:[s,a,b]};}else{run=0;check(s===255||s===240||s===247,'Unsupported MIDI system event');const type=s===255?await r.byte():null,n=await r.vlq(),pos=r.pos;check(pos+n<=t.end,'Truncated MIDI payload');let mpq;if(type===81){check(n===3,'Invalid tempo length');mpq=(await r.byte())*65536+(await r.byte())*256+await r.byte();check(mpq>0,'Invalid tempo');}else r.skip(n);if(type===47){check(n===0&&r.pos===t.end,'Invalid end of track');yield {tick,s,type,n,pos};return}yield {tick,s,type,n,pos,mpq,bytes:[s,...(type===null?[]:[type]),...varlen(n)]};}}fail('Missing end of track');}
class Writer {
 constructor(sink,signal){Object.assign(this,{sink,signal,buf:new Uint8Array(WINDOW),used:0,pos:0,trackStart:null});}
 async flush(){this.signal?.throwIfAborted();if(this.used){await this.sink.write(this.buf.slice(0,this.used));this.used=0;}}
 async put(bytes){check(this.trackStart===null||this.pos+bytes.length-this.trackStart<=U32,'MTrk exceeds 32-bit length limit');for(let i=0;i<bytes.length;){const n=Math.min(bytes.length-i,WINDOW-this.used);this.buf.set(bytes.subarray?bytes.subarray(i,i+n):bytes.slice(i,i+n),this.used);this.used+=n;this.pos+=n;i+=n;if(this.used===WINDOW)await this.flush();}}
 async begin(){await this.put([77,84,114,107,0,0,0,0]);this.trackStart=this.pos;}
 async finish(){await this.flush();const n=this.pos-this.trackStart,a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);await this.sink.seek(this.trackStart-4);await this.sink.write(a);await this.sink.seek(this.pos);this.trackStart=null;}
 async payload(file,p,n){check(this.pos+n-this.trackStart<=U32,'MTrk exceeds 32-bit length limit');while(n){this.signal?.throwIfAborted();const k=Math.min(n,WINDOW);const a=new Uint8Array(await file.slice(p,p+k).arrayBuffer());check(a.length===k,'Short MIDI payload');await this.put(a);p+=k;n-=k;}}
}
// The virtual state follows the original stream. The output keeps a fixed range
// while the global curve is active, so an original RPN 0 cannot rescale it.
class PitchState {
 constructor(){this.wheel=8192;this.semis=2;this.cents=0;this.rpn=[127,127];this.nrpn=[127,127];this.kind='rpn';}
 get selected(){return this.kind==='rpn'&&this.rpn[0]===0&&this.rpn[1]===0;}
 get bend(){return (this.wheel-8192)*(this.semis+this.cents/100)/8192;}
 accept(e){
  if(e.s>>4===14){this.wheel=(e.b<<7)|e.a;return true;}
  if(e.s>>4!==11)return false;
  switch(e.a){
   case 101:this.rpn[0]=e.b;this.kind='rpn';break;
   case 100:this.rpn[1]=e.b;this.kind='rpn';break;
   case 99:this.nrpn[0]=e.b;this.kind='nrpn';break;
   case 98:this.nrpn[1]=e.b;this.kind='nrpn';break;
   case 6:case 38:case 96:case 97:
    if(!this.selected)break;
    if(e.a===6)this.semis=e.b;
    else if(e.a===38)this.cents=Math.min(99,e.b);
    else this.semis=clamp(this.semis+(e.a===96?1:-1),0,127);
    return true;
   case 121:this.wheel=8192;this.rpn=[127,127];this.nrpn=[127,127];this.kind='rpn';break;
  }
  return false;
 }
}
function pitchSensitive(e){return e.s>>4===14||(e.s>>4===11&&[6,38,96,97,98,99,100,101,121].includes(e.a));}
const cc=(ch,a,b,tick)=>({tick,bytes:[176|ch,a,b]});
const wheel=(ch,v,tick)=>({tick,bytes:[224|ch,v&127,v>>7]});
function* rangeEvents(ch,semis,cents,tick){for(const [a,b] of [[101,0],[100,0],[6,semis],[38,cents]])yield cc(ch,a,b,tick);}
function* selectionEvents(ch,p,tick){
 // Restore both selector pairs, with the original active selector last.
 const pairs=p.kind==='rpn'?[[99,p.nrpn[0]],[98,p.nrpn[1]],[101,p.rpn[0]],[100,p.rpn[1]]]:[[101,p.rpn[0]],[100,p.rpn[1]],[99,p.nrpn[0]],[98,p.nrpn[1]]];
 for(const [a,b] of pairs)yield cc(ch,a,b,tick);
}
async function* tempos(file,m,signal){if(m.smpte)return;for await(const e of events(file,m.tracks[0],signal))if(e.mpq)yield e;}
// A second bounded cursor answers exact source-time queries for original bends
// between curve samples. It is advanced monotonically, never stores a tempo map.
function clockCursor(file,m,signal){
 const gen=tempos(file,m,signal);let next=null,t=0,u=0,tempo=m.baseTempo;
 return {async at(tick){if(next===null)next=await gen.next();while(!next.done&&next.value.tick<=tick){const e=next.value;u+=(e.tick-t)*tempo/m.ppq;t=e.tick;tempo=e.mpq;next=await gen.next();}return u+(tick-t)*tempo/m.ppq;},async close(){await gen.return();}};
}
async function exportMidi(file,input,signal,sink,progress=()=>{},mapPoint=null){
 const c=curves(input);if(!Object.values(c).some(a=>a.length))return file;
 check(!c.speed.some(p=>p.y===0),'A zero-speed automation point has no finite MIDI export duration');
 check(sink&&typeof sink.seek==='function','Streaming MIDI export requires seekable output storage');
 const m=await layout(file,signal),owner=new Int32Array(16).fill(-1),shared=new Uint8Array(16),sensitive=new Uint8Array(16),resets=new Uint8Array(16);check(!m.smpte||!c.speed.length,'SMPTE timing ignores tempo events; speed automation cannot preserve original note ticks');let end=0,maxBend=0,sysex=false,foreignTempo=false;const ends=[];
 // Fixed state per track; at most sixteen channel owners regardless of track count.
 for(let i=0;i<m.tracks.length;i++){
  const states=Array.from({length:16},()=>new PitchState());
  for await(const e of events(file,m.tracks[i],signal)){
   end=Math.max(end,e.tick);if(e.type===47)ends[i]=e.tick;if(e.mpq&&i!==0)foreignTempo=true;
   if(e.s<240){const ch=e.s&15;if(owner[ch]<0)owner[ch]=i;else if(owner[ch]!==i)shared[ch]=1;
    if(pitchSensitive(e))sensitive[ch]=1;if(e.s>>4===11&&e.a===121)resets[ch]=1;
    if(c.pitch.length){states[ch].accept(e);maxBend=Math.max(maxBend,Math.abs(states[ch].bend));}
   }else if(e.s===240||e.s===247)sysex=true;
  }
  progress('Scanning MIDI track '+(i+1)+' / '+m.tracks.length);
 }
 check(m.smpte||!foreignTempo,'Format 1 automation requires tempo events in the first track');
 check(!(c.pitch.length||c.chorus.length||c.reverb.length)||!sysex,'SysEx may reset channel state; channel automation cannot be exported safely for this file');
 // A shared channel with inter-track state changes needs a global event ordering.
 // Refuse it rather than corrupt a bend/RPN sequence or a controller reset.
 for(let ch=0;ch<16;ch++)check(!(shared[ch]&&((sensitive[ch]&&c.pitch.length)||(resets[ch]&&(c.chorus.length||c.reverb.length)))),'Channel '+(ch+1)+' has state-changing events across multiple tracks; safe automation requires a single owning track for this channel');
 const maxCurve=c.pitch.length?Math.max(...c.pitch.map(p=>Math.abs(p.y))):0;
 const range=Math.max(2,Math.ceil((maxBend+maxCurve)*8192/8191));
 check(!c.pitch.length||range<=127,'Combined pitch automation exceeds the standard RPN bend range');
 let tick=0,us=0,mpq=m.baseTempo;for await(const e of tempos(file,m,signal)){us+=(e.tick-tick)*mpq/m.ppq;tick=e.tick;mpq=e.mpq;}
 const duration=us+(end-tick)*mpq/m.ppq;check(Number.isFinite(duration)&&duration>0,'Invalid MIDI duration');
 // Source-clock samples, independent of the exported speed. Split on tempo
 // boundaries and exact curve knots, with a bounded 20 ms sampling interval.
 async function* timeline(active){
  const points=[...new Set(active.flatMap(a=>a.map(p=>p.x*duration)))].sort((a,b)=>a-b),dynamic=active.some(a=>a.some(p=>p.y!==a[0]?.y));
  let pt=0,pu=0,tempo=m.baseTempo,nextUs=0,point=0,lastTick=-1,lastTempo=-1;
  function* sample(t,u){if(t<lastTick||(t===lastTick&&tempo===lastTempo))return;lastTick=t;lastTempo=tempo;yield {tick:t,us:u,tempo};}
  function* segment(t,u){while(Math.min(nextUs,points[point]??Infinity)<u){signal?.throwIfAborted();const at=Math.min(nextUs,points[point]??Infinity);if(at===nextUs)nextUs=dynamic?nextUs+20000:Infinity;if(at===points[point])point++;const q=clamp(Math.round(pt+(at-pu)*m.ppq/tempo),pt,t);if(q<t)yield* sample(q,pu+(q-pt)*tempo/m.ppq);}}
  for await(const e of tempos(file,m,signal)){const u=pu+(e.tick-pt)*tempo/m.ppq;yield* segment(e.tick,u);pt=e.tick;pu=u;tempo=e.mpq;yield* sample(pt,pu);}
  yield* segment(end,duration);yield* sample(end,duration);
 }
 const w=new Writer(sink,signal);await w.put(m.head);
 for(let i=0;i<m.tracks.length;i++){
  const channels=Array.from({length:16},(_,ch)=>ch).filter(ch=>owner[ch]===i);
  const tempoActive=i===0&&c.speed.length, pitchActive=channels.length&&c.pitch.length, ccActive=channels.length&&(c.chorus.length||c.reverb.length);
  const active=[...(tempoActive?[c.speed]:[]),...(pitchActive?[c.pitch]:[]),...(ccActive?[c.chorus,c.reverb]:[])].filter(a=>a.length);
  const state=Array.from({length:16},()=>new PitchState()),lastBend=new Int32Array(16).fill(-1),lastChorus=new Int32Array(16).fill(-1),lastReverb=new Int32Array(16).fill(-1);
  let lastTempo=-1,prev=0, clock=null,gen=null, mapTick=0,mapUs=0,mapTempo=m.baseTempo,mapLast=-1;
  await w.begin();
  async function emit(e){while(e.tick-prev>0xfffffff){await w.put(varlen(0xfffffff));await w.put([255,1,0]);prev+=0xfffffff;}await w.put(varlen(e.tick-prev));prev=e.tick;await w.put(e.bytes);if(e.n)await w.payload(file,e.pos,e.n);}
  async function bend(ch,t,u,force=false){const semis=state[ch].bend+value(c.pitch,clamp(u/duration,0,1));const v=Math.round(8192+semis/range*8192);check(v>=0&&v<=16383,'Combined pitch bend exceeds MIDI range');if(force||v!==lastBend[ch]){lastBend[ch]=v;await emit(wheel(ch,v,t));}}
  async function effectCC(ch,t,u,force=false){for(const [k,num,last] of [['chorus',93,lastChorus],['reverb',91,lastReverb]])if(c[k].length){const v=Math.round(value(c[k],clamp(u/duration,0,1)));if(force||v!==last[ch]){last[ch]=v;await emit(cc(ch,num,v,t));}}}
  async function sample(p){if(tempoActive){const v=Math.round(p.tempo/value(c.speed,clamp(p.us/duration,0,1)));check(v>=1&&v<=0xffffff,'Automation tempo exceeds representable range');
   if(mapPoint){mapUs+=(p.tick-mapTick)*mapTempo/m.ppq;mapTick=p.tick;mapTempo=v;if(p.tick!==mapLast){await mapPoint(p.us/1e6,mapUs/1e6);mapLast=p.tick;}}
   if(v!==lastTempo){lastTempo=v;await emit({tick:p.tick,bytes:[255,81,3,v>>16,(v>>8)&255,v&255]});}}
   for(const ch of channels){if(pitchActive)await bend(ch,p.tick,p.us);if(ccActive)await effectCC(ch,p.tick,p.us);}
  }
  try{
   if(pitchActive){for(const ch of channels){for(const e of rangeEvents(ch,range,0,0))await emit(e);await emit(cc(ch,101,127,0));await emit(cc(ch,100,127,0));}}
   if(pitchActive||ccActive)clock=clockCursor(file,m,signal);
   gen=active.length?timeline(active):null;let next=gen?await gen.next():{done:true};
   for await(const e of events(file,m.tracks[i],signal)){
    if(e.type===47)break;
    while(!next.done&&next.value.tick<=e.tick){await sample(next.value);next=await gen.next();}
    if(tempoActive&&e.mpq)continue;
    const ch=e.s&15,owns=e.s<240&&owner[ch]===i,reset=owns&&e.s>>4===11&&e.a===121;
    if(pitchActive&&owns&&state[ch].accept(e)){await bend(ch,e.tick,await clock.at(e.tick));continue;}
    if(e.s>>4===11&&((c.chorus.length&&e.a===93)||(c.reverb.length&&e.a===91)))continue;
    await emit(e);
    // Reset All Controllers is retained; reassert our owned global effects.
    if(reset&&(pitchActive||ccActive)){
     const u=await clock.at(e.tick);
     if(pitchActive){for(const q of rangeEvents(ch,range,0,e.tick))await emit(q);await emit(cc(ch,101,127,e.tick));await emit(cc(ch,100,127,e.tick));await bend(ch,e.tick,u,true);}
     if(ccActive)await effectCC(ch,e.tick,u,true);
    }
   }
   while(!next.done){await sample(next.value);next=await gen.next();}
   if(pitchActive){const t=Math.max(ends[i],prev);for(const ch of channels){const p=state[ch];for(const e of rangeEvents(ch,p.semis,p.cents,t))await emit(e);await emit(wheel(ch,p.wheel,t));for(const e of selectionEvents(ch,p,t))await emit(e);}}
   await emit({tick:Math.max(ends[i],prev),bytes:[255,47,0]});await w.finish();progress('Writing MIDI track '+(i+1)+' / '+m.tracks.length);
  }finally{await gen?.return();await clock?.close();}
 }
 await w.flush();return w.pos;
}
g.HMPMidiAutomation={specs,curves,value,exportMidi};
})(globalThis);
