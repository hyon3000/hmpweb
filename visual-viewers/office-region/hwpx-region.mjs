// HWPX bounded logical paragraph preview. Not a paper layout engine.
import {getIndex} from './xml-position-index.mjs';
import {openZip} from './xlsx-region.mjs?v=328752b0';
import {scanXml} from './ooxml-parts.mjs?v=328752b0';
import {openHwpxPackage} from './hwpx-package.mjs?v=b27fa239';
const HP='http://www.hancom.co.kr/hwpml/2011/paragraph', HS='http://www.hancom.co.kr/hwpml/2011/section';
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
export async function readHwpxRange(file,section,first,last,{signal,includeNested=false}={}){
 check([section,first,last].every(Number.isSafeInteger)&&section>=1&&first>=1&&last>=first&&last-first<1024,'Invalid HWPX range');
 const zip=await openZip(file,signal);
 async function scan(part,visit,options={}){const e=(await zip.find([part])).get(part);check(e,'Missing HWPX part: '+part);
 const resume=options.index?.find(options.target,cp=>zip.canSeek(e,cp.offset))??null;options.onResume?.(resume);
 return scanXml(await zip.stream(e,resume?.offset??0),visit,signal,{resume,onCheckpoint:options.onCheckpoint})}
 // One package resolver (hwpx-package.mjs): spine order, header, href -> member path.
 const pkg=await openHwpxPackage(zip,{signal}),item=pkg.sections[section-1];
 check(item,'HWPX section not found (only conventional section parts supported)');
 const part=await pkg.resolve(item,'Missing or ambiguous HWPX section path'),sections=pkg.sections.length;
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
