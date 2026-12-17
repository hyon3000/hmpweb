/* One layer-drawing routine shared by the editor preview and the export (the export calls the preview's drawScene).
 * Rotation and scale are applied to the canvas pixels (2-D transform about the clip centre), never with CSS. */
(() => {
  'use strict';
  // Returns the box to draw into and a function that restores the context.
  function begin(ctx, bounds, rotationDeg, scalePct) {
    const [x, y, w, h] = bounds;
    const rot = Number(rotationDeg) || 0, s = (Number(scalePct) || 100) / 100;
    if (!rot && s === 1) return { box: bounds, end() {} };
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    if (rot) ctx.rotate(rot * Math.PI / 180);
    if (s !== 1) ctx.scale(s, s);
    return { box: [-w / 2, -h / 2, w, h], end() { ctx.restore(); } };
  }
  // Fade through black: black laid over the clip box with the missing fade fraction as alpha.
  function dip(ctx, box, factor) {
    if (factor >= 1) return;
    ctx.save();
    ctx.filter = 'none';
    ctx.globalAlpha = Math.max(0, Math.min(1, 1 - factor));
    ctx.fillStyle = '#000';
    ctx.fillRect(box[0], box[1], box[2], box[3]);
    ctx.restore();
  }
  globalThis.HMPEditorRender = { begin, dip };
})();
