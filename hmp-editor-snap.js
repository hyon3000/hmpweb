/* Magnetic snapping for the media editor's picture area: positions, sizes and crops are pulled to the thirds and quarters of the frame.
 * Pure maths, no DOM: the editor passes frame sizes and the reach in frame units. */
(() => {
  'use strict';
  const FRACTIONS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
  const lines = size => FRACTIONS.map(f => Math.round(size * f));
  // Offsets of the edges that may stick, from the moving value (e.g. 0 = left edge, w/2 = centre, w = right edge).
  // Returns { value, line } where `value` is the moving value after snapping and `line` the frame line it sits on (or null).
  function snap(value, size, reach, offsets = [0]) {
    let best = null, distance = reach;
    for (const line of lines(size)) for (const offset of offsets) {
      const gap = Math.abs(value + offset - line);
      if (gap < distance || (best === null && gap <= distance)) { distance = gap; best = { value: line - offset, line }; }
    }
    return best ? { value: Math.round(best.value), line: best.line } : { value, line: null };
  }
  globalThis.HMPEditorSnap = { FRACTIONS, lines, snap };
  if (typeof module !== 'undefined') module.exports = globalThis.HMPEditorSnap;
})();
