/* HMP raster WASM kernel (freestanding C, no libc). Built by build-raster-wasm.py into
   visual-viewers/hmp-raster-scalar.wasm and hmp-raster-simd.wasm (inlined by hmp-raster-wasm.js).
   Everything is bit-exact with the JavaScript decoders it accelerates (those stay as the automatic fallback).
   Fixed memory, no allocator: all buffers are static, so a worker never grows or detaches the heap. */
typedef unsigned char u8; typedef signed char i8; typedef unsigned short u16; typedef short i16;
typedef unsigned int u32; typedef int i32; typedef unsigned long long u64;
#define X(n) __attribute__((export_name(n)))
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

/* ------------------------------------------------------------------ memory map */
#define IN_CAP   ((1u<<20)+(1u<<17))
#define HIST     32768u
#define CHUNK    262144u
#define OUT_CAP  (HIST+CHUNK)
#define ROWCAP   (1u<<21)
#define SCR_CAP  (1u<<20)
static u8 in_buf[IN_CAP+16];
static u8 out_buf[OUT_CAP+512] __attribute__((aligned(16)));
static u8 row_a[ROWCAP+64] __attribute__((aligned(16)));
static u8 row_b[ROWCAP+64] __attribute__((aligned(16)));
static u8 scr_a[SCR_CAP+64] __attribute__((aligned(16)));   /* generic scratch in  */
static u8 scr_b[SCR_CAP+64] __attribute__((aligned(16)));   /* generic scratch out */
X("in_ptr") u32 in_ptr(void){return (u32)in_buf;}
X("out_ptr") u32 out_ptr(void){return (u32)out_buf;}
X("row_a") u32 row_a_ptr(void){return (u32)row_a;}
X("row_b") u32 row_b_ptr(void){return (u32)row_b;}
X("scr_a") u32 scr_a_ptr(void){return (u32)scr_a;}
X("scr_b") u32 scr_b_ptr(void){return (u32)scr_b;}
X("row_cap") u32 row_cap(void){return ROWCAP;}
X("scr_cap") u32 scr_cap(void){return SCR_CAP;}
X("in_cap") u32 in_cap(void){return IN_CAP-(1u<<17);}
X("simd") u32 has_simd(void){
#ifdef __wasm_simd128__
 return 1;
#else
 return 0;
#endif
}

static inline void mcopy(u8*d,const u8*s,u32 n){__builtin_memcpy(d,s,n);}
static inline void mmove(u8*d,const u8*s,u32 n){__builtin_memmove(d,s,n);}
static inline void mset(u8*d,int v,u32 n){__builtin_memset(d,v,n);}

/* ------------------------------------------------------------------ CRC-32 (slicing by 8) */
static u32 crct[8][256]; static int crc_ready;
static void crc_init(void){
 for(u32 i=0;i<256;i++){u32 c=i;for(int j=0;j<8;j++)c=(c&1)?0xedb88320u^(c>>1):c>>1;crct[0][i]=c;}
 for(u32 i=0;i<256;i++){u32 c=crct[0][i];for(int k=1;k<8;k++){c=crct[0][c&255]^(c>>8);crct[k][i]=c;}}
 crc_ready=1;
}
/* c: running register (already inverted as in the JS code: starts at 0xffffffff, final xor by the caller) */
X("crc32") u32 crc32(u32 c,const u8*p,u32 n){
 if(!crc_ready)crc_init();
 while(n&&((u32)p&7)){c=crct[0][(c^*p++)&255]^(c>>8);n--;}
 while(n>=8){
  u32 a=*(const u32*)p^c,b=*(const u32*)(p+4);
  c=crct[7][a&255]^crct[6][(a>>8)&255]^crct[5][(a>>16)&255]^crct[4][a>>24]^
    crct[3][b&255]^crct[2][(b>>8)&255]^crct[1][(b>>16)&255]^crct[0][b>>24];
  p+=8;n-=8;
 }
 while(n--)c=crct[0][(c^*p++)&255]^(c>>8);
 return c;
}

