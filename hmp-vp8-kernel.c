/* HMP VP8 (lossy WebP) WASM kernel (freestanding C, no libc). Built by build-vp8-wasm.py into
   visual-viewers/hmp-vp8-scalar.wasm and hmp-vp8-simd.wasm (inlined by hmp-vp8-wasm.js).
   Bit-exact with visual-viewers/raster-webp-vp8.js (which stays as the automatic JavaScript fallback): same bool decoder
   (24 bit loads, same premature-end rules), coefficient tokens, dequant, WHT/IDCT, all intra predictors, loop filters and the
   libwebp fancy upsampler + YUV->RGB. One macroblock row per call; the JS side keeps the macroblock-row architecture, the
   header parsing, the alpha plane and the OPFS row store. Token partitions are refilled through one import (js_rd).
   Fixed memory, no allocator: all buffers are static. */
typedef unsigned char u8; typedef signed char i8; typedef unsigned short u16; typedef short i16;
typedef unsigned int u32; typedef int i32; typedef unsigned long long u64;
#define X(n) __attribute__((export_name(n)))
#define IMP __attribute__((import_module("env"),import_name("rd")))
IMP extern u32 js_rd(double off,u32 len,u8*dst);

#define CH 262144u
#define BPS 32
#define Y_OFF (BPS+8)
#define U_OFF (Y_OFF+BPS*16+BPS)
#define V_OFF (U_OFF+16)
#define MAXMB 1024
static u8 pbuf[9][CH+16] __attribute__((aligned(16)));
typedef struct{u32 value;i32 range,bits,eof;u32 pos,len;u64 off,end;u8*buf;}BR;
static BR br[9];
static i32 cfg[256];
static u8 P[1056];
static u8 sY[32*16384+64] __attribute__((aligned(16))),sU[16*8192+64] __attribute__((aligned(16))),sV[16*8192+64] __attribute__((aligned(16)));
static u8 stage[(1u<<20)+64] __attribute__((aligned(16)));
static u8 arow[16384+64];
static u8 topY[16384+64],topU[8192+64],topV[8192+64],intraT[MAXMB*4],nzT[MAXMB*9],fSeg[MAXMB],fInn[MAXMB];
static u8 nzL[9],intraL[4],wb[BPS*27] __attribute__((aligned(16))),codeY[16],codeUV[8],imodes[16];
static i16 coeffs[384],dc16[16];
static i32 W_,H_,mbw,mbh,SY,SC,uvH;

X("p_ptr") u32 p_ptr(void){return (u32)P;}
X("cfg_ptr") u32 cfg_ptr(void){return (u32)cfg;}
X("buf_ptr") u32 buf_ptr(u32 i){return (u32)pbuf[i];}
X("arow_ptr") u32 arow_ptr(void){return (u32)arow;}
X("stage_ptr") u32 stage_ptr(void){return (u32)stage;}
X("simd") u32 has_simd(void){
#ifdef __wasm_simd128__
 return 1;
#else
 return 0;
#endif
}

/* ------------------------------------------------------------------ bool decoder (libwebp VP8BitReader, as the JS class BR) */
static void br_fill(BR*b){
 u32 rem=b->len-b->pos;
 if(rem>0)__builtin_memmove(b->buf,b->buf+b->pos,rem);
 b->pos=0;b->len=rem;
 u64 left=b->end-b->off;u32 n=left<(u64)(CH-rem)?(u32)left:CH-rem;
 if(n>0){u32 g=js_rd((double)b->off,n,b->buf+rem);b->off+=g;b->len+=g;}
}
static void br_load(BR*b){
 if(b->len-b->pos<3&&b->off<b->end)br_fill(b);
 if(b->len-b->pos>=3){const u8*p=b->buf+b->pos;b->value=(b->value<<24)|((u32)p[0]<<16)|((u32)p[1]<<8)|p[2];b->pos+=3;b->bits+=24;}
 else if(b->pos<b->len){b->value=b->buf[b->pos++]|(b->value<<8);b->bits+=8;}
 else if(!b->eof){b->value<<=8;b->bits+=8;b->eof=1;}
 else b->bits=0;
}
static inline i32 getbit(BR*b,u32 prob){
 i32 range=b->range;
 if(b->bits<0)br_load(b);
 i32 pos=b->bits;u32 split=((u32)range*prob)>>8;u32 value=b->value>>pos;i32 bit;
 if(value>split){range-=split;b->value-=(split+1)<<pos;bit=1;}else{range=split+1;bit=0;}
 i32 shift=7^(31-__builtin_clz(range));
 b->range=(range<<shift)-1;b->bits=pos-shift;return bit;
}
/* partition 0 continues the JS header reader: JS copies its unread window into buf 0 and hands over the state */
X("p0_set") void p0_set(u32 value,i32 range,i32 bits,i32 eof,u32 len,double off,double end){
 BR*b=&br[0];b->buf=pbuf[0];b->value=value;b->range=range;b->bits=bits;b->eof=eof;b->pos=0;b->len=len;b->off=(u64)off;b->end=(u64)end;
}
X("part_set") void part_set(u32 i,double off,double end){
 BR*b=&br[i];b->buf=pbuf[i];b->value=0;b->range=254;b->bits=-8;b->eof=0;b->pos=0;b->len=0;b->off=(u64)off;b->end=(u64)end<(u64)off?(u64)off:(u64)end;
 br_load(b);
}

