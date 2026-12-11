import {bindPrefixCache,openOpfsPrefixStore,createPrefixCache} from './zip-prefix-cache.mjs';
import {readOdfText,readOdfCells,readOdfSlide} from './odf-region.mjs';
import {readRegion} from './xlsx-region.mjs';
import {readSlideRegion} from './presentation-region.mjs';
import {readHwpxRange} from './hwpx-region.mjs';
import {readWordParagraphRange} from './word-region.mjs';
import {renderTile,jpegPdf} from './tile-pdf.mjs';
let active=null,sessionFile=null,sessionId=null,prefix=null;
async function renderPreview(kind,result,v){
 const {x,y,w,h,scale=1}=v,pw=Math.ceil(w*scale),ph=Math.ceil(h*scale);
 if(![x,y,w,h,scale].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||scale<=0||pw>4096||ph>4096||pw*ph>4194304)throw new Error('Viewport budget');
 const canvas=new OffscreenCanvas(pw,ph),ctx=canvas.getContext('2d',{alpha:false});
 try{
  ctx.fillStyle='white';ctx.fillRect(0,0,pw,ph);ctx.scale(scale,scale);ctx.translate(-x,-y);
  ctx.fillStyle='#111';ctx.font='14px sans-serif';ctx.textBaseline='top';
  if(kind==='pptx'||kind==='odp'){
   const emu=kind==='pptx'?9525:1; // 914400 EMU/inch, 96 CSS px/inch
   for(const shape of result.shapes){
    const {x:left,y:top,w:width,h:height}=Object.fromEntries(Object.entries(shape.box).map(([k,n])=>[k,n/emu]));
    if(width<=0||height<=0)continue;
    ctx.save();ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip();
    ctx.strokeStyle='#999';ctx.strokeRect(left,top,width,height);
    let line=top+3;for(const text of shape.text.split('\n')){if(line>=top+height)break;ctx.fillText(text,left+3,line);line+=18}
    ctx.restore();
   }
   if(kind==='pptx')for(const obj of result.objects??[]){
    const {x:left,y:top,w:width,h:height}=Object.fromEntries(Object.entries(obj.box).map(([k,n])=>[k,n/emu]));
    ctx.save();ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip();
    try{
     if(obj.kind==='image'){
      const bmp=await createImageBitmap(obj.blob);
      try{ctx.drawImage(bmp,left,top,width,height)}finally{bmp.close?.()}
     }else if(obj.kind==='table'){
      for(const row of obj.rows){
       const yy=top+row.y/emu,hh=row.h/emu;
       for(const cell of row.cells){
        const xx=left+cell.x/emu,ww=cell.w/emu;
        if(xx<x+w&&xx+ww>x&&yy<y+h&&yy+hh>y){
         ctx.save();ctx.beginPath();ctx.rect(xx,yy,ww,hh);ctx.clip();ctx.strokeStyle='#777';ctx.strokeRect(xx,yy,ww,hh);
         let ty=yy+4;for(const text of cell.text.split('\\n')){if(ty>=yy+hh)break;ctx.fillText(text,xx+4,ty);ty+=18}
         ctx.restore();
        }
       }
      }
     }
    }catch(e){result.unsupported.push('object rendering: '+String(e?.message??e))}finally{ctx.restore()}
   }
  }else{
   // Logical paragraph preview only: never label these blocks as original pages.
   let top=8;
   for(const para of result.paragraphs){
    ctx.fillStyle='#666';ctx.fillText(String(para.number),8,top);ctx.fillStyle='#111';
    for(const text of para.text.split('\n')){
     let line='';for(const ch of text){if(ctx.measureText(line+ch).width>Math.max(20,w-56)&&line){ctx.fillText(line,48,top);top+=18;line='';if(top>=h)break}line+=ch}
     if(top>=h)break;ctx.fillText(line,48,top);top+=18;
    }
    top+=6;if(top>=h)break;
   }
  }
  const jpg=await canvas.convertToBlob({type:'image/jpeg',quality:.92});
  return jpegPdf(new Uint8Array(await jpg.arrayBuffer()),pw,ph,w*.75,h*.75);
 }finally{canvas.width=canvas.height=1}
}
self.onmessage=async ({data})=>{
 if(data?.type==='cancel'){active?.abort();return}
 if(data?.type!=='render')return;
 active?.abort();const ac=new AbortController();active=ac;
 try{
  const {viewport:v,sheetPart,sharedPart,id,kind='xlsx',prefixSession}=data;
  let file=data.file;
  if(prefixSession){
   if(sessionId!==prefixSession){
    await prefix?.close();prefix=null;sessionId=prefixSession;sessionFile=file;
    try{const store=await openOpfsPrefixStore(prefixSession);if(store)prefix=createPrefixCache(store)}catch{}
    if(prefix)bindPrefixCache(sessionFile,prefix);
   }
   file=sessionFile;
  }
  ac.signal.throwIfAborted();
  if(![v.x,v.y,v.w,v.h,v.scale??1].every(Number.isFinite)||v.x<0||v.y<0||v.w<=0||v.h<=0||v.w>19200||v.h>19200)throw new Error('Invalid viewport');
  let pdf,region,details;
  if(kind==='pptx'){
   const k=9525,rect={x:Math.floor(v.x*k),y:Math.floor(v.y*k),w:Math.ceil(v.w*k)+1,h:Math.ceil(v.h*k)+1};
   const r=await readSlideRegion(file,v.slide,rect,{signal:ac.signal});
   pdf=await renderPreview(kind,r,v);details={size:r.size,unsupported:r.unsupported,complete:false};
  }else if(kind==='odp'){
   const r=await readOdfSlide(file,v.slide,v,{signal:ac.signal});
   pdf=await renderPreview(kind,r,v);details={unsupported:r.unsupported,complete:false};
  }else if(kind==='odt'){
   const r=await readOdfText(file,v.first,v.last,{signal:ac.signal});
   pdf=await renderPreview(kind,r,v);details={paragraphs:r.paragraphs.map(p=>p.number),unsupported:r.unsupported,complete:false};
  }else if(kind==='hwpx'){
   const r=await readHwpxRange(file,v.section,v.first,v.last,{signal:ac.signal});
   pdf=await renderPreview(kind,r,v);details={section:r.section,paragraphs:r.paragraphs.map(p=>p.number),unsupported:r.unsupported,complete:false};
  }else if(kind==='docx'){
   const r=await readWordParagraphRange(file,v.first,v.last,{signal:ac.signal});
   pdf=await renderPreview(kind,r,v);details={paragraphs:r.paragraphs.map(p=>p.number),unsupported:r.unsupported,complete:false};
  }else{
   const cw=v.colWidth??100,rh=v.rowHeight??24;
   if(![cw,rh].every(Number.isFinite)||cw<=0||rh<=0)throw new Error('Invalid grid');
   region={r1:Math.floor(v.y/rh)+1,r2:Math.ceil((v.y+v.h)/rh),c1:Math.floor(v.x/cw)+1,c2:Math.ceil((v.x+v.w)/cw)};
   if(kind!=='xlsx'&&kind!=='ods')throw new Error('Unsupported region kind');
   const cells=kind==='ods'?await readOdfCells(file,Number(sheetPart),region,{signal:ac.signal}):await readRegion(file,region,{sheetPart,sharedPart,signal:ac.signal});
   ac.signal.throwIfAborted();pdf=await renderTile(cells,v);
  }
  ac.signal.throwIfAborted();self.postMessage({type:'tile',id,pdf,region,details,prefixStats:prefix?.stats()});
 }catch(e){if(!ac.signal.aborted)self.postMessage({type:'error',id:data.id,message:String(e?.message??e)})}
};
