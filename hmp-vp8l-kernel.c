/* HMP VP8L (lossless WebP) WASM kernel (freestanding C, no libc). Built by build-vp8l-wasm.py into
   visual-viewers/hmp-vp8l-scalar.wasm and hmp-vp8l-simd.wasm (inlined by hmp-vp8l-wasm.js).
   Bit-exact with visual-viewers/raster-webp-ll.js (which stays as the automatic fallback).
   Fixed memory, no allocator: all buffers are static. Pixels are ARGB u32 exactly as in the JS decoder. */
typedef unsigned char u8; typedef signed char i8; typedef unsigned short u16; typedef short i16;
typedef unsigned int u32; typedef int i32;
#define X(n) __attribute__((export_name(n)))
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

#define MAXW 16384u
#define STAGE_CAP (1u<<20)
#define RING_PIX (1u<<21)
#define RMASK (RING_PIX-1)
#define WIN_CAP ((1u<<20))
#define TPOOL (1u<<19)   /* u16 entries */
#define MAXG 4096u
#define MARGIN 40u
static u32 rowc[MAXW+8] __attribute__((aligned(16)));   /* current row (in place for the transforms) */
static u32 rowp[MAXW+8] __attribute__((aligned(16)));   /* previous output row of the predictor transform (+1 for TR) */
static u32 rowo[MAXW+8] __attribute__((aligned(16)));   /* palette output */
static u8  modes[MAXW+8];                               /* predictor modes of the current block row (u8) */
static u32 xdata[MAXW+8];                               /* cross-colour block row (ARGB sub-image pixels) */
static u32 pal[256+16];
static u32 *curp=rowc,*othp=rowo;
static u8  stage[STAGE_CAP+64] __attribute__((aligned(16)));
X("row_c") u32 p_rowc(void){return (u32)rowc;}
X("row_o") u32 p_rowo(void){return (u32)rowo;}
X("row_begin") void row_begin(void){curp=rowc;othp=rowo;}
X("modes") u32 p_modes(void){return (u32)modes;}
X("xdata") u32 p_xdata(void){return (u32)xdata;}
X("pal") u32 p_pal(void){return (u32)pal;}
X("stage") u32 p_stage(void){return (u32)stage;}
X("stage_cap") u32 stage_cap(void){return STAGE_CAP;}
X("simd") u32 has_simd(void){
#ifdef __wasm_simd128__
 return 1;
#else
 return 0;
#endif
}

static inline u32 add(u32 a,u32 b){return (((a&0xff00ffu)+(b&0xff00ffu))&0xff00ffu)|((((a>>8)&0xff00ffu)+((b>>8)&0xff00ffu))&0xff00ffu)<<8;}
static inline u32 avg(u32 a,u32 b){return (((a^b)&0xfefefefeu)>>1)+(a&b);}
static inline i32 iabs(i32 v){return v<0?-v:v;}
static inline u32 sel(u32 L,u32 T,u32 TL){
 i32 d=0;
 d+=iabs((i32)(L>>24)-(i32)(TL>>24))-iabs((i32)(T>>24)-(i32)(TL>>24));
 d+=iabs((i32)((L>>16)&255)-(i32)((TL>>16)&255))-iabs((i32)((T>>16)&255)-(i32)((TL>>16)&255));
 d+=iabs((i32)((L>>8)&255)-(i32)((TL>>8)&255))-iabs((i32)((T>>8)&255)-(i32)((TL>>8)&255));
 d+=iabs((i32)(L&255)-(i32)(TL&255))-iabs((i32)(T&255)-(i32)(TL&255));
 return d<=0?T:L;}
static inline u32 c8(i32 v){return v<0?0:v>255?255:(u32)v;}
static inline u32 clampFull(u32 L,u32 T,u32 TL){
 return (c8((i32)(L>>24)+(i32)(T>>24)-(i32)(TL>>24))<<24)|(c8((i32)((L>>16)&255)+(i32)((T>>16)&255)-(i32)((TL>>16)&255))<<16)
  |(c8((i32)((L>>8)&255)+(i32)((T>>8)&255)-(i32)((TL>>8)&255))<<8)|c8((i32)(L&255)+(i32)(T&255)-(i32)(TL&255));}
