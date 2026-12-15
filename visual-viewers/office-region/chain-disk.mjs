import {getOrdinalIndex} from './ordinal-index.mjs';
let serial=0;
// Sparse disk checkpoints for FAT chains. batched advance is optional; never skip
// a checkpoint boundary, and always validate the final sector.
export function indexedChain(file,start,max,next,valid,{stride=256,advance=null}={}){
 let pos=0,id=start,idxPromise,initialized=false;const key='cfb-chain-'+(++serial);
 return async n=>{if(!Number.isSafeInteger(n)||n<0||n>=max)throw Error('CFB chain index');const idx=await(idxPromise??=getOrdinalIndex(file,key,{stride}));if(!initialized){if(valid(start))idx.add(0,start);initialized=true;}const cp=n<pos||n-pos>stride?idx.find(n):null;
 if(n<pos||(cp&&cp.key>pos)){pos=cp?.key??0;id=cp?.value??start;}
 while(pos<n){if(!valid(id))throw Error('CFB chain');const limit=Math.min(n-pos,stride-(pos%stride));const a=advance?await advance(id,limit):null;if(a&&a.steps>0&&a.steps<=limit){id=a.id;pos+=a.steps;}else{id=await next(id);pos++;}if(valid(id))idx.add(pos,id);}
 if(!valid(id))throw Error('CFB chain');return id;};
}
