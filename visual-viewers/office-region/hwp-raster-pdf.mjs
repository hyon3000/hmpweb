// Lossless RGB PDF; transparent pixels composite over white. No OCR or text layer.
const encoder=new TextEncoder(),MAXPIX=4194304;
export async function rgbaToPdf(rgba,w,h,widthPt=w*.75,heightPt=h*.75){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAXPIX||rgba.length!==w*h*4||
 ![widthPt,heightPt].every(n=>Number.isFinite(n)&&n>=.001&&n<=14400))throw new Error('Invalid HWP page dimensions');
 const rgb=new Uint8Array(w*h*3);
 for(let i=0,j=0;i<rgba.length;i+=4){const a=rgba[i+3],v=255-a;
  rgb[j++]=Math.round((rgba[i]*a+255*v)/255);rgb[j++]=Math.round((rgba[i+1]*a+255*v)/255);rgb[j++]=Math.round((rgba[i+2]*a+255*v)/255);
 }
 const compressed=new Uint8Array(await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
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
