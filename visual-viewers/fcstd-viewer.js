/* FreeCAD document solid preview. All processing is local; no document scripts are executed. */
(() => {
 'use strict';
 const url=new URL('./cad-assets/fcstd-reader.mjs?v=1517618f',document.currentScript.src),registry=globalThis.hmpVisualViewers??=new Map();
 const CHUNK=120,FILTER_FROM=12,MAX_PARTS=10000;
 async function mount(file,container,{signal}={}){
  signal?.throwIfAborted();const {readFcstd}=await import(url.href),manifest=await readFcstd(file,{signal});
  signal?.throwIfAborted();const exchange=registry.get('brep');if(typeof exchange!=='function')throw Error('FCStd needs the Open CASCADE BREP viewer.');
  const parts=manifest.parts,total=parts.length,fileVisible=new Set();parts.forEach((p,i)=>{if(p.visible)fileVisible.add(i)});
  const selected=new Set(fileVisible.size?fileVisible:parts.keys());
  const el=(tag,css,text)=>{const e=document.createElement(tag);if(css)e.style.cssText=css;if(text!==undefined)e.textContent=text;return e};
  const btnCss='color:#111;background:#f4f4f4;border:1px solid #888;border-radius:4px;padding:6px 10px;min-height:32px;font:inherit;cursor:pointer;touch-action:manipulation';
  const root=el('section','height:100%;width:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;position:relative'),
   bar=el('div','display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 8px;color:inherit'),
   toggle=el('button',btnCss),note=el('span','min-width:0'),stage=el('div','flex:1;min-height:0;position:relative;overflow:hidden'),
   panel=el('div','display:none;position:absolute;left:8px;top:44px;z-index:20;box-sizing:border-box;width:min(360px,calc(100% - 16px));max-height:min(70%,480px);flex-direction:column;gap:6px;padding:8px;background:#f4f4f4;color:#111;border:1px solid #666;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.4)'),
   quick=el('div','display:flex;gap:6px;flex-wrap:wrap'),count=el('div','font-size:13px'),
   filter=el('input','box-sizing:border-box;width:100%;padding:6px;font:inherit;color:#111;background:#fff;border:1px solid #888;border-radius:4px'),
   list=el('div','overflow:auto;min-height:60px;flex:1 1 auto;border:1px solid #bbb;background:#fff;border-radius:4px;-webkit-overflow-scrolling:touch'),
   empty=el('p','margin:8px;font-size:13px','No parts match this filter.');
  const panelId='fcstd-parts-'+Math.random().toString(36).slice(2,8);panel.id=panelId;
  toggle.type='button';toggle.setAttribute('aria-haspopup','true');toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',panelId);toggle.title='Choose which parts of the FreeCAD document to show';
  panel.setAttribute('role','group');panel.setAttribute('aria-label','Parts to show');
  filter.type='search';filter.placeholder='Filter parts…';filter.setAttribute('aria-label','Filter parts by name');count.setAttribute('aria-live','polite');
  const mk=(label,fn,title)=>{const b=el('button',btnCss,label);b.type='button';if(title)b.title=title;b.addEventListener('click',fn);return b};
  const bAll=mk('All',()=>{selected.clear();for(let i=0;i<total;i++)selected.add(i);changed()},'Show every part'),
   bNone=mk('None',()=>{selected.clear();changed()},'Hide every part'),
   bVis=mk('Only visible',()=>{selected.clear();for(const i of fileVisible)selected.add(i);if(!selected.size)for(let i=0;i<total;i++)selected.add(i);changed()},'Show the parts that are visible in the original file');
  quick.append(bAll,bNone,bVis);
  if(total>FILTER_FROM)panel.append(quick,count,filter,list);else panel.append(quick,count,list);
  bar.append(toggle,note);root.append(bar,stage,panel);container.append(root);
  note.textContent='Stored BREP solid preview · no parametric editing'+(manifest.warnings.length?' · partial: '+manifest.warnings.join('; '):'');
  // Part list: only the manifest is used; rows are built in chunks so a document with thousands of parts stays responsive.
  let shown=[],rendered=0,needle='';
  const rows=new Map();
  function row(i){const p=parts[i],lab=el('label','display:flex;gap:8px;align-items:center;padding:8px;min-height:24px;cursor:pointer;border-bottom:1px solid #eee;overflow-wrap:anywhere'),cb=el('input','flex:none;width:18px;height:18px');cb.type='checkbox';cb.dataset.i=String(i);cb.checked=selected.has(i);
   const t=el('span','min-width:0',p.label||p.name);t.title=p.name;lab.append(cb,t);
   if(p.label&&p.name&&p.label!==p.name)t.append(el('small','color:#666;margin-left:6px','['+p.name+']'));
   if(!p.visible)t.append(el('small','color:#666;margin-left:6px','(hidden in file)'));rows.set(i,cb);return lab}
  function more(){const end=Math.min(shown.length,rendered+CHUNK),f=document.createDocumentFragment();for(;rendered<end;rendered++)f.append(row(shown[rendered]));list.append(f)}
  function rebuild(){rows.clear();list.replaceChildren();shown=[];const n=needle.toLowerCase();for(let i=0;i<total;i++){if(!n||((parts[i].label||'')+' '+parts[i].name).toLowerCase().includes(n))shown.push(i)}rendered=0;list.scrollTop=0;if(!shown.length)list.append(empty);else more()}
  list.addEventListener('scroll',()=>{if(rendered<shown.length&&list.scrollTop+list.clientHeight>list.scrollHeight-200)more()});
  list.addEventListener('change',e=>{const cb=e.target;if(!(cb instanceof HTMLInputElement))return;const i=Number(cb.dataset.i);if(cb.checked)selected.add(i);else selected.delete(i);changed(true)});
  let ft=0;filter.addEventListener('input',()=>{clearTimeout(ft);ft=setTimeout(()=>{needle=filter.value.trim();rebuild()},120)});
  function summary(){toggle.textContent='Parts ('+selected.size+'/'+total+')';count.textContent=selected.size+' of '+total+' shown'}
  function setOpen(o,focus){panel.style.display=o?'flex':'none';toggle.setAttribute('aria-expanded',String(o));if(o){if(!list.firstChild)rebuild();if(focus)(list.querySelector('input')||toggle).focus();}else if(focus)toggle.focus()}
  toggle.addEventListener('click',()=>setOpen(panel.style.display==='none',true));
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false,true)}});
  const outside=e=>{if(panel.style.display!=='none'&&!panel.contains(e.target)&&!toggle.contains(e.target))setOpen(false,false)};document.addEventListener('pointerdown',outside,true);
  let current=null,closed=false,timer=0;
  function stop(){if(!current)return;const c=current;current=null;c.controller.abort();try{c.dispose?.()}finally{c.host.remove()}}
  function message(text){stage.querySelectorAll('[data-fcstd-msg]').forEach(n=>n.remove());if(!text)return;const m=el('p','margin:12px;color:#ddd;font:14px sans-serif',text);m.dataset.fcstdMsg='1';m.setAttribute('role','status');stage.append(m)}
  function changed(fromRow){summary();if(!fromRow)for(const [i,cb] of rows)cb.checked=selected.has(i);clearTimeout(timer);timer=setTimeout(()=>void load(),150)}
  async function load(initial=false){
   clearTimeout(timer);stop();message('');if(closed)return;
   const chosen=parts.filter((p,i)=>selected.has(i));
   if(!chosen.length){message('Select at least one part to show it.');return;}
   if(chosen.length>MAX_PARTS){message('Too many parts selected at once (limit '+MAX_PARTS.toLocaleString('en-US')+'). Uncheck some parts.');return;}
   const controller=new AbortController(),host=document.createElement('div');host.style.cssText='width:100%;height:100%;position:relative';stage.append(host);const c={controller,host,dispose:null};current=c;
   try{c.dispose=await exchange(file,host,{signal:controller.signal,fcstdParts:chosen});if(closed||current!==c){c.dispose?.();return;}}
   catch(e){if(initial)throw e;if(!controller.signal.aborted&&!closed&&current===c){host.replaceChildren();const msg=document.createElement('p');msg.textContent='FCStd: '+(e?.message||String(e));host.append(msg);}}
  }
  function close(){if(closed)return;closed=true;clearTimeout(timer);clearTimeout(ft);document.removeEventListener('pointerdown',outside,true);signal?.removeEventListener('abort',close);stop();root.remove();}
  signal?.addEventListener('abort',close,{once:true});summary();
  if(signal?.aborted){close();signal.throwIfAborted();}try{await load(true);signal?.throwIfAborted();return close;}catch(e){close();throw e;}
 }
 registry.set('fcstd',mount);
})();