static const u8 BANDS[17]={0,1,2,3,6,4,5,6,6,6,6,6,6,6,6,7,0};
static const u8 ZZ[16]={0,1,4,8,5,2,3,6,9,12,13,10,7,11,14,15};
static const u8 CAT3[3]={173,148,140},CAT4[4]={176,155,140,135},CAT5[5]={180,157,141,134,130},CAT6[11]={254,254,243,230,196,177,153,140,133,130,129};
static const i8 TREE4[18]={0,1,-1,2,-2,3,4,6,-3,5,-4,-5,-6,7,-7,8,-8,-9};
static const u8 BMP[900]={231,120,48,89,115,113,120,152,112,152,179,64,126,170,118,46,70,95,175,69,143,80,85,82,72,155,103,56,58,10,171,218,189,17,13,152,114,26,17,163,44,195,21,10,173,121,24,80,195,26,62,44,64,85,144,71,10,38,171,213,144,34,26,170,46,55,19,136,160,33,206,71,63,20,8,114,114,208,12,9,226,81,40,11,96,182,84,29,16,36,134,183,89,137,98,101,106,165,148,72,187,100,130,157,111,32,75,80,66,102,167,99,74,62,40,234,128,41,53,9,178,241,141,26,8,107,74,43,26,146,73,166,49,23,157,65,38,105,160,51,52,31,115,128,104,79,12,27,217,255,87,17,7,87,68,71,44,114,51,15,186,23,47,41,14,110,182,183,21,17,194,66,45,25,102,197,189,23,18,22,88,88,147,150,42,46,45,196,205,43,97,183,117,85,38,35,179,61,39,53,200,87,26,21,43,232,171,56,34,51,104,114,102,29,93,77,39,28,85,171,58,165,90,98,64,34,22,116,206,23,34,43,166,73,107,54,32,26,51,1,81,43,31,68,25,106,22,64,171,36,225,114,34,19,21,102,132,188,16,76,124,62,18,78,95,85,57,50,48,51,193,101,35,159,215,111,89,46,111,60,148,31,172,219,228,21,18,111,112,113,77,85,179,255,38,120,114,40,42,1,196,245,209,10,25,109,88,43,29,140,166,213,37,43,154,61,63,30,155,67,45,68,1,209,100,80,8,43,154,1,51,26,71,142,78,78,16,255,128,34,197,171,41,40,5,102,211,183,4,1,221,51,50,17,168,209,192,23,25,82,138,31,36,171,27,166,38,44,229,67,87,58,169,82,115,26,59,179,63,59,90,180,59,166,93,73,154,40,40,21,116,143,209,34,39,175,47,15,16,183,34,223,49,45,183,46,17,33,183,6,98,15,32,183,57,46,22,24,128,1,54,17,37,65,32,73,115,28,128,23,128,205,40,3,9,115,51,192,18,6,223,87,37,9,115,59,77,64,21,47,104,55,44,218,9,54,53,130,226,64,90,70,205,40,41,23,26,57,54,57,112,184,5,41,38,166,213,30,34,26,133,152,116,10,32,134,39,19,53,221,26,114,32,73,255,31,9,65,234,2,15,1,118,73,75,32,12,51,192,255,160,43,51,88,31,35,67,102,85,55,186,85,56,21,23,111,59,205,45,37,192,55,38,70,124,73,102,1,34,98,125,98,42,88,104,85,117,175,82,95,84,53,89,128,100,113,101,45,75,79,123,47,51,128,81,171,1,57,17,5,71,102,57,53,41,49,38,33,13,121,57,73,26,1,85,41,10,67,138,77,110,90,47,114,115,21,2,10,102,255,166,23,6,101,29,16,10,85,128,101,196,26,57,18,10,102,102,213,34,20,43,117,20,15,36,163,128,68,1,26,102,61,71,37,34,53,31,243,192,69,60,71,38,73,119,28,222,37,68,45,128,34,1,47,11,245,171,62,17,19,70,146,85,55,62,70,37,43,37,154,100,163,85,160,1,63,9,92,136,28,64,32,201,85,75,15,9,9,64,255,184,119,16,86,6,28,5,64,255,25,248,1,56,8,17,132,137,255,55,116,128,58,15,20,82,135,57,26,121,40,164,50,31,137,154,133,25,35,218,51,103,44,131,131,123,31,6,158,86,40,64,135,148,224,45,183,128,22,26,17,131,240,154,14,1,209,45,16,21,91,64,222,7,1,197,56,21,39,155,60,138,23,102,213,83,12,13,54,192,255,68,47,28,85,26,85,85,128,128,32,146,171,18,11,7,63,144,171,4,4,246,35,27,10,146,174,171,12,26,128,190,80,35,99,180,80,126,54,45,85,126,47,87,176,51,41,20,32,101,75,128,139,118,146,116,128,85,56,41,15,176,236,85,37,9,62,71,30,17,119,118,255,17,18,138,101,38,60,138,55,70,43,26,142,146,36,19,30,171,255,97,27,20,138,45,61,62,219,1,81,188,64,32,41,20,117,151,142,20,21,163,112,19,12,61,195,128,48,4,24};

