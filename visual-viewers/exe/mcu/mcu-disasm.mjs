// MCU disassembler library entry point (own MIT code, clean-room from public ISA manuals).
// See README-mcu.md for the API.
import { createAvr, AVR_IO } from './avr.mjs';
import { createI8051 } from './i8051.mjs';
import { createPic12, createPic16, createPic18 } from './pic.mjs';
import { create6502 } from './m6502.mjs';
import { createZ80 } from './z80.mjs';
export { parseIntelHex, parseSRecord, parseIntelHexBytes, parseSRecordBytes, openHexIndex, openSRecIndex, detectHexFormat } from './hexfile.mjs';
export { guessArch } from './guess.mjs';
export { cortexMInfo, STM32_PERIPHERALS, nameForAddress } from './cortexm.mjs';
export { AVR_IO };
export const ARCHS = ['avr', 'pic12', 'pic16', 'pic18', '8051', '6502', '65c02', 'z80'];
export const NOT_IMPLEMENTED = ['68000', 'msp430'];
export function createDisassembler(arch, options) {
  switch (String(arch).toLowerCase()) {
    case 'avr': case 'avr8': return createAvr(options);
    case 'pic12': return createPic12(options);
    case 'pic16': return createPic16(options);
    case 'pic18': return createPic18(options);
    case '8051': case 'mcs51': case 'mcs-51': return createI8051(options);
    case '6502': return create6502(options);
    case '65c02': return create6502(Object.assign({}, options, { cmos: true }));
    case 'z80': return createZ80(options);
  }
  throw new Error('unsupported architecture: ' + arch);
}
// Convenience: disassemble a range into an array of plain (copied) records.
export function disasmRange(dis, bytes, start, end, baseAddress, max) {
  const out = []; let o = start;
  max = max || 1e9;
  while (o < end && out.length < max) {
    const r = dis.disasm(bytes, o, baseAddress + o - start);
    if (r.size <= 0) break;
    out.push({ offset: o, address: baseAddress + o - start, size: r.size, mnemonic: r.mnemonic, operands: r.operands,
      targets: r.targets.slice(), flags: Object.assign({}, r.flags) });
    o += r.size;
  }
  return out;
}
