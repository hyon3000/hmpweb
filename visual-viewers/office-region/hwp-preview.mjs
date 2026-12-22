// HMP: read the saved first-page thumbnail, not the body layout.
// HWP 5 CFB v3/v4, root streams only. Bound output.
import {openZip} from './xlsx-region.mjs?v=328752b0';
import {openCfb} from './cfb-range.mjs?v=2bd701e9';
import {checkHwpHeader} from './hwp-cfb-header.mjs?v=3996efbf';
import {imageInfo} from '../rebuild/common/bytes.mjs?v=2922f7f6';
const MAX=4*1024*1024;
const check=(x,m)=>{if(!x)throw new Error(m)};
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
// Root streams through the shared bounded CFB reader (cfb-range.mjs): FAT and DIFAT are walked on demand, so a CFB of any
// size opens (the old private reader loaded the whole FAT and refused v3 files over ~512 MB). Only the preview is read.
export async function openHwpPreviewCfb(file,signal){
 const c=await openCfb(file,signal);
 async function rootStream(name){
  const e=await c.lookup(c.root,name);check(e?.type===2&&e.size<=MAX,'Missing or oversized HWP stream: '+name);
  const out=new Uint8Array(e.size);let p=0;
  for await(const b of c.bytes(e)){signal?.throwIfAborted();check(p+b.length<=out.length,'CFB stream length');out.set(b,p);p+=b.length}
  check(p===out.length,'Truncated CFB stream');return out;
 }
 const {flags}=checkHwpHeader(await rootStream('FileHeader'),code=>{throw new Error(code==='format'?'Not HWP 5':'Protected HWP preview disabled')});
 return {rootStream,flags};
}
// Shared sniffing (rebuild/common/bytes.mjs imageInfo) plus the strict IHDR length check and the preview pixel budget.
function pngInfo(bytes){
 const i=imageInfo(bytes);
 check(i?.mime==='image/png'&&bytes.length>=33&&view(bytes).getUint32(8)===13,'Only PNG saved previews supported');
 const width=i.w,height=i.h;
 check(width>0&&height>0&&width<=4096&&height<=4096&&width*height<=4194304,'Preview pixel budget');
 return {width,height};
}
export async function readSavedHwpPreview(file,signal){
 let bytes;
 if(/\.hwpx$/i.test(file.name)){
  const z=await openZip(file,signal),parts=await z.find(['Preview/PrvImage.png']),e=parts.get('Preview/PrvImage.png');
  check(e&&e.usize<=MAX,'Missing or oversized HWPX preview');
  bytes=new Uint8Array(e.usize);let p=0;
  const reader=(await z.stream(e)).getReader();
  try{while(true){const r=await reader.read();if(r.done)break;check(p+r.value.length<=bytes.length,'Preview inflate budget');bytes.set(r.value,p);p+=r.value.length}check(p===bytes.length,'Preview length mismatch')}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 }else bytes=await (await openHwpPreviewCfb(file,signal)).rootStream('PrvImage');
 const {width,height}=pngInfo(bytes);
 return {blob:new Blob([bytes],{type:'image/png'}),width,height,kind:'saved-preview'};
}
