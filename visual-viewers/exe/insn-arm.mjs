// HMP executable viewer: short notes for 32-bit ARM, Thumb and Thumb-2 instructions (MIT). Wording is original.
// Data line: names|forms|description|flags. Operand names are generic: Rd/Rn/Rm registers, #imm immediates, [..] memory, {..} lists.
// Loaded only when an ARM or Thumb instruction is hovered (see insn-help.mjs).
const DATA = `
mov,movs|Rd,Rm;Rd,#imm|Copy a register or an immediate value into a register.|
movw|Rd,#imm16|Load a 16-bit immediate into the low half of a register and clear the high half.|
movt|Rd,#imm16|Load a 16-bit immediate into the high half of a register, keeping the low half.|
mvn,mvns|Rd,Rm;Rd,#imm|Move the bitwise NOT of the operand into a register.|
add|Rd,Rn,Rm;Rd,Rn,#imm;Rd,Rm;Rd,#imm|Add two values and store the sum.|
adds|Rd,Rn,Rm;Rd,Rn,#imm;Rd,Rm;Rd,#imm|Add two values and store the sum, setting the flags.|N Z C V
addw|Rd,Rn,#imm12|Add a 12-bit immediate (Thumb-2 wide form, no flags).|
sub|Rd,Rn,Rm;Rd,Rn,#imm;Rd,Rm,#imm|Subtract the second operand from the first.|
subs|Rd,Rn,Rm;Rd,Rn,#imm;Rd,Rm,#imm|Subtract the second operand from the first, setting the flags.|N Z C V
subw|Rd,Rn,#imm12|Subtract a 12-bit immediate (Thumb-2 wide form, no flags).|
rsb,rsbs|Rd,Rn,Rm;Rd,Rn,#imm|Reverse subtract: the second operand minus the first.|
adc,adcs|Rd,Rn,Rm;Rd,Rn,#imm|Add two values plus the carry flag.|
sbc,sbcs|Rd,Rn,Rm;Rd,Rn,#imm|Subtract with borrow (carry flag used as NOT borrow).|
rsc,rscs|Rd,Rn,Rm|Reverse subtract with carry.|
and,ands|Rd,Rn,Rm;Rd,Rn,#imm|Bitwise AND of two values.|
orr,orrs|Rd,Rn,Rm;Rd,Rn,#imm|Bitwise OR of two values.|
eor,eors|Rd,Rn,Rm;Rd,Rn,#imm|Bitwise exclusive OR of two values.|
bic,bics|Rd,Rn,Rm;Rd,Rn,#imm|Bit clear: AND the first with the NOT of the second.|
cmp|Rn,Rm;Rn,#imm|Compare by subtracting; only the flags change.|N Z C V
cmn|Rn,Rm;Rn,#imm|Compare negative: add and set flags only.|N Z C V
tst|Rn,Rm;Rn,#imm|Bitwise AND and set flags only.|N Z C
teq|Rn,Rm;Rn,#imm|Bitwise exclusive OR and set flags only.|N Z C
ldr|Rt,[Rn,#imm];Rt,[Rn,Rm];Rt,label|Load a 32-bit word from memory into a register.|
ldrb|Rt,[Rn,#imm];Rt,[Rn,Rm]|Load an unsigned byte from memory into a register.|
ldrh|Rt,[Rn,#imm];Rt,[Rn,Rm]|Load an unsigned halfword from memory into a register.|
ldrsb|Rt,[Rn,#imm];Rt,[Rn,Rm]|Load a signed byte from memory, sign-extended.|
ldrsh|Rt,[Rn,#imm];Rt,[Rn,Rm]|Load a signed halfword from memory, sign-extended.|
ldrd|Rt,Rt2,[Rn,#imm]|Load a pair of 32-bit words from memory.|
ldrex,ldrexb,ldrexh|Rt,[Rn]|Load exclusive: start an exclusive access for a later store.|
str|Rt,[Rn,#imm];Rt,[Rn,Rm]|Store a 32-bit register to memory.|
strb|Rt,[Rn,#imm];Rt,[Rn,Rm]|Store the low byte of a register to memory.|
strh|Rt,[Rn,#imm];Rt,[Rn,Rm]|Store the low halfword of a register to memory.|
strd|Rt,Rt2,[Rn,#imm]|Store a pair of 32-bit registers to memory.|
strex,strexb,strexh|Rd,Rt,[Rn]|Store exclusive: succeeds only if the exclusive access is still valid (Rd = 0).|
ldm,ldmia,ldmib,ldmda,ldmdb,ldmfd,ldmea|Rn,{reglist}|Load a list of registers from consecutive memory words.|
stm,stmia,stmib,stmda,stmdb,stmfd,stmea|Rn,{reglist}|Store a list of registers to consecutive memory words.|
push|{reglist}|Push registers onto the stack (store them and lower SP).|
pop|{reglist}|Pop registers from the stack (load them and raise SP).|
vpush|{reglist}|Push floating-point registers onto the stack.|
vpop|{reglist}|Pop floating-point registers from the stack.|
b|label|Branch to the target label.|
bl|label|Branch with link: call the subroutine; LR gets the return address.|
bx|Rm|Branch to the address in a register; bit 0 selects Thumb state.|
blx|Rm;label|Branch with link and exchange: call a register or label, switching state if needed.|
beq|label|Branch if equal (Z = 1).|Z
bne|label|Branch if not equal (Z = 0).|Z
bcs,bhs|label|Branch if carry set or unsigned higher or same (C = 1).|C
bcc,blo|label|Branch if carry clear or unsigned lower (C = 0).|C
bmi|label|Branch if negative (N = 1).|N
bpl|label|Branch if positive or zero (N = 0).|N
bvs|label|Branch if overflow (V = 1).|V
bvc|label|Branch if no overflow (V = 0).|V
bhi|label|Branch if unsigned higher (C = 1 and Z = 0).|C Z
bls|label|Branch if unsigned lower or same (C = 0 or Z = 1).|C Z
bge|label|Branch if signed greater or equal (N = V).|N V
blt|label|Branch if signed less than (N != V).|N V
bgt|label|Branch if signed greater than (Z = 0 and N = V).|N V Z
ble|label|Branch if signed less or equal (Z = 1 or N != V).|N V Z
cbz|Rn,label|Compare and branch if zero (Thumb).|
cbnz|Rn,label|Compare and branch if not zero (Thumb).|
tbb,tbh|[Rn,Rm]|Table branch: jump by a byte or halfword offset from a table.|
it,itt,ite,itte,itet,itee,ittt,itte|cond|If-Then block: the next instructions run only when the condition holds.|
mul,muls|Rd,Rn,Rm|Multiply two 32-bit values; keep the low 32 bits.|
mla,mls|Rd,Rn,Rm,Ra|Multiply and accumulate (or subtract) into Ra.|
umull,smull|RdLo,RdHi,Rn,Rm|Multiply two 32-bit values into a 64-bit result (unsigned or signed).|
umlal,smlal|RdLo,RdHi,Rn,Rm|Multiply and add a 64-bit value (unsigned or signed).|
udiv,sdiv|Rd,Rn,Rm|Divide (unsigned or signed); the quotient is truncated.|
clz|Rd,Rm|Count the leading zero bits of a register.|
rev|Rd,Rm|Reverse the byte order of a 32-bit word.|
rev16|Rd,Rm|Reverse the byte order inside each halfword.|
revsh|Rd,Rm|Reverse the bytes of the low halfword and sign-extend it.|
rbit|Rd,Rm|Reverse the order of the bits in a register.|
ubfx|Rd,Rn,#lsb,#width|Copy an unsigned bit field into the low bits of a register.|
sbfx|Rd,Rn,#lsb,#width|Copy a signed bit field into the low bits, sign-extended.|
bfi|Rd,Rn,#lsb,#width|Copy the low bits of a register into a bit field of the destination.|
bfc|Rd,#lsb,#width|Clear a bit field in a register.|
sxtb,sxth|Rd,Rm|Sign-extend a byte or halfword to 32 bits.|
uxtb,uxth|Rd,Rm|Zero-extend a byte or halfword to 32 bits.|
lsl,lsls|Rd,Rm,#imm;Rd,Rn,Rm|Logical shift left.|
lsr,lsrs|Rd,Rm,#imm;Rd,Rn,Rm|Logical shift right.|
asr,asrs|Rd,Rm,#imm;Rd,Rn,Rm|Arithmetic shift right (sign bit copied in).|
ror,rors|Rd,Rm,#imm;Rd,Rn,Rm|Rotate right.|
svc,swi|#imm|Supervisor call: enter the OS kernel (system call).|
bkpt|#imm|Breakpoint: stop in the debugger.|
udf|#imm|Permanently undefined instruction (raises a fault).|
nop||Nop with no effect (hint).|
wfi||Wait for an interrupt (sleep until one arrives).|
wfe||Wait for an event (low-power wait).|
sev||Send an event to all processors.|
dmb|option|Data memory barrier: order memory accesses.|
dsb|option|Data synchronization barrier: wait until earlier accesses finish.|
isb|option|Instruction synchronization barrier: refetch the pipeline.|
mrs|Rd,spec_reg|Read a special register (CPSR, APSR, PRIMASK and so on) into a register.|
msr|spec_reg,Rn|Write a register to a special register.|
adr|Rd,label|Form an address relative to the PC.|
ldr.w|Rt,[Rn,#imm]|Wide Thumb-2 load of a 32-bit word.|
vldr|Dd,[Rn,#imm]|Load one floating-point register from memory.|
vstr|Dd,[Rn,#imm]|Store one floating-point register to memory.|
vmov|Dd,Rt;Sd,Sm;Dd,Dm|Move between floating-point and core registers, or between FP registers.|
vadd|Dd,Dn,Dm|Floating-point add.|
vsub|Dd,Dn,Dm|Floating-point subtract.|
vmul|Dd,Dn,Dm|Floating-point multiply.|
vdiv|Dd,Dn,Dm|Floating-point divide.|
vsqrt|Dd,Dm|Floating-point square root.|
vneg,vabs|Dd,Dm|Floating-point negate or absolute value.|
vcmp,vcmpe|Dd,Dm|Floating-point compare; the flags are set in FPSCR (use VMRS).|
vmrs|Rt,fpscr|Copy the FP status register to a core register or to the flags.|
vcvt|Dd,Dm|Convert between floating-point and integer or between float precisions.|
vmla,vmls|Dd,Dn,Dm|Floating-point multiply and accumulate (or subtract).|
pld|[Rn,#imm]|Preload data into the cache (hint).|
ldc,stc|coproc,CRd,[Rn]|Coprocessor load or store.|
mcr,mrc|coproc,opc1,Rt,CRn,CRm,opc2|Move between a core register and a coprocessor register.|
setend|endian|Set the data endianness (BE or LE).|
cps,cpsid,cpsie|flags|Change the processor state (enable or disable interrupts).|
ssat,usat|Rd,#bits,Rn|Saturate a value to a signed or unsigned range.|
pkhbt,pkhtb|Rd,Rn,Rm|Pack a halfword from each operand into one register.|
ldrt,strt,ldrbt,strbt|Rt,[Rn,#imm]|Load or store with the user-mode privilege check.|
.word,.byte||Raw data that is not a known instruction.|
`;

