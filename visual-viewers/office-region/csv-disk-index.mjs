import {openOpfsPrefixStore,removePrefixSession} from './zip-prefix-cache.mjs?v=221';
// Fixed-record sparse offsets, no per-row JS objects. One uint64 per 1024 rows.
export const ROW_STRIDE=1024;
export class DiskRowIndex {
 constructor(handle){this.handle=handle;this.count=0;this.buffer=new Uint8Array(8);this.view=new DataView(this.buffer.buffer);}
 remember(row,offset){if((row-1)%ROW_STRIDE)return;const i=(row-1)/ROW_STRIDE;if(i<this.count)return;if(i!==this.count)throw Error('Non-contiguous row index');this.view.setBigUint64(0,BigInt(offset),true);if(this.handle.write(this.buffer,{at:i*8})!==8)throw Error('Short index write');this.count++;}
 find(row){if(!this.count)return {row:1,offset:0};const i=Math.min(this.count-1,Math.floor((row-1)/ROW_STRIDE));if(this.handle.read(this.buffer,{at:i*8})!==8)throw Error('Short index read');const offset=Number(this.view.getBigUint64(0,true));if(!Number.isSafeInteger(offset))throw Error('Invalid index offset');return {row:i*ROW_STRIDE+1,offset};}
 close(){this.handle.close();}
}
// Session-only. Never reuse offsets for a different File. OPFS failure degrades to bounded RAM index.
export async function openDiskRowIndex(){let store,token,handle;try{token=crypto.randomUUID();store=await openOpfsPrefixStore(token);if(!store)return null;const disk=await store.open('csv-index.bin');handle={write(b,{at}){disk.write(at,b);return b.length;},read(b,{at}){b.set(disk.read(at,b.length));return b.length;},close(){disk.close();}};const index=new DiskRowIndex(handle);index.remember(1,0);return {index,async close(){try{index.close();await store.close()}finally{await removePrefixSession(token)}}};}catch{try{handle?.close();await store?.close()}catch{}if(token)await removePrefixSession(token);return null;}}
