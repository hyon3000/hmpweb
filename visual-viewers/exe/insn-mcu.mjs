// HMP executable viewer: short notes for microcontroller and 8-bit CPU instructions (MIT). Wording is original.
// Covers AVR, PIC (12/16/18), Intel 8051, Zilog Z80 and MOS 6502 / 65C02, using the mnemonics the built-in MCU disassembler emits.
// Data line: names|forms|description|flags. Operand names are generic (Rd, Rr, K, k, f, d, #imm, rel, and so on).
// Loaded only when a microcontroller instruction is hovered (see insn-help.mjs).
const DATA_AVR = `
adc|Rd,Rr|Add two registers with the carry flag.|H S V N Z C
add|Rd,Rr|Add two registers.|H S V N Z C
adiw|Rd,K|Add a 6-bit constant to a 16-bit register pair.|S V N Z C
and|Rd,Rr|Logical AND of two registers.|S V N Z
andi|Rd,K|AND a register with an 8-bit constant (registers 16 to 31 only).|S V N Z
asr|Rd|Arithmetic shift right by one bit.|S V N Z C
bld|Rd,b|Copy the T flag into one bit of a register.|
brcc,brsh|k|Branch if the carry flag is clear.|reads C
brcs,brlo|k|Branch if the carry flag is set.|reads C
breq|k|Branch if equal (Z = 1).|reads Z
brne|k|Branch if not equal (Z = 0).|reads Z
brge|k|Branch if greater or equal, signed (S = 0).|reads S
brlt|k|Branch if less than, signed (S = 1).|reads S
brmi|k|Branch if minus (N = 1).|reads N
brpl|k|Branch if plus (N = 0).|reads N
brhc|k|Branch if the half-carry flag is clear.|reads H
brhs|k|Branch if the half-carry flag is set.|reads H
brid|k|Branch if interrupts are disabled.|reads I
brie|k|Branch if interrupts are enabled.|reads I
brtc|k|Branch if the T flag is clear.|reads T
brts|k|Branch if the T flag is set.|reads T
brvc|k|Branch if the overflow flag is clear.|reads V
brvs|k|Branch if the overflow flag is set.|reads V
bst|Rd,b|Copy one bit of a register into the T flag.|T
call|k|Call a subroutine at a 22-bit address.|
cbi|A,b|Clear one bit in an I/O register (addresses 0 to 31).|
clc||Clear the carry flag.|C
clh||Clear the half-carry flag.|H
cli||Clear the global interrupt flag (disable interrupts).|I
cln||Clear the negative flag.|N
cls||Clear the sign flag.|S
clt||Clear the T flag.|T
clv||Clear the overflow flag.|V
clz||Clear the zero flag.|Z
clr|Rd|Clear a register (EOR Rd,Rd).|S V N Z
com|Rd|One's complement of a register.|S V N Z C
cp|Rd,Rr|Compare two registers (subtract, flags only).|H S V N Z C
cpc|Rd,Rr|Compare two registers with the carry flag.|H S V N Z C
cpi|Rd,K|Compare a register with an 8-bit constant (registers 16 to 31).|H S V N Z C
cpse|Rd,Rr|Skip the next instruction if the registers are equal.|
dec|Rd|Decrement a register by one.|S V N Z
des|K|DES round step (AVR with the DES extension).|
eicall||Indirect call through Z with the extended EIND byte.|
eijmp||Indirect jump through Z with the extended EIND byte.|
elpm|Rd,Z|Load program memory using RAMPZ as the high address byte.|
eor|Rd,Rr|Exclusive OR of two registers.|S V N Z
fmul|Rd,Rr|Unsigned fractional multiply of two registers.|Z C
fmuls|Rd,Rr|Signed fractional multiply of two registers.|Z C
fmulsu|Rd,Rr|Signed times unsigned fractional multiply.|Z C
icall||Indirect call through the Z register.|
ijmp||Indirect jump through the Z register.|
in|Rd,A|Read an I/O register into a register.|
inc|Rd|Increment a register by one.|S V N Z
jmp|k|Jump to a 22-bit address.|
lac|Z,Rd|Load and clear: XOR the bits of Rd into memory (XMEGA).|
las|Z,Rd|Load and set: OR the bits of Rd into memory (XMEGA).|
lat|Z,Rd|Load and toggle: XOR the memory byte with Rd (XMEGA).|
ld|Rd,X|Load a register from data memory through a pointer (X, Y or Z, optionally with post-increment).|
ldd|Rd,Y+q|Load a register from memory at a pointer plus displacement.|
ldi|Rd,K|Load an 8-bit constant into a register (registers 16 to 31).|
lds|Rd,k|Load a register from a 16-bit data address.|
lpm|Rd,Z|Load one byte of program memory at Z.|
lsl|Rd|Logical shift left by one (ADD Rd,Rd).|H S V N Z C
lsr|Rd|Logical shift right by one bit.|S V N Z C
mov|Rd,Rr|Copy a register to another register.|
movw|Rd,Rr|Copy a register pair.|
mul|Rd,Rr|Unsigned multiply; the 16-bit result goes to R1:R0.|Z C
muls|Rd,Rr|Signed multiply of two registers 16 to 31.|Z C
mulsu|Rd,Rr|Signed times unsigned multiply.|Z C
neg|Rd|Two's complement of a register.|H S V N Z C
nop||No operation (one cycle).|
or|Rd,Rr|Logical OR of two registers.|S V N Z
ori|Rd,K|OR a register with an 8-bit constant (registers 16 to 31).|S V N Z
out|A,Rr|Write a register to an I/O register.|
pop|Rd|Pop a byte from the stack into a register.|
push|Rr|Push a register onto the stack.|
rcall|k|Relative call to a subroutine (within about 4 KB).|
ret||Return from a subroutine.|
reti||Return from an interrupt and set the I flag.|I
rjmp|k|Relative jump (within about 4 KB).|
rol|Rd|Rotate left through the carry flag.|H S V N Z C
ror|Rd|Rotate right through the carry flag.|S V N Z C
sbc|Rd,Rr|Subtract two registers with the carry flag.|H S V N Z C
sbci|Rd,K|Subtract an 8-bit constant and the carry flag (registers 16 to 31).|H S V N Z C
sbi|A,b|Set one bit in an I/O register (addresses 0 to 31).|
sbic|A,b|Skip the next instruction if one bit in an I/O register is clear.|
sbis|A,b|Skip the next instruction if one bit in an I/O register is set.|
sbiw|Rd,K|Subtract a 6-bit constant from a 16-bit register pair.|S V N Z C
sbrc|Rr,b|Skip the next instruction if a bit of a register is clear.|
sbrs|Rr,b|Skip the next instruction if a bit of a register is set.|
sec||Set the carry flag.|C
seh||Set the half-carry flag.|H
sei||Set the global interrupt flag (enable interrupts).|I
sen||Set the negative flag.|N
ses||Set the sign flag.|S
set||Set the T flag.|T
sev||Set the overflow flag.|V
sez||Set the zero flag.|Z
sleep||Enter sleep mode until an interrupt or reset.|
spm||Store program memory (self-programming).|
st|X,Rr|Store a register to data memory through a pointer (X, Y or Z).|
std|Y+q,Rr|Store a register at a pointer plus displacement.|
sts|k,Rr|Store a register to a 16-bit data address.|
sub|Rd,Rr|Subtract two registers.|H S V N Z C
subi|Rd,K|Subtract an 8-bit constant from a register (registers 16 to 31).|H S V N Z C
swap|Rd|Swap the high and low nibbles of a register.|
tst|Rd|Test a register for zero or minus (AND with itself).|S V N Z
wdr||Reset the watchdog timer.|
xch|Z,Rd|Exchange a register with memory at Z (XMEGA).|
.word||Raw data that does not decode to an AVR instruction.|
`;

