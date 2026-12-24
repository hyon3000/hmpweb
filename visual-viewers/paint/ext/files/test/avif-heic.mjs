// Paint's AVIF and HEIC files (checklist 211): the HEIF reader (boxes, items, properties, grid / alpha / transforms), YUV to
// RGB, the HEIC decoder (libhevc) on tiny x265 streams wrapped in HEIF files built here by an independent writer, AVIF
// encode -> decode round trips (libavif + libaom), the colour steps (CICP profiles, HDR), the option mapping, and the
// feature's formats and open path in a headless Paint (browser decoder off, no worker: the page fallback).
// The streams were made with x265 from a synthetic 64 x 48 picture (red = 4x, green = 5y, blue = 255 - 2x, a red square at
// 8..23) and a 64 x 48 gray ramp (4x) for alpha; full range, BT.601 matrix in their VUI.
import * as H from '../avif-heif.mjs?v=0';
import * as C from '../avif-codec.mjs?v=0';
import * as W from '../avif-wasm.mjs?v=0';
import feature, * as F from '../avif-heic.mjs?v=0';
import { headlessApp, apiOf } from '../../colour/test/kit.mjs?v=0';
import { parseIcc } from '../../colour/icc.mjs?v=0';

const B64 = {
  c420: 'AAAAAUABDAH//wQIAAADAJ+oAAADAAAeugJAAAAAAUIBAQQIAAADAJ+oAAADAAAeoCCDFlurkyubgIaCggAAAwACAAADADIQAAAAAUQBwXPAiQAAASgBrwV437EWg1k1dB/4fg/8DrMl1iHq15b+FZKvy+X69rXqt5URi4/lT0lLJnaDE2nH4wxgk6in/yF9QWMBBo8MDc7a0+zotQ1QPcaSn+gntA/jfzHCz+wGKr/lGf0Wbq6EEt6CGlczoqLDCLB+LJT72/suOZMjoc612ujsatz2sXC4YtwssvUe2D9Mmd71yhcm8dZ0yZlPT1PF5ZwzdbRR3HclmHTCkqNC0HVj1zJj7BzNI9kdzpT8RFLGeiUy+4zHi6jtbQmqTPyVdOVyLHVZ1PsOzp6eAA4biGbq1xx49CSOWvTdCfnZtk7zlT4KczQzz3gKTKf0P5MgwZG/fXbPEMy6qIICvAdUFRG7+4QzX7Uw9PrFa6QchU08ZH9/BXIA8xozzbQlp4BhmT4cDWmQluMJahGbQ6AxcBsQZMeRoysDGYCf4AT5QqMagy5cS6fLacECj05n7GCbvgR8NXLHUdmcCzfQqkSL0fwFLvUKn6FoVeR/nFNK0LQtSDfU3/OaZL1dEh52XTqghVAm2/8EXM2ws/sh527G2ilN39EiMWDC9LS4d21+3/lcbGp4X2BHll23Evf2fGediRSpDGcWDjBia0JNeFg/+vlEN84WxPh80wXZZsnknmtMWoWzB3F1hs2JZPFds+is47IszOtVB3iMv26a+ivEtnkCn4qhZvQrOrLVgNEVvs0G/FGeLjKsXsji95INnNe2Cq6aLASivkbArfma9s+RkO0g35B0emuyQIZ6KWSFmfLveGXeK1t0Rc+k/xP+I6dKvpu5tbHEspyLfTUJ9joFA63XnoVRuLoA12v6vieB4QoTPi71d5eY6lJBKZ+N05t+6OSVyLfg',
  c444: 'AAAAAUABDAH//wQIAAADAJ4oAAADAAAeugJAAAAAAUIBAQQIAAADAJ4oAAADAAAekAQQYst1cmVzcBDQUEAAAAMAQAAABkIAAAABRAHBcxgwCJAAAAEoAa8FeO5Ysi24TJPFPA97/Z/1Chqn7OGv7P0ELad+vybbER9wZC+zIu5k7ZQn2ANwVRf9LYgNu/VvU3ujm1pwKBKRpQ5B67kutAL//Jlig9U2Le2mpqN6PwHCAyY77oiYJb2IXDyV0DD7X2cLw6+O/OgAfnWpGZGWKN/90RcVp6/T+r4TsDDSwemO4KWshGJLcmaHXd1QLR338rxgN55vTYFdat84S6cbWktmO1jkls61Kl6fi8hcYoqTKmmOdGUJVGMuB7dedHWUfxlNhO2/91n5B+jwjoU0sm6/t3vQCWMLhvrwfscGuKf9dKAl4bpOyA9TZ5vR84tlT6bFFyZAk9PWctk8PsQqtyvU/Y3SZb5rJltrfh7QjiMKCzSagyYwEa8EMLH+G/Cb8Cjm7pNwmbTdZUqEXfdJCZfbE1j07yx/Zd+lXX/t6nEf3GJ+JWV4Za05OgRmvLFYCFiWAKE0WyY1DpV3gO3u59hONa3djGg/E/9fpujZ/S7ANn3Vv6coUgoAtMsBq+W8Z+yp9f/UjaaoVSuNCzMO8YWzk5mKjizC2GZqv7hV56Rh5YZtD9f2R5YVs1JkEST2yJTAqYny4VNMFmRT9FDrV5jmO1RjScB9kUxPCi7wJw63l2UaDKUo6og64x6dctJBgw3l5FfpivqJ0Tk08+WKjRGdYAVlLn4WGyjJDDz0K/vawWWRdqevwJHGb4fzYP4I8NzxH7Bu3zACAh5JIXd6fPzXQLEzDpOrjBXCfnDRDkorBDhfayOumZcLwG7yNfe+OiiW1fAjdDA=',
  c10: 'AAAAAUABDAH//wQIAAADAJ2oAAADAAAeugJAAAAAAUIBAQQIAAADAJ2oAAADAAAeoCCDE2W6uTK5uAhoKCAAAAMAIAAAAwMhAAAAAUQBwXPAiQAAASgBrwV471h54aybnur7Zo3sz5daa2ASbRdBATy+P69tiIvGqOaaor4wESu30XGfkwvFVUt0Lk2fWPj7p4cRnohboa59t3EBjrZ5vMouAzjLndbo7EOuSExN8cuUR7fKLb/LVOppb74IAS99Ex/OpBRwGViOWNMrtBoLRApp538Yjo7dxSd2nzl/Y0xx7j0La7d/nT0nJeacmeR/7lEQYTm3z6VAqx0btDzr91IvKP2m6CN3176D99KiiQ6e2GhDjVx/l+9nKGeNqJs5/3o14EAtbr75EfOsv1h600jSGvU8NPbTJoU9fyAchLQhgSY99+YaocP+wrXt1jVvflc/V5lMjsbzJ/5u0Fly2RjNkSaj2nwhUx5q7O1ucfL7d69YceLevA2hN+ngSVHMV3ckuM1bHHyJ+Top/L7QIni66v2AdNUDw3yjBshH1yAHcOga3IHM8uCXh4to6TPTMJw4WiAB8Vzxej2NDup91NTU0N3SJkSl518HfYDivXB+lzqMjdjRzOZPAeJfIc49DFoGKZtjoZQfBqeGemj9CjBfIpd6UOucfpE0S/dtrJCpG82HeLvj/q2d1Tr53OUWxfcPsQ8p1kWZ7vyu6SWkbknibsULgA==',
  mono: 'AAAAAUABDAH//wQIAAADAJ/oAAADAAAeugJAAAAAAUIBAQQIAAADAJ/oAAADAAAewIIMWW6uTK5sCAAAAwAIAAADAMhAAAAAAUQBwXPAiQAAASgBrgzwurkb9ApHTQWXBRODIoZ1k/wkZjffhfHu7DL+LR/ntC/HxwmOwDqDq/CCrXWqZ/hccL/8OSJZ9/Hv/0TP/k58dT3udgZC4WPkELmBaTtJQ6RuFYEqSuSm/2rMSM2V5YNTbAiIylc7muczupyCPMq06T82SquOcJASqQKeoDEMgMOU00nLSjXdrPQ9IhEmXPejT5ut/R+M+a/KFQuIxI1oEmRS1I3j6Uxm7KOppvZQrgq9ltTs9ukPa7e7UtgCWZx5KO+EiNMxuzQUY/9WQlCX7mETQ25CBXpApRgV/LWpKNqN2hWs1qjOkv65Oz4cfR+b+b/Q/8A=',
};
const stream = k => Uint8Array.from(Buffer.from(B64[k], 'base64'));
const SRC = (x, y) => (x >= 8 && x < 24 && y >= 8 && y < 24) ? [230, 20, 30] : [Math.min(255, x * 4), Math.min(255, y * 5), 255 - x * 2];
const RAMP = x => Math.min(255, x * 4);

