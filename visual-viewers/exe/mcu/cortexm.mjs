// Cortex-M firmware helper: vector table reader + STM32 F1/F4 peripheral address names.
// Decoding of the Thumb-2 instructions is NOT done here.
const CORE = ['Initial SP', 'Reset', 'NMI', 'HardFault', 'MemManage', 'BusFault', 'UsageFault', null, null, null, null, 'SVCall', 'DebugMon', null, 'PendSV', 'SysTick'];
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
function periph(list) { const t = []; for (let i = 0; i < list.length; i += 2) t.push([list[i], list[i + 1]]); return t; }
// [base, name] blocks of 0x400 bytes unless noted in BLOCK_SIZE
const COMMON = periph([
  0x40000000, 'TIM2', 0x40000400, 'TIM3', 0x40000800, 'TIM4', 0x40000C00, 'TIM5', 0x40001000, 'TIM6', 0x40001400, 'TIM7',
  0x40002800, 'RTC', 0x40002C00, 'WWDG', 0x40003000, 'IWDG', 0x40003800, 'SPI2', 0x40003C00, 'SPI3',
  0x40004400, 'USART2', 0x40004800, 'USART3', 0x40004C00, 'UART4', 0x40005000, 'UART5',
  0x40005400, 'I2C1', 0x40005800, 'I2C2', 0x40006400, 'CAN1', 0x40007000, 'PWR', 0x40007400, 'DAC',
  0xE000E010, 'SysTick', 0xE000E100, 'NVIC', 0xE000ED00, 'SCB', 0xE0001000, 'DWT', 0xE0042000, 'DBGMCU',
]);
export const STM32_PERIPHERALS = {
  f1: COMMON.concat(periph([
    0x40005C00, 'USB', 0x40006C00, 'BKP',
    0x40010000, 'AFIO', 0x40010400, 'EXTI', 0x40010800, 'GPIOA', 0x40010C00, 'GPIOB', 0x40011000, 'GPIOC', 0x40011400, 'GPIOD',
    0x40011800, 'GPIOE', 0x40011C00, 'GPIOF', 0x40012000, 'GPIOG', 0x40012400, 'ADC1', 0x40012800, 'ADC2', 0x40012C00, 'TIM1',
    0x40013000, 'SPI1', 0x40013400, 'TIM8', 0x40013800, 'USART1', 0x40013C00, 'ADC3',
    0x40020000, 'DMA1', 0x40020400, 'DMA2', 0x40021000, 'RCC', 0x40022000, 'FLASH', 0x40023000, 'CRC',
  ])),
  f4: COMMON.concat(periph([
    0x40005C00, 'I2C3', 0x40010000, 'TIM1', 0x40010400, 'TIM8', 0x40011000, 'USART1', 0x40011400, 'USART6',
    0x40012000, 'ADC1', 0x40012100, 'ADC2', 0x40012200, 'ADC3', 0x40012300, 'ADC_Common', 0x40012C00, 'SDIO', 0x40013000, 'SPI1',
    0x40013800, 'SYSCFG', 0x40013C00, 'EXTI', 0x40014000, 'TIM9', 0x40014400, 'TIM10', 0x40014800, 'TIM11',
    0x40020000, 'GPIOA', 0x40020400, 'GPIOB', 0x40020800, 'GPIOC', 0x40020C00, 'GPIOD', 0x40021000, 'GPIOE', 0x40021400, 'GPIOF',
    0x40021800, 'GPIOG', 0x40021C00, 'GPIOH', 0x40022000, 'GPIOI', 0x40023000, 'CRC', 0x40023800, 'RCC', 0x40023C00, 'FLASH_IF',
    0x40026000, 'DMA1', 0x40026400, 'DMA2',
  ])),
};
for (const k in STM32_PERIPHERALS) STM32_PERIPHERALS[k].sort((a, b) => a[0] - b[0]);
const SIZE = { ADC1: 0x100, ADC2: 0x100, ADC3: 0x100, ADC_Common: 0x100, NVIC: 0x400, SCB: 0x100, SysTick: 0x10, DWT: 0x1000, DBGMCU: 0x1000, DMA1: 0x400, DMA2: 0x400 };
function lookup(t, a) {
  let lo = 0, hi = t.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (t[m][0] <= a) { best = m; lo = m + 1; } else hi = m - 1; }
  if (best < 0) return null;
  const e = t[best], size = SIZE[e[1]] || 0x400;
  return a - e[0] < size ? e : null;
}
// Name the register block containing `address`. family: 'f1' | 'f4' (default 'f4').
// Returns {name, base, offset, text:'RCC+0x30', alt:[names under the other family]} or null.
export function nameForAddress(address, family) {
  address >>>= 0;
  const fam = family === 'f1' ? 'f1' : 'f4', other = fam === 'f1' ? 'f4' : 'f1';
  if (address >= 0x08000000 && address < 0x10000000) return { name: 'FLASH', base: 0x08000000, offset: address - 0x08000000, text: 'FLASH+' + (address - 0x08000000).toString(16), alt: [] };
  if (address >= 0x20000000 && address < 0x40000000) return { name: 'SRAM', base: 0x20000000, offset: address - 0x20000000, text: 'SRAM+0x' + (address - 0x20000000).toString(16), alt: [] };
  if (address >= 0x10000000 && address < 0x10100000) return { name: 'CCM', base: 0x10000000, offset: address - 0x10000000, text: 'CCM+0x' + (address - 0x10000000).toString(16), alt: [] };
  const e = lookup(STM32_PERIPHERALS[fam], address);
  if (!e) return null;
  const o = lookup(STM32_PERIPHERALS[other], address);
  const off = address - e[0];
  return { name: e[1], base: e[0], offset: off, text: e[1] + (off ? '+0x' + off.toString(16).toUpperCase() : ''), alt: o && o[1] !== e[1] ? [o[1]] : [] };
}
export function cortexMInfo(bytes, opts) {
  opts = opts || {};
  if (!bytes || bytes.length < 8) return null;
  const sp = u32(bytes, 0), reset = u32(bytes, 4);
  const inRam = (v) => (v >= 0x20000000 && v <= 0x3FFFFFFF) || (v >= 0x10000000 && v <= 0x1FFFFFFF) || v === 0x20000000;
  const isFlashRegion = (v) => {
    const a = v & ~1;
    return (a >= 0x08000000 && a < 0x10000000) || (a >= 0x60000000 && a < 0xA0000000) || (a >= 0x00200000 && a < 0x00800000) || (a < 0x00400000 && a >= 0x40);
  };
  const spOk = inRam(sp) || sp === 0x20000000 + 0, resetOk = (reset & 1) === 1 && isFlashRegion(reset);
  const isBase = (reset & ~1) >>> 20; // 1MiB granule
  let flashBase = 0;
  if (reset >= 0x08000000 && reset < 0x10000000) flashBase = 0x08000000; else if (reset >= 0x60000000) flashBase = 0x60000000; else if (reset >= 0x00200000) flashBase = 0x00200000;
  const vectors = [];
  const maxVec = Math.min(Math.floor(bytes.length / 4), opts.maxVectors || 256);
  const lo = flashBase || 0, hi = flashBase + Math.max(bytes.length, 0x100000);
  for (let i = 0; i < maxVec; i++) {
    const v = u32(bytes, i * 4);
    if (i >= 16) { // end of table: first entry that is neither 0 nor a plausible odd Thumb address in the same flash window
      if (v !== 0 && !((v & 1) && v >= lo && v < Math.max(hi, lo + 0x200000))) break;
    }
    const name = i < 16 ? (CORE[i] || 'Reserved') : 'IRQ ' + (i - 16);
    vectors.push({ index: i, name, value: v, address: i === 0 ? v : v & ~1, thumb: i === 0 ? null : (v & 1) === 1, isDefault: false });
  }
  while (vectors.length > 16 && vectors[vectors.length - 1].value === 0) vectors.pop();
  // default handler = most common nonzero handler address among IRQ entries
  const cnt = new Map(); for (let i = 16; i < vectors.length; i++) if (vectors[i].value) cnt.set(vectors[i].value, (cnt.get(vectors[i].value) || 0) + 1);
  let def = 0, dc = 1; for (const [k, c] of cnt) if (c > dc) { dc = c; def = k; }
  if (def) for (let i = 16; i < vectors.length; i++) if (vectors[i].value === def) vectors[i].isDefault = true;
  const stm32 = flashBase === 0x08000000 && spOk;
  const memoryMap = [];
  if (flashBase) memoryMap.push({ name: 'Flash', base: flashBase, size: bytes.length });
  if (stm32) memoryMap.push(
    { name: 'SRAM', base: 0x20000000, size: 0x20000 }, { name: 'CCM SRAM (F4 only)', base: 0x10000000, size: 0x10000 },
    { name: 'System memory (bootloader)', base: 0x1FFF0000, size: 0x7800 }, { name: 'Peripherals APB1', base: 0x40000000, size: 0x8000 },
    { name: 'Peripherals APB2', base: 0x40010000, size: 0x8000 }, { name: 'Peripherals AHB', base: 0x40020000, size: 0x30000 },
    { name: 'Core peripherals (SCS/NVIC)', base: 0xE000E000, size: 0x1000 });
  return {
    valid: spOk && resetOk, spOk, resetOk, spInitial: sp, resetHandler: reset & ~1, resetThumb: (reset & 1) === 1,
    flashBase, family: stm32 ? 'stm32' : (flashBase ? 'cortex-m' : 'unknown'), vectors, vectorCount: vectors.length, memoryMap,
    note: 'Heuristic. Flash size is the length of the given bytes; RAM size is a typical value, not read from the file.',
  };
}
