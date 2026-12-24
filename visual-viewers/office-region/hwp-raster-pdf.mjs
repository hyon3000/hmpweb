// Lossless RGB PDF; transparent pixels composite over white. No OCR or text layer.
// PDF structure comes from the shared writer (rebuild/pdf/pdf-writer.mjs); zlib from office-region/flate.mjs.
import {PdfWriter,latin1} from '../rebuild/pdf/pdf-writer.mjs?v=ead3f090';
import {deflate} from './flate.mjs?v=7806cbf2';
const MAXPIX=4194304;
// {data, filter}: zlib-compressed RGB, or raw RGB (no filter) when the browser cannot compress.
async function compressPdfRgb(rgba,w,h){
 const rgb=new Uint8Array(w*h*3);
 for(let i=0,j=0;i<rgba.length;i+=4){const a=rgba[i+3],v=255-a;
  rgb[j++]=Math.round((rgba[i]*a+255*v)/255);rgb[j++]=Math.round((rgba[i+1]*a+255*v)/255);rgb[j++]=Math.round((rgba[i+2]*a+255*v)/255);
 }
 const z=await deflate(rgb);
 return z?{data:z,filter:'/Filter /FlateDecode '}:{data:rgb,filter:''};
}
// One page showing one RGB image over the whole MediaBox. Returns the page object number.
function imagePage(pw,pagesId,w,h,widthPt,heightPt,img){
 const page=pw.alloc(),image=pw.alloc(),content=pw.alloc(),wp=widthPt.toFixed(6),hp=heightPt.toFixed(6);
 pw.obj(page,`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${wp} ${hp}] /Resources << /XObject << /I ${image} 0 R >> >> /Contents ${content} 0 R >>`);
 pw.rawStream(image,`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 ${img.filter}`.trimEnd(),img.data);
 pw.rawStream(content,'',latin1(`q\n${wp} 0 0 ${hp} 0 0 cm\n/I Do\nQ\n`));
 return page;
}
export async function rgbaToPdf(rgba,w,h,widthPt=w*.75,heightPt=h*.75){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAXPIX||rgba.length!==w*h*4||
 ![widthPt,heightPt].every(n=>Number.isFinite(n)&&n>=.001&&n<=14400))throw new Error('Invalid HWP page dimensions');
 const img=await compressPdfRgb(rgba,w,h);
 const pw=new PdfWriter({version:'1.7'}),cat=pw.alloc(),pages=pw.alloc();
 pw.obj(cat,`<< /Type /Catalog /Pages ${pages} 0 R >>`);
 const page=imagePage(pw,pages,w,h,widthPt,heightPt,img);
 pw.obj(pages,`<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
 return pw.finish(cat);
}
export async function imageToPdf(blob,{widthPt,heightPt,width,height}={}){
 // SVG must be decoded as a non-interactive image; never insert untrusted SVG markup into DOM.
 let image,objectUrl;
 try{
  try{image=await createImageBitmap(blob)}catch(error){
   if(typeof document==='undefined')throw error;
   objectUrl=URL.createObjectURL(blob);image=new Image();image.src=objectUrl;await image.decode();
  }
  const iw=image.width,ih=image.height;
  const w=width??iw,h=height??ih;
  if(![iw,ih,w,h].every(n=>Number.isFinite(n)&&n>0)||iw*ih>MAXPIX||w*h>MAXPIX||Math.max(w,h)>4096)throw new Error('HWP raster pixel budget');
  const canvas=new OffscreenCanvas(w,h);
  try{
   const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);
   return await rgbaToPdf(ctx.getImageData(0,0,w,h).data,w,h,widthPt??w*.75,heightPt??h*.75);
  }finally{canvas.width=canvas.height=1}
 }finally{image?.close?.();if(objectUrl)URL.revokeObjectURL(objectUrl)}
}

// Convert each rHWP page using the same raster path as the reader's saved preview.
// The staged path retains only one compressed page plus PDF index metadata.
export async function svgPagesToPdf(pages, signal, write) {
 // With `write`, finished bytes are handed over (and awaited) after every page, so at most one page is buffered here.
 const queue=[],pw=new PdfWriter(write?{version:'1.7',sink:c=>queue.push(c)}:{version:'1.7'}),kids=[];
 const drain=async()=>{while(queue.length){signal.throwIfAborted();await write(queue.shift())}};
 const cat=pw.alloc(),pagesId=pw.alloc();
 pw.obj(cat,`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
 for await(const {svg,width,height,widthPt,heightPt} of pages){
  signal.throwIfAborted();
  const raster=await svgRaster(new Blob([svg],{type:'image/svg+xml'}),width,height);
  const img=await compressPdfRgb(raster,width,height);
  signal.throwIfAborted();
  kids.push(imagePage(pw,pagesId,width,height,widthPt,heightPt,img)+' 0 R');
  if(write)await drain();
 }
 if(!kids.length)throw new Error('No document pages were rendered.');
 pw.obj(pagesId,'<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+kids.length+' >>');
 const blob=pw.finish(cat);
 if(!write)return blob;
 await drain();
}

async function svgRaster(blob,width,height){
 const url=URL.createObjectURL(blob),image=new Image();
 let canvas;
 try{
  image.src=url;
  await image.decode();
  canvas=new OffscreenCanvas(width,height);
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  if(!ctx)throw new Error('Could not create the PDF page raster.');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0,width,height);
  return ctx.getImageData(0,0,width,height).data;
 }finally{
  if(canvas)canvas.width=canvas.height=1;
  URL.revokeObjectURL(url);
 }
}
