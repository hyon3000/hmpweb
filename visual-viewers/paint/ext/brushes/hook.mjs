// The link between the brushes features (dynamics, tips) and Paint's brush engine: one stroke hook that adds a tool's
// brush tip, dynamics and pen settings to each stroke. Each feature provides its part (provide('dyn' | 'pen' | 'tip' |
// 'tilt' | 'pickTip' | 'setTip' | 'tipName', fn)); whichever is set up first installs the hook. Not a feature itself.
import { setStrokeHook, brushById } from '../../paint-brush.mjs?v=0';
import { makeDabber, dynActive, penActive } from './dynamics-core.mjs?v=0';

// Tools whose strokes take brush settings; other strokes (for example Edit > Stroke the selection, Paths > Stroke with
// brush) use the brush's settings, as Photoshop strokes paths with the brush.
export const BRUSH_TOOLS = Object.freeze(['brush', 'pencil', 'eraser', 'clone', 'heal', 'smudge', 'blur', 'sharpen', 'dodge', 'burn', 'sponge', 'history-brush', 'persp-clone', 'bg-eraser']);
export const TOOL_NAMES = Object.freeze({ brush: 'Brush', pencil: 'Pencil', eraser: 'Eraser', clone: 'Clone stamp', heal: 'Healing brush', smudge: 'Smudge', blur: 'Blur', sharpen: 'Sharpen', dodge: 'Dodge', burn: 'Burn', sponge: 'Sponge', 'history-brush': 'History brush', 'persp-clone': 'Perspective clone', 'bg-eraser': 'Background eraser' });
const DIRECT = new Set(['heal', 'smudge', 'blur', 'sharpen', 'dodge', 'burn', 'sponge']);
export const settingsTool = toolId => BRUSH_TOOLS.includes(toolId) ? toolId : 'brush';

const providers = {};
let installed = null; // { app, off }
export function provide(paint, kind, fn) {
  providers[kind] = fn;
  if (installed?.app === paint.app) return;
  installed?.off();
  const off = setStrokeHook('brushes', o => strokeExtras(paint, settingsTool(paint.app?.toolId), o));
  installed = { app: paint.app, off };
  paint.on('close', () => { if (installed?.app === paint.app) { installed.off(); installed = null; for (const k of Object.keys(providers)) delete providers[k]; } });
}
export const provided = kind => providers[kind] || null;

const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
// The options a stroke of tool toolId gets (also used by the preview in Brush settings, with o from there).
export function strokeExtras(paint, toolId, o) {
  if (o.noHooks) return null;
  const dyn = providers.dyn?.(toolId) || null, pen = providers.pen?.() || null, tip = providers.tip?.(toolId) || null;
  const extra = {};
  if (dyn && dyn.spacing != null) extra.spacing = dyn.spacing / 100;
  else if (tip) extra.spacing = tip.spacing ?? 0.25;
  if (tip) extra.tip = tip;
  const dynOn = dynActive(dyn), penOn = penActive(pen, { pressureOpacity: o.pressureOpacity });
  if (dynOn || penOn || tip) {
    const app = paint.app, fg = app?.colors?.fg, bg = app?.colors?.bg, c = o.color;
    extra.dabs = makeDabber({
      dyn: dynOn ? dyn : null, pen, pressureSize: o.pressureSize !== false, pressureOpacity: !!o.pressureOpacity,
      flow: o.flow ?? brushById(o.tool === 'paint' || o.tool === 'erase' ? o.brush || 'brush' : 'brush').flow ?? 1,
      color: c || null, other: c && fg && bg ? (same(c, fg) ? bg : fg) : c,
      noScatter: DIRECT.has(o.tool), noSizeJitter: o.tool === 'smudge', noColor: o.tool !== 'paint',
    });
    if (providers.tilt) extra.tilt = providers.tilt;
  }
  return Object.keys(extra).length ? extra : null;
}
