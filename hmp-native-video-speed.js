/* Native media clock is authoritative: rate changes must not seek or restart. */
(function(g){'use strict';
function setRate(v,s){if(!Number.isFinite(s)||s<=0)throw Error('Native video rate must be positive');if(Math.abs(v.playbackRate-s)>1e-5)v.playbackRate=s;if(Math.abs(v.defaultPlaybackRate-s)>1e-5)v.defaultPlaybackRate=s;}
// HTMLMediaElement does not implement negative playbackRate in Chromium.
// For verified silent files, seek the native decoder on a monotonic source clock.
// Keep at most one seek in flight; the clock never depends on decoder throughput.
class ReverseClock {
 constructor(video,position,magnitude,now=()=>performance.now()){
  if(!Number.isFinite(magnitude)||magnitude<=0)throw Error('Invalid reverse video speed');
  this.video=video;this.now=now;this.position=Math.max(0,Math.min(video.duration,position));this.magnitude=magnitude;this.start=now();this.lastSeek=-Infinity;
 }
 get time(){return Math.max(0,this.position-Math.max(0,this.now()-this.start)*this.magnitude/1000);}
 tick(){const v=this.video,t=this.time,now=this.now();
  if(!v.seeking&&v.readyState>=1&&now-this.lastSeek>=12&&Math.abs(v.currentTime-t)>.001){this.lastSeek=now;v.currentTime=t;}
  return t===0&&!v.seeking&&v.currentTime<=.001;
 }
}
// Bounded ISO BMFF inspection. Return true only for a complete moov containing
// a video handler and no audio/unknown tracks. Unknown formats use normal audio routing.
async function silentMP4(file,signal){
 if(!/\.(mp4|m4v|mov)$/i.test(file.name||''))return false;
 let count=0;
 async function read(p,n){signal?.throwIfAborted();const a=await file.slice(p,p+n).arrayBuffer();signal?.throwIfAborted();if(a.byteLength!==n)throw Error('Short MP4 box');return new DataView(a);}
 async function* boxes(start,end){for(let p=start;p<end;){if(++count>16384||end-p<8)throw Error('Invalid MP4 box');const a=await read(p,8);let n=a.getUint32(0),head=8;const type=String.fromCharCode(...new Uint8Array(a.buffer,4,4));if(n===1){const v=await read(p+8,8),big=v.getBigUint64(0);if(big>BigInt(Number.MAX_SAFE_INTEGER))throw Error('MP4 offset overflow');n=Number(big);head=16;}if(!n)n=end-p;if(n<head||n>end-p)throw Error('Invalid MP4 box size');yield {type,start:p+head,end:p+n};p+=n;}}
 try{let video=false,moov=0;for await(const box of boxes(0,file.size)){if(box.type!=='moov')continue;if(++moov>1)return false;for await(const tr of boxes(box.start,box.end)){if(tr.type!=='trak')continue;let handler=null;for await(const md of boxes(tr.start,tr.end)){if(md.type!=='mdia')continue;for await(const hd of boxes(md.start,md.end)){if(hd.type!=='hdlr')continue;if(handler||hd.end-hd.start<12)return false;const v=await read(hd.start+8,4);handler=String.fromCharCode(...new Uint8Array(v.buffer));}}if(handler==='soun'||!handler)return false;if(handler==='vide')video=true;else if(!['text','sbtl','subt','clcp','meta','tmcd'].includes(handler))return false;}}return moov===1&&video;}catch(e){if(signal?.aborted)throw e;return false;}
}
g.HMPNativeVideoSpeed={setRate,silentMP4,ReverseClock};
})(globalThis);
