// Pictures that an .ods / .fods already holds: apply the edits of picture-editing.md (move, resize, crop, delete, z-order) to the
// draw:frame elements of a table, without touching the picture bytes.
// A picture's id is `<sheet>|<n>`, n being the position of its draw:frame among all draw:frame elements of that table (document order).
import {imageInfo} from './rebuild/common/bytes.mjs?v=2922f7f6';

const LEN={cm:72/2.54,mm:72/25.4,in:72,pt:1,pc:12,px:0.75};
export const lenPt=v=>{const m=/^(-?[\d.]+)(cm|mm|in|pt|pc|px)$/.exec(v||'');return m?+m[1]*LEN[m[2]]:0};
const ptStr=n=>(Math.round(n*1000)/1000)+'pt';
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
export const odsId=(sheet,n)=>`${sheet}|${n}`;
export const parseOdsId=id=>{const m=/^(\d+)\|(\d+)$/.exec(String(id||''));return m?{sheet:+m[1],n:+m[2]}:null};
export const getAttr=(s,n)=>{const m=new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(s);return m?m[1]:null};
const setAttr=(s,n,v)=>{const re=new RegExp(`(\\s)${n}="[^"]*"`);return re.test(s)?s.replace(re,`$1${n}="${v}"`):s+` ${n}="${v}"`};
const delAttr=(s,n)=>s.replace(new RegExp(`\\s${n}="[^"]*"`),'');

