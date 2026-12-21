// Bounded HWPX layout input. Selected paragraphs + referenced binary resources only.
// Original ZIP members are represented by Blob slices, never by an entire source buffer.
import {openZip} from './xlsx-region.mjs';
import {scanXml,attr,resolvePart} from './ooxml-parts.mjs?v=220';
const HP='http://www.hancom.co.kr/hwpml/2011/paragraph', HS='http://www.hancom.co.kr/hwpml/2011/section', HH='http://www.hancom.co.kr/hwpml/2011/head', OPF='http://www.idpf.org/2007/opf/';
const enc=new TextEncoder(),check=(v,m)=>{if(!v)throw Error(m)},esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export const HWPX_WINDOW_LIMIT=8*1048576;
const XML_LIMIT=2*1048576, MAX_PARTS=2048;
const table=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i});
function crc(b){let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function xmlAttrs(a){return a.map(x=>` ${x.qname}="${esc(x.value)}"`).join('')}
function zipBlob(entries,max){let offset=0,centralBytes=0;const body=[],central=[];
 for(const {name,data,method,usize,checksum} of entries){const n=enc.encode(name),size=data.size??data.length;check(n.length<=65535&&size<2**32&&usize<2**32,'HWPX ZIP member limit');const h=new Uint8Array(30),v=new DataView(h.buffer),c=new Uint8Array(46),w=new DataView(c.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(8,method,true);v.setUint32(14,checksum,true);v.setUint32(18,size,true);v.setUint32(22,usize,true);v.setUint16(26,n.length,true);w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint16(10,method,true);w.setUint32(16,checksum,true);w.setUint32(20,size,true);w.setUint32(24,usize,true);w.setUint16(28,n.length,true);w.setUint32(42,offset,true);body.push(h,n,data);central.push(c,n);offset+=30+n.length+size;centralBytes+=46+n.length;check(offset+centralBytes+22<=max,'HWPX window compressed budget');}
 const e=new Uint8Array(22),d=new DataView(e.buffer);d.setUint32(0,0x06054b50,true);d.setUint16(8,entries.length,true);d.setUint16(10,entries.length,true);d.setUint32(12,centralBytes,true);d.setUint32(16,offset,true);return new Blob([...body,...central,e],{type:'application/hwp+zip'});
}
function serializer(){const ns=new Map([['http://www.w3.org/XML/1998/namespace','xml'],[HP,'hp'],[HS,'hs'],[HH,'hh']]);const used=new Map([...ns].map(([u,p])=>[p,u]));
 function q(uri,local){if(!uri)return local;let p=ns.get(uri);if(!p){p='hmpns'+ns.size;ns.set(uri,p);used.set(p,uri)}return p+':'+local}
 function captureScope(scope){for(let s=scope;s;s=Object.getPrototypeOf(s))for(const [p,u] of Object.entries(s)){if(!p||p==='xml'||p==='xmlns')continue;if(!used.has(p)){used.set(p,u);if(!ns.has(u))ns.set(u,p)}}}
 return {captureScope,tag(t){if(t.type==='text')return esc(t.text);const n=q(t.uri,t.local);if(t.type==='end')return `</${n}>`;return `<${n}${(t.attributes??[]).map(a=>{const v=t.uri===HP&&t.local==='cellSz'&&a.local==='height'&&!a.uri&&/^\d+$/.test(a.value)&&Number(a.value)>0x7fffffff&&Number(a.value)<=0xffffffff?'0':a.value;return ` ${q(a.uri,a.local)}="${esc(v)}"`}).join('')}>`},declarations(){return [...used].filter(([p])=>p!=='xml').map(([p,u])=>` xmlns:${p}="${esc(u)}"`).join('')}};
}
// Per-request bounded metadata: larger manifests use the existing text fallback rather than exhausting RAM.
export async function buildHwpxWindow(file,section,first,{signal,count=32,maxPackage=HWPX_WINDOW_LIMIT,maxExpanded=48*1048576}={}){
 check(Number.isSafeInteger(section)&&section>=1&&Number.isSafeInteger(first)&&first>=1&&Number.isSafeInteger(count)&&count>=1&&count<=64,'Invalid HWPX window');
 const zip=await openZip(file,signal),entries=new Map(),refs=new Set();let compressed=0,expanded=0;
 async function find(p){return (await zip.find([p])).get(p)}
 async function scan(p,visit,opts={}){const e=await find(p);check(e,'Missing HWPX part '+p);return scanXml(await zip.stream(e),visit,signal,opts)}
 async function readText(p){const e=await find(p);check(e&&e.usize<=XML_LIMIT,'HWPX XML budget');const r=(await zip.stream(e)).getReader(),d=new TextDecoder('utf-8',{fatal:true});let s='',n=0;try{for(;;){const {value,done}=await r.read();if(done)break;n+=value.length;check(n<=e.usize&&n<=XML_LIMIT,'HWPX XML length');s+=d.decode(value,{stream:true});}check(n===e.usize,'HWPX XML truncated');return s+d.decode()}finally{await r.cancel().catch(()=>{});r.releaseLock()}}
 function add(name,data,method,usize,checksum){const size=data.size??data.length;check(!entries.has(name)&&entries.size<MAX_PARTS,'HWPX dependency count');compressed+=size;expanded+=usize;check(compressed<=maxPackage&&expanded<=maxExpanded,'HWPX window dependency byte budget');entries.set(name,{name,data,method,usize,checksum})}
 function text(name,s){const b=enc.encode(s);add(name,b,0,b.length,crc(b))}
 async function raw(p,name=p){const e=await find(p);check(e&&Number.isInteger(e.crc),'Missing HWPX member/CRC '+p);const pos=await zip.memberStart(e,p);add(name,file.slice(pos,pos+e.csize),e.method,e.usize,e.crc)}
 let root=null;await scan('META-INF/container.xml',t=>{if(t.type==='start'&&t.local==='rootfile'&&attr(t,null,'media-type')==='application/hwpml-package+xml'){root=resolvePart('',attr(t,null,'full-path'));return false}});check(root,'HWPX package root missing');
 const manifest=new Map(),spine=[];let metadataBytes=0;
 await scan(root,t=>{if(t.type!=='start'||t.uri.replace(/\/$/,'')!==OPF.replace(/\/$/,''))return;if(t.local==='item'){const id=attr(t,null,'id'),href=attr(t,null,'href');check(id&&href&&!manifest.has(id)&&manifest.size<MAX_PARTS,'HWPX manifest budget');const attributes=t.attributes??[];metadataBytes+=attributes.reduce((n,a)=>n+a.qname.length+a.value.length+32,0);check(metadataBytes<=XML_LIMIT,'HWPX manifest byte budget');manifest.set(id,{id,href,attributes})}else if(t.local==='itemref'){check(spine.length<MAX_PARTS,'HWPX spine budget');spine.push(attr(t,null,'idref'))}});
 const sections=spine.map(id=>manifest.get(id)).filter(x=>x&&/(?:^|\/)section[^/]*\.xml$/i.test(x.href));check(section<=sections.length,'HWPX section not found');const selected=sections[section-1],header=[...manifest.values()].find(x=>/(?:^|\/)header\.xml$/i.test(x.href));check(header,'HWPX header missing');
 async function path(item){const a=resolvePart('',item.href),b=resolvePart(root,item.href),found=await zip.find([...new Set([a,b])]);check(found.size===1,'Missing or ambiguous HWPX dependency');return found.keys().next().value}
 const secPath=await path(selected),headerPath=await path(header);const ser=serializer(),fragments=[];let index=0,seenNext=false,active=false,current=[],currentBytes=0,retained=0,secProps=[],propDepth=-1,firstRunDepth=-1,firstRunAttrs=null,firstParaAttrs=null,colDepth=-1,firstCol=[],rootSeen=false,controlOrder=[];
 function push(a,s){a.push(s)}
 function collectRefs(t,set=refs){if(t.type==='start')for(const a of t.attributes??[])if(/binary.*ref/i.test(a.local)&&manifest.has(a.value))set.add(a.value)}
 await scan(secPath,t=>{
  if(t.type==='start'&&t.depth===0){check(t.uri===HS&&t.local==='sec','Invalid HWPX section');rootSeen=true;return}
  if(t.type==='end'&&t.depth===0)return;
  if(t.type==='start'&&t.depth===1){check(t.uri===HP&&t.local==='p','Unsupported top-level HWPX item');index++;if(index>first+count-1){seenNext=true;return false}active=index>=first;current=[];currentBytes=0;if(index===1)firstParaAttrs=t.attributes??[];}
  if(index===1){
   if(t.type==='start'&&t.depth===2&&t.uri===HP&&t.local==='run'&&firstRunDepth<0){firstRunDepth=2;firstRunAttrs=t.attributes??[]}
   if(t.type==='start'&&t.uri===HP&&t.local==='secPr'&&t.depth===3&&!secProps.length){propDepth=t.depth;controlOrder.push('section');}
   if(t.type==='start'&&t.uri===HP&&t.local==='colPr'&&t.depth===4&&!firstCol.length){colDepth=t.depth;controlOrder.push('column');}
   if(propDepth>=0){push(secProps,ser.tag(t));collectRefs(t);if(t.type==='end'&&t.depth===propDepth)propDepth=-1;}
   if(colDepth>=0){push(firstCol,ser.tag(t));if(t.type==='end'&&t.depth===colDepth)colDepth=-1;}
   check(secProps.reduce((n,s)=>n+s.length,0)<=262144&&firstCol.reduce((n,s)=>n+s.length,0)<=32768,'HWPX section properties budget');
  }
  if(active){const s=ser.tag(t);currentBytes+=s.length;check(retained+currentBytes<=XML_LIMIT,'HWPX selected XML budget');push(current,s);collectRefs(t);}
  if(t.type==='end'&&t.depth===1&&t.local==='p'){if(active){fragments.push(current.join(''));retained+=currentBytes}active=false;current=[];}
 },{onCheckpoint(t,cp){if(t.depth===1&&t.local==='p'&&index===0)ser.captureScope(cp().scope)}});
 check(rootSeen&&fragments.length,'HWPX paragraph range is empty');const last=first+fragments.length-1;
 // Supply section and column geometry for a later window, without duplicating earlier body text.
 // Preserve the original order of section properties and column controls,
 // both children of hp:run in the source. Do not put hp:ctrl under hp:p.
 if(first>1&&(secProps.length||firstCol.length)){
  const p=fragments[0],at=p.indexOf('>')+1;check(at>0,'HWPX paragraph wrapper');
  const sectionRun=`<hp:run${xmlAttrs((firstRunAttrs??[]).filter(a=>!a.uri))}>${controlOrder.map(k=>k==='section'?secProps.join(''):`<hp:ctrl>${firstCol.join('')}</hp:ctrl>`).join('')}</hp:run>`;
  fragments[0]=p.slice(0,at)+sectionRun+p.slice(at);
 }
 const secXml=`<?xml version="1.0" encoding="UTF-8"?><hs:sec${ser.declarations()}>${fragments.join('')}</hs:sec>`;
 // HWPX header is shared, but its section count must match the isolated package.
 let headerXml=await readText(headerPath);headerXml=headerXml.replace(/(<(?:[\w.-]+:)?head\b[^>]*\bsecCnt\s*=\s*)(["'])\d+\2/, '$1"1"');
 await scan(headerPath,t=>collectRefs(t));
 const itemXml=(item,href)=>`<opf:item${xmlAttrs(item.attributes.filter(a=>!a.uri&&a.local!=='href'))} href="${esc(href)}"/>`;
 const kept=[itemXml(header,'Contents/header.xml'),itemXml(selected,'Contents/section0.xml')];
 if(await find('mimetype'))await raw('mimetype');else text('mimetype','application/hwp+zip');
 if(await find('version.xml'))await raw('version.xml');
 text('Contents/header.xml',headerXml);text('Contents/section0.xml',secXml);
 // Include only referenced binaries; no remote links or scripts are executed.
 for(const id of refs){const item=manifest.get(id);check(item,'HWPX resource missing');if(item===header||sections.includes(item))continue;const p=await path(item);check(!/(^|\/)(scripts?|macros?)(\/|$)/i.test(p),'Active HWPX resource disabled');await raw(p);kept.push(itemXml(item,p))}
 if(await find('settings.xml'))await raw('settings.xml');
 text('Contents/content.hpf',`<?xml version="1.0" encoding="UTF-8"?><opf:package xmlns:opf="${OPF}" version="" unique-identifier="" id=""><opf:metadata/><opf:manifest>${kept.join('')}</opf:manifest><opf:spine><opf:itemref idref="${esc(header.id)}"/><opf:itemref idref="${esc(selected.id)}"/></opf:spine></opf:package>`);
 text('META-INF/container.xml','<?xml version="1.0" encoding="UTF-8"?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>');
 return {blob:zipBlob([...entries.values()],maxPackage),section,sections:sections.length,first,last,more:seenNext,expanded,compressed,resources:refs.size,completeSection:first===1&&!seenNext};
}
