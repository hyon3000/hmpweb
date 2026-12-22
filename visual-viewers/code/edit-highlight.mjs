// Live syntax colours behind a plain <textarea>. The textarea keeps doing the editing (caret, selection, IME, undo/redo);
// a read-only backdrop with the coloured text sits under its (transparent) text. Only the visible lines are drawn, and
// the per-line lexer state (stateIn[i]) is updated incrementally: only the edited lines are re-lexed, then following
// lines until the state matches the old one again. Memory is one small state object per line of the edited section.
import {lexLine,initialState} from './lexer.mjs?v=54b47f9b';
const MAX_CHARS=1500000;
let selCss=false;
export const lightColors={keyword:'#1a4fd0',comment:'#4f7a3c',string:'#b0520f',number:'#8a6d00',bracket:'#444',plain:'#111'};
export const darkColors={keyword:'#7c9cff',comment:'#7c9d78',string:'#e6a96e',number:'#bdae73',bracket:'#d1d8e6',plain:'#e0e5ee'};
const same=(a,b)=>{if(a===b)return true;if(!a||!b)return false;for(const k in a)if(a[k]!==b[k])return false;return true};
// theme: {lh:line height px, pad:CSS padding, bg, fg:text/caret colour, sel:selection colour, gutter:{width,first,color}} makes the textarea look exactly like a read-only viewer.
export function attachHighlight(ta,{lang,colors=lightColors,start=null,theme=null}={}){
 if(!ta.parentElement)return null;
 const LH=theme?.lh||20,gut=theme?.gutter||null;
 if(theme){ta.style.border='0';ta.style.padding=theme.pad;ta.style.background=theme.bg;ta.style.color=theme.fg;ta.style.margin='0';ta.classList.add('hl-themed');ta.style.setProperty('--hl-sel',theme.sel);
  if(!selCss){selCss=true;const st=document.createElement('style');st.textContent='textarea.hl-themed::selection{background:var(--hl-sel);color:transparent}';document.head.append(st)}}
 const host=ta.parentElement,cs=getComputedStyle(ta),back=document.createElement('div'),inner=document.createElement('div');
 if(getComputedStyle(host).position==='static')host.style.position='relative';
 const bg=cs.backgroundColor,fg=cs.color;
 back.setAttribute('aria-hidden','true');back.dataset.hlBackdrop='1';
 back.style.cssText='position:absolute;overflow:hidden;pointer-events:none;box-sizing:border-box;white-space:pre;tab-size:4;font:14px/'+LH+'px ui-monospace,Consolas,monospace;border:'+cs.borderTopWidth+' solid transparent;padding:'+cs.padding+';background:'+bg+';color:'+colors.plain;
 inner.style.cssText='position:absolute;left:0;top:0;will-change:transform;padding:inherit';
 back.append(inner);host.insertBefore(back,ta);
 ta.style.position='relative';ta.style.zIndex='1';ta.style.background='transparent';ta.style.color='transparent';ta.style.caretColor=theme?theme.fg:fg;ta.style.font='14px/'+LH+'px ui-monospace,Consolas,monospace';ta.style.tabSize='4';
 let lines=[],stateIn=[],off=false,dead=false;
 const lex=(i,st)=>lexLine(lines[i],lang,st).state;
 function full(){const v=ta.value;if(v.length>MAX_CHARS){off=true;back.style.display='none';ta.style.color=fg;return}
  off=false;lines=v.split('\n');stateIn=new Array(lines.length);stateIn[0]=start||initialState();for(let i=1;i<lines.length;i++)stateIn[i]=lex(i-1,stateIn[i-1]);}
 function place(){back.style.left=ta.offsetLeft+'px';back.style.top=ta.offsetTop+'px';back.style.width=ta.offsetWidth+'px';back.style.height=ta.offsetHeight+'px';back.style.display=ta.offsetParent&&!off?'block':'none';}
 function draw(){if(dead||off)return;place();if(back.style.display==='none')return;
  const st=ta.scrollTop,sl=ta.scrollLeft,first=Math.max(0,Math.floor(st/LH)-4),last=Math.min(lines.length-1,Math.ceil((st+ta.clientHeight)/LH)+4);
  inner.style.transform='translate('+(-sl)+'px,'+(-st)+'px)';inner.style.top=(first*LH)+'px';
  const frag=document.createDocumentFragment();
  for(let i=first;i<=last;i++){const d=document.createElement('div'),text=lines[i];d.style.height=LH+'px';
   if(text.length>20000){d.textContent=text}else{let pos=0;for(const t of lexLine(text,lang,stateIn[i]).tokens){if(t.start>pos)d.append(text.slice(pos,t.start));const c=colors[t.kind];if(c&&t.kind!=='plain'&&t.kind!=='identifier'){const s=document.createElement('span');s.style.color=c;s.textContent=t.text;d.append(s)}else d.append(t.text);pos=t.end}if(pos<text.length)d.append(text.slice(pos))}
   if(!text)d.append(' ');if(gut){d.style.position='relative';const g=document.createElement('span');g.textContent=String(gut.first+i);g.style.cssText='position:absolute;left:-'+gut.width+'px;width:'+(gut.width-12)+'px;text-align:right;color:'+gut.color;d.prepend(g)}frag.append(d)}
  inner.replaceChildren(frag);}
 function edited(){const v=ta.value;if(v.length>MAX_CHARS){off=true;back.style.display='none';ta.style.color=fg;return}
  if(off){full();ta.style.color='transparent';draw();return}
  const nl=v.split('\n');let a=0;const n=Math.min(lines.length,nl.length);while(a<n&&lines[a]===nl[a])a++;
  let b=0;while(b<n-a&&lines[lines.length-1-b]===nl[nl.length-1-b])b++;
  if(a===lines.length&&a===nl.length){draw();return}
  const o=lines.length-a-b,m=nl.length-a-b,oldIn=stateIn;lines=nl;
  const ns=new Array(nl.length);for(let i=0;i<=a;i++)ns[i]=oldIn[i]; // state entering line a is unchanged
  let j=a;
  for(;j<a+m;j++)ns[j+1]=j+1<nl.length?lex(j,ns[j]):undefined;
  // after the edited lines: re-lex following lines until the state equals the old one (then copy the rest)
  let k=a+m; // new index of first untouched-by-edit line; its old index is k-m+o
  for(;k<nl.length;k++){const old=oldIn[k-m+o];if(k>a+m-1&&same(ns[k],old)&&k>=a+m){for(let t=k;t<nl.length;t++)ns[t]=oldIn[t-m+o];break}if(k+1<nl.length)ns[k+1]=lex(k,ns[k])}
  stateIn=ns;draw();}
 ta.addEventListener('input',edited);ta.addEventListener('scroll',draw,{passive:true});
 const ro=new ResizeObserver(draw);ro.observe(ta);
 full();draw();
 return {setStart(s){start=s;if(!off){full();draw()}},refresh(){full();draw()},destroy(){dead=true;ro.disconnect();ta.removeEventListener('input',edited);ta.removeEventListener('scroll',draw);back.remove();ta.style.color=fg;ta.style.background=bg}};
}
