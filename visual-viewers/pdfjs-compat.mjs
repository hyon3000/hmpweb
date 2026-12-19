// Small compatibility shims for the bundled pdf.js on older browsers
// (for example Firefox 136 has no Map.prototype.getOrInsert yet).
for(const C of [Map,typeof WeakMap!=='undefined'?WeakMap:null]){
  if(!C)continue;const P=C.prototype;
  if(!P.getOrInsert)Object.defineProperty(P,'getOrInsert',{configurable:true,writable:true,value(k,v){if(!this.has(k))this.set(k,v);return this.get(k)}});
  if(!P.getOrInsertComputed)Object.defineProperty(P,'getOrInsertComputed',{configurable:true,writable:true,value(k,f){if(!this.has(k))this.set(k,f(k));return this.get(k)}});
}
