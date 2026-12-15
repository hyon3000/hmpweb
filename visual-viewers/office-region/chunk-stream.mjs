export function boundedIteratorStream(iter,{chunkSize=4096,signal}={}){
 let tail=null,pos=0,done=false;return new ReadableStream({async pull(c){try{signal?.throwIfAborted();while(!tail||pos===tail.length){const n=await iter.next();if(n.done){done=true;c.close();return;}tail=n.value;pos=0;}const n=Math.min(chunkSize,tail.length-pos),b=tail.subarray(pos,pos+n);pos+=n;c.enqueue(b);}catch(e){c.error(e);}},async cancel(){if(!done)await iter.return?.();}},{highWaterMark:0});
}
