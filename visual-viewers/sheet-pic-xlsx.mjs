// Pictures that an .xlsx already holds: split a drawing part into its anchors, and apply the edits of picture-editing.md
// (move, resize, crop, delete, z-order) to them without touching the picture bytes.
// A picture's id is `<sheet>|<drawing part>|<index>`, the index being its place among the top-level children of the drawing part.
import {resolvePart,relPart} from './office-region/ooxml-parts.mjs?v=328752b0';

const td=new TextDecoder();
const txt=b=>b?td.decode(b):null;
const EMU=12700;
const emu=pt=>Math.max(0,Math.round(pt*EMU));
export const picId=(sheet,part,index)=>`${sheet}|${part}|${index}`;
export const parseId=id=>{const m=/^(\d+)\|(.+)\|(\d+)$/.exec(String(id||''));return m?{sheet:+m[1],part:m[2],index:+m[3]}:null};
const ANCHOR=/^<(\w+:)?(oneCellAnchor|twoCellAnchor|absoluteAnchor)\b/;
const attrOf=(s,n)=>{const m=new RegExp(`\\b${n}="([^"]*)"`).exec(s);return m?m[1]:null};

// -> {head, tail, kids:[xml]} (top-level children of the drawing root); null when the part is not a drawing
export function splitDrawing(xml){
 const root=/<(?:\w+:)?wsDr\b(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/.exec(xml);if(!root)return null;
 if(root[1])return {head:xml.slice(0,root.index+root[0].length-2).replace(/\s*$/,'')+'>',tail:`</${/^<(\w+:)?/.exec(root[0])[1]||''}wsDr>`+xml.slice(root.index+root[0].length),kids:[]};
 const from=root.index+root[0].length,close=xml.lastIndexOf('</',xml.length);
 const endRoot=xml.search(/<\/(?:\w+:)?wsDr\s*>\s*$/);if(endRoot<0)return null;
 const re=/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
 re.lastIndex=from;const kids=[];let depth=0,start=-1,m;void close;
 while((m=re.exec(xml))&&m.index<endRoot){
  if(m[2]===undefined)continue;
  if(m[1]){depth--;if(depth===0&&start>=0){kids.push(xml.slice(start,m.index+m[0].length));start=-1}}
  else if(m[4]){if(depth===0)kids.push(m[0])}
  else{if(depth===0)start=m.index;depth++}
 }
 return {head:xml.slice(0,from),tail:xml.slice(endRoot),kids};
}
// The drawing part of a sheet from the sheet's own relationships alone (the sheet XML itself is never read: it can be huge).
export function drawingTarget(sheetPart,relsXml){
 if(!relsXml)return null;
 for(const m of relsXml.matchAll(/<Relationship\b[^>]*?>/g)){
  const ty=/\bType="([^"]*)"/.exec(m[0]),tg=/\bTarget="([^"]*)"/.exec(m[0]);
  if(ty&&tg&&/\/drawing$/.test(ty[1])&&!/TargetMode="External"/.test(m[0])){try{return resolvePart(sheetPart,tg[1])}catch{return null}}
 }
 return null;
}
// is the picture a direct child of the anchor (not inside a group)?
export const picIsDirect=kid=>/^\s*<(?:\w+:)?pic\b/.test(kid.replace(/^<[^>]*>/,'').replace(/<(\w+:)?(from|to)>[\s\S]*?<\/\1\2>/g,'').replace(/<(?:\w+:)?(pos|ext)\b[^>]*?\/>/g,''));
export const joinDrawing=d=>d.head+d.kids.join('')+d.tail;

const num=(x,t)=>{const m=new RegExp(`<(?:\\w+:)?${t}>\\s*(-?\\d+)\\s*</`).exec(x);return m?+m[1]:0};
export const cellPos=x=>({col:num(x,'col'),row:num(x,'row'),dx:num(x,'colOff')/EMU,dy:num(x,'rowOff')/EMU});
// the file's own crop of a picture (fractions of the full picture)
export function cropOf(xml){
 const m=/<(?:\w+:)?srcRect\b([^>]*?)\/?>/.exec(xml),c={l:0,t:0,r:0,b:0};if(!m)return c;
 for(const k of 'ltrb'){const v=attrOf(m[1],k);c[k]=Math.max(0,Math.min(0.95,(v==null?0:+v)/100000))||0}
 return c;
}
const srcRectXml=(pre,c)=>{
 const f=k=>Math.round(Math.max(0,c?.[k]||0)*100000);
 if(!(f('l')||f('t')||f('r')||f('b')))return '';
 return `<${pre}srcRect${['l','t','r','b'].map(k=>f(k)?` ${k}="${f(k)}"`:'').join('')}/>`;
};
function setCrop(xml,c){
 const bf=/<((?:\w+:)?)blipFill\b[^>]*>[\s\S]*?<\/\1blipFill>/.exec(xml);if(!bf)return xml;
 const ap=/<((?:\w+:)?)blip\b/.exec(bf[0]),pre=ap?ap[1]:'a:';
 let inner=bf[0].replace(/<(?:\w+:)?srcRect\b[^>]*?\/>/,'');
 const sr=srcRectXml(pre,c);
 if(sr){
  const st=/<(?:\w+:)?(?:stretch|tile)\b/.exec(inner);
  if(st)inner=inner.slice(0,st.index)+sr+inner.slice(st.index);
  else{const e=/<\/(?:\w+:)?blipFill>$/.exec(inner);inner=inner.slice(0,e.index)+sr+inner.slice(e.index)}
 }
 return xml.slice(0,bf.index)+inner+xml.slice(bf.index+bf[0].length);
}
const setXfrmExt=(xml,cx,cy)=>xml.replace(/(<(?:\w+:)?spPr\b[\s\S]*?<(?:\w+:)?xfrm\b[\s\S]*?<(?:\w+:)?ext\b[^>]*?)\bcx="\d+"([^>]*?)\bcy="\d+"/,`$1cx="${cx}"$2cy="${cy}"`);
const embedOf=xml=>{const m=/<(?:\w+:)?blip\b[^>]*?\b\w+:embed="([^"]+)"/.exec(xml);return m?m[1]:null};
const fromXml=(pre,at)=>`<${pre}from><${pre}col>${at.col}</${pre}col><${pre}colOff>${emu(at.dx||0)}</${pre}colOff><${pre}row>${at.row}</${pre}row><${pre}rowOff>${emu(at.dy||0)}</${pre}rowOff></${pre}from>`;

