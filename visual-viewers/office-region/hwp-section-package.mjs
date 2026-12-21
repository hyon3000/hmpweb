// Isolate a bounded contiguous HWP5 BodyText window; preserve original section ordering.
// This is a section-local layout input, not original global pagination.
import {openCfb} from './cfb-range.mjs';import {writeCfb,memoryPart} from './cfb-package.mjs';
import {inflate,deflate} from './flate.mjs?v=221';import {checkHwpHeader,recordAt} from './hwp-cfb-header.mjs?v=221';
const ok=(x,m)=>{if(!x)throw Error(m)},dv=b=>new DataView(b.buffer,b.byteOffset,b.byteLength),LIMIT=2*1024*1024;
// Whole small part (DocInfo) within the metadata budget; one inflate/deflate for the app (flate.mjs).
async function readPart(part,limit,signal){ok(part.size<=limit,'HWP metadata exceeds budget');const out=new Uint8Array(part.size);for(let p=0;p<out.length;p+=65536){signal?.throwIfAborted();out.set(await part.read(p,Math.min(65536,out.length-p)),p)}return out}
async function inflateMeta(b,limit){try{return await inflate(b,{raw:true,max:limit})}catch(e){if(e?.code==='too-big')throw Error('HWP metadata exceeds budget');throw e}}
export async function buildHwpSection(file,number,sink,{signal,maxBytes=8*1024*1024,contextBefore=0,contextAfter=0}={}){
 ok(Number.isSafeInteger(number)&&number>=1,'HWP section number');ok([contextBefore,contextAfter].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=2)&&contextBefore+contextAfter<=2,'HWP section window budget');const c=await openCfb(file,signal);const fh=await c.lookup(c.root,'FileHeader'),di=await c.lookup(c.root,'DocInfo'),body=await c.lookup(c.root,'BodyText');ok(fh?.type===2&&fh.size>=40&&fh.size<=4096&&di?.type===2&&body?.type===1,'HWP5 required');const header=await c.stream(fh).read(0,fh.size);const {compressed}=checkHwpHeader(header,code=>{throw Error(code==='format'?'HWP signature':'Protected HWP')});
 let raw=await readPart(c.stream(di),LIMIT,signal);if(compressed)raw=await inflateMeta(raw,LIMIT);ok(raw.length>=6,'HWP DocInfo');const props=recordAt(raw,0),at=props?.start;ok(props&&props.tag===16&&props.size>=2,'HWP document properties');const originalSections=dv(raw).getUint16(at,true);ok(number<=originalSections,'HWP section count');const first=Math.max(1,number-contextBefore),last=Math.min(originalSections,number+contextAfter);dv(raw).setUint16(at,last-first+1,true);
 const docinfo=compressed?await deflate(raw,{raw:true}):raw;ok(docinfo&&docinfo.length<=LIMIT,'HWP DocInfo could not be compressed within budget');
 const out=[{name:'Root Entry',metadata:c.root.metadata},{name:'FileHeader',parent:0,part:memoryPart(header),metadata:fh.metadata},{name:'DocInfo',parent:0,part:memoryPart(docinfo),metadata:di.metadata},{name:'BodyText',parent:0,metadata:body.metadata}];for(let n=first;n<=last;n++){const sect=await c.lookup(body,'Section'+(n-1));ok(sect?.type===2,'HWP section missing');out.push({name:'Section'+(n-first),parent:3,part:c.stream(sect),metadata:sect.metadata});}
 // Preserve all shared binary resources, not entire original body. Refuse oversized packages.
 async function copy(e,parent,depth=0){ok(depth<16&&out.length<2048,'HWP dependency directory budget');if(e.type===2)out.push({name:e.name,parent,part:c.stream(e),metadata:e.metadata});else if(e.type===1){const i=out.length;out.push({name:e.name,parent,metadata:e.metadata});for await(const x of c.children(e))await copy(x,i,depth+1);}}
 for(const name of ['BinData','DocOptions','\x05HwpSummaryInformation']){const e=await c.lookup(c.root,name);if(e)await copy(e,0);}
 // Omit saved whole-document preview and scripts. No macro execution.
 return {...await writeCfb(out,sink,{signal,maxBytes}),number,first,last,selectedLocalSection:number-first+1,originalSections,warnings:['section-local page numbering, previous-section state and global fields may differ; shared BinData retained']};
}
