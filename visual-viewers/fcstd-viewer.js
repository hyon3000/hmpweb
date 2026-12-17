/* FreeCAD document solid preview. All processing is local; no document scripts are executed. */
(() => {
 'use strict';
 const url=new URL('./cad-assets/fcstd-reader.mjs',document.currentScript.src),registry=globalThis.hmpVisualViewers??=new Map();
 async function mount(file,container,{signal}={}){
  signal?.throwIfAborted();const {readFcstd}=await import(url.href),manifest=await readFcstd(file,{signal});
  signal?.throwIfAborted();const exchange=registry.get('brep');if(typeof exchange!=='function')throw Error('FCStd needs the Open CASCADE BREP viewer.');
  const root=document.createElement('section'),bar=document.createElement('div'),select=document.createElement('select'),note=document.createElement('span'),stage=document.createElement('div');
  root.style.cssText='height:100%;width:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden';
  bar.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 8px;color:inherit';
  stage.style.cssText='flex:1;min-height:0;position:relative;overflow:hidden';
  select.style.cssText='color:#111;background:#f4f4f4;max-width:60%';select.setAttribute('aria-label','FreeCAD solid preview selection');select.title='Preview saved solids from the original FreeCAD document';
  const visible=manifest.parts.filter(p=>p.visible),choices=[];
  const add=(label,parts)=>{const o=document.createElement('option');o.textContent=label;o.value=String(choices.length);choices.push(parts);select.append(o)};
  if(visible.length)add('Visible solids ('+visible.length+')',visible);
  for(const p of manifest.parts)add(p.label+' ['+p.name+']'+(p.visible?'':' (not visible)'),[p]);
  note.textContent='Stored BREP solid preview · no parametric editing'+(manifest.warnings.length?' · partial: '+manifest.warnings.join('; '):'');
  bar.append(select,note);root.append(bar,stage);container.append(root);
  let current=null,closed=false;
  function stop(){if(!current)return;const c=current;current=null;c.controller.abort();try{c.dispose?.()}finally{c.host.remove()}}
  async function load(initial=false){
   stop();if(closed)return;const controller=new AbortController(),host=document.createElement('div');host.style.cssText='width:100%;height:100%;position:relative';stage.append(host);const c={controller,host,dispose:null};current=c;select.disabled=true;
   try{c.dispose=await exchange(file,host,{signal:controller.signal,fcstdParts:choices[Number(select.value)]});if(closed||current!==c){c.dispose?.();return;}}
   catch(e){if(initial)throw e;if(!controller.signal.aborted&&!closed&&current===c){host.replaceChildren();const msg=document.createElement('p');msg.textContent='FCStd: '+(e?.message||String(e));host.append(msg);}}
   finally{if(current===c&&!closed)select.disabled=false;}
  }
  function close(){if(closed)return;closed=true;signal?.removeEventListener('abort',close);stop();root.remove();}
  signal?.addEventListener('abort',close,{once:true});select.addEventListener('change',()=>void load());
  if(signal?.aborted){close();signal.throwIfAborted();}try{await load(true);signal?.throwIfAborted();return close;}catch(e){close();throw e;}
 }
 registry.set('fcstd',mount);
})();
