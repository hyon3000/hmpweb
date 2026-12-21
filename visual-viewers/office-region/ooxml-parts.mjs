// HMP bounded OOXML package primitives. No whole-file reads.
// This is an incremental reader, not an ISO/IEC 29500 conformance claim.
import {openZip} from './xlsx-region.mjs';
const N={
 p:new Set(['http://schemas.openxmlformats.org/presentationml/2006/main','http://purl.oclc.org/ooxml/presentationml/main']),
 a:new Set(['http://schemas.openxmlformats.org/drawingml/2006/main','http://purl.oclc.org/ooxml/drawingml/main']),
 w:new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main']),
 r:new Set(['http://schemas.openxmlformats.org/officeDocument/2006/relationships','http://purl.oclc.org/ooxml/officeDocument/relationships']),
 rel:new Set(['http://schemas.openxmlformats.org/package/2006/relationships']),
 m:new Set(['http://schemas.openxmlformats.org/officeDocument/2006/math','http://purl.oclc.org/ooxml/officeDocument/math'])
};
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
export const is=(t,ns,name)=>N[ns]?.has(t.uri)&&t.local===name;
const LIMIT=1048576;
function unescapeXml(s){
 return s.replace(/&([^;]+);/g,(_,e)=>{
  const named={amp:'&',lt:'<',gt:'>',apos:"'",quot:'"'};
  if(Object.hasOwn(named,e))return named[e];
  check(/^#(?:x[0-9a-fA-F]+|[0-9]+)$/.test(e),'Unsupported XML entity');
  const n=e[1]==='x'?parseInt(e.slice(2),16):Number(e.slice(1));
  check(n===9||n===10||n===13||(n>=32&&n<=0xd7ff)||(n>=0xe000&&n<=0xfffd)||(n>=0x10000&&n<=0x10ffff),'Invalid XML code point');
  return String.fromCodePoint(n);
 });
}
function split(q){const i=q.indexOf(':');return i<0?['',q]:[q.slice(0,i),q.slice(i+1)]}
export function attr(t,ns,name){return t.attributes?.find(a=>a.local===name&&(ns?N[ns]?.has(a.uri):a.uri===''))?.value}
export async function scanXml(stream,visit,signal,{resume=null,onCheckpoint=null}={}){
 const reader=stream.getReader();let dec=null,buf='',stack=[],ended=false,initial=new Uint8Array(0),retained=0;
 let scope=Object.assign(Object.create(null),{xml:'http://www.w3.org/XML/1998/namespace'});
 let encoding=resume?.encoding,base=resume?.offset??0;
 const encoder=new TextEncoder();
 const byteLength=t=>encoding==='utf-8'?encoder.encode(t).length:t.length*2;
 if(resume){dec=new TextDecoder(encoding,{fatal:true,ignoreBOM:true});stack=resume.stack.slice();scope=resume.scope;retained=resume.retained;}

 try {
  while(!ended){
   signal?.throwIfAborted();
   const {value,done}=await reader.read();ended=done;
   let bytes=value??new Uint8Array();
   if(!dec){
    const b=new Uint8Array(initial.length+bytes.length);b.set(initial);b.set(bytes,initial.length);bytes=b;
    if(b.length<4&&!done){initial=b;continue}
    const enc=(b[0]===0xff&&b[1]===0xfe)||(b[0]===0x3c&&b[1]===0)?'utf-16le':(b[0]===0xfe&&b[1]===0xff)||(b[0]===0&&b[1]===0x3c)?'utf-16be':'utf-8';
    encoding=enc;
    if(onCheckpoint){base=(enc==='utf-8'&&b[0]===0xef&&b[1]===0xbb&&b[2]===0xbf)?3:((b[0]===0xff&&b[1]===0xfe)||(b[0]===0xfe&&b[1]===0xff))?2:0;}
    dec=new TextDecoder(enc,{fatal:true});
   }
   buf+=dec.decode(bytes,{stream:!done});let p=0;
   while(p<buf.length){
    if(buf[p]!=='<'){
     let q=buf.indexOf('<',p);if(q<0&&!done)break;if(q<0)q=buf.length;
     check(q-p<=LIMIT,'XML text budget');if(visit({type:'text',text:unescapeXml(buf.slice(p,q))})===false)return;p=q;continue;
    }
    let marker=buf.startsWith('<!--',p)?'-->':buf.startsWith('<?',p)?'?>':buf.startsWith('<![CDATA[',p)?']]>':null;
    if(marker){const q=buf.indexOf(marker,p+2);if(q<0)break;check(q-p<=LIMIT,'XML token budget');if(marker===']]>'&&visit({type:'text',text:buf.slice(p+9,q)})===false)return;p=q+marker.length;continue}
    if(buf.startsWith('<!',p)){if(!done&&buf.length-p<9)break;throw new Error('DTD forbidden')}
    let q=p+1,quote='';for(;q<buf.length;q++){const c=buf[q];if(quote){if(c===quote)quote=''}else if(c==='"'||c==="'")quote=c;else if(c==='>')break}
    if(q===buf.length)break;check(q-p<=LIMIT,'XML token budget');
    const tagStart=p,raw=buf.slice(p+1,q);p=q+1;
    if(raw.startsWith('/')){
     const qname=raw.slice(1).trim(),top=stack.pop();check(top?.qname===qname,'Mismatched XML closing tag');
     if(visit({...top.token,type:'end'})===false)return;scope=top.old;retained-=top.cost;continue;
    }
    const empty=raw.endsWith('/'),body=empty?raw.slice(0,-1):raw;
    const m=/^([^\s/<>]+)([\s\S]*)$/.exec(body);check(m,'Invalid XML tag');
    const qname=m[1],old=scope;scope=Object.create(old);
    const attrs=[];let attrCount=0;let rest=m[2];const re=/^\s+([^\s=<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
    while(rest.trim()){check(++attrCount<=4096,'XML attribute count budget');const a=re.exec(rest);check(a,'Invalid XML attribute');rest=rest.slice(a[0].length);const value=unescapeXml(a[2]??a[3]);
     if(a[1]==='xmlns')scope['']=value;else if(a[1].startsWith('xmlns:'))scope[a[1].slice(6)]=value;else attrs.push({qname:a[1],value});
    }
    const [prefix,local]=split(qname);check(!prefix||scope[prefix],'Unbound namespace');
    const attributes=attrs.map(a=>{const [pr,lo]=split(a.qname);check(!pr||scope[pr],'Unbound attribute namespace');return {...a,local:lo,uri:pr?scope[pr]:''}});
    const token={type:'start',local,uri:scope[prefix]??'',attributes,depth:stack.length};
    if(onCheckpoint)onCheckpoint(token,()=>({encoding,offset:base+byteLength(buf.slice(0,tagStart)),stack:stack.slice(),scope:old,retained}));
    if(visit(token)===false)return;
    if(empty){if(visit({...token,type:'end'})===false)return;scope=old}
    else {check(stack.length<256,'XML nesting budget');const cost=raw.length+attrCount*64;retained+=cost;check(retained<=4*LIMIT,'XML retained stack budget');stack.push({qname,token,old,cost})}
   }
   if(onCheckpoint)base+=byteLength(buf.slice(0,p));buf=buf.slice(p);check(buf.length<=LIMIT,'XML token budget');if(done)check(!buf.length&&!stack.length,'Truncated XML');
  }
 } finally {await reader.cancel().catch(()=>{});reader.releaseLock()}
}
export function resolvePart(source,target){
 check(typeof target==='string'&&!/[\\?#]/.test(target)&&!target.includes(':'),'Unsupported internal OPC target');
 const raw=(target.startsWith('/')?'':source.slice(0,source.lastIndexOf('/')+1))+target;
 const seg=[];for(const s of raw.split('/')){if(!s||s==='.')continue;if(s==='..'){check(seg.length,'OPC target escapes package');seg.pop()}else seg.push(s)}
 check(seg.length,'Empty OPC target');return seg.join('/');
}
function relPart(source){if(!source)return '_rels/.rels';const i=source.lastIndexOf('/');return source.slice(0,i+1)+'_rels/'+source.slice(i+1)+'.rels'}
export async function openPackage(file,signal){
 const zip=await openZip(file,signal);
 async function scanPart(part,visit,options={}){
  const e=(await zip.find([part])).get(part);check(e,'Missing OPC part: '+part);
  const resume=options.index?.find(options.target,cp=>zip.canSeek(e,cp.offset))??null;
  options.onResume?.(resume);
  return scanXml(await zip.stream(e,resume?.offset??0),visit,signal,{resume,onCheckpoint:options.onCheckpoint});
 }
 async function relationship(source,predicate){
  let found;await scanPart(relPart(source),t=>{
   if(t.type!=='start'||!is(t,'rel','Relationship'))return;
   const id=attr(t,null,'Id'),type=attr(t,null,'Type'),target=attr(t,null,'Target');
   if(attr(t,null,'TargetMode')==='External'||!predicate(id,type))return;
   found=resolvePart(source,target);return false;
  });check(found,'OPC relationship not found');return found;
 }
 const main=await relationship('',(_,type)=>[...N.r].some(ns=>type===ns+'/officeDocument'));
 async function readPart(part,max=8*1024*1024){
  const e=(await zip.find([part])).get(part);check(e&&e.usize<=max,'Binary part budget');
  const r=(await zip.stream(e)).getReader();const bytes=new Uint8Array(e.usize);let pos=0;
  try{for(;;){signal?.throwIfAborted();const {value,done}=await r.read();if(done)break;check(pos+value.length<=bytes.length,'Binary part overflow');bytes.set(value,pos);pos+=value.length}check(pos===bytes.length,'Binary part truncated');return bytes}
  finally{await r.cancel().catch(()=>{});r.releaseLock()}
 }
 return {main,scanPart,relationship,readPart};
}