/* hot path: the reader state lives in locals (registers); synced with the struct only around a refill */
#define GB(p) ({i32 _bit;if(bits<0){b->value=value;b->bits=bits;br_load(b);value=b->value;bits=b->bits;}\
 u32 _split=((u32)range*(u32)(p))>>8;u32 _v=value>>bits;\
 if(_v>_split){range-=_split;value-=(_split+1)<<bits;_bit=1;}else{range=_split+1;_bit=0;}\
 i32 _sh=7^(31-__builtin_clz(range));range=(range<<_sh)-1;bits-=_sh;_bit;})
static int get_coeffs(BR*b,int t,int ctx,int dq0,int dq1,int n,i16*out){
 u32 value=b->value;i32 range=b->range,bits=b->bits;
 int pi=((t*8+BANDS[n])*3+ctx)*11;
 for(;n<16;++n){
  if(!GB(P[pi])){b->value=value;b->range=range;b->bits=bits;return n;}
  while(!GB(P[pi+1])){pi=(t*8+BANDS[++n])*33;if(n==16){b->value=value;b->range=range;b->bits=bits;return 16;}}
  int nb=(t*8+BANDS[n+1])*33,v;
  if(!GB(P[pi+2])){v=1;pi=nb+11;}
  else{
   if(!GB(P[pi+3])){if(!GB(P[pi+4]))v=2;else v=3+GB(P[pi+5]);}
   else if(!GB(P[pi+6])){if(!GB(P[pi+7]))v=5+GB(159);else{v=7+2*GB(165);v+=GB(145);}}
   else{int bit1=GB(P[pi+8]),bit0=GB(P[pi+9+bit1]),cat=2*bit1+bit0;
    const u8*tb=cat==0?CAT3:cat==1?CAT4:cat==2?CAT5:CAT6;int len=cat==3?11:cat+3;
    v=0;for(int i=0;i<len;i++)v+=v+GB(tb[i]);v+=3+(8<<cat);}
   pi=nb+22;}
  out[ZZ[n]]=(i16)(GB(128)?-v*(n>0?dq1:dq0):v*(n>0?dq1:dq0));}
 b->value=value;b->range=range;b->bits=bits;
 return 16;
}

/* ------------------------------------------------------------------ inverse transforms */
#define MUL(a,b) ((i32)((u32)(a)*(u32)(b)))
static inline u8 clp(int v){return v<0?0:v>255?255:v;}
static void tfull(const i16*c,u8*d){
 i32 tmp[16];int t=0;
 for(int i=0;i<4;i++){int i0=c[i],i4=c[4+i],i8=c[8+i],i12=c[12+i];
  int a=i0+i8,b=i0-i8,cc=(MUL(i4,35468)>>16)-((MUL(i12,20091)>>16)+i12),dd=((MUL(i4,20091)>>16)+i4)+(MUL(i12,35468)>>16);
  tmp[t]=a+dd;tmp[t+1]=b+cc;tmp[t+2]=b-cc;tmp[t+3]=a-dd;t+=4;}
 for(int i=0;i<4;i++){int dc=tmp[i]+4,t4=tmp[4+i],t8=tmp[8+i],t12=tmp[12+i];
  int a=dc+t8,b=dc-t8,cc=(MUL(t4,35468)>>16)-((MUL(t12,20091)>>16)+t12),dd=((MUL(t4,20091)>>16)+t4)+(MUL(t12,35468)>>16);
  u8*o=d+i*BPS;
  o[0]=clp(o[0]+((a+dd)>>3));o[1]=clp(o[1]+((b+cc)>>3));o[2]=clp(o[2]+((b-cc)>>3));o[3]=clp(o[3]+((a-dd)>>3));}
}
static void tdc(int dcv,u8*d){int dc=(dcv+4)>>3;for(int j=0;j<4;j++){u8*o=d+j*BPS;for(int i=0;i<4;i++)o[i]=clp(o[i]+dc);}}
static void wht(const i16*in,i16*out){
 i32 w[16];
 for(int i=0;i<4;i++){int a0=in[i]+in[12+i],a1=in[4+i]+in[8+i],a2=in[4+i]-in[8+i],a3=in[i]-in[12+i];
  w[i]=a0+a1;w[8+i]=a0-a1;w[4+i]=a3+a2;w[12+i]=a3-a2;}
 for(int i=0;i<4;i++){int dc=w[i*4]+3,a0=dc+w[3+i*4],a1=w[1+i*4]+w[2+i*4],a2=w[1+i*4]-w[2+i*4],a3=dc-w[3+i*4];
  int o=i*64;out[o]=(i16)((a0+a1)>>3);out[o+16]=(i16)((a3+a2)>>3);out[o+32]=(i16)((a0-a1)>>3);out[o+48]=(i16)((a3-a2)>>3);}
}

