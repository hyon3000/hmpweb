// HMP executable viewer: short notes for x86 and x86-64 instructions (MIT). Wording is original, written for HMP.
// Data line: names|forms|description|flags. Forms are ';' alternatives of ',' operands:
// r = register, m = memory, r/m = either, imm / rel = immediate or branch target, sreg = segment register.
// Loaded only when an x86 instruction is hovered (see insn-help.mjs).
const DATA = `
mov|r/m,r;r,r/m;r/m,imm;r,imm;r/m,sreg;sreg,r/m|Copy the second operand into the first.|
movabs|r,imm|Load a full 64-bit immediate into a register.|
movzx,movzbl,movzbw,movzbq,movzwl,movzwq|r,r/m|Copy a smaller value and fill the upper bits with zeros.|
movsx,movsbl,movsbw,movsbq,movswl,movswq|r,r/m|Copy a smaller value and fill the upper bits with its sign.|
movsxd,movslq|r,r/m|Sign-extend a 32-bit value into a 64-bit register.|
lea|r,m|Compute an address and store it; memory is not read.|
xchg|r/m,r;r,r/m|Swap the values of the two operands.|
cmpxchg|r/m,r|Compare with the accumulator; if equal store the source, else load the destination into it.|ZF SF CF OF PF AF
cmpxchg8b,cmpxchg16b|m|Compare and swap 8 or 16 bytes in memory as one atomic step.|ZF
xadd|r/m,r|Exchange the operands, then store their sum in the destination.|ZF SF CF OF PF AF
push|r;r/m;imm|Decrement the stack pointer and store the operand on the stack.|
pop|r;r/m|Load the top of the stack into the operand and raise the stack pointer.|
pusha,pushad||Push all general-purpose registers (32-bit code only).|
popa,popad||Pop all general-purpose registers (32-bit code only).|
pushf,pushfd,pushfq||Push the flags register onto the stack.|
popf,popfd,popfq||Pop the stack into the flags register.|all restored
lahf||Copy the low byte of the flags register into AH.|reads SF ZF AF PF CF
sahf||Store AH into the low byte of the flags register.|SF ZF AF PF CF
cbw||Sign-extend AL into AX.|
cwde||Sign-extend AX into EAX.|
cdqe||Sign-extend EAX into RAX.|
cwd||Sign-extend AX into DX:AX.|
cdq||Sign-extend EAX into EDX:EAX.|
cqo||Sign-extend RAX into RDX:RAX.|
xlat,xlatb||Replace AL with the byte at [RBX + AL] (table lookup).|
bswap|r|Reverse the byte order of a 32- or 64-bit register.|
add|r/m,r;r,r/m;r/m,imm;r,imm|Add the second operand to the first.|ZF SF CF OF PF AF
adc|r/m,r;r,r/m;r/m,imm;r,imm|Add the second operand and the carry flag to the first.|ZF SF CF OF PF AF
sub|r/m,r;r,r/m;r/m,imm;r,imm|Subtract the second operand from the first.|ZF SF CF OF PF AF
sbb|r/m,r;r,r/m;r/m,imm;r,imm|Subtract the second operand and the carry flag from the first.|ZF SF CF OF PF AF
inc|r/m|Add 1 to the operand (the carry flag is kept).|ZF SF OF PF AF
dec|r/m|Subtract 1 from the operand (the carry flag is kept).|ZF SF OF PF AF
neg|r/m|Replace the operand with its two's complement.|ZF SF CF OF PF AF
not|r/m|Flip every bit of the operand (one's complement).|
mul|r/m|Unsigned multiply of the accumulator; the wide result goes to DX:AX or higher.|CF OF
imul|r/m;r,r/m;r,r/m,imm;r,imm|Signed multiply. With two or three operands the product goes to the first.|CF OF
div|r/m|Unsigned divide of DX:AX (or wider): quotient to AX, remainder to DX.|undefined
idiv|r/m|Signed divide of DX:AX (or wider): quotient to AX, remainder to DX.|undefined
cmp|r/m,r;r,r/m;r/m,imm;r,imm|Compare by subtracting the second operand from the first; only flags change.|ZF SF CF OF PF AF
test|r/m,r;r/m,imm|Bitwise AND of the operands; only flags change.|ZF SF PF (CF and OF cleared)
and|r/m,r;r,r/m;r/m,imm;r,imm|Bitwise AND; the result replaces the first operand.|ZF SF PF (CF and OF cleared)
or|r/m,r;r,r/m;r/m,imm;r,imm|Bitwise OR; the result replaces the first operand.|ZF SF PF (CF and OF cleared)
xor|r/m,r;r,r/m;r/m,imm;r,imm|Bitwise XOR; xor of a register with itself is a common way to zero it.|ZF SF PF (CF and OF cleared)
shl,sal|r/m,1;r/m,cl;r/m,imm|Shift the operand left; zeros enter on the right.|ZF SF PF CF OF
shr|r/m,1;r/m,cl;r/m,imm|Shift the operand right; zeros enter on the left.|ZF SF PF CF OF
sar|r/m,1;r/m,cl;r/m,imm|Arithmetic shift right; the sign bit is copied into the top.|ZF SF PF CF OF
rol|r/m,1;r/m,cl;r/m,imm|Rotate the operand left; bits leaving the top re-enter at the bottom.|CF OF
ror|r/m,1;r/m,cl;r/m,imm|Rotate the operand right; bits leaving the bottom re-enter at the top.|CF OF
rcl|r/m,1;r/m,cl;r/m,imm|Rotate left through the carry flag.|CF OF
rcr|r/m,1;r/m,cl;r/m,imm|Rotate right through the carry flag.|CF OF
shld|r/m,r,imm;r/m,r,cl|Double-precision shift left; the vacated low bits are filled from the high end of the second operand.|ZF SF PF CF
shrd|r/m,r,imm;r/m,r,cl|Double-precision shift right; the vacated high bits are filled from the low end of the second operand.|ZF SF PF CF
bt|r/m,r;r/m,imm|Copy the selected bit into the carry flag.|CF
bts|r/m,r;r/m,imm|Copy the selected bit into the carry flag, then set it.|CF
btr|r/m,r;r/m,imm|Copy the selected bit into the carry flag, then clear it.|CF
btc|r/m,r;r/m,imm|Copy the selected bit into the carry flag, then flip it.|CF
bsf|r,r/m|Find the index of the lowest set bit; ZF = 1 if the source is zero.|ZF
bsr|r,r/m|Find the index of the highest set bit; ZF = 1 if the source is zero.|ZF
tzcnt|r,r/m|Count the trailing zero bits (the operand size if the source is zero).|CF ZF
lzcnt|r,r/m|Count the leading zero bits (the operand size if the source is zero).|CF ZF
popcnt|r,r/m|Count the set bits of the source.|ZF (others cleared)
andn|r,r,r/m|BMI: AND the second source with the NOT of the first.|ZF SF (CF and OF cleared)
blsi|r,r/m|BMI: isolate the lowest set bit.|ZF SF CF
blsr|r,r/m|BMI: clear the lowest set bit.|ZF SF CF
blsmsk|r,r/m|BMI: mask up to and including the lowest set bit.|ZF SF CF
bextr|r,r/m,r|BMI: extract a bit field; start and length come from the third operand.|ZF
bzhi|r,r/m,r|BMI2: zero the bits at and above the index in the third operand.|ZF CF
shlx,shrx,sarx|r,r/m,r|BMI2: shift by a register count without changing flags.|
rorx|r,r/m,imm|BMI2: rotate right by an immediate without changing flags.|
mulx|r,r,r/m|BMI2: unsigned multiply without changing flags.|
pdep|r,r,r/m|BMI2: deposit low source bits at the positions set in the mask.|
pext|r,r,r/m|BMI2: gather source bits from the positions set in the mask.|
adcx|r,r/m|Add with carry using only the CF flag (multi-precision math).|CF
adox|r,r/m|Add with carry using only the OF flag (multi-precision math).|OF
crc32|r,r/m|Accumulate a CRC32-C checksum over the source.|
clc||Clear the carry flag.|CF
stc||Set the carry flag.|CF
cmc||Flip the carry flag.|CF
cld||Clear the direction flag: string instructions go forward.|DF
std||Set the direction flag: string instructions go backward.|DF
sti||Set the interrupt flag (privileged).|IF
cli||Clear the interrupt flag (privileged).|IF
jmp|rel8/rel32;r/m64|Jump to the target without saving a return address.|
call|rel32;r/m64|Push the return address, then jump to the target (function call).|
ret,retn|imm16|Pop the return address and jump to it (return from a function).|
retf,lret|imm16|Far return: pop the offset and the code segment, then jump.|
iret,iretd,iretq||Return from an interrupt: restore IP, CS and the flags.|all restored
jo|rel8/rel32|Jump if overflow (OF = 1).|reads OF
jno|rel8/rel32|Jump if not overflow (OF = 0).|reads OF
jb,jnae,jc|rel8/rel32|Jump if below, carry set (CF = 1).|reads CF
jnb,jae,jnc|rel8/rel32|Jump if not below, carry clear (CF = 0).|reads CF
je,jz|rel8/rel32|Jump if equal (ZF = 1).|reads ZF
jne,jnz|rel8/rel32|Jump if not equal (ZF = 0).|reads ZF
jbe,jna|rel8/rel32|Jump if below or equal (CF = 1 or ZF = 1).|reads CF ZF
ja,jnbe|rel8/rel32|Jump if above (CF = 0 and ZF = 0).|reads CF ZF
js|rel8/rel32|Jump if negative (SF = 1).|reads SF
jns|rel8/rel32|Jump if not negative (SF = 0).|reads SF
jp,jpe|rel8/rel32|Jump if parity even (PF = 1).|reads PF
jnp,jpo|rel8/rel32|Jump if parity odd (PF = 0).|reads PF
jl,jnge|rel8/rel32|Jump if less, signed (SF differs from OF).|reads SF OF
jge,jnl|rel8/rel32|Jump if greater or equal, signed (SF equals OF).|reads SF OF
jle,jng|rel8/rel32|Jump if less or equal, signed (ZF = 1 or SF differs from OF).|reads ZF SF OF
jg,jnle|rel8/rel32|Jump if greater, signed (ZF = 0 and SF equals OF).|reads ZF SF OF
jcxz,jecxz,jrcxz|rel8|Jump if the counter register (CX, ECX or RCX) is zero.|
loop|rel8|Decrement RCX and jump if it is still not zero.|
loope,loopz|rel8|Decrement RCX and jump if it is not zero and ZF = 1.|reads ZF
loopne,loopnz|rel8|Decrement RCX and jump if it is not zero and ZF = 0.|reads ZF
sete,setz|r/m|Set the byte to 1 if equal (ZF = 1), else 0.|reads ZF
setne,setnz|r/m|Set the byte to 1 if not equal (ZF = 0), else 0.|reads ZF
seta,setnbe|r/m|Set the byte to 1 if above (CF = 0 and ZF = 0), else 0.|reads CF ZF
setae,setnb,setnc|r/m|Set the byte to 1 if not below (CF = 0), else 0.|reads CF
setb,setnae,setc|r/m|Set the byte to 1 if below (CF = 1), else 0.|reads CF
setbe,setna|r/m|Set the byte to 1 if below or equal, else 0.|reads CF ZF
setg,setnle|r/m|Set the byte to 1 if greater (signed), else 0.|reads ZF SF OF
setge,setnl|r/m|Set the byte to 1 if greater or equal (signed), else 0.|reads SF OF
setl,setnge|r/m|Set the byte to 1 if less (signed), else 0.|reads SF OF
setle,setng|r/m|Set the byte to 1 if less or equal (signed), else 0.|reads ZF SF OF
sets|r/m|Set the byte to 1 if negative (SF = 1), else 0.|reads SF
setns|r/m|Set the byte to 1 if not negative (SF = 0), else 0.|reads SF
seto|r/m|Set the byte to 1 if overflow (OF = 1), else 0.|reads OF
setno|r/m|Set the byte to 1 if not overflow (OF = 0), else 0.|reads OF
setp,setpe|r/m|Set the byte to 1 if parity even (PF = 1), else 0.|reads PF
setnp,setpo|r/m|Set the byte to 1 if parity odd (PF = 0), else 0.|reads PF
cmove,cmovz|r,r/m|Copy the source to the destination if equal (ZF = 1).|reads ZF
cmovne,cmovnz|r,r/m|Copy the source to the destination if not equal (ZF = 0).|reads ZF
cmova,cmovnbe|r,r/m|Copy the source if above (CF = 0 and ZF = 0).|reads CF ZF
cmovae,cmovnb,cmovnc|r,r/m|Copy the source if not below (CF = 0).|reads CF
cmovb,cmovnae,cmovc|r,r/m|Copy the source if below (CF = 1).|reads CF
cmovbe,cmovna|r,r/m|Copy the source if below or equal.|reads CF ZF
cmovg,cmovnle|r,r/m|Copy the source if greater, signed.|reads ZF SF OF
cmovge,cmovnl|r,r/m|Copy the source if greater or equal, signed.|reads SF OF
cmovl,cmovnge|r,r/m|Copy the source if less, signed.|reads SF OF
cmovle,cmovng|r,r/m|Copy the source if less or equal, signed.|reads ZF SF OF
cmovs|r,r/m|Copy the source if negative (SF = 1).|reads SF
cmovns|r,r/m|Copy the source if not negative (SF = 0).|reads SF
cmovo|r,r/m|Copy the source if overflow (OF = 1).|reads OF
cmovno|r,r/m|Copy the source if not overflow (OF = 0).|reads OF
cmovp,cmovpe|r,r/m|Copy the source if parity even (PF = 1).|reads PF
cmovnp,cmovpo|r,r/m|Copy the source if parity odd (PF = 0).|reads PF
leave||Tear down the stack frame: RSP = RBP, then pop RBP.|
enter|imm16,imm8|Create a stack frame for a procedure with nested levels.|
int|imm8|Software interrupt: call the handler for the given vector.|
int3||Breakpoint trap (one-byte 0xCC) used by debuggers.|
into||Interrupt on overflow (only if OF = 1).|reads OF
syscall||Fast system call into the kernel (RCX and R11 are overwritten).|
sysenter||Fast system call entry for 32-bit kernels (ring 3 to ring 0).|
sysexit||Return from SYSENTER to user mode (privileged).|
sysret||Return from SYSCALL to user mode (privileged).|
hlt||Halt the processor until an interrupt arrives (privileged).|
ud2||Deliberately raise an invalid-opcode exception.|
nop|r/m|No operation; multi-byte forms are used as padding.|
pause||Spin-loop hint: the CPU is busy-waiting.|
endbr64,endbr32||Marks a valid indirect-branch target for CET; no effect on execution.|
cpuid||Return processor identification and feature bits in EAX, EBX, ECX and EDX.|
rdtsc||Read the time-stamp counter into EDX:EAX.|
rdtscp||Read the time-stamp counter and the processor ID (into ECX).|
rdpmc||Read a performance-monitoring counter (privilege rules apply).|
rdmsr||Read a model-specific register (privileged).|
wrmsr||Write a model-specific register (privileged).|
rdrand|r|Get a hardware random number into the register (CF = 1 on success).|CF
rdseed|r|Get a hardware seed into the register (CF = 1 on success).|CF
xgetbv||Read XCR0 (the enabled CPU state) into EDX:EAX.|
xsetbv||Write an extended control register (privileged).|
xsave,xsavec,xsaveopt|m|Save the extended processor state to memory.|
xrstor|m|Restore the extended processor state from memory.|
mfence||Full memory fence: earlier loads and stores finish first.|
lfence||Load fence: earlier loads finish before later ones start.|
sfence||Store fence: earlier stores finish before later ones start.|
clflush|m|Flush one cache line from every cache level.|
clflushopt|m|Flush one cache line; weakly ordered and faster than CLFLUSH.|
clwb|m|Write one cache line back to memory without evicting it.|
prefetcht0,prefetcht1,prefetcht2,prefetchnta,prefetchw|m|Hint the CPU to bring this memory into cache early.|
wait,fwait||Wait for pending x87 floating-point exceptions.|
in|al,imm8;eax,imm8;al,dx;eax,dx|Read a value from an I/O port (privileged).|
out|imm8,al;imm8,eax;dx,al;dx,eax|Write a value to an I/O port (privileged).|
movsb,movsw,movsd,movsq|m,m|Copy one string element from [RSI] to [RDI] and step both pointers.|reads DF
cmpsb,cmpsw,cmpsd,cmpsq|m,m|Compare the string elements at [RSI] and [RDI] and step both pointers.|ZF SF CF OF PF AF
scasb,scasw,scasd,scasq|m,r|Compare the accumulator with [RDI] and step RDI.|ZF SF CF OF PF AF
lodsb,lodsw,lodsd,lodsq|r,m|Load [RSI] into the accumulator and step RSI.|
stosb,stosw,stosd,stosq|m,r|Store the accumulator at [RDI] and step RDI.|
insb,insw,insd|m,dx|Read from an I/O port into [RDI] (privileged).|
outsb,outsw,outsd|dx,m|Write the element at [RSI] to an I/O port (privileged).|
fld|m;st|Push a value from memory or an FPU register onto the FPU stack.|
fild|m|Load an integer from memory, convert it, and push it onto the FPU stack.|
fst|m;st|Copy ST(0) to memory or to an FPU register without popping.|
fstp|m;st|Copy ST(0) to memory or to an FPU register, then pop the stack.|
fist|m|Convert ST(0) to an integer and store it in memory.|
fistp|m|Convert ST(0) to an integer, store it, then pop the stack.|
fisttp|m|Convert ST(0) to an integer with truncation, store it, then pop.|
fxch|st|Swap ST(0) with another FPU register.|
fadd,fsub,fsubr,fmul,fdiv,fdivr|m;st,st;st,st|Add, subtract, multiply or divide ST(0) with the operand (x87).|
faddp,fsubp,fsubrp,fmulp,fdivp,fdivrp|st,st|Add, subtract, multiply or divide and store in the register, then pop.|
fcom,fucom|m;st|Compare ST(0) with the operand and set the FPU status word.|
fcomp,fucomp|m;st|Compare ST(0) with the operand, then pop the stack.|
fcompp,fucompp||Compare ST(0) with ST(1), then pop twice.|
fcomi,fucomi|st,st|Compare ST(0) with a register and set ZF, PF and CF.|ZF PF CF
fcomip,fucomip|st,st|Compare ST(0) with a register, set ZF, PF and CF, then pop.|ZF PF CF
ficom,ficomp|m|Compare ST(0) with an integer from memory.|
fchs||Change the sign of ST(0).|
fabs||Replace ST(0) with its absolute value.|
fsqrt||Replace ST(0) with its square root.|
fsin||Replace ST(0) with its sine (radians).|
fcos||Replace ST(0) with its cosine (radians).|
fsincos||Compute sine and cosine of ST(0); push the cosine.|
fptan||Replace ST(0) with its tangent and push 1.|
fpatan||Replace ST(1) with the arctangent of ST(1)/ST(0), then pop.|
fyl2x||Compute ST(1) times log2 of ST(0), then pop.|
fyl2xp1||Compute ST(1) times log2 of (ST(0) + 1), then pop.|
f2xm1||Replace ST(0) with 2 to the power ST(0), minus 1.|
fscale||Scale ST(0) by a power of two taken from ST(1).|
frndint||Round ST(0) to an integer using the rounding mode.|
fprem,fprem1||Partial remainder of ST(0) divided by ST(1).|
fxtract||Split ST(0) into its exponent and significand.|
fldz||Push the constant 0.0.|
fld1||Push the constant 1.0.|
fldpi||Push the constant pi.|
fldl2e,fldl2t,fldlg2,fldln2||Push a common logarithm or exponent constant.|
fnstcw,fstcw|m|Store the x87 control word (rounding and precision) to memory.|
fldcw|m|Load the x87 control word (rounding and precision) from memory.|
fnstsw,fstsw|ax;m|Store the x87 status word, for example to AX.|
fnstenv,fstenv|m|Save the x87 environment (no wait) to memory.|
fldenv|m|Load the x87 environment from memory.|
fnsave,fsave|m|Save the whole x87 state to memory, then reset it.|
frstor|m|Restore the whole x87 state from memory.|
fninit,finit||Reset the x87 FPU to its default state.|
fnclex,fclex||Clear the x87 exception flags.|
fnop||No operation on the x87 FPU.|
fxam||Classify ST(0) (zero, NaN, infinity, sign) into the status word.|
ftst||Compare ST(0) with zero.|
ffree|st|Mark an FPU register as empty.|
fincstp||Increase the x87 stack pointer by one.|
fdecstp||Decrease the x87 stack pointer by one.|
fxsave,fxsave64|m|Save the x87 and SSE state to a 512-byte area.|
fxrstor,fxrstor64|m|Restore the x87 and SSE state from a 512-byte area.|
movaps,movapd|xmm,xmm/m128;xmm/m128,xmm|Copy 128 bits of packed floats; the memory operand must be 16-byte aligned.|
movups,movupd|xmm,xmm/m128;xmm/m128,xmm|Copy 128 bits of packed floats; the memory operand may be unaligned.|
movdqa|xmm,xmm/m128;xmm/m128,xmm|Copy 128 bits of integer data; the memory operand must be 16-byte aligned.|
movdqu|xmm,xmm/m128;xmm/m128,xmm|Copy 128 bits of integer data; the memory operand may be unaligned.|
movd|xmm,r/m32;r/m32,xmm;mm,r/m32;r/m32,mm|Move 32 bits between a general register or memory and a vector register.|
movq|xmm,xmm/m64;xmm/m64,xmm;mm,mm/m64;mm/m64,mm;xmm,r/m64;r/m64,xmm|Move 64 bits between registers or between a register and memory.|
movss|xmm,xmm/m32;xmm/m32,xmm|Move one scalar single-precision float (a register-to-register move keeps the upper bits).|
movsd|xmm,xmm/m64;xmm/m64,xmm|Move one scalar double-precision float (a register-to-register move keeps the upper bits).|
movhps,movhpd|xmm,m64;m64,xmm|Move 64 bits to or from the high half of a vector register.|
movlps,movlpd|xmm,m64;m64,xmm|Move 64 bits to or from the low half of a vector register.|
movhlps|xmm,xmm|Copy the high 64 bits of the second register into the low half of the first.|
movlhps|xmm,xmm|Copy the low 64 bits of the second register into the high half of the first.|
movmskps,movmskpd|r,xmm|Gather the sign bits of the packed floats into a general register.|
pmovmskb|r,xmm|Gather the top bit of each byte into a general register.|
movntdq,movntps,movntpd,movnti|m,xmm|Store without polluting the cache (non-temporal store).|
lddqu|xmm,m|Load 128 bits of unaligned data, tuned for loads that cross cache lines.|
pxor|xmm,xmm/m128|Bitwise XOR of 128 bits; pxor of a register with itself zeroes it.|
por|xmm,xmm/m128|Bitwise OR of 128 bits.|
pand|xmm,xmm/m128|Bitwise AND of 128 bits.|
pandn|xmm,xmm/m128|Bitwise AND-NOT of 128 bits (the first operand is inverted).|
pshufd|xmm,xmm/m128,imm|Shuffle the four 32-bit elements of a vector using an immediate.|
pshuflw,pshufhw|xmm,xmm/m128,imm|Shuffle the four low or high 16-bit words using an immediate.|
pshufb|xmm,xmm/m128|SSSE3: shuffle bytes using the indexes in the second operand.|
palignr|xmm,xmm/m128,imm|SSSE3: concatenate two vectors and shift right by a byte count.|
pcmpeqb,pcmpeqw,pcmpeqd,pcmpeqq|xmm,xmm/m128|Compare each element for equality; matches become all ones.|
pcmpgtb,pcmpgtw,pcmpgtd,pcmpgtq|xmm,xmm/m128|Compare each element for greater-than (signed); matches become all ones.|
pminub|xmm,xmm/m128|Take the unsigned minimum of each byte pair.|
pmaxub|xmm,xmm/m128|Take the unsigned maximum of each byte pair.|
punpcklbw,punpcklwd,punpckldq,punpcklqdq|xmm,xmm/m128|Interleave the low elements of two vectors.|
punpckhbw,punpckhwd,punpckhdq,punpckhqdq|xmm,xmm/m128|Interleave the high elements of two vectors.|
shufps,shufpd|xmm,xmm/m128,imm|Shuffle packed floats: two results from the first source, two from the second.|
ptest|xmm,xmm/m128|Set ZF if AND of the operands is zero and CF if AND-NOT is zero.|ZF CF
comiss,comisd|xmm,xmm/m|Compare the scalar floats and set ZF, PF and CF (signals on NaN).|ZF PF CF
ucomiss,ucomisd|xmm,xmm/m|Compare the scalar floats and set ZF, PF and CF (quiet on NaN).|ZF PF CF
vzeroupper||Zero the upper halves of all YMM registers (avoids AVX-SSE transition costs).|
vzeroall||Zero all YMM registers.|
pclmulqdq|xmm,xmm/m128,imm|Carry-less multiply of two 64-bit halves (used by CRC and GCM).|
aesenc,aesenclast,aesdec,aesdeclast|xmm,xmm/m128|One AES round (encrypt or decrypt).|
aesimc|xmm,xmm/m128|AES inverse MixColumns transform for decryption keys.|
aeskeygenassist|xmm,xmm/m128,imm|AES key-expansion helper.|
sha1rnds4,sha256rnds2|xmm,xmm/m128|SHA extension step (hash rounds).|
sha1msg1,sha1msg2,sha256msg1,sha256msg2|xmm,xmm/m128|SHA extension message-schedule step.|
cvtsi2ss,cvtsi2sd|xmm,r/m32|Convert a signed integer to a scalar float.|
cvttss2si,cvttsd2si|r,xmm/m|Convert a scalar float to an integer, rounding toward zero.|
cvtss2si,cvtsd2si|r,xmm/m|Convert a scalar float to an integer using the rounding mode.|
cvtss2sd,cvtsd2ss|xmm,xmm/m|Convert between scalar single and double precision.|
kmovb,kmovw,kmovd,kmovq|k,k/m;k/m,k;k,r;r,k|AVX-512: move a mask register to or from a general register or memory.|
kortestb,kortestw,kortestd,kortestq|k,k|AVX-512: OR two mask registers and set ZF and CF.|ZF CF
ktestb,ktestw,ktestd,ktestq|k,k|AVX-512: AND two mask registers and set ZF and CF.|ZF CF
vpternlogd,vpternlogq|xmm,xmm,xmm/m,imm|AVX-512: bitwise ternary logic on three operands using an 8-bit truth table.|
vpbroadcastb,vpbroadcastw,vpbroadcastd,vpbroadcastq|xmm,xmm/m|AVX2: copy the low element into every lane of the destination.|
vbroadcastss,vbroadcastsd|xmm,m|AVX: copy one float from memory into every lane.|
vinserti128,vinsertf128|xmm,xmm,xmm/m128,imm|AVX: insert a 128-bit lane into a 256-bit register.|
vextracti128,vextractf128|xmm/m128,xmm,imm|AVX: extract a 128-bit lane from a 256-bit register.|
vperm2i128,vperm2f128|xmm,xmm,xmm/m128,imm|AVX2: select 128-bit lanes from two sources.|
vpermq|xmm,xmm/m256,imm|AVX2: permute 64-bit elements within a 256-bit register.|
pcmpistri,pcmpistrm|xmm,xmm/m128,imm|SSE4.2: compare two strings with implicit lengths. pcmpistri puts the index in ECX; pcmpistrm puts the mask in XMM0.|ZF SF CF OF
pcmpestri,pcmpestrm|xmm,xmm/m128,imm|SSE4.2: compare two strings with explicit lengths in EAX and EDX. pcmpestri puts the index in ECX; pcmpestrm puts the mask in XMM0.|ZF SF CF OF
movbe|r,m;m,r|Load or store a register with its bytes in reverse order (a byte swap during the move).|
pmuludq|xmm,xmm/m128|Multiply the unsigned 32-bit values in the low half of each 64-bit lane; store the 64-bit products.|
`;

