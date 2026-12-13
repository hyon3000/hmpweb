// Lossless RGB PDF; transparent pixels composite over white. No OCR or text layer.
const encoder=new TextEncoder(),MAXPIX=4194304;
async function compressPdfRgb(rgba,w,h){
 const rgb=new Uint8Array(w*h*3);
 for(let i=0,j=0;i<rgba.length;i+=4){const a=rgba[i+3],v=255-a;
  rgb[j++]=Math.round((rgba[i]*a+255*v)/255);rgb[j++]=Math.round((rgba[i+1]*a+255*v)/255);rgb[j++]=Math.round((rgba[i+2]*a+255*v)/255);
 }
 return new Uint8Array(await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}
export async function rgbaToPdf(rgba,w,h,widthPt=w*.75,heightPt=h*.75){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAXPIX||rgba.length!==w*h*4||
 ![widthPt,heightPt].every(n=>Number.isFinite(n)&&n>=.001&&n<=14400))throw new Error('Invalid HWP page dimensions');
 const compressed=await compressPdfRgb(rgba,w,h);
 const chunks=[],offset=[0];let length=0;
 const put=x=>{const b=typeof x==='string'?encoder.encode(x):x;chunks.push(b);length+=b.length};
 const obj=(n,s)=>{offset[n]=length;put(`${n} 0 obj\n${s}\nendobj\n`)};
 const wp=widthPt.toFixed(6),hp=heightPt.toFixed(6);
 put('%PDF-1.7\n');obj(1,'<< /Type /Catalog /Pages 2 0 R >>');obj(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
 obj(3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wp} ${hp}] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>`);
 offset[4]=length;put(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`);
 put(compressed);put('\nendstream\nendobj\n');const ops=`q\n${wp} 0 0 ${hp} 0 0 cm\n/I Do\nQ\n`;obj(5,`<< /Length ${encoder.encode(ops).length} >>\nstream\n${ops}endstream`);
 const xref=length;put('xref\n0 6\n0000000000 65535 f \n');for(let i=1;i<=5;i++)put(String(offset[i]).padStart(10,'0')+' 00000 n \n');
 put(`trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF\n`);return new Blob(chunks,{type:'application/pdf'});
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
 const chunks=[],offsets=[0],kids=[];
 let length=0;
 const put=async(content)=>{
  const chunk=typeof content==='string'?encoder.encode(content):content;
  length+=chunk.byteLength;
  if(length>=1e10)throw new Error('PDF exceeds the classic cross-reference size limit.');
  signal.throwIfAborted();
  if(write)await write(chunk);
  else chunks.push(chunk);
 };
 const begin=async n=>{offsets[n]=length;await put(n+' 0 obj\n')};
 const obj=async(n,content)=>{await begin(n);await put(content+'\nendobj\n')};
 await put('%PDF-1.7\n');
 await obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
 for await(const {svg,width,height,widthPt,heightPt} of pages){
  signal.throwIfAborted();
  const raster=await svgRaster(new Blob([svg],{type:'image/svg+xml'}),width,height);
  const bytes=await compressPdfRgb(raster,width,height);
  signal.throwIfAborted();
  const page=3+3*kids.length,image=page+1,stream=page+2;
  kids.push(page+' 0 R');
  const wp=widthPt.toFixed(6),hp=heightPt.toFixed(6);
  await obj(page,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+wp+' '+hp+'] /Resources << /XObject << /I '+image+' 0 R >> >> /Contents '+stream+' 0 R >>');
  await begin(image);
  await put('<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
   ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length '+bytes.byteLength+' >>\nstream\n');
  await put(bytes);
  await put('\nendstream\nendobj\n');
  const ops='q\n'+wp+' 0 0 '+hp+' 0 0 cm\n/I Do\nQ\n';
  await obj(stream,'<< /Length '+ops.length+' >>\nstream\n'+ops+'endstream');
 }
 if(!kids.length)throw new Error('No document pages were rendered.');
 await obj(2,'<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+kids.length+' >>');
 const xref=length;
 await put('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
 for(let start=1;start<offsets.length;start+=1024){
  const entries=offsets.slice(start,start+1024).map(value=>String(value).padStart(10,'0')+' 00000 n \n');
  await put(entries.join(''));
 }
 await put('trailer\n<< /Root 1 0 R /Size '+offsets.length+' >>\nstartxref\n'+xref+'\n%%EOF\n');
 if(!write)return new Blob(chunks,{type:'application/pdf'});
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