// Every drawing element of a table text that has a z position, in document order: draw:frame (pictures, charts, objects), draw:g and the
// other shapes. { a, openEnd, b (end of the whole element), tag, open (attribute text), self, nested (inside another one), ord (position among
// all draw:frame elements of the table, nested ones included; -1 for other tags) }.
const CARRIER=/<(\/?)(draw:(?:frame|g|custom-shape|rect|ellipse|circle|line|path|polygon|polyline|connector|caption|control|measure|plugin|applet))\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
export function shapeList(t){
 const out=[],stack=[],re=new RegExp(CARRIER.source,'g');let ord=0,m;
 while((m=re.exec(t))){
  if(m[1]){for(let i=stack.length-1;i>=0;i--)if(stack[i].tag===m[2]){const it=stack[i];stack.length=i;it.b=m.index+m[0].length;it.bodyEnd=m.index;break}continue}
  const it={a:m.index,openEnd:m.index+m[0].length,tag:m[2],open:m[3],self:m[4]==='/',nested:stack.length>0,ord:m[2]==='draw:frame'?ord++:-1};
  if(it.self){it.b=it.openEnd;it.bodyEnd=it.openEnd}else stack.push(it);
  out.push(it);
 }
 return out.filter(x=>x.b!==undefined);
}
export const frameBody=(t,f)=>t.slice(f.openEnd,f.bodyEnd);
const openTag=(f,open)=>`<${f.tag}${open}${f.self?'/':''}>`;
const imageBytes=async(body,pkg,unb64)=>{
 const bm=/<office:binary-data>([\s\S]*?)<\/office:binary-data>/.exec(body);if(bm)return unb64(bm[1]);
 const hm=/xlink:href="([^"]+)"/.exec(body);if(!hm||/^(https?:|file:|\/\/)/.test(hm[1]))return null;
 return pkg.read?await pkg.read(hm[1].replace(/^\.\//,'')):null;
};
// natural size of a picture in pt (what fo:clip is measured against: 96 dpi unless the file says otherwise)
export function svgPt(bytes){
 const head=new TextDecoder().decode(bytes.subarray(0,Math.min(bytes.length,4096))),tag=/<svg\b[^>]*>/.exec(head);if(!tag)return null;
 const at=n=>{const m=new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`).exec(tag[0]);return m?m[1].trim():null};
 const len=v=>{if(!v||/%$/.test(v))return null;const m=/^(-?[\d.]+)\s*([a-z]*)$/.exec(v);if(!m)return null;const k=m[2]===''||m[2]==='px'?0.75:LEN[m[2]];return k?+m[1]*k:null};
 let w=len(at('width')),h=len(at('height'));
 if(!(w>0&&h>0)){const vb=(at('viewBox')||'').split(/[\s,]+/).map(Number);if(vb.length===4&&vb[2]>0&&vb[3]>0){w=w>0?w:vb[2]*0.75;h=h>0?h:vb[3]*0.75}}
 return w>0&&h>0?{w,h}:null;
}
export function naturalPt(bytes){
 if(!bytes)return null;const i=imageInfo(bytes);if(!i)return svgPt(bytes);if(!(i.w>0&&i.h>0))return null;
 let dx=96,dy=96;
 if(i.mime==='image/png'){ // pHYs chunk: pixels per metre
  const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);let p=8;
  while(p+8<=bytes.length){const len=dv.getUint32(p),ty=String.fromCharCode(bytes[p+4],bytes[p+5],bytes[p+6],bytes[p+7]);
   if(ty==='pHYs'&&dv.getUint8(p+16)===1){dx=dv.getUint32(p+8)*0.0254;dy=dv.getUint32(p+12)*0.0254}
   if(ty==='IDAT')break;p+=12+len}
 }
 return {w:i.w*72/dx,h:i.h*72/dy};
}
// fo:clip="rect(t, r, b, l)" -> fractions of the natural size
export function clipToCrop(clip,nat){
 const c={l:0,t:0,r:0,b:0},m=/rect\(\s*([^,\s)]+)[\s,]+([^,\s)]+)[\s,]+([^,\s)]+)[\s,]+([^,\s)]+)\s*\)/.exec(clip||'');
 if(!m||!nat)return c;
 const [t,r,b,l]=m.slice(1,5).map(lenPt);
 c.t=Math.max(0,t/nat.h)||0;c.r=Math.max(0,r/nat.w)||0;c.b=Math.max(0,b/nat.h)||0;c.l=Math.max(0,l/nat.w)||0;
 return c;
}
export const cropToClip=(c,nat)=>`rect(${ptStr((c.t||0)*nat.h)}, ${ptStr((c.r||0)*nat.w)}, ${ptStr((c.b||0)*nat.h)}, ${ptStr((c.l||0)*nat.w)})`;
const hasCrop=c=>c&&['l','t','r','b'].some(k=>(c[k]||0)>1e-6);

// graphic styles of content.xml: name -> {xml}
export function graphicStyles(xml){
 const map=new Map();
 for(const m of xml.matchAll(/<style:style\b([^>]*?)(?:\/>|>([\s\S]*?)<\/style:style>)/g)){
  if(getAttr(m[1],'style:family')!=='graphic')continue;map.set(getAttr(m[1],'style:name'),{xml:m[0],attrs:m[1],inner:m[2]||''});
 }
 return map;
}
export function cropOfFrame(open,styles,nat){
 const sn=getAttr(open,'draw:style-name'),st=sn&&styles.get(sn);if(!st)return {l:0,t:0,r:0,b:0};
 const m=/\bfo:clip="([^"]*)"/.exec(st.xml);return clipToCrop(m&&m[1],nat);
}

// A style that is like `name` but has the clip (or none). Returns its name; the new style xml goes to ctx.styles.
export function clippedStyle(ctx,name,clip){
 const key=(name||'')+'|'+clip;if(ctx.cache.has(key))return ctx.cache.get(key);
 const nn='hmpCrop'+(++ctx.n);let xml;
 const st=name&&ctx.styles.get(name);
 const prop=p=>{p=p.replace(/\sfo:clip="[^"]*"/,'');return clip?p.replace(/<style:graphic-properties\b/,`<style:graphic-properties fo:clip="${clip}"`):p};
 if(st){
  const attrs=st.attrs.replace(/(\sstyle:name=")[^"]*"/,`$1${nn}"`);
  if(/<style:graphic-properties\b/.test(st.inner))xml=`<style:style${attrs}>${prop(st.inner)}</style:style>`;
  else xml=`<style:style${attrs}>${st.inner}${clip?`<style:graphic-properties fo:clip="${clip}"/>`:''}</style:style>`;
 }else if(name){ // a style from styles.xml: inherit from it
  xml=`<style:style style:name="${nn}" style:family="graphic" style:parent-style-name="${esc(name)}">${clip?`<style:graphic-properties fo:clip="${clip}"/>`:''}</style:style>`;
 }else xml=`<style:style style:name="${nn}" style:family="graphic">${clip?`<style:graphic-properties fo:clip="${clip}" draw:stroke="none" draw:fill="none"/>`:''}</style:style>`;
 ctx.styles2.push(xml);ctx.cache.set(key,nn);return nn;
}

// Pass 1 over one table: tag every top-level frame with its id, apply the edits. Returns {text, moved:[{at, xml}], gone:[hrefs]}.
export async function editTable(t,sheet,list,{styles,ctx,pkg,unb64}){
 const byN=new Map();for(const e of list){const p=parseOdsId(e.id);if(p&&p.sheet===sheet)byN.set(p.n,e)}
 const moved=[],gone=[],patches=[];
 for(const f of shapeList(t)){
  if(f.nested||f.tag!=='draw:frame')continue;
  const e=byN.get(f.ord),body=frameBody(t,f);let open=f.open;
  if(!e){patches.push({a:f.a,b:f.openEnd,text:openTag(f,`${open} data-hmpid="${odsId(sheet,f.ord)}"`)});continue}
  if(e.deleted){const hm=/xlink:href="([^"]+)"/.exec(body);if(hm)gone.push(hm[1].replace(/^\.\//,''));patches.push({a:f.a,b:f.b,text:''});continue}
  const ref=e.ref||{},w=Number(e.width),h=Number(e.height);
  const resized=w>0&&h>0&&(Math.abs(w-(ref.width??w))>0.01||Math.abs(h-(ref.height??h))>0.01);
  const mv=e.at&&e.at.kind==='cell';
  const crop=e.crop,cropped=crop&&['l','t','r','b'].some(k=>Math.abs((crop[k]||0)-(ref.crop?.[k]||0))>1e-6);
  if(cropped){
   const nat=naturalPt(await imageBytes(body,pkg,unb64));if(!nat)throw Object.assign(new Error('This picture cannot be cropped here.'),{friendly:true});
   const sn=getAttr(open,'draw:style-name'),clip=hasCrop(crop)?cropToClip(crop,nat):'';
   open=setAttr(open,'draw:style-name',clippedStyle(ctx,sn,clip));
  }
  if(resized||mv){
   open=delAttr(delAttr(delAttr(open,'table:end-cell-address'),'table:end-x'),'table:end-y');
   if(resized){open=setAttr(open,'svg:width',ptStr(w));open=setAttr(open,'svg:height',ptStr(h))}
   if(mv){open=setAttr(open,'svg:x',ptStr(e.at.dx||0));open=setAttr(open,'svg:y',ptStr(e.at.dy||0));if(!/text:anchor-type="paragraph"/.test(open))open=setAttr(open,'text:anchor-type','paragraph')}
  }
  const o2=`${open} data-hmpid="${odsId(sheet,f.ord)}"`;
  if(mv){moved.push({at:e.at,xml:openTag(f,o2)+(f.self?'':body+`</${f.tag}>`)});patches.push({a:f.a,b:f.b,text:''})}
  else patches.push({a:f.a,b:f.openEnd,text:openTag(f,o2)});
 }
 return {text:applyPatches(t,patches),moved,gone};
}
function applyPatches(t,patches){
 patches.sort((p,q)=>p.a-q.a);let out='',last=0;
 for(const p of patches){out+=t.slice(last,p.a)+p.text;last=p.b}
 return out+t.slice(last);
}

