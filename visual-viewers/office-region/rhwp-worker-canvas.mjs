// Compatibility adapter for the pinned wasm-bindgen web-sys imports of rHWP 0.8.7.
// Dedicated worker only; SVG rendering uses real native canvas text metrics.
export function installRhwpWorkerCanvas(){
 if(typeof document!=='undefined'||typeof OffscreenCanvas!=='function')throw new Error('Worker canvas unavailable');
 const probe=new OffscreenCanvas(1,1),context=probe.getContext('2d');
 if(!context)throw new Error('Worker 2D canvas unavailable');
 const metrics={canvases:0,measurements:0};
 const createElement=tag=>{
  if(tag!=='canvas')throw new Error('Unsupported worker DOM element');
  metrics.canvases++;
  const canvas=new OffscreenCanvas(1,1),ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('Worker 2D canvas unavailable');
  const measure=ctx.measureText.bind(ctx);
  Object.defineProperty(ctx,'measureText',{value:text=>{metrics.measurements++;return measure(text)}});
  return canvas;
 };
 // web_sys::window() casts globalThis via instanceof Window. A document shim alone is insufficient.
 Object.defineProperties(globalThis,{
  window:{value:globalThis,configurable:true},
  Window:{value:class {static [Symbol.hasInstance](x){return x===globalThis}},configurable:true},
  document:{value:Object.freeze({createElement}),configurable:true},
  HTMLCanvasElement:{value:OffscreenCanvas,configurable:true},
  CanvasRenderingContext2D:{value:context.constructor,configurable:true}
 });
 return metrics;
}
