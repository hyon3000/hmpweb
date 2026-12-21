// HWP 5 BodyText/SectionN paragraph preview using shared bounded CFB reader.
// Paragraph numbers are the rebuild reader's ids (rebuild/hwp/hwp-reader.mjs numberParas): body paragraphs and table-cell
// paragraphs in document order; header/footer/footnote/text-box paragraphs are not counted. Number n <-> id "<section-1>:<n-1>".
// A session keeps the open section cursor: a range after the previous one continues from there (no re-inflate from the
// section start), so paging forward is O(1) amortised. Memory: one stream chunk + a small level stack, never the section.
import {openCfb} from './cfb-range.mjs';
import {jsHwpText} from './hwp-text-kernel.mjs?v=221';
import {checkHwpHeader,recordHeader,HWP_EXT_SIZE} from './hwp-cfb-header.mjs?v=221';
const check=(v,m)=>{if(!v)throw new Error(m)};
const u32=(b,p)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(p,true);
const PARA=66,TEXT=67,CTRL=71,LIST=72,TEXT_LIMIT=262144;
function sectionCursor(stream,section){
 const reader=stream.getReader();let chunk=new Uint8Array(),p=0;
 return {section,index:0,stack:[],held:null,done:false,dirty:false,signal:null,
  // Streaming decompression (DecompressionStream) on purpose: office-region/flate.mjs inflates whole buffers only.
  async take(n,collect=false,allowEof=false){const out=collect?new Uint8Array(n):null;let done=0;while(done<n){this.signal?.throwIfAborted();if(p===chunk.length){const r=await reader.read();if(r.done){if(allowEof&&!done)return null;throw new Error('HWP truncated record')}chunk=r.value;p=0;continue}const k=Math.min(n-done,chunk.length-p);if(out)out.set(chunk.subarray(p,p+k),done);done+=k;p+=k}return out},
  async close(){chunk=null;await reader.cancel().catch(()=>{});try{reader.releaseLock()}catch{}}};
}
export async function openHwpRegion(file,signal){
 const {root,lookup,bytes}=await openCfb(file,signal);
 const header=await lookup(root,'FileHeader');check(header?.size>=40&&header.size<=4096,'HWP header');const hb=new Uint8Array(header.size);let offset=0;for await(const b of bytes(header)){hb.set(b,offset);offset+=b.length}
 const {compressed}=checkHwpHeader(hb,code=>{throw new Error(code==='format'?'HWP 5 only':'Protected HWP')});const body=await lookup(root,'BodyText');check(body?.type===1,'HWP body missing');
 let cursor=null,queue=Promise.resolve();
 const session={async section(index){const e=await lookup(body,`Section${index-1}`);check(e?.type===2,'HWP section missing');const it=bytes(e);let stream=new ReadableStream({async pull(c){try{const v=await it.next();v.done?c.close():c.enqueue(v.value)}catch(e){c.error(e)}},async cancel(){await it.return()}});if(compressed)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));return stream},
  // The kept cursor serves a range only when it starts after the paragraphs already passed; otherwise start the section again.
  async cursor(index,first){if(cursor&&(cursor.section!==index||first<=cursor.index||cursor.dirty)){const c=cursor;cursor=null;await c.close()}if(!cursor)cursor=sectionCursor(await session.section(index),index);return cursor},
  exclusive(fn){const run=queue.then(fn,fn);queue=run.catch(()=>{});return run},
  async close(){const c=cursor;cursor=null;await c?.close()}};
 return session;
}
export async function readHwpRegion(file,section,first,last,{signal,session}={}){
 check([section,first,last].every(Number.isSafeInteger)&&section>=1&&first>=1&&last>=first&&last-first<128,'HWP range');
 const own=!session,s=session??await openHwpRegion(file,signal);
 return s.exclusive(async()=>{
  const c=await s.cursor(section,first),st=c.stack,paragraphs=[];let current=null,chars=0;c.signal=signal;
  const text=jsHwpText;   // one copy of the BodyText control-code rules (same output as the old per-char loop, linear and chunked)
  try{while(!c.done){
   let h=c.held;c.held=null;
   if(!h){const b=await c.take(4,true,true);if(!b){c.done=true;break}h=recordHeader(u32(b,0));if(h.size===HWP_EXT_SIZE)h.size=u32(await c.take(4,true),0)}
   const {tag,level,size}=h;if(st.length>level)st.length=level;const parent=level?st[level-1]:null,node={tag,counted:false};
   if(tag===PARA){
    // Counted like numberParas: level-0 body paragraphs, and paragraphs of a cell (after a valid LIST) of a counted table.
    node.counted=level===0||!!(parent?.table&&parent.list);
    if(node.counted){if(c.index+1>last){c.held=h;break}if(current){paragraphs.push(current);current=null}if(++c.index>=first)current=node.para={number:c.index,text:''}}
    await c.take(size);
   }else if(tag===CTRL){
    const id=size>=4?await c.take(4,true):null;await c.take(size-(id?4:0));
    node.table=node.counted=!!(parent?.tag===PARA&&parent.counted&&size>=24&&id[0]===32&&id[1]===108&&id[2]===98&&id[3]===116);   // 'tbl '
   }else if(tag===LIST){if(parent?.table)parent.list=size>=34;await c.take(size)}
   else if(tag===TEXT&&current&&parent?.para===current){const n=Math.min(size,Math.max(0,2*(TEXT_LIMIT-chars)));const b=await c.take(n,true);const t=text(b);current.text+=t;chars+=t.length;if(n<size){current.text+='…';c.dirty=true;break}}
   else await c.take(size);
   st[level]=node;
  }if(current)paragraphs.push(current);return {section,first,last,paragraphs,complete:false}}
  catch(e){c.dirty=true;throw e}
  finally{c.signal=null;if(own||c.dirty)await s.close()}
 });
}
