// Assembly navigation for the code viewer: hyperlinks on branch targets, caller lists, per-procedure folding, back/forward.
// All heavy work (index, resolution, caller scan) happens in asm-worker.mjs; this file only draws. MIT, original code.
import {parseAsmLine,branchOf,procIdentity} from './asm-core.mjs?v=f2a5f52e';
const CSS='.asm-link{cursor:pointer;text-decoration:underline dotted rgba(160,185,230,.5);text-underline-offset:2px;border-radius:2px}.asm-link:hover,.asm-link:focus{text-decoration-color:currentColor;background:rgba(124,156,255,.18);outline:0}'
 +'.asm-fold{position:absolute;left:0;top:-5px;width:32px;height:32px;border:0;background:none;color:#8da2c0;font:16px/32px system-ui;cursor:pointer;padding:0;z-index:1;user-select:none;touch-action:manipulation}.asm-fold:hover{color:#fff;background:rgba(124,156,255,.18)}'
 +'.asm-chip,.asm-sum{margin-left:14px;font:11px system-ui;padding:1px 7px;border:1px solid #4a5d78;border-radius:9px;background:#212b3a;color:#b9c9de;cursor:pointer;white-space:nowrap;user-select:none}.asm-chip:hover,.asm-sum:hover{background:#2e3d54;color:#fff}'
 +'.asm-pop{position:absolute;z-index:30;background:#1c2432;border:1px solid #6b86a8;border-radius:6px;box-shadow:0 6px 24px #000a;max-width:min(560px,94%);min-width:240px;font:12px system-ui;color:#dfe6f0}.asm-pop h4{margin:0;padding:7px 10px;font:600 12px system-ui;background:#26324a;border-radius:6px 6px 0 0;display:flex;gap:8px;align-items:center}.asm-pop h4 span{flex:1}'
 +'.asm-pop ul{list-style:none;margin:0;padding:0;max-height:min(260px,40vh);overflow:auto}.asm-pop li button{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid #2b3647;color:inherit;padding:7px 10px;font:12px ui-monospace,Consolas,monospace;cursor:pointer;white-space:pre;overflow:hidden;text-overflow:ellipsis}.asm-pop li button:hover{background:#2e3d54}.asm-pop p{margin:0;padding:8px 10px;color:#aab8cb}';
