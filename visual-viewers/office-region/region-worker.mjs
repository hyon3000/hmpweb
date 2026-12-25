import {bindPrefixCache,openOpfsPrefixStore,createPrefixCache} from './zip-prefix-cache.mjs?v=6db3cd95';
import {readOdfText,readOdfCells,readOdfSlide} from './odf-region.mjs?v=0f4b2987';
import {imageDims,naturalPt,parseClip} from '../pic-edit/odf-frames.mjs?v=f7331d3c';
import {recordText,takeText} from './text-record.mjs';
import {EMU_PER_PX,PT_PER_PX} from './office-units.mjs?v=effa3dc7';
import {readRegion} from './xlsx-region.mjs?v=328752b0';
import {readSlideRegion} from './presentation-region.mjs?v=395aaf4a';
import {readHwpxRange} from './hwpx-region.mjs?v=d34e752f';
import {readWordParagraphRange} from './word-region.mjs?v=952ecd44';
import {renderTile,jpegPdf} from './tile-pdf.mjs';
let active=null,sessionFile=null,sessionId=null,prefix=null;
// An ODF picture on the canvas: fo:clip is a length measured on the picture's own size (pixels at its own dpi), the frame shows the cut part stretched to the frame.
async function drawOdfPicture(ctx,pic,left,top,width,height){
 if(!pic.blob)return false;
 const bmp=await createImageBitmap(pic.blob);
 try{
  let sx=0,sy=0,sw=bmp.width,sh=bmp.height;
  const clip=parseClip(pic.clip);
  if(clip){
   const d=imageDims(new Uint8Array(await pic.blob.slice(0,262144).arrayBuffer()))??{w:bmp.width,h:bmp.height,dpiX:96,dpiY:96},n=naturalPt(d);
   const k=bmp.width/n.w,m=bmp.height/n.h;
   sx=Math.max(0,Math.min(bmp.width-1,clip.l*k));sy=Math.max(0,Math.min(bmp.height-1,clip.t*m));
   sw=Math.max(1,bmp.width-sx-Math.max(0,clip.r*k));sh=Math.max(1,bmp.height-sy-Math.max(0,clip.b*m));
  }
  ctx.imageSmoothingQuality='high';ctx.drawImage(bmp,sx,sy,sw,sh,left,top,width,height);return true;
 }finally{bmp.close?.()}
}
async function renderPreview(kind,result,v){
 const {x,y,w,h,scale=1}=v,pw=Math.ceil(w*scale),ph=Math.ceil(h*scale);
 if(![x,y,w,h,scale].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||scale<=0||pw>4096||ph>4096||pw*ph>4194304)throw new Error('Viewport budget');
 let outH=ph;const canvas=new OffscreenCanvas(pw,ph),ctx=canvas.getContext('2d',{alpha:false});recordText(ctx,v); // runs are read back with takeText(v)
 try{
  ctx.fillStyle='white';ctx.fillRect(0,0,pw,ph);ctx.scale(scale,scale);ctx.translate(-x,-y);
  ctx.fillStyle='#111';ctx.font='14px sans-serif';ctx.textBaseline='top';
  if(kind==='pptx'||kind==='odp'){
   const emu=kind==='pptx'?EMU_PER_PX:1; // 914400 EMU/inch, 96 CSS px/inch
   if(kind==='odp')for(const pic of [...(result.images??[])].sort((a,b)=>(a.z??a.order)-(b.z??b.order)||a.order-b.order)){
    const {x:left,y:top,w:width,h:height}=pic.box;
    try{ctx.save();ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip();if(!await drawOdfPicture(ctx,pic,left,top,width,height)){ctx.strokeStyle='#999';ctx.strokeRect(left,top,width,height)}}catch(e){result.unsupported.push('picture: '+String(e?.message??e))}finally{ctx.restore()}
   }
   for(const shape of result.shapes){
    if(shape.picture)continue; // drawn as a picture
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
         let ty=yy+4;for(const text of cell.text.split('\n')){if(ty>=yy+hh)break;ctx.fillText(text,xx+4,ty);ty+=18}
         ctx.restore();
        }
       }
      }
     }
    }catch(e){result.unsupported.push('object rendering: '+String(e?.message??e))}finally{ctx.restore()}
   }
  }else{
   // Logical paragraph preview only: never label these blocks as original pages.
   // Words wrap at spaces (a character split only for a word wider than the line). The block grows to fit its
   // paragraphs up to the canvas budget; text past that limit is marked, never silently dropped.
   const maxW=Math.max(20,w-56),blocks=[];
   const wrap=text=>{const out=[];let line='';for(const tok of text.match(/\S+\s*|\s+/g)??['']){if(ctx.measureText(line+tok).width<=maxW){line+=tok;continue}if(line.trim()){out.push(line.trimEnd());line=''}if(ctx.measureText(tok).width<=maxW){line=tok;continue}for(const ch of tok){if(line&&ctx.measureText(line+ch).width>maxW){out.push(line);line=''}line+=ch}}out.push(line.trimEnd());return out};
   // Pictures: one that sits in the line (as-char) stands under its paragraph's text; floating ones (paragraph, char or page anchored) are drawn at their
   // svg:x / svg:y from the paragraph (page anchored: from the page's text area), in front of the text, in draw:z-index order. All at their true size.
   const lay=result.layout??{ml:0,mt:0};
   for(const para of result.paragraphs){const rows=[];for(const text of para.text.split('\n'))rows.push(...wrap(text));
    const pics=[],floats=[];
    (para.images??[]).forEach((im,k)=>{const fl=im.anchor&&im.anchor!=='as-char'&&im.anchor!=='char-inline'&&im.anchor!=='frame';if(fl)floats.push({im,k,w:im.w,h:im.h});else pics.push({im,k,w:im.w,h:im.h})});
    blocks.push({num:para.number,rows,pics,floats})}
   let top0=8;for(const b of blocks){b.top=top0;top0+=b.rows.length*18;for(const q of b.pics){q.y=top0;top0+=q.h+6}top0+=6}
   let need=top0;const allFloats=[];
   for(const b of blocks)for(const q of b.floats){
    const page=q.im.anchor==='page';
    q.x=48+(q.im.x??0)-(page?lay.ml:0);q.y=b.top+(q.im.y??0)-(page?lay.mt:0);q.para=b.num;q.order=allFloats.length;allFloats.push(q);need=Math.max(need,q.y+q.h+8);
   }
   result.tops=blocks.map(b=>[b.num,b.top]);result.textLeft=48;
   const H=Math.min(4096,Math.max(ph,Math.ceil(need)+8));
   canvas.height=H;ctx.setTransform(scale,0,0,scale,0,0);ctx.fillStyle='white';ctx.fillRect(0,0,pw,H);ctx.fillStyle='#111';ctx.font='14px sans-serif';ctx.textBaseline='top';
   let top=8,clipped=false;const boxes=(result.boxes??=[]);
   const put=async(q,x,y,float)=>{try{ctx.save();ctx.beginPath();ctx.rect(x,y,q.w,q.h);ctx.clip();if(!await drawOdfPicture(ctx,q.im,x,y,q.w,q.h)){ctx.strokeStyle='#999';ctx.strokeRect(x,y,q.w,q.h)}}catch{}finally{ctx.restore()}boxes.push({para:q.para??0,k:q.k,x,y,w:q.w,h:q.h,float,z:q.im.z??null})};
   outer:for(const b of blocks){
    ctx.fillStyle='#666';ctx.fillText(String(b.num),8,top);ctx.fillStyle='#111';
    for(const line of b.rows){if(top+18>H){clipped=true;break outer}ctx.fillText(line,48,top);top+=18}
    for(const q of b.pics){
     if(top+q.h>H){clipped=true;break outer}
     q.para=b.num;await put(q,48,top,false);top+=q.h+6;
    }
    top+=6;
   }
   for(const q of allFloats.sort((m,n)=>(m.im.z??m.order)-(n.im.z??n.order)||m.order-n.order))if(q.y<H)await put(q,q.x,q.y,true);
   if(clipped){ctx.fillStyle='#666';ctx.fillText('More text in this block is not shown in this preview.',48,H-24)}
   outH=H;
  }
  const jpg=await canvas.convertToBlob({type:'image/jpeg',quality:.92});
  v.drawSize={w,h:outH/scale}; // the space the text runs are in (the PDF page is this times PT_PER_PX)
  return jpegPdf(new Uint8Array(await jpg.arrayBuffer()),pw,outH,w*PT_PER_PX,outH/scale*PT_PER_PX);
 }finally{canvas.width=canvas.height=1}
}
// the paragraph numbers drawn in the left margin of the text previews are separate clickable text (they must not be merged into the first line, or the text of that line is shifted)
function markNumbers(kind,runs,v){if(kind==='odt'&&Array.isArray(runs)){const lim=40*(v.scale??1);for(const r of runs)if(r.x<lim)r.nm=true}return runs}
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
  let pdf,region,details,runsKey=v; // per-request key for the recorded text runs (renders may overlap)
  if(kind==='pptx'){
   const k=EMU_PER_PX,rect={x:Math.floor(v.x*k),y:Math.floor(v.y*k),w:Math.ceil(v.w*k)+1,h:Math.ceil(v.h*k)+1};
   const r=await readSlideRegion(file,v.slide,rect,{signal:ac.signal});
   pdf=await renderPreview(kind,r,v);details={size:r.size,unsupported:r.unsupported,complete:false};
  }else if(kind==='odp'){
   const r=await readOdfSlide(file,v.slide,v,{signal:ac.signal,real:!!v.realSize});
   // a deck with pictures is drawn on the slide's real size (the page layout of its master page)
   const rv=r.realSize?{...v,x:0,y:0,w:r.realSize.w,h:r.realSize.h,scale:Math.min(v.scale??1,4096/Math.max(r.realSize.w,r.realSize.h))}:v;
   runsKey=rv; // the text runs are recorded under the viewport object that renderPreview gets
   pdf=await renderPreview(kind,r,rv);details={unsupported:r.unsupported,complete:false,slide:r.size??null,slideReal:!!r.realSize,drawSize:rv.drawSize};
  }else if(kind==='odt'){
   const r=await readOdfText(file,v.first,v.last,{signal:ac.signal});
   const rv=r.layout&&v.realWidth?{...v,w:r.layout.textW+56}:v; // documents with pictures: the real text width of the page layout
   runsKey=rv; // the text runs are recorded under the viewport object that renderPreview gets (the text layer and the editing boxes need them)
   pdf=await renderPreview(kind,r,rv);details={paragraphs:r.paragraphs.map(p=>p.number),unsupported:r.unsupported,complete:false,boxes:r.boxes??[],tops:r.tops??[],textLeft:r.textLeft??48,layout:r.layout??null,drawSize:rv.drawSize};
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
   runsKey=cells;ac.signal.throwIfAborted();pdf=await renderTile(cells,v); // tile-pdf records with recordText(ctx,cells)
  }
  ac.signal.throwIfAborted();self.postMessage({type:'tile',id,pdf,region,details,textRuns:markNumbers(kind,takeText(runsKey),v),prefixStats:prefix?.stats()});
 }catch(e){if(!ac.signal.aborted)self.postMessage({type:'error',id:data.id,message:String(e?.message??e)})}
};
