// ONE boot of the bundled rHWP engine for the rHWP workers (rhwp-body-worker, hwpx-window-worker, legacy-layout-worker).
// The .wasm comes from the same folder when the app runs from file:, otherwise from the project's asset mirror (as before).
import {capRhwpMemory} from './rhwp-memory-limit.mjs';
export const rhwpWasmUrl=()=>location.protocol==='file:'?new URL('../vendor/rhwp/rhwp_bg.wasm',import.meta.url):new URL('https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/visual-viewers/vendor/rhwp/rhwp_bg.wasm');
// loadRhwp(heapPages) -> {wasm, HwpDocument}
//   heapPages: cap the module's WASM memory maximum (64 KiB pages; capRhwpMemory rewrites the limit, which also bounds
//   memory.grow). null/undefined: the upstream module as is, instantiated straight from the URL.
// The upstream init() keeps its first instance, so repeated calls in one worker return the same runtime.
export async function loadRhwp(heapPages=null){
 const {default:init,HwpDocument}=await import('../vendor/rhwp/rhwp.js'),url=rhwpWasmUrl();
 if(heapPages==null)return {wasm:await init({module_or_path:url}),HwpDocument};
 const res=await fetch(url);
 if(!res.ok)throw Error('rHWP engine unavailable');
 return {wasm:await init({module_or_path:capRhwpMemory(new Uint8Array(await res.arrayBuffer()),heapPages)}),HwpDocument};
}
