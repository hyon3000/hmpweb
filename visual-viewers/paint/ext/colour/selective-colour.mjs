// Selective colour, as Photoshop's Image > Adjustments > Selective Color: add or take away cyan, magenta, yellow and black
// in the reds, yellows, greens, cyans, blues, magentas, whites, neutrals or blacks of the picture, relative or absolute.
// The maths is Photoshop's as measured and published by Clément Bœsch ("Understanding selective coloring in Adobe
// Photoshop", blog.pkh.me, 2015), written here from that description:
//   each range r has a weight W_r(pixel) in 0..255: reds / greens / blues where that channel is the largest, W = max - mid;
//   cyans / magentas / yellows where red / green / blue is the smallest, W = mid - min; whites where all > 127.5,
//   W = (min - 127.5) x 2; blacks where all < 127.5, W = (127.5 - max) x 2; neutrals W = 255 - (|max - 127.5| + |min - 127.5|).
//   Cyan moves red, magenta green, yellow blue: for channel value v (0..255) and slider a (-1..1, the % / 100), black k:
//   delta = clip(((-1 - a) x k - a) x m, -v / 255, 1 - v / 255) x W, with m = 1 (absolute) or 1 - v / 255 (relative);
//   the deltas of all ranges are added and the sum is rounded once.

export const RANGES = [['reds', 'Reds'], ['yellows', 'Yellows'], ['greens', 'Greens'], ['cyans', 'Cyans'], ['blues', 'Blues'], ['magentas', 'Magentas'], ['whites', 'Whites'], ['neutrals', 'Neutrals'], ['blacks', 'Blacks']];
const INKS = [['c', 'Cyan'], ['m', 'Magenta'], ['y', 'Yellow'], ['k', 'Black']];
const H = 127.5;

// The weight of range index r (RANGES order) for one pixel.
export function weight(r, R, G, B) {
  const max = Math.max(R, G, B), min = Math.min(R, G, B), mid = R + G + B - max - min;
  switch (r) {
    case 0: return R === max ? max - mid : 0;   // reds
    case 1: return B === min ? mid - min : 0;   // yellows
    case 2: return G === max ? max - mid : 0;   // greens
    case 3: return R === min ? mid - min : 0;   // cyans
    case 4: return B === max ? max - mid : 0;   // blues
    case 5: return G === min ? mid - min : 0;   // magentas
    case 6: return min > H ? (min - H) * 2 : 0; // whites
    case 7: return 255 - (Math.abs(max - H) + Math.abs(min - H)); // neutrals (0 for pure black and pure white)
    case 8: return max < H ? (H - max) * 2 : 0; // blacks
    default: return 0;
  }
}

// img -> a new picture. adjust: { reds: [c, m, y, k], ... } in percent (-100..100); relative (Photoshop's default) or absolute.
export function selectiveColour(img, adjust, { relative = true } = {}) {
  const list = [];
  RANGES.forEach(([key], r) => { const a = adjust[key]; if (a && a.some(v => v)) list.push([r, a[0] / 100, a[1] / 100, a[2] / 100, a[3] / 100]); });
  const src = img.data, out = new Uint8ClampedArray(src);
  if (!list.length) return { width: img.width, height: img.height, data: out };
  for (let p = 0; p < src.length; p += 4) {
    const R = src[p], G = src[p + 1], B = src[p + 2];
    let dr = 0, dg = 0, db = 0;
    for (const [r, c, m, y, k] of list) {
      const w = weight(r, R, G, B);
      if (w <= 0) continue;
      dr += delta(R, c, k, w, relative); dg += delta(G, m, k, w, relative); db += delta(B, y, k, w, relative);
    }
    out[p] = R + Math.round(dr); out[p + 1] = G + Math.round(dg); out[p + 2] = B + Math.round(db);
  }
  return { width: img.width, height: img.height, data: out };
}
function delta(v, a, k, w, relative) {
  const lo = -v / 255, hi = 1 - v / 255;
  const x = ((-1 - a) * k - a) * (relative ? hi : 1);
  return (x < lo ? lo : x > hi ? hi : x) * w;
}

// the settings of the Adjustments window: the colour to work on, four sliders for each colour, the method
export const PARAMS = [
  { key: 'colors', label: 'Colours', type: 'choice', choices: RANGES, default: 'reds' },
  ...RANGES.flatMap(([key, name]) => INKS.map(([ink, inkName]) => ({ key: key + '_' + ink, label: name + ': ' + inkName, type: 'int', min: -100, max: 100, step: 1, default: 0, unit: '%' }))),
  { key: 'method', label: 'Method', type: 'choice', choices: [['relative', 'Relative'], ['absolute', 'Absolute']], default: 'relative' },
];
export const tableOf = p => Object.fromEntries(RANGES.map(([key]) => [key, INKS.map(([ink]) => +p[key + '_' + ink] || 0)]));

export default {
  id: 'colour.selective',
  name: 'Selective colour',
  setup(paint) {
    paint.addAdjustment({
      id: 'colour.selective',
      name: 'Selective colour',
      params: PARAMS,
      apply: (img, p) => selectiveColour(img, tableOf(p), { relative: p.method !== 'absolute' }),
    });
    // Photoshop shows only the four sliders of the colour chosen in "Colours"; the settings window lists every setting, so
    // the rows of the other colours are hidden in it (and in the effects gallery). Without this every slider shows.
    let watching = false;
    const watch = () => {
      const host = paint.app.dialog;
      if (watching || !host || typeof MutationObserver === 'undefined') return;
      watching = true;
      const scan = () => { for (const box of host.querySelectorAll('.pt-params:not([data-sel-colour])')) enhance(box); };
      new MutationObserver(scan).observe(host, { childList: true, subtree: true });
      scan();
    };
    paint.on('command', watch);
    paint.on('doc', watch);
    if (typeof window !== 'undefined') setTimeout(watch, 0);
  },
};

// Shows only the rows of the chosen colour in a settings box made from PARAMS (rows in PARAMS order).
function enhance(box) {
  const rows = [...box.children], pick = rows[0]?.querySelector?.('select[aria-label="Colours"]');
  const ours = pick && rows.length === PARAMS.length && [...pick.options].map(o => o.value).join() === RANGES.map(r => r[0]).join();
  box.dataset.selColour = ours ? '1' : '0';
  if (!ours) return;
  const show = () => { const r = RANGES.findIndex(([k]) => k === pick.value); rows.forEach((row, i) => { if (i > 0 && i < rows.length - 1) row.style.display = Math.floor((i - 1) / 4) === r ? '' : 'none'; }); };
  pick.addEventListener('change', show);
  show();
}