/* ---------- an independent HEIF writer (ISO/IEC 23008-12 boxes) ---------- */
const u8 = a => Uint8Array.from(a);
const cat = parts => { const o = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
const be = (v, n) => { const o = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { o[i] = v & 255; v = Math.floor(v / 256); } return o; };
const str = s => Uint8Array.from(s, c => c.charCodeAt(0));
const box = (type, ...p) => { const body = cat(p); return cat([be(body.length + 8, 4), str(type), body]); };
const full = (type, v, f, ...p) => box(type, u8([v, (f >> 16) & 255, (f >> 8) & 255, f & 255]), ...p);
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
// NAL units of an Annex-B stream
function nalUnits(s) {
  const at = [];
  for (let i = 0; i + 2 < s.length; i++) if (s[i] === 0 && s[i + 1] === 0 && s[i + 2] === 1) { at.push(i + 3); i += 2; }
  return at.map((p, k) => { let e = k + 1 < at.length ? at[k + 1] - 3 : s.length; while (e > p && s[e - 1] === 0) e--; return s.subarray(p, e); });
}
const nalType = u => (u[0] >> 1) & 63;
function hevcItem(key, chroma, depth) { // { config: hvcC box, data: length-prefixed slice NAL units }
  const units = nalUnits(stream(key)), ps = units.filter(u => nalType(u) >= 32 && nalType(u) <= 34), slices = units.filter(u => nalType(u) < 32);
  const head = u8([1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 0x5d, 0xf0, 0x00, 0xfc, 0xfc | chroma, 0xf8 | (depth - 8), 0xf8 | (depth - 8), 0, 0, 0x0f, ps.length]);
  return { config: box('hvcC', head, ...ps.map(u => cat([u8([0x80 | nalType(u)]), be(1, 2), be(u.length, 2), u]))), data: cat(slices.map(u => cat([be(u.length, 4), u]))) };
}
const ispe = (w, h) => full('ispe', 0, 0, be(w, 4), be(h, 4));
const irot = a => box('irot', u8([a]));
const imir = a => box('imir', u8([a]));
const clap = (w, h, x = 0, y = 0, d = 1) => box('clap', be(w, 4), be(d, 4), be(h, 4), be(d, 4), be(x >>> 0, 4), be(d, 4), be(y >>> 0, 4), be(d, 4));
const nclx = (p, t, m, fr) => box('colr', str('nclx'), be(p, 2), be(t, 2), be(m, 2), u8([fr ? 0x80 : 0]));
const auxC = urn => full('auxC', 0, 0, str(urn), u8([0]));
const ALPHA_URN = 'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha';
// items: [{ id, type, data, props: [property boxes], hidden }], refs: [[type, from, [to...]]]
function heif({ brands = ['heic', 'mif1'], primary = 1, items, refs = [] }) {
  const ipco = [], ipma = [];
  for (const it of items) ipma.push([it.id, it.props.map(p => { let k = ipco.findIndex(q => same(q, p)); if (k < 0) { ipco.push(p); k = ipco.length - 1; } return k + 1; })]);
  const meta = base => {
    let off = base;
    const locs = items.map(it => { const o = off; off += it.data.length; return cat([be(it.id, 2), be(0, 2), be(1, 2), be(o, 4), be(it.data.length, 4)]); });
    return full('meta', 0, 0,
      full('hdlr', 0, 0, be(0, 4), str('pict'), be(0, 12), u8([0])),
      full('pitm', 0, 0, be(primary, 2)),
      full('iloc', 0, 0, u8([0x44, 0x00]), be(items.length, 2), ...locs),
      full('iinf', 0, 0, be(items.length, 2), ...items.map(it => full('infe', 2, it.hidden ? 1 : 0, be(it.id, 2), be(0, 2), str(it.type), u8([0])))),
      ...(refs.length ? [full('iref', 0, 0, ...refs.map(([t, from, to]) => box(t, be(from, 2), be(to.length, 2), ...to.map(x => be(x, 2)))))] : []),
      box('iprp', box('ipco', ...ipco), full('ipma', 0, 0, be(ipma.length, 4), ...ipma.map(([id, idx]) => cat([be(id, 2), u8([idx.length]), u8(idx.map(k => k | 0x80))])))));
  };
  const ftyp = box('ftyp', str(brands[0]), be(0, 4), ...brands.map(str));
  const first = meta(0), m = meta(ftyp.length + first.length + 8);
  return cat([ftyp, m, box('mdat', ...items.map(it => it.data))]);
}
const coded = (id, key, chroma, depth, extra = [], o = {}) => { const s = hevcItem(key, chroma, depth); return { id, type: 'hvc1', data: s.data, props: [s.config, ispe(64, 48), ...extra], ...o }; };
const grid = (rows, cols, w, h) => u8([0, 0, rows - 1, cols - 1, ...be(w, 2), ...be(h, 2)]);

/* ---------- small helpers ---------- */
const at = (p, x, y) => Array.from(p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4));
function psnr(p, want, skip = null) { // RGB PSNR of picture p against want(x, y) -> [r, g, b] (16-bit pictures are scaled to 8 bits)
  const k = p.data instanceof Uint16Array ? 1 / 257 : 1;
  let se = 0, n = 0;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    if (skip?.(x, y)) continue;
    const w = want(x, y), o = (y * p.width + x) * 4;
    for (let c = 0; c < 3; c++) { se += (p.data[o + c] * k - w[c]) ** 2; n++; }
  }
  return se ? 10 * Math.log10(255 * 255 * n / se) : Infinity;
}
const nearSquare = (x, y) => x >= 5 && x < 27 && y >= 5 && y < 27; // 4:2:0 colour bleeds around the sharp red square
function samePixels(a, b, map) { // a(x, y) == b(map(x, y)) everywhere
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) { const [sx, sy] = map(x, y); if (at(a, x, y).join() !== at(b, sx, sy).join()) return `differs at ${x},${y}`; }
  return true;
}
function synth(w, h, alpha = false) { // a smooth photo-like picture
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, s = Math.sin(x / 9) * Math.cos(y / 7) * 40;
    d[o] = 120 + s + x; d[o + 1] = 90 - s + y; d[o + 2] = 160 + s / 2; d[o + 3] = alpha ? Math.round(255 * x / (w - 1)) : 255;
  }
  return d;
}

