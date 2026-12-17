'use strict';
// Bounded-memory lossy WebP (VP8 key frame, optional ALPH) decoder for the raster viewer. Worker only (FileReaderSync + OPFS sync handles).
// Bit-exact port of the libwebp decode path (fancy upsampling, loop filter, alpha unfilter). One macroblock row at a time:
//   RAM = O(width): 2 macroblock-row strips (Y 32 rows, U/V 16 rows each), per-column top contexts (~45 B per macroblock column),
//   <= 9 partition read windows of 256 KiB, one 1 MiB output staging block. Finished RGBA rows go to a temporary OPFS file
//   (same session interface as raster-webp-ll.js). Lossless-compressed alpha is first decoded to its own 1 byte/pixel OPFS plane.
(function(g){
const MiB=1048576,CH=1<<18;
const fail=m=>{throw Object.assign(Error('VP8: '+m),{hmpWebpVP8:true})};
const AC=Uint16Array.of(4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,60,62,64,66,68,70,72,74,76,78,80,82,84,86,88,90,92,94,96,98,100,102,104,106,108,110,112,114,116,119,122,125,128,131,134,137,140,143,146,149,152,155,158,161,164,167,170,173,177,181,185,189,193,197,201,205,209,213,217,221,225,229,234,239,245,249,254,259,264,269,274,279,284),DC=Uint8Array.of(4,5,6,7,8,9,10,10,11,12,13,14,15,16,17,17,18,19,20,20,21,21,22,22,23,23,24,25,25,26,27,28,29,30,31,32,33,34,35,36,37,37,38,39,40,41,42,43,44,45,46,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,76,77,78,79,80,81,82,83,84,85,86,87,88,89,91,93,95,96,98,100,101,102,104,106,108,110,112,114,116,118,122,124,126,128,130,132,134,136,138,140,143,145,148,151,154,157),UPD=Uint8Array.of(255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,176,246,255,255,255,255,255,255,255,255,255,223,241,252,255,255,255,255,255,255,255,255,249,253,253,255,255,255,255,255,255,255,255,255,244,252,255,255,255,255,255,255,255,255,234,254,254,255,255,255,255,255,255,255,255,253,255,255,255,255,255,255,255,255,255,255,255,246,254,255,255,255,255,255,255,255,255,239,253,254,255,255,255,255,255,255,255,255,254,255,254,255,255,255,255,255,255,255,255,255,248,254,255,255,255,255,255,255,255,255,251,255,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,253,254,255,255,255,255,255,255,255,255,251,254,254,255,255,255,255,255,255,255,255,254,255,254,255,255,255,255,255,255,255,255,255,254,253,255,254,255,255,255,255,255,255,250,255,254,255,254,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,217,255,255,255,255,255,255,255,255,255,255,225,252,241,253,255,255,254,255,255,255,255,234,250,241,250,253,255,253,254,255,255,255,255,254,255,255,255,255,255,255,255,255,255,223,254,254,255,255,255,255,255,255,255,255,238,253,254,254,255,255,255,255,255,255,255,255,248,254,255,255,255,255,255,255,255,255,249,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,253,255,255,255,255,255,255,255,255,255,247,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,253,254,255,255,255,255,255,255,255,255,252,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,254,254,255,255,255,255,255,255,255,255,253,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,254,253,255,255,255,255,255,255,255,255,250,255,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,186,251,250,255,255,255,255,255,255,255,255,234,251,244,254,255,255,255,255,255,255,255,251,251,243,253,254,255,254,255,255,255,255,255,253,254,255,255,255,255,255,255,255,255,236,253,254,255,255,255,255,255,255,255,255,251,253,253,254,254,255,255,255,255,255,255,255,254,254,255,255,255,255,255,255,255,255,254,254,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,254,254,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,248,255,255,255,255,255,255,255,255,255,255,250,254,252,254,255,255,255,255,255,255,255,248,254,249,253,255,255,255,255,255,255,255,255,253,253,255,255,255,255,255,255,255,255,246,253,253,255,255,255,255,255,255,255,255,252,254,251,254,254,255,255,255,255,255,255,255,254,252,255,255,255,255,255,255,255,255,248,254,253,255,255,255,255,255,255,255,255,253,255,254,254,255,255,255,255,255,255,255,255,251,254,255,255,255,255,255,255,255,255,245,251,254,255,255,255,255,255,255,255,255,253,253,254,255,255,255,255,255,255,255,255,255,251,253,255,255,255,255,255,255,255,255,252,253,254,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,252,255,255,255,255,255,255,255,255,255,249,255,254,255,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,253,255,255,255,255,255,255,255,255,250,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,254,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255,255),P0=Uint8Array.of(128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,253,136,254,255,228,219,128,128,128,128,128,189,129,242,255,227,213,255,219,128,128,128,106,126,227,252,214,209,255,255,128,128,128,1,98,248,255,236,226,255,255,128,128,128,181,133,238,254,221,234,255,154,128,128,128,78,134,202,247,198,180,255,219,128,128,128,1,185,249,255,243,255,128,128,128,128,128,184,150,247,255,236,224,128,128,128,128,128,77,110,216,255,236,230,128,128,128,128,128,1,101,251,255,241,255,128,128,128,128,128,170,139,241,252,236,209,255,255,128,128,128,37,116,196,243,228,255,255,255,128,128,128,1,204,254,255,245,255,128,128,128,128,128,207,160,250,255,238,128,128,128,128,128,128,102,103,231,255,211,171,128,128,128,128,128,1,152,252,255,240,255,128,128,128,128,128,177,135,243,255,234,225,128,128,128,128,128,80,129,211,255,194,224,128,128,128,128,128,1,1,255,128,128,128,128,128,128,128,128,246,1,255,128,128,128,128,128,128,128,128,255,128,128,128,128,128,128,128,128,128,128,198,35,237,223,193,187,162,160,145,155,62,131,45,198,221,172,176,220,157,252,221,1,68,47,146,208,149,167,221,162,255,223,128,1,149,241,255,221,224,255,255,128,128,128,184,141,234,253,222,220,255,199,128,128,128,81,99,181,242,176,190,249,202,255,255,128,1,129,232,253,214,197,242,196,255,255,128,99,121,210,250,201,198,255,202,128,128,128,23,91,163,242,170,187,247,210,255,255,128,1,200,246,255,234,255,128,128,128,128,128,109,178,241,255,231,245,255,255,128,128,128,44,130,201,253,205,192,255,255,128,128,128,1,132,239,251,219,209,255,165,128,128,128,94,136,225,251,218,190,255,255,128,128,128,22,100,174,245,186,161,255,199,128,128,128,1,182,249,255,232,235,128,128,128,128,128,124,143,241,255,227,234,128,128,128,128,128,35,77,181,251,193,211,255,205,128,128,128,1,157,247,255,236,231,255,255,128,128,128,121,141,235,255,225,227,255,255,128,128,128,45,99,188,251,195,217,255,224,128,128,128,1,1,251,255,213,255,128,128,128,128,128,203,1,248,255,255,128,128,128,128,128,128,137,1,177,255,224,255,128,128,128,128,128,253,9,248,251,207,208,255,192,128,128,128,175,13,224,243,193,185,249,198,255,255,128,73,17,171,221,161,179,236,167,255,234,128,1,95,247,253,212,183,255,255,128,128,128,239,90,244,250,211,209,255,255,128,128,128,155,77,195,248,188,195,255,255,128,128,128,1,24,239,251,218,219,255,205,128,128,128,201,51,219,255,196,186,128,128,128,128,128,69,46,190,239,201,218,255,228,128,128,128,1,191,251,255,255,128,128,128,128,128,128,223,165,249,255,213,255,128,128,128,128,128,141,124,248,255,255,128,128,128,128,128,128,1,16,248,255,255,128,128,128,128,128,128,190,36,230,255,236,255,128,128,128,128,128,149,1,255,128,128,128,128,128,128,128,128,1,226,255,128,128,128,128,128,128,128,128,247,192,255,128,128,128,128,128,128,128,128,240,128,255,128,128,128,128,128,128,128,128,1,134,252,255,255,128,128,128,128,128,128,213,62,250,255,255,128,128,128,128,128,128,55,93,255,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,128,202,24,213,235,186,191,220,160,240,175,255,126,38,182,232,169,184,228,174,255,187,128,61,46,138,219,151,178,240,170,255,216,128,1,112,230,250,199,191,247,159,255,255,128,166,109,228,252,211,215,255,174,128,128,128,39,77,162,232,172,180,245,178,255,255,128,1,52,220,246,198,199,249,220,255,255,128,124,74,191,243,183,193,250,221,255,255,128,24,71,130,219,154,170,243,182,255,255,128,1,182,225,249,219,240,255,224,128,128,128,149,150,226,252,216,205,255,171,128,128,128,28,108,170,242,183,194,254,223,255,255,128,1,81,230,252,204,203,255,192,128,128,128,123,102,209,247,188,196,255,233,128,128,128,20,95,153,243,164,173,255,203,128,128,128,1,222,248,255,216,213,128,128,128,128,128,168,175,246,252,235,205,255,255,128,128,128,47,116,215,255,211,212,255,255,128,128,128,1,121,236,253,212,214,255,255,128,128,128,141,84,213,252,201,202,255,219,128,128,128,42,80,160,240,162,185,255,205,128,128,128,1,1,255,128,128,128,128,128,128,128,128,244,1,255,128,128,128,128,128,128,128,128,238,1,255,128,128,128,128,128,128,128,128),BMP=Uint8Array.of(231,120,48,89,115,113,120,152,112,152,179,64,126,170,118,46,70,95,175,69,143,80,85,82,72,155,103,56,58,10,171,218,189,17,13,152,114,26,17,163,44,195,21,10,173,121,24,80,195,26,62,44,64,85,144,71,10,38,171,213,144,34,26,170,46,55,19,136,160,33,206,71,63,20,8,114,114,208,12,9,226,81,40,11,96,182,84,29,16,36,134,183,89,137,98,101,106,165,148,72,187,100,130,157,111,32,75,80,66,102,167,99,74,62,40,234,128,41,53,9,178,241,141,26,8,107,74,43,26,146,73,166,49,23,157,65,38,105,160,51,52,31,115,128,104,79,12,27,217,255,87,17,7,87,68,71,44,114,51,15,186,23,47,41,14,110,182,183,21,17,194,66,45,25,102,197,189,23,18,22,88,88,147,150,42,46,45,196,205,43,97,183,117,85,38,35,179,61,39,53,200,87,26,21,43,232,171,56,34,51,104,114,102,29,93,77,39,28,85,171,58,165,90,98,64,34,22,116,206,23,34,43,166,73,107,54,32,26,51,1,81,43,31,68,25,106,22,64,171,36,225,114,34,19,21,102,132,188,16,76,124,62,18,78,95,85,57,50,48,51,193,101,35,159,215,111,89,46,111,60,148,31,172,219,228,21,18,111,112,113,77,85,179,255,38,120,114,40,42,1,196,245,209,10,25,109,88,43,29,140,166,213,37,43,154,61,63,30,155,67,45,68,1,209,100,80,8,43,154,1,51,26,71,142,78,78,16,255,128,34,197,171,41,40,5,102,211,183,4,1,221,51,50,17,168,209,192,23,25,82,138,31,36,171,27,166,38,44,229,67,87,58,169,82,115,26,59,179,63,59,90,180,59,166,93,73,154,40,40,21,116,143,209,34,39,175,47,15,16,183,34,223,49,45,183,46,17,33,183,6,98,15,32,183,57,46,22,24,128,1,54,17,37,65,32,73,115,28,128,23,128,205,40,3,9,115,51,192,18,6,223,87,37,9,115,59,77,64,21,47,104,55,44,218,9,54,53,130,226,64,90,70,205,40,41,23,26,57,54,57,112,184,5,41,38,166,213,30,34,26,133,152,116,10,32,134,39,19,53,221,26,114,32,73,255,31,9,65,234,2,15,1,118,73,75,32,12,51,192,255,160,43,51,88,31,35,67,102,85,55,186,85,56,21,23,111,59,205,45,37,192,55,38,70,124,73,102,1,34,98,125,98,42,88,104,85,117,175,82,95,84,53,89,128,100,113,101,45,75,79,123,47,51,128,81,171,1,57,17,5,71,102,57,53,41,49,38,33,13,121,57,73,26,1,85,41,10,67,138,77,110,90,47,114,115,21,2,10,102,255,166,23,6,101,29,16,10,85,128,101,196,26,57,18,10,102,102,213,34,20,43,117,20,15,36,163,128,68,1,26,102,61,71,37,34,53,31,243,192,69,60,71,38,73,119,28,222,37,68,45,128,34,1,47,11,245,171,62,17,19,70,146,85,55,62,70,37,43,37,154,100,163,85,160,1,63,9,92,136,28,64,32,201,85,75,15,9,9,64,255,184,119,16,86,6,28,5,64,255,25,248,1,56,8,17,132,137,255,55,116,128,58,15,20,82,135,57,26,121,40,164,50,31,137,154,133,25,35,218,51,103,44,131,131,123,31,6,158,86,40,64,135,148,224,45,183,128,22,26,17,131,240,154,14,1,209,45,16,21,91,64,222,7,1,197,56,21,39,155,60,138,23,102,213,83,12,13,54,192,255,68,47,28,85,26,85,85,128,128,32,146,171,18,11,7,63,144,171,4,4,246,35,27,10,146,174,171,12,26,128,190,80,35,99,180,80,126,54,45,85,126,47,87,176,51,41,20,32,101,75,128,139,118,146,116,128,85,56,41,15,176,236,85,37,9,62,71,30,17,119,118,255,17,18,138,101,38,60,138,55,70,43,26,142,146,36,19,30,171,255,97,27,20,138,45,61,62,219,1,81,188,64,32,41,20,117,151,142,20,21,163,112,19,12,61,195,128,48,4,24);
const BANDS=Uint8Array.of(0,1,2,3,6,4,5,6,6,6,6,6,6,6,6,7,0);
const ZZ=Uint8Array.of(0,1,4,8,5,2,3,6,9,12,13,10,7,11,14,15);
const CATS=[[173,148,140],[176,155,140,135],[180,157,141,134,130],[254,254,243,230,196,177,153,140,133,130,129]];
const TREE4=Int8Array.of(0,1,-1,2,-2,3,4,6,-3,5,-4,-5,-6,7,-7,8,-8,-9);
const BPS=32,Y_OFF=BPS+8,U_OFF=Y_OFF+BPS*16+BPS,V_OFF=U_OFF+16;
const SCAN=new Int32Array(16);for(let n=0;n<16;n++)SCAN[n]=(n&3)*4+(n>>2)*4*BPS;
// YUV -> RGB tables (libwebp yuv.h constants)
const T_Y=new Int32Array(256),T_VR=new Int32Array(256),T_UG=new Int32Array(256),T_VG=new Int32Array(256),T_UB=new Int32Array(256);
for(let i=0;i<256;i++){T_Y[i]=(i*19077)>>8;T_VR[i]=(i*26149)>>8;T_UG[i]=(i*6419)>>8;T_VG[i]=(i*13320)>>8;T_UB[i]=(i*33050)>>8}
const clip8=v=>(v&~16383)===0?v>>6:v<0?0:255;
const c255=v=>v<0?0:v>255?255:v,sc1=v=>v<-128?-128:v>127?127:v,sc2=v=>v<-16?-16:v>15?15:v;

class BR{ // libwebp VP8BitReader (24 bit loads)
 constructor(rs,off,end){this.rs=rs;this.off=off;this.end=Math.max(off,end);this.buf=new Uint8Array(CH);this.pos=0;this.len=0;this.value=0;this.range=254;this.bits=-8;this.eof=0;this.load()}
 fill(){const rem=this.len-this.pos;if(rem>0)this.buf.copyWithin(0,this.pos,this.len);this.pos=0;this.len=rem;
  const n=Math.min(this.end-this.off,CH-rem);if(n>0){this.buf.set(this.rs(this.off,n),rem);this.off+=n;this.len+=n}}
 load(){if(this.len-this.pos<3&&this.off<this.end)this.fill();
  if(this.len-this.pos>=3){const b=this.buf,p=this.pos;this.value=(this.value<<24)|(b[p]<<16)|(b[p+1]<<8)|b[p+2];this.pos=p+3;this.bits+=24}
  else if(this.pos<this.len){this.value=this.buf[this.pos++]|(this.value<<8);this.bits+=8}
  else if(!this.eof){this.value<<=8;this.bits+=8;this.eof=1}
  else this.bits=0}
 getBit(p){let range=this.range;if(this.bits<0)this.load();const pos=this.bits,split=(range*p)>>>8,value=this.value>>>pos;let bit;
  if(value>split){range-=split;this.value-=(split+1)<<pos;bit=1}else{range=split+1;bit=0}
  const shift=7^(31-Math.clz32(range));this.range=(range<<shift)-1;this.bits=pos-shift;return bit}
 getValue(n){let v=0;while(n-->0)v|=this.getBit(128)<<n;return v}
 getSV(n){const v=this.getValue(n);return this.getValue(1)?-v:v}
}

// ---- inverse transforms (on int16 coefficients) ----
const TMP=new Int32Array(16);
function tfull(c,co,d,dst){let t=0;
 for(let i=0;i<4;i++){const i0=c[co+i],i4=c[co+4+i],i8=c[co+8+i],i12=c[co+12+i];
  const a=i0+i8,b=i0-i8,cc=((i4*35468)>>16)-(((i12*20091)>>16)+i12),dd=(((i4*20091)>>16)+i4)+((i12*35468)>>16);
  TMP[t]=a+dd;TMP[t+1]=b+cc;TMP[t+2]=b-cc;TMP[t+3]=a-dd;t+=4}
 for(let i=0;i<4;i++){const dc=TMP[i]+4,t4=TMP[4+i],t8=TMP[8+i],t12=TMP[12+i];
  const a=dc+t8,b=dc-t8,cc=((t4*35468)>>16)-(((t12*20091)>>16)+t12),dd=(((t4*20091)>>16)+t4)+((t12*35468)>>16);
  const o=dst+i*BPS;
  let v=d[o]+((a+dd)>>3);d[o]=v<0?0:v>255?255:v;
  v=d[o+1]+((b+cc)>>3);d[o+1]=v<0?0:v>255?255:v;
  v=d[o+2]+((b-cc)>>3);d[o+2]=v<0?0:v>255?255:v;
  v=d[o+3]+((a-dd)>>3);d[o+3]=v<0?0:v>255?255:v}}
function tdc(dcv,d,dst){const dc=(dcv+4)>>3;for(let j=0;j<4;j++){const o=dst+j*BPS;for(let i=0;i<4;i++){const v=d[o+i]+dc;d[o+i]=v<0?0:v>255?255:v}}}
const WT=new Int32Array(16);
function wht(inp,out){for(let i=0;i<4;i++){const a0=inp[i]+inp[12+i],a1=inp[4+i]+inp[8+i],a2=inp[4+i]-inp[8+i],a3=inp[i]-inp[12+i];
  WT[i]=a0+a1;WT[8+i]=a0-a1;WT[4+i]=a3+a2;WT[12+i]=a3-a2}
 for(let i=0;i<4;i++){const dc=WT[i*4]+3,a0=dc+WT[3+i*4],a1=WT[1+i*4]+WT[2+i*4],a2=WT[1+i*4]-WT[2+i*4],a3=dc-WT[3+i*4];
  const o=i*64;out[o]=(a0+a1)>>3;out[o+16]=(a3+a2)>>3;out[o+32]=(a0-a1)>>3;out[o+48]=(a3-a2)>>3}}

// ---- loop filter (libwebp dec.c) ----
function df2(a,p,s){const p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s];const x=3*(q0-p0)+sc1(p1-q1);
 a[p-s]=c255(p0+sc2((x+3)>>3));a[p]=c255(q0-sc2((x+4)>>3))}
function df4(a,p,s){const p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s];const x=3*(q0-p0);
 const a1=sc2((x+4)>>3),a2=sc2((x+3)>>3),a3=(a1+1)>>1;
 a[p-2*s]=c255(p1+a3);a[p-s]=c255(p0+a2);a[p]=c255(q0-a1);a[p+s]=c255(q1-a3)}