const DATA_PIC = `
addwf|f,d;f,d,a|Add W and a file register; store in W (d = 0) or in the file (d = 1).|C DC Z
addlw|k|Add a literal to W.|C DC Z
addfsr|n,k|PIC18: add a literal to a file select register.|
addwfc|f,d,a|PIC18: add W, a file register and the carry.|C DC Z
addulnk|k|PIC18: add a literal to FSR2 and return.|
andlw|k|AND W with a literal.|Z
andwf|f,d;f,d,a|AND W with a file register.|Z
bcf|f,b;f,b,a|Clear one bit of a file register.|
bsf|f,b;f,b,a|Set one bit of a file register.|
btfsc|f,b;f,b,a|Skip the next instruction if one bit of a file register is clear.|
btfss|f,b;f,b,a|Skip the next instruction if one bit of a file register is set.|
btg|f,b,a|PIC18: toggle one bit of a file register.|
bc,bnc,bz,bnz,bov,bnov,bn,bnn|k|PIC18: branch if the named flag is set or clear.|reads flag
bra|k|PIC18: unconditional relative branch.|
call|k;k,s|Call a subroutine (pushes the return address).|
callw||PIC18: call the address formed from PCLATU, PCLATH and W.|
clrf|f;f,a|Clear a file register and set Z.|Z
clrw||Clear W and set Z.|Z
clrwdt||Clear the watchdog timer.|TO PD
comf|f,d;f,d,a|Complement a file register.|Z
cpfseq,cpfsgt,cpfslt|f,a|PIC18: skip the next instruction if f compares equal, greater or less than W.|
daw||PIC18: decimal adjust W after an addition.|C DC
decf|f,d;f,d,a|Decrement a file register.|Z
decfsz|f,d;f,d,a|Decrement a file register and skip the next instruction if the result is zero.|
dcfsnz|f,d,a|PIC18: decrement and skip if the result is not zero.|
goto|k|Jump to an address.|
incf|f,d;f,d,a|Increment a file register.|Z
incfsz|f,d;f,d,a|Increment a file register and skip the next instruction if the result is zero.|
infsnz|f,d,a|PIC18: increment and skip if the result is not zero.|
iorlw|k|OR W with a literal.|Z
iorwf|f,d;f,d,a|OR W with a file register.|Z
lfsr|n,k|PIC18: load a 12-bit address into a file select register.|
movf|f,d;f,d,a|Move a file register to W (d = 0) or back to itself (d = 1); sets Z.|Z
movlb|k|PIC18: select the RAM bank.|
movlw|k|Load a literal into W.|
movwf|f;f,a|Copy W to a file register.|
mullw|k|PIC18: multiply W by a literal (result in PRODH:PRODL).|
mulwf|f,a|PIC18: multiply W by a file register.|
negf|f,a|PIC18: negate a file register.|N OV C DC Z
nop||No operation.|
option||Load W into the OPTION register (older PICs).|
pop||PIC18: pop the return stack and discard the top value.|
push||PIC18: push the return address onto the stack.|
pushl|k|PIC18: store a literal into a file register without changing flags.|
rcall|k|PIC18: relative call.|
reset||PIC18: software reset.|
retfie|k|Return from interrupt (optional k = 1 restores W, STATUS and BSR).|
retlw|k|Return with a literal loaded into W.|
return|k|Return from a subroutine (optional k = 1 restores shadow registers).|
rlcf,rrcf|f,d,a|PIC18: rotate a file register left or right through carry.|C
rlf,rrf|f,d;f,d,a|Rotate a file register left or right through carry.|C
rlncf,rrncf|f,d,a|PIC18: rotate a file register left or right without carry.|
setf|f,a|PIC18: set a file register to 0xFF.|
sleep||Enter sleep mode.|TO PD
sublw|k|Subtract W from a literal.|C DC Z
subfsr|n,k|PIC18: subtract a literal from a file select register.|
subfwb|f,d,a|PIC18: subtract a file register from W with borrow.|C DC Z
subulnk|k|PIC18: subtract a literal from FSR2 and return.|
subwf|f,d;f,d,a|Subtract W from a file register.|C DC Z
subwfb|f,d,a|PIC18: subtract W from a file register with borrow.|C DC Z
swapf|f,d;f,d,a|Swap the nibbles of a file register.|
tblrd||PIC18: read program memory through TBLPTR (variants: *, *+, *-, +*).|
tblwt||PIC18: write to the table latch through TBLPTR (variants).|
tris|f|Load W into a TRIS register (older PICs).|
tstfsz|f,a|PIC18: skip the next instruction if a file register is zero.|
xorlw|k|XOR W with a literal.|Z
xorwf|f,d;f,d,a|XOR W with a file register.|Z
.word||Raw data that does not decode to a PIC instruction.|
`;

