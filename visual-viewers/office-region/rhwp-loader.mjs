// ONE boot of the bundled rHWP engine for the rHWP workers (rhwp-body-worker, hwpx-window-worker).
// The .wasm comes from the same folder when the app runs from file:, otherwise from the project's asset mirror (as before).
import {capRhwpMemory} from './rhwp-memory-limit.mjs';
import '../../hmp-storage-fetch.js?v=aab2be74';   // globalThis.hmpStorage: retry + raw / jsDelivr fallback for the hosted .wasm
const RHWP_STORAGE_PATH='visual-viewers/vendor/rhwp/rhwp_bg.wasm',RHWP_WASM_BYTES=11821756;
export const rhwpWasmUrl=()=>location.protocol==='file:'?new URL('../vendor/rhwp/rhwp_bg.wasm',import.meta.url):new URL(hmpStorage.RAW_BASE+RHWP_STORAGE_PATH);
// loadRhwp(heapPages) -> {wasm, HwpDocument}
//   heapPages: cap the module's WASM memory maximum (64 KiB pages; capRhwpMemory rewrites the limit, which also bounds
//   memory.grow). null/undefined: the upstream module as is, instantiated straight from the URL.
// The upstream init() keeps its first instance, so repeated calls in one worker return the same runtime.
export async function loadRhwp(heapPages=null){
 const {default:init,HwpDocument}=await import('../vendor/rhwp/rhwp.js'),url=rhwpWasmUrl(),hosted=location.protocol!=='file:';
 // hosted: through the storage helper (429 / outage -> retry, then jsDelivr); file: the copy next to the page
 const get=()=>hosted?hmpStorage.fetchStorage(RHWP_STORAGE_PATH,{bytes:RHWP_WASM_BYTES}):fetch(url);
 if(heapPages==null)return {wasm:await init({module_or_path:hosted?await get():url}),HwpDocument};
 const res=await get();
 if(!res.ok)throw Error('rHWP engine unavailable');
 return {wasm:await init({module_or_path:capRhwpMemory(new Uint8Array(await res.arrayBuffer()),heapPages)}),HwpDocument};
}
