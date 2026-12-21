// HWPX bounded logical paragraph preview. Not a paper layout engine.
import {getIndex} from './xml-position-index.mjs';
import {openZip} from './xlsx-region.mjs';
import {scanXml,attr,resolvePart} from './ooxml-parts.mjs?v=220';
const OPF='http://www.idpf.org/2007/opf', HP='http://www.hancom.co.kr/hwpml/2011/paragraph', HS='http://www.hancom.co.kr/hwpml/2011/section';
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
export async function readHwpxRange(file,section,first,last,{signal,includeNested=false}={}){
 check([section,first,last].every(Number.isSafeInteger)&&section>=1&&first>=1&&last>=first&&last-first<1024,'Invalid HWPX range');
 const zip=await openZip(file,signal);
 async function scan(part,visit,options={}){const e=(await zip.find([part])).get(part);check(e,'Missing HWPX part: '+part);
 const resume=options.index?.find(options.target,cp=>zip.canSeek(e,cp.offset))??null;options.onResume?.(resume);
 return scanXml(await zip.stream(e,resume?.offset??0),visit,signal,{resume,onCheckpoint:options.onCheckpoint})}
 let root=null;
 await scan('META-INF/container.xml',t=>{
  if(t.type==='start'&&t.local==='rootfile'&&attr(t,null,'media-type')==='application/hwpml-package+xml'){
   root=resolvePart('',attr(t,null,'full-path'));return false;
  }
 });
 check(root,'HWPX package root not found');
 // bounded metadata, ordered by spine, not by filename sort
 const items=new Map(),spine=[];
 await scan(root,t=>{
  if(t.type!=='start'||(t.uri!==OPF&&t.uri!==OPF+'/'))return;
  if(t.local==='item'){
   const id=attr(t,null,'id'),href=attr(t,null,'href');
   check(id&&href&&id.length<=1024&&href.length<=4096&&!items.has(id)&&items.size<4096,'HWPX manifest budget or duplicate');
   items.set(id,href);
  }
  if(t.local==='itemref'){check(spine.length<4096,'HWPX spine budget');spine.push(attr(t,null,'idref'))}
 });
 // Hancom packages commonly use package-root-relative Contents/... href.
 // Also accept paths relative to the HPF; no external URLs or traversal outside ZIP.
 let index=0,part=null;
 for(const id of spine){
  const href=items.get(id);check(href,'Missing spine item');
  if(!/(?:^|\/)section[^/]*\.xml$/i.test(href))continue;
  if(++index!==section)continue;
  const a=resolvePart('',href),b=resolvePart(root,href),found=await zip.find([...new Set([a,b])]);
  check(found.size===1,'Missing or ambiguous HWPX section path');
  part=found.keys().next().value;break;
 }
 check(part,'HWPX section not found (only conventional section parts supported)');
 const sections=spine.filter(id=>/(?:^|\/)section[^/]*\.xml$/i.test(items.get(id)??'')).length;
 const paragraphs=[],unsupported=new Set(['paper pagination, header styles, fonts and layout not implemented']);
 let idx=0,p=null,pDepth=-1,tDepth=-1,chars=0,rootSeen=false,more=false;
 const add=s=>{chars+=s.length;check(chars<=1048576,'Visible text budget');p.text+=s};
 const positionIndex=getIndex(file,'hwpx:'+part);let lastMark=-128;
 await scan(part,t=>{
  if(t.type==='text'){if(p&&tDepth>=0)add(t.text);return}
  if(t.type==='start'&&t.depth===0){check(t.uri===HS&&t.local==='sec','Unsupported HWPX section namespace or root');rootSeen=true}
  if(t.uri!==HP)return;
  if(t.local==='p'&&t.depth===1){
   if(t.type==='start'){idx++;if(idx>last){more=true;return false;}p=idx>=first?{number:idx,text:''}:null;pDepth=t.depth;}
   else if(p){paragraphs.push(p);p=null;tDepth=-1}
   return;
  }
  if(!p)return;
  if(t.type==='start'&&['tbl','pic','rect','ellipse','line','equation','ctrl','container','ole'].includes(t.local))unsupported.add(t.local);
  // Only top-level paragraph run text. Nested table paragraphs are not merged into body text.
  if(includeNested&&t.local==='p'&&t.depth>pDepth&&t.type==='end'){if(p.text&&!p.text.endsWith('\n'))add('\n');return;}
  if(t.local==='t'&&(includeNested||t.depth===pDepth+2)){
   tDepth=t.type==='start'?t.depth:-1;return;
  }
  if(t.type==='start'&&tDepth>=0&&t.depth===tDepth+1){
   if(t.local==='tab')add('\t');
   if(t.local==='lineBreak')add('\n');
  }
 },{index:positionIndex,target:first,onResume(cp){if(cp){idx=cp.previous;rootSeen=true;lastMark=cp.number}},onCheckpoint(t,snapshot){
  if(t.uri===HP&&t.local==='p'&&t.depth===1&&idx+1-lastMark>=128){positionIndex.add(idx+1,idx,snapshot);lastMark=idx+1}
 }});
 check(rootSeen,'Empty HWPX section');
 return {section,sections,part,first,last,more,paragraphs,unsupported:[...unsupported],complete:false};
}