const DATA_I8051 = `
mov|a,#imm;a,Rn;a,dir;Rn,#imm;@Ri,#imm;dir,#imm;dir,dir;Rn,a;dir,a;a,@Ri;@Ri,a;DPTR,#imm16;bit,C;C,bit|Copy a value into the destination (register, memory or bit).|
movc|a,@a+dptr;a,@a+pc|Read a byte of code memory into A.|
movx|a,@Ri;a,@dptr;@Ri,a;@dptr,a|Copy a byte to or from external data memory.|
push|dir|Push a direct-address byte onto the stack.|
pop|dir|Pop a byte from the stack into a direct address.|
xch|a,Rn;a,dir;a,@Ri|Exchange A with a register or memory byte.|
xchd|a,@Ri|Exchange the low nibbles of A and indirect memory.|
add|a,#imm;a,Rn;a,dir;a,@Ri|Add to A (sets carry, auxiliary carry, overflow).|C AC OV
addc|a,#imm;a,Rn;a,dir;a,@Ri|Add to A with the carry flag.|C AC OV
subb|a,#imm;a,Rn;a,dir;a,@Ri|Subtract from A with borrow.|C AC OV
inc|a;Rn;dir;@Ri;dptr|Increment a register or memory byte (no flags except on A).|
dec|a;Rn;dir;@Ri|Decrement a register or memory byte.|
mul|ab|Multiply A by B; low byte in A, high byte in B.|C OV
div|ab|Divide A by B; quotient in A, remainder in B.|C OV
da|a|Decimal-adjust A after a BCD addition.|C
anl|a,#imm;a,Rn;a,dir;a,@Ri;dir,a;dir,#imm;C,bit;C,/bit|AND (logical) into A, memory or the carry.|
orl|a,#imm;a,Rn;a,dir;a,@Ri;dir,a;dir,#imm;C,bit;C,/bit|OR (logical) into A, memory or the carry.|
xrl|a,#imm;a,Rn;a,dir;a,@Ri;dir,a;dir,#imm|Exclusive OR into A or memory.|
clr|a;C;bit|Clear A, the carry or a bit to zero.|
cpl|a;C;bit|Complement A, the carry or a bit.|
setb|C;bit|Set the carry or a bit to one.|
rl|a|Rotate A left: bit 7 moves to bit 0.|
rlc|a|Rotate A left through the carry flag.|C
rr|a|Rotate A right: bit 0 moves to bit 7.|
rrc|a|Rotate A right through the carry flag.|C
swap|a|Swap the two nibbles of A.|
jc|rel|Jump if the carry is set.|reads C
jnc|rel|Jump if the carry is clear.|reads C
jz|rel|Jump if A is zero.|reads A
jnz|rel|Jump if A is not zero.|reads A
jb|bit,rel|Jump if a bit is set.|
jnb|bit,rel|Jump if a bit is clear.|
jbc|bit,rel|Jump if a bit is set, and clear it.|
cjne|a,#imm,rel;Rn,#imm,rel;a,dir,rel;@Ri,#imm,rel|Compare and jump if not equal.|C
djnz|Rn,rel;dir,rel|Decrement and jump if not zero.|
sjmp|rel|Short jump (relative, plus or minus 128 bytes).|
ajmp|addr11|Absolute jump within the same 2 KB page.|
ljmp|addr16|Long jump to any 64 KB address.|
jmp|@a+dptr|Jump to A plus DPTR.|
acall|addr11|Absolute call within the same 2 KB page.|
lcall|addr16|Long call to any 64 KB address.|
ret||Return from a subroutine (pops the return address).|
reti||Return from an interrupt.|
nop||No operation.|
.byte||Raw data that does not decode to an 8051 instruction.|
`;

