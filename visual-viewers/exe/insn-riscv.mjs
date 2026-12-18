// HMP executable viewer: short notes for RISC-V (RV32/RV64, common extensions and compressed forms) (MIT). Wording is original.
// Data line: names|forms|description|flags. Operands are generic: rd/rs1/rs2 registers, imm immediates, imm(rs1) memory.
// Loaded only when a RISC-V instruction is hovered (see insn-help.mjs).
const DATA = `
add|rd,rs1,rs2|Add two registers.|
addi|rd,rs1,imm|Add a 12-bit signed immediate to a register.|
addw|rd,rs1,rs2|Add two 32-bit values and sign-extend the result to 64 bits (RV64).|
addiw|rd,rs1,imm|Add a 12-bit immediate to a 32-bit value (RV64).|
sub|rd,rs1,rs2|Subtract the second register from the first.|
subw|rd,rs1,rs2|Subtract two 32-bit values and sign-extend the result (RV64).|
lui|rd,imm|Load a 20-bit immediate into the upper bits of a register.|
auipc|rd,imm|Add a 20-bit upper immediate to the PC (position-independent addressing).|
jal|rd,label|Jump and link: store the return address in rd and jump.|
jalr|rd,imm(rs1)|Jump and link to a register address plus offset.|
j|label|Pseudo: jump to a label (jal with rd = x0).|
jr|rs|Pseudo: jump to the address in a register.|
ret||Pseudo: return from a subroutine (jalr x0, 0(ra)).|
call|label|Pseudo: call a far function (auipc plus jalr).|
tail|label|Pseudo: tail call a far function.|
li|rd,imm|Pseudo: load an immediate value into a register.|
la|rd,label|Pseudo: load the address of a symbol.|
mv|rd,rs|Pseudo: copy a register (addi rd, rs, 0).|
nop||Pseudo: no operation (addi x0, x0, 0).|
not|rd,rs|Pseudo: bitwise NOT of a register (xori rd, rs, -1).|
neg|rd,rs|Pseudo: negate a register (sub rd, x0, rs).|
seqz|rd,rs|Pseudo: set to 1 if the register equals zero.|
snez|rd,rs|Pseudo: set to 1 if the register is not zero.|
sltz,sgtz|rd,rs|Pseudo: set if less than zero or greater than zero.|
beq|rs1,rs2,label|Branch if equal.|
bne|rs1,rs2,label|Branch if not equal.|
blt|rs1,rs2,label|Branch if less than (signed).|
bge|rs1,rs2,label|Branch if greater than or equal (signed).|
bltu|rs1,rs2,label|Branch if less than (unsigned).|
bgeu|rs1,rs2,label|Branch if greater than or equal (unsigned).|
beqz,bnez|rs,label|Pseudo: branch if the register is (not) zero.|
bgez,bltz,blez,bgtz|rs,label|Pseudo: branch comparing a register with zero.|
bgt,ble,bgtu,bleu|rs1,rs2,label|Pseudo: branch with the operands swapped.|
lb,lbu|rd,imm(rs1)|Load a byte from memory (sign- or zero-extended).|
lh,lhu|rd,imm(rs1)|Load a halfword from memory (sign- or zero-extended).|
lw|rd,imm(rs1)|Load a 32-bit word from memory.|
lwu|rd,imm(rs1)|Load a 32-bit word and zero-extend it (RV64).|
ld|rd,imm(rs1)|Load a 64-bit doubleword from memory (RV64).|
sb|rs2,imm(rs1)|Store the low byte of a register to memory.|
sh|rs2,imm(rs1)|Store the low halfword of a register to memory.|
sw|rs2,imm(rs1)|Store a 32-bit word to memory.|
sd|rs2,imm(rs1)|Store a 64-bit doubleword to memory (RV64).|
slli,slliw|rd,rs1,shamt|Shift left logical by an immediate.|
srli,srliw|rd,rs1,shamt|Shift right logical by an immediate.|
srai,sraiw|rd,rs1,shamt|Shift right arithmetic by an immediate.|
sll,sllw|rd,rs1,rs2|Shift left logical by a register amount.|
srl,srlw|rd,rs1,rs2|Shift right logical by a register amount.|
sra,sraw|rd,rs1,rs2|Shift right arithmetic by a register amount.|
xor,xori|rd,rs1,rs2;rd,rs1,imm|Bitwise exclusive OR.|
or,ori|rd,rs1,rs2;rd,rs1,imm|Bitwise OR.|
and,andi|rd,rs1,rs2;rd,rs1,imm|Bitwise AND.|
slt,sltu|rd,rs1,rs2|Set rd to 1 if rs1 is less than rs2 (signed or unsigned), else 0.|
slti,sltiu|rd,rs1,imm|Set rd to 1 if rs1 is less than the immediate, else 0.|
mul,mulw|rd,rs1,rs2|Multiply and keep the low bits (M extension).|
mulh,mulhu,mulhsu|rd,rs1,rs2|Multiply and keep the high bits (M extension).|
div,divu,divw,divuw|rd,rs1,rs2|Divide, signed or unsigned (M extension).|
rem,remu,remw,remuw|rd,rs1,rs2|Remainder of a division (M extension).|
ecall||Environment call: request service from the OS or firmware.|
ebreak||Environment break: trap to the debugger.|
fence|pred,succ|Memory ordering fence.|
fence.i||Synchronize instruction and data memory (after writing code).|
csrr|rd,csr|Pseudo: read a control and status register.|
csrw,csrs,csrc|csr,rs|Pseudo: write, set or clear bits of a control and status register.|
csrrw,csrrs,csrrc|rd,csr,rs1|Atomically read and update a control and status register.|
csrrwi,csrrsi,csrrci|rd,csr,uimm|Atomically read and update a CSR with a 5-bit immediate.|
flw,fld|fd,imm(rs1)|Load a single or double floating-point value from memory.|
fsw,fsd|fs2,imm(rs1)|Store a single or double floating-point value to memory.|
fadd.s,fadd.d|fd,fs1,fs2|Floating-point add.|
fsub.s,fsub.d|fd,fs1,fs2|Floating-point subtract.|
fmul.s,fmul.d|fd,fs1,fs2|Floating-point multiply.|
fdiv.s,fdiv.d|fd,fs1,fs2|Floating-point divide.|
fsqrt.s,fsqrt.d|fd,fs1|Floating-point square root.|
fmv.x.w,fmv.w.x,fmv.x.d,fmv.d.x|rd,fs|Move bits between an integer and a floating-point register.|
fmv.s,fmv.d|fd,fs|Pseudo: copy a floating-point register.|
feq.s,flt.s,fle.s,feq.d,flt.d,fle.d|rd,fs1,fs2|Floating-point comparison, result in an integer register.|
fcvt.w.s,fcvt.wu.s,fcvt.l.s,fcvt.lu.s,fcvt.w.d,fcvt.l.d|rd,fs|Convert a float to an integer.|
fcvt.s.w,fcvt.d.w,fcvt.s.l,fcvt.d.l|fd,rs|Convert an integer to a floating-point value.|
fcvt.s.d,fcvt.d.s|fd,fs|Convert between single and double precision.|
amoadd.w,amoadd.d|rd,rs2,(rs1)|Atomic fetch-and-add on memory.|
amoswap.w,amoswap.d|rd,rs2,(rs1)|Atomic swap with memory.|
lr.w,lr.d|rd,(rs1)|Load-reserved: start an atomic read-modify-write.|
sc.w,sc.d|rd,rs2,(rs1)|Store-conditional: rd = 0 if the store succeeded.|
c.addi,c.addiw|rd,imm|Compressed add of a small immediate.|
c.li|rd,imm|Compressed: load a small immediate.|
c.lui|rd,imm|Compressed: load a small upper immediate.|
c.addi16sp|imm|Compressed: add a multiple of 16 to the stack pointer.|
c.addi4spn|rd,imm|Compressed: add a scaled immediate to the stack pointer.|
c.mv|rd,rs|Compressed: copy a register.|
c.add|rd,rs|Compressed: add two registers.|
c.sub|rd,rs|Compressed: subtract two registers.|
c.lw|rd,imm(rs1)|Compressed: load a 32-bit word, sign-extended into the register.|
c.ld|rd,imm(rs1)|Compressed: load a 64-bit doubleword (RV64).|
c.sw|rs2,imm(rs1)|Compressed: store the low 32 bits of a register.|
c.sd|rs2,imm(rs1)|Compressed: store a 64-bit doubleword (RV64).|
c.lwsp|rd,imm(sp)|Compressed: load a 32-bit word from the stack.|
c.ldsp|rd,imm(sp)|Compressed: load a 64-bit doubleword from the stack (RV64).|
c.swsp|rs2,imm(sp)|Compressed: store the low 32 bits of a register to the stack.|
c.sdsp|rs2,imm(sp)|Compressed: store a 64-bit doubleword to the stack (RV64).|
c.j|label|Compressed jump.|
c.jr|rs|Compressed: jump to a register.|
c.jalr|rs|Compressed: jump and link to a register.|
c.beqz,c.bnez|rs,label|Compressed: branch if the register is (not) zero.|
c.slli,c.srli,c.srai|rd,shamt|Compressed shift by an immediate.|
c.andi|rd,imm|Compressed AND with an immediate.|
c.and,c.or,c.xor|rd,rs|Compressed bitwise operation.|
c.nop||Compressed no operation.|
c.ebreak||Compressed environment break.|
.word,.half,.byte||Raw data that is not a known instruction.|
`;

export const sets = { riscv: DATA };

// Names not listed: floating-point or atomic suffix variants of a listed base name.
export function fallback(mnem, look) {
  const base = mnem.replace(/\.(?:[sdwl]|d|s|w|l|x|wu|lu|dx)$/, '');
  if (base !== mnem) { const e = look(base); if (e) return { f: e[0].f, d: e[0].d, g: '' }; }
  return null;
}
