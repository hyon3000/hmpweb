#include <stdint.h>
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif
#define CAP (128u*1024u)
static uint16_t buf[CAP];
__attribute__((export_name("buffer_ptr"))) uint32_t buffer_ptr(void){return (uint32_t)(uintptr_t)buf;}
// Complete HWP text records only. Compact in place; controls with 8 code units
// are skipped atomically. Surrogates are preserved as UTF-16 code units.
__attribute__((export_name("compact"))) uint32_t compact(uint32_t n){
 if(n>CAP)return 0;uint32_t i=0,o=0;
 while(i<n){
#ifdef __wasm_simd128__
  if(i+8<=n){v128_t v=wasm_v128_load(buf+i);if(wasm_i16x8_bitmask(wasm_u16x8_lt(v,wasm_i16x8_splat(32)))==0){wasm_v128_store(buf+o,v);i+=8;o+=8;continue;}}
#endif
  uint16_t c=buf[i++];if(c>=32)buf[o++]=c;else if(c==9){buf[o++]=9;i+=7;}else if(c==10||c==13)buf[o++]=10;else if(c==24)buf[o++]=45;else if(c==30||c==31)buf[o++]=32;else if((c>=1&&c<=8)||c==11||c==12||(c>=14&&c<=23))i+=7;
 }return o;
}

__attribute__((export_name("has_surrogate"))) uint32_t has_surrogate(uint32_t n){if(n>CAP)return 1;uint32_t i=0;
#ifdef __wasm_simd128__
 for(;i+8<=n;i+=8){v128_t v=wasm_v128_load(buf+i);if(wasm_i16x8_bitmask(wasm_i16x8_eq(wasm_v128_and(v,wasm_i16x8_splat(0xf800)),wasm_i16x8_splat(0xd800))))return 1;}
#endif
 for(;i<n;i++)if((buf[i]&0xf800u)==0xd800u)return 1;return 0;}