const DATA_Z80 = `
ld|r,r;r,n;r,(nn);(nn),r;r,(hl);(hl),r;sp,hl;a,(bc);a,(de);(nn),a;a,i;a,r|Copy a value between registers, memory and immediates.|
ldi||Copy (HL) to (DE), then increment HL and DE and decrement BC.|H N P/V
ldir||Repeat LDI until BC is zero.|H N P/V
ldd||Copy (HL) to (DE), then decrement HL, DE and BC.|H N P/V
lddr||Repeat LDD until BC is zero.|H N P/V
push|rr|Push a register pair onto the stack.|
pop|rr|Pop a register pair from the stack.|
ex|de,hl;af,af';(sp),hl|Exchange two register pairs.|
exx||Swap BC, DE and HL with their shadow copies.|
add,adc|a,r;a,n;a,(hl);hl,rr|Add to A (or HL) with optional carry.|S Z H P/V N C
sub|r;n;(hl)|Subtract from A.|S Z H P/V N C
sbc|a,r;a,n;a,(hl)|Subtract from A with carry.|S Z H P/V N C
and|r;n;(hl)|Logical AND with A.|S Z H P/V N C
or|r;n;(hl)|Logical OR with A.|S Z H P/V N C
xor|r;n;(hl)|Logical exclusive OR with A.|S Z H P/V N C
cp|r;n;(hl)|Compare A with a value (subtract, flags only).|S Z H P/V N C
inc|r;rr;(hl)|Increment a register, register pair or memory byte.|S Z H P/V N
dec|r;rr;(hl)|Decrement a register, register pair or memory byte.|S Z H P/V N
daa||Decimal-adjust A after BCD arithmetic.|S Z H P/V C
cpl||Complement A (one's complement).|H N
neg||Two's complement of A.|S Z H P/V N C
ccf||Complement the carry flag.|H N C
scf||Set the carry flag.|H N C
nop||No operation.|
halt||Halt until an interrupt or reset.|
di||Disable maskable interrupts.|
ei||Enable maskable interrupts after the next instruction.|
im|0,1,2|Set the interrupt mode.|
rlca,rrca,rla,rra||Rotate A (accumulator forms, faster than the CB forms).|H N C
rlc,rrc,rl,rr,sla,sra,sll,srl|r;(hl)|Rotate or shift a register or memory byte.|S Z H P/V N C
rld,rrd||Rotate a BCD digit between A and (HL).|S Z H P/V N
bit|b,r;b,(hl)|Test a bit (sets Z to the inverse of the bit).|Z H N
res|b,r;b,(hl)|Clear a bit.|
set|b,r;b,(hl)|Set a bit.|
jp|nn;cc,nn;(hl)|Jump to an address (or to HL).|
jr|e;cc,e|Relative jump (plus or minus 127 bytes).|
djnz|e|Decrement B and jump if it is not zero.|
call|nn;cc,nn|Call a subroutine.|
ret||Return from a subroutine.|
ret|cc|Return if the condition holds.|
reti||Return from an interrupt.|
retn||Return from a non-maskable interrupt.|
rst|p|Call a fixed restart address (0x00, 0x08, ... 0x38).|
in|a,(n);r,(c)|Read a value from an I/O port.|
out|(n),a;(c),r|Write a value to an I/O port.|
ini,ind,inir,indr||Read from a port into (HL) with a block step.|
outi,outd,otir,otdr||Write (HL) to a port with a block step.|
cpi,cpd,cpir,cpdr||Compare A with (HL) with a block step.|
.byte||Raw data that does not decode to a Z80 instruction.|
`;

