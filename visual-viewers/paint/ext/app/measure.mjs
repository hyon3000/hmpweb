// Measure tool (checklist 244, like Photoshop's Ruler and GIMP's Measure): drag a line on the picture to read its length in
// pixels and in the picture's units, and its angle. "Straighten layer" turns the picture by the measured angle, with Paint's own
// rotate by any angle (so a crooked horizon becomes level).

/* ---------- pure helpers ---------- */
// Length in pixels, and the angle in degrees counter-clockwise from the horizontal (-180..180), like Photoshop's A: reading.
export function measure(a, b) { const dx = b.x - a.x, dy = b.y - a.y; return { length: Math.hypot(dx, dy), angle: dx || dy ? Math.round(-Math.atan2(dy, dx) * 18000 / Math.PI) / 100 : 0, dx, dy }; }
// pixels -> the unit people chose ('px', 'cm', 'in') at the picture's resolution (dots per inch)
export function inUnit(px, unit, dpi = 96) { const inch = px / (dpi || 96); return unit === 'in' ? inch : unit === 'cm' ? inch * 2.54 : px; }
export const unitText = (px, unit, dpi) => { const v = inUnit(px, unit, dpi); return unit === 'px' ? `${Math.round(v * 10) / 10} px` : `${Math.round(v * 100) / 100} ${unit}`; };
// Degrees (clockwise) to rotate the picture by so the measured line becomes level (or upright, when it is closer to vertical).
export function straightenAngle(a, b) {
  let t = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI; // clockwise on screen
  while (t > 90) t -= 180; while (t <= -90) t += 180;
  if (Math.abs(t) > 45) t -= Math.sign(t) * 90;
  return Math.round(-t * 100) / 100;
}
const snap45 = (a, p) => { const dx = p.x - a.x, dy = p.y - a.y, r = Math.hypot(dx, dy), t = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4; return { x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t) }; };

export default {
  id: 'app.measure',
  name: 'Measure tool',
  setup(paint) {
    let a = null, b = null, drag = null, readout = null;
    const text = () => {
      if (!a || !b) return 'Drag on the picture to measure a distance and an angle.';
      const m = measure(a, b), u = paint.app.units || 'px', dpi = paint.doc.resolution || 96;
      return `Length ${unitText(m.length, u, dpi)}${u === 'px' ? '' : ` (${Math.round(m.length * 10) / 10} px)`} · Angle ${m.angle}° · Across ${Math.round(Math.abs(m.dx) * 10) / 10}, down ${Math.round(Math.abs(m.dy) * 10) / 10} px`;
    };
    const brief = () => { if (!a || !b) return 'Drag to measure'; const m = measure(a, b); return `${unitText(m.length, paint.app.units || 'px', paint.doc.resolution || 96)} · ${m.angle}°`; };
    const show = () => { if (readout) readout.textContent = brief(); paint.app.status?.(text()); paint.view.redrawOverlay(); };
    const near = (p, q) => q && Math.hypot(p.x - q.x, p.y - q.y) * paint.view.zoom <= 12;
    paint.addStyle(new URL('./app.css?v=0', import.meta.url));
    paint.on('doc', () => { a = b = drag = null; });
    paint.addTool({
      id: 'measure', name: 'Measure', icon: '📏', key: 'Alt+R', cursor: 'crosshair', after: 'picker',
      create: () => ({
        down(p) {
          if (a && b && near(p, a)) drag = 'a'; else if (a && b && near(p, b)) drag = 'b';
          else { a = { x: p.x, y: p.y }; b = { x: p.x, y: p.y }; drag = 'b'; }
          show();
        },
        move(p) { if (!drag) return; const other = drag === 'a' ? b : a, q = p.shift ? snap45(other, { x: p.x, y: p.y }) : { x: p.x, y: p.y }; if (drag === 'a') a = q; else b = q; show(); },
        up() { drag = null; if (a && b && Math.hypot(b.x - a.x, b.y - a.y) < 1) { a = b = null; } show(); },
        cancelDrag() { drag = null; },
        key(e) { if (e.key === 'Escape' && a) { a = b = null; show(); return true; } return false; },
        deactivate() { a = b = drag = null; },
        overlay(ctx, view) {
          if (!a || !b) return;
          const x1 = view.sx(a.x), y1 = view.sy(a.y), x2 = view.sx(b.x), y2 = view.sy(b.y), d = view.dpr || 1;
          ctx.save(); ctx.lineCap = 'round';
          for (const [w, c] of [[3 * d, '#fff'], [1.2 * d, '#d6249f']]) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
          for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 4.5 * d, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.5 * d; ctx.strokeStyle = '#d6249f'; ctx.stroke(); }
          const m = measure(a, b), label = `${unitText(m.length, paint.app.units || 'px', paint.doc.resolution || 96)}  ${m.angle}°`;
          ctx.font = `${12 * d}px Segoe UI, sans-serif`; const tw = ctx.measureText(label).width, lx = (x1 + x2) / 2 + 8 * d, ly = (y1 + y2) / 2 - 8 * d;
          ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillRect(lx - 4 * d, ly - 13 * d, tw + 8 * d, 18 * d); ctx.fillStyle = '#7a0f58'; ctx.fillText(label, lx, ly);
          ctx.restore();
        },
      }),
      options: ui => {
        readout = ui.h('span', { class: 'pt-opt pt-measure-bar', title: 'Length and angle', textContent: brief() });
        return [readout, ui.button({ label: 'Straighten layer', title: 'Turn the picture by the measured angle so the line becomes level', run: () => straighten(), primary: true }), ui.button({ label: 'Clear', run: () => { a = b = null; show(); } })];
      },
    });
    paint.addMenuItem({ menu: 'Image', label: 'Straighten by the measured line', after: 'Rotate by any angle…', enabled: () => !!(a && b), run: () => straighten() });
    async function straighten() {
      if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) < 2) { paint.toast('Draw a line along something that should be level (a horizon) first.'); return; }
      const deg = straightenAngle(a, b);
      if (Math.abs(deg) < 0.01) { paint.toast('The line is already level.'); return; }
      a = b = null; show();
      await paint.app.rotateImage(deg);
      paint.toast(`Turned the picture by ${deg}°. Undo (Ctrl+Z) puts it back.`);
    }
  },
};
