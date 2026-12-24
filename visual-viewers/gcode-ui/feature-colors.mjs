// Default colour of every line type, by the slicer's own feature name (lower case), so two names that libvgcode would see as one role still look different.
// Values: OrcaSlicer src/libvgcode/src/ViewerImpl.cpp (DEFAULT_EXTRUSION_ROLES_COLORS, incl. its extra roles BottomSurface, InternalBridgeInfill, Brim,
// SupportTransition) - identical for the first 15 roles to PrusaSlicer's libvgcode, which gives the Prusa names. Cura / ideaMaker / Simplify3D names are mapped
// to the nearest of these. NC move types use the colours of the roles they borrow.
const rgb = (r, g, b) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
const C = {
  perimeter: rgb(255, 230, 77), external: rgb(255, 125, 56), overhang: rgb(31, 31, 255), infill: rgb(176, 48, 41), solid: rgb(150, 84, 204), top: rgb(240, 64, 64),
  ironing: rgb(255, 140, 105), bridge: rgb(77, 128, 186), gap: rgb(255, 255, 255), skirt: rgb(0, 135, 110), support: rgb(0, 255, 0), interface: rgb(0, 128, 0),
  tower: rgb(179, 227, 171), custom: rgb(94, 209, 148), bottom: rgb(102, 92, 199), brim: rgb(0, 59, 110), transition: rgb(0, 64, 0), shell: rgb(183, 224, 74),
  cut: rgb(255, 230, 77), plunge: rgb(240, 64, 64), arc: rgb(77, 166, 255), drill: rgb(176, 48, 41),
};
const BY_NAME = {
  // OrcaSlicer / Bambu Studio
  'inner wall': C.perimeter, 'outer wall': C.external, 'overhang wall': C.overhang, 'sparse infill': C.infill, 'internal solid infill': C.solid, 'top surface': C.top,
  'bottom surface': C.bottom, 'ironing': C.ironing, 'bridge': C.bridge, 'internal bridge': rgb(122, 168, 214), 'gap infill': C.gap, 'skirt': C.skirt, 'brim': C.brim,
  'support': C.support, 'support interface': C.interface, 'support transition': C.transition, 'prime tower': C.tower, 'floating vertical shell': C.shell, 'custom': C.custom,
  // PrusaSlicer / SuperSlicer
  'perimeter': C.perimeter, 'external perimeter': C.external, 'overhang perimeter': C.overhang, 'internal infill': C.infill, 'solid infill': C.solid, 'top solid infill': C.top,
  'bridge infill': C.bridge, 'gap fill': C.gap, 'skirt/brim': C.skirt, 'support material': C.support, 'support material interface': C.interface, 'wipe tower': C.tower,
  // Cura / ideaMaker
  'wall-inner': C.perimeter, 'wall-outer': C.external, 'skin': C.top, 'fill': C.infill, 'support-interface': C.interface, 'prime-tower': C.tower, 'shell-inner': C.perimeter,
  'shell-outer': C.external, 'raft': C.brim, 'infill': C.infill, 'top-bottom': C.solid, 'wall': C.perimeter, 'inner-wall': C.perimeter, 'outer-wall': C.external,
  'solid-infill': C.solid, 'top-skin': C.top, 'bottom-skin': C.bottom,
  // Simplify3D
  'outer perimeter': C.external, 'inner perimeter': C.perimeter, 'solid layer': C.solid, 'dense infill': C.solid, 'dense support': C.interface, 'prime pillar': C.tower, 'ooze shield': C.tower, 'gap': C.gap,
  // NC move types
  'cut': C.cut, 'plunge': C.plunge, 'arc': C.arc, 'drill': C.drill, 'none': rgb(230, 179, 179),
};
// Unknown names get a stable colour made from the name, so they stay distinguishable and keep the same colour next time.
export function defaultFeatureColor(name) {
  const k = String(name).trim().toLowerCase(); if (BY_NAME[k]) return BY_NAME[k];
  let h = 0; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0;
  const hue = h % 360, s = 0.6, l = 0.58, a = s * Math.min(l, 1 - l), f = n => { const q = (n + hue / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(q - 3, 9 - q, 1)))); };
  return rgb(f(0), f(8), f(4));
}
