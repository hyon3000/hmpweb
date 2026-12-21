// Office measurement units (own MIT code). CSS px are 1/96 inch, pt are 1/72 inch.
// Callers keep their original expression shape (for example `x / TW_PER_PX`) so results stay bit-identical.
export const PX_PER_INCH = 96, PT_PER_INCH = 72;
export const EMU_PER_PX = 9525, EMU_PER_PT = 12700, EMU_PER_INCH = 914400; // DrawingML English Metric Units
export const TW_PER_PX = 15, TW_PER_PT = 20, TW_PER_INCH = 1440;          // twips (1/20 pt)
export const HALF_PT_PER_PX = 1.5;                                        // w:sz is in half-points
export const HUNDREDTH_PT_PER_PX = 75;                                    // a:rPr sz / spc are in 1/100 pt
export const HIMETRIC_PER_INCH = 2540;                                    // 0.01 mm (metafile picture sizes)
export const PT_PER_PX = 0.75, PX_PER_PT = 4 / 3;
export const PX_PER_CM = 96 / 2.54, PX_PER_MM = 96 / 25.4;

// ---- Paragraph line spacing, shared by DOCX, DOC and RTF.
// "Single" spacing in Word is the font's own line height (ascent + descent + gap), about 1.2 x the font size for
// common fonts, which is also what CSS `line-height: normal` gives. "Multiple" spacing is counted in 240ths of
// single spacing, so 240 = single = 1.2, 360 = 1.5 lines = 1.8, 480 = double = 2.4. DOCX always rendered it that
// way; DOC and RTF used sl/240 (single = 1.0, visibly tighter than Word) until they were moved here.
export const SINGLE_LINE = 1.2;
/** Unitless CSS line-height for "multiple" spacing given in 240ths of a line. */
export const lineFactor = (n240) => n240 / 240 * SINGLE_LINE;
/**
 * Normalised paragraph line spacing.
 * rule: 'multiple' (DOCX lineRule auto, RTF \slmult1, DOC fMultLinespace), 'exact', 'atLeast',
 *       or 'sign' (RTF \sl / DOC dyaLine without the multiple flag: negative = exact, positive = at least).
 * Returns { multiple: factor } | { exact: twips } | { atLeast: twips } | null (no explicit spacing).
 * A negative value is always exact (Word's own rule), whatever the flag says.
 */
export function paraLineHeight(line, rule) {
  line = +line;
  if (!Number.isFinite(line) || line === 0) return null;
  if (line < 0) return { exact: -line };
  if (rule === 'multiple' || rule === 'auto' || rule == null) return { multiple: lineFactor(line) };
  if (rule === 'exact') return { exact: line };
  return { atLeast: line };
}
