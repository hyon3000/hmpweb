/* HMP executable viewer: thin wrapper around Capstone (BSD-3-Clause). MIT licence for this file.
   Output record per instruction: u32 addrLo, u32 addrHi, u8 size, u8 mnLen, u8 opLen, mnemonic, op_str. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <capstone/capstone.h>
static cs_insn *g_insn;
static uint32_t g_count;
void *hmp_alloc(uint32_t n) { return malloc(n); }
void hmp_free(void *p) { free(p); }
/* arch: 0 x86 1 arm 2 aarch64 3 mips 4 ppc 5 riscv ; mode: capstone mode flags */
int hmp_open(int arch, int mode) {
  static const cs_arch A[] = {CS_ARCH_X86, CS_ARCH_ARM, CS_ARCH_ARM64, CS_ARCH_MIPS, CS_ARCH_PPC, CS_ARCH_RISCV};
  csh h; cs_arch a = A[arch];
  if (cs_open(a, (cs_mode)mode, &h) != CS_ERR_OK) return 0;
  if (a == CS_ARCH_X86) cs_option(h, CS_OPT_SYNTAX, CS_OPT_SYNTAX_INTEL);
  if (!g_insn) g_insn = cs_malloc(h);
  return (int)h;
}
void hmp_close(int h) { csh x = (csh)h; cs_close(&x); }
int hmp_disasm(int h, const uint8_t *code, uint32_t len, uint32_t lo, uint32_t hi, uint32_t maxn, uint8_t *out, uint32_t cap, int step) {
  csh c = (csh)h; uint64_t addr = ((uint64_t)hi << 32) | lo; const uint8_t *p = code; size_t left = len;
  uint32_t o = 0, n = 0;
  cs_insn *ins = cs_malloc(c);
  while (n < maxn && left > 0 && o + 80 < cap) {
    uint64_t a0 = addr; const uint8_t *q = p; size_t l0 = left; uint8_t sz, ml, ol; const char *m, *s; char tmp[16];
    if (cs_disasm_iter(c, &p, &left, &addr, ins)) {
      sz = (uint8_t)ins->size; m = ins->mnemonic; s = ins->op_str;
    } else {
      sz = (uint8_t)(l0 < (size_t)step ? l0 : step); m = ".byte"; tmp[0] = 0;
      static const char H[] = "0123456789abcdef"; int k = 0;
      for (int i = 0; i < sz; i++) { if (i) tmp[k++] = ','; tmp[k++] = '0'; tmp[k++] = 'x'; tmp[k++] = H[q[i] >> 4]; tmp[k++] = H[q[i] & 15]; }
      tmp[k] = 0; s = tmp; p = q + sz; left = l0 - sz; addr = a0 + sz;
    }
    ml = (uint8_t)strlen(m); ol = (uint8_t)strlen(s);
    if (o + 11 + ml + ol > cap) break;
    uint32_t al = (uint32_t)a0, ah = (uint32_t)(a0 >> 32);
    memcpy(out + o, &al, 4); memcpy(out + o + 4, &ah, 4); out[o + 8] = sz; out[o + 9] = ml; out[o + 10] = ol;
    memcpy(out + o + 11, m, ml); memcpy(out + o + 11 + ml, s, ol); o += 11 + ml + ol; n++;
  }
  cs_free(ins, 1);
  g_count = n;
  return (int)o;
}
int hmp_count(void) { return (int)g_count; }
