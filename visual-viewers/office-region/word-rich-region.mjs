// Page reader for WordprocessingML (.docx): streams word/document.xml and returns the HTML of ONE page at a time (a run of
// top-level blocks up to the next page break). Memory is bounded by the largest single block; seeking uses the same sparse
// XML checkpoints as word-region.mjs. Pure module (runs inside word-rich-worker.mjs).
import {getIndex} from './xml-position-index.mjs';
import {openPackage,is,attr} from './ooxml-parts.mjs?v=328752b0';
import {makeConverter,pageProps,NS} from './docx-html.mjs?v=2cf55a7c';
const NODE_LIMIT=300000,TEXT_PARENTS=new Set(['w:t','m:t','wp:posOffset','wp:align']),PAGE_BLOCKS=40,PAGE_HTML=400000,PREPASS_MAX=48*1048576;
const nm=(uri,local)=>(NS[uri]||'x')+':'+local;
function builder(depthOf,onTop){
 let stack=[],nodes=0,over=false;
 return t=>{
  if(t.type==='start'){
   const a={};for(const x of t.attributes||[])a[(x.uri?(NS[x.uri]||'x')+':':'')+x.local]=x.value;
   const node={n:nm(t.uri,t.local),a,c:[]};
   if(++nodes>NODE_LIMIT){over=true;stack.push(null);return}
   const top=stack[stack.length-1];if(top)top.c.push(node);stack.push(node);
  }else if(t.type==='text'){
   const top=stack[stack.length-1];if(top&&TEXT_PARENTS.has(top.n)&&!over)top.c.push({n:'#',t:t.text});
  }else if(t.type==='end'){
   const node=stack.pop();if(t.depth===depthOf){const r=node;stack=[];nodes=0;const o=over;over=false;onTop(r,o)}
  }
 };
}
export async function openWordRich(file,signal){
 const pkg=await openPackage(file,signal),dir=pkg.main.slice(0,pkg.main.lastIndexOf('/')+1);
 const rels=new Map(),kinds={};
 try{
  await pkg.scanPart(dir+'_rels/'+pkg.main.slice(dir.length)+'.rels',t=>{
   if(t.type!=='start'||t.local!=='Relationship')return;
   const id=attr(t,null,'Id'),type=attr(t,null,'Type')||'',target=attr(t,null,'Target');
   if(attr(t,null,'TargetMode')==='External'||!target)return;
   const raw=target.startsWith('/')?target.slice(1):dir+target,seg=[];
   for(const s of raw.split('/')){if(!s||s==='.')continue;if(s==='..')seg.pop();else seg.push(s)}
   const p=seg.join('/');rels.set(id,p);const k=type.slice(type.lastIndexOf('/')+1);if(k==='styles'||k==='numbering')kinds[k]=p;
  });
 }catch{}
 const load=async part=>{ // depth-1 children of a small part
  const out=[];if(!part)return out;
  try{await pkg.scanPart(part,builder(1,r=>{if(r)out.push(r)}))}catch(e){signal?.throwIfAborted()}
  return out;
 };
 const conv=makeConverter({styles:await load(kinds.styles),numbering:await load(kinds.numbering),rels});
 const ctx={file,pkg,conv,rels,index:getIndex(file,'wordrich:'+pkg.main),pAt:new Map(),sections:[],blocks:0};
 if(file.size<=PREPASS_MAX)await prepass(ctx,signal);
 return ctx;
}
function hooks(ctx,st){ // shared checkpoint bookkeeping
 return {index:ctx.index,onResume(cp){if(cp){st.block=cp.previous;st.pc=ctx.pAt.get(cp.number);st.body=true;st.lastMark=cp.number}},
  onCheckpoint(t,snapshot){
   if(st.body&&t.depth===2&&st.block+1-st.lastMark>=64){
    ctx.index.add(st.block+1,st.block,snapshot);ctx.pAt.set(st.block+1,st.pc);st.lastMark=st.block+1;
    if(ctx.pAt.size>1024)ctx.pAt.delete(ctx.pAt.keys().next().value);
   }
  }};
}
async function prepass(ctx,signal){
 const st={block:0,pc:0,body:false,lastMark:-64};let sect=null;
 let collect=null,cdepth=-1;
 await ctx.pkg.scanPart(ctx.pkg.main,t=>{
  if(t.type==='start'){
   if(is(t,'w','body')&&t.depth===1){st.body=true;return}
   if(!st.body)return;
   if(t.depth===2)st.block++;
   if(is(t,'w','p'))st.pc++;
   if(is(t,'w','sectPr')&&!collect&&(t.depth===2||t.depth===4)){collect=builder(t.depth,(r)=>{if(ctx.sections.length<5000)ctx.sections.push({end:cdepth===2?Infinity:st.block,...pageProps(r)});collect=null});cdepth=t.depth}
  }
  if(collect)collect(t);
 },{...hooks(ctx,st),target:0}).catch(e=>{signal?.throwIfAborted()});
 ctx.blocks=st.block;
}
const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',bmp:'image/bmp',webp:'image/webp',svg:'image/svg+xml',emf:'image/x-emf',wmf:'image/x-wmf',tif:'image/tiff',tiff:'image/tiff'};
const DEFAULT_PAGE={w:794,h:1123,l:96,r:96,t:96,b:96,cols:1,type:'nextPage'};
// state: {cnt:{},fn:0}. Returns {html,pageProps,next,state,eof,hard,images:[{part,mime,bytes}]}
export async function readWordPage(ctx,start,state,signal){
 const st={block:0,pc:0,body:false,lastMark:-64};
 let page=null,html='',count=0,next=null,hard=false,collecting=null,startPc=0,firstPc=-1,stop=false,sectionsSeen=0;
 const used=new Set();
 state=JSON.parse(JSON.stringify(state||{cnt:{},fn:0}));
 const h=hooks(ctx,st),orig=h.onResume;
 h.onResume=cp=>{if(cp&&ctx.pAt.has(cp.number)){orig(cp)}};
 const idxFind=ctx.index;
 const wrapped={find:(n,avail)=>idxFind.find(n,cp=>ctx.pAt.has(cp.number)&&avail(cp)),add:idxFind.add};
 const visit=t=>{
  if(stop)return false;
  if(t.type==='start'){
   if(is(t,'w','body')&&t.depth===1){st.body=true;return}
   if(!st.body)return;
   if(t.depth===2){
    st.block++;
    if(st.block>=start){startPc=st.pc;if(firstPc<0)firstPc=startPc;
     collecting=builder(2,(node,over)=>{
      collecting=null;
      const saved=JSON.stringify(state),r=ctx.conv.topBlock(node,state,startPc);
      st.pc=startPc+r.pCount;
      if(over)r.html+='<p style="margin:0;color:#888;font:12px sans-serif">(Part of this block is too large to draw.)</p>';
      if(r.before&&count>0){state=JSON.parse(saved);next=st.block;hard=true;stop=true;st.pc=startPc;return}
      html+=r.html;count++;for(const u of r.used)used.add(u);
      if(!page){page=(ctx.sections.find(s=>s.end>=st.block)||DEFAULT_PAGE)}
      let brk=r.after;
      if(r.sect){const s=ctx.sections.findIndex(x=>x.end>=st.block);const nx=s>=0?ctx.sections[s+1]:null;if(!nx||nx.type!=='continuous')brk=true}
      if(brk){next=st.block+1;hard=true;stop=true}
      else if(count>=PAGE_BLOCKS||html.length>PAGE_HTML){next=st.block+1;hard=false;stop=true}
     });
    }
   }
   if(is(t,'w','p')&&!collecting)st.pc++;
  }
  if(collecting){const c=collecting;c(t);return stop?false:undefined}
  return stop?false:undefined;
 };
 // end tokens at depth 2 must still reach the builder (handled above through `collecting`).
 await ctx.pkg.scanPart(ctx.pkg.main,visit,{...h,index:wrapped,target:start});
 const eof=!stop;
 const images=[];
 for(const part of used){
  try{const bytes=await ctx.pkg.readPart(part,12*1048576),ext=part.slice(part.lastIndexOf('.')+1).toLowerCase();images.push({part,mime:MIME[ext]||'application/octet-stream',bytes})}catch(e){signal?.throwIfAborted()}
 }
 return {html,page:page||DEFAULT_PAGE,next:eof?null:next,state,eof,hard,images,empty:count===0,pc:[firstPc<0?startPc:firstPc,st.pc]};
}
// Ctrl+F reveal: ONE continuous scan from page `start` that reports where each following page starts and which paragraphs it holds, until
// paragraph `target` is covered (or `max` pages, or the end). Same page-break rules as readWordPage but no restart per page, so walking
// to a far page costs one pass over the text instead of a checkpoint replay per page. Returns {pages:[{start,state,nextState,pc,hard,next,page}],eof}.
export async function walkWordPages(ctx,start,state,signal,target,max=256){
 const st={block:0,pc:0,body:false,lastMark:-64},out=[];
 let page=null,count=0,htmlLen=0,pcStart=0,stop=false,collecting=null,pageStart=start,cur=JSON.parse(JSON.stringify(state||{cnt:{},fn:0}));
 state=JSON.parse(JSON.stringify(cur));
 const endPage=(next,hard)=>{
  const ns=JSON.parse(JSON.stringify(state));
  out.push({start:pageStart,state:cur,nextState:ns,pc:[pcStart,st.pc],hard,next,page:page||DEFAULT_PAGE});
  if(out.length>=max||(target&&pcStart<target&&target<=st.pc))stop=true;
  pageStart=next;cur=JSON.parse(JSON.stringify(ns));count=0;htmlLen=0;page=null;
 };
 const handle=(node,over,bstart)=>{
  const saved=JSON.stringify(state),r=ctx.conv.topBlock(node,state,bstart);
  st.pc=bstart+r.pCount;
  if(r.before&&count>0){state=JSON.parse(saved);st.pc=bstart;endPage(st.block,true);if(!stop)handle(node,over,bstart);return}
  if(count===0)pcStart=bstart;
  htmlLen+=r.html.length+(over?120:0);count++;
  if(!page)page=(ctx.sections.find(s=>s.end>=st.block)||DEFAULT_PAGE);
  let brk=r.after;
  if(r.sect){const s=ctx.sections.findIndex(x=>x.end>=st.block);const nx=s>=0?ctx.sections[s+1]:null;if(!nx||nx.type!=='continuous')brk=true}
  if(brk)endPage(st.block+1,true);
  else if(count>=PAGE_BLOCKS||htmlLen>PAGE_HTML)endPage(st.block+1,false);
 };
 const h=hooks(ctx,st),orig=h.onResume;
 h.onResume=cp=>{if(cp&&ctx.pAt.has(cp.number)){orig(cp)}};
 const idxFind=ctx.index,wrapped={find:(n,avail)=>idxFind.find(n,cp=>ctx.pAt.has(cp.number)&&avail(cp)),add:idxFind.add};
 const visit=t=>{
  if(stop)return false;
  if(t.type==='start'){
   if(is(t,'w','body')&&t.depth===1){st.body=true;return}
   if(!st.body)return;
   if(t.depth===2){st.block++;if(st.block>=start){const bstart=st.pc;collecting=builder(2,(node,over)=>{collecting=null;handle(node,over,bstart)})}}
   if(is(t,'w','p')&&!collecting)st.pc++;
  }
  if(collecting){const c=collecting;c(t)}
  return stop?false:undefined;
 };
 await ctx.pkg.scanPart(ctx.pkg.main,visit,{...h,index:wrapped,target:start});
 const eof=!stop;
 if(eof&&count>0)endPage(null,true);
 return {pages:out,eof};
}