function df6(a,p,s){const p2=a[p-3*s],p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s],q2=a[p+2*s];
 const x=sc1(3*(q0-p0)+sc1(p1-q1)),a1=(27*x+63)>>7,a2=(18*x+63)>>7,a3=(9*x+63)>>7;
 a[p-3*s]=c255(p2+a3);a[p-2*s]=c255(p1+a2);a[p-s]=c255(p0+a1);a[p]=c255(q0-a1);a[p+s]=c255(q1-a2);a[p+2*s]=c255(q2-a3)}
const ab=v=>v<0?-v:v;
function needs(a,p,s,t){const p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s];return 4*ab(p0-q0)+ab(p1-q1)<=t}
function needs2(a,p,s,t,it){if(4*ab(a[p-s]-a[p])+ab(a[p-2*s]-a[p+s])>t)return false;
 const p3=a[p-4*s],p2=a[p-3*s],p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s],q2=a[p+2*s],q3=a[p+3*s];
 return ab(p3-p2)<=it&&ab(p2-p1)<=it&&ab(p1-p0)<=it&&ab(q3-q2)<=it&&ab(q2-q1)<=it&&ab(q1-q0)<=it}
function hev(a,p,s,th){return ab(a[p-2*s]-a[p-s])>th||ab(a[p+s]-a[p])>th}
function simple(a,p,hs,vs,thresh,n){const t2=2*thresh+1;for(let i=0;i<n;i++,p+=vs)if(needs(a,p,hs,t2))df2(a,p,hs)}
function loop26(a,p,hs,vs,n,thresh,it,ht){const t2=2*thresh+1;for(let i=0;i<n;i++,p+=vs)if(needs2(a,p,hs,t2,it)){if(hev(a,p,hs,ht))df2(a,p,hs);else df6(a,p,hs)}}
function loop24(a,p,hs,vs,n,thresh,it,ht){const t2=2*thresh+1;for(let i=0;i<n;i++,p+=vs)if(needs2(a,p,hs,t2,it)){if(hev(a,p,hs,ht))df2(a,p,hs);else df4(a,p,hs)}}