static inline u32 ch(i32 a,i32 b){return c8(a+((a-b)/2));}   /* C division truncates toward zero like (x/2)|0 */
static inline u32 clampHalf(u32 A,u32 B){
 return (ch((i32)(A>>24),(i32)(B>>24))<<24)|(ch((i32)((A>>16)&255),(i32)((B>>16)&255))<<16)
  |(ch((i32)((A>>8)&255),(i32)((B>>8)&255))<<8)|ch((i32)(A&255),(i32)(B&255));}

/* Inverse predictor transform of one row, in place in rowc; rowp keeps the previous row (state lives here). */
X("pred_row") void pred_row(u32 y,u32 w,u32 bits){
 u32 *cur=curp,*prev=rowp;
 if(y==0){
  cur[0]=cur[0]+0xff000000u;
  for(u32 x=1;x<w;x++)cur[x]=add(cur[x],cur[x-1]);
  for(u32 x=0;x<w;x++)prev[x]=cur[x];
  return;}
 cur[0]=add(cur[0],prev[0]);prev[w]=cur[0];
 u32 bs=1u<<bits;
 for(u32 x0=1;x0<w;){
  u32 x1=((x0>>bits)+1)*bs;if(x1>w)x1=w;
  u32 mode=modes[x0>>bits];
  switch(mode){
   case 1:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],cur[x-1]);break;
   case 2:
#ifdef __wasm_simd128__
    {u32 x=x0;for(;x+4<=x1;x+=4)wasm_v128_store(cur+x,wasm_i8x16_add(wasm_v128_load(cur+x),wasm_v128_load(prev+x)));
     for(;x<x1;x++)cur[x]=add(cur[x],prev[x]);}
#else
    for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],prev[x]);
#endif
    break;
   case 3:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],prev[x+1]);break;
   case 4:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],prev[x-1]);break;
   case 5:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],avg(avg(cur[x-1],prev[x+1]),prev[x]));break;
   case 6:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],avg(cur[x-1],prev[x-1]));break;
   case 7:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],avg(cur[x-1],prev[x]));break;
   case 8:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],avg(prev[x-1],prev[x]));break;
   case 9:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],avg(prev[x],prev[x+1]));break;
   case 10:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],avg(avg(cur[x-1],prev[x-1]),avg(prev[x],prev[x+1])));break;
   case 11:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],sel(cur[x-1],prev[x],prev[x-1]));break;
   case 12:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],clampFull(cur[x-1],prev[x],prev[x-1]));break;
   case 13:for(u32 x=x0;x<x1;x++)cur[x]=add(cur[x],clampHalf(avg(cur[x-1],prev[x]),prev[x-1]));break;
   default:for(u32 x=x0;x<x1;x++)cur[x]=cur[x]+0xff000000u;}
  x0=x1;}
 for(u32 x=0;x<w;x++)prev[x]=cur[x];
}

/* Inverse cross-colour transform of one row in place; xdata holds the block row (ARGB sub-image pixels). */
X("cross_row") void cross_row(u32 w,u32 bits){
 u32 *cur=curp,bs=1u<<bits;
 for(u32 x0=0;x0<w;){
  u32 x1=((x0>>bits)+1)*bs;if(x1>w)x1=w;
  u32 m=xdata[x0>>bits];
  i32 g2r=(i32)(m<<24)>>24,g2b=(i32)(m<<16)>>24,r2b=(i32)(m<<8)>>24;
  for(u32 x=x0;x<x1;x++){
   u32 px=cur[x];i32 gs=(i32)(px<<16)>>24;u32 red=(px>>16)&0xff,blue=px&0xff;
   red=(red+((g2r*gs)>>5))&0xff;
   blue=(blue+((g2b*gs)>>5)+((r2b*((i32)(red<<24)>>24))>>5))&0xff;
   cur[x]=(px&0xff00ff00u)|(red<<16)|blue;}
  x0=x1;}
}

X("subgreen_row") void subgreen_row(u32 w){
 u32 *cur=curp;
 for(u32 x=0;x<w;x++){u32 p=cur[x],gr=(p>>8)&0xff;cur[x]=(p&0xff00ff00u)|((((p>>16)+gr)&0xff)<<16)|((p+gr)&0xff);}
}

/* Colour-indexing: current row (packed, xs wide) -> the other row buffer (w pixels), which then becomes the current row. */
X("pal_row") void pal_row(u32 w,u32 b){
 u32 *cur=curp,*out=othp;curp=out;othp=cur;
 if(b==0){for(u32 x=0;x<w;x++)out[x]=pal[(cur[x]>>8)&0xff];return;}
 u32 bpp=8u>>b,m=(1u<<bpp)-1,pm=(1u<<b)-1;
 for(u32 x=0;x<w;x++)out[x]=pal[((cur[x>>b]>>8)>>((x&pm)*bpp))&m];
}

