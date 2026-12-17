'use strict';
// WebP for the bounded raster viewer. VP8/VP8L cannot be decoded partially by the browser, so:
// Lossless and lossy still pictures go through the bounded-memory worker decoders first. Fallback: decoded size <= 512 MiB -> one browser
// decode kept as an ImageBitmap; larger -> browser-downscaled overview + friendly note.
(function(g){
const MiB=1048576,FULL_MAX=512*MiB;
const friendly=(m,x)=>Object.assign(new Error(m),{hmpFriendly:true},x);
async function probe(file){const b=new Uint8Array(await file.slice(0,64).arrayBuffer());const t=(o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
 if(b.length<30||t(0)!=='RIFF'||t(8)!=='WEBP')return null;const k=t(12);let width,height,animated=false;
 if(k==='VP8 '){if(b[23]!==0x9d||b[24]!==1||b[25]!==0x2a)return null;width=(b[26]|(b[27]<<8))&0x3fff;height=(b[28]|(b[29]<<8))&0x3fff}
 else if(k==='VP8L'){if(b[20]!==0x2f)return null;const v=(b[21]|(b[22]<<8)|(b[23]<<16)|(b[24]<<24))>>>0;width=(v&0x3fff)+1;height=((v>>>14)&0x3fff)+1}
 else if(k==='VP8X'){animated=!!(b[20]&2);width=(b[24]|(b[25]<<8)|(b[26]<<16))+1;height=(b[27]|(b[28]<<8)|(b[29]<<16))+1}
 else return null;return {width,height,animated}}
async function open(file,life){
 const p=await probe(file);if(!p)throw friendly('This WebP file could not be read.',{hmpUnsupported:true});
 // Lossless (VP8L) in a worker: bounded-memory row decoder with an OPFS row store (raster-webp-ll.js). Any failure -> browser path below.
 if(!p.animated&&typeof importScripts==='function'){try{if(!g.HMPRasterWebpLL)importScripts('./raster-webp-ll.js');const r=await g.HMPRasterWebpLL.open(file,life);if(r)return r}
  catch(e){if(e?.name==='AbortError'||life?.aborted)throw e;console.warn('Lossless WebP decoder failed, using the browser decoder instead:',e)}}
 // Lossy (VP8, with or without ALPH) in a worker: bounded-memory macroblock-row decoder, same OPFS row store (raster-webp-vp8.js).
 if(!p.animated&&typeof importScripts==='function'){try{if(!g.HMPRasterWebpVP8)importScripts('./raster-webp-vp8.js');const r=await g.HMPRasterWebpVP8.open(file,life);if(r)return r}
  catch(e){if(e?.name==='AbortError'||life?.aborted)throw e;console.warn('Lossy WebP decoder failed, using the browser decoder instead:',e)}}
 const {width,height}=p,blob=file.slice(0,file.size,'image/webp'),warnings=[];let bmp=null,full=false;
 if(width*height*4<=FULL_MAX){try{bmp=await createImageBitmap(blob);full=true}catch(e){}}
 life?.throwIfAborted();
 if(!bmp){const f=Math.min(1,4096/Math.max(width,height)),rw=Math.max(1,Math.round(width*f)),rh=Math.max(1,Math.round(height*f));
  try{bmp=await createImageBitmap(blob,{resizeWidth:rw,resizeHeight:rh,resizeQuality:'medium'})}catch(e){throw friendly('This WebP picture is larger than this browser can decode.',{hmpUnsupported:true})}
  warnings.push('Showing a reduced-quality preview: this picture is larger than the browser can fully decode.')}
 if(p.animated)warnings.push('This animated WebP is too large to play here: showing the first frame.');
 else if(bmp.width!==width&&full)warnings.push('Odd-sized WebP: showing the first frame.');
 const sx=bmp.width/width,sy=bmp.height/height;let cv=null,cx=null,closed=false;
 async function render(rect,signal){const {x,y,w,h,cols,rows}=rect;signal?.throwIfAborted();if(closed)throw Error('closed');
  if(!cv||cv.width!==cols||cv.height!==rows){cv=new OffscreenCanvas(cols,rows);cx=cv.getContext('2d',{willReadFrequently:true})}
  cx.clearRect(0,0,cols,rows);const kx=cols/w,ky=rows/h;
  const l=Math.max(0,x),t=Math.max(0,y),r=Math.min(width,x+w),b=Math.min(height,y+h);
  if(r>l&&b>t){cx.imageSmoothingEnabled=kx<1||ky<1;cx.imageSmoothingQuality='medium';
   cx.drawImage(bmp,l*sx,t*sy,(r-l)*sx,(b-t)*sy,(l-x)*kx,(t-y)*ky,(r-l)*kx,(b-t)*ky)}
  return cx.getImageData(0,0,cols,rows).data}
 return {width,height,format:full?'WebP':'WebP (reduced preview)',compression:'WebP',warnings,tiled:false,thumbnail:null,colorManaged:false,render,
  async close(){closed=true;bmp.close?.();cv=null},stats:()=>({ramBytes:full?width*height*4:bmp.width*bmp.height*4,diskBytes:0,ramBlocks:1,diskBlocks:0,syncDiskBlocks:0})}}
g.HMPRasterWebp={open,probe};
})(globalThis);
