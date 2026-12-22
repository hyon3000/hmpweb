/* promotion safety: a page that does not list hmp-wav-header.js yet (older index.html) still gets it while the parser is running */
if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpWavHeader)document.write('<script src="hmp-wav-header.js?v=5a8dee67"><\/script>');
/* PCM16 RIFF/RF64 writer. The sink is seekable; the caller owns commit/abort. */
(function(g){'use strict';
function header(frames,rate,channels){
 if(!Number.isSafeInteger(frames)||frames<1||!Number.isInteger(rate)||rate<1||![1,2].includes(channels)||rate*channels*2>0xffffffff)throw Error('Invalid WAV geometry');
 const data=frames*channels*2,rf64=data+36>0xffffffff,n=rf64?80:44;
 if(!Number.isSafeInteger(data+n))throw Error('WAV length exceeds exact file offset range');
 return g.HmpWavHeader.make({frames,rate,channels,rf64});   // the one header writer: hmp-wav-header.js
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