/* ------------------------------------------------------------------ intra predictors (on wb) */
#define A3(a,b,c) (((a)+2*(b)+(c)+2)>>2)
#define A2(a,b) (((a)+(b)+1)>>1)
static void tm_pred(int d,int sz){int tl=wb[d-BPS-1];for(int y=0;y<sz;y++){int l=wb[d+y*BPS-1]-tl;u8*o=wb+d+y*BPS;for(int x=0;x<sz;x++)o[x]=clp(wb[d-BPS+x]+l);}}
static void ve_pred(int d,int sz){for(int y=0;y<sz;y++)__builtin_memcpy(wb+d+y*BPS,wb+d-BPS,sz);}
static void he_pred(int d,int sz){for(int y=0;y<sz;y++){int l=wb[d+y*BPS-1];__builtin_memset(wb+d+y*BPS,l,sz);}}
static void fill_blk(int d,int sz,int v){for(int y=0;y<sz;y++)__builtin_memset(wb+d+y*BPS,v,sz);}
static void dc_pred(int d,int sz,int mx,int my){
 int sh=sz==16?4:3,s=0,v;
 if(mx>0&&my>0){for(int i=0;i<sz;i++)s+=wb[d-BPS+i]+wb[d+i*BPS-1];v=(s+sz)>>(sh+1);}
 else if(mx>0){for(int i=0;i<sz;i++)s+=wb[d+i*BPS-1];v=(s+(sz>>1))>>sh;}
 else if(my>0){for(int i=0;i<sz;i++)s+=wb[d-BPS+i];v=(s+(sz>>1))>>sh;}
 else v=128;
 fill_blk(d,sz,v);
}
static void pred4(int m,int d){
 u8*w=wb;
 int A=w[d-BPS],B=w[d-BPS+1],C=w[d-BPS+2],D=w[d-BPS+3],E=w[d-BPS+4],F=w[d-BPS+5],G=w[d-BPS+6],Hh=w[d-BPS+7];
 int Xx=w[d-BPS-1],I=w[d-1],J=w[d-1+BPS],K=w[d-1+2*BPS],L=w[d-1+3*BPS];
#define S(x,y,v) (w[d+(x)+(y)*BPS]=(u8)(v))
 switch(m){
  case 0:{int dc=4;for(int i=0;i<4;i++)dc+=w[d-BPS+i]+w[d-1+i*BPS];fill_blk(d,4,dc>>3);break;}
  case 1:tm_pred(d,4);break;
  case 2:{int v0=A3(Xx,A,B),v1=A3(A,B,C),v2=A3(B,C,D),v3=A3(C,D,E);for(int y=0;y<4;y++){w[d+y*BPS]=v0;w[d+y*BPS+1]=v1;w[d+y*BPS+2]=v2;w[d+y*BPS+3]=v3;}break;}
  case 3:{int r[4]={A3(Xx,I,J),A3(I,J,K),A3(J,K,L),A3(K,L,L)};for(int y=0;y<4;y++)__builtin_memset(w+d+y*BPS,r[y],4);break;}
  case 4:S(0,3,A3(J,K,L));S(1,3,A3(I,J,K));S(0,2,w[d+1+3*BPS]);{int v=A3(Xx,I,J);S(2,3,v);S(1,2,v);S(0,1,v);}
   {int v=A3(A,Xx,I);S(3,3,v);S(2,2,v);S(1,1,v);S(0,0,v);}{int v=A3(B,A,Xx);S(3,2,v);S(2,1,v);S(1,0,v);}{int v=A3(C,B,A);S(3,1,v);S(2,0,v);}S(3,0,A3(D,C,B));break;
  case 5:{int v=A2(Xx,A);S(0,0,v);S(1,2,v);v=A2(A,B);S(1,0,v);S(2,2,v);v=A2(B,C);S(2,0,v);S(3,2,v);S(3,0,A2(C,D));
   S(0,3,A3(K,J,I));S(0,2,A3(J,I,Xx));v=A3(I,Xx,A);S(0,1,v);S(1,3,v);v=A3(Xx,A,B);S(1,1,v);S(2,3,v);v=A3(A,B,C);S(2,1,v);S(3,3,v);S(3,1,A3(B,C,D));break;}
  case 6:S(0,0,A3(A,B,C));{int v=A3(B,C,D);S(1,0,v);S(0,1,v);v=A3(C,D,E);S(2,0,v);S(1,1,v);S(0,2,v);v=A3(D,E,F);S(3,0,v);S(2,1,v);S(1,2,v);S(0,3,v);
   v=A3(E,F,G);S(3,1,v);S(2,2,v);S(1,3,v);v=A3(F,G,Hh);S(3,2,v);S(2,3,v);S(3,3,A3(G,Hh,Hh));}break;
  case 7:S(0,0,A2(A,B));{int v=A2(B,C);S(1,0,v);S(0,2,v);v=A2(C,D);S(2,0,v);S(1,2,v);v=A2(D,E);S(3,0,v);S(2,2,v);
   S(0,1,A3(A,B,C));v=A3(B,C,D);S(1,1,v);S(0,3,v);v=A3(C,D,E);S(2,1,v);S(1,3,v);v=A3(D,E,F);S(3,1,v);S(2,3,v);S(3,2,A3(E,F,G));S(3,3,A3(F,G,Hh));}break;
  case 8:{int v=A2(I,Xx);S(0,0,v);S(2,1,v);v=A2(J,I);S(0,1,v);S(2,2,v);v=A2(K,J);S(0,2,v);S(2,3,v);S(0,3,A2(L,K));
   S(3,0,A3(A,B,C));S(2,0,A3(Xx,A,B));v=A3(I,Xx,A);S(1,0,v);S(3,1,v);v=A3(J,I,Xx);S(1,1,v);S(3,2,v);v=A3(K,J,I);S(1,2,v);S(3,3,v);S(1,3,A3(L,K,J));}break;
  default:S(0,0,A2(I,J));{int v=A2(J,K);S(2,0,v);S(0,1,v);v=A2(K,L);S(2,1,v);S(0,2,v);S(1,0,A3(I,J,K));v=A3(J,K,L);S(3,0,v);S(1,1,v);v=A3(K,L,L);S(3,1,v);S(1,2,v);
   S(3,2,L);S(2,2,L);S(0,3,L);S(1,3,L);S(2,3,L);S(3,3,L);}
 }
#undef S
}

