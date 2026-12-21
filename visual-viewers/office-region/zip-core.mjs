// The ONE ZIP central-directory parser (ZIP64-aware) shared by the streaming reader (xlsx-region.mjs openZip) and the
// patching writer (doc-edit-zip.mjs). Only bounded range reads; nothing here reads the members themselves.
import {findEocd} from './zip-build.mjs?v=221';
const LIMIT=1024*1024;
export const check=(x,msg)=>{if(!x)throw new Error(msg)};
const u16=(b,o)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint16(o,true);
const u32=(b,o)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(o,true);
function u64(b,o){const n=new DataView(b.buffer,b.byteOffset,b.byteLength).getBigUint64(o,true);check(n<=BigInt(Number.MAX_SAFE_INTEGER),'ZIP offset too large');return Number(n)}
// Bounded range read (at most 1 MiB).
export async function readZipRange(file,offset,len,signal){
  signal?.throwIfAborted();check(Number.isSafeInteger(offset)&&Number.isSafeInteger(len)&&offset>=0&&len>=0&&len<=LIMIT&&offset+len<=file.size,'ZIP read bounds');
  const b=new Uint8Array(await file.slice(offset,offset+len).arrayBuffer());signal?.throwIfAborted();return b;
}
// {off,size,count} of the central directory, from the classic EOCD or the ZIP64 EOCD record + locator.
export async function locateCentral(file,signal){
  check(file.size>=22,'Invalid ZIP');
  const at=Math.max(0,file.size-65557),tail=await readZipRange(file,at,file.size-at,signal);
  const i=findEocd(tail);
  check(i>=0,'ZIP EOCD missing');
  check(u16(tail,i+4)===0&&u16(tail,i+6)===0,'Multi-disk ZIP unsupported');
  let size=u32(tail,i+12),off=u32(tail,i+16),count=u16(tail,i+10);
  const loc=at+i>=20&&(size===0xffffffff||off===0xffffffff||count===65535)?await readZipRange(file,at+i-20,20,signal):null;
  if(loc&&(u32(loc,0)===0x07064b50||size===0xffffffff||off===0xffffffff)){
    check(u32(loc,0)===0x07064b50&&u32(loc,4)===0&&u32(loc,16)===1,'Invalid ZIP64 locator');
    const e=await readZipRange(file,u64(loc,8),56,signal);check(u32(e,0)===0x06064b50&&u32(e,16)===0&&u32(e,20)===0,'Invalid ZIP64 EOCD');
    count=u64(e,32);size=u64(e,40);off=u64(e,48);
  }
  check(Number.isSafeInteger(off+size)&&off+size<=file.size,'Invalid central directory');
  return {off,size,count};
}
// Sizes and local-header offset of one central record. h = its 46 fixed bytes, b = name + extra field, n = name length.
// 0xffffffff fields are taken from the ZIP64 extra (type 1) in the APPNOTE order usize, csize, offset.
export function centralFields(h,b,n){
  check(u16(h,34)===0,'Multi-disk entry unsupported');
  let usize=u32(h,24),csize=u32(h,20),local=u32(h,42);
  if([usize,csize,local].includes(0xffffffff)){
    let j=n;for(;j+4<=b.length;){const type=u16(b,j),len=u16(b,j+2);j+=4;check(j+len<=b.length,'Invalid ZIP extra');if(type===1){let p=j;const get=()=>{check(p+8<=j+len,'Invalid ZIP64 extra');const v=u64(b,p);p+=8;return v};if(usize===0xffffffff)usize=get();if(csize===0xffffffff)csize=get();if(local===0xffffffff)local=get();break}j+=len}
    check(![usize,csize,local].includes(0xffffffff),'Missing or ambiguous ZIP64 field');
  }
  return {usize,csize,local};
}
// The whole central directory as raw bytes plus one row per member, for writers that patch a package and copy the rest
// byte-for-byte: {entries:[{name,flags,method,crc,csize,usize,lho,cdPos,cdLen}], cd, cdOffset, count}.
export async function readCentralDirectory(file,signal){
  const {off,size,count}=await locateCentral(file,signal);
  signal?.throwIfAborted();
  const cd=new Uint8Array(await file.slice(off,off+size).arrayBuffer());
  check(cd.length===size,'Truncated central directory');
  const dec=new TextDecoder('utf-8'),entries=[];
  for(let p=0,k=0;k<count;k++){
    check(p+46<=cd.length&&u32(cd,p)===0x02014b50,'Invalid central directory entry');
    const n=u16(cd,p+28),x=u16(cd,p+30),c=u16(cd,p+32),len=46+n+x+c;
    check(p+len<=cd.length,'Truncated central directory');
    const f=centralFields(cd.subarray(p,p+46),cd.subarray(p+46,p+46+n+x),n);
    entries.push({name:dec.decode(cd.subarray(p+46,p+46+n)),flags:u16(cd,p+8),method:u16(cd,p+10),crc:u32(cd,p+16),csize:f.csize,usize:f.usize,lho:f.local,cdPos:p,cdLen:len});
    p+=len;
  }
  return {entries,cd,cdOffset:off,count};
}
