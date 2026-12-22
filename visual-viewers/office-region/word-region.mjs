// WordprocessingML logical paragraph interval reader.
// A paragraph number is NOT a printed page number. A true layout engine must
// resolve sections, styles, fonts, tables and flow before requesting paper regions.
import {getIndex} from './xml-position-index.mjs';
import {openPackage,is,attr} from './ooxml-parts.mjs?v=328752b0';
// Streaming mode (Ctrl+F): pass onParagraph (called once per paragraph, in order, for the whole body) and optionally gate (awaited before every
// 64 KB read of the file: lets the consumer apply back-pressure). One pass, no seek index, nothing kept: memory does not grow with the document.
const gated=(file,gate)=>({size:file.size,name:file.name,slice:(a,b)=>({arrayBuffer:async()=>{await gate();return file.slice(a,b).arrayBuffer()}})});
export async function readWordParagraphRange(file,first,last,{signal,onParagraph,gate}={}){
 if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first||(!onParagraph&&last-first>=1024))throw new Error('Invalid paragraph range');
 const pkg=await openPackage(gate?gated(file,gate):file,signal);let idx=0,p=null,text=false,chars=0,body=false,pDepth=-1,inPPr=false,mText=false,fallback=0;
 const paragraphs=[],unsupported=new Set(['pagination, style inheritance, font metrics and layout not implemented']);
 const index=onParagraph?null:getIndex(file,'word:'+pkg.main);let lastMark=-128;
 await pkg.scanPart(pkg.main,t=>{
  const add=s=>{chars+=s.length;if(chars>1048576)throw new Error('Visible paragraph text budget');p.text+=s};
  if(t.type==='text'){if(p&&(text||mText))add(t.text);return}
  if(is(t,'w','body')){body=t.type==='start';return}if(!body)return;
  if(is(t,'w','p')){
   if(t.type==='start'){if(pDepth>=0){unsupported.add('nested paragraph');return}idx++;if(idx>last)return false;if(onParagraph)chars=0;pDepth=t.depth;inPPr=mText=false;fallback=0;p=idx>=first?{number:idx,text:'',explicitPageBreaks:0}:null;}
   else if(t.depth===pDepth){if(p)onParagraph?onParagraph(p):paragraphs.push(p);p=null;text=false;pDepth=-1;if(idx>=last)return false}return;
  }
  if(!p)return;
  // Word's own alternative copy of a drawing/text box (mc:Fallback) would repeat the same content.
  if(t.local==='Fallback'&&t.uri==='http://schemas.openxmlformats.org/markup-compatibility/2006'){fallback+=t.type==='start'?1:-1;return}
  if(fallback>0)return;
  if(is(t,'w','pPr')){inPPr=t.type==='start';return}
  if(is(t,'w','t'))text=t.type==='start';
  // A tab STOP definition (w:pPr/w:tabs/w:tab) is not a tab character in the text.
  if(t.type==='start'&&is(t,'w','tab')&&!inPPr)add('\t');
  // Equations (OMML): shown as linear text, fractions as (a)/(b), instead of vanishing.
  if(is(t,'m','t')){mText=t.type==='start';return}
  if(is(t,'m','num')||is(t,'m','den')){if(t.type==='start')add('(');else add(is(t,'m','num')?')/':')');return}
  if(t.type==='start'&&is(t,'m','sub'))add('_');
  if(t.type==='start'&&is(t,'m','sup'))add('^');
  if(t.type==='start'&&is(t,'m','rad'))add('\u221a');
  if(t.type==='start'&&(is(t,'w','drawing')||is(t,'w','pict'))){add('[Picture]');unsupported.add('pictures are shown as a label')}
  if(t.type==='start'&&is(t,'w','object')){add('[Object]');unsupported.add('embedded objects are shown as a label')}
  if(t.type==='start'&&(is(t,'w','br')||is(t,'w','cr'))){add('\n');if(attr(t,'w','type')==='page')p.explicitPageBreaks++}
  if(t.type==='start'&&['drawing','object','fldSimple','fldChar','ins','del','sdt'].some(n=>is(t,'w',n)))unsupported.add(t.local);
 },{index,target:first,onResume(cp){if(cp){idx=cp.previous;body=true;lastMark=cp.number}},onCheckpoint:onParagraph?null:(t,snapshot)=>{
  if(body&&pDepth===-1&&is(t,'w','p')&&idx+1-lastMark>=128){index.add(idx+1,idx,snapshot);lastMark=idx+1}
 }});
 return {part:pkg.main,first,last,paragraphs,unsupported:[...unsupported],complete:false};
}
