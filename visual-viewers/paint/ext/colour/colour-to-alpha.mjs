// Colour to alpha, as GIMP's Colors > Color to Alpha: the chosen colour becomes transparent, colours near it become
// partly transparent, and every pixel keeps its look on top of that colour.
//
// SPDX-License-Identifier: GPL-3.0-or-later
// This file is a port of GEGL's gegl:color-to-alpha operation (operations/common-gpl3+/color-to-alpha.c, GPL-3.0-or-later):
// Color To Alpha plug-in v1.0 by Seth Burgess (1999), algorithm by clahey; Copyright (C) 1995 Spencer Kimball and Peter
// Mattis, (C) 2011 Robert Sasu, (C) 2012 Øyvind Kolås, (C) 2017 Ell (transparency and opacity thresholds).
// It is free software under the GNU General Public License version 3 or later (licenses/GPL-3.0.txt) and comes WITHOUT ANY
// WARRANTY. Like GIMP 2.10 on an 8-bit sRGB layer it works on the 8-bit values / 255 in single-precision floats ("R'G'B'A
// float") and rounds back to 8 bits the way babl does (255 x v + 0.5, cut), so the result matches GIMP's.

const f = Math.fround, EPSILON = 0.00001; // EPSILON is a double in the C code: the comparisons with it are made in doubles

// img { width, height, data RGBA } -> a new picture. color: [r, g, b] (0..255) or '#rrggbb'; thresholds 0..1.
export function colourToAlpha(img, { color = [255, 255, 255], transparency = 0, opacity = 1 } = {}) {
  const rgb = typeof color === 'string' ? hexRgb(color) : color;
  const c = [f(rgb[0] / 255), f(rgb[1] / 255), f(rgb[2] / 255)];
  const tt = f(transparency), ot = f(opacity);
  const src = img.data, out = new Uint8ClampedArray(src.length), n = src.length;
  const u8 = new Float32Array(256); for (let v = 0; v < 256; v++) u8[v] = f(v / 255);
  // the alpha a channel distance d gives (one table per channel and side: the formula only depends on d)
  const div = [0, 1, 2].map(i => [f(Math.min(ot, c[i]) - tt), f(Math.min(ot, f(1 - c[i])) - tt)]);
  const s = new Float32Array(3);
  for (let p = 0; p < n; p += 4) {
    let dist = 0, alpha = 0;
    s[0] = u8[src[p]]; s[1] = u8[src[p + 1]]; s[2] = u8[src[p + 2]];
    for (let i = 0; i < 3; i++) {
      const d = Math.abs(f(s[i] - c[i]));
      let a;
      if (d < tt + EPSILON) a = 0;
      else if (d > ot - EPSILON) a = 1;
      else a = f(f(d - tt) / div[i][s[i] < c[i] ? 0 : 1]);
      if (a > alpha) { alpha = a; dist = d; }
    }
    if (alpha > EPSILON) {
      const ratio = f(tt / dist), inv = f(1 / alpha);
      for (let i = 0; i < 3; i++) {
        const k = f(c[i] + f(f(s[i] - c[i]) * ratio));
        out[p + i] = toU8(f(k + f(f(s[i] - k) * inv)));
      }
    } else { out[p] = src[p]; out[p + 1] = src[p + 1]; out[p + 2] = src[p + 2]; }
    out[p + 3] = toU8(f(u8[src[p + 3]] * alpha));
  }
  return { width: img.width, height: img.height, data: out };
}

// babl's float -> u8 (extensions/simple.c): 0 at or below 0, 255 at or above 1, else (unsigned char)(255 * v + 0.5f)
function toU8(v) { return v >= 1 ? 255 : v <= 0 ? 0 : Math.floor(f(f(255 * v) + 0.5)); }
function hexRgb(s) { const m = /^#?([0-9a-f]{6})$/i.exec(String(s).trim()); const n = m ? parseInt(m[1], 16) : 0xffffff; return [n >> 16 & 255, n >> 8 & 255, n & 255]; }

export default {
  id: 'colour.to-alpha',
  name: 'Colour to alpha',
  setup(paint) {
    paint.addFilter({
      id: 'colour.to-alpha',
      name: 'Colour to alpha',
      group: 'Adjust', // GIMP: Colors > Color to Alpha
      params: [
        { key: 'color', label: 'Colour', type: 'color', default: '#ffffff' },
        { key: 'transparency', label: 'Transparency threshold', type: 'number', min: 0, max: 1, step: 0.001, default: 0 },
        { key: 'opacity', label: 'Opacity threshold', type: 'number', min: 0, max: 1, step: 0.001, default: 1 },
      ],
      apply: (img, p) => colourToAlpha(img, { color: p.color, transparency: p.transparency, opacity: p.opacity }),
    });
  },
};
