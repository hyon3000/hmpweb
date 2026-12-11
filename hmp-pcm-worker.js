importScripts('./hmp-paged-pcm.js');
let file,meta,readAhead=true;
self.onmessage=async({data:m})=>{try{
 if(m.op==='open'){file=m.file;readAhead=m.readAhead!==false;meta=await HMPPagedPCM.open(file);self.postMessage({id:m.id,result:meta});}
 else if(m.op==='decode'){const a=await HMPPagedPCM.decode(file,meta,m.start,m.count,m.rate,m.channels,m.bits,undefined,readAhead);self.postMessage({id:m.id,result:a},a.map(x=>x.buffer));}
 else throw Error('Unknown command');
}catch(e){self.postMessage({id:m.id,error:String(e?.message||e)});}};
