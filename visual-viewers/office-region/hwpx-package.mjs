// ONE HWPX package resolver (KS X 6101 / OCF): META-INF/container.xml rootfile -> OPF manifest + spine -> sections (spine
// order, conventional "section*.xml" parts), header part, and manifest href -> ZIP member path. Streaming XML scan with
// bounded metadata; nothing of the section bodies is read here.
// Used by hwpx-region, hwpx-window-package, hwpx-cached-pages, rebuild/hwp/hwpx-rebuild and hmp-convert-doc.js.
import {scanXml,attr,resolvePart} from './ooxml-parts.mjs?v=328752b0';
const OPF='http://www.idpf.org/2007/opf',MAX_ITEMS=1048576,META_LIMIT=48*1048576; // 1M items / 48 MiB of manifest strings (~150 MB of JS objects worst case); real packages with tens of thousands of BinData/section parts stay far below
export const HWPX_SECTION=/(?:^|\/)section[^/]*\.xml$/i,HWPX_HEADER=/(?:^|\/)header\.xml$/i;
const check=(v,m)=>{if(!v)throw new Error(m)};
// zip: {find(paths) -> Promise<Map(path -> entry)>, stream(entry) -> Promise<ReadableStream>} (xlsx-region openZip, or an adapter).
// -> {root, manifest: Map(id -> {id, href, attributes}), spine: [idref], sections: [item], header: item|null, resolve(itemOrHref, message?)}
export async function openHwpxPackage(zip,{signal}={}){
 async function scan(p,visit){const e=(await zip.find([p])).get(p);check(e,'Missing HWPX part: '+p);return scanXml(await zip.stream(e),visit,signal)}
 let root=null;
 await scan('META-INF/container.xml',t=>{
  if(t.type==='start'&&t.local==='rootfile'&&attr(t,null,'media-type')==='application/hwpml-package+xml'){root=resolvePart('',attr(t,null,'full-path'));return false}
 });
 check(root,'HWPX package root not found');
 const manifest=new Map(),spine=[];let metadataBytes=0;
 await scan(root,t=>{
  if(t.type!=='start'||t.uri.replace(/\/$/,'')!==OPF)return;
  if(t.local==='item'){
   const id=attr(t,null,'id'),href=attr(t,null,'href'),attributes=t.attributes??[];
   check(id&&href&&id.length<=1024&&href.length<=4096&&!manifest.has(id)&&manifest.size<MAX_ITEMS,'HWPX manifest budget or duplicate');
   metadataBytes+=attributes.reduce((n,a)=>n+a.qname.length+a.value.length+32,0);check(metadataBytes<=META_LIMIT,'HWPX manifest byte budget');
   manifest.set(id,{id,href,attributes});
  }else if(t.local==='itemref'){check(spine.length<MAX_ITEMS,'HWPX spine budget');spine.push(attr(t,null,'idref'))}
 });
 // Body sections in spine order (not by file name); spine entries without a manifest item are skipped.
 const sections=spine.map(id=>manifest.get(id)).filter(x=>x&&HWPX_SECTION.test(x.href));
 const header=[...manifest.values()].find(x=>HWPX_HEADER.test(x.href))??null;
 // Hancom packages use package-root-relative hrefs (Contents/...); paths relative to the HPF are accepted too. Exactly one
 // existing member must match; no external URLs, no traversal outside the ZIP (a candidate that would escape is ignored).
 async function resolve(item,message='Missing or ambiguous HWPX part'){
  const href=typeof item==='string'?item:item?.href,paths=new Set();
  for(const base of ['',root])try{paths.add(resolvePart(base,href))}catch{}
  check(paths.size,message);const found=await zip.find([...paths]);check(found.size===1,message);return found.keys().next().value;
 }
 return {root,manifest,spine,sections,header,resolve};
}