/* ------------------------------------------------------------------ loop filters (libwebp dec.c) */
static inline int sc1(int v){return v<-128?-128:v>127?127:v;}
static inline int sc2(int v){return v<-16?-16:v>15?15:v;}
static inline int iab(int v){return v<0?-v:v;}
static inline void df2(u8*a,int p,int s){int p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s];int x=3*(q0-p0)+sc1(p1-q1);
 a[p-s]=clp(p0+sc2((x+3)>>3));a[p]=clp(q0-sc2((x+4)>>3));}
static inline void df4(u8*a,int p,int s){int p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s];int x=3*(q0-p0);
 int a1=sc2((x+4)>>3),a2=sc2((x+3)>>3),a3=(a1+1)>>1;
 a[p-2*s]=clp(p1+a3);a[p-s]=clp(p0+a2);a[p]=clp(q0-a1);a[p+s]=clp(q1-a3);}
static inline void df6(u8*a,int p,int s){int p2=a[p-3*s],p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s],q2=a[p+2*s];
 int x=sc1(3*(q0-p0)+sc1(p1-q1)),a1=(27*x+63)>>7,a2=(18*x+63)>>7,a3=(9*x+63)>>7;
 a[p-3*s]=clp(p2+a3);a[p-2*s]=clp(p1+a2);a[p-s]=clp(p0+a1);a[p]=clp(q0-a1);a[p+s]=clp(q1-a2);a[p+2*s]=clp(q2-a3);}
static inline int needs(const u8*a,int p,int s,int t){int p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s];return 4*iab(p0-q0)+iab(p1-q1)<=t;}
static inline int needs2(const u8*a,int p,int s,int t,int it){
 if(4*iab(a[p-s]-a[p])+iab(a[p-2*s]-a[p+s])>t)return 0;
 int p3=a[p-4*s],p2=a[p-3*s],p1=a[p-2*s],p0=a[p-s],q0=a[p],q1=a[p+s],q2=a[p+2*s],q3=a[p+3*s];
 return iab(p3-p2)<=it&&iab(p2-p1)<=it&&iab(p1-p0)<=it&&iab(q3-q2)<=it&&iab(q2-q1)<=it&&iab(q1-q0)<=it;}
