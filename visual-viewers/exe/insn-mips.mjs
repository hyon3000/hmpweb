// HMP executable viewer: short notes for MIPS (32/64-bit) and PowerPC instructions (MIT). Wording is original.
// Data line: names|forms|description|flags. Operands are generic register and immediate names.
// Loaded only when a MIPS or PowerPC instruction is hovered (see insn-help.mjs).
const DATA_MIPS = `
addu|rd,rs,rt|Add two 32-bit values; overflow is ignored.|
add|rd,rs,rt|Add two 32-bit values; traps on signed overflow.|
addiu|rt,rs,imm|Add a signed immediate; overflow is ignored.|
addi|rt,rs,imm|Add a signed immediate; traps on signed overflow.|
daddu,daddiu|rd,rs,rt|64-bit add without overflow trap (MIPS64).|
subu|rd,rs,rt|Subtract two 32-bit values; overflow is ignored.|
sub|rd,rs,rt|Subtract two 32-bit values; traps on overflow.|
lw|rt,imm(rs)|Load a 32-bit word from memory.|
lh,lhu|rt,imm(rs)|Load a halfword from memory (sign- or zero-extended).|
lb,lbu|rt,imm(rs)|Load a byte from memory (sign- or zero-extended).|
lwl,lwr|rt,imm(rs)|Load a partial word (unaligned access pair).|
ld|rt,imm(rs)|Load a 64-bit doubleword (MIPS64).|
sw|rt,imm(rs)|Store a 32-bit word to memory.|
sh|rt,imm(rs)|Store a halfword to memory.|
sb|rt,imm(rs)|Store a byte to memory.|
sd|rt,imm(rs)|Store a 64-bit doubleword (MIPS64).|
lui|rt,imm|Load a 16-bit immediate into the upper half of a register.|
ori|rt,rs,imm|Bitwise OR with a zero-extended immediate.|
andi|rt,rs,imm|Bitwise AND with a zero-extended immediate.|
xori|rt,rs,imm|Bitwise exclusive OR with a zero-extended immediate.|
and|rd,rs,rt|Bitwise AND of two registers.|
or|rd,rs,rt|Bitwise OR of two registers.|
xor|rd,rs,rt|Bitwise exclusive OR of two registers.|
nor|rd,rs,rt|Bitwise NOR of two registers.|
slt,sltu|rd,rs,rt|Set rd to 1 if rs is less than rt (signed or unsigned), else 0.|
slti,sltiu|rt,rs,imm|Set rt to 1 if rs is less than the immediate, else 0.|
sll|rd,rt,sa|Shift left logical by a constant (sll $0,$0,0 is nop).|
srl|rd,rt,sa|Shift right logical by a constant.|
sra|rd,rt,sa|Shift right arithmetic by a constant.|
sllv|rd,rt,rs|Shift left logical by a register amount.|
srlv|rd,rt,rs|Shift right logical by a register amount.|
srav|rd,rt,rs|Shift right arithmetic by a register amount.|
jal|label|Jump and link: call a subroutine; $ra gets the return address.|
jalr|rs;rd,rs|Jump and link to a register.|
jr|rs|Jump to the address in a register (return when rs is $ra).|
j|label|Jump to a target inside the same 256 MB region.|
beq|rs,rt,label|Branch if equal.|
bne|rs,rt,label|Branch if not equal.|
beqz,bnez|rs,label|Pseudo: branch if the register is (not) zero.|
blez,bgtz|rs,label|Branch if less than or equal to zero, or greater than zero.|
bltz,bgez|rs,label|Branch if less than zero, or greater than or equal to zero.|
bltzal,bgezal|rs,label|Branch and link if less than (or greater or equal) zero.|
b|label|Pseudo: unconditional branch (beq $0,$0).|
syscall|code|System call: enter the kernel with arguments in registers.|
break|code|Breakpoint trap for debuggers.|
nop||No operation (encoded as sll $0,$0,0).|
move|rd,rs|Pseudo: copy a register (addu rd, $0, rs).|
mult,multu|rs,rt|Multiply; the 64-bit result goes to HI and LO.|
div,divu|rs,rt|Divide; quotient in LO, remainder in HI.|
mfhi,mflo|rd|Copy HI (or LO) into a register.|
mthi,mtlo|rs|Copy a register into HI (or LO).|
mul|rd,rs,rt|Multiply and keep the low 32 bits.|
movz,movn|rd,rs,rt|Copy rs to rd if rt is zero (or non-zero).|
teq,tne|rs,rt|Trap if the two registers are equal (or not equal).|
sync||Memory barrier: order earlier and later memory accesses.|
eret||Return from an exception (privileged).|
mfc0,mtc0|rt,rd|Move to or from a coprocessor 0 (system) register.|
lwc1,swc1|ft,imm(rs)|Load or store a floating-point word.|
ldc1,sdc1|ft,imm(rs)|Load or store a floating-point doubleword.|
add.s,add.d|fd,fs,ft|Floating-point add.|
sub.s,sub.d|fd,fs,ft|Floating-point subtract.|
mul.s,mul.d|fd,fs,ft|Floating-point multiply.|
div.s,div.d|fd,fs,ft|Floating-point divide.|
ll,sc|rt,imm(rs)|Load linked and store conditional: atomic read-modify-write.|
.word,.byte||Raw data that is not a known instruction.|
`;
const DATA_PPC = `
li|rd,imm|Pseudo: load a small immediate (addi rd, 0, imm).|
lis|rd,imm|Pseudo: load an immediate into the upper 16 bits (addis rd, 0, imm).|
addi|rd,ra,imm|Add a signed immediate; the value 0 in ra means zero, not r0.|
addis|rd,ra,imm|Add a signed immediate shifted left by 16 bits.|
add|rd,ra,rb|Add two registers.|
subf|rd,ra,rb|Subtract ra from rb (rd = rb - ra).|
mr|ra,rs|Pseudo: copy a register (or rd, rs, rs).|
lwz,lwzu|rt,d(ra)|Load a 32-bit word (lwzu also updates ra).|
stw,stwu|rs,d(ra)|Store a 32-bit word (stwu also updates ra, used for stack frames).|
lbz,lbzu|rt,d(ra)|Load an unsigned byte.|
stb,stbu|rs,d(ra)|Store the low byte.|
lhz,lha|rt,d(ra)|Load a halfword (zero- or sign-extended).|
sth|rs,d(ra)|Store the low halfword.|
ld,std|rt,d(ra)|Load or store a 64-bit doubleword (64-bit mode).|
lmw,stmw|rt,d(ra)|Load or store multiple words from a register onward.|
ori,oris|ra,rs,imm|OR with an immediate (oris: shifted by 16 bits). ori 0,0,0 is nop.|
andi.,andis.|ra,rs,imm|AND with an immediate and set CR0.|
xori,xoris|ra,rs,imm|Exclusive OR with an immediate.|
and,or,xor|ra,rs,rb|Bitwise AND, OR or XOR of two registers (or rd on OR is a move).|
rlwinm|ra,rs,sh,mb,me|Rotate left and mask: the general bit-field operation.|
slwi,srwi|ra,rs,n|Pseudo: shift left or right by an immediate (rlwinm form).|
extsb,extsh,extsw|ra,rs|Sign-extend a byte, halfword or word.|
cntlzw|ra,rs|Count the leading zero bits of a word.|
mullw|rd,ra,rb|Multiply and keep the low 32 bits.|
divw,divwu|rd,ra,rb|Divide, signed or unsigned.|
cmpwi,cmpw|crfD,ra,imm;crfD,ra,rb|Compare two values (signed) and set a CR field.|
cmplwi,cmplw|crfD,ra,imm;crfD,ra,rb|Compare two values (unsigned) and set a CR field.|
cmpdi,cmpd|crfD,ra,imm;crfD,ra,rb|Compare two 64-bit values (signed).|
b,ba,bl,bla|label|Branch (bl: call, LR gets the return address).|
bc,bca,bcl|bo,bi,label|Conditional branch on a CR bit and the CTR.|
beq,bne,blt,bgt,ble,bge|crN,label|Pseudo: conditional branch on a CR field.|
bdnz,bdz|label|Decrement CTR and branch if it is not (or is) zero.|
blr||Return: branch to the address in the link register.|
bctr||Branch to the address in the count register (indirect jump).|
bctrl||Branch to the count register and link (indirect call).|
mflr,mtlr|rd;lr,rs|Copy the link register to (or from) a general register.|
mfctr,mtctr|rd;ctr,rs|Copy the count register to (or from) a general register.|
mfspr,mtspr|rd,spr|Move to or from a special-purpose register.|
mfcr,mtcrf|rd;crm,rs|Move the condition register to (or from) a general register.|
sc||Syscall: enter the operating system.|
sync,lwsync,isync||Memory or instruction synchronization barrier.|
lwarx,stwcx.|rt,ra,rb|Load-reserved and store-conditional word (atomic update).|
nop||No operation (ori 0,0,0).|
dcbt,dcbst|ra,rb|Data cache hint or flush.|
icbi|ra,rb|Invalidate an instruction cache block.|
.long,.word,.byte||Raw data that is not a known instruction.|
`;

export const sets = { mips: DATA_MIPS, ppc: DATA_PPC };
