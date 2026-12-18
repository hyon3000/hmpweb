// HMP executable viewer: short notes for AArch64 (ARMv8-A 64-bit) instructions (MIT). Wording is original.
// Data line: names|forms|description|flags. Generic operand names: Xd/Wd, Rd/Rn/Rm registers, Vd.T SIMD, #imm immediates.
// Loaded only when an AArch64 instruction is hovered (see insn-help.mjs).
const DATA = `
mov|Rd,Rm;Rd,#imm|Copy a register or an immediate value into a register.|
movz|Rd,#imm16{,lsl}|Load a 16-bit immediate, zeroing the rest of the register.|
movk|Rd,#imm16{,lsl}|Replace one 16-bit part of a register; the other bits are kept.|
movn|Rd,#imm16{,lsl}|Load the bitwise NOT of a shifted 16-bit immediate.|
add,adds|Rd,Rn,Rm;Rd,Rn,#imm|Add two values. The ADDS form also sets the NZCV flags.|N Z C V (adds only)
sub,subs|Rd,Rn,Rm;Rd,Rn,#imm|Subtract two values; subs also sets the NZCV flags.|N Z C V (subs only)
cmp|Rn,Rm;Rn,#imm|Compare by subtracting; only the flags change (alias of SUBS).|N Z C V
cmn|Rn,Rm;Rn,#imm|Compare negative by adding; only the flags change (alias of ADDS).|N Z C V
tst|Rn,Rm;Rn,#imm|Bitwise AND and set flags only (alias of ANDS).|N Z
and,ands|Rd,Rn,Rm;Rd,Rn,#imm|Bitwise AND of two values.|N Z (ands only)
orr|Rd,Rn,Rm;Rd,Rn,#imm|Bitwise OR of two values.|
eor|Rd,Rn,Rm;Rd,Rn,#imm|Bitwise exclusive OR of two values.|
bic,bics|Rd,Rn,Rm|Bit clear: AND with the NOT of the second operand.|N Z (bics only)
lsl|Rd,Rn,Rm;Rd,Rn,#imm|Logical shift left (alias of an UBFM).|
lsr|Rd,Rn,Rm;Rd,Rn,#imm|Logical shift right (alias of an UBFM).|
asr|Rd,Rn,Rm;Rd,Rn,#imm|Arithmetic shift right (alias of an SBFM).|
ror|Rd,Rn,Rm;Rd,Rn,#imm|Rotate right.|
mul|Rd,Rn,Rm|Multiply two values and keep the low 64 bits (alias of MADD).|
madd|Rd,Rn,Rm,Ra|Multiply and add: Rd = Ra + Rn * Rm.|
msub|Rd,Rn,Rm,Ra|Multiply and subtract: Rd = Ra - Rn * Rm.|
udiv,sdiv|Rd,Rn,Rm|Divide, unsigned or signed; division by zero gives zero.|
smull,umull|Xd,Wn,Wm|Multiply two 32-bit values into a 64-bit result.|
smulh,umulh|Xd,Xn,Xm|Multiply two 64-bit values and keep the high 64 bits.|
ldr|Rt,[Rn,#imm];Rt,[Rn,Rm];Rt,label|Load a register from memory.|
ldrb|Wt,[Rn,#imm]|Load an unsigned byte from memory.|
ldrh|Wt,[Rn,#imm]|Load an unsigned halfword from memory.|
ldrsw|Xt,[Rn,#imm]|Load a 32-bit word and sign-extend it to 64 bits.|
ldrsb,ldrsh|Rt,[Rn,#imm]|Load a byte or halfword and sign-extend it.|
ldur,ldurb,ldurh|Rt,[Rn,#simm]|Load from memory with a signed 9-bit unscaled offset.|
ldp|Rt,Rt2,[Rn,#imm];Rt,Rt2,[Rn],#imm|Load a pair of registers from memory.|
ldxr,ldxrb,ldxrh|Rt,[Rn]|Load exclusive: start an exclusive access for a later store.|
ldaxr,ldar|Rt,[Rn]|Load with acquire semantics (later accesses stay after it).|
str|Rt,[Rn,#imm];Rt,[Rn,Rm]|Store a register to memory.|
strb|Wt,[Rn,#imm]|Store the low byte of a register to memory.|
strh|Wt,[Rn,#imm]|Store the low halfword of a register to memory.|
stur,sturb,sturh|Rt,[Rn,#simm]|Store to memory with a signed 9-bit unscaled offset.|
stp|Rt,Rt2,[Rn,#imm];Rt,Rt2,[Rn],#imm|Store a pair of registers to memory.|
stxr,stxrb,stxrh|Ws,Rt,[Rn]|Store exclusive: Ws = 0 if the store succeeded.|
stlxr,stlr|Rt,[Rn]|Store with release semantics (earlier accesses stay before it).|
adrp|Xd,label|Form the address of a 4 KB page relative to the PC.|
adr|Xd,label|Form an address relative to the PC.|
b|label|Branch to the target label.|
bl|label|Branch with link: call the subroutine; X30 gets the return address.|
br|Xn|Branch to the address in a register.|
blr|Xn|Branch with link to the address in a register (indirect call).|
ret||Return from a subroutine (jumps to X30 by default).|
b.cond|label|Conditional branch on the NZCV flags.|
cbz|Rt,label|Compare and branch if zero.|
cbnz|Rt,label|Compare and branch if not zero.|
tbz|Rt,#bit,label|Test a bit and branch if it is zero.|
tbnz|Rt,#bit,label|Test a bit and branch if it is one.|
csel|Rd,Rn,Rm,cond|Conditional select: Rn if the condition holds, else Rm.|
csinc|Rd,Rn,Rm,cond|Conditional select, or increment the second value.|
csinv|Rd,Rn,Rm,cond|Conditional select, or invert the second value.|
csneg|Rd,Rn,Rm,cond|Conditional select, or negate the second value.|
cset|Rd,cond|Set the register to 1 if the condition holds, else 0.|
csetm|Rd,cond|Set the register to all ones if the condition holds, else 0.|
cinc,cinv,cneg|Rd,Rn,cond|Conditional increment, invert or negate.|
ccmp,ccmn|Rn,Rm,#nzcv,cond|Conditional compare: compare if the condition holds, else set NZCV.|N Z C V
ubfm,ubfx|Rd,Rn,#immr,#imms|Unsigned bit-field move (bit field extract and similar).|
sbfm,sbfx|Rd,Rn,#immr,#imms|Signed bit-field move (sign-extended bit field).|
bfi,bfxil|Rd,Rn,#lsb,#width|Insert or extract a bit field.|
extr|Rd,Rn,Rm,#lsb|Extract bits from a register pair.|
sxtw,sxtb,sxth|Xd,Wn|Sign-extend a word, byte or halfword.|
uxtb,uxth|Wd,Wn|Zero-extend a byte or halfword.|
rev,rev16,rev32|Rd,Rn|Reverse the byte order of a register.|
clz,cls|Rd,Rn|Count leading zero bits (or leading sign bits).|
rbit|Rd,Rn|Reverse the bits of a register.|
svc|#imm|Supervisor call: enter the OS kernel (system call).|
hvc|#imm|Hypervisor call.|
smc|#imm|Secure monitor call.|
brk|#imm|Software breakpoint.|
mrs|Rt,sysreg|Read a system register into a general register.|
msr|sysreg,Rt|Write a general register to a system register.|
dmb|option|Data memory barrier: order memory accesses.|
dsb|option|Data synchronization barrier: wait until earlier accesses complete.|
isb||Instruction synchronization barrier: refetch the instruction stream.|
nop||No operation.|
hint|#imm|Hint instruction; unknown hints do nothing.|
paciasp,autiasp||Sign (or authenticate) the return address with the A key (pointer authentication).|
bti||Branch target identification: a valid target for indirect branches.|
eret||Return from an exception.|
wfi,wfe||Wait for an interrupt (or event) in low-power sleep.|
sev,sevl||Send an event (sevl: to this processor only).|
yield||Hint that a spin loop is waiting.|
clrex||Clear the local exclusive monitor.|
sys,sysl||System instruction (cache and TLB maintenance).|
fmov|Dd,Dn;Dd,#fimm;Dd,Xn;Xd,Dn|Move or load a floating-point value (register or immediate).|
fadd|Dd,Dn,Dm|Floating-point add.|
fsub|Dd,Dn,Dm|Floating-point subtract.|
fmul|Dd,Dn,Dm|Floating-point multiply.|
fdiv|Dd,Dn,Dm|Floating-point divide.|
fsqrt|Dd,Dn|Floating-point square root.|
fabs,fneg|Dd,Dn|Floating-point absolute value or negate.|
fmadd,fmsub|Dd,Dn,Dm,Da|Fused multiply-add or multiply-subtract (one rounding).|
fnmadd,fnmsub|Dd,Dn,Dm,Da|Fused negated multiply-add or multiply-subtract.|
fcmp,fcmpe|Dn,Dm;Dn,#0.0|Floating-point compare; sets the NZCV flags.|N Z C V
fcvt|Dd,Dn|Convert between floating-point precisions.|
fcvtzs,fcvtzu|Wd,Dn|Convert a float to an integer, rounding toward zero.|
scvtf,ucvtf|Dd,Wn|Convert an integer to a floating-point value.|
ld1,ld2,ld3,ld4|{Vt.T},[Xn]|Load one or more SIMD vector registers from memory.|
st1,st2,st3,st4|{Vt.T},[Xn]|Store one or more SIMD vector registers to memory.|
dup|Vd.T,Rn;Vd.T,Vn.Ts[index]|Duplicate an element or a general register into every lane.|
movi|Vd.T,#imm|Move an immediate into every lane of a SIMD register.|
mvni|Vd.T,#imm|Move the NOT of an immediate into a SIMD register.|
ins,mov_v|Vd.Ts[i],Rn|Insert a general register value into one lane.|
umov,smov|Rd,Vn.Ts[index]|Move one lane of a vector into a general register.|
addv|Bd,Vn.T|Add across all lanes of a vector.|
eor3,bcax|Vd.16B,Vn.16B,Vm.16B,Va.16B|SHA3 or vector bitwise combine of three vectors.|
.word,.inst||Raw data that is not a known instruction.|
`;

export const sets = { a64: DATA };

const CONDTXT = { eq: 'equal', ne: 'not equal', cs: 'carry set (unsigned higher or same)', hs: 'carry set (unsigned higher or same)', cc: 'carry clear (unsigned lower)', lo: 'carry clear (unsigned lower)', mi: 'negative', pl: 'positive or zero', vs: 'overflow', vc: 'no overflow', hi: 'unsigned higher', ls: 'unsigned lower or same', ge: 'signed greater or equal', lt: 'signed less than', gt: 'signed greater than', le: 'signed less or equal', al: 'always' };

// Names not listed: conditional branches (b.eq, b.ne ...) and the .s-less variants.
export function fallback(mnem, look) {
  const m = /^b\.([a-z]+)$/.exec(mnem);
  if (m && CONDTXT[m[1]]) { const e = look('b.cond'); if (e) return { f: e[0].f, d: 'Branch if ' + CONDTXT[m[1]] + ' (conditional branch).', g: 'reads NZCV' }; }
  return null;
}