static inline int hev(const u8*a,int p,int s,int th){return iab(a[p-2*s]-a[p-s])>th||iab(a[p+s]-a[p])>th;}
static void simple(u8*a,int p,int hs,int vs,int thresh,int n){int t2=2*thresh+1;for(int i=0;i<n;i++,p+=vs)if(needs(a,p,hs,t2))df2(a,p,hs);}
static void loop26(u8*a,int p,int hs,int vs,int n,int thresh,int it,int ht){int t2=2*thresh+1;for(int i=0;i<n;i++,p+=vs)if(needs2(a,p,hs,t2,it)){if(hev(a,p,hs,ht))df2(a,p,hs);else df6(a,p,hs);}}
static void loop24(u8*a,int p,int hs,int vs,int n,int thresh,int it,int ht){int t2=2*thresh+1;for(int i=0;i<n;i++,p+=vs)if(needs2(a,p,hs,t2,it)){if(hev(a,p,hs,ht))df2(a,p,hs);else df4(a,p,hs);}}

/* ------------------------------------------------------------------ session */
X("begin") void begin(void){
 W_=cfg[0];H_=cfg[1];mbw=(W_+15)>>4;mbh=(H_+15)>>4;SY=mbw*16;SC=mbw*8;uvH=(H_+1)>>1;
 __builtin_memset(sY,0,sizeof sY);__builtin_memset(sU,0,sizeof sU);__builtin_memset(sV,0,sizeof sV);
 __builtin_memset(topY,0,sizeof topY);__builtin_memset(topU,0,sizeof topU);__builtin_memset(topV,0,sizeof topV);
 __builtin_memset(intraT,0,sizeof intraT);__builtin_memset(nzT,0,sizeof nzT);__builtin_memset(wb,0,sizeof wb);
}
#define DQ(seg,k) cfg[16+(seg)*8+(k)]
#define FS(i,k) cfg[64+(i)*4+(k)]

