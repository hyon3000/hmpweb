// BIFF8 INDEX/DBCELL accelerator. INDEX offsets are verified against the
// worksheet's DBCELL and ROW records. When absent or inconsistent, scan the
// worksheet as before instead of inventing offsets or dropping cells.
const u32=(b,o)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(o,true),u16=(b,o)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint16(o,true);
export async function findBiffRowRange(stream,rec,sheetStart){
 let rows=65536,index=null;const full={start:sheetStart,end:stream.size};
 // Only worksheet header metadata, not the row records.
 for(let p=sheetStart,i=0;p+4<=stream.size&&i<4096;i++){
  const r=await rec(p);p=r.next;
  if(r.type===0x0200&&r.len>=12){const b=await stream.read(r.p,12);rows=Math.min(65536,u32(b,4));}
  if(r.type===0x020b&&r.len>=16&&(r.len-16)%4===0)index=await stream.read(r.p,r.len);
  if([0x000a,0x0208,0x0203,0x00fd,0x00d7,0x027e,0x00bd].includes(r.type))break;
 }
 const count=index?(index.length-16)/4:0;
 async function block(i){const at=u32(index,16+i*4);if(at<sheetStart||at+8>stream.size)throw Error('INDEX offset');const r=await rec(at);if(r.type!==0x00d7||r.len<4)throw Error('DBCELL missing');const back=u32(await stream.read(r.p,4),0),start=at-back;if(start<sheetStart||start>=at)throw Error('DBCELL back offset');const row=await rec(start);if(row.type!==0x0208||row.len<2)throw Error('ROW missing');return {row:u16(await stream.read(row.p,2),0),start,end:r.next};}
 return {rows,async range(first,last){if(!count)return full;try{const firstBlock=await block(0),lastBlock=await block(count-1);if(firstBlock.row>lastBlock.row||firstBlock.start>lastBlock.start)return full;
  async function preceding(row){let a=0,b=count;while(a<b){const m=Math.floor((a+b)/2),x=await block(m);if(x.row<=row)a=m+1;else b=m;}return Math.max(0,a-1);}
  const a=await preceding(first),b=await preceding(last),lo=await block(a),hi=await block(b);
  if(a>b||lo.start>hi.start||lo.row>hi.row||(a>0&&lo.row>first)||hi.end>stream.size)return full;
  // BIFF row blocks must be ordered; verify adjacent boundaries of selected interval.
  if(a>0&&(await block(a-1)).row>=lo.row)return full;if(b+1<count&&(await block(b+1)).row<=hi.row)return full;
  return {start:lo.start,end:hi.end};
 }catch{return full;}}};
}
