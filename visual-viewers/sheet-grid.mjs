// Spreadsheet-style grid (no pages, no paper): column letters, row numbers, selection, pan and zoom.
// Virtualised: only the cells near the viewport exist in the DOM, whatever the size of the sheet.
// The data comes from a provider (see sheet-view.mjs); this file knows nothing about file formats.
const RH=20,HDR_H=24,SB=12,MARGIN_R=20,MARGIN_C=10,MAXCOPY=200000;
const LEVELS=[25,33,50,67,75,80,90,100,110,125,150,175,200,250,300,400];
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function colName(n){let s='';n++;while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s}
export function parseAddress(a){const m=/^\s*\$?([A-Za-z]{1,6})\$?(\d{1,9})\s*$/.exec(a||'');if(!m)return null;let c=0;for(const ch of m[1].toUpperCase())c=c*26+ch.charCodeAt(0)-64;return {r:+m[2]-1,c:c-1}}
const compact=n=>n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e4?Math.round(n/1e3)+'K':n.toLocaleString('en-US');
const CSS=`
.hsg{position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;background:#fff;color:#202124;font:13px/1.2 "Segoe UI",Calibri,system-ui,-apple-system,sans-serif;user-select:none;-webkit-user-select:none}
.hsg *{box-sizing:border-box}
.hsg-bar{flex:none;display:flex;align-items:center;gap:6px;padding:4px 6px;background:#f8f9fa;border-bottom:1px solid #dadce0;min-width:0}
.hsg-bar button,.hsg-foot button{font:inherit;border:1px solid #dadce0;background:#fff;color:#202124;border-radius:4px;padding:2px 9px;min-height:24px;cursor:pointer}
.hsg-bar button:hover,.hsg-foot button:hover{background:#eef3fd}
.hsg-bar button[aria-pressed=true]{background:#d3e3fd;border-color:#1a73e8;color:#0b57d0}
.hsg-name{width:84px;flex:none;font:inherit;border:1px solid #dadce0;border-radius:4px;padding:2px 6px;min-height:24px;text-align:center;user-select:text;-webkit-user-select:text;background:#fff;color:#202124}
.hsg-content{flex:1;min-width:0;font:inherit;border:1px solid #dadce0;border-radius:4px;padding:2px 8px;min-height:24px;background:#fff;color:#202124;user-select:text;-webkit-user-select:text;text-overflow:ellipsis}
.hsg-body{position:relative;flex:1;min-height:0;overflow:hidden;touch-action:none;background:#fff;outline:0}
.hsg-clip{position:absolute;overflow:hidden}
.hsg-layer{position:absolute;left:0;top:0;will-change:transform}
.hsg-cells{--rh:20px;--fs:13px}
.hsg-cells .hl{position:absolute;left:0;top:0;pointer-events:none;background-image:repeating-linear-gradient(to bottom,transparent 0,transparent calc(var(--rh) - 1px),#d9d9d9 calc(var(--rh) - 1px),#d9d9d9 var(--rh))}
.hsg-cells .vl{position:absolute;top:0;width:1px;background:#d9d9d9;pointer-events:none}
.hsg-cells .c{position:absolute;height:var(--rh);line-height:calc(var(--rh) - 1px);padding:0 3px;overflow:hidden;white-space:pre;text-overflow:clip;font-size:var(--fs);border-right:1px solid #d9d9d9;border-bottom:1px solid #d9d9d9;background:#fff}
.hsg-cells .c.m{z-index:1}
.hsg-cells .c.w{white-space:pre-wrap;line-height:1.2}
.hsg-hdr{position:absolute;left:0;top:0}
.hsg-hdr .h{position:absolute;text-align:center;font-size:12px;font-weight:600;color:#5f6368;background:#f3f3f3;border-right:1px solid #c7c7c7;border-bottom:1px solid #c7c7c7;overflow:hidden;white-space:nowrap}
.hsg-hdr .h.s{background:#e1e5ea;color:#202124}
.hsg-hdr .h.a{background:#1a73e8;color:#fff;border-color:#1a73e8}
.hsg-corner{position:absolute;left:0;top:0;background:#f3f3f3;border-right:1px solid #c7c7c7;border-bottom:1px solid #c7c7c7;cursor:pointer;z-index:3}
.hsg-corner:after{content:"";position:absolute;right:3px;bottom:3px;border:6px solid transparent;border-right-color:#b4b4b4;border-bottom-color:#b4b4b4}
.hsg-colclip{box-shadow:0 1px 3px rgba(60,64,67,.25);z-index:2}
.hsg-rowclip{box-shadow:1px 0 3px rgba(60,64,67,.25);z-index:2}
.hsg-pics{position:absolute;left:0;top:0;right:0;bottom:0;overflow:hidden;pointer-events:none;z-index:3}
.hsg-pics img{position:absolute;max-width:none;user-select:none;-webkit-user-drag:none}
.hsg-sel{position:absolute;pointer-events:none;border:1px solid #1a73e8;background:rgba(26,115,232,.12);z-index:4}
.hsg-act{position:absolute;pointer-events:none;border:2px solid #1a73e8;z-index:5}
.hsg-vb,.hsg-hb{position:absolute;background:#f1f3f4;z-index:6}
.hsg-vb{right:0;width:12px}.hsg-hb{bottom:0;height:12px}
.hsg-th{position:absolute;background:#bdc1c6;border-radius:6px;min-height:24px;min-width:24px}
.hsg-th:hover,.hsg-th.d{background:#80868b}
.hsg-vb .hsg-th{left:2px;right:2px}.hsg-hb .hsg-th{top:2px;bottom:2px}
.hsg-foot{flex:none;display:flex;align-items:center;gap:8px;padding:0 6px;background:#f8f9fa;border-top:1px solid #dadce0;min-height:30px;min-width:0;flex-wrap:wrap}
.hsg-tabs{display:flex;gap:2px;overflow-x:auto;flex:1 1 120px;min-width:0;padding-top:2px}
.hsg-tab{flex:none;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:4px 14px;border:0;border-bottom:3px solid transparent;background:transparent;font:inherit;color:#5f6368;cursor:pointer;border-radius:0}
.hsg-tab:hover{background:#eceff1}
.hsg-tab[aria-selected=true]{color:#0b57d0;border-bottom-color:#1a73e8;background:#fff;font-weight:600}
.hsg-info{flex:0 1 auto;color:#5f6368;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.hsg-zoom{display:flex;align-items:center;gap:2px}
.hsg-zoom button{padding:0 8px}
.hsg-toast{position:absolute;left:50%;bottom:44px;transform:translateX(-50%);background:rgba(32,33,36,.92);color:#fff;padding:6px 14px;border-radius:6px;font-size:12px;z-index:9;pointer-events:none;max-width:90%}
.hsg-cells .c.e{background-image:linear-gradient(225deg,#1a73e8 0,#1a73e8 5px,transparent 5px)}
.hsg-ed{position:absolute;z-index:8;border:2px solid #1a73e8;background:#fff;color:#202124;font:inherit;padding:0 3px;margin:0;outline:0;box-shadow:0 2px 8px rgba(0,0,0,.25);user-select:text;-webkit-user-select:text}
.hsg-edits{display:none;align-items:center;gap:6px;font-size:12px;color:#0b57d0;flex:none}
.hsg-edits.on{display:flex}
.hsg-edits button{padding:0 8px;min-height:22px}
.hsg-kb{position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0;resize:none;overflow:hidden;pointer-events:none}
`;
const live=new Set();
// Screen point -> {kind:'cell', sheet, row, col, dx, dy} (0-based cell, offset inside it in pt at 100%), or null when the point is not over a cell of a mounted sheet.
const OVB=typeof CSS!=='undefined'&&!!CSS.supports&&CSS.supports('object-view-box','inset(10%)');   // a crop drawn by the browser itself where it can
export function pictureTarget(clientX,clientY){for(const g of [...live].reverse()){const r=g.hit(clientX,clientY);if(r)return r}return null}
// On-screen rectangle of a cell (current zoom and scroll), or null when that sheet is not the one shown.
export function cellBoxRect(sheet,row,col){for(const g of [...live].reverse()){const r=g.box(sheet,row,col);if(r)return r}return null}
export function mountGrid(container,provider,{signal,title='Sheet'}={}){
 const el=(t,c,p)=>{const e=document.createElement(t);if(c)e.className=c;if(p)p.append(e);return e};
 const root=el('section','hsg');root.setAttribute('aria-label',title);const style=el('style','',root);style.textContent=CSS;
 // toolbar
 const bar=el('div','hsg-bar',root),hand=el('button','',bar);hand.textContent='✋ Hand';hand.title='Hand tool: drag to move around the sheet (or hold Space, or use the middle mouse button)';hand.setAttribute('aria-pressed','false');
 const nameBox=el('input','hsg-name',bar);nameBox.setAttribute('aria-label','Cell address');nameBox.value='A1';nameBox.spellcheck=false;
 const content=el('input','hsg-content',bar);content.setAttribute('aria-label','Cell content (type here to edit the selected cell)');content.spellcheck=false;
 // grid body
 const body=el('div','hsg-body',root);body.tabIndex=-1;
 const corner=el('div','hsg-corner',body),colClip=el('div','hsg-clip hsg-colclip',body),rowClip=el('div','hsg-clip hsg-rowclip',body),cellClip=el('div','hsg-clip',body);
 const colLayer=el('div','hsg-layer hsg-hdr',colClip),rowLayer=el('div','hsg-layer hsg-hdr',rowClip),cells=el('div','hsg-layer hsg-cells',cellClip);
 const picLayer=el('div','hsg-pics',cellClip),selEl=el('div','hsg-sel',cellClip),actEl=el('div','hsg-act',cellClip);selEl.hidden=actEl.hidden=true;
 const vb=el('div','hsg-vb',body),vth=el('div','hsg-th',vb),hb=el('div','hsg-hb',body),hth=el('div','hsg-th',hb);
 const ed=el('input','hsg-ed',cellClip);ed.hidden=true;ed.spellcheck=false;ed.autocomplete='off';ed.setAttribute('aria-label','Edit cell');
 const kb=el('textarea','hsg-kb',body);kb.setAttribute('aria-label','Spreadsheet keyboard input');kb.readOnly=false;kb.spellcheck=false;kb.autocapitalize='off';
 // footer
 const foot=el('div','hsg-foot',root),tabs=el('div','hsg-tabs',foot),editsEl=el('span','hsg-edits',foot),info=el('span','hsg-info',foot),zoomBox=el('span','hsg-zoom',foot);
 tabs.setAttribute('role','tablist');info.setAttribute('role','status');
 const zout=el('button','',zoomBox),zval=el('button','',zoomBox),zin=el('button','',zoomBox);zout.textContent='−';zin.textContent='+';zval.textContent='100%';zout.title='Zoom out';zin.title='Zoom in';zval.title='Reset zoom to 100%';zout.setAttribute('aria-label','Zoom out');zin.setAttribute('aria-label','Zoom in');
 container.append(root);
 // ---- state
 let curG=0,editing=null,editCount=0,undoStack=[],redoStack=[],editChain=Promise.resolve(),z=1,rh=RH,hdrW=40,vw=100,vh=100,sx=0,sy=0,sheet=0,meta=null,rows=0,cols=0,final=false,dRows=1,dCols=1,maxRows=1048576,maxCols=16384;
 let lz=new Float64Array(2),colW={},defW=64,merges=[],wins=[],gen=0,seq=0,inflight=null,loadTimer=0,raf=0,destroyed=false,toastT=0;
 let sel={ar:0,ac:0,fr:0,fc:0,mode:'cell'},handTool=false,spaceDown=false,drag=null,buf=null,cellsDirty=true,hdrDirty=true,styleCss=[],hover=null;
 const pointers=new Map();let pinch=null,edgeTimer=0,lastPt=null;
 let picList=[],picR=0,picC=0;const picUrls=new Map(),picImgs=new Map();   // pictures the file already holds (shown lazily)
 const toast=t=>{let n=body.querySelector('.hsg-toast');if(!n)n=el('div','hsg-toast',body);n.textContent=t;clearTimeout(toastT);toastT=setTimeout(()=>n.remove(),2600)};
 // ---- geometry
 const wOf=c=>colW[c]??defW;
 function relayout(){
  rh=Math.max(4,Math.round(RH*z));
  dRows=Math.max(100,Math.min(maxRows,Math.max(rows+MARGIN_R,picR+2)));dCols=Math.max(26,Math.min(maxCols,Math.max(cols+MARGIN_C,picC+2)));
  if(lz.length!==dCols+1)lz=new Float64Array(dCols+1);
  for(let c=0;c<dCols;c++)lz[c+1]=lz[c]+Math.max(2,Math.round(wOf(c)*z));
  const digits=String(dRows).length;hdrW=Math.max(36,digits*8+18);
  const bw=body.clientWidth,bh=body.clientHeight;vw=Math.max(10,bw-hdrW-SB);vh=Math.max(10,bh-HDR_H-SB);
  corner.style.cssText=`width:${hdrW}px;height:${HDR_H}px`;
  colClip.style.cssText=`left:${hdrW}px;top:0;width:${vw}px;height:${HDR_H}px`;rowClip.style.cssText=`left:0;top:${HDR_H}px;width:${hdrW}px;height:${vh}px`;
  cellClip.style.cssText=`left:${hdrW}px;top:${HDR_H}px;width:${vw}px;height:${vh}px`;
  vb.style.cssText=`top:${HDR_H}px;height:${vh}px`;hb.style.cssText=`left:${hdrW}px;width:${vw}px`;
  cells.style.setProperty('--rh',rh+'px');cells.style.setProperty('--fs',Math.max(6,13*z)+'px');
  cellsDirty=hdrDirty=true;
 }
 const contentW=()=>lz[dCols],contentH=()=>dRows*rh;
 function clamp(){sx=Math.max(0,Math.min(sx,Math.max(0,contentW()-vw)));sy=Math.max(0,Math.min(sy,Math.max(0,contentH()-vh)))}
 function colAt(x){let a=0,b=dCols-1;if(x<=0)return 0;while(a<b){const m=(a+b+1)>>1;if(lz[m]<=x)a=m;else b=m-1}return a}
 const rowAt=y=>Math.max(0,Math.min(dRows-1,Math.floor(y/rh)));
 // ---- data
 const win=(r,c)=>{for(let i=wins.length-1;i>=0;i--){const w=wins[i];if(w.sheet===sheet&&r>=w.r1&&r<=w.r2&&c>=w.c1&&c<=w.c2)return w}return null};
 const cellAt=(r,c)=>{for(let i=wins.length-1;i>=0;i--){const w=wins[i];if(w.sheet===sheet&&r>=w.r1&&r<=w.r2&&c>=w.c1&&c<=w.c2)return w.map.get(r*32768+c)||null}return null};
 function view(){return {ra:rowAt(sy),rb:rowAt(sy+vh),ca:colAt(sx),cb:colAt(sx+vw)}}
 function need(){
  const v=view(),vr=v.rb-v.ra+1,vc=v.cb-v.ca+1,mr=Math.max(12,vr>>1),mc=Math.max(3,vc>>1);
  let r1=Math.max(0,v.ra-mr),r2=Math.min(dRows-1,v.rb+mr),c1=Math.max(0,v.ca-mc),c2=Math.min(dCols-1,v.cb+mc);
  for(const m of merges){if(m[0]-1<=v.rb&&m[2]-1>=v.ra&&m[1]-1<=v.cb&&m[3]-1>=v.ca){if(v.ra-(m[0]-1)<400)r1=Math.min(r1,m[0]-1);if(v.ca-(m[1]-1)<60)c1=Math.min(c1,m[1]-1)}}
  r2=Math.min(r2,Math.max(0,rows-1));c2=Math.min(c2,Math.max(0,cols-1));
  return {r1:r1+1,r2:r2+1,c1:c1+1,c2:c2+1};
 }
 function ensureData(){
  if(destroyed||!rows||!cols)return;const n=need();if(n.r1>n.r2||n.c1>n.c2)return;
  if(wins.some(w=>w.g===curG&&w.sheet===sheet&&w.q.r1<=n.r1&&w.q.r2>=n.r2&&w.q.c1<=n.c1&&w.q.c2>=n.c2))return;
  if(inflight&&inflight.g===curG&&inflight.sheet===sheet&&inflight.q.r1<=n.r1&&inflight.q.r2>=n.r2&&inflight.q.c1<=n.c1&&inflight.q.c2>=n.c2)return;
  if(!loadTimer)loadTimer=setTimeout(()=>{loadTimer=0;if(destroyed)return;const q=need();if(q.r1<=q.r2&&q.c1<=q.c2)load(q)},35);
 }
 async function load(q){
  if(destroyed)return;const my=++seq,g=gen,sh=sheet;
  if(inflight){try{provider.cancel(inflight.id)}catch{}}
  const req={id:my,q,sheet:sh,g:curG},gg=curG;inflight=req;
  try{
   const r=await provider.read(sh,q.r1,q.r2,q.c1,q.c2,my);
   if(destroyed||g!==gen||sh!==sheet)return;
   const map=new Map();for(const c of r.cells)map.set((c[0]-1)*32768+(c[1]-1),c);
   // (r,c) are stored 0-based in the key; the cell array keeps the file's 1-based numbers
   if(gg===curG)wins=wins.filter(w=>w.g===gg);wins.push({sheet:sh,g:gg,q,r1:q.r1-1,r2:q.r2-1,c1:q.c1-1,c2:q.c2-1,map});if(wins.length>6)wins.shift();
   if(inflight===req)inflight=null;cellsDirty=true;schedule();updateContent();ensureData();
  }catch(e){if(inflight===req)inflight=null;if(e?.aborted)return;if(!destroyed&&g===gen)toast('Part of this sheet could not be shown. Scroll a little to try again.')}
 }
 // ---- drawing
 function styleOf(i){if(!i)return '';let s=styleCss[i];if(s===undefined){const t=provider.styles?.[i];s='';if(t){if(t.b)s+='font-weight:700;';if(t.i)s+='font-style:italic;';if(t.u)s+='text-decoration:underline;';if(t.k)s+='color:'+t.k+';';if(t.g)s+='background:'+t.g+';'}styleCss[i]=s}return s}
 function buildCells(){
  const v=view(),BM=Math.max(12,(v.rb-v.ra)>>1),BC=3;
  const R0=Math.max(0,v.ra-BM),R1=Math.min(dRows-1,v.rb+BM),C0=Math.max(0,v.ca-BC),C1=Math.min(dCols-1,v.cb+BC);
  buf={R0,R1,C0,C1};const ox=lz[C0],oy=R0*rh,W=lz[C1+1]-ox,H=(R1-R0+1)*rh;
  let h=`<div class="hl" style="width:${W}px;height:${H}px"></div>`;
  for(let c=C0;c<=C1;c++)h+=`<i class="vl" style="left:${lz[c+1]-ox-1}px;height:${H}px"></i>`;
  const ms=[];for(const m of merges)if(m[0]-1<=R1&&m[2]-1>=R0&&m[1]-1<=C1&&m[3]-1>=C0){ms.push(m);if(ms.length>400)break}
  const covered=(r,c)=>{for(const m of ms)if(r>=m[0]-1&&r<=m[2]-1&&c>=m[1]-1&&c<=m[3]-1)return true;return false};
  const seen=new Set(),tiny=rh<9;
  const paint=(cell,r,c,wpx,hpx,cls)=>{
   const st=provider.styles?.[cell[4]]||null;let al=cell[3];const a=al==='r'?'right':al==='c'?'center':'left';
   const left=lz[c]-ox,top=(r-R0)*rh;
   h+=`<div class="c${cls}${st&&st.w?' w':''}${cell[5]===1?' e':''}" style="left:${left}px;top:${top}px;width:${wpx}px;${hpx?'height:'+hpx+'px;':''}text-align:${a};${tiny?'background:#e8eaed;':''}${styleOf(cell[4])}">${tiny?'':esc(cell[2])}</div>`;
  };
  for(let i=wins.length-1;i>=0;i--){const w=wins[i];if(w.sheet!==sheet)continue;
   for(const cell of w.map.values()){const r=cell[0]-1,c=cell[1]-1;if(r<R0||r>R1||c<C0||c>C1)continue;const k=r*32768+c;if(seen.has(k))continue;seen.add(k);
    if(ms.length&&covered(r,c)){continue}
    paint(cell,r,c,lz[c+1]-lz[c]-1,0,'');
   }}
  for(const m of ms){
   const r=m[0]-1,c=m[1]-1;const a=cellAt(r,c);const r2=Math.min(m[2]-1,R1+1000000),c2=Math.min(m[3]-1,C1);
   const left=lz[c]-ox,top=(r-R0)*rh,w=lz[Math.min(m[3],dCols)]-lz[c]-1,hh=(m[2]-m[0]+1)*rh-1;
   const cell=a||[r+1,c+1,'','',0];const st=provider.styles?.[cell[4]]||null;const al=cell[3]==='r'?'right':cell[3]==='c'?'center':'left';
   h+=`<div class="c m${st&&st.w?' w':''}" style="left:${left}px;top:${top}px;width:${w}px;height:${hh}px;text-align:${al};line-height:${rh-1}px;${styleOf(cell[4])}">${esc(cell[2])}</div>`;
  }
  cells.innerHTML=h;cellsDirty=false;hdrDirty=true;
 }
 function selRange(){
  let {ar,ac,fr,fc,mode}=sel;let r1=Math.min(ar,fr),r2=Math.max(ar,fr),c1=Math.min(ac,fc),c2=Math.max(ac,fc);
  if(mode==='col'){r1=0;r2=dRows-1}else if(mode==='row'){c1=0;c2=dCols-1}else if(mode==='all'){r1=0;r2=dRows-1;c1=0;c2=dCols-1}
  return {r1,r2,c1,c2};
 }
 function buildHeaders(){
  if(!buf)return;const {R0,R1,C0,C1}=buf,ox=lz[C0],s=selRange(),mode=sel.mode;
  let h='';for(let c=C0;c<=C1;c++){const inSel=c>=s.c1&&c<=s.c2,cls=inSel?(mode==='col'||mode==='all'?' a':' s'):'';h+=`<div class="h${cls}" style="left:${lz[c]-ox}px;width:${lz[c+1]-lz[c]}px;height:${HDR_H}px;line-height:${HDR_H-1}px">${colName(c)}</div>`}
  colLayer.innerHTML=h;h='';
  for(let r=R0;r<=R1;r++){const inSel=r>=s.r1&&r<=s.r2,cls=inSel?(mode==='row'||mode==='all'?' a':' s'):'';h+=`<div class="h${cls}" style="top:${(r-R0)*rh}px;width:${hdrW}px;height:${rh}px;line-height:${rh-1}px;font-size:${rh<14?Math.max(7,rh-4):12}px">${r+1}</div>`}
  rowLayer.innerHTML=h;hdrDirty=false;
 }
 function drawSel(){
  const s=selRange(),x1=lz[s.c1]-sx,x2=lz[Math.min(dCols,s.c2+1)]-sx,y1=s.r1*rh-sy,y2=(s.r2+1)*rh-sy;
  const L=Math.max(-3,x1),T=Math.max(-3,y1),R=Math.min(vw+3,x2),B=Math.min(vh+3,y2);
  const single=s.r1===s.r2&&s.c1===s.c2&&sel.mode==='cell';
  if(R<=L||B<=T||single){selEl.hidden=true}else{selEl.hidden=false;selEl.style.cssText=`left:${L}px;top:${T}px;width:${R-L}px;height:${B-T}px`}
  const ar=sel.mode==='cell'?sel.ar:s.r1,ac=sel.mode==='cell'?sel.ac:s.c1;
  // active cell: the anchor, or the first cell of a column/row selection
  const ax=lz[ac]-sx,ay=ar*rh-sy,aw=lz[ac+1]-lz[ac],ah=rh;
  if(ax+aw<0||ay+ah<0||ax>vw||ay>vh)actEl.hidden=true;else{actEl.hidden=false;actEl.style.cssText=`left:${ax-1}px;top:${ay-1}px;width:${aw+1}px;height:${ah+1}px`}
 }
 function drawBars(){
  const cw=contentW(),ch=contentH();
  if(ch<=vh+1)vth.style.display='none';else{vth.style.display='';const th=Math.max(24,vh*vh/ch),pos=(sy/(ch-vh))*(vh-th);vth.style.top=pos+'px';vth.style.height=th+'px'}
  if(cw<=vw+1)hth.style.display='none';else{hth.style.display='';const tw=Math.max(24,vw*vw/cw),pos=(sx/(cw-vw))*(vw-tw);hth.style.left=pos+'px';hth.style.width=tw+'px'}
 }
 function frame(){
  raf=0;if(destroyed)return;
  if(!body.clientWidth||!body.clientHeight)return;
  clamp();const v=view();
  if(cellsDirty||!buf||v.ra<buf.R0||v.rb>buf.R1||v.ca<buf.C0||v.cb>buf.C1)buildCells();
  if(hdrDirty)buildHeaders();
  const tx=lz[buf.C0]-sx,ty=buf.R0*rh-sy;
  cells.style.transform=`translate(${tx}px,${ty}px)`;colLayer.style.transform=`translateX(${tx}px)`;rowLayer.style.transform=`translateY(${ty}px)`;
  drawSel();drawBars();drawPics();positionEditor();ensureData();
 }
 function schedule(){if(!raf&&!destroyed)raf=requestAnimationFrame(frame)}
 function scrollBy(dx,dy){const ox=sx,oy=sy;sx+=dx;sy+=dy;clamp();if(sx!==ox||sy!==oy)schedule()}
 function scrollTo(x,y){sx=x;sy=y;clamp();schedule()}
 // ---- pictures that are already in the file: only the ones near the view get an <img>, and their bytes are fetched on demand
 const PXPT=4/3;   // file px per pt
 const colX=c=>c<=dCols?lz[c]:lz[dCols]+(c-dCols)*Math.max(2,Math.round(wOf(c)*z));
 function picRect(p){
  if(p.abs)return {x:p.abs.x*PXPT*z,y:p.abs.y*PXPT*z,w:Math.max(2,p.w*PXPT*z),h:Math.max(2,p.h*PXPT*z)};   // anchored to the sheet, not to a cell
  const x1=colX(p.col)+p.dx*PXPT*z,y1=p.row*rh+p.dy*PXPT*z;
  if(p.to)return {x:x1,y:y1,w:Math.max(2,colX(p.to.col)+p.to.dx*PXPT*z-x1),h:Math.max(2,p.to.row*rh+p.to.dy*PXPT*z-y1)};
  return {x:x1,y:y1,w:p.w*PXPT*z,h:p.h*PXPT*z};
 }
 function dropPic(key){const im=picImgs.get(key);if(im){im.remove();picImgs.delete(key)}const u=picUrls.get(key);if(u){URL.revokeObjectURL(u);picUrls.delete(key)}}
 function clearPics(){for(const k of [...picImgs.keys(),...picUrls.keys()])dropPic(k)}
 let picLoad=Promise.resolve();
 function loadPictures(i){return picLoad=loadPictures0(i)}
 async function loadPictures0(i){
  picList=[];picR=picC=0;clearPics();
  if(!provider.pictures)return;
  let l;try{l=await provider.pictures(i)}catch{return}
  if(destroyed||sheet!==i||!l?.length)return;
  picList=l;for(const p of l){
   if(p.abs){picR=Math.max(picR,Math.ceil((p.abs.y+p.h)*PXPT/RH)+1);let c=0,x=0;const xe=(p.abs.x+p.w)*PXPT;while(x<xe&&c<maxCols){x+=wOf(c);c++}picC=Math.max(picC,c+1);continue}
   picR=Math.max(picR,(p.to?p.to.row:p.row)+1);picC=Math.max(picC,(p.to?p.to.col:p.col)+1)}
  const kx=sx,ky=sy;relayout();sx=kx;sy=ky;schedule();
 }
 function drawPics(){
  if(!picList.length){if(picImgs.size)clearPics();return}
  const keep=new Set();
  picList.forEach((p,k)=>{
   const r=picRect(p),x=r.x-sx,y=r.y-sy;if(x>vw||y>vh||x+r.w<0||y+r.h<0)return;
   const key=sheet+':'+k;keep.add(key);let im=picImgs.get(key);
   if(!im){
    im=new Image();im.alt=p.name||'Picture';im.draggable=false;picImgs.set(key,im);picLayer.append(im);
    const have=picUrls.get(key);
    if(have)im.src=have;else{const sh=sheet;provider.picture(sheet,k).then(res=>{if(!res||destroyed||!picImgs.has(key)||sh!==sheet){return}const u=URL.createObjectURL(new Blob([res.data],{type:res.mime}));picUrls.set(key,u);im.src=u}).catch(()=>{})}
   }
   im.style.cssText=`left:${x}px;top:${y}px;width:${r.w}px;height:${r.h}px`;
   {const c=p.crop;if(c&&(c.l||c.t||c.r||c.b)){
    const ins=`inset(${c.t*100}% ${c.r*100}% ${c.b*100}% ${c.l*100}%)`;
    if(OVB)im.style.objectViewBox=ins;
    else{ // no object-view-box (Firefox): draw the whole picture, scaled so the kept part fills the box, and clip it to that part
     const fw=r.w/Math.max(0.05,1-c.l-c.r),fh=r.h/Math.max(0.05,1-c.t-c.b);
     im.style.cssText=`left:${x-c.l*fw}px;top:${y-c.t*fh}px;width:${fw}px;height:${fh}px;clip-path:${ins}`;
    }}}
  });
  for(const [key,im] of picImgs)if(!keep.has(key)){im.style.display='none';if(picImgs.size>40)dropPic(key)}else im.style.display='';
 }
 // ---- selection helpers
 const addr=()=>{const s=selRange();if(sel.mode==='col')return colName(s.c1)+(s.c1!==s.c2?':'+colName(s.c2):'');if(sel.mode==='row')return (s.r1+1)+(s.r1!==s.r2?':'+(s.r2+1):'');if(sel.mode==='all')return 'A1';const a=colName(s.c1)+(s.r1+1);return s.r1===s.r2&&s.c1===s.c2?a:a+':'+colName(s.c2)+(s.r2+1)};
 function updateContent(){
  const r=sel.mode==='cell'||sel.mode==='all'?sel.ar:selRange().r1,c=sel.mode==='cell'||sel.mode==='all'?sel.ac:selRange().c1,cell=cellAt(r,c);
  if(document.activeElement!==content)content.value=cell?(cell[6]??cell[2]):'';updateKb();
 }
 function selectionText(max){
  const s=selRange(),r2=Math.min(s.r2,Math.max(0,rows-1)),c2=Math.min(s.c2,Math.max(0,cols-1));
  if((r2-s.r1+1)*(c2-s.c1+1)>max)return null;
  const out=[];for(let r=s.r1;r<=r2;r++){const line=[];for(let c=s.c1;c<=c2;c++){const w=win(r,c);if(!w)return null;const x=w.map.get(r*32768+c);line.push(x?tsvCell(x[2]):'')}out.push(line.join('\t'))}
  return out.join('\n');
 }
 const tsvCell=t=>/[\t\n\r"]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;
 function updateKb(){const t=selectionText(400);kb.value=t??content.value??'';try{kb.select()}catch{}}
 function setSel(ar,ac,fr,fc,mode='cell',reveal=true){
  ar=Math.max(0,Math.min(dRows-1,ar));ac=Math.max(0,Math.min(dCols-1,ac));fr=Math.max(0,Math.min(dRows-1,fr));fc=Math.max(0,Math.min(dCols-1,fc));
  sel={ar,ac,fr,fc,mode};hdrDirty=true;
  if(document.activeElement!==nameBox)nameBox.value=addr();
  if(reveal)reveal2(mode==='cell'?fr:selRange().r1,mode==='cell'?fc:selRange().c1);
  updateContent();schedule();
 }
 function reveal2(r,c){
  const top=r*rh,bot=top+rh,l=lz[c],rr=lz[c+1];
  if(top<sy)sy=top;else if(bot>sy+vh)sy=bot-vh;
  if(l<sx)sx=l;else if(rr>sx+vw)sx=rr-vw;
  clamp();schedule();
 }
 // ---- zoom
 function setZoom(nz,ax=vw/2,ay=vh/2){
  nz=Math.max(0.25,Math.min(4,nz));if(Math.abs(nz-z)<1e-4)return;
  const lx=(sx+ax)/z,ly=(sy+ay)/z;z=nz;relayout();sx=lx*z-ax;sy=ly*z-ay;clamp();zval.textContent=Math.round(z*100)+'%';schedule();
 }
 const stepZoom=dir=>{const pct=z*100;let i;if(dir>0){i=LEVELS.findIndex(l=>l>pct+0.5);if(i<0)i=LEVELS.length-1}else{i=LEVELS.length-1-[...LEVELS].reverse().findIndex(l=>l<pct-0.5);if(i>=LEVELS.length)i=0}setZoom(LEVELS[i]/100)};
 zin.onclick=()=>stepZoom(1);zout.onclick=()=>stepZoom(-1);zval.onclick=()=>setZoom(1);
 hand.onclick=()=>{handTool=!handTool;hand.setAttribute('aria-pressed',String(handTool));body.style.cursor=handTool?'grab':'';kb.focus({preventScroll:true})};
 // ---- pointer input
 const rel=e=>{const b=body.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top}};
 function hitRegion(p){if(p.x<hdrW&&p.y<HDR_H)return 'corner';if(p.y<HDR_H)return 'col';if(p.x<hdrW)return 'row';return 'cell'}
 function borderCol(p){ // column whose right border is near the pointer (header strip)
  const x=p.x-hdrW+sx,c=colAt(x);for(const k of [c,c-1]){if(k>=0&&k<dCols&&Math.abs(lz[k+1]-x)<=4)return k}return -1;
 }
 const startPan=e=>{drag={t:'pan',x:e.clientX,y:e.clientY,sx0:sx,sy0:sy};body.style.cursor='grabbing'};
 body.addEventListener('pointerdown',e=>{
  if(e.target===vth||e.target===hth||e.target===vb||e.target===hb||e.target===ed)return;
  if(e.button===2)return;
  const p=rel(e);kb.focus({preventScroll:true});
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,t:e.timeStamp,x0:e.clientX,y0:e.clientY});
  try{body.setPointerCapture(e.pointerId)}catch{}
  if(pointers.size===2){const [a,b]=[...pointers.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y),z0:z};drag=null;e.preventDefault();return}
  if(e.button===1||handTool||spaceDown||e.pointerType==='touch'){e.preventDefault();startPan(e);drag.touch=e.pointerType==='touch';drag.p0=p;return}
  const reg=hitRegion(p);
  if(reg==='corner'){setSel(0,0,0,0,'all',false);e.preventDefault();return}
  if(reg==='col'){const bc=borderCol(p);if(bc>=0){drag={t:'resize',c:bc,x:e.clientX,w0:wOf(bc)};e.preventDefault();return}const c=colAt(p.x-hdrW+sx);if(e.shiftKey&&sel.mode==='col')setSel(0,sel.ac,0,c,'col',false);else setSel(0,c,0,c,'col',false);drag={t:'col'};e.preventDefault();return}
  if(reg==='row'){const r=rowAt(p.y-HDR_H+sy);if(e.shiftKey&&sel.mode==='row')setSel(sel.ar,0,r,0,'row',false);else setSel(r,0,r,0,'row',false);drag={t:'row'};e.preventDefault();return}
  const r=rowAt(p.y-HDR_H+sy),c=colAt(p.x-hdrW+sx);
  if(e.shiftKey&&sel.mode==='cell')setSel(sel.ar,sel.ac,r,c,'cell',false);else setSel(r,c,r,c,'cell',false);
  drag={t:'cell'};lastPt=p;startEdge();e.preventDefault();
 });
 body.addEventListener('pointermove',e=>{
  if(pointers.has(e.pointerId)){const q=pointers.get(e.pointerId);q.x=e.clientX;q.y=e.clientY}
  if(pinch&&pointers.size>=2){const [a,b]=[...pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y),bb=body.getBoundingClientRect();setZoom(pinch.z0*d/Math.max(1,pinch.d),(a.x+b.x)/2-bb.left-hdrW,(a.y+b.y)/2-bb.top-HDR_H);e.preventDefault();return}
  const p=rel(e);
  if(!drag){const reg=hitRegion(p);const want=handTool||spaceDown?'grab':(reg==='col'&&borderCol(p)>=0)?'col-resize':'';if(body.style.cursor!==want)body.style.cursor=want;return}
  if(drag.t==='pan'){if(drag.touch&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>6)drag.moved=true;sx=drag.sx0-(e.clientX-drag.x);sy=drag.sy0-(e.clientY-drag.y);clamp();schedule();e.preventDefault();return}
  if(drag.t==='resize'){colW[drag.c]=Math.max(8,drag.w0+(e.clientX-drag.x)/z);const keep=sx;relayout();sx=keep;schedule();return}
  lastPt=p;dragSelect(p);
 });
 function dragSelect(p){
  if(!drag)return;
  if(drag.t==='cell'){const r=rowAt(p.y-HDR_H+sy),c=colAt(p.x-hdrW+sx);setSel(sel.ar,sel.ac,r,c,'cell',false)}
  else if(drag.t==='col'){const c=colAt(p.x-hdrW+sx);setSel(0,sel.ac,0,c,'col',false)}
  else if(drag.t==='row'){const r=rowAt(p.y-HDR_H+sy);setSel(sel.ar,0,r,0,'row',false)}
 }
 function startEdge(){clearInterval(edgeTimer);edgeTimer=setInterval(()=>{
  if(!drag||!lastPt||drag.t==='pan'||drag.t==='resize'){clearInterval(edgeTimer);return}
  let dx=0,dy=0;const p=lastPt;if(p.x>hdrW+vw)dx=(p.x-hdrW-vw)*0.5+4;else if(p.x<hdrW&&drag.t!=='row')dx=-((hdrW-p.x)*0.5+4);if(p.y>HDR_H+vh)dy=(p.y-HDR_H-vh)*0.5+4;else if(p.y<HDR_H&&drag.t!=='col')dy=-((HDR_H-p.y)*0.5+4);
  if(dx||dy){scrollBy(dx*2,dy*2);dragSelect(p)}
 },40)}
 const endDrag=e=>{
  const q=pointers.get(e.pointerId);pointers.delete(e.pointerId);if(pointers.size<2)pinch=null;
  if(drag&&drag.t==='pan'&&drag.touch&&!drag.moved&&q&&e.type==='pointerup'&&hitRegion(drag.p0)==='cell'){const p=drag.p0,r=rowAt(p.y-HDR_H+sy),c=colAt(p.x-hdrW+sx);const was=sel.ar===r&&sel.ac===c&&sel.mode==='cell';setSel(r,c,r,c,'cell',false);if(was)startEdit(null)}
  if(drag&&(pointers.size===0)){drag=null;clearInterval(edgeTimer);body.style.cursor=handTool||spaceDown?'grab':''}
 };
 body.addEventListener('pointerup',endDrag);body.addEventListener('pointercancel',endDrag);
 body.addEventListener('dblclick',e=>{if(e.target===ed)return;const p=rel(e);const reg=hitRegion(p);if(reg==='col'){const bc=borderCol(p);if(bc>=0)autofit(bc)}else if(reg==='cell'&&!handTool&&!spaceDown){const r=rowAt(p.y-HDR_H+sy),c=colAt(p.x-hdrW+sx);setSel(r,c,r,c,'cell',false);startEdit(null)}});
 function autofit(c){let n=0;for(const w of wins){if(w.sheet!==sheet)continue;for(const cell of w.map.values())if(cell[1]-1===c){let k=0;const t=cell[2];for(let i=0;i<t.length&&i<80;i++)k+=t.charCodeAt(i)>0x2e7f?2:1;if(k>n)n=k}}colW[c]=Math.min(400,Math.max(30,Math.round(n*7.4+14)));const keep=sx;relayout();sx=keep;schedule()}
 body.addEventListener('wheel',e=>{
  let dx=e.deltaX,dy=e.deltaY;if(e.deltaMode===1){dx*=20;dy*=20}else if(e.deltaMode===2){dx*=vw;dy*=vh}
  e.preventDefault();
  if(e.ctrlKey||e.metaKey){const p=rel(e);setZoom(z*Math.exp(-dy*0.0025),p.x-hdrW,p.y-HDR_H);return}
  if(e.shiftKey&&!dx){dx=dy;dy=0}
  scrollBy(dx,dy);
 },{passive:false});
 // scrollbars
 function barDrag(th,vert){
  th.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();th.setPointerCapture(e.pointerId);th.classList.add('d');const st={p:vert?e.clientY:e.clientX,s:vert?sy:sx};
   const mv=ev=>{const cw=vert?contentH():contentW(),view=vert?vh:vw,tr=view,thumb=Math.max(24,view*view/cw),k=(cw-view)/Math.max(1,tr-thumb),d=((vert?ev.clientY:ev.clientX)-st.p)*k;if(vert)scrollTo(sx,st.s+d);else scrollTo(st.s+d,sy)};
   const up=()=>{th.classList.remove('d');th.removeEventListener('pointermove',mv);th.removeEventListener('pointerup',up);th.removeEventListener('pointercancel',up)};
   th.addEventListener('pointermove',mv);th.addEventListener('pointerup',up);th.addEventListener('pointercancel',up)});
 }
 barDrag(vth,true);barDrag(hth,false);
 vb.addEventListener('pointerdown',e=>{if(e.target!==vb)return;const b=vth.getBoundingClientRect();scrollBy(0,(e.clientY<b.top?-1:1)*vh*0.9)});
 hb.addEventListener('pointerdown',e=>{if(e.target!==hb)return;const b=hth.getBoundingClientRect();scrollBy((e.clientX<b.left?-1:1)*vw*0.9,0)});
 // ---- keyboard
 const dataLastRow=()=>Math.max(0,rows-1),dataLastCol=()=>Math.max(0,cols-1);
 kb.addEventListener('keydown',e=>{
  const ctrl=e.ctrlKey||e.metaKey;let handled=true;
  const cur=sel.mode==='cell'?{r:sel.fr,c:sel.fc}:{r:selRange().r1,c:selRange().c1};
  const move=(r,c)=>{if(e.shiftKey&&sel.mode==='cell')setSel(sel.ar,sel.ac,r,c);else setSel(r,c,r,c)};
  const pg=Math.max(1,Math.floor(vh/rh)-1);
  switch(e.key){
   case 'ArrowLeft':move(cur.r,ctrl?0:Math.max(0,cur.c-1));break;
   case 'ArrowRight':move(cur.r,ctrl?dataLastCol():Math.min(dCols-1,cur.c+1));break;
   case 'ArrowUp':move(ctrl?0:Math.max(0,cur.r-1),cur.c);break;
   case 'ArrowDown':move(ctrl?dataLastRow():Math.min(dRows-1,cur.r+1),cur.c);break;
   case 'PageUp':move(Math.max(0,cur.r-pg),cur.c);break;
   case 'PageDown':move(Math.min(dRows-1,cur.r+pg),cur.c);break;
   case 'Home':move(ctrl?0:cur.r,0);break;
   case 'End':ctrl?move(dataLastRow(),dataLastCol()):move(cur.r,dataLastCol());break;
   case 'Tab':move(cur.r,e.shiftKey?Math.max(0,cur.c-1):Math.min(dCols-1,cur.c+1));break;
   case 'Enter':move(e.shiftKey?Math.max(0,cur.r-1):Math.min(dRows-1,cur.r+1),cur.c);break;
   case 'Escape':setSel(sel.ar,sel.ac,sel.ar,sel.ac);break;
   case ' ':if(!spaceDown){spaceDown=true;body.style.cursor='grab'}break;
   case 'a':case 'A':if(ctrl)setSel(0,0,0,0,'all',false);else handled=false;break;
   case '+':case '=':if(ctrl)stepZoom(1);else handled=false;break;
   case '-':case '_':if(ctrl)stepZoom(-1);else handled=false;break;
   case '0':if(ctrl)setZoom(1);else handled=false;break;
   case 'F2':startEdit(null);break;
   case 'Delete':case 'Backspace':clearSel();break;
   case 'z':case 'Z':if(ctrl){e.shiftKey?redo():undo()}else handled=false;break;
   case 'y':case 'Y':if(ctrl)redo();else handled=false;break;
   default:handled=false;
  }
  if(!handled&&!ctrl&&!e.altKey&&!editing){
   if(e.key.length===1){startEdit(e.key);handled=true}
   else if(e.key==='Process'||e.key==='Unidentified'||e.isComposing){startEdit('',{ime:true});handled=false}
  }
  if(handled){e.preventDefault();e.stopPropagation()}
  else if(ctrl)e.stopPropagation();
 });
 kb.addEventListener('keyup',e=>{if(e.key===' '){spaceDown=false;body.style.cursor=handTool?'grab':''}});
 kb.addEventListener('blur',()=>{spaceDown=false});
 kb.addEventListener('beforeinput',e=>e.preventDefault());
 kb.addEventListener('cut',e=>e.preventDefault());
 kb.addEventListener('paste',e=>{e.preventDefault();pasteText(e.clipboardData?.getData('text/plain')||'')});
 // copy: the selection as tab-separated text (Excel style quoting)
 async function copyAsync(){
  const s=selRange(),r2=Math.min(s.r2,Math.max(0,rows-1)),c2=Math.min(s.c2,Math.max(0,cols-1)),nr=r2-s.r1+1,nc=c2-s.c1+1;
  if(nr<1||nc<1)return '';
  const per=Math.max(1,Math.floor(4000/nc)),maxRows=Math.max(1,Math.floor(MAXCOPY/nc)),lastR=Math.min(r2,s.r1+maxRows-1),out=[];
  for(let a=s.r1;a<=lastR;a+=per){const b=Math.min(lastR,a+per-1);const r=await provider.read(sheet,a+1,b+1,s.c1+1,c2+1,++seq);const m=new Map();for(const c of r.cells)m.set((c[0]-1)*32768+c[1]-1,c[2]);
   for(let y=a;y<=b;y++){const line=[];for(let x=s.c1;x<=c2;x++)line.push(tsvCell(m.get(y*32768+x)??''));out.push(line.join('\t'))}}
  if(lastR<r2)toast('Copied the first '+(lastR-s.r1+1).toLocaleString('en-US')+' rows (the selection is very large).');
  return out.join('\n');
 }
 root.addEventListener('copy',e=>{
  if(e.target===nameBox||e.target===content){if(e.target.selectionStart!==e.target.selectionEnd)return}
  const t=selectionText(MAXCOPY);
  if(t!==null){e.clipboardData.setData('text/plain',t);e.preventDefault();toast('Copied');return}
  e.preventDefault();
  copyAsync().then(async tx=>{try{await navigator.clipboard.writeText(tx);toast('Copied')}catch{toast('Copy was blocked by the browser. Try a smaller selection.')}}).catch(()=>toast('Could not copy this selection.'));
 });
 nameBox.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'){const a=parseAddress(nameBox.value);if(a&&a.r<dRows&&a.c<dCols){setSel(a.r,a.c,a.r,a.c);kb.focus({preventScroll:true})}else{toast('Type a cell address such as B12.');nameBox.value=addr()}e.preventDefault()}else if(e.key==='Escape'){nameBox.value=addr();kb.focus({preventScroll:true})}});
 nameBox.addEventListener('focus',()=>nameBox.select());
 content.addEventListener('keydown',e=>e.stopPropagation());
 // ---- editing (values and formulas only; the file itself is never changed)
 const activeCell=()=>sel.mode==='cell'?{r:sel.ar,c:sel.ac}:{r:selRange().r1,c:selRange().c1};
 function positionEditor(){
  if(!editing)return;const x=lz[editing.c]-sx,y=editing.r*rh-sy,w=Math.max(lz[editing.c+1]-lz[editing.c],Math.min(260,vw-Math.max(0,x)));
  ed.style.cssText=`left:${x-1}px;top:${y-1}px;width:${w+1}px;height:${rh+1}px;font-size:${Math.max(9,13*z)}px`;
 }
 function startEdit(initial,opts={}){
  if(editing||destroyed)return;const {r,c}=activeCell();reveal2(r,c);
  const cell=cellAt(r,c),cur=cell?(cell[6]??cell[2]):'';
  editing={r,c,orig:cur};ed.hidden=false;ed.value=initial===null?cur:initial;positionEditor();
  ed.focus({preventScroll:true});const n=ed.value.length;try{ed.setSelectionRange(n,n)}catch{}
  try{ed.scrollIntoView({block:'nearest',inline:'nearest'})}catch{}
 }
 function endEdit(){editing=null;ed.hidden=true;ed.value=''}
 function commitEdit(dr,dc){
  if(!editing)return;const {r,c,orig}=editing,v=ed.value;endEdit();kb.focus({preventScroll:true});
  if(v!==orig)applyEdits([[sheet,r+1,c+1,v]]);
  if(dr||dc)setSel(r+dr,c+dc,r+dr,c+dc);else setSel(r,c,r,c,'cell',false);
 }
 ed.addEventListener('keydown',e=>{
  e.stopPropagation();
  if(e.key==='Enter'){e.preventDefault();commitEdit(e.shiftKey?-1:1,0)}
  else if(e.key==='Tab'){e.preventDefault();commitEdit(0,e.shiftKey?-1:1)}
  else if(e.key==='Escape'){e.preventDefault();endEdit();kb.focus({preventScroll:true})}
 });
 ed.addEventListener('blur',()=>{if(editing)commitEdit(0,0)});
 ed.addEventListener('input',()=>{content.value=ed.value});
 content.addEventListener('focus',()=>{content.select()});
 content.addEventListener('keydown',e=>{
  e.stopPropagation();
  if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();const {r,c}=activeCell(),cell=cellAt(r,c),cur=cell?(cell[6]??cell[2]):'';if(content.value!==cur)applyEdits([[sheet,r+1,c+1,content.value]]);kb.focus({preventScroll:true});setSel(r+(e.key==='Enter'?1:0),c+(e.key==='Tab'?(e.shiftKey?-1:1):0),r+(e.key==='Enter'?1:0),c+(e.key==='Tab'?(e.shiftKey?-1:1):0))}
  else if(e.key==='Escape'){updateContent();kb.focus({preventScroll:true})}
 });
 function refreshData(){curG++;cellsDirty=true;schedule()}
 function pushHistory(step){
  undoStack.push(step);redoStack=[];let total=0;for(const x of undoStack)total+=x.a.length;
  while(undoStack.length>1000||(total>300000&&undoStack.length>1)){total-=undoStack.shift().a.length}
 }
 let chip=null;
 function updateEditsUI(){
  // the same "Edited — Save as…" chip as the other documents (opens the Save As dialog)
  if(!chip){chip=el('button','hde-chip',root);if(getComputedStyle(root).position==='static')root.style.position='relative';chip.type='button';chip.textContent='Edited — Save as…';chip.title='Your changes are not saved yet. Press Ctrl+S or click here to save a new copy. The original file is not changed.';chip.style.cssText='position:absolute;right:16px;bottom:44px;z-index:9;font:13px system-ui,sans-serif;padding:5px 12px;border:1px solid #1a6fd6;border-radius:14px;background:#eaf3ff;color:#0d4a99;cursor:pointer;box-shadow:0 1px 4px #0003';chip.onclick=()=>document.getElementById('file-save-as')?.click()}
  chip.hidden=!(editCount>0);
  editsEl.classList.toggle('on',editCount>0||undoStack.length>0||redoStack.length>0);
  editsEl.textContent='';const t=el('span','',editsEl);t.textContent=editCount+(editCount===1?' cell edited':' cells edited');
  const mk=(txt,title,fn,off)=>{const b=el('button','',editsEl);b.textContent=txt;b.title=title;b.disabled=!!off;b.onclick=()=>{fn();kb.focus({preventScroll:true})}};
  mk('Undo','Undo the last change (Ctrl+Z)',undo,!undoStack.length);mk('Redo','Redo (Ctrl+Y)',redo,!redoStack.length);mk('Revert all','Discard all edits and show the original file',revertAll,!editCount);
 }
 function applyEdits(changes,record=true){
  if(!changes.length)return Promise.resolve();
  editChain=editChain.then(async()=>{
   try{
    const res=await provider.edit({changes});
    if(record)pushHistory({a:changes,b:changes.map((ch,i)=>[ch[0],ch[1],ch[2],res.before[i]])});
    editCount=res.count;
    if(res.ext&&res.ext.rows>rows||res.ext&&res.ext.cols>cols){rows=Math.max(rows,res.ext.rows);cols=Math.max(cols,res.ext.cols);const kx=sx,ky=sy;relayout();sx=kx;sy=ky}
    refreshData();updateEditsUI();updateContent();
   }catch(e){toast(e?.message&&e.limit?e.message:'This change could not be applied.')}
  });
  return editChain;
 }
 function undo(){const st=undoStack.pop();if(!st)return;redoStack.push(st);applyEdits(st.b,false)}
 function redo(){const st=redoStack.pop();if(!st)return;undoStack.push(st);applyEdits(st.a,false)}
 function revertAll(){editChain=editChain.then(async()=>{try{await provider.edit({clear:true});editCount=0;undoStack=[];redoStack=[];refreshData();updateEditsUI();updateContent()}catch{}})}
 function clearSel(){
  const s=selRange(),r2=Math.min(s.r2,Math.max(rows-1,0)),c2=Math.min(s.c2,Math.max(cols-1,0));
  if((r2-s.r1+1)*(c2-s.c1+1)>100000){toast('That selection is too large to clear at once.');return}
  const ch=[];for(let r=s.r1;r<=r2;r++)for(let c=s.c1;c<=c2;c++){const w=win(r,c);if(w&&!w.map.get(r*32768+c))continue;ch.push([sheet,r+1,c+1,''])}
  applyEdits(ch);
 }
 function parseTSV(t){
  const out=[];let row=[],f='',q=false,i=0;t=t.replace(/\r\n?/g,'\n');if(t.endsWith('\n'))t=t.slice(0,-1);
  for(;i<t.length;i++){const ch=t[i];
   if(q){if(ch==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=ch}
   else if(ch==='"'&&f==='')q=true;else if(ch==='\t'){row.push(f);f=''}else if(ch==='\n'){row.push(f);out.push(row);row=[];f=''}else f+=ch}
  row.push(f);out.push(row);return out;
 }
 function pasteText(t){
  if(!t||editing)return;const grid=parseTSV(t),{r,c}=activeCell(),ch=[];
  for(let i=0;i<grid.length;i++)for(let j=0;j<grid[i].length;j++){if(ch.length>=100000){toast('Only the first 100,000 pasted cells were used.');i=grid.length;break}
   if(r+i<dRows&&c+j<dCols)ch.push([sheet,r+i+1,c+j+1,grid[i][j]])}
  applyEdits(ch);
 }
 // ---- sheets
 function setInfo(){
  const n=provider.sheets[sheet]?.name||'Sheet';
  if(provider.empty)info.textContent='This file is empty.';
  else if(!rows&&final)info.textContent=`${n} · no data`;
  else{const rc=rows.toLocaleString('en-US')+(rows===1?' row':' rows')+' × '+cols.toLocaleString('en-US')+' column'+(cols===1?'':'s');info.textContent=final||!provider.csv?`${n} · ${rc}`:`${n} · ${provider.counting||'Counting rows…'} ${compact(rows)}`}
 }
 function renderTabs(){
  tabs.textContent='';provider.sheets.forEach((s,i)=>{const b=el('button','hsg-tab',tabs);b.setAttribute('role','tab');b.textContent=s.name||('Sheet '+(i+1));b.title=b.textContent;b.setAttribute('aria-selected',String(i===sheet));b.onclick=()=>openSheet(i)});
 }
 async function openSheet(i){
  gen++;wins=[];inflight=null;sheet=i;picList=[];picR=picC=0;clearPics();sel={ar:0,ac:0,fr:0,fc:0,mode:'cell'};sx=sy=0;styleCss=[];merges=[];colW={};rows=cols=0;final=false;
  renderTabs();setInfo();
  try{meta=await provider.openSheet(i)}catch(e){toast('This sheet could not be opened.');meta={rows:0,cols:0,final:true,colW:{},defW:64,merges:[]}}
  if(destroyed||sheet!==i)return;
  maxRows=provider.maxRows;maxCols=provider.maxCols;rows=meta.rows||0;cols=meta.cols||0;final=!!meta.final;colW=meta.colW||{};defW=meta.defW||64;merges=meta.merges||[];
  relayout();clamp();nameBox.value=addr();content.value='';setInfo();cellsDirty=true;schedule();loadPictures(i);
  tabs.querySelectorAll('.hsg-tab')[i]?.scrollIntoView?.({block:'nearest',inline:'nearest'});
 }
 provider.onRecalc=()=>refreshData();
 provider.onExtent=m=>{
  if(destroyed||m.sheet!==sheet)return;
  let ch=false;
  if(m.rows&&m.rows!==rows&&(m.rows>rows||m.final)){rows=m.rows;ch=true}
  if(m.cols&&m.cols!==cols&&(m.cols>cols||m.final)){cols=m.cols;ch=true}
  if(m.merges&&m.merges.length){merges=m.merges;ch=true;cellsDirty=true}
  if(m.final)final=true;
  if(provider.counting&&m.size)provider.progress=m.bytes/m.size;
  setInfo();
  if(ch){const kx=sx,ky=sy;relayout();sx=kx;sy=ky;clamp()}
  schedule();
 };
 // ---- observers, print, lifecycle
 const ro=new ResizeObserver(()=>{const kx=sx,ky=sy;relayout();sx=kx;sy=ky;schedule()});ro.observe(body);
 corner.addEventListener('dblclick',()=>{});
 root.hmpPrintSource={count:null,current:()=>Math.floor(sy/rh/50)+1,async render(n){
  const r1=(n-1)*50+1;if(!rows||r1>rows)return null;const r2=Math.min(rows,r1+49);let c2=1,wsum=0;while(c2<=cols&&wsum+wOf(c2-1)<=1100){wsum+=wOf(c2-1);c2++}c2=Math.max(1,c2-1);
  const data=await provider.read(sheet,r1,r2,1,c2,++seq),map=new Map();for(const c of data.cells)map.set(c[0]*32768+c[1],c);
  const S=2,hw=44,hh=22,W=hw+wsum,H=hh+(r2-r1+1)*RH,cv=document.createElement('canvas');cv.width=Math.ceil((W+1)*S);cv.height=Math.ceil((H+1)*S);const g=cv.getContext('2d');g.scale(S,S);
  g.fillStyle='#fff';g.fillRect(0,0,W+1,H+1);g.font='12px sans-serif';g.textBaseline='middle';g.strokeStyle='#bbb';g.lineWidth=1;
  let x=hw;for(let c=1;c<=c2;c++){const w=wOf(c-1);g.fillStyle='#f3f3f3';g.fillRect(x,0,w,hh);g.strokeRect(x+.5,.5,w,hh);g.fillStyle='#333';g.textAlign='center';g.fillText(colName(c-1),x+w/2,hh/2);x+=w}
  for(let r=r1;r<=r2;r++){const y=hh+(r-r1)*RH;g.fillStyle='#f3f3f3';g.fillRect(0,y,hw,RH);g.strokeRect(.5,y+.5,hw,RH);g.fillStyle='#333';g.textAlign='center';g.fillText(String(r),hw/2,y+RH/2);
   let xx=hw;for(let c=1;c<=c2;c++){const w=wOf(c-1);g.strokeRect(xx+.5,y+.5,w,RH);const cell=map.get(r*32768+c);if(cell){g.save();g.beginPath();g.rect(xx+1,y+1,w-2,RH-2);g.clip();g.fillStyle='#000';g.textAlign=cell[3]==='r'?'right':cell[3]==='c'?'center':'left';g.fillText(cell[2],cell[3]==='r'?xx+w-4:cell[3]==='c'?xx+w/2:xx+4,y+RH/2);g.restore()}xx+=w}}
  return cv}};
 const cleanup=()=>{if(destroyed)return;destroyed=true;live.delete(api);clearPics();removeEventListener('beforeunload',warn);cancelAnimationFrame(raf);clearTimeout(loadTimer);clearInterval(edgeTimer);ro.disconnect();signal?.removeEventListener('abort',cleanup);try{provider.close()}catch{}root.remove()};
 signal?.addEventListener('abort',cleanup,{once:true});
 relayout();zval.textContent='100%';
 const ready=openSheet(0).then(()=>{schedule();kb.focus({preventScroll:true})});
 // test / debugging handle (read-only state)
 const warn=e=>{if(editCount>0){e.preventDefault();e.returnValue='You have unsaved edits.';return e.returnValue}};addEventListener('beforeunload',warn);
 // hit test for the picture placement box (see pictureTarget / cellBoxRect at the end of the file)
 const api={
  async pictures(){
   await picLoad;const sh=sheet;
   return picList.map((p,k)=>{const r=picRect(p),im=picImgs.get(sh+':'+k);
    // the cell a picture is anchored to + the offset in pt (a sheet-anchored picture: the cell under its top-left corner)
    const c=p.abs?colAt(r.x):p.col,ro=p.abs?rowAt(r.y):p.row,at={kind:'cell',sheet:sh,row:ro,col:c,dx:p.abs?(r.x-lz[c])/z/PXPT:p.dx,dy:p.abs?(r.y-ro*rh)/z/PXPT:p.dy};
    return {k,sheet:sh,meta:p,at,x:r.x/(PXPT*z),y:r.y/(PXPT*z),w:r.w/(PXPT*z),h:r.h/(PXPT*z),el:im||null}});
  },
  image:k=>provider.picture(sheet,k),
  hit(cx,cy){
   const b=body.getBoundingClientRect();if(!b.width||!root.isConnected)return null;
   const x=cx-b.left-hdrW,y=cy-b.top-HDR_H;if(x<0||y<0||x>=vw||y>=vh)return null;
   const c=colAt(x+sx),r=rowAt(y+sy);
   return {kind:'cell',sheet,row:r,col:c,dx:(x+sx-lz[c])/z/PXPT,dy:(y+sy-r*rh)/z/PXPT};
  },
  box(sh,r,c){
   if(sh!==sheet||!root.isConnected||r<0||c<0||c>=dCols||r>=dRows)return null;
   const b=body.getBoundingClientRect();
   return Object.assign(new DOMRect(b.left+hdrW+lz[c]-sx,b.top+HDR_H+r*rh-sy,lz[c+1]-lz[c],rh),{k:z*PXPT});   // k = screen px per pt
  },
 };live.add(api);
 root.hmpSheet={dirty:()=>editCount,
  // Save As: {pictures:[Picture], native:true} writes the sheet in its own kind of format (xlsx/ods/fods; an .xls or .csv becomes .xlsx) and resolves {bytes, ext, note};
  // otherwise {format:'csv'|'tsv'} writes the current sheet as text. picturePlan() resolves {ext, note} for the open file: show note before saving.
  exportTo:o=>(o&&(o.pictures?.length||o.native||o.edits)&&provider.saveFile)?provider.saveFile(o):provider.exportSheet(sheet,o),picturePlan:()=>provider.savePlan?.(),hit:api.hit,box:api.box,pictures:api.pictures,pictureImage:api.image,name:()=>provider.sheets[sheet]?.name||'Sheet'};
 root.hmpGrid={startEdit,applyEdits,pasteText,undo,redo,revertAll,get state(){return {z,sx,sy,rows,cols,dRows,dCols,sel:{...sel},rh,hdrW,vw,vh,wins:wins.length,domCells:cells.childElementCount,final}},setSel,scrollTo,setZoom,colName,ready};
 return {ready,cleanup,root};
}