/* returns 0 ok, 1 = premature end of a partition (libwebp: truncated data) */
X("row") int row(int y){
 BR*p0=&br[0],*tb=&br[1+(y&cfg[9])];
 int updMap=cfg[2],useSkip=cfg[6],skipP=cfg[7],ftype=cfg[8];
 __builtin_memset(nzL,0,9);__builtin_memset(intraL,0,4);
 for(int j=0;j<16;j++)wb[Y_OFF+j*BPS-1]=129;
 for(int j=0;j<8;j++){wb[U_OFF+j*BPS-1]=129;wb[V_OFF+j*BPS-1]=129;}
 if(y>0){wb[Y_OFF-1-BPS]=wb[U_OFF-1-BPS]=wb[V_OFF-1-BPS]=129;}
 else{__builtin_memset(wb+Y_OFF-BPS-1,127,21);__builtin_memset(wb+U_OFF-BPS-1,127,9);__builtin_memset(wb+V_OFF-BPS-1,127,9);}
 for(int x=0;x<mbw;x++){
  int seg=0;
  if(updMap)seg=!getbit(p0,cfg[3])?getbit(p0,cfg[4]):getbit(p0,cfg[5])+2;
  int skipF=useSkip?getbit(p0,skipP):0;
  int i4=!getbit(p0,145),ymode=0;
  if(!i4){ymode=getbit(p0,156)?(getbit(p0,128)?1:3):(getbit(p0,163)?2:0);for(int k=0;k<4;k++){intraT[x*4+k]=ymode;intraL[k]=ymode;}}
  else{for(int j=0;j<4;j++){int ym=intraL[j];for(int k=0;k<4;k++){int pb=(intraT[x*4+k]*10+ym)*9;
     int i=TREE4[getbit(p0,BMP[pb])];while(i>0)i=TREE4[2*i+getbit(p0,BMP[pb+i])];ym=-i;intraT[x*4+k]=ym;imodes[j*4+k]=ym;}intraL[j]=ym;}}
  int uvm=!getbit(p0,142)?0:!getbit(p0,114)?2:getbit(p0,183)?1:3;
  int skip=skipF,nzAny=0;
  __builtin_memset(codeY,0,16);__builtin_memset(codeUV,0,8);
  if(skip){__builtin_memset(nzT+x*9,0,8);__builtin_memset(nzL,0,8);if(!i4){nzT[x*9+8]=0;nzL[8]=0;}}
  else{
   int y1d=DQ(seg,0),y1a=DQ(seg,1),y2d=DQ(seg,2),y2a=DQ(seg,3),uvd=DQ(seg,4),uva=DQ(seg,5);
   __builtin_memset(coeffs,0,sizeof coeffs);int first,t;const int nb=x*9;
   if(!i4){__builtin_memset(dc16,0,sizeof dc16);int ctx=nzT[nb+8]+nzL[8];int nz=get_coeffs(tb,1,ctx,y2d,y2a,0,dc16);
    nzT[nb+8]=nzL[8]=nz>0?1:0;
    if(nz>1)wht(dc16,coeffs);else{int d0=(dc16[0]+3)>>3;for(int i=0;i<256;i+=16)coeffs[i]=(i16)d0;}
    first=1;t=0;}else{first=0;t=3;}
   for(int by=0;by<4;by++){int l=nzL[by];for(int bx=0;bx<4;bx++){int n=by*4+bx,ctx=l+nzT[nb+bx];
     int nz=get_coeffs(tb,t,ctx,y1d,y1a,first,coeffs+n*16);l=nz>first?1:0;nzT[nb+bx]=l;
     int code=nz>3?3:nz>1?2:(coeffs[n*16]!=0?1:0);codeY[n]=code;if(code)nzAny=1;}nzL[by]=l;}
   for(int ch=0;ch<2;ch++){for(int by=0;by<2;by++){int l=nzL[4+ch*2+by];for(int bx=0;bx<2;bx++){int n=ch*4+by*2+bx,ctx=l+nzT[nb+4+ch*2+bx];
      int nz=get_coeffs(tb,2,ctx,uvd,uva,0,coeffs+256+n*16);l=nz>0?1:0;nzT[nb+4+ch*2+bx]=l;
      int code=nz>3?3:nz>1?2:(coeffs[256+n*16]!=0?1:0);codeUV[n]=code;if(code)nzAny=1;}nzL[4+ch*2+by]=l;}}
   skip=nzAny?0:1;}
  fSeg[x]=seg*2+(i4?1:0);fInn[x]=FS(fSeg[x],3)|(skip?0:1);
  if(x>0){for(int j=-1;j<16;j++){u8*a=wb+Y_OFF+j*BPS;a[-4]=a[12];a[-3]=a[13];a[-2]=a[14];a[-1]=a[15];}
   for(int j=-1;j<8;j++){u8*a=wb+U_OFF+j*BPS,*b=wb+V_OFF+j*BPS;for(int k=0;k<4;k++){a[-4+k]=a[4+k];b[-4+k]=b[4+k];}}}
  if(y>0){__builtin_memcpy(wb+Y_OFF-BPS,topY+x*16,16);__builtin_memcpy(wb+U_OFF-BPS,topU+x*8,8);__builtin_memcpy(wb+V_OFF-BPS,topV+x*8,8);}
  if(i4){
   int tr=Y_OFF-BPS+16;
   if(y>0){if(x>=mbw-1){__builtin_memset(wb+tr,topY[x*16+15],4);}else __builtin_memcpy(wb+tr,topY+x*16+16,4);}
   for(int r=1;r<4;r++)__builtin_memcpy(wb+tr+r*4*BPS,wb+tr,4);
   for(int n=0;n<16;n++){int d=Y_OFF+(n&3)*4+(n>>2)*4*BPS;pred4(imodes[n],d);int c=codeY[n];
    if(c>1)tfull(coeffs+n*16,wb+d);else if(c)tdc(coeffs[n*16],wb+d);}
  }else{
   int d=Y_OFF;
   switch(ymode){case 0:dc_pred(d,16,x,y);break;case 1:tm_pred(d,16);break;case 2:ve_pred(d,16);break;default:he_pred(d,16);}
   if(nzAny)for(int n=0;n<16;n++){int c=codeY[n],dd=Y_OFF+(n&3)*4+(n>>2)*4*BPS;if(c>1)tfull(coeffs+n*16,wb+dd);else if(c)tdc(coeffs[n*16],wb+dd);}
  }
  for(int pl=0;pl<2;pl++){int d=pl?V_OFF:U_OFF;
   switch(uvm){case 0:dc_pred(d,8,x,y);break;case 1:tm_pred(d,8);break;case 2:ve_pred(d,8);break;default:he_pred(d,8);}
   if(nzAny)for(int n=0;n<4;n++){int c=codeUV[pl*4+n],dd=d+(n&1)*4+(n>>1)*4*BPS,co=256+(pl*4+n)*16;if(c>1)tfull(coeffs+co,wb+dd);else if(c)tdc(coeffs[co],wb+dd);}}
  if(y<mbh-1){__builtin_memcpy(topY+x*16,wb+Y_OFF+15*BPS,16);__builtin_memcpy(topU+x*8,wb+U_OFF+7*BPS,8);__builtin_memcpy(topV+x*8,wb+V_OFF+7*BPS,8);}
  for(int j=0;j<16;j++)__builtin_memcpy(sY+(16+j)*SY+x*16,wb+Y_OFF+j*BPS,16);
  for(int j=0;j<8;j++){__builtin_memcpy(sU+(8+j)*SC+x*8,wb+U_OFF+j*BPS,8);__builtin_memcpy(sV+(8+j)*SC+x*8,wb+V_OFF+j*BPS,8);}
 }
 if(tb->eof||p0->eof)return 1;
 if(ftype>0)for(int x=0;x<mbw;x++){
  int fi=fSeg[x],il=FS(fi,0),limit=FS(fi,1),hv=FS(fi,2);if(limit==0)continue;
  int inner=fInn[x],yd=16*SY+x*16;
  if(ftype==1){
   if(x>0)simple(sY,yd,1,SY,limit+4,16);
   if(inner)for(int k=4;k<16;k+=4)simple(sY,yd+k,1,SY,limit,16);
   if(y>0)simple(sY,yd,SY,1,limit+4,16);
   if(inner)for(int k=4;k<16;k+=4)simple(sY,yd+k*SY,SY,1,limit,16);
  }else{
   int ud=8*SC+x*8;
   if(x>0){loop26(sY,yd,1,SY,16,limit+4,il,hv);loop26(sU,ud,1,SC,8,limit+4,il,hv);loop26(sV,ud,1,SC,8,limit+4,il,hv);}
   if(inner){for(int k=4;k<16;k+=4)loop24(sY,yd+k,1,SY,16,limit,il,hv);loop24(sU,ud+4,1,SC,8,limit,il,hv);loop24(sV,ud+4,1,SC,8,limit,il,hv);}
   if(y>0){loop26(sY,yd,SY,1,16,limit+4,il,hv);loop26(sU,ud,SC,1,8,limit+4,il,hv);loop26(sV,ud,SC,1,8,limit+4,il,hv);}
   if(inner){for(int k=4;k<16;k+=4)loop24(sY,yd+k*SY,SY,1,16,limit,il,hv);loop24(sU,ud+4*SC,SC,1,8,limit,il,hv);loop24(sV,ud+4*SC,SC,1,8,limit,il,hv);}
  }}
 return 0;
}

