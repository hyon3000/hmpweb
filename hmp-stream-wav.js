/* PCM16 RIFF/RF64 writer. The sink is seekable; the caller owns commit/abort. */
(function(g){'use strict';
function header(frames,rate,channels){
 if(!Number.isSafeInteger(frames)||frames<1||!Number.isInteger(rate)||rate<1||![1,2].includes(channels)||rate*channels*2>0xffffffff)throw Error('Invalid WAV geometry');
 const data=frames*channels*2,rf64=data+36>0xffffffff,n=rf64?80:44;
 if(!Number.isSafeInteger(data+n))throw Error('WAV length exceeds exact file offset range');
 const b=new Uint8Array(n),d=new DataView(b.buffer),str=(p,s)=>{for(let i=0;i<s.length;i++)b[p+i]=s.charCodeAt(i)},u32=(p,v)=>d.setUint32(p,v,true),u16=(p,v)=>d.setUint16(p,v,true);
 str(0,rf64?'RF64':'RIFF');u32(4,rf64?0xffffffff:data+36);str(8,'WAVE');let p=12;
 if(rf64){str(p,'ds64');u32(p+4,28);d.setBigUint64(p+8,BigInt(data+n-8),true);d.setBigUint64(p+16,BigInt(data),true);d.setBigUint64(p+24,BigInt(frames),true);u32(p+32,0);p+=36;}
 str(p,'fmt ');u32(p+4,16);u16(p+8,1);u16(p+10,channels);u32(p+12,rate);u32(p+16,rate*channels*2);u16(p+20,channels*2);u16(p+22,16);str(p+24,'data');u32(p+28,rf64?0xffffffff:data);return b;
}
async function write({frames,rate,channels,pull,sink,signal,gain=1,limit=null,reverse=false,check=()=>{},progress=()=>{}}){
 if(!Number.isFinite(gain))throw Error('Invalid WAV gain');
 const h=header(frames,rate,channels),verify=()=>{signal?.throwIfAborted();check()};verify();await sink.write(h);
 // Reuse at most one 64 KiB output buffer. Synthesis maintains its own DSP state.
 const bytes=new Uint8Array(16384*channels*2),view=new DataView(bytes.buffer);
 for(let done=0;done<frames;){verify();const n=Math.min(16384,frames-done),pcm=await pull(n);verify();if(!pcm||pcm.length!==n*channels)throw Error('Incomplete PCM render chunk');
  for(let i=0;i<n;i++)for(let c=0;c<channels;c++){let v=pcm[i*channels+c]*gain;if(!Number.isFinite(v))throw Error('Non-finite PCM sample');if(limit)v=limit(v);v=Math.max(-1,Math.min(1,v));view.setInt16(((reverse?n-i-1:i)*channels+c)*2,Math.max(-32768,Math.min(32767,Math.round(v*32768))),true);}
  if(reverse){if(typeof sink.seek!=='function')throw Error('Reverse WAV requires seekable output');await sink.seek(h.length+(frames-done-n)*channels*2);}
  await sink.write(bytes.subarray(0,n*channels*2));done+=n;verify();progress(done,frames);
 }
 return h.length+frames*channels*2;
}
g.HMPStreamWav={header,write};
})(globalThis);
