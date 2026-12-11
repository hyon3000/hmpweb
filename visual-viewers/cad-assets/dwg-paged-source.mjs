// HMP experimental out-of-core DWG container reader (R2004/2010/2013/2018).
// Format reference: https://fileformats.org/3d/cad/dwg/structure/
// This is NOT a complete DWG entity decoder. No whole-file allocation.
// All offsets are safe JS integers (up to 2^53-1). Only the format mask uses uint32.
export const BLOCK=65536, MAX_PAGE=8*1024*1024;
const dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const u32=(b,o=0)=>dv(b).getUint32(o,true);
const i32=(b,o=0)=>dv(b).getInt32(o,true);
const u64=(b,o=0)=>{const n=Number(dv(b).getBigUint64(o,true));if(!Number.isSafeInteger(n))throw Error('DWG offset exceeds exact integer range');return n;};
function check(ok,msg){if(!ok)throw Error(msg);}
export function range(src,at,n){check(Number.isSafeInteger(at)&&Number.isSafeInteger(n)&&at>=0&&n>=0&&n<=MAX_PAGE&&at+n<=src.size,'Invalid DWG read range');const b=src.read(at,n);check(b.length===n,'Short DWG read');return b;}
class Cursor{
 constructor(src,start,len){this.src=src;this.start=start;this.len=len;this.pos=0;this.buf=new Uint8Array(0);this.base=0;}
 byte(){check(this.pos<this.len,'Truncated DWG compressed stream');if(this.pos>=this.base+this.buf.length){this.base=this.pos;this.buf=range(this.src,this.start+this.pos,Math.min(BLOCK,this.len-this.pos));}return this.buf[this.pos++-this.base];}
}
// Streaming LZ77: 64 KiB history + 64 KiB output, regardless of section size.
export function decompress(src,start,length,expected,emit,{pad=false}={}){
 const c=new Cursor(src,start,length),hist=new Uint8Array(BLOCK),buf=new Uint8Array(BLOCK);let pos=0,used=0;
 function put(x){check(pos<expected,'DWG decompression overflow');hist[pos%BLOCK]=x;buf[used++]=x;pos++;if(used===BLOCK){emit(buf,pos-used);used=0;}}
 function count(op,mask,add){let n=op&mask;if(!n){let b;while(!(b=c.byte())){n+=255;check(n<=expected,'DWG length overflow');}n+=mask+b;}return n+add;}
 function literals(n){check(n<=expected-pos&&n<=length-c.pos,'Invalid literal run');for(let j=0;j<n;j++)put(c.byte());}
 if(!expected)return 0;
 let op=c.byte();
 if(op<16){literals(count(op,15,3));if(pos<expected)op=c.byte();}
 while(pos<expected&&op!==17){
  let n,dist,lit;
  if(op>=64){n=(op>>4)-1;dist=1+((op>>2)&3)+4*c.byte();lit=op&3;}
  else if(op>=16){const long=op<32;n=count(op,long?7:31,2);const a=c.byte(),b=c.byte();dist=(a>>2)+64*b+(long?16384+((op&8)<<11):1);lit=a&3;}
  else throw Error('Unexpected DWG LZ opcode');
  check(dist>0&&dist<=Math.min(pos,BLOCK)&&n<=expected-pos,'Invalid DWG LZ backreference');
  for(let j=0;j<n;j++)put(hist[(pos-dist)%BLOCK]);
  if(pos===expected)break;
  if(!lit){op=c.byte();if(op<16)lit=count(op,15,3);}
  if(lit){literals(lit);if(pos<expected)op=c.byte();}
 }
 const decoded=pos;
 if(pad){while(pos<expected)put(0);}
 else check(pos===expected,'Incomplete DWG decompression');
 if(used)emit(buf.subarray(0,used),pos-used);
 return decoded;
}
function systemMap(src,at,magic,scratch){
 const h=range(src,at,20);check(u32(h)===magic,'Invalid DWG system page');
 const size=u32(h,4),compressed=u32(h,8);check(u32(h,12)===2&&at+20+compressed<=src.size,'Invalid DWG system page length');
 scratch.truncate(0);decompress(src,at+20,compressed,size,(b,o)=>scratch.write(o,b));scratch.truncate(size);return size;
}
// Scratch objects implement sync read/write/truncate/size/close. Maps may exceed RAM.
export class DwgPages{
 constructor(src,scratch){this.src=src;this.scratch=scratch;this.sections=new Map();this.cache=new Map();this.cachedBytes=0;this.cacheBudget=16*1024*1024;}
 open(){
  const h=range(this.src,0,256);this.version=new TextDecoder().decode(h.subarray(0,6));
  check(['AC1018','AC1024','AC1027','AC1032'].includes(this.version),'DWG page layout not implemented for '+this.version);
  check(!(u32(h,24)&1),'Password-encrypted DWG unsupported');
  const head=h.slice(128,236);let seed=1;for(let j=0;j<head.length;j++){seed=(Math.imul(seed,0x343fd)+0x269ec3)>>>0;head[j]^=(seed>>>16)&255;}
  check(new TextDecoder().decode(head.subarray(0,11))==='AcFssFcAJMB','Invalid DWG masked header');
  const mapAt=u64(head,84)+256,infoId=i32(head,92),maxId=u32(head,96);
  this.pageMap=this.scratch('physical');this.sectionMap=this.scratch('sections');this.index=this.scratch('page-index');
  const msize=systemMap(this.src,mapAt,0x41630e3b,this.pageMap);
  check(maxId>0&&maxId<=Math.floor(msize/8)+u32(head,60)+1024,'Invalid DWG page ID range');
  this.index.truncate(0);this.index.truncate((maxId+1)*16);
  let at=256,p=0,n=0;
  while(p<msize){
   const r=range(this.pageMap,p,8),id=i32(r),size=u32(r,4);p+=id<0?24:8;
   check(p<=msize&&at<this.src.size&&(at+size<=this.src.size||(p===msize&&at===mapAt))&&size>0,`Invalid DWG physical page id=${id} size=${size} at=${at} p=${p} msize=${msize} file=${this.src.size}`);
   if(id>0){check(id<=maxId,'DWG page ID out of range');const b=new Uint8Array(16),d=dv(b);d.setBigUint64(0,BigInt(at),true);d.setUint32(8,size,true);this.index.write(id*16,b);n++;}
   at+=size;
  }
  this.pageCount=n;const info=this.physical(infoId),ssize=systemMap(this.src,info.at,0x4163003b,this.sectionMap);
  const sh=range(this.sectionMap,0,20),count=u32(sh);check(count<=4096,'Excess DWG section count');p=20;
  for(let i=0;i<count;i++){
   const b=range(this.sectionMap,p,96),size=u64(b),pages=u32(b,8),pageSize=u32(b,12),compression=u32(b,20),type=u32(b,24),encryption=u32(b,28),name=new TextDecoder().decode(b.subarray(32)).split('\0')[0];
   p+=96;check(p+pages*16<=ssize,'Invalid DWG section map');
   if(name&&pages){check(pageSize>0&&pageSize<=MAX_PAGE,'Unsupported DWG data page size');this.sections.set(name,{name,size,pages,pageSize,compression,type,encryption,at:p});}
   p+=pages*16;
  }
  return this;
 }
 physical(id){check(Number.isInteger(id)&&id>0&&id*16+16<=this.index.size,'Unknown DWG physical page');const b=range(this.index,id*16,16),at=u64(b),size=u32(b,8);check(at>=256&&size>0,'Missing DWG physical page');return {at,size};}
 entry(s,i){const b=range(this.sectionMap,s.at+i*16,16);return {id:i32(b),packed:u32(b,4),offset:u64(b,8)};}
 getPage(s,offset){
  // Entries are ordered by logical offset. Binary search directly on the disk map.
  let lo=0,hi=s.pages-1,entry=null;
  while(lo<=hi){const mid=Math.floor((lo+hi)/2),e=this.entry(s,mid);if(e.offset<=offset){entry=e;lo=mid+1;}else hi=mid-1;}
  if(!entry||offset-entry.offset>=s.pageSize)return null;
  const key=s.name+':'+entry.id;
  if(this.cache.has(key)){const b=this.cache.get(key);this.cache.delete(key);this.cache.set(key,b);return {offset:entry.offset,b};}
  check(s.encryption!==1,'Encrypted DWG section unsupported');
  const {at,size}=this.physical(entry.id),h=range(this.src,at,32),d=dv(h),mask=(0x4164536b^(at>>>0))>>>0;
  for(let j=0;j<32;j+=4)d.setUint32(j,(d.getUint32(j,true)^mask)>>>0,true);
  check(u32(h)===0x4163043b&&u32(h,4)===s.type,'Invalid DWG data page header');
  const packed=u32(h,8);check(packed<=size-32,'Invalid DWG compressed page extent');
  const b=new Uint8Array(s.pageSize);
  if(s.compression===2){decompress(this.src,at+32,packed,b.length,(x,o)=>b.set(x,o),{pad:true});}
  else if(s.compression===1){b.set(range(this.src,at+32,Math.min(packed,b.length)));}
  else throw Error('Unsupported DWG compression');
  while(this.cachedBytes+b.length>this.cacheBudget&&this.cache.size){const k=this.cache.keys().next().value;this.cachedBytes-=this.cache.get(k).length;this.cache.delete(k);}
  this.cache.set(key,b);this.cachedBytes+=b.length;return {offset:entry.offset,b};
 }
 read(name,offset,n){
  const s=this.sections.get(name);check(s&&Number.isSafeInteger(offset)&&offset>=0&&Number.isInteger(n)&&n>=0&&n<=MAX_PAGE&&offset+n<=s.size,'Invalid DWG section range');
  const out=new Uint8Array(n);let done=0;
  while(done<n){const p=offset+done,pg=this.getPage(s,p),len=Math.min(n-done,pg?pg.b.length-(p-pg.offset):s.pageSize-(p%s.pageSize));
   check(len>0,'Invalid DWG logical page');if(pg)out.set(pg.b.subarray(p-pg.offset,p-pg.offset+len),done);done+=len;
  }return out;
 }
 objectHeader(offset){
  const name='AcDb:AcDbObjects',s=this.sections.get(name),b=this.read(name,offset,Math.min(24,s.size-offset));let i=0,size=0,m=1,c;
  do{check(i+2<=b.length&&m<=2**30,'Invalid DWG object size');c=b[i]+256*b[i+1];i+=2;size+=(c&32767)*m;m*=32768;}while(c&32768);
  const sizeBytes=i;check(size>0&&offset+sizeBytes+size+2<=s.size,'DWG object extends beyond section');
  const modern=this.version!=='AC1018';let handleBits=0;
  if(modern){m=1;do{check(i<b.length&&m<=2**49,'Invalid object handle stream');c=b[i++];handleBits+=(c&127)*m;m*=128;}while(c&128);}
  let bit=i*8;const bits=n=>{let v=0;for(let k=0;k<n;k++){check(bit<b.length*8,'Truncated object type');v=v*2+((b[Math.floor(bit/8)]>>(7-bit%8))&1);bit++;}return v;};
  const pair=bits(2),type=modern?(pair===0?bits(8):pair===1?bits(8)+496:bits(8)+256*bits(8)):(pair===0?bits(8)+256*bits(8):pair===1?bits(8):pair===2?0:256);
  return {offset,size,sizeBytes,handleBits,type,dataBit:bit,recordBytes:size+sizeBytes+2};
 }
 *handles(){
  const name='AcDb:Handles',s=this.sections.get(name),objects=this.sections.get('AcDb:AcDbObjects');check(s&&objects,'DWG object/handle section missing');
  let pos=0;
  while(pos+2<=s.size){
   const h=this.read(name,pos,2),length=(h[0]<<8)|h[1];
   check(length>=2&&length<=2040&&pos+length+2<=s.size,'Invalid DWG handles block');
   if(length===2)return;
   const b=this.read(name,pos+2,length-2);let i=0,handle=0n,offset=0;
   const variable=(signed)=>{let val=0n,shift=0n,c;do{check(i<b.length&&shift<70n,'Invalid DWG modular integer');c=b[i++];val|=BigInt(c&127)<<shift;shift+=7n;}while(c&128);if(signed&&(c&64)){val&=~(64n<<(shift-7n));val=-val;}return val;};
   while(i<b.length){handle+=variable(false);offset+=Number(variable(true));check(Number.isSafeInteger(offset)&&offset>=0&&offset<objects.size,'Invalid DWG object offset');yield {handle,offset};}
   pos+=length+2;
  }
 }
 close(){this.cache.clear();this.cachedBytes=0;for(const s of [this.pageMap,this.sectionMap,this.index])s?.close?.();}
}
export function blobSource(file){return {size:file.size,read(at,n){return new Uint8Array(new FileReaderSync().readAsArrayBuffer(file.slice(at,at+n)));}};}
export async function opfsScratch(extra=[]){
 const root=await navigator.storage.getDirectory(),name='hmp-dwg-pages-'+crypto.randomUUID(),dir=await root.getDirectoryHandle(name,{create:true}),files=new Map();
 try{for(const k of ['physical','sections','page-index',...extra]){const h=await (await dir.getFileHandle(k,{create:true})).createSyncAccessHandle();let closed=false;files.set(k,{get size(){return h.getSize();},read(at,n){const b=new Uint8Array(n);check(h.read(b,{at})===n,'Short map read');return b;},write(at,b){check(h.write(b,{at})===b.length,'Short map write');},truncate(n){h.truncate(n);},close(){if(!closed){closed=true;h.close();}}});}}
 catch(e){for(const f of files.values())f.close();await root.removeEntry(name,{recursive:true}).catch(()=>{});throw e;}
 return {get:k=>files.get(k),async close(){for(const f of files.values())f.close();await root.removeEntry(name,{recursive:true}).catch(()=>{});}};
}
