// HWP 5 BodyText/SectionN paragraph preview using shared bounded CFB reader.
import {openCfb} from './cfb-range.mjs';
const check=(v,m)=>{if(!v)throw new Error(m)};
const u32=(b,p)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(p,true);
export async function openHwpRegion(file,signal){
 const {root,lookup,bytes}=await openCfb(file,signal);
 const header=await lookup(root,'FileHeader');check(header?.size>=40&&header.size<=4096,'HWP header');const hb=new Uint8Array(header.size);let offset=0;for await(const b of bytes(header)){hb.set(b,offset);offset+=b.length}check(new TextDecoder().decode(hb.subarray(0,17))==='HWP Document File','HWP 5 only');const flags=u32(hb,36);check(!(flags&((1<<1)|(1<<2)|(1<<4)|(1<<8)|(1<<10))),'Protected HWP');const body=await lookup(root,'BodyText');check(body?.type===1,'HWP body missing');
 return {async section(index){const e=await lookup(body,`Section${index-1}`);check(e?.type===2,'HWP section missing');const it=bytes(e);let stream=new ReadableStream({async pull(c){try{const v=await it.next();v.done?c.close():c.enqueue(v.value)}catch(e){c.error(e)}},async cancel(){await it.return()}});if(flags&1)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));return stream}};
}
export async function readHwpRegion(file,section,first,last,{signal,session}={}){
 check([section,first,last].every(Number.isSafeInteger)&&section>=1&&first>=1&&last>=first&&last-first<128,'HWP range');
 const cfb=session??await openHwpRegion(file,signal),reader=(await cfb.section(section)).getReader();let chunk=new Uint8Array(),p=0,index=0,chars=0,paragraphs=[],current=null;
 async function take(n,collect=false,allowEof=false){const out=collect?new Uint8Array(n):null;let done=0;while(done<n){signal?.throwIfAborted();if(p===chunk.length){const r=await reader.read();if(r.done){if(allowEof&&!done)return null;throw new Error('HWP truncated record')}chunk=r.value;p=0;continue}const k=Math.min(n-done,chunk.length-p);if(out)out.set(chunk.subarray(p,p+k),done);done+=k;p+=k}return out}
 function text(b){let s='';for(let i=0;i+1<b.length;i+=2){const c=b[i]|b[i+1]<<8;if(c===9)s+='\t';else if(c===10||c===13)s+='\n';else if(c===24)s+='-';else if(c===30||c===31)s+=' ';else if(c>=32)s+=String.fromCharCode(c);if(c>=1&&c<=23){// HWP inline/extended controls occupy 8 UTF-16 code units; simple controls do not.
    if([1,2,3,4,5,6,7,8,9,11,12,14,15,16,17,18,19,20,21,22,23].includes(c))i+=14;
   }}return s}
 try{while(true){const h=await take(4,true,true);if(!h)break;const v=u32(h,0),tag=v&1023;let size=v>>>20;if(size===4095)size=u32(await take(4,true),0);
  if(tag===66){if(current){paragraphs.push(current);current=null}if(++index>last)break;if(index>=first)current={number:index,text:''}}
  if(tag===67&&current){const n=Math.min(size,Math.max(0,2*(262144-chars)));const b=await take(n,true);const s=text(b);current.text+=s;chars+=s.length;if(n<size){current.text+='…';break}}else await take(size);
 }if(current)paragraphs.push(current);return {section,first,last,paragraphs,complete:false}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
