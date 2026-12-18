<!--
MCU disassembler library (own MIT code, clean-room from public ISA manuals; no GPL code read or copied).
ES modules, no dependencies, no wasm. Entry point: mcu-disasm.mjs

  import { createDisassembler, guessArch, cortexMInfo, nameForAddress,
           openHexIndex, parseIntelHexBytes, parseSRecordBytes, disasmRange } from './mcu/mcu-disasm.mjs';

  const d = createDisassembler('avr', {ioNames:true});   // arch: avr pic12 pic16 pic18 8051 6502 65c02 z80
  // d = { arch, wordBytes, minInsnBytes, maxInsnBytes, alignment, resyncStep, disasm }
  const r = d.disasm(bytes /*Uint8Array*/, offset, address /*byte address of this insn*/);
  // r = { size, mnemonic, operands:'r24, 0x0A', bytes (lazy getter, subarray),
  //       targets:[{kind:'jump'|'call'|'branch'|'data'|'io', address}],
  //       flags:{isCall,isJump,isRet,isCondBranch,isInvalid} }
  // r is ONE reused object per disassembler: copy fields (or use disasmRange) if you keep them.
  // Loop: o += r.size. Invalid/unknown opcode: isInvalid, mnemonic '.word'/'.byte', size 2 or 1.
  // Truncated input never throws: size 1 '.byte' (or 2 '.word' for a cut 32-bit insn). size 0 only at end of buffer.
  // After an invalid unit advance by d.resyncStep (2 for word archs, 1 otherwise); alignment = required insn alignment.

Options
  avr:   {ioNames:true}  print ATmega328P I/O names (PORTB, SREG...) in in/out/sbi/cbi. Default off (hex like avr-objdump).
  pic18: {extended:false} disable PIC18 extended-instruction-set opcodes (callw, addfsr, subfsr, pushl, movsf, movss ...).
  8051:  {chip:'8052'} adds T2CON, T2MOD, RCAP2L/H, TL2, TH2; {sfr:{0xNN:'NAME'}} extra SFR names.

Address conventions
  AVR: flash is word addressed in hardware; this library takes and returns BYTE addresses (like avr-objdump).
       rjmp/rcall/br* operands print as ".+N"/".-N" (N = 2*k relative to the next insn, objdump style); targets[] is absolute.
       brcs=brlo, brcc=brsh (printed as brcs/brcc). Skip insns (cpse sbrc sbrs sbic sbis): target = address+4, isCondBranch.
  PIC: addresses are BYTE addresses (word address*2, as in .hex files); words are little endian (12/14 bit words in 2 bytes).
       goto/call page bits (PCLATH / STATUS.PA) are unknown statically: target assumes the CURRENT page (a guess).
       PIC18 access-bank flag prints ", a" (access) / ", b" (BSR); destination ", w" / ", f".
  8051/6502/z80: byte addresses. 8051 ajmp/acall use the page of the next insn. SFR names for direct >= 0x80.
       8051 bit operands: SFR.n (ACC.7, P1.0) or 0x2N.n for bit-addressable RAM (0x20-0x2F).
  Hex numbers are printed 0xNN / 0xNNNN, uppercase, operands separated by ", ".

guessArch(bytes) -> [{arch, score 0..1, reason}] sorted. A GUESS only (vector table heuristics for avr, 8051, pic12/16/18,
  z80, 6502, cortex-m).

cortexMInfo(bytes, {maxVectors}) -> {valid, spOk, resetOk, spInitial, resetHandler, resetThumb, flashBase, family:'stm32'|'cortex-m'|'unknown',
  vectors:[{index,name,value,address,thumb,isDefault}] (names: Initial SP, Reset, NMI, HardFault, MemManage, BusFault, UsageFault,
  SVCall, DebugMon, PendSV, SysTick, 'IRQ n'), vectorCount, memoryMap:[{name,base,size}], note}  or null if < 8 bytes.
  The instruction decoding itself is NOT here (use the Thumb-2 engine).
nameForAddress(address, 'f1'|'f4') -> {name, base, offset, text:'GPIOA+0x18', alt:[name under the other family]} | null
  (FLASH, SRAM, CCM, GPIOx, USARTx, RCC, TIMx, SPIx, I2Cx, ADCx, DMAx, FLASH_IF, PWR, EXTI, SysTick/NVIC/SCB ...). F1 and F4 differ
  (e.g. 0x40011000 = GPIOC on F1, USART1 on F4): `alt` tells.

Hex / S-record
  parseIntelHexBytes(u8) / parseSRecordBytes(u8) -> {format, segments:[{address, bytes}], errors, firstError (line), start, lines}   (small files, sync)
  parseIntelHex(blobOrU8, maxBytes=64MiB) / parseSRecord(...) -> Promise of the same ({tooLarge:true} above the limit: use the index)
  await openHexIndex(blobOrU8, fmt?) / openSRecIndex(blob) -> {format, size, lines, errors, start, ranges:[[from,to)], rangesTruncated,
     dataBytes, indexEntries, readRange(address, len) -> Promise<{address, bytes (0xFF filled), covered}>}
     Streams the file in 4 MiB blocks (bounded memory), samples the file offset every 4096 lines, readRange parses only the chunks whose
     address span overlaps the request (len clamped to 64 MiB). Bad checksum lines are counted in `errors`, never thrown.
  detectHexFormat(u8) -> 'ihex' | 'srec' | null

disasmRange(dis, bytes, start, end, baseAddress, max) -> array of copied records {offset,address,size,mnemonic,operands,targets,flags}

Not implemented: 68000, msp430. Tests live outside the repo (scratchpad tests/mcu-disasm-test.mjs).
-->
# MCU disassembler (see header comment above for the API)
