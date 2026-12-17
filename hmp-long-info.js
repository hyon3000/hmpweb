/* HMP long-audio info: instant duration from the container header (exact where the format says so, an estimate marked
   approximate otherwise) and an exact MP3 frame scan. Reads only small Blob slices: memory is O(1) whatever the file size.
   Own code, MIT. */
(function(g){'use strict';
const SR1=[44100,48000,32000],BR1=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0],BR2=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0];
// MPEG audio layer III frame header at b[i]; null when it is not one.
function hdr(b,i){
 if(i<0||i+4>b.length||b[i]!==0xFF||(b[i+1]&0xE0)!==0xE0)return null;
 const ver=(b[i+1]>>3)&3,layer=(b[i+1]>>1)&3;if(ver===1||layer!==1)return null;
 const bi=(b[i+2]>>4)&15,si=(b[i+2]>>2)&3,pad=(b[i+2]>>1)&1;if(!bi||bi===15||si===3)return null;
 const m1=ver===3,rate=m1?SR1[si]:SR1[si]/(ver===2?2:4),br=(m1?BR1:BR2)[bi]*1000;
 return {len:Math.floor((m1?144:72)*br/rate)+pad,spf:m1?1152:576,rate,br,mono:(b[i+3]>>6)===3,m1};
}
const u32=(b,i)=>((b[i]<<24)|(b[i+1]<<16)|(b[i+2]<<8)|b[i+3])>>>0,le32=(b,i)=>(b[i]|(b[i+1]<<8)|(b[i+2]<<16)|(b[i+3]<<24))>>>0;
const tag4=(b,i)=>String.fromCharCode(b[i],b[i+1],b[i+2],b[i+3]);
const read=async(f,a,n)=>new Uint8Array(await f.slice(Math.max(0,a),Math.max(0,Math.min(f.size,a+n))).arrayBuffer());
async function id3Size(file){
 const h=await read(file,0,10);
 return h[0]===0x49&&h[1]===0x44&&h[2]===0x33?10+((h[6]&127)<<21|(h[7]&127)<<14|(h[8]&127)<<7|(h[9]&127))+((h[5]&16)?10:0):0;
}
async function mp3Quick(file){
 const off=await id3Size(file),b=await read(file,off,65536);
 for(let i=0;i<b.length-4;i++){
  const h=hdr(b,i);if(!h)continue;
  const h2=hdr(b,i+h.len);if(!h2||h2.rate!==h.rate)continue; // a real frame is followed by another one
  const side=h.m1?(h.mono?17:32):(h.mono?9:17),x=i+4+side,t=x+4<=b.length?tag4(b,x):'';
  if((t==='Xing'||t==='Info')&&x+12<=b.length&&(u32(b,x+4)&1)){const n=u32(b,x+8);if(n>0)return {dur:n*h.spf/h.rate,exact:true,kind:'mp3',first:off+i,rate:h.rate};}
  const v=i+4+32;if(v+18<=b.length&&tag4(b,v)==='VBRI'){const n=u32(b,v+14);if(n>0)return {dur:n*h.spf/h.rate,exact:true,kind:'mp3',first:off+i,rate:h.rate};}
  const tail=(await read(file,file.size-128,3)),v1=tail.length===3&&tail[0]===0x54&&tail[1]===0x41&&tail[2]===0x47?128:0;
  // No frame count in the header: average the frame sizes at 8 places across the file (a VBR file's first frame says little).
  let bytes=0,secs=0;
  for(let k=0;k<8;k++){
   const s0=off+i+Math.floor((file.size-off-i-v1)*k/8),c=await read(file,s0,24576);
   for(let j=0;j<c.length-4;j++){const a=hdr(c,j);if(!a||a.rate!==h.rate)continue;const a2=hdr(c,j+a.len);if(!a2||a2.rate!==a.rate)continue;
    let q=j;for(let n=0;n<400;n++){const f=hdr(c,q);if(!f||f.rate!==h.rate||q+f.len>c.length)break;bytes+=f.len;secs+=f.spf/f.rate;q+=f.len;}break;}
  }
  const bps=secs>0?bytes/secs:h.br/8;
  return {dur:Math.max(0,file.size-off-i-v1)/bps,exact:false,kind:'mp3',first:off+i,rate:h.rate,br:h.br};
 }
 return null;
}
async function wavQuick(file){
 const b=await read(file,0,65536),t=tag4(b,0);if(t!=='RIFF'&&t!=='RF64'&&t!=='BW64'&&t!=='RIFX')return null;
 let p=12,byteRate=0,ds=0;
 while(p+8<=b.length){
  const id=tag4(b,p),sz=le32(b,p+4);
  if(id==='fmt '&&p+20<=b.length)byteRate=le32(b,p+16);
  else if(id==='ds64'&&p+32<=b.length)ds=le32(b,p+16)+le32(b,p+20)*4294967296;
  else if(id==='data'){let n=sz;if(sz===0xFFFFFFFF&&ds)n=ds;if(n===0xFFFFFFFF||p+8+n>file.size)n=file.size-p-8;return byteRate>0?{dur:n/byteRate,exact:true,kind:'wav'}:null;}
  p+=8+sz+(sz&1);
 }
 return null;
}
async function flacQuick(file){
 let off=await id3Size(file);const b=await read(file,off,64);
 if(tag4(b,0)!=='fLaC'||b.length<42)return null;
 const rate=(b[18]<<12)|(b[19]<<4)|(b[20]>>4),total=(b[21]&15)*4294967296+u32(b,22);
 return rate>0&&total>0?{dur:total/rate,exact:true,kind:'flac'}:null;
}
async function oggQuick(file){
 const h=await read(file,0,512);if(tag4(h,0)!=='OggS')return null;
 let rate=0,skip=0,gr=48000;const seg=h[26],p=27+seg;
 if(tag4(h,p+1)==='vorb'){rate=le32(h,p+12);gr=rate;}
 else if(tag4(h,p)==='Opus'&&tag4(h,p+4)==='Head'){skip=h[p+10]|(h[p+11]<<8);rate=48000;gr=48000;}
 else if(tag4(h,p+1)==='spee')return null;
 else return null;
 const t=await read(file,file.size-65536,65536);let last=-1;
 for(let i=t.length-27;i>=0;i--)if(t[i]===0x4F&&t[i+1]===0x67&&t[i+2]===0x67&&t[i+3]===0x53){last=i;break;}
 if(last<0)return null;
 const lo=le32(t,last+6),hi=le32(t,last+10);if(hi===0xFFFFFFFF&&lo===0xFFFFFFFF)return null;
 const g2=hi*4294967296+lo-skip;return g2>0&&gr>0?{dur:g2/gr,exact:true,kind:'ogg'}:null;
}
async function mp4Quick(file){
 let p=0;
 for(let n=0;n<64&&p+8<=file.size;n++){
  const h=await read(file,p,16);let size=u32(h,0),type=tag4(h,4),hs=8;
  if(size===1){size=u32(h,8)*4294967296+u32(h,12);hs=16;}else if(size===0)size=file.size-p;
  if(n===0&&type!=='ftyp'&&type!=='moov'&&type!=='free'&&type!=='mdat'&&type!=='wide')return null;
  if(type==='moov'){
   const m=await read(file,p+hs,Math.min(size-hs,4096));
   for(let i=0;i+32<m.length;i++)if(tag4(m,i)==='mvhd'){
    const v=m[i+4];let ts,d;
    if(v===1){ts=u32(m,i+24);d=u32(m,i+28)*4294967296+u32(m,i+32);}else{ts=u32(m,i+16);d=u32(m,i+20);}
    return ts>0&&d>0?{dur:d/ts,exact:true,kind:'mp4'}:null;
   }
   return null;
  }
  if(size<8)return null;p+=size;
 }
 return null;
}
async function asfQuick(file){
 const b=await read(file,0,16384),G=[0x30,0x26,0xB2,0x75,0x8E,0x66,0xCF,0x11];
 for(let i=0;i<8;i++)if(b[i]!==G[i])return null;
 const FP=[0xA1,0xDC,0xAB,0x8C,0x47,0xA9,0xCF,0x11];
 for(let p=30;p+104<=b.length;){
  let ok=true;for(let i=0;i<8;i++)if(b[p+i]!==FP[i]){ok=false;break;}
  const size=le32(b,p+16);
  if(ok){const dur=(le32(b,p+64)+le32(b,p+68)*4294967296)/1e7,pre=le32(b,p+80)/1000;return dur-pre>0?{dur:dur-pre,exact:true,kind:'asf'}:null;}
  if(size<24)break;p+=size;
 }
 return null;
}
// Fast duration for the clock before any decoder has opened the file. {dur (s), exact, kind} or null; never throws.
async function quick(file){
 const ext=(/\.([a-z0-9]+)$/i.exec(file.name||'')||[])[1]?.toLowerCase()||'';
 const order=[['mp3',mp3Quick],['wav',wavQuick],['flac',flacQuick],['ogg',oggQuick],['mp4',mp4Quick],['asf',asfQuick]];
 const pref={mp3:'mp3',mp2:'mp3',wav:'wav',wave:'wav',flac:'flac',ogg:'ogg',oga:'ogg',opus:'ogg',m4a:'mp4',mp4:'mp4',m4b:'mp4',mov:'mp4',aac:'mp3',wma:'asf',asf:'asf'}[ext];
 order.sort((a,b)=>(b[0]===pref)-(a[0]===pref));
 for(const [k,fn] of order){try{const r=await fn(file);if(r&&r.dur>0&&Number.isFinite(r.dur))return r;}catch{}
  if(k===pref)break; // the extension names the format: do not guess other formats for it
 }
 return null;
}
// Exact MP3 duration: walk every frame header (4 bytes read per frame, 4 MiB slices), keep a sparse index (offset of every
// 4096th frame) so memory stays O(1). Resynchronises over junk. Returns {duration, frames, rate, index:Float64Array}.
async function scanMp3(file,{signal,onProgress,first}={}){
 const size=file.size,CH=4*1048576;let pos=first??await id3Size(file),buf=new Uint8Array(0),bs=0,frames=0,rate=0,spf=0,spfT=0;const idx=[],junkMax=262144;
 const at=async(p,n)=>{if(p>=bs&&p+n<=bs+buf.length)return true;if(p>=size)return false;buf=await read(file,p,Math.max(n,CH));bs=p;return buf.length>=Math.min(n,size-p);};
 let lastYield=0;
 while(pos+4<=size){
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
  if(!await at(pos,8)){break;}
  // hot loop inside the current slice
  let i=pos-bs,invalid=false;
  while(i+8<=buf.length){
   const h=hdr(buf,i);
   if(h&&(!rate||h.rate===rate)){if((frames&4095)===0)idx.push(bs+i);frames++;rate=h.rate;spf=h.spf;spfT+=h.spf;i+=h.len;}
   else{invalid=true;break;}
  }
  pos=bs+i;
  if(invalid){ // junk (tag, damaged frame): look for the next real frame
   let q=pos+1,found=false;
   for(;q<pos+junkMax&&q+8<=size;q++){
    if(!await at(q,4096+8))break;
    const a=hdr(buf,q-bs);if(!a||(rate&&a.rate!==rate))continue;
    if(!await at(q,a.len+8))break;
    const b2=hdr(buf,q-bs+a.len);if(b2&&b2.rate===a.rate){found=true;break;}
   }
   if(!found)break;pos=q;
  }else if(pos+8>size)break;
  if(pos-lastYield>=CH){lastYield=pos;onProgress?.(Math.min(1,pos/size));await new Promise(r=>setTimeout(r,0));}
 }
 if(!frames||!rate)throw Error('no MP3 frames');
 return {duration:spfT/rate,frames,rate,spf,index:Float64Array.from(idx)};
}
g.HMPLongInfo={quick,scanMp3,mp3Quick};
})(globalThis);
