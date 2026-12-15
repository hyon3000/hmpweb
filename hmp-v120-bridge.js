/* HMP v120 integration helper. Call in main script load(file), before legacy audio/video branches.
   Existing MIDI/SF2 paths are untouched. */
(function(g){'use strict';
let active=null,epoch=0;
async function detach(){
 ++epoch;const a=active;active=null;if(!a)return;
 a.analysis.close();a.ai?.cancel();a.video?.close();a.effects?.close();
 for(const [k,d] of a.original){if(d)Object.defineProperty(a.player,k,d);else delete a.player[k];}
 a.player.playing=false;a.player.pos=a.engine.time;a.player.segmentedMedia=null;
 await a.engine.close();
}
async function attach({player,file,ctx=player.synth.ctx,videoElement=null,core,ramBytes=128*1024**2,diskBytes=2*1024**3,bits=32,onState=()=>{},destination=player.synth.master||ctx.destination,autoBackground=false,modelAPI=null,effectAPI=null,parallelOptions={},reuseVideo=false,initialTime=null}){
 await detach();const token=++epoch;
 const channels=Math.max(1,Math.min(32,ctx.destination.channelCount||2));
 const source=await HMPSegmentSource.open(file,{rate:ctx.sampleRate,channels,bits,core,...parallelOptions});
 if(token!==epoch){source.close();throw new DOMException('Cancelled','AbortError');}
 player.pause();player.load({duration:source.duration,notes:[],events:[],tracks:channels});
 let ended=false,engine,effects=null;
 if(effectAPI){try{effects=await HMPWindowEffects.open(ctx,destination,channels,effectAPI);effects.update(player);}catch(e){source.close();effects?.close();throw e;}}
 engine=await HMPWindowEngine.Engine.open(source,ctx,{ramBytes,diskBytes,diskWindowOnly:!!source.video,destination:effects?.input||destination,stretch:g.HMPMediaStretch,onState:s=>{
  if(token!==epoch)return;
  player.playing=s.playing;player.pos=s.time;onState(s);
  if(s.ended&&!ended){ended=true;queueMicrotask(()=>{if(active?.engine===engine)player.onended?.();});}
 }});
 if(token!==epoch){effects?.close();await engine.close();throw new DOMException('Cancelled','AbortError');}
 // Set direction and position before attaching the picture clock, so it never
 // seeks to the default start/end during a same-file handoff.
 try{await engine.setPlayback(player.signedSpeed??player.speed??1,player.pitch||0);if(initialTime!==null)await engine.seek(initialTime);if(token!==epoch)throw new DOMException('Cancelled','AbortError');}
 catch(e){effects?.close();await engine.close();throw e;}
 const analysis=new HMPWindowAnalysis.Analysis(engine),video=source.video&&videoElement?new HMPVideoSync(videoElement,engine,file,{core,...parallelOptions,reuseVideo,onError:e=>onState({...engine.state(),videoError:e.message})}):null;
 const ai=modelAPI?new HMPWindowAI.WindowAI(engine,modelAPI):null;
 const original=new Map(),replace=(k,d)=>{original.set(k,Object.getOwnPropertyDescriptor(player,k));Object.defineProperty(player,k,{configurable:true,...d});};
 replace('time',{get:()=>engine.time});
 replace('play',{value:async()=>{ended=false;if(engine.atEnd)await engine.seek(engine.speed<0?engine.duration:0);return engine.play();},writable:true});
 replace('pause',{value:()=>engine.pause(),writable:true});
 replace('seek',{value:t=>{ended=false;analysis.cancel();ai?.cancel();return engine.seek(t);},writable:true});
 replace('schedule',{value:()=>{},writable:true});
 replace('setSpeed',{value:s=>{return engine.setPlayback(s,engine.pitch).then(()=>{player.speed=Math.abs(s)||1;});},writable:true});
 replace('setPitch',{value:p=>{player.pitch=p;return engine.setPlayback(engine.speed,p);},writable:true});
 if(effects){for(const k of ['setMediaBalance','setMediaEffects','setMediaNoise','setMediaEQ','setCompressor']){
  const prior=player[k];if(typeof prior!=='function')continue;
  replace(k,{value:(...args)=>{const r=prior.apply(player,args);effects.update(player);return r;},writable:true});
 }}
 player.segmentedMedia={engine,analysis,source,video,ai,effects};active={player,engine,analysis,video,ai,effects,original};
 if(video)videoElement.hidden=false;
 // Video playback prepares audio near the playhead only. Full-file background
 // decoding would traverse even a paused multi-gigabyte video and fill the disk cache.
 if(autoBackground&&!source.video)engine.startBackground();
 return player.segmentedMedia;
}
g.HMPV120SegmentBridge={attach,detach,get active(){return active?.player.segmentedMedia||null;}};
})(globalThis);