/* ------------------------------------------------------------------ resumable inflate (zlib wrapper or raw) */
/* Streaming: the caller feeds input pieces (inf_prepare / inf_commit) and pulls output windows (inf_run).
   Symbols are decoded atomically (<= 48 bits), so no sub-symbol state exists. Block headers are decoded
   from a snapshot and rolled back when the input ends inside them. */
enum{ST_ZLIB,ST_BLOCK,ST_STORED,ST_CODES,ST_DONE};
static int st,last,raw_mode;
static u64 bitbuf;static u32 bitcnt,ip,in_len,op,obase,slen,starved,final_in;
typedef struct{u16 fast[1024];u16 count[16];u16 sym[320];u32 maxlen;}Huff;
static Huff hl,hd;
static const u16 LB[29]={3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258};
static const u8 LE[29]={0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0};
static const u16 DB[30]={1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577};
static const u8 DE[30]={0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
static const u8 CLO[19]={16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};

static void huff_build(Huff*h,const u8*lens,u32 n){
 u16 offs[17];u32 i;
 for(i=0;i<16;i++)h->count[i]=0;
 for(i=0;i<n;i++)h->count[lens[i]]++;
 h->count[0]=0;
 offs[1]=0;for(i=1;i<16;i++)offs[i+1]=offs[i]+h->count[i];
 for(i=0;i<n;i++)if(lens[i])h->sym[offs[lens[i]]++]=(u16)i;
 /* fast table: canonical codes of length <=10, bit-reversed */
 for(i=0;i<1024;i++)h->fast[i]=0;
 u32 code=0,k=0;
 for(u32 l=1;l<=15;l++){
  for(u32 j=0;j<h->count[l];j++,k++,code++){
   if(l<=10){
    u32 r=0,c=code;for(u32 b=0;b<l;b++){r=(r<<1)|(c&1);c>>=1;}
    u16 e=(u16)((h->sym[k]<<4)|l);
    for(u32 f=r;f<1024;f+=(1u<<l))h->fast[f]=e;
   }
  }
  code<<=1;
 }
}
/* puff-style slow decode for codes longer than 10 bits; returns -1 corrupt. Needs >=15 bits in bitbuf (caller refills). */
static inline int huff_slow(const Huff*h,u32*lenOut){
 u32 code=0,first=0,index=0;u64 b=bitbuf;
 for(u32 len=1;len<16;len++){
  code|=(u32)(b&1);b>>=1;
  u32 c=h->count[len];
  if((i32)(code-c)<(i32)first){*lenOut=len;return h->sym[index+(code-first)];}
  index+=c;first+=c;first<<=1;code<<=1;
 }
 return -1;
}
static inline void refill(void){
 if(ip+8<=in_len){
  bitbuf|=(*(const u64*)(in_buf+ip))<<bitcnt;
  ip+=(63-bitcnt)>>3;bitcnt|=56;
 }else{
  while(bitcnt<=56&&ip<in_len){bitbuf|=(u64)in_buf[ip++]<<bitcnt;bitcnt+=8;}
 }
}
static u32 getbits(u32 n){
 while(bitcnt<n){if(ip>=in_len){starved=1;return 0;}bitbuf|=(u64)in_buf[ip++]<<bitcnt;bitcnt+=8;}
 u32 v=n?(u32)(bitbuf&((1ull<<n)-1)):0;bitbuf>>=n;bitcnt-=n;return v;
}
static int decode_len_sym(const Huff*h){ /* header symbols only (<=7 bit codes but be general) */
 for(;;){
  while(bitcnt<15&&ip<in_len){bitbuf|=(u64)in_buf[ip++]<<bitcnt;bitcnt+=8;}
  u16 e=h->fast[bitbuf&1023];
  if(e&&(e&15)<=bitcnt){bitbuf>>=(e&15);bitcnt-=(e&15);return e>>4;}
  if(bitcnt>=15){u32 l;int s=huff_slow(h,&l);if(s<0)return -2;bitbuf>>=l;bitcnt-=l;return s;}
  starved=1;return -1;
 }
}
X("inf_reset") void inf_reset(u32 raw){
 st=raw?ST_BLOCK:ST_ZLIB;raw_mode=(int)raw;last=0;bitbuf=0;bitcnt=0;ip=0;in_len=0;op=0;obase=0;slen=0;starved=0;final_in=0;
}
/* Moves unread input to the start of in_buf; returns its length. The caller writes new input right after it. */
X("inf_prepare") u32 inf_prepare(void){
 u32 left=in_len-ip;
 if(left)mmove(in_buf,in_buf+ip,left);
 ip=0;in_len=left;return left;
}
X("inf_commit") void inf_commit(u32 total){in_len=total;ip=0;}
X("inf_done") u32 inf_done(void){return st==ST_DONE;}
X("inf_base") u32 inf_base(void){return obase;}

#define SNAP u64 sb=bitbuf;u32 sc=bitcnt,si=ip;
#define ROLL {bitbuf=sb;bitcnt=sc;ip=si;}
/* returns 0 ok, 1 need input, -1 corrupt */
static int read_block_header(void){
 SNAP starved=0;
 u32 l=getbits(1),t=getbits(2);
 if(starved){ROLL return 1;}
 if(t==0){
  getbits(bitcnt&7);
  u32 n=getbits(16),nn=getbits(16);
  if(starved){ROLL return 1;}
  if((n^nn)!=0xffff)return -1;
  bitbuf&=bitcnt?((1ull<<bitcnt)-1):0; /* drop look-ahead bytes: stored data is read straight from the input */
  slen=n;last=(int)l;st=ST_STORED;return 0;
 }
 if(t==1){
  u8 lens[288];u32 i;
  for(i=0;i<144;i++)lens[i]=8;for(;i<256;i++)lens[i]=9;for(;i<280;i++)lens[i]=7;for(;i<288;i++)lens[i]=8;
  huff_build(&hl,lens,288);
  u8 dl[30];for(i=0;i<30;i++)dl[i]=5;huff_build(&hd,dl,30);
  last=(int)l;st=ST_CODES;return 0;
 }
 if(t!=2)return -1;
 u32 hlit=getbits(5)+257,hdist=getbits(5)+1,hclen=getbits(4)+4;
 u8 cl[19],lens[320];u32 i;
 for(i=0;i<19;i++)cl[i]=0;
 for(i=0;i<hclen;i++)cl[CLO[i]]=(u8)getbits(3);
 if(starved){ROLL return 1;}
 Huff lc;huff_build(&lc,cl,19);
 u32 total=hlit+hdist,sub=0;
 if(hlit>286||hdist>30)return -1;
 while(sub<total){
  int s=decode_len_sym(&lc);
  if(s==-2)return -1;
  if(s<0||starved){ROLL return 1;}
  /* decode_len_sym consumed bitcnt bits already */
  if(s<16){lens[sub++]=(u8)s;continue;}
  u32 nb=s==16?2:s==17?3:7;u32 rep=getbits(nb);
  if(starved){ROLL return 1;}
  rep+=(s==16)?3:(s==17)?3:11;
  u8 v=0;if(s==16){if(sub==0)return -1;v=lens[sub-1];}
  if(sub+rep>total)return -1;
  while(rep--)lens[sub++]=v;
 }
 huff_build(&hl,lens,hlit);huff_build(&hd,lens+hlit,hdist);
 last=(int)l;st=ST_CODES;return 0;
}
/* decode compressed symbols until EOB (return 0), out full or input starved (1), error (-1) */
static int run_codes(void){
 u8*out=out_buf;u32 o=op;
 for(;;){
  if(o>=OUT_CAP-300){op=o;return 1;}
  u64 sb=bitbuf;u32 sc=bitcnt,so=o,si=ip;u32 virt=0;
  refill();
  if(bitcnt<48){
   if(!final_in){op=o;return 2;}
   virt=48-bitcnt;bitcnt=48;
  }
  u16 e=hl.fast[bitbuf&1023];u32 len;int s;
  if(e){len=e&15;s=e>>4;}
  else{s=huff_slow(&hl,&len);if(s<0)return -1;}
  bitbuf>>=len;bitcnt-=len;
  if(s<256){
   out[o++]=(u8)s;
   if(virt&&bitcnt<virt){bitbuf=sb;bitcnt=sc;ip=si;o=so;op=o;return 3;}
   if(virt)bitcnt-=virt;
   continue;
  }
  if(s==256){
   if(virt&&bitcnt<virt){bitbuf=sb;bitcnt=sc;ip=si;o=so;op=o;return 3;}
   if(virt)bitcnt-=virt;
   op=o;return 0;
  }
  s-=257;if(s>=29)return -1;
  u32 mlen=LB[s]+(u32)(bitbuf&((1u<<LE[s])-1));bitbuf>>=LE[s];bitcnt-=LE[s];
  e=hd.fast[bitbuf&1023];
  if(e){len=e&15;s=e>>4;}
  else{s=huff_slow(&hd,&len);if(s<0)return -1;}
  bitbuf>>=len;bitcnt-=len;
  if(s>=30)return -1;
  u32 dist=DB[s]+(u32)(bitbuf&((1u<<DE[s])-1));bitbuf>>=DE[s];bitcnt-=DE[s];
  if(virt&&bitcnt<virt){bitbuf=sb;bitcnt=sc;ip=si;o=so;op=o;return 3;}
  if(virt)bitcnt-=virt;
  if(dist>o)return -1;
  const u8*src=out+o-dist;u8*d=out+o;o+=mlen;
  if(dist>=8){u32 k=0;do{__builtin_memcpy(d+k,src+k,8);k+=8;}while(k<mlen);}
  else if(dist==1){u8 v=*src;for(u32 k=0;k<mlen;k++)d[k]=v;}
  else{for(u32 k=0;k<mlen;k++)d[k]=src[k];}
 }
}
/* Decodes until the window is full, input runs out or the stream ends. Returns new bytes at out_buf[inf_base..], or -1 on corrupt data,
   -2 if the (final) input ends inside the stream. */
X("inf_run") i32 inf_run(u32 fin){
 final_in=fin;
 if(op>0){u32 keep=op<HIST?op:HIST;mmove(out_buf,out_buf+op-keep,keep);op=keep;}
 obase=op;
 for(;;){
  if(st==ST_DONE)break;
  if(op>=OUT_CAP-300)break;
  if(st==ST_ZLIB){
   if(in_len-ip<2&&bitcnt<16){ if(!fin) break; return -2; }
   starved=0;u32 h=getbits(16);if(starved){break;}
   if((h&15)!=8)return -1;
   st=ST_BLOCK;continue;
  }
  if(st==ST_BLOCK){
   int r=read_block_header();
   if(r<0)return -1;
   if(r==1){if(fin){if(op>obase)break;return -2;}break;}
   continue;
  }
  if(st==ST_STORED){
   while(slen>0&&op<OUT_CAP-300){
    if(bitcnt>=8){out_buf[op++]=(u8)(bitbuf&255);bitbuf>>=8;bitcnt-=8;slen--;}
    else if(ip<in_len){u32 m=in_len-ip;if(m>slen)m=slen;if(m>OUT_CAP-300-op)m=OUT_CAP-300-op;mcopy(out_buf+op,in_buf+ip,m);ip+=m;op+=m;slen-=m;}
    else break;
   }
   if(slen>0){ if(op>=OUT_CAP-300)break; if(fin){if(op>obase)break;return -2;} break;}
   st=last?ST_DONE:ST_BLOCK;continue;
  }
  if(st==ST_CODES){
   int r=run_codes();
   if(r<0)return -1;
   if(r==0){st=last?ST_DONE:ST_BLOCK;continue;}
   if(r==3){if(op>obase)break;return -2;}
   break;
  }
 }
 return (i32)(op-obase);
}

/* ------------------------------------------------------------------ PNG unfilter (in place; row/prev point at the row bytes) */
X("png_unfilter") i32 png_unfilter(u8*row,const u8*prev,u32 n,u32 bpp,u32 f){
 u32 i;
 switch(f){
 case 0:return 0;
 case 1:
  if(bpp==3){u8 a=0,b=0,c=0;for(i=0;i+3<=n;i+=3){a+=row[i];b+=row[i+1];c+=row[i+2];row[i]=a;row[i+1]=b;row[i+2]=c;}for(;i<n;i++){row[i]+=row[i-3];}}
  else if(bpp==4){
#ifdef __wasm_simd128__
   v128_t acc=wasm_i32x4_splat(0);
   for(i=0;i+4<=n;i+=4){
    v128_t v=wasm_v128_load32_zero(row+i);
    acc=wasm_i8x16_add(acc,v);
    *(u32*)(row+i)=(u32)wasm_i32x4_extract_lane(acc,0);
   }
   for(;i<n;i++)row[i]+=row[i-4];
#else
   for(i=0;i+4<=n;i+=4){if(i){row[i]+=row[i-4];row[i+1]+=row[i-3];row[i+2]+=row[i-2];row[i+3]+=row[i-1];}}
   for(;i<n;i++)row[i]+=row[i-4];
#endif
  }
  else for(i=bpp;i<n;i++)row[i]+=row[i-bpp];
  return 0;
 case 2:
  i=0;
#ifdef __wasm_simd128__
  for(;i+16<=n;i+=16)wasm_v128_store(row+i,wasm_i8x16_add(wasm_v128_load(row+i),wasm_v128_load(prev+i)));
#endif
  for(;i<n;i++)row[i]+=prev[i];
  return 0;
 case 3:
  for(i=0;i<bpp&&i<n;i++)row[i]+=prev[i]>>1;
  for(;i<n;i++)row[i]+=(u8)(((u32)row[i-bpp]+prev[i])>>1);
  return 0;
 case 4:
  for(i=0;i<bpp&&i<n;i++)row[i]+=prev[i];
  for(;i<n;i++){
   i32 a=row[i-bpp],b=prev[i],c=prev[i-bpp],p=a+b-c;
   i32 pa=p>a?p-a:a-p,pb=p>b?p-b:b-p,pc=p>c?p-c:c-p;
   row[i]+=(u8)(pa<=pb&&pa<=pc?a:pb<=pc?b:c);
  }
  return 0;
 }
 return -1;
}

/* ------------------------------------------------------------------ TIFF / PSD helpers */
/* Horizontal-difference predictor undo, in place, per row (TIFF predictor 2). bytes: 1, 2 or 4 per sample. Returns -1 when the layout is not a whole number of rows. */
X("tiff_predict") i32 tiff_predict(u8*d,u32 rowBytes,u32 total,u32 ch,u32 bytes,u32 le){
 if(!rowBytes||total%rowBytes||!ch||rowBytes%bytes)return -1;
 for(u32 r=0;r<total;r+=rowBytes){
  u8*row=d+r;u32 n=rowBytes/bytes;
  if(bytes==1){for(u32 i=ch;i<n;i++)row[i]+=row[i-ch];}
  else if(bytes==2){
   for(u32 i=ch;i<n;i++){
    if(le){u16 a=*(u16*)(row+i*2),b=*(u16*)(row+(i-ch)*2);*(u16*)(row+i*2)=(u16)(a+b);}
    else{u16 a=(u16)((row[i*2]<<8)|row[i*2+1]),b=(u16)((row[(i-ch)*2]<<8)|row[(i-ch)*2+1]);u16 s=(u16)(a+b);row[i*2]=(u8)(s>>8);row[i*2+1]=(u8)s;}
   }
  }else if(bytes==4){
   for(u32 i=ch;i<n;i++){
    u8*p=row+i*4,*q=row+(i-ch)*4;
    if(le){*(u32*)p=*(u32*)p+*(u32*)q;}
    else{u32 a=((u32)p[0]<<24)|((u32)p[1]<<16)|((u32)p[2]<<8)|p[3],b=((u32)q[0]<<24)|((u32)q[1]<<16)|((u32)q[2]<<8)|q[3];u32 s=a+b;p[0]=(u8)(s>>24);p[1]=(u8)(s>>16);p[2]=(u8)(s>>8);p[3]=(u8)s;}
   }
  }else return -1;
 }
 return 0;
}
/* PackBits. Returns the output length, or -1 when the input is truncated or the output would exceed cap. */
X("packbits") i32 packbits(const u8*in,u32 n,u8*out,u32 cap){
 u32 i=0,o=0;
 while(i<n){
  u32 code=in[i++];
  if(code==128)continue;
  if(code<128){u32 k=code+1;if(i+k>n||o+k>cap)return -1;mcopy(out+o,in+i,k);i+=k;o+=k;}
  else{u32 k=257-code;if(i>=n||o+k>cap)return -1;u8 v=in[i++];for(u32 j=0;j<k;j++)out[o+j]=v;o+=k;}
 }
 return (i32)o;
}
/* Box-filter helpers for the RGB8 strip viewer (bit-exact with the JS loops: same operation order in doubles). */
X("box_h") void box_h(const u8*raw,u32 cols,const i32*starts,const i32*ends,const double*lw,const double*rw,const double*cov,double*line){
 for(u32 i=0;i<cols*3;i++)line[i]=0;
 for(u32 i=0;i<cols;i++){
  if(cov[i]==0)continue;
  u32 lo=(u32)starts[i]*3,hi=(u32)ends[i]*3,j=i*3;
  if(lo==hi){double a=cov[i];line[j]=raw[lo]*a;line[j+1]=raw[lo+1]*a;line[j+2]=raw[lo+2]*a;continue;}
  double a=lw[i],b=rw[i];
  double r=raw[lo]*a+raw[hi]*b,g=raw[lo+1]*a+raw[hi+1]*b,bl=raw[lo+2]*a+raw[hi+2]*b;
  for(u32 k=lo+3;k<hi;k+=3){r+=raw[k];g+=raw[k+1];bl+=raw[k+2];}
  line[j]=r;line[j+1]=g;line[j+2]=bl;
 }
}
X("acc_row") void acc_row(double*sums,const double*line,double w,u32 n){for(u32 k=0;k<n;k++)sums[k]+=line[k]*w;}

/* ------------------------------------------------------------------ JPEG: sequential Huffman MCU decoder (bit-exact with createReader().run in raster-jpeg.js) */
typedef struct{i32 pos,len,eof,bitbuf,bitcnt,zf,bad,pad;}JState;
typedef struct{i32 h,v,bw,dct,act,pred,dc,ac;}JComp;
static JState js;static JComp jc[4];
static u8 jtbl[8][1536] __attribute__((aligned(8)));   /* look u16[512] | maxcode i32[18] | valptr i32[17] | mincode i32[17] | syms u8[256] */
static const u8 ZZ1[64]={0,0,7,15,8,1,2,9,16,23,31,24,17,10,3,4,11,18,25,32,39,47,40,33,26,19,12,5,6,13,20,27,34,41,48,55,56,49,42,35,28,21,14,22,29,36,43,50,57,58,51,44,37,30,38,45,52,59,60,53,46,54,61,62};
X("jr_state") u32 jr_state(void){return (u32)&js;}
X("jr_comps") u32 jr_comps(void){return (u32)jc;}
X("jr_tables") u32 jr_tables(void){return (u32)jtbl;}
#define JSAFE 32768
static inline void jfill(void){
 while(js.bitcnt<=24){
  if(js.pos<js.len){
   u32 b=in_buf[js.pos];
   if(b==255){
    u32 n=js.pos+1<js.len?in_buf[js.pos+1]:(js.eof?217u:0u);
    if(n==0){js.pos+=2;js.bitbuf=(i32)(((u32)js.bitbuf<<8)|255u);js.bitcnt+=8;continue;}
    js.bitbuf=(i32)((u32)js.bitbuf<<8);js.bitcnt+=8;js.zf++;continue;
   }
   js.pos++;js.bitbuf=(i32)(((u32)js.bitbuf<<8)|b);js.bitcnt+=8;
  }else{js.bitbuf=(i32)((u32)js.bitbuf<<8);js.bitcnt+=8;js.zf++;}
 }
}
static inline u32 jhuff(const u8*t){
 if(js.bitcnt<16)jfill();
 const u16*look=(const u16*)t;const i32*maxcode=(const i32*)(t+1024),*valptr=(const i32*)(t+1096),*mincode=(const i32*)(t+1164);const u8*syms=t+1232;
 u32 e=look[((u32)js.bitbuf>>((u32)(js.bitcnt-9)&31))&511];
 if(e){js.bitcnt-=(i32)(e>>8);return e&255;}
 u32 p=((u32)js.bitbuf>>((u32)(js.bitcnt-16)&31))&65535;
 for(i32 l=10;l<=16;l++){u32 c=p>>(16-l);if((i32)c<=maxcode[l]){js.bitcnt-=l;return syms[valptr[l]+(i32)c-mincode[l]];}}
 js.bitcnt-=16;js.bad++;return 0;
}
static inline i32 jrecv(u32 n){
 if(js.bitcnt<(i32)n)jfill();
 js.bitcnt-=(i32)n;
 return (i32)(((u32)js.bitbuf>>((u32)js.bitcnt&31))&((1u<<(n&31))-1));
}
static void jrestart(u32 nc){
 js.bitcnt=0;js.bitbuf=0;js.zf=0;
 i32 lim=js.len-1<js.pos+256?js.len-1:js.pos+256;
 for(i32 k=js.pos;k<lim;k++){
  if(in_buf[k]==255){u32 m=in_buf[k+1];if(m>=0xd0&&m<=0xd7){js.pos=k+2;break;}if(m!=0&&m!=255)break;}
 }
 for(u32 i=0;i<nc;i++)jc[i].pred=0;
}
/* Decodes MCUs u..n-1 of one scan row into the staged coefficient planes (dc i16[], ac i16[63 per block]). Returns the MCU reached. */
X("jr_run") i32 jr_run(u32 nc,i32 u,i32 n,i32 rowIdx,i32 upr,i32 ri){
 for(;u<n;u++){
  if(!js.eof&&js.len-js.pos<JSAFE)return u;
  i32 gi=rowIdx*upr+u;
  if(ri&&gi>0&&gi%ri==0)jrestart(nc);
  for(u32 ci=0;ci<nc;ci++){
   JComp*c=&jc[ci];
   const u8*dt=jtbl[c->dct],*at=jtbl[c->act];
   i16*dc=(i16*)c->dc,*ac=(i16*)c->ac;
   for(i32 vy=0;vy<c->v;vy++)for(i32 hx=0;hx<c->h;hx++){
    i32 b=vy*c->bw+u*c->h+hx;
    u32 t=jhuff(dt);i32 d=0;
    if(t){d=jrecv(t);if(d<(1<<(t-1)))d-=(1<<t)-1;}
    c->pred+=d;dc[b]=(i16)c->pred;
    i16*a=ac+(u32)b*63;
    for(i32 k=1;k<64;){
     u32 rs=jhuff(at),s=rs&15,r=rs>>4;
     if(s==0){if(r<15)break;k+=16;continue;}
     k+=(i32)r;if(k>63)break;
     i32 v=jrecv(s);if(v<(1<<(s-1)))v-=(1<<s)-1;
     a[ZZ1[k]]=(i16)v;k++;
    }
   }
  }
 }
 return u;
}
