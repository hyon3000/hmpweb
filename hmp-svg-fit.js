/* HMP SVG fit helper: the ONE place that sizes a graph-editor SVG to what is really on screen.
 * Problem it solves: an SVG with a fixed viewBox (e.g. 320x188) and preserveAspectRatio="none" is stretched differently in x and y,
 * so circles turn into ellipses and text is squashed. Here the viewBox is always "0 0 <CSS width> <CSS height>" (1 unit = 1 CSS pixel),
 * so a circle is a true circle of constant radius at any size, aspect ratio, zoom or devicePixelRatio (SVG is vector, so it stays crisp).
 * Usage: const fit = HmpSvgFit.attach(svg, (w, h) => redraw(w, h), {w: 320, h: 188}); fit.size() -> {w, h}; fit.dispose().
 * Used by hmp-eq-editor.js and hmp-curve-editor.js. Exposes globalThis.HmpSvgFit = { attach, measure, viewBox }. */
(function (g) {
  'use strict';
  if (g.HmpSvgFit) return;
  // Layout size (CSS px) of an element; falls back to `def` while it is hidden / not laid out (0 size).
  function measure(el, def) {
    let w = 0, h = 0;
    if (el) { w = el.clientWidth || 0; h = el.clientHeight || 0; if ((!w || !h) && el.getBoundingClientRect) { const r = el.getBoundingClientRect(); w = w || r.width; h = h || r.height; } }
    w = Math.round(w); h = Math.round(h);
    return { w: w >= 10 ? w : (def && def.w) || 320, h: h >= 10 ? h : (def && def.h) || 150 };
  }
  const viewBox = (w, h) => `0 0 ${w} ${h}`;
  function attach(svg, onSize, def) {
    let cur = { w: 0, h: 0 }, ro = null, mq = null, dead = false;
    const apply = () => {
      if (dead) return; const m = measure(svg, def);
      if (m.w === cur.w && m.h === cur.h) return;
      cur = m; svg.setAttribute('viewBox', viewBox(m.w, m.h)); svg.setAttribute('preserveAspectRatio', 'xMinYMin meet'); if (onSize) onSize(m.w, m.h);
    };
    const watchDpr = () => { if (!g.matchMedia) return; if (mq) mq.removeEventListener('change', onDpr); mq = g.matchMedia('(resolution: ' + (g.devicePixelRatio || 1) + 'dppx)'); mq.addEventListener('change', onDpr); };
    const onDpr = () => { watchDpr(); apply(); };   // zoom / moving to another screen changes devicePixelRatio and the CSS size
    if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(apply); ro.observe(svg); } else g.addEventListener('resize', apply);
    watchDpr(); apply();
    return { size: () => ({ w: cur.w, h: cur.h }), refresh: apply, dispose() { dead = true; if (ro) ro.disconnect(); else g.removeEventListener('resize', apply); if (mq) mq.removeEventListener('change', onDpr); } };
  }
  g.HmpSvgFit = { attach, measure, viewBox };
})(typeof globalThis !== 'undefined' ? globalThis : self);
