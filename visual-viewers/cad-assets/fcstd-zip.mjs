// HMP bounded ZIP/ZIP64 directory and entry reader. No whole-archive read.
const MAX_DIR=32*1024*1024,MAX_ENTRIES=100000,MAX_TAIL=65557;
const utf8=new TextDecoder('utf-8',{fatal:true});
const signature=(d,p,s)=>p>=0&&p+4<=d.byteLength&&d.getUint32(p,true)===s;
const requireOk=(ok,msg)=>{if(!ok)throw Error(msg)};
function number64(d,p){const x=d.getBigUint64(p,true);requireOk(x<=BigInt(Number.MAX_SAFE_INTEGER),'ZIP offset exceeds JS safe integer');return Number(x)}
async function slice(file,start,n){requireOk(Number.isSafeInteger(start)&&Number.isSafeInteger(n)&&start>=0&&n>=0&&start+n<=file.size,'Truncated ZIP structure');return new Uint8Array(await file.slice(start,start+n).arrayBuffer())}
const data=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function nameText(b,flags){try{return utf8.decode(b)}catch{if(flags&2048)throw Error('Invalid UTF-8 ZIP file name');return new TextDecoder('latin1').decode(b)}}
function validName(n){return n.length>0&&!n.startsWith('/')&&!n.includes('\\')&&!n.includes('\0')&&!n.split('/').includes('..')}
export async function openZip(file,{signal}={}){
 signal?.throwIfAborted();const tailStart=Math.max(0,file.size-MAX_TAIL),t=await slice(file,tailStart,file.size-tailStart),d=data(t);
 let end=-1;for(let i=t.length-22;i>=0;i--)if(signature(d,i,0x06054b50)&&i+22+d.getUint16(i+20,true)===t.length){end=i;break;}requireOk(end>=0,'Missing ZIP end-of-central-directory');
 requireOk(d.getUint16(end+4,true)===0&&d.getUint16(end+6,true)===0,'Multi-disk ZIP is unsupported');
 let count=d.getUint16(end+10,true),len=d.getUint32(end+12,true),off=d.getUint32(end+16,true);const endAt=tailStart+end;
 requireOk(d.getUint16(end+8,true)===count,'Inconsistent ZIP entry count');
 if(count===65535||len===0xffffffff||off===0xffffffff){const l=data(await slice(file,endAt-20,20));requireOk(signature(l,0,0x07064b50)&&l.getUint32(4,true)===0&&l.getUint32(16,true)===1,'Invalid ZIP64 locator');const zAt=number64(l,8),z=data(await slice(file,zAt,56));requireOk(signature(z,0,0x06064b50)&&number64(z,4)>=44&&z.getUint32(16,true)===0&&z.getUint32(20,true)===0,'Invalid ZIP64 directory');count=number64(z,32);requireOk(number64(z,24)===count,'Inconsistent ZIP64 entry count');len=number64(z,40);off=number64(z,48);requireOk(off+len<=zAt,'Overlapping ZIP64 directory');}
 requireOk(count<=MAX_ENTRIES&&len<=MAX_DIR&&off+len<=endAt,'ZIP directory exceeds bounded reader limits or is invalid');
 const cd=await slice(file,off,len),c=data(cd),entries=new Map();let i=0;
 for(let k=0;k<count;k++){signal?.throwIfAborted();requireOk(i+46<=len&&signature(c,i,0x02014b50),'Invalid ZIP central header');
  const flags=c.getUint16(i+8,true),method=c.getUint16(i+10,true),crc=c.getUint32(i+16,true),nameLen=c.getUint16(i+28,true),extraLen=c.getUint16(i+30,true),commentLen=c.getUint16(i+32,true);let disk=c.getUint16(i+34,true),compressed=c.getUint32(i+20,true),size=c.getUint32(i+24,true),local=c.getUint32(i+42,true),p=i+46+nameLen,next=p+extraLen+commentLen;
  requireOk(next<=len,'Truncated central header');const name=nameText(cd.subarray(i+46,p),flags);
  if(compressed===0xffffffff||size===0xffffffff||local===0xffffffff||disk===65535){let found=false;const xend=p+extraLen;while(p+4<=xend){const id=c.getUint16(p,true),n=c.getUint16(p+2,true);p+=4;requireOk(p+n<=xend,'Truncated ZIP extra');if(id===1){const ex=data(cd.subarray(p,p+n));let q=0;const take=()=>{requireOk(q+8<=ex.byteLength,'Truncated ZIP64 extra');const x=number64(ex,q);q+=8;return x};if(size===0xffffffff)size=take();if(compressed===0xffffffff)compressed=take();if(local===0xffffffff)local=take();if(disk===65535){requireOk(q+4<=ex.byteLength,'Truncated ZIP64 disk');disk=ex.getUint32(q,true);}found=true;break;}p+=n;}requireOk(found,'Missing ZIP64 extra');}
  requireOk(validName(name)&&!entries.has(name)&&disk===0&&local<off,'Unsafe or duplicate ZIP entry');entries.set(name,{name,flags,method,crc,compressed,size,local});i=next;
 }
 requireOk(i===len,'Unexpected trailing central directory records');return {file,entries,directoryOffset:off};
}
const table=Uint32Array.from({length:256},(_,k)=>{for(let j=0;j<8;j++)k=(k&1)?0xedb88320^(k>>>1):k>>>1;return k>>>0});
export async function readZipEntry(zip,name,{maxBytes=64*1024*1024,signal}={}){
 signal?.throwIfAborted();const e=zip.entries.get(name);requireOk(e,'Missing ZIP entry: '+name);requireOk(!(e.flags&1)&&[0,8].includes(e.method),'Unsupported encrypted or compressed ZIP entry: '+name);requireOk(e.size<=maxBytes,'Expanded ZIP entry exceeds current input budget: '+name);
 const h=data(await slice(zip.file,e.local,30));requireOk(signature(h,0,0x04034b50)&&h.getUint16(8,true)===e.method&&h.getUint16(6,true)===e.flags,'Invalid local ZIP header');const nl=h.getUint16(26,true),el=h.getUint16(28,true),begin=e.local+30+nl+el;
 requireOk(nameText(await slice(zip.file,e.local+30,nl),e.flags)===e.name&&begin+e.compressed<=zip.directoryOffset,'Invalid ZIP entry data range');
 if(e.method===0)requireOk(e.compressed===e.size,'Invalid stored ZIP sizes');
 let stream=zip.file.slice(begin,begin+e.compressed).stream();if(e.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
 const reader=stream.getReader(),output=new Uint8Array(e.size);let pos=0,crc=0xffffffff;
 try{while(true){signal?.throwIfAborted();const {done,value}=await reader.read();if(done)break;requireOk(pos+value.length<=e.size,'ZIP expanded data exceeds advertised size');output.set(value,pos);pos+=value.length;for(const b of value)crc=table[(crc^b)&255]^(crc>>>8);}requireOk(pos===e.size&&((crc^0xffffffff)>>>0)===e.crc,'ZIP entry length or CRC mismatch: '+name);return output;}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

// MF3VIEW: streamed entry reader (bounded chunks, no whole-entry buffer). Size is checked; CRC is not (callers parse and validate the content).
export async function streamZipEntry(zip,name,{signal}={}){
 const e=zip.entries.get(name);requireOk(e,'Missing ZIP entry: '+name);requireOk(!(e.flags&1)&&[0,8].includes(e.method),'Unsupported encrypted or compressed ZIP entry: '+name);
 const h=data(await slice(zip.file,e.local,30));requireOk(signature(h,0,0x04034b50)&&h.getUint16(8,true)===e.method,'Invalid local ZIP header');
 const begin=e.local+30+h.getUint16(26,true)+h.getUint16(28,true);requireOk(begin+e.compressed<=zip.directoryOffset,'Invalid ZIP entry data range');
 if(e.method===0)requireOk(e.compressed===e.size,'Invalid stored ZIP sizes');
 let src=zip.file.slice(begin,begin+e.compressed).stream();if(e.method===8)src=src.pipeThrough(new DecompressionStream('deflate-raw'));
 const reader=src.getReader();let pos=0;
 return new ReadableStream({async pull(ctrl){try{signal?.throwIfAborted();const {done,value}=await reader.read();if(done){requireOk(pos===e.size,'ZIP entry length mismatch: '+name);ctrl.close();return;}pos+=value.length;requireOk(pos<=e.size,'ZIP expanded data exceeds advertised size');ctrl.enqueue(value);}catch(err){ctrl.error(err);reader.cancel().catch(()=>{});}},cancel(){reader.cancel().catch(()=>{});}},{highWaterMark:0});
}