export function createAsmNav(env){
 const {root,bar,view,pre,status}=env;
 let worker=null,active=false,gen=0,P={s:new Uint32Array(1024),e:new Uint32Array(1024),n:0},allCollapsed=false,flip=new Set(),res=new Map(),inflight=new Set(),done=false,seq=0,waiting=new Map(),back=[],fwd=[],hl={row:0,until:0,timer:0},counts=new Map(),pop=null,popId=0,renderTimer=0,startTimer=0,fill=0,failed='';
 const parsed=new WeakMap();
 const style=document.createElement('style');style.textContent=CSS;root.append(style);
 const box=document.createElement('span');box.style.cssText='display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap';box.hidden=true;
 const mk=(t,title,fn)=>{const b=document.createElement('button');b.textContent=t;b.title=title;b.onclick=fn;box.append(b);return b};
 const backBtn=mk('Back','Go back to where you were (Alt+Left)',()=>void step(-1)),fwdBtn=mk('Forward','Go forward (Alt+Right)',()=>void step(1));
 const colAll=mk('Collapse all','Fold every procedure (Ctrl+Shift+Alt+[)',()=>setAll(true)),expAll=mk('Expand all','Unfold every procedure (Ctrl+Shift+Alt+])',()=>setAll(false));
 const prog=document.createElement('span');prog.style.cssText='font:12px system-ui;color:#aebbd0';prog.setAttribute('aria-live','polite');box.append(prog);bar.append(box);
 backBtn.disabled=fwdBtn.disabled=true;
 const setProg=t=>{prog.textContent=t};
 function teardown(){clearTimeout(startTimer);clearTimeout(fill);clearTimeout(renderTimer);if(worker){try{worker.postMessage({type:'close'})}catch{}worker.terminate();worker=null}for(const w of waiting.values())w(null);waiting.clear();closePop()}
 function reset(){
  teardown();gen++;const my=gen;P.n=0;allCollapsed=false;flip.clear();res.clear();inflight.clear();done=false;back.length=0;fwd.length=0;counts.clear();failed='';updateNav();setProg('');
  active=env.getLang()==='assembly';box.hidden=!active;if(!active)return;
  const f=env.getSource();if(!f||!f.size)return;
  setProg('Indexing procedures… 0%');
  startTimer=setTimeout(()=>{if(my!==gen)return;try{worker=new Worker(new URL('./asm-worker.mjs?v=70e66a34',import.meta.url),{type:'module'});worker.onmessage=onMsg;worker.onerror=worker.onmessageerror=e=>{e?.preventDefault?.();if(my!==gen)return;try{worker?.terminate()}catch{}worker=null;for(const w of waiting.values())w(null);waiting.clear();inflight.clear();fail('Navigation is not available in this browser.')};worker.postMessage({type:'open',file:f})}catch{fail('Navigation is not available in this browser.')}},250);
 }
 function fail(t){failed=t;setProg(t);done=true}
 function grow(){if(P.n<P.s.length)return;const s=new Uint32Array(P.s.length*2),e=new Uint32Array(P.e.length*2);s.set(P.s);e.set(P.e);P.s=s;P.e=e}
 function onMsg({data:m}){
  if(m.t==='progress')setProg('Indexing procedures… '+m.pct+'%');
  else if(m.t==='procs'){for(let i=0;i<m.s.length;i++){grow();P.s[P.n]=m.s[i];P.e[P.n]=m.e[i];P.n++}later()}
  else if(m.t==='done'){done=true;setProg(m.procs.toLocaleString()+' procedure'+(m.procs===1?'':'s')+' · '+m.labels.toLocaleString()+' labels'+(m.truncated?' (the first part of a very large label set)':''));for(const [k,v] of res)if(v&&!v.line&&!v.why)res.delete(k);decorate();if(allCollapsed||flip.size)refresh()}
  else if(m.t==='unavailable'){fail(m.reason);}
  else if(m.t==='resolved'){const w=waiting.get(m.id);waiting.delete(m.id);if(w)w(m.out)}
  else if(m.t==='callers'||m.t==='cprog'){const w=waiting.get('c'+m.id);if(w)w(m)}
 }
 const later=()=>{clearTimeout(renderTimer);renderTimer=setTimeout(()=>{decorate();if(allCollapsed)refresh()},300)};
 // ---- procedure table ----
 function procAt(row){let lo=0,hi=P.n-1,r=-1;while(lo<=hi){const m=(lo+hi)>>1;if(P.s[m]<=row){r=m;lo=m+1}else hi=m-1}return r>=0&&row<=P.e[r]?r:-1}
 const collapsed=i=>allCollapsed?!flip.has(i):flip.has(i);
 const hiddenIdx=row=>{if(!active||!P.n)return -1;const i=procAt(row);return i>=0&&row>P.s[i]&&collapsed(i)?i:-1};
 const hidden=row=>hiddenIdx(row)>=0;
 const skip=n=>{const i=hiddenIdx(n);return i>=0?P.e[i]+1:n};
 const skipBack=n=>{const i=hiddenIdx(n);return i>=0?P.s[i]:n};
 function topRow(){const top=view.getBoundingClientRect().top;for(const el of pre.children)if(el.getBoundingClientRect().bottom>top)return +el.dataset.row;return +(pre.firstElementChild?.dataset.row||1)}
 function refresh(){const r=topRow(),i=procAt(r);return env.draw(i>=0&&collapsed(i)?P.s[i]:r)}
 function setAll(c){if(!active)return;allCollapsed=c;flip.clear();void refresh()}
 function toggle(i){
  const wasC=collapsed(i);if(flip.has(i))flip.delete(i);else flip.add(i);
  if(wasC){const pg=env.getPage();const k=pg?.rows.findIndex(x=>x.row===P.s[i]);if(k>=0&&pg.rows[k+1]?.row===P.s[i]+1)env.render();else void env.draw(P.s[i])}
  else{env.render();view.dispatchEvent(new Event('scroll'))}
 }
 // ---- navigation ----
 function updateNav(){backBtn.disabled=!back.length;fwdBtn.disabled=!fwd.length}
 async function show(row){
  let opened=false;const i=procAt(row);
  if(i>=0&&row>P.s[i]&&collapsed(i)){if(allCollapsed)flip.add(i);else flip.delete(i);opened=true}
  let el=opened?null:pre.querySelector('[data-row="'+row+'"]');
  if(el)el.scrollIntoView({block:'center',behavior:'smooth'});
  else{await env.draw(Math.max(1,row-6));el=pre.querySelector('[data-row="'+row+'"]');if(el)el.scrollIntoView({block:'center'})}
  mark(row);
 }
 function mark(row){clearTimeout(hl.timer);hl.row=row;hl.until=performance.now()+1500;applyHl();hl.timer=setTimeout(()=>{hl.row=0;for(const el of pre.children)if(el.dataset.hl){el.style.background='';delete el.dataset.hl}},1550)}
 function applyHl(){if(!hl.row||performance.now()>hl.until)return;const el=pre.querySelector('[data-row="'+hl.row+'"]');if(el){el.style.background='rgba(124,156,255,.38)';el.dataset.hl='1'}}
 async function go(row,from){view.focus({preventScroll:true});back.push(from??topRow());if(back.length>200)back.shift();fwd.length=0;updateNav();closePop();await show(row)}
 async function step(d){const from=d<0?back:fwd,to=d<0?fwd:back;if(!from.length)return;const cur=topRow();to.push(cur);const r=from.pop();updateNav();closePop();await show(r)}
 const onKey=e=>{
  if(!active||!root.isConnected||root.getClientRects().length===0)return;const tg=e.target;if(tg&&tg!==document.body&&tg!==document.documentElement&&!root.contains(tg))return;if(tg?.closest?.('textarea,input,select'))return;
  if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();void step(e.key==='ArrowLeft'?-1:1);return}
  if(e.key==='Escape'&&pop){closePop();return}
  if(e.ctrlKey&&e.shiftKey&&(e.code==='BracketLeft'||e.code==='BracketRight')){e.preventDefault();if(e.altKey){setAll(e.code==='BracketLeft');return}const i=procAt(topRow());if(i>=0){const c=collapsed(i);if((e.code==='BracketLeft')!==c)toggle(i)}}
 };
 document.addEventListener('keydown',onKey);
 // ---- decoration ----
 const info=line=>{let p=parsed.get(line);if(!p){const r=parseAsmLine(line.text);p={r,b:branchOf(r)};parsed.set(line,p)}return p};
 function wrap(boxEl,a,b,cls){
  const kids=[...boxEl.childNodes].filter(n=>!n.classList?.contains('asm-add'));let pos=0;const mid=[];
  for(const k of kids){const t=k.textContent,len=t.length,s=pos,e=pos+len;pos=e;if(e<=a||s>=b||!len)continue;
   if(s>=a&&e<=b){mid.push(k);continue}
   const i0=Math.max(a,s)-s,i1=Math.min(b,e)-s,mkn=x=>{if(k.nodeType===3)return document.createTextNode(x);const c=k.cloneNode(false);c.textContent=x;return c};
   const parts=[];if(i0>0)parts.push(mkn(t.slice(0,i0)));const inner=mkn(t.slice(i0,i1));parts.push(inner);if(i1<len)parts.push(mkn(t.slice(i1)));k.replaceWith(...parts);mid.push(inner);
  }
  if(!mid.length)return null;const w=document.createElement('span');w.className=cls;mid[0].before(w);w.append(...mid);return w;
 }
 function visibleText(boxEl){let s='';for(const n of boxEl.childNodes)if(!n.classList?.contains('asm-add'))s+=n.textContent;return s}
 const keyOf=(line,t)=>line.physical+'|'+t.form+'|'+(t.name||t.hex)+'|'+(t.dir||'');
 function decorate(){
  if(!active||!env.getPage()?.rows.length)return;
  const pg=env.getPage(),rows=new Map(pg.rows.map(x=>[x.row,x]));const need=[];
  for(const el of pre.children){
   const line=rows.get(+el.dataset.row);if(!line||line.continuation||line.segment)continue;
   const num=el.firstChild,text=el.children[1];if(!num||!text)continue;
   num.style.width='116px';el.style.position='relative';
   const {r,b}=info(line),pi=P.n?procAt(line.physical):-1,isStart=pi>=0&&P.s[pi]===line.physical;
   if(isStart&&!el.querySelector('.asm-fold')){
    const c=collapsed(pi),f=document.createElement('button');f.className='asm-fold asm-add';f.textContent=c?'▸':'▾';f.title=c?'Expand this procedure':'Collapse this procedure';f.setAttribute('aria-label',f.title);f.onclick=e=>{e.stopPropagation();toggle(pi)};el.append(f);
    if(c){const sm=document.createElement('span');sm.className='asm-sum asm-add';sm.textContent='▸ '+(procIdentity(line.text).name||'procedure')+' … '+(P.e[pi]-P.s[pi]).toLocaleString()+' lines';sm.title='Click to expand';sm.onclick=()=>toggle(pi);text.append(sm)}
   }
   if(isStart&&!text.querySelector('.asm-callers')){const ch=chip(P.s[pi]);text.append(ch)}
   if(b&&b.kind==='ret'&&pi>=0&&!text.querySelector('.asm-callers')&&!isStart){text.append(chip(P.s[pi]))}
   if(b&&b.tgt&&!el.dataset.link&&visibleText(text)===(line.text||' ')){
    const t=b.tgt;
    if(t.form==='dyn'){const w=wrap(text,t.start,t.end,'asm-dyn');if(w){w.title='Target is computed at run time';el.dataset.link='1'}continue}
    const key=keyOf(line,t),v=res.get(key);
    if(v===undefined){if(!worker)continue;if(!inflight.has(key)){inflight.add(key);need.push({key,ref:line.physical,form:t.form,name:t.name,hex:t.hex,dir:t.dir})}continue}
    if(v.pending)continue;
    el.dataset.link='1';
    if(v.line){const w=wrap(text,t.start,t.end,'asm-link');if(w){w.tabIndex=0;w.setAttribute('role','link');w.title='Line '+v.line+(v.proc?' · '+v.proc:'')+'\n'+v.text+'\n(Click to jump)';const tgt=v.line,from=line.physical;w.onclick=e=>{if(!window.getSelection()?.isCollapsed)return;e.preventDefault();void go(tgt,from)};w.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void go(tgt,from)}}}}
    else{const w=wrap(text,t.start,t.end,'asm-dyn');if(w)w.title=v.why==='dyn'?'Target is computed at run time':v.why==='partial'?'This target was not indexed (the file has more labels than navigation can hold).':'External symbol'}
   }
  }
  if(need.length)request(need);
 }
 async function request(items){
  if(!worker)return;const id=++seq;const out=await new Promise(r=>{waiting.set(id,r);worker.postMessage({type:'resolve',id,items:items.map(({key,...x})=>x)})});
  for(const it of items)inflight.delete(it.key);if(!out)return;
  if(res.size>20000)res.clear();
  items.forEach((it,i)=>{const o=out[i];if(!o)return;if(o.pending){res.delete(it.key);return}res.set(it.key,o)});
  decorate();applyHl();
 }
 // ---- callers popover ----
 function chip(start){const c=document.createElement('span');c.className='asm-chip asm-callers asm-add';c.setAttribute('role','button');c.tabIndex=0;const n=counts.get(start);c.textContent='↩ callers'+(n!=null?' ('+n+')':'');c.title='Show where this procedure is called from';c.onclick=e=>{e.stopPropagation();void openCallers(start,c)};c.onkeydown=e=>{if(e.key==='Enter')void openCallers(start,c)};return c}
 function closePop(){if(pop){pop.remove();pop=null}if(popId){waiting.delete('c'+popId);try{worker?.postMessage({type:'cancel'})}catch{}}popId=0}
 async function openCallers(start,chipEl){
  closePop();if(!worker)return;
  const p=document.createElement('div');p.className='asm-pop';p.setAttribute('role','dialog');const h=document.createElement('h4'),title=document.createElement('span'),x=document.createElement('button');x.textContent='✕';x.title='Close';x.setAttribute('aria-label','Close');x.style.cssText='background:none;border:0;color:inherit;cursor:pointer;font-size:14px;padding:2px 6px';x.onclick=closePop;h.append(title,x);
  const body=document.createElement('div'),info0=document.createElement('p');info0.textContent='Searching callers… 0%';body.append(info0);p.append(h,body);root.append(p);pop=p;
  const rr=root.getBoundingClientRect(),cr=chipEl.getBoundingClientRect();p.style.left=Math.max(4,Math.min(cr.left-rr.left,rr.width-Math.min(rr.width-8,420)-4))+'px';p.style.top=Math.max(4,Math.min(cr.bottom-rr.top+4,rr.height-220))+'px';
  title.textContent='Callers';
  const id=++seq;popId=id;
  const result=await new Promise(r=>{waiting.set('c'+id,m=>{if(!m)return r(null);if(m.t==='cprog'){info0.textContent='Searching callers… '+m.pct+'%';return}waiting.delete('c'+id);r(m)});worker.postMessage({type:'callers',id,line:start})});
  if(pop!==p)return;
  if(!result||result.error){body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'Callers could not be searched in this file.'}));return}
  counts.set(start,result.total);chipEl.textContent='↩ callers ('+result.total+')';
  title.textContent='Callers of '+(result.name||'this procedure')+' ('+result.total.toLocaleString()+')';
  if(!result.items.length){body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'No calls to this procedure were found in this file.'}));return}
  const ul=document.createElement('ul');for(const it of result.items){const li=document.createElement('li'),b=document.createElement('button');b.textContent='line '+it.line+(it.kind==='jump'?' (jump)':'')+'  '+it.text.trim();b.onclick=()=>{const from=topRow();closePop();void go(it.line,from)};li.append(b);ul.append(li)}
  body.replaceChildren(ul);if(result.total>result.items.length){const n=document.createElement('p');n.textContent='Showing the first '+result.items.length+' of '+result.total.toLocaleString()+'.';body.append(n)}
 }
 // ---- hooks used by viewer.mjs ----
 function afterRender(){if(!active)return;decorate();applyHl();if(P.n&&(allCollapsed||flip.size)&&view.scrollHeight-view.clientHeight<500){clearTimeout(fill);fill=setTimeout(()=>view.dispatchEvent(new Event('scroll')),0)}}
 function afterNote(){
  if(!active||!P.n)return;const pg=env.getPage();if(!pg?.rows.length)return;const a=pg.rows[0].row,z=pg.rows.at(-1).row;let n=0;
  for(let i=Math.max(0,procAt(a)),k=0;i<P.n&&P.s[i]<=z&&k<2048;i++,k++){if(!collapsed(i))continue;const lo=Math.max(P.s[i]+1,a),hi=Math.min(P.e[i],z);if(hi>=lo)n+=hi-lo+1}
  if(n)status.textContent+=' · '+n.toLocaleString()+' line'+(n===1?'':'s')+' hidden in collapsed procedures';
 }
 function dispose(){document.removeEventListener('keydown',onKey);teardown();gen++;active=false;style.remove();box.remove()}
 return {reset,hidden,skip,skipBack,afterRender,afterNote,dispose};
}