export const sets = { x86: DATA };

// Fallback for x86 names without a line of their own: VEX (AVX) forms, SSE/AVX families, FMA, mask ops.
const FP_WORD = { ps: 'packed single-precision floats', pd: 'packed double-precision floats', ss: 'the low single-precision float', sd: 'the low double-precision float' };
const FP_VERB = { add: 'Add', sub: 'Subtract', mul: 'Multiply', div: 'Divide', min: 'Take the smaller of', max: 'Take the larger of', sqrt: 'Take the square root of', and: 'Bitwise AND of', andn: 'Bitwise AND-NOT of', or: 'Bitwise OR of', xor: 'Bitwise XOR of', rcp: 'Approximate the reciprocal of', rsqrt: 'Approximate the reciprocal square root of', hadd: 'Horizontally add pairs of', hsub: 'Horizontally subtract pairs of', addsub: 'Alternately subtract and add', round: 'Round', dp: 'Dot product of', unpckl: 'Interleave the low halves of', unpckh: 'Interleave the high halves of', blend: 'Blend', xorp: 'Bitwise XOR of', andp: 'Bitwise AND of', orp: 'Bitwise OR of' };
const PRED = { eq: 'equal', lt: 'less than', le: 'less than or equal', unord: 'unordered', neq: 'not equal', nlt: 'not less than', nle: 'not less than or equal', ord: 'ordered' };
const INT_T = { add: 'Add packed {}.', adds: 'Add packed {} with signed saturation.', addus: 'Add packed {} with unsigned saturation.', sub: 'Subtract packed {}.', subs: 'Subtract packed {} with signed saturation.', subus: 'Subtract packed {} with unsigned saturation.', mull: 'Multiply packed {}, keeping the low halves.', mulh: 'Multiply packed {}, keeping the high halves.', mulhu: 'Multiply packed unsigned {}, keeping the high halves.', madd: 'Multiply packed {} and add adjacent pairs.', min: 'Take the minimum of packed {}.', max: 'Take the maximum of packed {}.', avg: 'Average packed {}, rounding up.', cmpeq: 'Compare packed {} for equality; matches become all ones.', cmpgt: 'Compare packed {} for greater-than; matches become all ones.', sll: 'Shift each packed {} left (logical).', srl: 'Shift each packed {} right (logical).', sra: 'Shift each packed {} right (arithmetic).', unpckl: 'Interleave the low packed {} of two vectors.', unpckh: 'Interleave the high packed {} of two vectors.', pack: 'Pack packed {} with saturation into narrower elements.', sign: 'Multiply packed {} by the sign of the second operand.', abs: 'Take the absolute value of packed {}.', mul: 'Multiply packed {}.' };
const INT_ELEM = { b: 'bytes', w: 'words', d: 'doublewords', q: 'quadwords', dq: 'integers', ub: 'unsigned bytes', uw: 'unsigned words', sb: 'signed bytes', sw: 'signed words', ud: 'unsigned doublewords', uq: 'unsigned quadwords' };
const THREE_OP = /^(?:add|sub|mul|div|min|max|and|andn|or|xor|cmp|unpck|shuf|blend|hadd|hsub|dp|p(?:add|sub|mul|min|max|avg|cmp|and|or|xor|unpck|pack|sll|srl|sra|sign))/;

