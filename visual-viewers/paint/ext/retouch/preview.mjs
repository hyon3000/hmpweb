// Paint retouch: the live preview of the Patch tool and of Content-aware fill (same show / hide / stop as paint.preview()).
//
// paint.preview() clears its rectangle and draws the new pixels there. At most zooms the rectangle's edges fall between screen
// pixels, so its edge pixels are cleared half and drawn half: they turn half see-through and a faint light frame shows around
// the preview. Here the new pixels are drawn OVER the layer (paint.drawOnLayer) and only the inside of the rectangle, one screen
// pixel in from its edge, is cleared first (for see-through results). The callers' rectangles keep a margin of unchanged pixels,
// so the edge blends into the same picture and no frame shows.

export function retouchPreview(paint, layer) {
  const cv = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  let rect = null, remove = null, stopped = false;
  const draw = (ctx, info) => {
    if (!rect || !cv) return;
    const z = info?.zoom || 1, inset = Math.max(1, Math.ceil(1 / z));
    if (rect.w > 2 * inset && rect.h > 2 * inset) ctx.clearRect(rect.x + inset, rect.y + inset, rect.w - 2 * inset, rect.h - 2 * inset);
    ctx.imageSmoothingEnabled = z < 1; // as the view draws the layers: sharp pixels when zoomed in
    ctx.drawImage(cv, rect.x, rect.y, rect.w, rect.h);
  };
  return {
    show(img, r = { x: layer.x, y: layer.y, w: img.width, h: img.height }) {
      if (stopped || !cv) return;
      if (cv.width !== img.width || cv.height !== img.height) { cv.width = img.width; cv.height = img.height; }
      const px = img.data instanceof Uint8ClampedArray ? img.data : new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length);
      cv.getContext('2d').putImageData(new ImageData(px, img.width, img.height), 0, 0);
      rect = { x: r.x, y: r.y, w: r.w, h: r.h };
      if (!remove) remove = paint.drawOnLayer(layer, draw); // draws at once
      else paint.view.invalidate(); // a repaint only: the layer's own pixels did not change
    },
    hide() { if (!rect) return; rect = null; if (remove) paint.view.invalidate(); },
    stop() { if (stopped) return; stopped = true; rect = null; remove?.(); remove = null; },
  };
}

// A tool hint that wraps when the options bar moves it into its "More" panel (the panel keeps every item on one line, so a long
// hint would be cut off at the panel's edge). The style is in retouch.css (the tool's setup adds it with paint.addStyle).
export function wrapHint(el) { el.classList.add('pt-rt-hint'); return el; }
