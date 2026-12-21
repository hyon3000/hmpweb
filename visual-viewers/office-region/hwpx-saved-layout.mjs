// Experimental saved-layout renderer: HWPX single-section, single-sheet subset.
// No saved PNG is read. Reuses the HMP streaming ZIP/XML readers.
// This is NOT a complete KS X 6101 renderer. Fail closed for unsupported geometry.
import {openZip} from './xlsx-region.mjs';
import {scanXml,resolvePart} from './ooxml-parts.mjs?v=220';
import {rgbaToPdf} from './hwp-raster-pdf.mjs';
const HP='http://www.hancom.co.kr/hwpml/2011/paragraph', HH='http://www.hancom.co.kr/hwpml/2011/head', HS='http://www.hancom.co.kr/hwpml/2011/section', OPF='http://www.idpf.org/2007/opf/';
const LIMIT=2*1024*1024, MAXN=24000, U=1/75; // HWPUNIT -> CSS px
const check=(ok,m)=>{if(!ok)throw new Error(m)};
const kids=(n,k,uri=HP)=>n?.children.filter(v=>v.uri===uri&&v.local===k)??[];
const child=(n,k,uri=HP)=>kids(n,k,uri)[0];
const num=(n,k,d=0)=>{const v=n?.a[k];if(v===undefined)return d;check(/^-?\d+$/.test(v),'Invalid HWPX number: '+k);const x=Number(v);check(Number.isSafeInteger(x)&&Math.abs(x)<=10000000,'HWPX geometry budget');return x};
const desc=(n,k,uri)=>{const out=[];function walk(x){if(x.local===k&&x.uri===uri)out.push(x);for(const c of x.children)walk(c)}walk(n);return out};
const color=(x,d='#000000')=>/^#[0-9a-f]{6}$/i.test(x??'')?x:d;
const escFont=x=>String(x??'').replace(/["\\\n\r]/g,'').slice(0,100);
async function tree(zip,part,signal){
 const e=(await zip.find([part])).get(part);check(e&&e.usize<=LIMIT,'Missing or oversized HWPX layout part: '+part);
 let root=null,stack=[],nodes=0,chars=0,attributes=0;
 await scanXml(await zip.stream(e),t=>{
  if(t.type==='start'){
   check(++nodes<=MAXN,'HWPX node budget');
   const a=Object.create(null);for(const v of t.attributes??[])if(!v.uri){attributes+=v.local.length+v.value.length+32;check(attributes<=4*LIMIT,'HWPX attribute budget');a[v.local]=v.value}
   const n={local:t.local,uri:t.uri,a,children:[],text:''};
   if(stack.length)stack.at(-1).children.push(n);else{check(!root,'Multiple XML roots');root=n}
   stack.push(n);
  }else if(t.type==='end')stack.pop();
  else if(stack.length){chars+=t.text.length;check(chars<=LIMIT,'HWPX text budget');stack.at(-1).text+=t.text}
 },signal);
 check(root&&!stack.length,'Invalid HWPX XML');return root;
}
async function parts(file,signal){
 const zip=await openZip(file,signal),container=await tree(zip,'META-INF/container.xml',signal);
 const roots=desc(container,'rootfile','urn:oasis:names:tc:opendocument:xmlns:container');
 // HWPX producers may use a distinct root container namespace.
 const candidates=roots;
 const item=candidates.find(x=>x.a['media-type']==='application/hwpml-package+xml');
 check(item,'HWPX package root missing');const path=resolvePart('',item.a['full-path']),pkg=await tree(zip,path,signal);
 const manifest=desc(pkg,'item',OPF),spine=desc(pkg,'itemref',OPF);
 const m=new Map(manifest.map(x=>[x.a.id,x]));check(m.size===manifest.length,'Duplicate manifest ID');
 const sections=spine.map(x=>m.get(x.a.idref)).filter(x=>x&&/(?:^|\/)section[^/]*\.xml$/i.test(x.a.href??''));
 check(sections.length===1,'Only single-section saved geometry is supported');
 const header=manifest.find(x=>/(?:^|\/)header\.xml$/i.test(x.a.href??''));check(header,'HWPX header missing');
 async function resolve(x){
  const a=resolvePart('',x.a.href),b=resolvePart(path,x.a.href),f=await zip.find([...new Set([a,b])]);check(f.size===1,'Missing or ambiguous HWPX part');return f.keys().next().value
 }
 return {header:await tree(zip,await resolve(header),signal),section:await tree(zip,await resolve(sections[0]),signal)};
}
function buildStyles(header){
 check(header.uri===HH&&header.local==='head','Unexpected HWPX header');
 const fonts=new Map(),chars=new Map(),paras=new Map(),borders=new Map();
 for(const f of desc(header,'fontface',HH))for(const n of kids(f,'font',HH))fonts.set(`${f.a.lang}:${n.a.id}`,n.a.face);
 for(const c of desc(header,'charPr',HH))chars.set(c.a.id,c);
 for(const p of desc(header,'paraPr',HH))paras.set(p.a.id,p);
 for(const b of desc(header,'borderFill',HH))borders.set(b.a.id,b);
 return {fonts,chars,paras,borders};
}
const ko=/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
function styleFor(styles,id,ch){
 const c=styles.chars.get(id);check(c,'Unknown character style');
 const key=ko.test(ch)?'hangul':'latin',lang=key.toUpperCase();
 const ref=child(c,'fontRef',HH),size=num(c,'height')*U*num(child(c,'relSz',HH),key,100)/100;
 check(size>0&&size<=256,'HWPX font size budget');
 const font=escFont(styles.fonts.get(`${lang}:${ref?.a[key]}`));
 const sans=/굴림|고딕|돋움|산세리프/i.test(font);
 return {font:`${child(c,'italic',HH)?'italic ':''}${child(c,'bold',HH)?'bold ':''}${size}px "${font}", "${sans?'Noto Sans CJK KR':'Noto Serif CJK KR'}", ${sans?'sans-serif':'serif'}`,
 size,ratio:num(child(c,'ratio',HH),key,100)/100,spacing:num(child(c,'spacing',HH),key)/100*size,
 fill:color(c.a.textColor),underline:child(c,'underline',HH)?.a.type==='BOTTOM'};
}
const lines=p=>kids(child(p,'linesegarray'),'lineseg');
const textRuns=p=>kids(p,'run').flatMap(run=>kids(run,'t').map(t=>{
 check(t.children.length===0,'Inline text controls not supported in saved-layout renderer');return {text:t.text,id:run.a.charPrIDRef}
}));
function intersect(a,b){return a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h}
function layout(section,styles){
 check(section.uri===HS&&section.local==='sec','Unexpected section root');
 const pp=desc(section,'pagePr',HP);check(pp.length===1,'Multiple page settings unsupported');
 const page=pp[0],margin=child(page,'margin'),width=num(page,'width'),height=num(page,'height');
 check(width>0&&height>0&&width<=216000&&height<=216000,'Page size budget');
 const left=num(margin,'left'),top=num(margin,'top')+num(margin,'header'),right=num(margin,'right'),bottom=num(margin,'bottom')+num(margin,'footer');
 check(left>=0&&top>=0&&right>=0&&bottom>=0&&left+right<width&&top+bottom<height,'Invalid page margins');
 const ops=[],warnings=new Set(['Partial layout based on saved line positions','Fonts, letter spacing and justified text may look slightly different','Image-based PDF: search and text selection not supported']);
 let count=0,tableCount=0,lastY=-1,pageNumber=1;
 const add=op=>ops.push({...op,pageNumber});
 const rect=(x,y,w,h)=>({x:x*U,y:y*U,w:w*U,h:h*U});
 function paragraph(p,x,y,cell=null){
  check(p.a.pageBreak!=='1'&&p.a.columnBreak!=='1','Explicit page/column break unsupported');
  const ls=lines(p),runs=textRuns(p),text=runs.map(v=>v.text).join('');
  if(!text.trim())return;
  check(ls.length>0,'Missing saved line positions');
  const align=child(styles.paras.get(p.a.paraPrIDRef),'align',HH)?.a.horizontal??'LEFT';
  let prev=-1;
  for(let i=0;i<ls.length;i++){
   const l=ls[i],start=num(l,'textpos'),end=i+1<ls.length?num(ls[i+1],'textpos'):text.length;
   check(start>=0&&end>=start&&end<=text.length,'Unsupported saved text offsets');
   const vy=num(l,'vertpos'),hx=num(l,'horzpos'),w=num(l,'horzsize'),h=num(l,'vertsize'),baseline=num(l,'baseline');
   check(vy>=prev&&w>0&&h>0&&baseline>=0&&baseline<=h,'Nonmonotonic or invalid line geometry');prev=vy;
   const fragments=[];let pos=0;
   for(const run of runs){const a=Math.max(start-pos,0),b=Math.min(end-pos,run.text.length);if(b>a)fragments.push({text:run.text.slice(a,b),id:run.id});pos+=run.text.length}
   const box=rect(x+hx,y+vy,w,h);check(box.y>=0&&box.y+box.h<=height*U+1,'Line crosses paper boundary');
   check(++count<=10000,'Line operation budget');add({kind:'line',box,baseline:baseline*U,fragments,align,justify:align==='JUSTIFY'&&i+1<ls.length,cell});
  }
 }
 function table(t,x,y){
  check(++tableCount<=64,'Table budget');
  const sz=child(t,'sz'),pos=child(t,'pos'),out=child(t,'outMargin'),inner=child(t,'inMargin');
  check(pos?.a.treatAsChar==='1'&&num(t,'cellSpacing')===0,'Only inline unspaced tables supported');
  const rows=num(t,'rowCnt'),cols=num(t,'colCnt'),w=num(sz,'width'),h=num(sz,'height');
  check(rows>0&&cols>0&&rows<=256&&cols<=256&&w>0&&h>0,'Table dimensions');
  x+=num(out,'left');y+=num(out,'top');
  check(x>=0&&y>=0&&x+w<=width&&y+h<=height,'Table crosses paper boundary');
  const cw=Array(cols).fill(null),rh=Array(rows).fill(null),cells=[];
  for(const tr of kids(t,'tr'))for(const c of kids(tr,'tc')){
   const a=child(c,'cellAddr'),s=child(c,'cellSpan'),z=child(c,'cellSz');
   const col=num(a,'colAddr'),row=num(a,'rowAddr'),cs=num(s,'colSpan',1),rs=num(s,'rowSpan',1),ww=num(z,'width'),hh=num(z,'height');
   check(col>=0&&row>=0&&cs>=1&&rs>=1&&col+cs<=cols&&row+rs<=rows&&ww>0&&hh>0,'Invalid cell span');
   const set=(arr,i,v)=>{check(arr[i]===null||arr[i]===v,'Inconsistent saved table dimensions');arr[i]=v};
   if(cs===1)set(cw,col,ww);if(rs===1)set(rh,row,hh);
   cells.push({c,col,row,cs,rs,ww,hh});
  }
  // Resolve remaining widths only where a single unknown is constrained by a span.
  for(let pass=0;pass<rows+cols;pass++){
   let change=false;for(const v of cells)for(const [arr,start,n,total] of [[cw,v.col,v.cs,v.ww],[rh,v.row,v.rs,v.hh]]){
    const indexes=Array.from({length:n},(_,i)=>start+i),missing=indexes.filter(i=>arr[i]===null);
    if(missing.length===1){const q=total-indexes.reduce((s,i)=>s+(arr[i]??0),0);check(q>0,'Invalid spanning dimension');arr[missing[0]]=q;change=true}
   }if(!change)break;
  }
  check(cw.every(v=>v>0)&&rh.every(v=>v>0)&&Math.abs(cw.reduce((a,b)=>a+b,0)-w)<=2&&Math.abs(rh.reduce((a,b)=>a+b,0)-h)<=2,'Unresolved table geometry');
  const prefix=a=>a.reduce((s,v)=>[...s,s.at(-1)+v],[0]),cx=prefix(cw),cy=prefix(rh),occupied=new Set();
  for(const v of cells){
   for(let rr=v.row;rr<v.row+v.rs;rr++)for(let cc=v.col;cc<v.col+v.cs;cc++){const k=rr*cols+cc;check(!occupied.has(k),'Overlapping table cells');occupied.add(k)}
   check(cx[v.col+v.cs]-cx[v.col]===v.ww&&cy[v.row+v.rs]-cy[v.row]===v.hh,'Cell size mismatch');
   const xx=x+cx[v.col],yy=y+cy[v.row],cell=rect(xx,yy,v.ww,v.hh),c=v.c;
   const border=styles.borders.get(c.a.borderFillIDRef),brush=border&&desc(border,'winBrush','http://www.hancom.co.kr/hwpml/2011/core')[0];
   add({kind:'cell',box:cell,border,fill:brush?.a.faceColor});
   const sub=child(c,'subList'),ps=kids(sub,'p'),mg=c.a.hasMargin==='1'?child(c,'cellMargin'):inner;
   check(sub?.a.textDirection==='HORIZONTAL','Vertical text unsupported');
   check(!ps.some(p=>kids(p,'run').some(r=>kids(r,'tbl').length)),'Nested tables unsupported');
   const ml=num(mg,'left'),mt=num(mg,'top'),mb=num(mg,'bottom');
   const used=Math.max(0,...ps.flatMap(p=>lines(p).map(l=>num(l,'vertpos')+num(l,'vertsize'))));
   check(used<=v.hh-mt-mb+2,'Cell content outside stored height');
   const spare=Math.max(0,v.hh-mt-mb-used),dy=sub.a.vertAlign==='CENTER'?spare/2:sub.a.vertAlign==='BOTTOM'?spare:0;
   for(const p of ps)paragraph(p,xx+ml,yy+mt+dy,cell);
  }
  check(occupied.size===rows*cols,'Incomplete table grid');return h+num(out,'top')+num(out,'bottom');
 }
 // Detect unimplemented body objects instead of silently dropping them.
 for(const k of ['pic','rect','ellipse','line','arc','polygon','curve','container','ole','equation','chart','header','footer','footNote','endNote','textart'])check(!desc(section,k,HP).length,'Unsupported HWPX object: '+k);
 for(const c of desc(section,'colPr',HP))check(num(c,'colCount',1)===1,'Multiple columns unsupported');
 for(const p of kids(section,'p')){
  const ls=lines(p),tables=kids(p,'run').flatMap(r=>kids(r,'tbl'));
  if(tables.length){
   check(tables.length===1&&ls.length>0,'Mixed inline table text unsupported');
   const y=num(ls[0],'vertpos');check(y>=lastY,'Page reset unsupported');lastY=y;
   table(tables[0],left+num(ls[0],'horzpos'),top+y);
   if(textRuns(p).some(x=>x.text.trim())){
    // A cached line after the table resets to the top. Treat as inferred next sheet,
    // not a guaranteed pagination result. Normalize offsets relative to the first text line.
    check(ls.length===2&&num(ls[1],'vertpos')===0,'Mixed inline table text geometry unsupported');
    pageNumber++;lastY=0;
    const line={...ls[1],a:{...ls[1].a,textpos:'0'}};
    const pseudo={...p,children:[...kids(p,'run'),{...child(p,'linesegarray'),children:[line]}]};
    paragraph(pseudo,left,top);
    warnings.add('Next page estimated after resetting saved line positions at a table (actual page count not verified)');
   }
  }else{
   if(textRuns(p).some(r=>r.text.trim())){const y=num(ls[0],'vertpos');check(y>=lastY,'Page reset unsupported');lastY=y}
   paragraph(p,left,top);
  }
 }
 check(ops.length>0,'No supported content');
 return {width:width*U,height:height*U,widthPt:width/100,heightPt:height/100,ops,styles,warnings:[...warnings],tables:tableCount,lines:count,pages:pageNumber};
}
export async function readHwpxSavedLayout(file,{signal}={}){
 const {header,section}=await parts(file,signal);check(num(header,'secCnt',1)===1,'Multiple HWPX sections unsupported');return layout(section,buildStyles(header));
}
function drawLine(ctx,op,styles){
 const glyphs=[];
 for(const f of op.fragments)for(const ch of f.text){
  const st=styleFor(styles,f.id,ch);ctx.font=st.font;
  glyphs.push({ch,st,w:Math.max(0,ctx.measureText(ch).width*st.ratio+st.spacing)});
 }
 const total=glyphs.reduce((a,b)=>a+b.w,0),fit=total>op.box.w?op.box.w/total:1;
 const spaces=glyphs.filter(v=>v.ch===' ').length,extra=op.justify&&spaces?Math.max(0,op.box.w-total*fit)/spaces:0;
 let x=op.box.x+(op.align==='CENTER'?(op.box.w-total*fit)/2:op.align==='RIGHT'?op.box.w-total*fit:0);
 ctx.save();if(op.cell){ctx.beginPath();ctx.rect(op.cell.x,op.cell.y,op.cell.w,op.cell.h);ctx.clip()}
 ctx.beginPath();ctx.rect(op.box.x,op.box.y,op.box.w,op.box.h+2);ctx.clip();
 const y=op.box.y+op.baseline;ctx.textBaseline='alphabetic';
 for(const g of glyphs){
  ctx.save();ctx.translate(x,y);ctx.scale(g.st.ratio*fit,1);ctx.font=g.st.font;ctx.fillStyle=g.st.fill;ctx.fillText(g.ch,0,0);ctx.restore();
  if(g.st.underline){ctx.fillStyle=g.st.fill;ctx.fillRect(x,y+1,g.w*fit,Math.max(.5,g.st.size/18))}
  x+=g.w*fit+(g.ch===' '?extra:0);
 }
 ctx.restore();
}
function drawCell(ctx,op){
 const {x,y,w,h}=op.box;if(/^#[0-9a-f]{6}$/i.test(op.fill??'')){ctx.fillStyle=op.fill;ctx.fillRect(x,y,w,h)}
 const edges=[['leftBorder',x,y,x,y+h],['rightBorder',x+w,y,x+w,y+h],['topBorder',x,y,x+w,y],['bottomBorder',x,y+h,x+w,y+h]];
 for(const [name,x1,y1,x2,y2] of edges){
  const e=child(op.border,name,HH);if(!e||e.a.type==='NONE')continue;
  check(e.a.type==='SOLID','Unsupported non-solid table border');const m=/^(\d+(?:\.\d+)?) mm$/.exec(e.a.width??'');
  check(m,'Unknown border width unit');ctx.lineWidth=Math.max(.1,Number(m[1])*96/25.4);ctx.strokeStyle=color(e.a.color);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
 }
}
export async function renderHwpxSavedLayout(file,options={}){
 const model=await readHwpxSavedLayout(file,{signal:options.signal});return renderHwpxLayoutModel(model,options);
}
export async function renderHwpxLayoutModel(model,{viewport,signal,page=1}={}){
 const v=viewport??{x:0,y:0,w:model.width,h:model.height,scale:1.5};
 check([v.x,v.y,v.w,v.h,v.scale].every(Number.isFinite)&&v.x>=0&&v.y>=0&&v.w>0&&v.h>0&&v.scale>0&&v.x+v.w<=model.width+.01&&v.y+v.h<=model.height+.01,'Invalid HWPX viewport');
 check(Number.isSafeInteger(page)&&page>=1&&page<=model.pages,'Invalid HWPX sheet');
 const pw=Math.ceil(v.w*v.scale),ph=Math.ceil(v.h*v.scale);check(pw<=4096&&ph<=4096&&pw*ph<=4194304,'HWPX raster budget');
 const canvas=new OffscreenCanvas(pw,ph);
 let rendered=0;
 try{
  const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,pw,ph);ctx.scale(v.scale,v.scale);ctx.translate(-v.x,-v.y);
  for(const op of model.ops){signal?.throwIfAborted();if(op.pageNumber!==page||!intersect(op.box,v))continue;op.kind==='cell'?drawCell(ctx,op):drawLine(ctx,op,model.styles);rendered++}
  const pdf=await rgbaToPdf(ctx.getImageData(0,0,pw,ph).data,pw,ph,v.w*.75,v.h*.75);
  return {pdf,details:{complete:false,page,pages:model.pages,widthPt:model.widthPt,heightPt:model.heightPt,lines:model.lines,tables:model.tables,rendered,operations:model.ops.length,warnings:model.warnings}};
 }finally{canvas.width=canvas.height=1}
}