// Plain-English text for a legacy (non-VEX) name, or null.
function legacyText(m, look) {
  const ent = look(m);
  if (ent) return { d: ent[0].d, g: ent[0].g };
  let r;
  if ((r = /^(add|sub|mul|div|min|max|sqrt|and|andn|or|xor|cmp|rcp|rsqrt|hadd|hsub|addsub|round|dp|unpckl|unpckh|blend|xorp|andp|orp)(ps|pd|ss|sd)$/.exec(m))) return { d: FP_VERB[r[1]] + ' ' + FP_WORD[r[2]] + '.', g: '' };
  if ((r = /^cmp(eq|lt|le|unord|neq|nlt|nle|ord)(ps|pd|ss|sd)$/.exec(m))) return { d: 'Compare for ' + PRED[r[1]] + ' and build a mask for ' + FP_WORD[r[2]] + '.', g: '' };
  if ((r = /^p(add|sub|adds|subs|addus|subus|mull|mulh|mulhu|madd|min|max|avg|cmpeq|cmpgt|sll|srl|sra|unpckl|unpckh|pack|sign|abs|mul)(ub|uw|sb|sw|ud|uq|dq|b|w|d|q)?$/.exec(m))) return { d: INT_T[r[1]].replace('{}', r[2] ? INT_ELEM[r[2]] : 'elements'), g: '' };
  if ((r = /^pmov(s|z)x(bw|bd|bq|wd|wq|dq)$/.exec(m))) return { d: (r[1] === 's' ? 'Sign' : 'Zero') + '-extend packed elements of the source into wider elements.', g: '' };
  if ((r = /^pextr([bwdq])$/.exec(m))) return { d: 'Extract one element into a general-purpose register.', g: '' };
  if ((r = /^pinsr([bwdq])$/.exec(m))) return { d: 'Insert one element from a general-purpose register.', g: '' };
  if (/^cvt/.test(m)) return { d: 'Convert between integer and floating-point formats.', g: '' };
  if (/^mov(?:dqu|dqa)(?:8|16|32|64)?$/.test(m)) return { d: 'Copy a vector of packed integers (AVX-512 form, with optional masking).', g: '' };
  if (/^f(?:n?m)(?:add|sub|addsub|subadd)/.test(m)) return { d: 'Fused multiply-add family (FMA3): one rounding step.', g: '' };
  if (/^k(?:mov|and|or|xor|not|add|shift|test|ortest)/.test(m)) return { d: 'AVX-512 mask-register operation.', g: '' };
  if (/^(?:vp|p)?broadcast/.test(m)) return { d: 'Copy one element into every lane of the destination.', g: '' };
  return null;
}

// Called by the core when a name has no line of its own. Returns an entry {f, d, g} or null.
export function fallback(mnem, look) {
  if (mnem.charCodeAt(0) === 118 && mnem.length > 2 && !look(mnem)) {
    const leg = mnem.slice(1);
    const t = legacyText(leg, look);
    if (!t) return null;
    if (leg.charCodeAt(0) === 102) return { f: [], d: t.d, g: t.g };          // VFMADD...: FMA text as is
    const tag = /\d$/.test(leg) ? 'AVX-512 form of ' : THREE_OP.test(leg) ? 'AVX: three-operand form of ' : 'AVX (VEX) form of ';
    return { f: [], d: tag + leg.toUpperCase() + '. ' + t.d, g: t.g };
  }
  const t = legacyText(mnem, look);
  return t ? { f: [], d: t.d, g: t.g } : null;
}