export default async function (t) {
  /* ----- container ----- */
  const single = heif({ items: [coded(1, 'c444', 3, 8)] });
  t.eq(H.sniff(single), 'heic', 'sniff: a heic brand is HEIC');
  t.eq(H.sniff(heif({ brands: ['mif1', 'miaf'], items: [coded(1, 'c444', 3, 8)] })), 'heif', 'sniff: mif1 only is HEIF');
  t.eq(H.sniff(heif({ brands: ['avif', 'mif1'], items: [coded(1, 'c444', 3, 8)] })), 'avif', 'sniff: avif brand');
  t.eq(H.sniff(u8([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])), null, 'sniff: a PNG is not HEIF');
  t.eq(H.sniff(u8([0, 0, 0])), null, 'sniff: too short');
  const hf = H.parseHeif(single), it1 = hf.items.get(1);
  t.eq([hf.primary, it1.type, it1.props.map(p => p.type)], [1, 'hvc1', ['hvcC', 'ispe']], 'parseHeif: primary item, type and properties');
  t.eq([it1.props[0].chroma, it1.props[0].depthY, it1.props[0].lengthSize, it1.props[0].nals.map(n => n.type)], [3, 8, 4, [32, 33, 34]], 'hvcC: chroma, depth, NAL length size, parameter sets');
  const ab = H.annexB(it1.props[0], H.itemData(single, hf, it1));
  t.ok(same(ab.subarray(0, 4), u8([0, 0, 0, 1])) && nalUnits(ab).map(nalType).join() === '32,33,34,20', 'annexB: start codes, parameter sets then the slice');
  const plan = H.planPicture(single, hf);
  t.eq([plan.codec, plan.width, plan.height, plan.node.kind, plan.alpha, plan.others], ['hevc', 64, 48, 'coded', null, 0], 'planPicture: one coded HEVC picture');

  /* ----- YUV to RGB ----- */
  const one = (y, u, v, o) => Array.from(H.yuvToRgba({ width: 1, height: 1, bitDepth: 8, chroma: 3, y: u8([y]), u: u8([u]), v: u8([v]), yStride: 1, uvStride: 1, chromaLoc: 0 }, o).subarray(0, 3));
  t.eq(one(235, 128, 128, { matrix: 6, fullRange: false }), [255, 255, 255], 'YUV: limited-range white');
  t.eq(one(16, 128, 128, { matrix: 6, fullRange: false }), [0, 0, 0], 'YUV: limited-range black');
  t.near(one(76, 85, 255, { matrix: 6, fullRange: true }), [254, 0, 0], 2, 'YUV: BT.601 full-range red');
  t.near(one(54, 99, 255, { matrix: 1, fullRange: true }), [254, 0, 0], 2, 'YUV: BT.709 full-range red');
  t.eq(one(200, 100, 50, { matrix: 0, fullRange: true }), [50, 200, 100], 'YUV: identity matrix is GBR');
  t.eq(one(128, 128, 128, { matrix: 8, fullRange: true }), [128, 128, 128], 'YUV: YCgCo gray');
  const deep = H.yuvToRgba({ width: 1, height: 1, bitDepth: 10, chroma: 3, y: Uint16Array.of(1023), u: Uint16Array.of(512), v: Uint16Array.of(512), yStride: 1, uvStride: 1 }, { matrix: 6, fullRange: true });
  t.ok(deep instanceof Uint16Array && deep[0] === 65535 && deep[3] === 65535, '10-bit YUV gives 16-bit RGBA');

  /* ----- picture operations ----- */
  const p3 = { width: 3, height: 2, data: Uint8ClampedArray.from([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255, 4, 0, 0, 255, 5, 0, 0, 255, 6, 0, 0, 255]) };
  const reds = p => Array.from({ length: p.width * p.height }, (_, i) => p.data[i * 4]);
  t.eq([H.rotate(p3, 1).width, reds(H.rotate(p3, 1))], [2, [3, 6, 2, 5, 1, 4]], 'irot 1 turns a quarter anticlockwise');
  t.eq(reds(H.rotate(p3, 2)), [6, 5, 4, 3, 2, 1], 'irot 2: half a turn');
  t.eq(reds(H.rotate(p3, 3)), [4, 1, 5, 2, 6, 3], 'irot 3: three quarters anticlockwise');
  t.eq(reds(H.mirror(p3, 1)), [3, 2, 1, 6, 5, 4], 'imir axis 1 exchanges left and right');
  t.eq(reds(H.mirror(p3, 0)), [4, 5, 6, 1, 2, 3], 'imir axis 0 exchanges top and bottom');
  t.eq(H.clapRect({ wN: 32, wD: 1, hN: 24, hD: 1, xN: 0, xD: 1, yN: 0, yD: 1 }, 64, 48), { x: 16, y: 12, w: 32, h: 24 }, 'clap: centred crop');
  t.eq(H.clapRect({ wN: 32, wD: 1, hN: 24, hD: 1, xN: -8, xD: 1, yN: 2, yD: 1 }, 64, 48), { x: 8, y: 14, w: 32, h: 24 }, 'clap: crop moved from the centre');
  t.eq(H.clapRect({ wN: 31, wD: 2, hN: 24, hD: 1, xN: 0, xD: 1, yN: 0, yD: 1 }, 64, 48), null, 'clap: a crop of half pixels is not valid');
  t.eq(reds(H.unpremultiply({ width: 1, height: 1, data: Uint8ClampedArray.from([64, 0, 0, 128]) })), [128], 'unpremultiply');

  /* ----- HEIC decoding (libhevc) ----- */
  const base = await C.decode(single);
  t.eq([base.width, base.height, base.depth, base.hasAlpha], [64, 48, 8, false], 'HEIC 4:4:4: size, depth, no alpha');
  t.ok(psnr(base, SRC) > 45, 'HEIC 4:4:4: pixels match the source (PSNR ' + psnr(base, SRC).toFixed(1) + ' dB)');
  t.eq([base.cicp.matrix, base.cicp.fullRange], [5, true], 'HEIC: colour information from the stream (VUI) without a colr box');
  const p420 = await C.decode(heif({ items: [coded(1, 'c420', 1, 8)] }));
  t.ok(psnr(p420, SRC, nearSquare) > 40, 'HEIC 4:2:0: pixels match the source away from the red square (PSNR ' + psnr(p420, SRC, nearSquare).toFixed(1) + ' dB)');
  const p10 = await C.decode(heif({ items: [coded(1, 'c10', 1, 10)] }));
  t.ok(p10.depth === 16 && p10.data instanceof Uint16Array && psnr(p10, SRC, nearSquare) > 40, 'HEIC 10-bit: 16-bit pixels that match the source (PSNR ' + psnr(p10, SRC, nearSquare).toFixed(1) + ' dB)');
  const mono = await C.decode(heif({ items: [coded(1, 'mono', 0, 8)] }));
  t.ok(psnr(mono, x => [RAMP(x), RAMP(x), RAMP(x)]) === Infinity, 'HEIC monochrome: exact gray');
  const withAlpha = heif({ items: [coded(1, 'c444', 3, 8), coded(2, 'mono', 0, 8, [auxC(ALPHA_URN)])], refs: [['auxl', 2, [1]]] });
  const pa = await C.decode(withAlpha);
  t.ok(pa.hasAlpha && Array.from({ length: 64 }, (_, x) => at(pa, x, 20)[3] === RAMP(x)).every(Boolean), 'HEIC alpha: the auxiliary picture becomes the alpha channel');
  t.eq(at(pa, 40, 30).slice(0, 3), at(base, 40, 30).slice(0, 3), 'HEIC alpha: colours unchanged');
  const gridFile = heif({ items: [{ id: 10, type: 'grid', data: grid(2, 2, 120, 90), props: [ispe(120, 90)] }, ...[1, 2, 3, 4].map(id => coded(id, 'c444', 3, 8, [], { hidden: true }))], primary: 10, refs: [['dimg', 10, [1, 2, 3, 4]]] });
  const pg = await C.decode(gridFile);
  t.eq([pg.width, pg.height], [120, 90], 'HEIC grid: the output size (tiles cropped)');
  t.eq(samePixels(pg, base, (x, y) => [x % 64, y % 48]), true, 'HEIC grid: every tile in its place');
  t.eq(C.probe(gridFile).width, 120, 'probe: grid size');
  const rot = await C.decode(heif({ items: [coded(1, 'c444', 3, 8, [irot(1)])] }));
  t.eq([rot.width, rot.height, samePixels(rot, base, (x, y) => [63 - y, x])], [48, 64, true], 'HEIC irot: a quarter turn anticlockwise');
  const mirH = await C.decode(heif({ items: [coded(1, 'c444', 3, 8, [imir(1)])] }));
  t.eq(samePixels(mirH, base, (x, y) => [63 - x, y]), true, 'HEIC imir axis 1: left and right exchanged');
  const mirV = await C.decode(heif({ items: [coded(1, 'c444', 3, 8, [imir(0)])] }));
  t.eq(samePixels(mirV, base, (x, y) => [x, 47 - y]), true, 'HEIC imir axis 0: top and bottom exchanged');
  const cropped = await C.decode(heif({ items: [coded(1, 'c444', 3, 8, [clap(32, 24, -8, 0)])] }));
  t.eq([cropped.width, cropped.height, samePixels(cropped, base, (x, y) => [x + 8, y + 12])], [32, 24, true], 'HEIC clap: the clean aperture');
  const cropRot = heif({ items: [coded(1, 'c444', 3, 8, [clap(32, 24), irot(1)])] }), pcr = await C.decode(cropRot);
  t.eq([pcr.width, pcr.height, samePixels(pcr, base, (x, y) => [16 + 31 - y, 12 + x])], [24, 32, true], 'HEIC clap then irot, in property order');
  t.eq([C.probe(cropRot).width, C.probe(cropRot).height], [24, 32], 'probe: size after crop and rotation');
  const badClap = await C.decode(heif({ items: [coded(1, 'c444', 3, 8, [clap(31, 24, 0, 0, 2)])] }));
  t.ok(badClap.width === 64 && badClap.notes.some(n => /crop setting is not valid/.test(n)), 'HEIC: a crop that is not valid is left out, with a note');
  const tagged = await C.decode(heif({ items: [coded(1, 'c444', 3, 8, [nclx(12, 13, 1, true)])] }));
  t.eq([tagged.cicp.primaries, tagged.cicp.matrix], [12, 1], 'HEIC: a colr nclx box wins over the stream');
  const more = await C.decode(heif({ items: [coded(1, 'c444', 3, 8), coded(3, 'c420', 1, 8), coded(4, 'mono', 0, 8)], refs: [['thmb', 4, [1]]] }));
  t.eq(more.notes, ['This file holds more pictures; Paint opened the main one.'], 'HEIC: other pictures are told, a thumbnail is not');
  const idenFile = heif({ items: [{ id: 5, type: 'iden', data: u8([]), props: [ispe(64, 48), irot(1)] }, coded(1, 'c444', 3, 8, [], { hidden: true })], primary: 5, refs: [['dimg', 5, [1]]] });
  const piden = await C.decode(idenFile);
  t.eq([piden.width, samePixels(piden, base, (x, y) => [63 - y, x]), C.probe(idenFile).width], [48, true, 48], 'HEIC iden: a derived picture with its own rotation');
  const cut = single.subarray(0, single.length - 200);
  await t.throws(() => C.decode(cut), 'HEIC: a cut-off file is damaged', e => e.friendly && e.reason === 'damaged' && e.container);
  await t.throws(() => C.decode(u8([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])), 'not HEIF at all', e => e.friendly && e.reason === 'not-heif');
  W.dropCodec('hevc');
  await t.throws(() => C.decodeHeic(single, { load: async () => { throw new Error('no file'); } }), 'HEIC: a missing decoder is "unavailable"', e => e.friendly && e.reason === 'unavailable');
  W.dropCodec('hevc');

  /* ----- AVIF (libavif + libaom) ----- */
  const lw = 48, lh = 32, lossless = synth(lw, lh, true);
  const fileL = await C.encodeAvif(lossless, lw, lh, { lossless: true, keepAlpha: true });
  const decL = await C.decode(fileL);
  t.ok(decL.width === lw && decL.height === lh && decL.depth === 8 && decL.hasAlpha && same(decL.data, lossless), 'AVIF lossless with alpha: every pixel and alpha exact');
  const hl = H.parseHeif(fileL), prim = hl.items.get(hl.primary);
  t.eq([H.sniff(fileL), prim.type, prim.props.some(p => p.type === 'av1C'), prim.props.find(p => p.type === 'ispe')?.width], ['avif', 'av01', true, lw], 'AVIF file: avif brand, av01 item, av1C, ispe');
  t.ok([...hl.items.values()].some(i => (i.refs.auxl || []).includes(hl.primary)), 'AVIF file: an alpha picture is attached');
  const pw = 96, ph = 64, photo = synth(pw, ph);
  const progress = [], file80 = await C.encodeAvif(photo, pw, ph, { quality: 80 }, { progress: v => progress.push(v) });
  const dec80 = await C.decode(file80), q80 = psnr(dec80, (x, y) => Array.from(photo.subarray((y * pw + x) * 4, (y * pw + x) * 4 + 3)));
  t.ok(q80 > 35, 'AVIF quality 80: PSNR above 35 dB (' + q80.toFixed(1) + ' dB, ' + file80.length + ' bytes)');
  t.ok(!dec80.hasAlpha && ![...H.parseHeif(file80).items.values()].some(i => i.refs.auxl), 'AVIF: an opaque picture gets no alpha picture');
  t.ok(progress.length > 0 && progress.at(-1) === 1 && progress.every((v, i) => i === 0 || v >= progress[i - 1]), 'AVIF encode reports progress up to 1');
  const small = await C.encodeAvif(photo, pw, ph, { quality: 20 });
  t.ok(small.length < file80.length, 'AVIF: lower quality makes a smaller file');
  const flat = await C.encodeAvif(lossless, lw, lh, { lossless: true, keepAlpha: false });
  t.ok(!(await C.decode(flat)).hasAlpha, 'AVIF: Keep transparency off drops the alpha');
  await t.throws(() => C.decode(fileL.subarray(0, fileL.length - 40)), 'AVIF: a cut-off file is damaged', e => e.friendly && ['damaged', 'unsupported'].includes(e.reason));
  // the same AV1 picture in a container written here, with a rotation: libavif reports it, Paint applies it
  const av1C = prim.props.find(p => p.type === 'av1C').raw, avRot = heif({ brands: ['avif', 'mif1', 'miaf'], items: [{ id: 1, type: 'av01', data: H.itemData(fileL, hl, prim), props: [box('av1C', av1C), ispe(lw, lh), irot(1)] }] });
  const decR = await C.decode(avRot), opaque = await C.decode(heif({ brands: ['avif', 'mif1', 'miaf'], items: [{ id: 1, type: 'av01', data: H.itemData(fileL, hl, prim), props: [box('av1C', av1C), ispe(lw, lh)] }] }));
  t.eq([decR.width, decR.height, samePixels(decR, opaque, (x, y) => [lw - 1 - y, x])], [lh, lw, true], 'AVIF irot: turned a quarter anticlockwise');

  /* ----- options ----- */
  t.eq(C.encoderSettings({ quality: 80 }, false), { quality: 80, qualityAlpha: 100, speed: 6, lossless: false, alpha: false, yuv444: true }, 'encoder settings: defaults, full colour resolution, no alpha for an opaque picture');
  t.eq(C.encoderSettings({ quality: 150, speed: -3, lossless: false, keepAlpha: true }, true), { quality: 100, qualityAlpha: 100, speed: 0, lossless: false, alpha: true, yuv444: true }, 'encoder settings: clamped quality and speed, alpha kept');
  t.eq(C.encoderSettings({ quality: 30, lossless: true, keepAlpha: false }, true), { quality: 100, qualityAlpha: 100, speed: 6, lossless: true, alpha: false, yuv444: true }, 'encoder settings: lossless means quality 100; Keep transparency off drops alpha');
  t.eq(C.encoderSettings({ quality: 50, chroma: '420' }).yuv444, false, 'encoder settings: 4:2:0 only when asked');
  t.eq([F.speedValue('slow'), F.speedValue('balanced'), F.speedValue('fast'), F.speedValue('??')], [4, 6, 8, 6], 'Encoder speed choices');
  t.eq([F.clampQuality(''), F.clampQuality('70'), F.clampQuality(150), F.clampQuality(-4), F.clampQuality('x')], [80, 70, 100, 0, 80], 'quality field values');
  t.eq(F.optionsFor({ quality: 55, speed: 'fast', lossless: false, keepAlpha: false }), { quality: 55, speed: 8, lossless: false, keepAlpha: false }, 'options window -> encoder options');
  t.eq(F.DEFAULTS, { quality: 80, speed: 'balanced', lossless: false, keepAlpha: true }, 'defaults');

  /* ----- colours ----- */
  t.eq([C.cicpProfile(null), C.cicpProfile({ primaries: 1, transfer: 13 }), C.cicpProfile({ primaries: 2, transfer: 2 }), C.cicpProfile({ primaries: 1, transfer: 1 })], [null, null, null, null], 'CICP: sRGB, BT.709 and unspecified need no profile');
  const p3icc = C.cicpProfile({ primaries: 12, transfer: 13 }), p3p = parseIcc(p3icc);
  t.ok(p3p && p3p.space === 'RGB' && p3p.matrixShaper, 'CICP: Display P3 becomes an RGB profile');
  t.ok(parseIcc(C.cicpProfile({ primaries: 1, transfer: 8 }))?.matrixShaper, 'CICP: linear light becomes a profile');
  const redP3 = { width: 2, height: 1, data: Uint8ClampedArray.from([255, 0, 0, 255, 255, 255, 255, 128]), cicp: { primaries: 12, transfer: 13, matrix: 0, fullRange: true }, icc: null, notes: [] };
  const sP3 = await C.toSrgb(redP3);
  t.ok(sP3.img.data[0] === 255 && sP3.img.data[1] < 20 && sP3.img.data[2] < 20, 'toSrgb: Display P3 red stays red (clipped into sRGB)');
  t.near(Array.from(sP3.img.data.subarray(4, 8)), [255, 255, 255, 128], 1, 'toSrgb: white stays white, alpha kept');
  const plain = await C.toSrgb({ width: 1, height: 1, data: Uint8ClampedArray.from([10, 200, 30, 255]), cicp: { primaries: 1, transfer: 13, matrix: 6, fullRange: true }, icc: null, notes: ['n'] });
  t.eq([Array.from(plain.img.data), plain.notes], [[10, 200, 30, 255], ['n']], 'toSrgb: an sRGB picture is unchanged, notes kept');
  const d16 = await C.toSrgb({ width: 4, height: 1, data: Uint16Array.from([257 * 100, 257 * 150, 257 * 200, 65535, 257 * 100, 257 * 150, 257 * 200, 65535, 257 * 100, 257 * 150, 257 * 200, 65535, 257 * 100, 257 * 150, 257 * 200, 65535]), cicp: { primaries: 1, transfer: 13 }, icc: null });
  t.near(Array.from(d16.img.data.subarray(0, 4)), [100, 150, 200, 255], 1, 'toSrgb: 16-bit to 8-bit');
  const sig = (nits) => { const m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875, y = Math.pow(nits / 10000, m1); return Math.pow((c1 + c2 * y) / (1 + c3 * y), m2); };
  const pq = C.hdrToLinear({ width: 1, height: 1, data: Uint16Array.from([Math.round(sig(203) * 65535), Math.round(sig(203) * 65535), Math.round(sig(203) * 65535), 65535]), cicp: { primaries: 9, transfer: 16 } });
  t.near(Array.from(pq.data), [1, 1, 1, 1], 0.01, 'HDR PQ: 203 cd/m² white is 1.0');
  const hlg = C.hdrToLinear({ width: 1, height: 1, data: Uint16Array.from([49151, 49151, 49151, 65535]), cicp: { primaries: 9, transfer: 18 } });
  t.near(Array.from(hlg.data.subarray(0, 3)), [1, 1, 1], 0.02, 'HDR HLG: 75 % signal is about 1.0 (diffuse white)');
  t.ok(C.isHdr({ cicp: { transfer: 16 } }) && C.isHdr({ cicp: { transfer: 18 } }) && !C.isHdr({ cicp: { transfer: 16 }, icc: u8([1]) }) && !C.isHdr({ cicp: { transfer: 13 } }), 'isHdr: PQ and HLG without a profile');
  const hdrRes = await C.toSrgb({ width: 1, height: 1, data: Uint16Array.from([60000, 30000, 1000, 65535]), cicp: { primaries: 9, transfer: 16 }, icc: null });
  t.ok(hdrRes.hdr && hdrRes.hdr.data instanceof Float32Array && !hdrRes.img, 'toSrgb: HDR pictures go to the toning window as linear light');

  /* ----- the feature in a headless Paint ----- */
  const app = headlessApp([feature]), paint = apiOf(app, 'files.avif-heic');
  t.ok(app.ext.format('heic', 'open') && app.ext.format('heif', 'open') && app.ext.format('avif', 'open'), 'formats: AVIF, HEIC and HEIF open');
  t.eq([app.ext.format('heic', 'save'), app.ext.format('heif', 'save')], [null, null], 'formats: HEIC is never saved (no AVIF bytes under a .heic name)');
  t.ok(app.ext.format('avif', 'save'), 'formats: AVIF saves');
  const rows = app.ext.saveFormats([['png', 'PNG picture', 'image/png']]);
  t.ok(rows.some(r => r[0] === 'avif' && r[1] === 'AVIF picture' && r[2] === 'image/avif' && !r[3].quality) && !rows.some(r => r[0] === 'heic'), 'Save as lists "AVIF picture" (its own options window, no quality slider)');
  F.switches.browser = false;
  try {
    const r1 = await F.openPicture(paint, new File([single], 'photo.heic', { type: 'image/heic' }));
    t.ok(r1?.img && r1.img.width === 64 && psnr(r1.img, SRC) > 45, 'open HEIC (no browser decoder, no worker): the picture');
    const r2 = await F.openPicture(paint, new File([withAlpha], 'alpha.heif'));
    t.ok(r2?.img && at(r2.img, 63, 10)[3] === 252 && at(r2.img, 0, 10)[3] === 0, 'open HEIF with alpha: transparent pixels kept');
    const r3 = await F.openPicture(paint, new File([heif({ items: [coded(1, 'c444', 3, 8), coded(3, 'c420', 1, 8)] })], 'two.heic'));
    t.ok(r3?.doc && r3.doc.layers.length === 1 && r3.doc.width === 64 && r3.notes.length === 1, 'open HEIC with more pictures: a document with the note');
    const r4 = await F.openPicture(paint, new File([fileL], 'pic.avif'));
    t.ok(r4?.img && same(r4.img.data, lossless), 'open AVIF with HMP\'s decoder: exact pixels');
    await t.throws(() => F.openPicture(paint, new File([cut], 'cut.heic')), 'open a cut-off HEIC: one sentence', e => e.message === "This HEIC photo is damaged, so Paint can't open it.");
    await t.throws(() => F.openPicture(paint, new File([u8([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])], 'x.heic')), 'open a file that is not HEIF', e => e.message === 'This file is damaged, or it is not a HEIC photo.');
    F.switches.codecs = false;
    await t.throws(() => F.openPicture(paint, new File([single], 'photo.heic')), 'open HEIC when HMP\'s codecs cannot run: the HEIC note', e => e.message === F.HEIC_NOTE);
    await t.throws(() => F.openPicture(paint, new File([fileL], 'pic.avif')), 'open AVIF when no decoder can run: one sentence', e => /newer Chrome, Firefox or Safari/.test(e.message));
    F.switches.codecs = true;
    const huge = heif({ items: [{ id: 10, type: 'grid', data: grid(2, 2, 12000, 11000), props: [ispe(12000, 11000)] }, ...[1, 2, 3, 4].map(id => coded(id, 'c444', 3, 8, [], { hidden: true }))], primary: 10, refs: [['dimg', 10, [1, 2, 3, 4]]] });
    await t.throws(() => F.openPicture(paint, new File([huge], 'huge.heic')), 'a HEIC photo of 132 million pixels: too big, one sentence', e => e.message === 'This picture is too big to open here.');
    t.eq(feature.switches, F.switches, 'the switches are reachable through the feature object (browser tests)');
  } finally { Object.assign(F.switches, { browser: true, worker: true, codecs: true }); }
  t.eq(F.openFailure(paint, { reason: 'unavailable', codec: 'hevc' }, 'heic').message, F.HEIC_NOTE, 'HEIC note when the decoder cannot run');
  t.eq(F.openFailure(paint, { reason: 'unsupported' }, 'heic').message, F.HEIC_NOTE, 'HEIC note for a kind of HEIC that cannot be decoded');
  t.ok(/newer Chrome, Firefox or Safari/.test(F.openFailure(paint, { reason: 'unavailable', codec: 'av1' }, 'avif').message), 'AVIF decoder unavailable: one sentence');
  t.eq(F.openFailure(paint, { reason: 'memory' }, 'avif').message, 'This picture is too big to open here.', 'too big: one sentence');
  t.ok(W.canRunAvif() === true, 'this runtime has WebAssembly exception handling (the AVIF codecs can run)');
}
