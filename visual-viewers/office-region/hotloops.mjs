// Fixed-size WASM kernel. No memory.grow; 512 KiB per instance. Pure-JS fallback.
export const HOT_BLOCK=256*1024;
let shared;
export async function createHotKernel({load=async url=>{const r=await fetch(url);if(!r.ok)throw Error('WASM asset missing');return r.arrayBuffer();},simd=true}={}){
 for(const mode of simd?['simd','scalar']:['scalar'])try{
  const url=new URL(`./wasm/hotloops-${mode}.wasm`,import.meta.url),{instance}=await WebAssembly.instantiate(await load(url));const e=instance.exports,b=e.memory.buffer,input=new Uint8Array(b,e.input_ptr(),HOT_BLOCK),mask=new Uint32Array(b,e.mask_ptr(),HOT_BLOCK/32),utf=new Uint16Array(b,e.input_ptr(),HOT_BLOCK/2);
  return {mode,classify(bytes,sep){if(bytes.length>HOT_BLOCK)throw Error('WASM input budget');input.set(bytes);const n=e.classify(bytes.length,sep);return mask.slice(0,n);},fatRun(bytes,base,id,limit,contiguous=false){if(bytes.length>HOT_BLOCK||bytes.length%4)throw Error('FAT kernel input');input.set(bytes);const r=e.fat_run(bytes.length/4,base,id,limit,contiguous?1:0);return {id:Number(r&0xffffffffn),steps:Number((r>>32n)&0xffffffffn)};},hash(name){if(name.length>utf.length)return jsHash(name);for(let i=0;i<name.length;i++)utf[i]=name.charCodeAt(i);return e.hash_utf16(name.length)>>>0;}};
 }catch{}return {mode:'js',classify:jsClassify,fatRun:jsFatRun,hash:jsHash};
}
export function hotKernel(){return shared??=createHotKernel()}
export function jsHash(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return (h^(h>>>16))>>>0;}
export function jsClassify(b,sep){const out=new Uint32Array(Math.ceil(b.length/32));for(let i=0;i<b.length;i++){const x=b[i];if(x===sep||x===34||x===13||x===10)out[i>>>5]|=1<<(i&31);}return out;}
export function jsFatRun(b,base,id,limit,contiguous=false){const d=new DataView(b.buffer,b.byteOffset,b.byteLength);let steps=0;while(steps<limit&&id>=base&&id-base<b.length/4&&id<0xfffffffa){const n=d.getUint32((id-base)*4,true);if(contiguous&&n!==id+1)break;id=n;steps++;}return {id,steps};}
