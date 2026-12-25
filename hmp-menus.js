(()=>{
const $=id=>document.getElementById(id);
const menus=[...document.querySelectorAll('.menu')];
const closeMenus=()=>menus.forEach(m=>m.open=false);
const openDialog=id=>{closeMenus();const d=$(id);if(id==='settings'&&document.querySelector('[data-dialog="settings"]')?.disabled)return;if(!d.open){if(id==='playlist')d.show();else d.showModal()}};
for(const m of menus)m.querySelector('summary').addEventListener('click',()=>{for(const n of menus)if(n!==m)n.open=false});
for(const label of document.querySelectorAll('.file-command')){label.tabIndex=0;label.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();label.click()}});label.addEventListener('click',()=>{setTimeout(closeMenus,0)})}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.menu'))closeMenus()});
for(const b of document.querySelectorAll('[data-click]'))b.addEventListener('click',()=>{closeMenus();$(b.dataset.click).click()});
for(const b of document.querySelectorAll('[data-dialog]'))b.addEventListener('click',()=>openDialog(b.dataset.dialog));
$('playlist').addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();$('playlist').close()}});
$('dlg-media-editor').addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();globalThis.hmpTools?.close?.('media-editor')}});
document.addEventListener('keydown',e=>{const d=$('dlg-media-editor');if(e.key!=='Escape'||e.defaultPrevented||!d?.open||d.contains(e.target)||e.target.closest?.('dialog'))return;e.preventDefault();globalThis.hmpTools?.close?.('media-editor')});
for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>b.closest('dialog').close());
function key(code){document.dispatchEvent(new KeyboardEvent('keydown',{code,bubbles:true,cancelable:true}))}
for(const b of document.querySelectorAll('[data-key]'))b.addEventListener('click',()=>{closeMenus();key(b.dataset.key)});
document.addEventListener('keydown',e=>{if(document.querySelector('dialog[open]:not(#playlist):not(.hmp-offline-banner)'))return;if(e.key==='Escape'&&menus.some(m=>m.open)){e.stopImmediatePropagation();closeMenus();return}if(e.ctrlKey&&e.code==='KeyO'){e.preventDefault();e.stopImmediatePropagation();(document.body.hasAttribute('data-hmp-record-audio')?$('rec-audio-exit'):$('midi')).click();return}if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)||e.target.isContentEditable)return;const mapped={Digit1:'KeyP',Digit2:'KeyA',Digit3:'KeyS',Digit4:'KeyR',Digit5:'ArrowUp',Digit6:'ArrowDown'}[e.code];if(mapped){e.preventDefault();e.stopImmediatePropagation();key(mapped)}},true);
$('fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen?.().catch(()=>{})};
new MutationObserver(()=>{for(const b of document.querySelectorAll('[data-click="wav"]'))b.disabled=$('wav').disabled}).observe($('wav'),{attributes:true,attributeFilter:['disabled']});
for(const b of document.querySelectorAll('[data-click="wav"]'))b.disabled=$('wav').disabled;

// Move every window by its title bar (all <dialog>s with a .caption, also ones created later, and the lyrics notice).
// One delegated pointer handler: mouse, pen and touch; the window always stays fully inside the page; buttons in the bar keep working.
{
const HOME=['position','left','top','right','bottom','margin','transform','width'],moved=new Set();
const vw=()=>document.documentElement.clientWidth,vh=()=>document.documentElement.clientHeight;
const shown=el=>el.isConnected&&(el.tagName==='DIALOG'?el.open:!el.hidden);
const fit=(el,l,t)=>{const r=el.getBoundingClientRect();
 el.style.left=Math.round(Math.max(0,Math.min(vw()-r.width,l)))+'px';el.style.top=Math.round(Math.max(0,Math.min(vh()-r.height,t)))+'px'};
const reset=el=>{const h=el._hmpHome;if(h)for(const p of HOME)el.style.setProperty(p,h[p]);moved.delete(el);ro.unobserve(el)};
const ro=new ResizeObserver(list=>{for(const x of list){const el=x.target;if(moved.has(el)&&shown(el)){const r=el.getBoundingClientRect();fit(el,r.left,r.top)}}});
let drag=null;
document.addEventListener('pointerdown',e=>{
 if(e.button!==0||e.isPrimary===false||!e.target.closest)return;
 const grip=e.target.closest('dialog>.caption,#hmp-note');if(!grip)return;
 if(grip.classList.contains('caption')&&e.target.closest('button,a,input,select,textarea'))return;
 const el=grip.closest('dialog')||grip,r=el.getBoundingClientRect();
 if(!el._hmpHome){el._hmpHome={};for(const p of HOME)el._hmpHome[p]=el.style.getPropertyValue(p)}
 drag={el,grip,id:e.pointerId,dx:e.clientX-r.left,dy:e.clientY-r.top,x0:e.clientX,y0:e.clientY,go:false,notice:el===grip};
 try{grip.setPointerCapture(e.pointerId)}catch{}
 if(!drag.notice)e.preventDefault();
});
document.addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.id)return;
 if(!drag.go){if(Math.hypot(e.clientX-drag.x0,e.clientY-drag.y0)<(drag.notice?5:1))return;
  const el=drag.el,r=el.getBoundingClientRect();drag.go=true;
  Object.assign(el.style,{position:'fixed',right:'auto',bottom:'auto',margin:'0',transform:'none',left:r.left+'px',top:r.top+'px'});
  if(drag.notice)el.style.width=r.width+'px';
  moved.add(el);ro.observe(el)}
 fit(drag.el,e.clientX-drag.dx,e.clientY-drag.dy);
});
const end=e=>{if(!drag||e.pointerId!==drag.id)return;const d=drag;drag=null;try{d.grip.releasePointerCapture(d.id)}catch{}
 if(d.go&&d.notice){const stop=ev=>{ev.stopPropagation();ev.preventDefault()};addEventListener('click',stop,true);setTimeout(()=>removeEventListener('click',stop,true),40)}};
