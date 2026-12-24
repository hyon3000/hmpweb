// Paint: the picture as one flat RGBA image for saving (shared by the EXR, ICO and TGA formats until Paint's API has it).
// Exact pixels from Paint's own mixing (paint.composite: blend modes, opacity and masks, no canvas rounding of the colours of
// see-through pixels) unless a visible layer needs the screen drawing (layer styles, clipping, a feature's layer type):
// then the picture exactly as shown (paint.renderImage), and the plain mix where no page can draw (tests).
export async function flatPixels(paint, canvas = null) {
  if (canvas) {
    const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return { width: d.width, height: d.height, data: d.data };
  }
  const shown = paint.layers.filter(l => l.visible && l.opacity > 0);
  if (shown.some(l => l.styles?.some(s => s.on) || l.clip || l.ext?.type)) {
    try { return paint.renderImage(); } catch { /* no page drawing here: the plain mix below */ }
  }
  return paint.composite();
}

// The note for flat formats when the picture has layers (the same words as Paint's own flat types).
export const layersNote = (paint, ext) => paint.layers.length > 1 ? [`${ext.toUpperCase()} keeps one flat picture. To keep the layers, also save as PSD or ORA.`] : [];
