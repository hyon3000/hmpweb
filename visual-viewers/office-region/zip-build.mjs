// Shared ZIP-writing primitives for the document paths (one copy of CRC-32 and of the "pass original members through" ZIP assembler).
// Used by slide-package, hwpx-window-package, doc-edit-zip and rebuild/common/zip-writer; keep them format-neutral.
let T=null;
// Slicing-by-8 tables: 8 KB, built on first use.
function tables(){
  const t=new Int32Array(2048);
  for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c}
  for(let n=0;n<256;n++){let c=t[n];for(let s=1;s<8;s++){c=t[c&255]^(c>>>8);t[s*256+n]=c}}
  return T=t;
}
// crc32(bytes) or, to continue a running checksum, crc32(more, previousResult). Result is an unsigned 32-bit number.
export function crc32(b,prev=0){
  const t=T||tables();let c=~prev,i=0;const n=b.length,e=n-(n&7);
  for(;i<e;i+=8){
    const a=c^(b[i]|b[i+1]<<8|b[i+2]<<16|b[i+3]<<24);
    c=t[1792+(a&255)]^t[1536+((a>>>8)&255)]^t[1280+((a>>>16)&255)]^t[1024+(a>>>24)]^t[768+b[i+4]]^t[512+b[i+5]]^t[256+b[i+6]]^t[b[i+7]];
  }
  for(;i<n;i++)c=t[(c^b[i])&255]^(c>>>8);
  return ~c>>>0;
}
const enc=new TextEncoder();
const check=(x,m)=>{if(!x)throw Error(m)};
// entries: [{name,data:Uint8Array|Blob,method,usize,checksum}] where data is already in its final (stored or deflated) form.
// Whole archive is built as Blob parts, so original compressed members stay Blob slices. messages.limit / messages.budget customise the two errors.
export function zipBlob(entries,max,{type='application/zip',limit='ZIP member limit',budget='ZIP package exceeds compressed budget'}={}){
  let offset=0,centralBytes=0;const body=[],central=[];
  for(const {name,data,method,usize,checksum} of entries){
    const n=enc.encode(name),size=data.size??data.length;
    check(n.length<=65535&&size<2**32&&usize<2**32,limit);
    const h=new Uint8Array(30),v=new DataView(h.buffer),c=new Uint8Array(46),w=new DataView(c.buffer);
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(8,method,true);v.setUint32(14,checksum,true);v.setUint32(18,size,true);v.setUint32(22,usize,true);v.setUint16(26,n.length,true);
    w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint16(10,method,true);w.setUint32(16,checksum,true);w.setUint32(20,size,true);w.setUint32(24,usize,true);w.setUint16(28,n.length,true);w.setUint32(42,offset,true);
    body.push(h,n,data);central.push(c,n);offset+=30+n.length+size;centralBytes+=46+n.length;
    check(offset+centralBytes+22<=max,budget);
  }
  check(entries.length<0xffff&&offset<0xffffffff&&centralBytes<0xffffffff,limit);   // no ZIP64 here: refuse instead of wrapping the 16/32-bit fields
  const end=new Uint8Array(22),d=new DataView(end.buffer);
  d.setUint32(0,0x06054b50,true);d.setUint16(8,entries.length,true);d.setUint16(10,entries.length,true);d.setUint32(12,centralBytes,true);d.setUint32(16,offset,true);
  return new Blob([...body,...central,end],{type});
}

// ---- ZIP64 writing (APPNOTE 4.3.14-4.3.16, 4.5.3) ----
export const Z32=0xffffffff;
// Type-1 extra field holding the given 64-bit values (only those whose 32-bit field was set to 0xffffffff, in the order usize, csize, offset).
export function zip64Extra(values){
  const b=new Uint8Array(4+8*values.length),v=new DataView(b.buffer);v.setUint16(0,1,true);v.setUint16(2,8*values.length,true);
  values.forEach((x,i)=>v.setBigUint64(4+8*i,BigInt(x),true));return b;
}
// End records for `count` members whose central directory (cdSize bytes) starts at cdStart: the classic EOCD, preceded by the ZIP64
// EOCD record + locator when a value does not fit (count >= 0xffff, size/offset >= 0xffffffff); overflowing classic fields are then -1.
export function endRecords(count,cdSize,cdStart){
  const big=count>=0xffff||cdSize>=Z32||cdStart>=Z32,out=new Uint8Array((big?76:0)+22),d=new DataView(out.buffer);
  if(big){
    d.setUint32(0,0x06064b50,true);d.setBigUint64(4,44n,true);d.setUint16(12,45,true);d.setUint16(14,45,true);
    d.setBigUint64(24,BigInt(count),true);d.setBigUint64(32,BigInt(count),true);d.setBigUint64(40,BigInt(cdSize),true);d.setBigUint64(48,BigInt(cdStart),true);
    d.setUint32(56,0x07064b50,true);d.setBigUint64(64,BigInt(cdStart+cdSize),true);d.setUint32(72,1,true);
  }
  const e=big?76:0,n=Math.min(count,0xffff);
  d.setUint32(e,0x06054b50,true);d.setUint16(e+8,n,true);d.setUint16(e+10,n,true);d.setUint32(e+12,Math.min(cdSize,Z32),true);d.setUint32(e+16,Math.min(cdStart,Z32),true);
  return out;
}

// Index of the End Of Central Directory record inside the last <=65557 bytes of a ZIP, or -1. The record's comment length must reach the end of the
// tail exactly, so a "PK\5\6" that merely occurs inside the archive comment is never mistaken for the record.
export function findEocd(tail){
  for(let i=tail.length-22;i>=0;i--)
    if(tail[i]===0x50&&tail[i+1]===0x4b&&tail[i+2]===5&&tail[i+3]===6&&i+22+(tail[i+20]|tail[i+21]<<8)===tail.length)return i;
  return -1;
}
