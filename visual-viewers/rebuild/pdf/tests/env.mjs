// Node test environment: PDF.js (browser build) needs a few globals when run under Node. Browsers need none of this.
Map.prototype.getOrInsertComputed ??= function(k,f){if(!this.has(k))this.set(k,f(k));return this.get(k)};
Map.prototype.getOrInsert ??= function(k,v){if(!this.has(k))this.set(k,v);return this.get(k)};
Uint8Array.prototype.toHex ??= function(){return Buffer.from(this).toString('hex')};
Promise.try ??= (fn,...a)=>new Promise(r=>r(fn(...a)));
globalThis.DOMMatrix ??= class {};globalThis.ImageData ??= class {};globalThis.Path2D ??= class {};
