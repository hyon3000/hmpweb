#include <stdint.h>
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif
#define BLOCK (256u*1024u)
static uint8_t input[BLOCK];
static uint32_t masks[BLOCK/32];
__attribute__((export_name("input_ptr"))) uint32_t input_ptr(void){return (uint32_t)(uintptr_t)input;}
__attribute__((export_name("mask_ptr"))) uint32_t mask_ptr(void){return (uint32_t)(uintptr_t)masks;}
__attribute__((export_name("classify"))) uint32_t classify(uint32_t n,uint32_t sep){
 if(n>BLOCK)return 0; uint32_t i=0;
#ifdef __wasm_simd128__
 v128_t a=wasm_i8x16_splat((uint8_t)sep), q=wasm_i8x16_splat(34), cr=wasm_i8x16_splat(13), lf=wasm_i8x16_splat(10);
 for(;i+32<=n;i+=32){v128_t x=wasm_v128_load(input+i),y=wasm_v128_load(input+i+16);
 #define MATCH(z) wasm_v128_or(wasm_v128_or(wasm_i8x16_eq(z,a),wasm_i8x16_eq(z,q)),wasm_v128_or(wasm_i8x16_eq(z,cr),wasm_i8x16_eq(z,lf)))
 masks[i/32]=(uint32_t)wasm_i8x16_bitmask(MATCH(x))|((uint32_t)wasm_i8x16_bitmask(MATCH(y))<<16);
 #undef MATCH
 }
#endif
 for(;i<n;){uint32_t m=0,k=0;for(;k<32&&i+k<n;k++){uint8_t b=input[i+k];if(b==sep||b==34||b==13||b==10)m|=1u<<k;}masks[i/32]=m;i+=k;}
 return (n+31)/32;
}
// Advance within one FAT block; the caller validates the next sector and boundaries.
// Return high32=steps, low32=next sector. Stop at block boundary, requested steps,
// or a non-data sector marker. Contiguous-only mode supports bulk data reads.
__attribute__((export_name("fat_run"))) uint64_t fat_run(uint32_t entries,uint32_t base,uint32_t id,uint32_t limit,uint32_t contiguous){
 if(entries>BLOCK/4)return id;uint32_t k=0;const uint32_t *fat=(const uint32_t*)input;
 while(k<limit&&id>=base&&id-base<entries&&id<0xfffffffau){uint32_t next=fat[id-base];if(contiguous&&next!=id+1)break;id=next;k++;}
 return ((uint64_t)k<<32)|id;
}
__attribute__((export_name("hash_utf16"))) uint32_t hash_utf16(uint32_t n){if(n>BLOCK/2)return 0;uint32_t h=2166136261u;const uint16_t *s=(const uint16_t*)input;for(uint32_t i=0;i<n;i++)h=(h^s[i])*16777619u;return h^(h>>16);}