static inline int clip8(int v){return (v&~16383)==0?v>>6:v<0?0:255;}
static inline void put_px(u8*o,int ty,int u,int v,int a){
 o[0]=clip8(ty+((v*26149)>>8)-14234);o[1]=clip8(ty-((u*6419)>>8)-((v*13320)>>8)+8708);o[2]=clip8(ty+((u*33050)>>8)-17685);o[3]=a;}
/* converts picture row r (strip of MB row y) to RGBA into stage slot srow; alpha from arow when ha.
   libwebp fancy upsampling; the two pixels 2k-1 and 2k share one set of chroma sums. */
X("emit_row") void emit_row(int r,int y,int srow,int ha){
 int t,c,nearTop;
 if(r==0){t=c=0;nearTop=1;}else{t=(r-1)>>1;c=(r+1)>>1;if(c>uvH-1)c=uvH-1;nearTop=(r&1)==1;}
 int tb=(t-8*(y-1))*SC,cb=(c-8*(y-1))*SC;int an=nearTop?tb:cb,af=nearTop?cb:tb;
 const u8*Y=sY+(r-16*(y-1))*SY,*uA=sU+an,*uF=sU+af,*vA=sV+an,*vF=sV+af;
 u8*o=stage+(u32)srow*(u32)W_*4;
 {int u=(3*uA[0]+uF[0]+2)>>2,v=(3*vA[0]+vF[0]+2)>>2;put_px(o,(Y[0]*19077)>>8,u,v,ha?arow[0]:255);}
 for(int k=1;2*k-1<W_;k++){
  int x1=2*k-1;
  if(x1==W_-1&&!(W_&1)){int kk=k-1;
   int u=(3*uA[kk]+uF[kk]+2)>>2,v=(3*vA[kk]+vF[kk]+2)>>2;put_px(o+x1*4,(Y[x1]*19077)>>8,u,v,ha?arow[x1]:255);break;}
  int tlU=uA[k-1],tU=uA[k],lU=uF[k-1],uU=uF[k];
  int avgU=tlU+tU+lU+uU+8,d12U=(avgU+2*(tU+lU))>>3,d03U=(avgU+2*(tlU+uU))>>3;
  int tlV=vA[k-1],tV=vA[k],lV=vF[k-1],uV=vF[k];
  int avgV=tlV+tV+lV+uV+8,d12V=(avgV+2*(tV+lV))>>3,d03V=(avgV+2*(tlV+uV))>>3;
  put_px(o+x1*4,(Y[x1]*19077)>>8,(d12U+tlU)>>1,(d12V+tlV)>>1,ha?arow[x1]:255);
  if(2*k<W_)put_px(o+2*k*4,(Y[2*k]*19077)>>8,(d03U+tU)>>1,(d03V+tV)>>1,ha?arow[2*k]:255);
 }
}
X("shift") void shift(void){
 __builtin_memmove(sY,sY+16*SY,16*SY);__builtin_memmove(sU,sU+8*SC,8*SC);__builtin_memmove(sV,sV+8*SC,8*SC);
}
