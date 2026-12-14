// Bounded sparse ordinal -> offset map. Adaptive thinning retains earlier coverage.
// At most capacity*16 bytes of typed arrays; no per-entry JS objects.
export class SparseSeek {
 constructor({capacity=8192,stride=256}={}){
  if(!Number.isSafeInteger(capacity)||capacity<4||capacity>65536||!Number.isSafeInteger(stride)||stride<1)throw Error('Invalid index budget');
  this.keys=new Float64Array(capacity);this.values=new Float64Array(capacity);this.count=0;this.stride=stride;
 }
 add(key,value){if(!Number.isSafeInteger(key)||key<0||!Number.isSafeInteger(value)||value<0||key%this.stride)return;
  if(this.count&&key<=this.keys[this.count-1])return;
  if(this.count===this.keys.length){this.stride*=2;let n=0;for(let i=0;i<this.count;i++)if(this.keys[i]%this.stride===0){this.keys[n]=this.keys[i];this.values[n++]=this.values[i]}this.count=n;if(key%this.stride)return;}
  this.keys[this.count]=key;this.values[this.count++]=value;
 }
 find(key,minValue=0){let lo=0,hi=this.count;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(this.keys[mid]<=key)lo=mid+1;else hi=mid}for(let i=lo-1;i>=0;i--){if(this.values[i]>=minValue)return {key:this.keys[i],value:this.values[i]}}return null;}
 get bytes(){return this.keys.byteLength+this.values.byteLength;}
}
// Index a forward chain incrementally. Backward seeks resume at nearest earlier checkpoint.
export function chainCursor(start,max,next,valid,{capacity=8192,stride=256}={}){
 const points=new SparseSeek({capacity,stride});let pos=0,id=start;points.add(0,start);
 const cursor=async n=>{if(!Number.isSafeInteger(n)||n<0||n>=max)throw Error('CFB chain index');const cp=points.find(n);if(n<pos||(cp&&cp.key>pos)){pos=cp?.key??0;id=cp?.value??start;}
  while(pos<n){if(!valid(id))throw Error('CFB chain');id=await next(id);pos++;if(valid(id))points.add(pos,id)}if(!valid(id))throw Error('CFB chain');return id;};
 cursor.index=points;return cursor;
}
export class BoundedMap extends Map {
 constructor(max=256){super();this.max=max;}
 get(key){if(!super.has(key))return undefined;const v=super.get(key);super.delete(key);super.set(key,v);return v;}
 set(key,value){super.delete(key);super.set(key,value);while(this.size>this.max)super.delete(this.keys().next().value);return this;}
}
