// Session-local sparse XML boundary index. Raw decompressed bytes live in the existing OPFS prefix store.
// Checkpoints are useful only while the backing prefix remains available. Never resume in the middle of an XML token.
const files=new WeakMap(),MAX_PARTS=8,MAX_POINTS=256,MAX_RETAINED=8192;
export function getIndex(file,part){
 let parts=files.get(file);if(!parts){parts=new Map();files.set(file,parts)}
 let points=parts.get(part);if(!points){points=new Map();if(parts.size>=MAX_PARTS)parts.delete(parts.keys().next().value)}
 parts.delete(part);parts.set(part,points);
 return {
  add(number,previous,create){if(points.has(number))return;const cp=create();
   if(cp.retained>MAX_RETAINED||cp.stack.length>8||!Number.isSafeInteger(cp.offset))return;
   if(points.size>=MAX_POINTS)points.delete(points.keys().next().value);
   points.set(number,{...cp,number,previous});
  },
  find(number,available){let best=null;for(const cp of points.values())if(cp.number<=number&&(!best||cp.number>best.number)&&available(cp))best=cp;return best},
 };
}
