import {openDiskStringMap} from './disk-string-map.mjs';
import {BoundedMap} from './bounded-seek.mjs';
import {getIndex} from './xml-position-index.mjs';
import {attr,resolvePart} from './ooxml-parts.mjs?v=220';
const OPF='http://www.idpf.org/2007/opf',states=new WeakMap();
const token=(t,name)=>t.type==='start'&&(t.uri===OPF||t.uri===OPF+'/')&&t.local===name;
const isSection=href=>typeof href==='string'&&/(?:^|\/)section[^/]*\.xml$/i.test(href);
// Resolve the requested ordinal in spine order; a disk map replaces the large
// manifest. With no OPFS, use bounded 128-id batches (slower, but correct).
export async function resolveHwpxSection(file,zip,scan,root,section){
 let state=states.get(file);if(!state){state={disk:null,attempted:false,cache:new BoundedMap(128)};states.set(file,state);}
 const hit=state.cache.get(section);if(hit)return hit;
 if(!state.attempted){state.attempted=true;const e=(await zip.find([root])).get(root);let disk=await openDiskStringMap(file,Math.max(1,Math.ceil((e?.usize??0)/32))),bad=false;
  if(disk){try{await scan(root,t=>{if(token(t,'item')){const id=attr(t,null,'id'),href=attr(t,null,'href');if(!id||!href)throw Error('Invalid HWPX manifest');if(!bad)try{disk.set(id,href)}catch{bad=true;}}if(token(t,'spine'))return false;});}catch(err){await disk.close();state.attempted=false;throw err;}if(bad)await disk.close();else state.disk=disk;}}
 let href=null,n=0;
 if(state.disk){let bad=false;const index=await getIndex(file,'hwpx-spine:'+root);try{await scan(root,t=>{if(!token(t,'itemref'))return;let v;try{v=state.disk.get(attr(t,null,'idref'))}catch{bad=true;return false;}if(v===null){bad=true;return false;}if(isSection(v)&&++n===section){href=v;return false;}},{index,target:section,onResume(cp){if(cp)n=cp.previous;},onCheckpoint(t,create){if(token(t,'itemref')&&n%128===0)index.add(n+1,n,create);}});}catch(err){throw err;}if(bad){await state.disk.close();state.disk=null;href=null;n=0;}else if(!href)throw Error('HWPX section not found');}
 if(!state.disk&&!href){let skip=0;for(;;){const ids=[];let i=0;await scan(root,t=>{if(token(t,'itemref')&&i++>=skip){ids.push(attr(t,null,'idref'));if(ids.length>=128)return false;}});if(!ids.length)break;const want=new Set(ids),found=new Map();await scan(root,t=>{if(token(t,'item')){const id=attr(t,null,'id');if(want.has(id)){found.set(id,attr(t,null,'href'));if(found.size===want.size)return false;}}});for(const id of ids){if(!found.has(id))throw Error('Missing HWPX spine item');const v=found.get(id);if(isSection(v)&&++n===section){href=v;break;}}if(href)break;skip+=ids.length;if(ids.length<128)break;}}
 if(!href)throw Error('HWPX section not found');const a=resolvePart('',href),b=resolvePart(root,href),parts=await zip.find([...new Set([a,b])]);if(parts.size!==1)throw Error('Missing or ambiguous HWPX section path');const part=parts.keys().next().value;state.cache.set(section,part);return part;
}
