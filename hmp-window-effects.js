/* v120's original stereo FFT worklet and media effects graph. */
(function(g){'use strict';
const loaded=new WeakMap();
class Effects{
 static async open(ctx,dest,channels,api){
  const x=new Effects(ctx,dest,channels,api);
  try{if(ctx.audioWorklet){let ready=loaded.get(ctx);if(!ready){ready=ctx.audioWorklet.addModule(api.workletURL||'./hmp-segment-fx-worklet.js');loaded.set(ctx,ready);}await ready;
   // Split into stereo pairs so extra channels are never dropped by stereo worklet.
   x.split=ctx.createChannelSplitter(channels);x.merge=ctx.createChannelMerger(channels);x.nodes=[];
   for(let i=0;i<channels;i+=2){const pair=ctx.createChannelMerger(2),unpair=ctx.createChannelSplitter(2),node=new AudioWorkletNode(ctx,'hmp-segment-fx',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit'});
    x.split.connect(pair,i,0);x.split.connect(pair,Math.min(i+1,channels-1),1);pair.connect(node);node.connect(unpair);unpair.connect(x.merge,0,i);if(i+1<channels)unpair.connect(x.merge,1,i+1);x.nodes.push({pair,node,unpair});
   }x.merge.connect(x.output);
  }}catch(e){x.close();throw e;}return x;
 }
 constructor(ctx,dest,channels,api){Object.assign(this,{ctx,channels,api,nodes:[],via:false});
  this.input=ctx.createGain();this.input.channelCount=channels;this.input.channelCountMode='explicit';this.input.channelInterpretation='discrete';
  // Original balance/chorus/reverb graph is stereo. Preserve >2 channels rather than force downmix.
  this.route=channels===2&&api.createMediaEffects?api.createMediaEffects(ctx,dest):null;
  this.output=this.route?.input||dest;this.input.connect(this.output);
 }
 update(p){
  const points=p.mediaEQ||[],noise=Math.max(0,Math.min(1,(p.mediaNoise||0)/100)),eqOn=points.some(x=>Math.abs(x.db)>1e-8),active=eqOn||noise>0;
  if(active&&!this.nodes.length)throw Error('AudioWorklet unavailable; EQ/noise disabled');
  const eq=eqOn?this.api.eqBins(points,2048,this.ctx.sampleRate):null;
  for(const {node} of this.nodes)node.port.postMessage({amount:noise,eq,active,...(active!==this.via?{reset:true}:{})});
  if(active!==this.via){this.input.disconnect();this.input.connect(active?this.split:this.output);this.via=active;}
  this.route?.set(p.mediaBalance||0);this.route?.setEffects(p.mediaChorus||0,p.mediaReverb||0);
  this.route?.setCompressor(!!p.mediaCompressor,p.compressorThreshold??-24,p.compressorRatio??4);
 }
 close(){try{this.input.disconnect();this.split?.disconnect();this.merge?.disconnect();for(const {node,pair,unpair} of this.nodes){node.disconnect();pair.disconnect();unpair.disconnect();}this.route?.close();}catch{}}
}
g.HMPWindowEffects=Effects;
})(globalThis);