// ---- WebAssembly row pipeline: JS keeps header parsing, alpha and the row store; C does everything per macroblock row ----
async function decodeWasm(K,o,s){
 const {W,H,br,tpr,np}=s,x=K.x,mem=K.mem.buffer,u8=K.u8,mbh=(H+15)>>4;
 const cfg=new Int32Array(mem,x.cfg_ptr(),256);
 cfg[0]=W;cfg[1]=H;cfg[2]=s.updMap;cfg[3]=s.segP[0];cfg[4]=s.segP[1];cfg[5]=s.segP[2];cfg[6]=s.useSkip;cfg[7]=s.skipP;cfg[8]=s.ftype;cfg[9]=s.nmask;
 for(let i=0;i<4;i++){const q=s.dqm[i]||s.dqm[0];cfg.set([q.y1d,q.y1a,q.y2d,q.y2a,q.uvd,q.uva],16+i*8)}
 for(let i=0;i<8;i++){const f=s.fs[i];cfg.set([f.il,f.limit,f.hv,f.inner],64+i*4)}
 decodeWasm.kernel=K.kind;
 u8.set(s.P,x.p_ptr());x.begin();
 u8.set(br.buf.subarray(br.pos,br.len),x.buf_ptr(0));x.p0_set(br.value,br.range,br.bits,br.eof,br.len-br.pos,br.off,br.end);
 for(let i=0;i<np;i++)x.part_set(1+i,tpr[i][0],tpr[i][1]);
 const rowsPer=Math.max(1,Math.floor(MiB/(W*4))),stage=new Uint8Array(mem,x.stage_ptr(),rowsPer*W*4);let srow=0;
 const aRow=o.alphaRow?new Uint8Array(mem,x.arow_ptr(),W):null;
 let nextRow=0,lastTick=Date.now();
 for(let y=0;y<mbh;y++){
  if(x.row(y))fail('truncated data');
  const lim=y===mbh-1?H-1:16*(y+1)-8;
  for(let r=nextRow;r<=lim;r++){if(aRow)o.alphaRow(r,aRow);x.emit_row(r,y,srow,aRow?1:0);if(++srow===rowsPer){o.onRows(stage,srow);srow=0}}
  if(lim+1>nextRow)nextRow=lim+1;
  if(y<mbh-1)x.shift();
  if(Date.now()-lastTick>120){lastTick=Date.now();await o.tick?.(y,mbh)}
 }
 if(srow)o.onRows(stage,srow);
 return {W,H}
}

