// PresentationML bounded slide selection and simple shape geometry extraction.
// NOT a complete slide renderer: unsupported layout/shape features are reported.
import {readSlideObjects} from './slide-objects.mjs';
import {openPackage,is,attr} from './ooxml-parts.mjs';
const num=(v)=>{const n=Number(v);if(!Number.isSafeInteger(n)||v==null)throw new Error('Invalid EMU coordinate');return n};
export async function readSlideRegion(file,slideNumber,rect,{signal}={}){
 if(!Number.isSafeInteger(slideNumber)||slideNumber<1||!['x','y','w','h'].every(k=>Number.isSafeInteger(rect[k]))||rect.w<=0||rect.h<=0)throw new Error('Invalid slide viewport');
 const pkg=await openPackage(file,signal);let idx=0,relId,size;
 await pkg.scanPart(pkg.main,t=>{
  if(t.type!=='start')return;
  if(is(t,'p','sldId')&&++idx===slideNumber)relId=attr(t,'r','id');
  if(is(t,'p','sldSz'))size={w:num(attr(t,null,'cx')),h:num(attr(t,null,'cy'))};
  if(relId&&size)return false;
 });
 if(!relId||!size)throw new Error('Slide or slide size not found');
 const part=await pkg.relationship(pkg.main,(id,type)=>id===relId&&type?.endsWith('/slide'));
 const shapes=[],unsupported=new Set(['master/layout/theme inheritance not resolved']);let s=null,text=false,chars=0,groupDepth=0;
 const overlap=b=>b.x<rect.x+rect.w&&b.x+b.w>rect.x&&b.y<rect.y+rect.h&&b.y+b.h>rect.y;
 await pkg.scanPart(part,t=>{
  if(t.type==='text'){if(s&&text&&s.box&&overlap(s.box)){chars+=t.text.length;if(chars>1048576)throw new Error('Visible text budget');s.text+=t.text}return}
  if(is(t,'p','grpSp')){groupDepth+=t.type==='start'?1:-1;unsupported.add('group transform');return}
  if(groupDepth)return;
  if(t.type==='start'&&['pic','graphicFrame','cxnSp','contentPart'].some(n=>is(t,'p',n)))unsupported.add(t.local);
  if(is(t,'p','sp')){
   if(t.type==='start')s={depth:t.depth,text:'',box:null,off:null,ext:null,rot:0,unsupported:false};
   else if(s){if(s.box&&overlap(s.box)&&!s.unsupported){if(shapes.length>=4096)throw new Error('Visible shape budget');shapes.push({box:s.box,text:s.text})}else if(!s.box)unsupported.add('inherited or missing geometry');s=null;text=false}return;
  }
  if(!s)return;
  if(t.type==='start'&&is(t,'a','xfrm')){if(Number(attr(t,null,'rot')??0)!==0||['1','true'].includes(attr(t,null,'flipH'))||['1','true'].includes(attr(t,null,'flipV'))){s.unsupported=true;unsupported.add('rotation or reflection')}}
  if(t.type==='start'&&is(t,'a','off'))s.off={x:num(attr(t,null,'x')),y:num(attr(t,null,'y'))};
  if(t.type==='start'&&is(t,'a','ext'))s.ext={w:num(attr(t,null,'cx')),h:num(attr(t,null,'cy'))};
  if(s.off&&s.ext)s.box={...s.off,...s.ext};
  if(is(t,'a','t'))text=t.type==='start';
  if(t.type==='start'&&is(t,'a','p')&&s.text&&s.box&&overlap(s.box))s.text+='\n';
  if(t.type==='start'&&is(t,'a','prstGeom')&&attr(t,null,'prst')!=='rect')unsupported.add('non-rectangle geometry');
 });
 const extras=await readSlideObjects(pkg,part,rect);
 for(const w of extras.warnings)unsupported.add(w);
 return {slideNumber,part,size,shapes,objects:extras.objects,unsupported:[...unsupported],complete:false};
}
