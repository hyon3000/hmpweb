// Small compatibility shims for the bundled pdf.js on older browsers
// (for example Firefox 136 has no Map.prototype.getOrInsert yet).
for(const C of [Map,typeof WeakMap!=='undefined'?WeakMap:null]){
  if(!C)continue;const P=C.prototype;
  if(!P.getOrInsert)Object.defineProperty(P,'getOrInsert',{configurable:true,writable:true,value(k,v){if(!this.has(k))this.set(k,v);return this.get(k)}});
  if(!P.getOrInsertComputed)Object.defineProperty(P,'getOrInsertComputed',{configurable:true,writable:true,value(k,f){if(!this.has(k))this.set(k,f(k));return this.get(k)}});
}
// Math.sumPrecise (Firefox 136 has none): pdf.js uses it for the AES-256 (revision 6) password hash. Neumaier compensated sum; exact for the integers used there.
if(!Math.sumPrecise)Object.defineProperty(Math,'sumPrecise',{configurable:true,writable:true,value(it){let s=0,c=0,neg0=true;for(const x of it){if(typeof x!=='number')throw new TypeError('Math.sumPrecise: numbers only');if(!Object.is(x,-0))neg0=false;const t=s+x;c+=Math.abs(s)>=Math.abs(x)?(s-t)+x:(x-t)+s;s=t}return neg0?-0:s+c}});