// ---- main decoder ----
// o: {rs(off,len)->Uint8Array (sync), vp8Off, vp8Size, alphaRow(r,out)|null, onRows(u8,nrows), tick()->Promise|undefined}
async function decodeVP8(o){
 const {rs,vp8Off,vp8Size}=o;
 const h=rs(vp8Off,Math.min(10,vp8Size));if(h.length<10)fail('truncated header');
 const tag=h[0]|(h[1]<<8)|(h[2]<<16);
 if(tag&1)fail('not a key frame');if(((tag>>1)&7)>3)fail('bad profile');if(!((tag>>4)&1))fail('frame not displayable');
 const p0size=tag>>>5;if(h[3]!==0x9d||h[4]!==1||h[5]!==0x2a)fail('bad start code');
 const W=(h[6]|(h[7]<<8))&0x3fff,H=(h[8]|(h[9]<<8))&0x3fff;if(!W||!H)fail('bad size');
 const end=vp8Off+vp8Size;if(10+p0size>vp8Size)fail('truncated partition 0');
 const br=new BR(rs,vp8Off+10,vp8Off+10+p0size);
 br.getValue(1);br.getValue(1); // colorspace, clamp type
 let useSeg=br.getValue(1),updMap=0,absDelta=1;const segQ=[0,0,0,0],segF=[0,0,0,0],segP=[255,255,255];
 if(useSeg){updMap=br.getValue(1);
  if(br.getValue(1)){absDelta=br.getValue(1);for(let i=0;i<4;i++)segQ[i]=br.getValue(1)?br.getSV(7):0;for(let i=0;i<4;i++)segF[i]=br.getValue(1)?br.getSV(6):0}
  if(updMap)for(let i=0;i<3;i++)segP[i]=br.getValue(1)?br.getValue(8):255}
 const simpleF=br.getValue(1),level=br.getValue(6),sharp=br.getValue(3),useLfDelta=br.getValue(1);
 const refLf=[0,0,0,0],modeLf=[0,0,0,0];
 if(useLfDelta&&br.getValue(1)){for(let i=0;i<4;i++)if(br.getValue(1))refLf[i]=br.getSV(6);for(let i=0;i<4;i++)if(br.getValue(1))modeLf[i]=br.getSV(6)}
 const ftype=level===0?0:simpleF?1:2;
 // partitions
 const np=1<<br.getValue(2),nmask=np-1;
 let tabOff=vp8Off+10+p0size,sizeLeft=end-tabOff;if(sizeLeft<3*(np-1))fail('truncated partition table');
 const tab=np>1?rs(tabOff,3*(np-1)):null;let ps=tabOff+3*(np-1);sizeLeft-=3*(np-1);
 const tp=[],tpr=[];
 for(let p=0;p<np-1;p++){let sz=tab[3*p]|(tab[3*p+1]<<8)|(tab[3*p+2]<<16);if(sz>sizeLeft)sz=sizeLeft;tpr.push([ps,ps+sz]);tp.push(new BR(rs,ps,ps+sz));ps+=sz;sizeLeft-=sz}
 tpr.push([ps,ps+sizeLeft]);tp.push(new BR(rs,ps,ps+sizeLeft));
 // quantizers
 const base=br.getValue(7),sv=()=>br.getValue(1)?br.getSV(4):0;
 const dqy1dc=sv(),dqy2dc=sv(),dqy2ac=sv(),dquvdc=sv(),dquvac=sv();
 const cl=(v,m)=>v<0?0:v>m?m:v;const dqm=[];
 for(let i=0;i<4;i++){let q;
  if(useSeg){q=segQ[i];if(!absDelta)q+=base}else if(i>0){dqm[i]=dqm[0];continue}else q=base;
  let y2a=(AC[cl(q+dqy2ac,127)]*101581)>>16;if(y2a<8)y2a=8;
  dqm[i]={y1d:DC[cl(q+dqy1dc,127)],y1a:AC[cl(q,127)],y2d:DC[cl(q+dqy2dc,127)]*2,y2a,uvd:DC[cl(q+dquvdc,117)],uva:AC[cl(q+dquvac,127)]}}
 br.getValue(1); // update_proba (ignored)
 const P=new Uint8Array(1056);for(let i=0;i<1056;i++)P[i]=br.getBit(UPD[i])?br.getValue(8):P0[i];
 const useSkip=br.getValue(1),skipP=useSkip?br.getValue(8):0;
 // filter strengths [segment][i4x4]: {ilevel,limit,hev,inner}
 const fs=[];
 for(let s=0;s<4;s++){let bl;if(useSeg){bl=segF[s];if(!absDelta)bl+=level}else bl=level;
  for(let i4=0;i4<2;i4++){let lv=bl;if(useLfDelta){lv+=refLf[0];if(i4)lv+=modeLf[0]}lv=lv<0?0:lv>63?63:lv;
   let il=0,limit=0,hv=0;
   if(lv>0){il=lv;if(sharp>0){il>>=sharp>4?2:1;if(il>9-sharp)il=9-sharp}if(il<1)il=1;limit=2*lv+il;hv=lv>=40?2:lv>=15?1:0}
   fs[s*2+i4]={il,limit,hv,inner:i4}}}
 // WebAssembly kernel (hmp-vp8-kernel.c): whole macroblock row (modes, tokens, IDCT, prediction, loop filter) + YUV->RGB in C, bit-exact
 // with the JavaScript code below, which stays as the automatic fallback (no WASM, switched off, or a trap before any alpha was used).
 {const K=g.HMPVp8Wasm?g.HMPVp8Wasm.create((off,len,dst)=>{const a=rs(off,len);K.u8.set(a,dst);return a.length}):null;
  if(K){try{return await decodeWasm(K,o,{W,H,br,tpr,np,updMap,segP,useSkip,skipP,ftype,nmask,dqm,fs,P})}
   catch(e){if(!(typeof WebAssembly==='object'&&e instanceof WebAssembly.RuntimeError)||o.alphaRow||!o.reset)throw e;o.reset()}}}
 // geometry / buffers
 const mbw=(W+15)>>4,mbh=(H+15)>>4,SY=mbw*16,SC=mbw*8,uvW=(W+1)>>1,uvH=(H+1)>>1;
 const sY=new Uint8Array(32*SY),sU=new Uint8Array(16*SC),sV=new Uint8Array(16*SC);
 const topY=new Uint8Array(SY),topU=new Uint8Array(SC),topV=new Uint8Array(SC),intraT=new Uint8Array(mbw*4),nzT=new Uint8Array(mbw*9);
 const nzL=new Uint8Array(9),intraL=new Uint8Array(4),fSeg=new Uint8Array(mbw),fInn=new Uint8Array(mbw);
 const wb=new Uint8Array(BPS*27),coeffs=new Int16Array(384),dc16=new Int16Array(16);
 const codeY=new Uint8Array(16),codeUV=new Uint8Array(8),imodes=new Uint8Array(16);
 const rowsPer=Math.max(1,Math.floor(MiB/(W*4))),stage=new Uint8Array(rowsPer*W*4);let srow=0;
 const aRow=o.alphaRow?new Uint8Array(W):null;
 let nextRow=0,lastTick=Date.now();

 function getCoeffs(b,t,ctx,dq0,dq1,n,out,ob){
  let pi=((t*8+BANDS[n])*3+ctx)*11;
  for(;n<16;++n){
   if(!b.getBit(P[pi]))return n;
   while(!b.getBit(P[pi+1])){pi=(t*8+BANDS[++n])*33;if(n===16)return 16}
   const nb=(t*8+BANDS[n+1])*33;let v;
   if(!b.getBit(P[pi+2])){v=1;pi=nb+11}
   else{
    if(!b.getBit(P[pi+3])){if(!b.getBit(P[pi+4]))v=2;else v=3+b.getBit(P[pi+5])}
    else if(!b.getBit(P[pi+6])){if(!b.getBit(P[pi+7]))v=5+b.getBit(159);else{v=7+2*b.getBit(165);v+=b.getBit(145)}}
    else{const bit1=b.getBit(P[pi+8]),bit0=b.getBit(P[pi+9+bit1]),cat=2*bit1+bit0,tb=CATS[cat];v=0;for(let i=0;i<tb.length;i++)v+=v+b.getBit(tb[i]);v+=3+(8<<cat)}
    pi=nb+22}
   out[ob+ZZ[n]]=b.getBit(128)?-v*(n>0?dq1:dq0):v*(n>0?dq1:dq0)}
  return 16}

 // predictors on wb
 const A3=(a,b,c)=>(a+2*b+c+2)>>2,A2=(a,b)=>(a+b+1)>>1;
 function tmPred(d,sz){const tl=wb[d-BPS-1];for(let y=0;y<sz;y++){const l=wb[d+y*BPS-1]-tl,o=d+y*BPS;for(let x=0;x<sz;x++){const v=wb[d-BPS+x]+l;wb[o+x]=v<0?0:v>255?255:v}}}
 function vePred(d,sz){for(let y=0;y<sz;y++)for(let x=0;x<sz;x++)wb[d+y*BPS+x]=wb[d-BPS+x]}
 function hePred(d,sz){for(let y=0;y<sz;y++){const l=wb[d+y*BPS-1];for(let x=0;x<sz;x++)wb[d+y*BPS+x]=l}}
 function fillBlk(d,sz,v){for(let y=0;y<sz;y++)for(let x=0;x<sz;x++)wb[d+y*BPS+x]=v}
 function dcPred(d,sz,mx,my){const sh=sz===16?4:3;let s=0,v;
  if(mx>0&&my>0){for(let i=0;i<sz;i++)s+=wb[d-BPS+i]+wb[d+i*BPS-1];v=(s+sz)>>(sh+1)}
  else if(mx>0){for(let i=0;i<sz;i++)s+=wb[d+i*BPS-1];v=(s+(sz>>1))>>sh}
  else if(my>0){for(let i=0;i<sz;i++)s+=wb[d-BPS+i];v=(s+(sz>>1))>>sh}
  else v=128;
  fillBlk(d,sz,v)}
 function pred4(m,d){const w=wb;
  const A=w[d-BPS],B=w[d-BPS+1],C=w[d-BPS+2],D=w[d-BPS+3],E=w[d-BPS+4],F=w[d-BPS+5],G=w[d-BPS+6],Hh=w[d-BPS+7];
  const X=w[d-BPS-1],I=w[d-1],J=w[d-1+BPS],K=w[d-1+2*BPS],L=w[d-1+3*BPS];
  const S=(x,y,v)=>{w[d+x+y*BPS]=v};
  switch(m){
   case 0:{let dc=4;for(let i=0;i<4;i++)dc+=w[d-BPS+i]+w[d-1+i*BPS];fillBlk(d,4,dc>>3);break}
   case 1:tmPred(d,4);break;
   case 2:{const v0=A3(X,A,B),v1=A3(A,B,C),v2=A3(B,C,D),v3=A3(C,D,E);for(let y=0;y<4;y++){w[d+y*BPS]=v0;w[d+y*BPS+1]=v1;w[d+y*BPS+2]=v2;w[d+y*BPS+3]=v3}break}
   case 3:{const r=[A3(X,I,J),A3(I,J,K),A3(J,K,L),A3(K,L,L)];for(let y=0;y<4;y++)fillRow4(d+y*BPS,r[y]);break}
   case 4:S(0,3,A3(J,K,L));S(1,3,A3(I,J,K));S(0,2,w[d+1+3*BPS]);{const v=A3(X,I,J);S(2,3,v);S(1,2,v);S(0,1,v)}
    {const v=A3(A,X,I);S(3,3,v);S(2,2,v);S(1,1,v);S(0,0,v)}{const v=A3(B,A,X);S(3,2,v);S(2,1,v);S(1,0,v)}{const v=A3(C,B,A);S(3,1,v);S(2,0,v)}S(3,0,A3(D,C,B));break;
   case 5:{let v=A2(X,A);S(0,0,v);S(1,2,v);v=A2(A,B);S(1,0,v);S(2,2,v);v=A2(B,C);S(2,0,v);S(3,2,v);S(3,0,A2(C,D));
    S(0,3,A3(K,J,I));S(0,2,A3(J,I,X));v=A3(I,X,A);S(0,1,v);S(1,3,v);v=A3(X,A,B);S(1,1,v);S(2,3,v);v=A3(A,B,C);S(2,1,v);S(3,3,v);S(3,1,A3(B,C,D));break}
   case 6:S(0,0,A3(A,B,C));{let v=A3(B,C,D);S(1,0,v);S(0,1,v);v=A3(C,D,E);S(2,0,v);S(1,1,v);S(0,2,v);v=A3(D,E,F);S(3,0,v);S(2,1,v);S(1,2,v);S(0,3,v);
    v=A3(E,F,G);S(3,1,v);S(2,2,v);S(1,3,v);v=A3(F,G,Hh);S(3,2,v);S(2,3,v);S(3,3,A3(G,Hh,Hh))}break;
   case 7:S(0,0,A2(A,B));{let v=A2(B,C);S(1,0,v);S(0,2,v);v=A2(C,D);S(2,0,v);S(1,2,v);v=A2(D,E);S(3,0,v);S(2,2,v);
    S(0,1,A3(A,B,C));v=A3(B,C,D);S(1,1,v);S(0,3,v);v=A3(C,D,E);S(2,1,v);S(1,3,v);v=A3(D,E,F);S(3,1,v);S(2,3,v);S(3,2,A3(E,F,G));S(3,3,A3(F,G,Hh))}break;
   case 8:{let v=A2(I,X);S(0,0,v);S(2,1,v);v=A2(J,I);S(0,1,v);S(2,2,v);v=A2(K,J);S(0,2,v);S(2,3,v);S(0,3,A2(L,K));
    S(3,0,A3(A,B,C));S(2,0,A3(X,A,B));v=A3(I,X,A);S(1,0,v);S(3,1,v);v=A3(J,I,X);S(1,1,v);S(3,2,v);v=A3(K,J,I);S(1,2,v);S(3,3,v);S(1,3,A3(L,K,J))}break;
   default:S(0,0,A2(I,J));{let v=A2(J,K);S(2,0,v);S(0,1,v);v=A2(K,L);S(2,1,v);S(0,2,v);S(1,0,A3(I,J,K));v=A3(J,K,L);S(3,0,v);S(1,1,v);v=A3(K,L,L);S(3,1,v);S(1,2,v);
    S(3,2,L);S(2,2,L);S(0,3,L);S(1,3,L);S(2,3,L);S(3,3,L)}}}
 function fillRow4(p,v){wb[p]=v;wb[p+1]=v;wb[p+2]=v;wb[p+3]=v}

 const emit=(y)=>{ // emit finished RGBA rows up to the limit
  const lim=y===mbh-1?H-1:16*(y+1)-8;
  for(let r=nextRow;r<=lim;r++){
   const ys=(r-16*(y-1))*SY;let t,c,nearTop;
   if(r===0){t=c=0;nearTop=true}else{t=(r-1)>>1;c=(r+1)>>1;if(c>uvH-1)c=uvH-1;nearTop=(r&1)===1}
   const tb=(t-8*(y-1))*SC,cb=(c-8*(y-1))*SC;const an=nearTop?tb:cb,af=nearTop?cb:tb;
   const so=srow*W*4;if(aRow)o.alphaRow(r,aRow);
   const lastX=(W-1)>>1;
   for(let x=0;x<W;x++){
    let u,v;
    if(x===0||(x===W-1&&!(W&1))){const k=x===0?0:(W>>1)-1;
     u=(3*sU[an+k]+sU[af+k]+2)>>2;v=(3*sV[an+k]+sV[af+k]+2)>>2}
    else{const k=(x+1)>>1,odd=x&1; // pixel x=2k-1 (odd) or 2k (even), pair index k
     const tl=k-1,tt=k;
     const tlU=sU[an+tl],tU=sU[an+tt],lU=sU[af+tl],uU=sU[af+tt];
     const avgU=tlU+tU+lU+uU+8,d12U=(avgU+2*(tU+lU))>>3,d03U=(avgU+2*(tlU+uU))>>3;
     const tlV=sV[an+tl],tV=sV[an+tt],lV=sV[af+tl],uV=sV[af+tt];
     const avgV=tlV+tV+lV+uV+8,d12V=(avgV+2*(tV+lV))>>3,d03V=(avgV+2*(tlV+uV))>>3;
     if(odd){u=(d12U+tlU)>>1;v=(d12V+tlV)>>1}else{u=(d03U+tU)>>1;v=(d03V+tV)>>1}}
    const yy=sY[ys+x],ty=T_Y[yy],po=so+x*4;
    stage[po]=clip8(ty+T_VR[v]-14234);stage[po+1]=clip8(ty-T_UG[u]-T_VG[v]+8708);stage[po+2]=clip8(ty+T_UB[u]-17685);stage[po+3]=aRow?aRow[x]:255}
   if(++srow===rowsPer){o.onRows(stage,srow);srow=0}}
  if(lim+1>nextRow)nextRow=lim+1};

 for(let y=0;y<mbh;y++){
  const tb=tp[y&nmask];nzL.fill(0);intraL.fill(0);
  // work buffer borders for the first MB of the row
  for(let j=0;j<16;j++)wb[Y_OFF+j*BPS-1]=129;for(let j=0;j<8;j++){wb[U_OFF+j*BPS-1]=129;wb[V_OFF+j*BPS-1]=129}
  if(y>0){wb[Y_OFF-1-BPS]=wb[U_OFF-1-BPS]=wb[V_OFF-1-BPS]=129}
  else{wb.fill(127,Y_OFF-BPS-1,Y_OFF-BPS+20);wb.fill(127,U_OFF-BPS-1,U_OFF-BPS+8);wb.fill(127,V_OFF-BPS-1,V_OFF-BPS+8)}
  for(let x=0;x<mbw;x++){
   // ---- modes (partition 0) ----
   let seg=0;if(updMap)seg=!br.getBit(segP[0])?br.getBit(segP[1]):br.getBit(segP[2])+2;
   const skipF=useSkip?br.getBit(skipP):0;
   const i4=!br.getBit(145);let ymode=0;
   if(!i4){ymode=br.getBit(156)?(br.getBit(128)?1:3):(br.getBit(163)?2:0);for(let k=0;k<4;k++){intraT[x*4+k]=ymode;intraL[k]=ymode}}
   else{for(let j=0;j<4;j++){let ym=intraL[j];for(let k=0;k<4;k++){const pb=(intraT[x*4+k]*10+ym)*9;
      let i=TREE4[br.getBit(BMP[pb])];while(i>0)i=TREE4[2*i+br.getBit(BMP[pb+i])];ym=-i;intraT[x*4+k]=ym;imodes[j*4+k]=ym}intraL[j]=ym}}
   const uvm=!br.getBit(142)?0:!br.getBit(114)?2:br.getBit(183)?1:3;
   // ---- residuals (token partition) ----
   const q=dqm[seg];let skip=skipF,nzAny=0;codeY.fill(0);codeUV.fill(0);
   if(skip){nzT.fill(0,x*9,x*9+8);nzL.fill(0,0,8);if(!i4){nzT[x*9+8]=0;nzL[8]=0}}
   else{
    coeffs.fill(0);let first,t;const nb=x*9;
    if(!i4){dc16.fill(0);const ctx=nzT[nb+8]+nzL[8];const nz=getCoeffs(tb,1,ctx,q.y2d,q.y2a,0,dc16,0);
     nzT[nb+8]=nzL[8]=nz>0?1:0;
     if(nz>1)wht(dc16,coeffs);else{const d0=(dc16[0]+3)>>3;for(let i=0;i<256;i+=16)coeffs[i]=d0}
     first=1;t=0}else{first=0;t=3}
    for(let by=0;by<4;by++){let l=nzL[by];for(let bx=0;bx<4;bx++){const n=by*4+bx,ctx=l+nzT[nb+bx];
      const nz=getCoeffs(tb,t,ctx,q.y1d,q.y1a,first,coeffs,n*16);l=nz>first?1:0;nzT[nb+bx]=l;
      const code=nz>3?3:nz>1?2:(coeffs[n*16]!==0?1:0);codeY[n]=code;if(code)nzAny=1}nzL[by]=l}
    for(let ch=0;ch<2;ch++){for(let by=0;by<2;by++){let l=nzL[4+ch*2+by];for(let bx=0;bx<2;bx++){const n=ch*4+by*2+bx,ctx=l+nzT[nb+4+ch*2+bx];
       const nz=getCoeffs(tb,2,ctx,q.uvd,q.uva,0,coeffs,256+n*16);l=nz>0?1:0;nzT[nb+4+ch*2+bx]=l;
       const code=nz>3?3:nz>1?2:(coeffs[256+n*16]!==0?1:0);codeUV[n]=code;if(code)nzAny=1}nzL[4+ch*2+by]=l}}
    skip=nzAny?0:1}
   fSeg[x]=seg*2+(i4?1:0);fInn[x]=fs[fSeg[x]].inner|(skip?0:1);
   // ---- reconstruct ----
   if(x>0){for(let j=-1;j<16;j++){const a=Y_OFF+j*BPS;wb[a-4]=wb[a+12];wb[a-3]=wb[a+13];wb[a-2]=wb[a+14];wb[a-1]=wb[a+15]}
    for(let j=-1;j<8;j++){const a=U_OFF+j*BPS,b=V_OFF+j*BPS;for(let k=0;k<4;k++){wb[a-4+k]=wb[a+4+k];wb[b-4+k]=wb[b+4+k]}}}
   if(y>0){wb.set(topY.subarray(x*16,x*16+16),Y_OFF-BPS);wb.set(topU.subarray(x*8,x*8+8),U_OFF-BPS);wb.set(topV.subarray(x*8,x*8+8),V_OFF-BPS)}
   if(i4){
    const tr=Y_OFF-BPS+16;
    if(y>0){if(x>=mbw-1){const v=topY[x*16+15];fillRow4(tr,v)}else wb.set(topY.subarray(x*16+16,x*16+20),tr)}
    for(let r=1;r<4;r++){const a=tr+r*4*BPS;wb[a]=wb[tr];wb[a+1]=wb[tr+1];wb[a+2]=wb[tr+2];wb[a+3]=wb[tr+3]}
    for(let n=0;n<16;n++){const d=Y_OFF+SCAN[n];pred4(imodes[n],d);const c=codeY[n];
     if(c>1)tfull(coeffs,n*16,wb,d);else if(c)tdc(coeffs[n*16],wb,d)}
   }else{
    const d=Y_OFF;
    switch(ymode){case 0:dcPred(d,16,x,y);break;case 1:tmPred(d,16);break;case 2:vePred(d,16);break;default:hePred(d,16)}
    if(nzAny)for(let n=0;n<16;n++){const c=codeY[n],dd=Y_OFF+SCAN[n];if(c>1)tfull(coeffs,n*16,wb,dd);else if(c)tdc(coeffs[n*16],wb,dd)}
   }
   for(let pl=0;pl<2;pl++){const d=pl?V_OFF:U_OFF;
    switch(uvm){case 0:dcPred(d,8,x,y);break;case 1:tmPred(d,8);break;case 2:vePred(d,8);break;default:hePred(d,8)}
    if(nzAny)for(let n=0;n<4;n++){const c=codeUV[pl*4+n],dd=d+(n&1)*4+(n>>1)*4*BPS,co=256+(pl*4+n)*16;if(c>1)tfull(coeffs,co,wb,dd);else if(c)tdc(coeffs[co],wb,dd)}}
   if(y<mbh-1){topY.set(wb.subarray(Y_OFF+15*BPS,Y_OFF+15*BPS+16),x*16);topU.set(wb.subarray(U_OFF+7*BPS,U_OFF+7*BPS+8),x*8);topV.set(wb.subarray(V_OFF+7*BPS,V_OFF+7*BPS+8),x*8)}
   for(let j=0;j<16;j++)sY.set(wb.subarray(Y_OFF+j*BPS,Y_OFF+j*BPS+16),(16+j)*SY+x*16);
   for(let j=0;j<8;j++){sU.set(wb.subarray(U_OFF+j*BPS,U_OFF+j*BPS+8),(8+j)*SC+x*8);sV.set(wb.subarray(V_OFF+j*BPS,V_OFF+j*BPS+8),(8+j)*SC+x*8)}
  }
  if(tb.eof||br.eof)fail('truncated data'); // libwebp: premature end of partition
  // ---- loop filter for this row ----
  if(ftype>0)for(let x=0;x<mbw;x++){
   const f=fs[fSeg[x]],limit=f.limit;if(limit===0)continue;const inner=fInn[x],il=f.il,yd=16*SY+x*16;
   if(ftype===1){
    if(x>0)simple(sY,yd,1,SY,limit+4,16);
    if(inner)for(let k=4;k<16;k+=4)simple(sY,yd+k,1,SY,limit,16);
    if(y>0)simple(sY,yd,SY,1,limit+4,16);
    if(inner)for(let k=4;k<16;k+=4)simple(sY,yd+k*SY,SY,1,limit,16);
   }else{
    const ud=8*SC+x*8,hv=f.hv;
    if(x>0){loop26(sY,yd,1,SY,16,limit+4,il,hv);loop26(sU,ud,1,SC,8,limit+4,il,hv);loop26(sV,ud,1,SC,8,limit+4,il,hv)}
    if(inner){for(let k=4;k<16;k+=4)loop24(sY,yd+k,1,SY,16,limit,il,hv);loop24(sU,ud+4,1,SC,8,limit,il,hv);loop24(sV,ud+4,1,SC,8,limit,il,hv)}
    if(y>0){loop26(sY,yd,SY,1,16,limit+4,il,hv);loop26(sU,ud,SC,1,8,limit+4,il,hv);loop26(sV,ud,SC,1,8,limit+4,il,hv)}
    if(inner){for(let k=4;k<16;k+=4)loop24(sY,yd+k*SY,SY,1,16,limit,il,hv);loop24(sU,ud+4*SC,SC,1,8,limit,il,hv);loop24(sV,ud+4*SC,SC,1,8,limit,il,hv)}
   }}
  emit(y);
  if(y<mbh-1){sY.copyWithin(0,16*SY,32*SY);sU.copyWithin(0,8*SC,16*SC);sV.copyWithin(0,8*SC,16*SC)}
  if(Date.now()-lastTick>40){lastTick=Date.now();await o.tick?.(y,mbh)}
 }
 if(srow)o.onRows(stage,srow);
 return {W,H}
}

