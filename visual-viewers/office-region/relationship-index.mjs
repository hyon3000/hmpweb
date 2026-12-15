import {BoundedMap} from './bounded-seek.mjs';
import {openDiskStringMap} from './disk-string-map.mjs';
const states=new WeakMap();
// Incremental exact relationship lookup. Only known internal relations are
// returned. A full scan is the correctness fallback after quota/cache loss.
export async function lookupRelationship(file,part,id,kind,{zip,scanPart,extract,resolve}){
 let parts=states.get(file);if(!parts){parts=new Map();states.set(file,parts);}let s=parts.get(part);
 if(!s){if(parts.size>=16){const [key,old]=parts.entries().next().value;parts.delete(key);await old.disk?.close();}const e=(await zip.find([part])).get(part);if(!e)throw Error('Relationship part missing');s={ram:new BoundedMap(128),disk:await openDiskStringMap(file,Math.max(1,Math.ceil(e.usize/32))),cp:null,complete:false};parts.set(part,s);}else{parts.delete(part);parts.set(part,s);}
 const decode=v=>v===undefined||v===null?null:JSON.parse(v);
 let hit=decode(s.ram.get(id));if(!hit&&s.disk)try{hit=decode(s.disk.get(id));}catch{await s.disk.close();s.disk=null;s.complete=false;s.cp=null;}
 const accept=v=>{if(!v||!v.type?.endsWith(kind))throw Error('OPC relationship not found');return resolve(v.target);};
 if(hit)return accept(hit);if(s.complete)throw Error('OPC relationship not found');
 let found=null,stopped=false,bad=false;
 await scanPart(part,t=>{const v=extract(t);if(!v)return;const value=JSON.stringify(v);s.ram.set(v.id,value);if(s.disk)try{s.disk.set(v.id,value);}catch{bad=true;}
  if(v.id===id){found=v;stopped=true;return false;}
 },{index:{find(_target,available){return s.disk&&s.cp&&available(s.cp)?s.cp:null;}},target:1,onCheckpoint(t,create){const v=extract(t);if(v&&v.id===id&&s.disk&&!bad)s.cp=create();}});
 if(bad&&s.disk){await s.disk.close();s.disk=null;s.cp=null;s.complete=false;}else if(!stopped&&s.disk)s.complete=true;
 return accept(found);
}