/* Final ARGB -> RGBA bytes (or the green channel only) into the stage buffer at pixel slot `slot`. Reads the current row. */
X("emit") void emit(u32 w,u32 slot,u32 a8){
 const u32 *in=curp;
 if(a8){u8 *o=stage+slot*w;for(u32 x=0;x<w;x++)o[x]=(u8)(in[x]>>8);return;}
 u32 *o=(u32*)(stage+(u32)slot*w*4);
 u32 x=0;
#ifdef __wasm_simd128__
 for(;x+4<=w;x+=4){v128_t p=wasm_v128_load(in+x);
  v128_t g=wasm_v128_and(p,wasm_i32x4_splat((int)0xff00ff00u));
  v128_t r=wasm_v128_and(wasm_u32x4_shr(p,16),wasm_i32x4_splat(0xff));
  v128_t b=wasm_i32x4_shl(wasm_v128_and(p,wasm_i32x4_splat(0xff)),16);
  wasm_v128_store(o+x,wasm_v128_or(g,wasm_v128_or(r,b)));}
#endif
 for(;x<w;x++){u32 p=in[x];o[x]=(p&0xff00ff00u)|((p>>16)&0xff)|((p&0xff)<<16);}
}

/* ------------------------------------------------------------------ entropy-coded main image */
static u32 ring[RING_PIX] __attribute__((aligned(16)));    /* LZ77 window: 2^21 pixels, same as the JS decoder */
static u8  win[WIN_CAP+64] __attribute__((aligned(16)));   /* copy of a window of the compressed stream */
static u16 tpool[TPOOL];                                   /* Huffman tables: entry = bits<<12 | value, 5 per group */
static u32 goff[MAXG*5];
static u16 gm[4096+16];                                    /* entropy-image row (mapped group ids) */
static u32 ccache[2048+16];
static u32 st[16];
static u32 c_xs,c_npix,c_cbits,c_cache,c_mb,c_mw,c_ngt,c_wlen,c_gmy=0xffffffffu;
X("ring") u32 p_ring(void){return (u32)ring;}
X("win") u32 p_win(void){return (u32)win;}
X("win_cap") u32 get_win_cap(void){return WIN_CAP;}
X("tpool") u32 p_tpool(void){return (u32)tpool;}
X("tpool_cap") u32 get_tpool_cap(void){return TPOOL;}
X("goff") u32 p_goff(void){return (u32)goff;}
X("max_groups") u32 get_maxg(void){return MAXG;}
X("gm") u32 p_gm(void){return (u32)gm;}
X("cache") u32 p_cache(void){return (u32)ccache;}
X("st") u32 p_st(void){return (u32)st;}
X("margin") u32 get_margin(void){return MARGIN;}
X("setup") void setup(u32 xs,u32 npix,u32 cbits,u32 usecache,u32 mb,u32 mw,u32 ngt){
 c_xs=xs;c_npix=npix;c_cbits=cbits;c_cache=usecache;c_mb=mb;c_mw=mw;c_ngt=ngt;c_gmy=0xffffffffu;}
X("set_win") void set_win(u32 len){c_wlen=len;}
X("set_gmy") void set_gmy(u32 y){c_gmy=y;}

static const u8 CODE_TO_PLANE[120]={0x18,0x07,0x17,0x19,0x28,0x06,0x27,0x29,0x16,0x1a,0x26,0x2a,0x38,0x05,0x37,0x39,0x15,0x1b,0x36,0x3a,0x25,0x2b,0x48,0x04,0x47,0x49,0x14,0x1c,0x35,0x3b,0x46,0x4a,0x24,0x2c,0x58,0x45,0x4b,0x34,0x3c,0x03,0x57,0x59,0x13,0x1d,0x56,0x5a,0x23,0x2d,0x44,0x4c,0x55,0x5b,0x33,0x3d,0x68,0x02,0x67,0x69,0x12,0x1e,0x66,0x6a,0x22,0x2e,0x54,0x5c,0x43,0x4d,0x65,0x6b,0x32,0x3e,0x78,0x01,0x77,0x79,0x53,0x5d,0x11,0x1f,0x64,0x6c,0x42,0x4e,0x76,0x7a,0x21,0x2f,0x75,0x7b,0x31,0x3f,0x63,0x6d,0x52,0x5e,0x00,0x74,0x7c,0x41,0x4f,0x10,0x20,0x62,0x6e,0x30,0x73,0x7d,0x51,0x5f,0x40,0x72,0x7e,0x61,0x6f,0x50,0x71,0x7f,0x60,0x70};