const DATA_M6502 = `
lda|#imm;zp;zp,x;abs;abs,x;abs,y;(zp,x);(zp),y|Load the accumulator from memory.|N Z
ldx|#imm;zp;abs|Load the X register from memory.|N Z
ldy|#imm;zp;abs|Load the Y register from memory.|N Z
sta|zp;abs;(zp),y|Store the accumulator to memory.|
stx|zp;abs|Store the X register to memory.|
sty|zp;abs|Store the Y register to memory.|
stz|zp;abs|Store zero to memory (65C02).|
tax,tay,txa,tya,tsx,txs||Transfer a register to another.|N Z
pha||Push the accumulator onto the stack.|
pla||Pull the accumulator from the stack.|N Z
php||Push the processor status onto the stack.|
plp||Pull the processor status from the stack.|all restored
phx,phy||Push X or Y onto the stack (65C02).|
plx,ply||Pull X or Y from the stack (65C02).|N Z
adc|#imm;zp;abs;(zp,x);(zp),y|Add with carry to the accumulator (binary or decimal mode).|N V Z C
sbc|#imm;zp;abs;(zp,x);(zp),y|Subtract with borrow from the accumulator.|N V Z C
and|#imm;zp;abs;(zp,x);(zp),y|Logical AND with the accumulator.|N Z
ora|#imm;zp;abs;(zp,x);(zp),y|Logical OR with the accumulator.|N Z
eor|#imm;zp;abs;(zp,x);(zp),y|Logical exclusive OR with the accumulator.|N Z
cmp|#imm;zp;abs;(zp,x);(zp),y|Compare the accumulator with memory.|N Z C
cpx,cpy|#imm;zp;abs|Compare X or Y with memory.|N Z C
bit|zp;abs;#imm|Test bits of memory against the accumulator.|N V Z
inc,dec|zp;abs;a|Increment or decrement memory (or the accumulator on 65C02).|N Z
inx,dex,iny,dey||Increment or decrement X or Y.|N Z
asl,lsr|a;zp;abs|Shift left or right by one bit (into carry).|N Z C
rol,ror|a;zp;abs|Rotate left or right through carry.|N Z C
jmp|abs;(abs)|Jump to an address.|
jsr|abs|Jump to a subroutine (pushes the return address).|
rts||Return from a subroutine.|
rti||Return from an interrupt.|all restored
brk||Software interrupt (break).|B
bcc,bcs|rel|Branch if carry clear (or set).|reads C
beq,bne|rel|Branch if zero set (or clear).|reads Z
bmi,bpl|rel|Branch if negative (or positive).|reads N
bvc,bvs|rel|Branch if overflow clear (or set).|reads V
bra|rel|Branch always (65C02).|
clc,sec||Clear or set the carry flag.|C
cld,sed||Clear or set decimal mode.|D
cli,sei||Clear or set the interrupt-disable flag.|I
clv||Clear the overflow flag.|V
nop||No operation.|
stp||Stop the processor until reset (65C02).|
wai||Wait for an interrupt (65C02).|
trb,tsb|zp;abs|Test and reset (or set) memory bits against A (65C02).|Z
rmb0,rmb1,rmb2,rmb3,rmb4,rmb5,rmb6,rmb7|zp|Reset one bit of a zero-page byte (65C02).|
smb0,smb1,smb2,smb3,smb4,smb5,smb6,smb7|zp|Set one bit of a zero-page byte (65C02).|
bbr0,bbr1,bbr2,bbr3,bbr4,bbr5,bbr6,bbr7|zp,rel|Branch if a bit of a zero-page byte is reset (65C02).|
bbs0,bbs1,bbs2,bbs3,bbs4,bbs5,bbs6,bbs7|zp,rel|Branch if a bit of a zero-page byte is set (65C02).|
.byte||Raw data that does not decode to a 6502 instruction.|
`;

export const sets = { 'avr': DATA_AVR, 'pic': DATA_PIC, '8051': DATA_I8051, 'z80': DATA_Z80, '6502': DATA_M6502 };

export function fallback(mnem, look) {
  const base = mnem.replace(/[^a-z.]/g, '');
  if (base && base !== mnem) { const e = look(base); if (e) return { f: e[0].f, d: e[0].d, g: e[0].g }; }
  return null;
}