// Pass 3 over one table: stacking of the top-level drawing elements. ops = z-order ops for this sheet; ids as above ('pic:<n>' for new ones).
// Strips the temporary ids. Every top-level shape (pictures, charts, groups, shapes) is renumbered, so the order among them stays right.
export function stackTable(t,ops,renumber){
 const all=shapeList(t).filter(f=>!f.nested);if(!all.length)return t;
 const items=all.map((f,i)=>{const z=getAttr(f.open,'draw:z-index');return {f,i,id:getAttr(f.open,'data-hmpid'),z:z!=null&&z!==''?+z:null}});
 let order=items;
 if(renumber||ops.length){
  order=items.slice().sort((p,q)=>((p.z??p.i)-(q.z??q.i))||p.i-q.i);
  for(const op of ops){
   const i=order.findIndex(x=>x.id===op.id);if(i<0)continue;const [it]=order.splice(i,1);
   if(op.to==='front')order.push(it);else if(op.to==='back')order.unshift(it);
   else{const ref=op.to?.above??op.to?.below,j=order.findIndex(x=>x.id===ref);if(j<0){order.splice(i,0,it);continue}order.splice(op.to.above!==undefined?j+1:j,0,it)}
  }
  order.forEach((x,k)=>{x.nz=k});
 }
 const patches=items.map(x=>{let open=delAttr(x.f.open,'data-hmpid');if(x.nz!==undefined)open=setAttr(open,'draw:z-index',x.nz);return {a:x.f.a,b:x.f.openEnd,text:openTag(x.f,open)}});
 return applyPatches(t,patches);
}