#define FILL while(nb<=24){val|=(u32)win[bp++]<<nb;nb+=8;}
#define DEC(T,o) {FILL; u32 e_=T[val&255],n_=e_>>12; \
  if(n_>8){e_=T[(val&255)+(e_&0xfff)+((val>>8)&((1u<<(n_-8))-1))];n_=8+(e_>>12);} val>>=n_;nb-=n_;o=e_&0xfff;}
#define HASH(v) (((v)*0x1e35a7bdu)>>csh)

/* Decodes symbols until p>=target. Returns 0 done, 1 input window nearly used up, 2 need entropy-image row st[6],
   3 bad backward reference, 4 bad cache index. State goes back through st[]: val nb bp p cx cy gmRow. */
X("run") u32 run(u32 val,u32 nb,u32 bp,u32 p,u32 cx,u32 cy,u32 target){
 const u32 xs=c_xs,npix=c_npix,mb=c_mb,mw=c_mw,csh=32-c_cbits,bm=(1u<<mb)-1,wlen=c_wlen;
 const int multi=c_ngt>1,usec=c_cache;const u32 ncache=1u<<c_cbits;
 const u16 *tG=0,*tR=0,*tB=0,*tA=0,*tD=0;
 int dirty=1;u32 rc=0;
 while(p<target){
  if(bp+MARGIN>wlen){rc=1;break;}
  if(dirty||(multi&&(cx&bm)==0)){
   u32 g=0;
   if(multi){u32 r=cy>>mb;if(r!=c_gmy){st[6]=r;rc=2;break;}g=gm[cx>>mb];}
   const u32 *o=goff+g*5;tG=tpool+o[0];tR=tpool+o[1];tB=tpool+o[2];tA=tpool+o[3];tD=tpool+o[4];dirty=0;}
  u32 s;DEC(tG,s);
  if(s<256){
   u32 r,b,a;DEC(tR,r);DEC(tB,b);DEC(tA,a);
   u32 argb=(a<<24)|(r<<16)|(s<<8)|b;ring[p&RMASK]=argb;if(usec)ccache[HASH(argb)]=argb;
   p++;if(++cx>=xs){cx=0;cy++;}
  }else if(s<280){
   u32 pf=s-256,len;
   if(pf<4)len=pf+1;else{u32 ex=(pf-2)>>1;FILL;len=((2+(pf&1))<<ex)+(val&((1u<<ex)-1))+1;val>>=ex;nb-=ex;}
   DEC(tD,pf);u32 dc;
   if(pf<4)dc=pf+1;else{u32 ex=(pf-2)>>1;FILL;dc=((2+(pf&1))<<ex)+(val&((1u<<ex)-1))+1;val>>=ex;nb-=ex;}
   u32 dist;if(dc>120)dist=dc-120;else{u32 c=CODE_TO_PLANE[dc-1];dist=(c>>4)*xs+8-(c&15);if((i32)dist<1)dist=1;}
   if(p<dist||p+len>npix){rc=3;break;}
   if(usec){for(u32 i=0;i<len;i++){u32 v=ring[(p-dist)&RMASK];ring[p&RMASK]=v;ccache[HASH(v)]=v;p++;}}
   else{
    u32 d=p&RMASK,sidx=(p-dist)&RMASK;
    if(d+len<=RING_PIX&&sidx+len<=RING_PIX){
     if(dist>=len){__builtin_memcpy(ring+d,ring+sidx,len*4);}
     else for(u32 i=0;i<len;i++)ring[d+i]=ring[sidx+i];
     p+=len;
    }else{for(u32 i=0;i<len;i++){ring[p&RMASK]=ring[(p-dist)&RMASK];p++;}}
   }
   cx+=len;if(cx>=xs){u32 q=cx/xs;cx-=q*xs;cy+=q;}
   dirty=1;
  }else{
   if(!usec||s-280>=ncache){rc=4;break;}
   ring[p&RMASK]=ccache[s-280];p++;if(++cx>=xs){cx=0;cy++;}
  }
 }
 st[0]=val;st[1]=nb;st[2]=bp;st[3]=p;st[4]=cx;st[5]=cy;
 return rc;
}
