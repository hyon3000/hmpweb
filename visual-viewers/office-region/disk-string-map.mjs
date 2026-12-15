// Bounded RAM, on-disk hash table + UTF-8 record log. Hash collisions are
// checked against the complete key. Tables are temporary, never user files.
import {temporaryFile} from './document-temp.mjs';
import {jsHash} from './hotloops.mjs';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const SLOT=16,MAX_FIELD=65536;
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
export async function openDiskStringMap(file,hint){
 let table=await temporaryFile(file,'kv-table'),data=table?await temporaryFile(file,'kv-data'):null;if(!table||!data){await table?.remove().catch(()=>{});return null;}
 let cap=2,limit=Math.floor(Math.min(table.budget,data.budget)/4);while(cap<Math.max(2,hint*2)&&cap*SLOT<limit/2)cap*=2;
 if(cap<Math.max(2,hint*2)||cap*SLOT>limit/2||cap>2**32){await Promise.all([table.remove(),data.remove()]).catch(()=>{});return null;}
 try{table.disk.resize(cap*SLOT);}catch{await Promise.all([table.remove(),data.remove()]).catch(()=>{});return null;}
 let pos=0,count=0,closed=false;
 const rec=at=>{const h=view(data.disk.read(at,8)),k=h.getUint32(0,true),v=h.getUint32(4,true);if(k>MAX_FIELD||v>MAX_FIELD||at+8+k+v>pos)throw Error('Temporary KV record bounds');const b=data.disk.read(at+8,k+v);return {key:dec.decode(b.subarray(0,k)),value:dec.decode(b.subarray(k))};};
 function slot(key){if(closed)throw Error('Temporary KV closed');const h=jsHash(key);for(let i=0;i<256;i++){const at=((h+i)%cap)*SLOT,d=view(table.disk.read(at,SLOT)),pointer=Number(d.getBigUint64(8,true));if(!pointer)return {at,h,hit:null};if(d.getUint32(0,true)===h){const r=rec(pointer-1);if(r.key===key)return {at,h,hit:r.value};}}throw Error('Temporary KV probe budget');}
 return {get(key){return slot(key).hit;},set(key,value){const s=slot(key);if(s.hit!==null){if(s.hit!==value)throw Error('Duplicate key with different value');return;}const k=enc.encode(key),v=enc.encode(value);if(k.length>MAX_FIELD||v.length>MAX_FIELD||count>=cap/2||pos+8+k.length+v.length+cap*SLOT>limit)throw Error('Temporary KV disk budget');const b=new Uint8Array(8+k.length+v.length),d=view(b);d.setUint32(0,k.length,true);d.setUint32(4,v.length,true);b.set(k,8);b.set(v,8+k.length);data.disk.write(pos,b);const h=new Uint8Array(SLOT),hd=view(h);hd.setUint32(0,s.h,true);hd.setBigUint64(8,BigInt(pos+1),true);table.disk.write(s.at,h);pos+=b.length;count++;},async close(){if(closed)return;closed=true;await Promise.all([table.remove(),data.remove()]).catch(()=>{});},stats:()=>({count,logicalBytes:cap*SLOT+pos})};
}