// ---- container parsing + viewer session ----
// Finds the VP8 chunk (and a preceding ALPH chunk inside VP8X). Returns null for lossless, animated or unreadable files.
async function findLossy(file){
 const rd=async(o,n)=>new Uint8Array(await file.slice(o,o+n).arrayBuffer());
 const h=await rd(0,12),t=(b,o)=>String.fromCharCode(b[o],b[o+1],b[o+2],b[o+3]);
 if(h.length<12||t(h,0)!=='RIFF'||t(h,8)!=='WEBP')return null;
 let pos=12,alpha=null,x=false;
 for(let guard=0;guard<64&&pos+8<=file.size;guard++){const c=await rd(pos,8),tag=t(c,0),sz=(c[4]|(c[5]<<8)|(c[6]<<16)|(c[7]<<24))>>>0;
  if(tag==='VP8X'){x=true;const f=await rd(pos+8,1);if(f[0]&2)return null}
  else if(tag==='ALPH'){if(x)alpha={off:pos+8,size:Math.min(sz,file.size-pos-8)}}
  else if(tag==='VP8 ')return {off:pos+8,size:Math.min(sz,file.size-pos-8),alpha};
  else if(tag==='VP8L'||tag==='ANIM'||tag==='ANMF')return null;
  pos+=8+sz+(sz&1)}
 return null}

