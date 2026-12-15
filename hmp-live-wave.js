/* Bounded live PCM history: absolute sample coordinates, no duration-sized allocation. */
(function(g){'use strict';
class LiveWave {
 constructor(rate,channels,budget=4*1048576){
  if(!Number.isInteger(rate)||rate<1||!Number.isInteger(channels)||channels<1||channels>256)throw Error('Invalid live PCM geometry');
  this.rate=this.decodeRate=rate;this.channels=channels;this.capacity=Math.max(1,Math.floor(budget/(4*channels)));this.planes=Array.from({length:channels},()=>new Float32Array(this.capacity));this.frames=0;
 }
 get duration(){return this.frames/this.rate;}
 get firstFrame(){return Math.max(0,this.frames-this.capacity);}
 append(planes,first){
  const n=planes[0]?.length;if(first!==this.frames||planes.length!==this.channels||!Number.isSafeInteger(n)||planes.some(p=>p.length!==n)||!Number.isSafeInteger(first+n))throw Error('Discontinuous live PCM');
  let i=Math.max(0,n-this.capacity);while(i<n){const off=(first+i)%this.capacity,k=Math.min(n-i,this.capacity-off);for(let c=0;c<this.channels;c++)this.planes[c].set(planes[c].subarray(i,i+k),off);i+=k;}this.frames+=n;
 }
 async decode(first,n){
  if(!Number.isSafeInteger(first)||!Number.isInteger(n)||n<0||first<this.firstFrame||first+n>this.frames||n*4*this.channels>1048576)throw Error('Live PCM range expired or not recorded yet');
  const out=Array.from({length:this.channels},()=>new Float32Array(n));let i=0;while(i<n){const off=(first+i)%this.capacity,k=Math.min(n-i,this.capacity-off);for(let c=0;c<this.channels;c++)out[c].set(this.planes[c].subarray(off,off+k),i);i+=k;}return out;
 }
}
g.HMPLiveWave=LiveWave;
})(globalThis);
