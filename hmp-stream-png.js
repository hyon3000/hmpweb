if(typeof document!=='undefined'&&document.readyState==='loading'&&!globalThis.HmpCrc32)document.write('<script src="hmp-crc32.js?v=8886fe34"><\/script>');
/* Streaming RGBA PNG encoder: bounded IDAT blocks and source-row fragments. */
(function(g){'use strict';
const N=65536;
function chunk(name,data){const out=new Uint8Array(data.length+12),d=new DataView(out.buffer);d.setUint32(0,data.length);for(let i=0;i<4;i++)out[4+i]=name.charCodeAt(i);out.set(data,8);d.setUint32(8+data.length,(g.HmpCrc32.update(0xffffffff,out.subarray(4,8+data.length))^0xffffffff)>>>0);return out;}
async function encode(width,height,read,write,signal,progress=()=>{}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>0x7fffffff||height>0x7fffffff)throw Error('PNG dimensions exceed standard limits');
 const emit=async a=>{signal?.throwIfAborted();await write(a)};
 await emit(Uint8Array.of(137,80,78,71,13,10,26,10));const h=new Uint8Array(13),d=new DataView(h.buffer);d.setUint32(0,width);d.setUint32(4,height);h[8]=8;h[9]=6;await emit(chunk('IHDR',h));await emit(chunk('sRGB',Uint8Array.of(0)));
 const cs=new CompressionStream('deflate'),writer=cs.writable.getWriter(),reader=cs.readable.getReader();
 const abort=()=>{void writer.abort(signal.reason).catch(()=>{});void reader.cancel(signal.reason).catch(()=>{})};signal?.addEventListener('abort',abort,{once:true});
 const pump=(async()=>{try{while(true){const {done,value}=await reader.read();if(done)break;for(let p=0;p<value.length;p+=N)await emit(chunk('IDAT',value.subarray(p,p+N)));}}catch(e){void writer.abort(e).catch(()=>{});throw e}})();pump.catch(()=>{});
 try{for(let y=0;y<height;y++){signal?.throwIfAborted();await writer.write(Uint8Array.of(0));for(let x=0;x<width;x+=16384){const n=Math.min(16384,width-x),a=await read(x,y,n);signal?.throwIfAborted();if(a.length!==n*4)throw Error('Invalid raster fragment');await writer.write(a);}if(y%64===0)progress(y,height);}await writer.close();await pump;await emit(chunk('IEND',new Uint8Array()));progress(height,height);}catch(e){void writer.abort(e).catch(()=>{});void reader.cancel(e).catch(()=>{});await pump.catch(()=>{});throw e;}finally{signal?.removeEventListener('abort',abort);writer.releaseLock();reader.releaseLock();}
}
g.HMPStreamPNG={encode};})(globalThis);
