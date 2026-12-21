// PresentationML embedded media; original archive stays file-backed. No remote targets.
import {openZip} from './xlsx-region.mjs';
import {openPackage,is,attr,resolvePart} from './ooxml-parts.mjs?v=220';
const R='http://schemas.openxmlformats.org/package/2006/relationships', P14='http://schemas.microsoft.com/office/powerpoint/2010/main';
const mime={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',ogv:'video/ogg',mov:'video/quicktime',avi:'video/x-msvideo',wmv:'video/x-ms-wmv',mpg:'video/mpeg',mpeg:'video/mpeg',mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',flac:'audio/flac',wma:'audio/x-ms-wma'};
const check=(v,m)=>{if(!v)throw Error(m)};
const relName=p=>p.slice(0,p.lastIndexOf('/')+1)+'_rels/'+p.slice(p.lastIndexOf('/')+1)+'.rels';
export async function listSlideMedia(file,number,{signal}={}){
 check(Number.isSafeInteger(number)&&number>=1,'Invalid slide number');const pkg=await openPackage(file,signal);let idx=0,rid;
 await pkg.scanPart(pkg.main,t=>{if(t.type==='start'&&is(t,'p','sldId')&&++idx===number){rid=attr(t,'r','id');return false}});check(rid,'Slide not found');
 const part=await pkg.relationship(pkg.main,(id,type)=>id===rid&&type?.endsWith('/slide'));let pic=null,groups=0;const candidates=[];
 await pkg.scanPart(part,t=>{if(is(t,'p','grpSp')){groups+=t.type==='start'?1:-1;return}if(t.type==='start'&&is(t,'p','pic')){pic={depth:t.depth,ids:[],name:'',box:{},inline:groups===0,xfrm:-1,spPr:-1};return}if(!pic)return;
 if(t.type==='end'&&is(t,'p','pic')&&t.depth===pic.depth){if(pic.ids.length){check(candidates.length<64,'Media object limit');candidates.push(pic)}pic=null;return}
 if(t.type==='end'){if(t.depth===pic.xfrm&&is(t,'a','xfrm'))pic.xfrm=-1;if(t.depth===pic.spPr&&is(t,'p','spPr'))pic.spPr=-1;return}
 if(t.type!=='start')return;
 if(is(t,'p','spPr')&&t.depth===pic.depth+1)pic.spPr=t.depth;
 if(is(t,'a','xfrm')&&pic.spPr>=0&&t.depth===pic.spPr+1){pic.xfrm=t.depth;if(Number(attr(t,null,'rot')??0)!==0||['1','true'].includes(attr(t,null,'flipH'))||['1','true'].includes(attr(t,null,'flipV')))pic.inline=false;}
 if(is(t,'a','srcRect')&&['l','t','r','b'].some(k=>Number(attr(t,null,k)??0)!==0))pic.inline=false;
 if(is(t,'p','cNvPr'))pic.name=(attr(t,null,'name')??'').slice(0,256);
 if(is(t,'a','videoFile')||is(t,'a','audioFile')||is(t,'a','wavAudioFile')||t.uri===P14&&t.local==='media'){const id=attr(t,'r','embed')??attr(t,'r','link');if(id&&!pic.ids.includes(id)&&pic.ids.length<8)pic.ids.push(id)}
 if(pic.xfrm>=0&&t.depth===pic.xfrm+1&&is(t,'a','off')){pic.box.x=Number(attr(t,null,'x'));pic.box.y=Number(attr(t,null,'y'))}
 if(pic.xfrm>=0&&t.depth===pic.xfrm+1&&is(t,'a','ext')){const w=Number(attr(t,null,'cx')),h=Number(attr(t,null,'cy'));if(w>0&&h>0){pic.box.w=w;pic.box.h=h}}
 });
 if(!candidates.length)return [];
 const wanted=new Set(candidates.flatMap(p=>p.ids)),relations=new Map();
 await pkg.scanPart(relName(part),t=>{if(t.type!=='start'||t.uri!==R||t.local!=='Relationship')return;const id=attr(t,null,'Id'),type=attr(t,null,'Type'),target=attr(t,null,'Target');if(!wanted.has(id)||attr(t,null,'TargetMode')==='External'||!/(?:\/video|\/audio|\/media)$/.test(type??''))return;const path=resolvePart(part,target),format=mime[path.split('.').at(-1).toLowerCase()];if(format)relations.set(id,{path,mime:format});});
 const out=[];for(const p of candidates){const r=p.ids.map(id=>relations.get(id)).find(Boolean);if(r)out.push({...r,name:p.name||r.path.split('/').at(-1),box:p.box,inline:p.inline&&[p.box.x,p.box.y,p.box.w,p.box.h].every(Number.isSafeInteger)&&p.box.w>0&&p.box.h>0});}return out;
}
// Only selected embedded media. Stored members are zero-copy Blob slices; DEFLATE is staged in OPFS.
export async function openSlideMedia(file,media,{signal,createSink}={}){
 const zip=await openZip(file,signal),e=(await zip.find([media.path])).get(media.path);check(e&&e.usize>0,'Media member missing');const at=await zip.memberStart(e,media.path);
 if(e.method===0){check(e.csize===e.usize,'Invalid stored media length');return {blob:file.slice(at,at+e.csize,media.mime),staged:false,bytes:e.usize};}
 check(e.method===8&&typeof createSink==='function','Compressed media requires disk staging');const sink=await createSink(e.usize),reader=(await zip.stream(e)).getReader();let n=0;
 try{for(;;){signal?.throwIfAborted();const {value,done}=await reader.read();if(done)break;check(n+value.length<=e.usize,'Media size overflow');for(let p=0;p<value.length;p+=65536){signal?.throwIfAborted();const b=value.subarray(p,p+65536);await sink.write(b,n);n+=b.length}}check(n===e.usize,'Media truncated');return {blob:await sink.finish(media.mime),staged:true,bytes:n};}catch(e){await sink.abort();throw e}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