export const sets = { arm: DATA };

const COND = ['eq', 'ne', 'cs', 'hs', 'cc', 'lo', 'mi', 'pl', 'vs', 'vc', 'hi', 'ls', 'ge', 'lt', 'gt', 'le'];
const CONDTXT = { eq: 'equal (Z = 1)', ne: 'not equal (Z = 0)', cs: 'carry set (C = 1)', hs: 'carry set (C = 1)', cc: 'carry clear (C = 0)', lo: 'carry clear (C = 0)', mi: 'negative (N = 1)', pl: 'positive or zero (N = 0)', vs: 'overflow (V = 1)', vc: 'no overflow (V = 0)', hi: 'unsigned higher', ls: 'unsigned lower or same', ge: 'signed greater or equal', lt: 'signed less than', gt: 'signed greater than', le: 'signed less or equal' };

// Names not listed: strip the Thumb width suffix, the condition code (for example ADDEQ) or the S suffix.
export function fallback(mnem, look) {
  let m = mnem;
  if (m.endsWith('.w') || m.endsWith('.n')) { m = m.slice(0, -2); const e = look(m); if (e) return e[0]; }
  if (m.length > 2 && COND.indexOf(m.slice(-2)) >= 0) {
    const c = m.slice(-2), base = look(m.slice(0, -2));
    if (base) return { f: base[0].f, d: base[0].d + ' Runs only if ' + CONDTXT[c] + '.', g: base[0].g };
  }
  if (m.length > 1 && m.endsWith('s')) {
    const base = look(m.slice(0, -1));
    if (base) return { f: base[0].f, d: base[0].d, g: 'N Z C V (set by the S suffix)' };
  }
  return null;
}