for(const t of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(t,end);
// after the browser window changes size: keep open windows inside it; closed ones go back to their normal place
addEventListener('resize',()=>{for(const el of [...moved]){if(!el.isConnected)moved.delete(el);else if(shown(el)){const r=el.getBoundingClientRect();fit(el,r.left,r.top)}else reset(el)}});
window.hmpResetWindowPosition=reset;
}
})();
// Paint (File > Tools > Paint): only this small loader is part of the page; Paint itself loads when it is first opened.
(()=>{
if(!document.querySelector('[data-tool="paint"]'))return;
const d=document.createElement('dialog');d.id='dlg-paint';d.setAttribute('aria-label','Paint');
const msg=document.createElement('p');msg.className='pt-loading';msg.setAttribute('role','status');msg.textContent='Loading Paint…';
const shut=document.createElement('button');shut.type='button';shut.textContent='Close';shut.hidden=true;shut.onclick=()=>globalThis.hmpTools?.close?.('paint');
d.append(msg,shut);document.body.append(d);
let api=null,loading=null;
const load=()=>loading||=Promise.all([new Promise(res=>{const l=document.createElement('link');l.rel='stylesheet';l.href='./visual-viewers/paint/paint.css?v=7fe98f55';l.onload=l.onerror=res;document.head.append(l)}),import('./visual-viewers/paint/paint.mjs?v=a2235004')]).then(([,m])=>api=m.mount(d)).catch(e=>{console.error('[paint]',e);loading=null;msg.textContent='Paint could not start. Reload the page and try again.';shut.hidden=false;return null});
const reg=()=>globalThis.hmpTools?.register('paint',{open(){load().then(a=>{if(a&&d.open)a.onOpen()})},close(){api?.onClose()},beforeClose:()=>api?api.confirmClose():true});
if(!reg())addEventListener('DOMContentLoaded',reg,{once:true});
// other parts of HMP can open a picture file in Paint: hmpPaint.open(file)
globalThis.hmpPaint={open(file){globalThis.hmpTools?.open('paint');return load().then(a=>a&&file?a.openFile(file):a)}};
})();
