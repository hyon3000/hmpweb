// One-slide OPC package: preserve original compressed members; never read the source into one buffer.
import {openZip} from './xlsx-region.mjs?v=221';
import {scanXml,attr,resolvePart,is,relPart} from './ooxml-parts.mjs?v=221';
import {crc32,zipBlob as zipBuild} from './zip-build.mjs?v=221';
import {xmlEsc} from '../rebuild/common/bytes.mjs';
const E=new TextEncoder(),R='http://schemas.openxmlformats.org/package/2006/relationships',C='http://schemas.openxmlformats.org/package/2006/content-types';
const check=(x,m)=>{if(!x)throw Error(m)},esc=xmlEsc;
const relName=relPart;
const crc=crc32;
const zipBlob=(entries,max)=>zipBuild(entries,max,{type:'application/vnd.openxmlformats-officedocument.presentationml.presentation',limit:'ZIP member limit',budget:'Slide package exceeds compressed budget'});
export async function buildSlidePackage(file,number,{signal,maxPackage=8*1048576,maxExpanded=64*1048576,maxParts=1024}={}){
 check(Number.isSafeInteger(number)&&number>=1,'Invalid slide');const zip=await openZip(file,signal),entries=new Map(),warnings=new Set(),seen=new Set();let expanded=0,compressed=0;
 async function find(p){return (await zip.find([p])).get(p)}
 async function scan(p,visit){const e=await find(p);check(e,'Missing OPC part '+p);return scanXml(await zip.stream(e),visit,signal)}
 function add(name,data,method,usize,checksum){check(!entries.has(name)&&entries.size<maxParts,'Slide dependency count budget');expanded+=usize;compressed+=data.size??data.length;check(expanded<=maxExpanded&&compressed<=maxPackage,'Slide dependency byte budget');entries.set(name,{name,data,method,usize,checksum});}
 function text(name,s){const b=E.encode(s);add(name,b,0,b.length,crc(b));}
 async function raw(p){const e=await find(p);check(e&&Number.isInteger(e.crc),'Missing member/CRC '+p);const start=await zip.memberStart(e,p);add(p,file.slice(start,start+e.csize),e.method,e.usize,e.crc);}
 async function relations(p,filter){const name=relName(p),e=await find(name);if(!e)return [];const list=[];await scanXml(await zip.stream(e),t=>{if(t.type!=='start'||t.uri!==R||t.local!=='Relationship')return;const id=attr(t,null,'Id'),type=attr(t,null,'Type'),target=attr(t,null,'Target'),mode=attr(t,null,'TargetMode');check(id&&type&&target,'Invalid relationship');const q={id,type,target,mode};if(filter(q)){check(list.length<maxParts,'Relationship budget');list.push(q)}},signal);return list;}
 function rels(p,list){if(!list.length)return;text(relName(p),`<Relationships xmlns="${R}">${list.map(q=>`<Relationship Id="${esc(q.id)}" Type="${esc(q.type)}" Target="${esc(q.target)}"${q.mode?` TargetMode="${esc(q.mode)}"`:''}/>`).join('')}</Relationships>`);}
 const root=await relations('',q=>q.type.endsWith('/officeDocument')&&q.mode!=='External');check(root.length===1,'Presentation root');const main=resolvePart('',root[0].target);rels('',root);
 // Stream presentation metadata. Retain only selected slide and bounded non-slide presentation settings.
 let ordinal=0,slideId=null,slideRel=null,prefixes=new Map(),parts=[],skipDepth=-1,rootOpen='',rootClose='',depth=0,capture=false,captureBytes=0;
 const namespaces=new Map();function qname(uri,local){if(!uri)return local;if(uri==='http://www.w3.org/XML/1998/namespace')return 'xml:'+local;let p=namespaces.get(uri);if(!p){p=uri.endsWith('/presentationml/2006/main')||uri.endsWith('/presentationml/main')?'p':uri.endsWith('/drawingml/2006/main')||uri.endsWith('/drawingml/main')?'a':uri.endsWith('/relationships')?'r':'n'+namespaces.size;namespaces.set(uri,p)}return p+':'+local;}
 function emit(s){captureBytes+=s.length;check(captureBytes<=1048576,'Presentation metadata budget');parts.push(s)}
 const keep=new Set(['sldMasterIdLst','sldSz','notesSz','defaultTextStyle','embeddedFontLst','notesMasterIdLst','handoutMasterIdLst']);
 await scan(main,t=>{if(t.type==='text'){if(capture)emit(esc(t.text));return}if(t.type==='start'){
 if(t.depth===0){check(is(t,'p','presentation'),'PresentationML root');rootOpen=qname(t.uri,t.local);rootClose=rootOpen;rootOpen+=(t.attributes??[]).filter(a=>!a.uri).map(a=>` ${a.local}="${esc(a.value)}"`).join('');return}
 if(is(t,'p','sldId')&&t.depth===2){if(++ordinal===number){slideId=attr(t,null,'id');slideRel=attr(t,'r','id')}return}
 if(t.depth===1){capture=keep.has(t.local)&&!['notesMasterIdLst','handoutMasterIdLst'].includes(t.local);if(is(t,'p','sldIdLst'))emit('@@HMP_SLIDE@@');}
 if(capture){const tag=qname(t.uri,t.local),attrs=(t.attributes??[]).filter(a=>!a.uri.includes('markup-compatibility')).map(a=>` ${qname(a.uri,a.local)}="${esc(a.value)}"`).join('');emit(`<${tag}${attrs}>`)}
 }else if(capture){emit(`</${qname(t.uri,t.local)}>`);if(t.depth===1)capture=false}});
 check(slideId&&slideRel,'Slide not found');const mainRels=await relations(main,q=>q.id===slideRel||['slideMaster','theme','tableStyles','presProps','viewProps','font'].some(t=>q.type.endsWith('/'+t)));check(mainRels.some(q=>q.id===slideRel&&q.type.endsWith('/slide')),'Slide relationship missing');
 const pns=[...namespaces].find(([u,p])=>p==='p')?.[0],rns=[...namespaces].find(([u,p])=>p==='r')?.[0]??'http://schemas.openxmlformats.org/officeDocument/2006/relationships';namespaces.set(rns,'r');
 const one=`<p:sldIdLst><p:sldId id="${esc(slideId)}" r:id="${esc(slideRel)}"/></p:sldIdLst>`;const ns=[...namespaces].map(([u,p])=>` xmlns:${p}="${esc(u)}"`).join('');text(main,`<${rootOpen}${ns}>${parts.join('').replace('@@HMP_SLIDE@@',one)}</${rootClose}>`);rels(main,mainRels.filter(q=>q.mode!=='External'));
 async function visit(p){signal?.throwIfAborted();if(seen.has(p)||p===main)return;seen.add(p);check(seen.size<=maxParts,'Slide dependency graph budget');await raw(p);const rs=await relations(p,q=>{if(q.mode==='External'){if(q.type.endsWith('/hyperlink'))return true;warnings.add('External non-hyperlink relationship omitted');return false}if(/\/(notesSlide|notesMaster|comments|commentAuthors|slide|video|audio|media|vbaProject|oleObject|control)$/.test(q.type)){warnings.add('Non-static or non-slide dependency omitted: '+q.type.split('/').at(-1));return false}return true});rels(p,rs);for(const q of rs)if(q.mode!=='External')await visit(resolvePart(p,q.target));}
 for(const q of mainRels)if(q.mode!=='External')await visit(resolvePart(main,q.target));
 const types=[];await scan('[Content_Types].xml',t=>{if(t.type!=='start'||t.uri!==C)return;const type=attr(t,null,'ContentType');if(t.local==='Default'){const ext=attr(t,null,'Extension');if([...entries.keys()].some(p=>p.toLowerCase().endsWith('.'+ext.toLowerCase())))types.push(`<Default Extension="${esc(ext)}" ContentType="${esc(type)}"/>`)}else if(t.local==='Override'){const p=attr(t,null,'PartName');if(entries.has(p.slice(1)))types.push(`<Override PartName="${esc(p)}" ContentType="${esc(p.slice(1)===main?'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml':type)}"/>`)}check(types.length<=maxParts*2,'Content type budget')});text('[Content_Types].xml',`<Types xmlns="${C}">${types.join('')}</Types>`);
 return {blob:zipBlob([...entries.values()],maxPackage),warnings:[...warnings],parts:entries.size,expanded,compressed};
}