// libwebp alpha unfilter: raw(r,out) yields the stored (filtered) row; the result is the final alpha row.
function unfilterer(W,filter,raw){
 const prev=new Uint8Array(W),cur=new Uint8Array(W);let first=true;
 return (r,out)=>{raw(r,cur);
  if(filter===0)out.set(cur);
  else if(first){let p=0;for(let i=0;i<W;i++){p=(p+cur[i])&255;out[i]=p}}
  else if(filter===1){let p=prev[0];for(let i=0;i<W;i++){p=(p+cur[i])&255;out[i]=p}}
  else if(filter===2){for(let i=0;i<W;i++)out[i]=(prev[i]+cur[i])&255}
  else{let top=prev[0],tl=top,left=top;for(let i=0;i<W;i++){top=prev[i];const pr=left+top-tl;left=(cur[i]+(pr<0?0:pr>255?255:pr))&255;tl=top;out[i]=left}}
  first=false;prev.set(out)}}

async function open(file,signal){
 const loc=await findLossy(file);if(!loc)return null;
 if(!g.HMPVp8Wasm&&typeof importScripts==='function'){try{importScripts('./hmp-vp8-wasm.js')}catch{}}
 signal?.throwIfAborted();
 if(typeof FileReaderSync!=='function')fail('no FileReaderSync');
 const frs=new FileReaderSync();
 const rs=(off,len)=>new Uint8Array(frs.readAsArrayBuffer(file.slice(off,off+len)));
 const hd=rs(loc.off,10);if(hd.length<10||hd[3]!==0x9d||hd[4]!==1||hd[5]!==0x2a)fail('bad frame header');
 const W=(hd[6]|(hd[7]<<8))&0x3fff,H=(hd[8]|(hd[9]<<8))&0x3fff;if(!W||!H)fail('bad size');
 const total=W*H*4;
 const nav=g.navigator;if(!nav?.storage?.getDirectory)fail('no OPFS');
 const est=await nav.storage.estimate?.().catch(()=>null);
 if(est&&Number.isFinite(est.quota)&&Number.isFinite(est.usage)&&est.quota-est.usage<total*1.05+(loc.alpha?W*H:0)+64*MiB)fail('not enough temporary storage');
 const root=await nav.storage.getDirectory();const name='hmp-webp-'+g.crypto.randomUUID();
 const dir=await root.getDirectoryHandle(name,{create:true});
 const remove=async()=>{try{await root.removeEntry(name,{recursive:true})}catch{}};
 let handle=null,asess=null;
 const tick=()=>{signal?.throwIfAborted();return new Promise(r=>setTimeout(r,0))};
 try{
  const fh=await dir.getFileHandle('d.bin',{create:true});if(!fh.createSyncAccessHandle)fail('no sync access handle');
  handle=await fh.createSyncAccessHandle();
  // ---- alpha provider (unfilter exactly like libwebp) ----
  let alphaRow=null;
  if(loc.alpha){
   const a=loc.alpha;if(a.size<=1)fail('bad alpha');
   const hb=rs(a.off,1)[0],method=hb&3,filter=(hb>>2)&3;if(method>1)fail('bad alpha method');
   let raw;
   if(method===0){if(a.size-1<W*H)fail('short alpha');let win=null,wOff=-1;
    raw=(r,out)=>{const o=a.off+1+r*W;if(!win||o<wOff||o+W>wOff+win.length){wOff=o;win=rs(o,Math.min(MiB,a.off+a.size-o))}out.set(win.subarray(o-wOff,o-wOff+W))}}
   else{if(!g.HMPRasterWebpLL)importScripts('./raster-webp-ll.js');
    asess=await g.HMPRasterWebpLL.open(file,signal,{alpha:{off:a.off+1,size:a.size-1,W,H}});raw=(r,out)=>asess.readRow(r,out)}
   alphaRow=unfilterer(W,filter,raw)}
  let written=0;
  await decodeVP8({rs,vp8Off:loc.off,vp8Size:loc.size,alphaRow,tick,
   reset(){written=0},
   onRows(u8,n){const len=n*W*4;let o=0;while(o<len)o+=handle.write(u8.subarray(o,len),{at:written+o});written+=len}});
  if(written!==total)fail('incomplete image');
  try{asess?.close()}catch{}asess=null;
 }catch(e){try{handle?.close()}catch{}try{await asess?.close()}catch{}await remove();throw e}
 // no handle.flush(): the store is temporary and read back through the same handle (an fsync of hundreds of MB only costs time)
 let closed=false;const scratch=new Uint32Array(W);
 const sampleAxis=(o,len,cnt,lim)=>{const a=new Int32Array(cnt);for(let i=0;i<cnt;i++){const v=Math.floor(o+(i+.5)*len/cnt);a[i]=v>=0&&v<lim?v:-1}return a};
 async function render(r,sig){sig?.throwIfAborted();if(closed)throw Error('closed');
  const {cols,rows}=r;if(!Number.isInteger(cols)||!Number.isInteger(rows)||cols<1||rows<1||cols*rows>MiB)fail('bad view');
  const xs=sampleAxis(r.x,r.w,cols,W),ys=sampleAxis(r.y,r.h,rows,H);
  let xmin=W,xmax=-1;for(let i=0;i<cols;i++){const v=xs[i];if(v>=0){if(v<xmin)xmin=v;if(v>xmax)xmax=v}}
  const out=new Uint32Array(cols*rows);
  if(xmax>=xmin){const span=xmax-xmin+1,u8=new Uint8Array(scratch.buffer,0,span*4);let lastY=-1;
   for(let j=0;j<rows;j++){const y=ys[j];if(y<0)continue;
    if(y!==lastY){handle.read(u8,{at:(y*W+xmin)*4});lastY=y}
    const oo=j*cols;for(let i=0;i<cols;i++){const x=xs[i];if(x>=0)out[oo+i]=scratch[x-xmin]}}}
  return new Uint8ClampedArray(out.buffer)}
 return {width:W,height:H,format:'WebP (lossy)',compression:'WebP lossy',warnings:[],tiled:false,thumbnail:null,colorManaged:false,render,
  async close(){if(closed)return;closed=true;try{handle.close()}catch{}await remove()},
  stats:()=>({ramBytes:40*MiB,diskBytes:total,ramBlocks:1,diskBlocks:1,syncDiskBlocks:0})}
}
g.HMPRasterWebpVP8={open,decodeVP8,findLossy,unfilterer,kernel:()=>decodeWasm.kernel||'js'};
})(globalThis);