// One anchor with its edit applied. e = {at?, width, height, crop?, ref:{width,height,crop}}. Returns the new xml.
export function editAnchor(xml,e){
 const am=ANCHOR.exec(xml);if(!am)throw new Error('not an anchor');
 const pre=am[1]||'',kind=am[2],ref=e.ref||{};
 const moved=!!(e.at&&e.at.kind==='cell'),w=Number(e.width),h=Number(e.height);
 const resized=w>0&&h>0&&(Math.abs(w-(ref.width??w))>0.01||Math.abs(h-(ref.height??h))>0.01);
 let out=xml;
 const crop=e.crop,cropped=crop&&['l','t','r','b'].some(k=>Math.abs((crop[k]||0)-(ref.crop?.[k]||0))>1e-6);
 if(cropped)out=setCrop(out,crop);
 if(!moved&&!resized)return out;
 const cx=resized?emu(w):null,cy=resized?emu(h):null;
 if(kind==='twoCellAnchor'){
  // the second corner depends on column widths a writer does not know: the picture becomes a one-cell anchor with an exact size
  const from=moved?fromXml(pre,e.at):/<(?:\w+:)?from>[\s\S]*?<\/(?:\w+:)?from>/.exec(out)[0];
  const ew=resized?cx:emu(ref.width||w),eh=resized?cy:emu(ref.height||h);
  if(!(ew>0&&eh>0))throw Object.assign(new Error('The size of this picture is not known, so it cannot be moved here.'),{friendly:true,hmpFriendly:true});
  out=out.replace(/^<(\w+:)?twoCellAnchor\b[^>]*>/,`<${pre}oneCellAnchor>`).replace(/<\/(\w+:)?twoCellAnchor>\s*$/,`</${pre}oneCellAnchor>`)
   .replace(/<(?:\w+:)?from>[\s\S]*?<\/(?:\w+:)?from>/,from+`<${pre}ext cx="${ew}" cy="${eh}"/>`).replace(/<(?:\w+:)?to>[\s\S]*?<\/(?:\w+:)?to>/,'');
  return setXfrmExt(out,ew,eh);
 }
 if(moved){
  if(kind==='oneCellAnchor')out=out.replace(/<(?:\w+:)?from>[\s\S]*?<\/(?:\w+:)?from>/,fromXml(pre,e.at));
  else{ // absoluteAnchor -> one-cell anchor at the cell
   out=out.replace(/^<(\w+:)?absoluteAnchor\b[^>]*>/,`<${pre}oneCellAnchor>`).replace(/<\/(\w+:)?absoluteAnchor>\s*$/,`</${pre}oneCellAnchor>`).replace(/<(?:\w+:)?pos\b[^>]*?\/>/,fromXml(pre,e.at));
  }
 }
 if(resized){
  out=out.replace(/(<(?:\w+:)?ext\b)[^>]*?\bcx="\d+"[^>]*?\bcy="\d+"[^>]*?\/>/,`$1 cx="${cx}" cy="${cy}"/>`);   // the anchor's own size (first ext)
  out=setXfrmExt(out,cx,cy);
 }
 return out;
}

