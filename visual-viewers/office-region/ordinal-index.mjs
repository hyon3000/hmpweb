import {SparseSeek,BoundedMap} from './bounded-seek.mjs';
import {temporaryFile} from './document-temp.mjs';
const states=new WeakMap();
// Disk record = ordinal + source offset (uint64 x 2). RAM fallback remains bounded.
export async function getOrdinalIndex(file,part,{stride=128,capacity=4096}={}){
 let parts=states.get(file);if(!parts){parts=new Map();states.set(file,parts);}let s=parts.get(part);if(s){parts.delete(part);parts.set(part,s);return s;}
 if(parts.size>=24){const [k,v]=parts.entries().next().value;parts.delete(k);await v.close();}
 let temp=await temporaryFile(file,'ordinal'),count=0,last=-1;const ram=new SparseSeek({stride,capacity}),buf=new Uint8Array(16),dv=new DataView(buf.buffer);
 const read=i=>{const d=new DataView(temp.disk.read(i*16,16).buffer);return {key:Number(d.getBigUint64(0,true)),value:Number(d.getBigUint64(8,true))};};
 const cap=temp?Math.min(64*1024*1024,Math.floor(temp.budget/32)):0;
 s={add(key,value){if(!Number.isSafeInteger(key)||key<0||!Number.isSafeInteger(value)||value<0||key%stride)return;ram.add(key,value);if(!temp||key<=last||count*16+16>cap)return;try{dv.setBigUint64(0,BigInt(key),true);dv.setBigUint64(8,BigInt(value),true);temp.disk.write(count*16,buf);count++;last=key;}catch{const old=temp;temp=null;void old.remove().catch(()=>{});}},find(key,available=()=>true){let best=ram.find(key);while(best&&!available(best))best=best.key?ram.find(best.key-1):null;if(temp&&count)try{let a=0,b=count;while(a<b){const m=Math.floor((a+b)/2);if(read(m).key<=key)a=m+1;else b=m;}for(let i=a-1;i>=Math.max(0,a-256);i--){const p=read(i);if(best&&best.key>=p.key)break;if(available(p)){best=p;break;}}}catch{}return best;},async close(){if(temp){const old=temp;temp=null;await old.remove().catch(()=>{})}},stats:()=>({diskBytes:temp?count*16:0,ramBytes:ram.bytes})};parts.set(part,s);return s;
}