// Remove the relationship of a deleted picture and the media part when nothing else uses it.
// pkg has no "remove a part": the bytes of an orphan PNG / JPEG are replaced by a 1 x 1 picture so a deleted picture does not stay in the file.
export const TINY_PNG=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0));
export const TINY_JPG=Uint8Array.from(atob('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='),c=>c.charCodeAt(0));
export async function dropRelAndMedia(pkg,drawingPart,rids,remainingXml){
 const relsName=relPart(drawingPart);let rels=txt(await pkg.read(relsName));if(!rels)return;
 const used=remainingXml.join('');
 for(const rid of rids){
  if(!rid||new RegExp(`["']${rid}["']`).test(used))continue;
  const rm=new RegExp(`<Relationship\\b[^>]*\\bId="${rid}"[^>]*?/>`).exec(rels),tg=rm&&/\bTarget="([^"]+)"/.exec(rm[0]);if(!rm)continue;
  rels=rels.replace(rm[0],'');
  let media=null;if(tg&&!/\bTargetMode="External"/.test(rm[0])){try{media=resolvePart(drawingPart,tg[1])}catch{}}
  if(!media||!pkg.has(media))continue;
  let shared=false;
  for(const n of pkg.names()){
   if(!n.endsWith('.rels'))continue;
   const body=n===relsName?rels:txt(await pkg.read(n));if(!body)continue;
   const base=n.replace(/_rels\/([^/]*)\.rels$/,'$1').replace(/^\/?/,'');
   for(const m of body.matchAll(/<Relationship\b[^>]*?\bTarget="([^"]+)"[^>]*?>/g)){
    if(/TargetMode="External"/.test(m[0]))continue;
    try{if(resolvePart(base,m[1])===media){shared=true;break}}catch{}
   }
   if(shared)break;
  }
  if(shared)continue;
  const ext=media.split('.').pop().toLowerCase();
  if(ext==='png')pkg.write(media,TINY_PNG);else if(ext==='jpg'||ext==='jpeg')pkg.write(media,TINY_JPG);
 }
 pkg.write(relsName,rels);
}

// ops: z-order ops of the sheet, in command order. list: [{id, xml}] in drawing order. Returns the new order.
export function applyZ(list,ops){
 let l=list.slice();
 for(const op of ops){
  const i=l.findIndex(x=>x.id===op.id);if(i<0)continue;
  const [it]=l.splice(i,1);
  if(op.to==='front')l.push(it);
  else if(op.to==='back')l.unshift(it);
  else{
   const ref=op.to?.above??op.to?.below,j=l.findIndex(x=>x.id===ref);
   if(j<0){l.splice(i,0,it);continue}
   l.splice(op.to.above!==undefined?j+1:j,0,it);
  }
 }
 return l;
}
