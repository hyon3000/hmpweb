// ICC profiles and colour conversion (Little CMS in WebAssembly, and the plain JavaScript matrix/TRC converter):
// a synthetic Adobe RGB (1998) picture converted to sRGB is checked against the colour maths done by hand and against
// LittleCMS 2.17 run through Pillow's ImageCms (the REF numbers, made with the same profiles); CMYK with Coated FOGRA39.
import { buildProfile, parseIcc, isSrgb, isSrgbGray, ADOBE_RGB, ADOBE_GAMMA, SRGB, colorants, inv3, srgbEncode, srgbProfile, graySrgbProfile, shaperToSrgb, profileName } from '../icc.mjs?v=0';
import { engine, toSrgb8, fromSrgb8, proofer, defaultCmyk, srgbToLab, labToSrgb } from '../cms.mjs?v=0';

// LittleCMS 2.17 (Pillow 11.3 ImageCms, relative colorimetric + black point compensation, destination its built-in sRGB):
// adobe: the 125 colours of [0, 37, 128, 200, 255]^3 in our synthetic Adobe RGB profile; cmyk: Coated FOGRA39 (colord's
// FOGRA39L_coated.icc) to sRGB; to_cmyk: sRGB to it; gray22: a gamma 2.2 gray profile to sRGB
const REF = {"adobe":[[0,0,0],[0,0,33],[0,0,132],[0,0,205],[0,0,255],[0,32,0],[0,32,32],[0,32,131],[0,32,205],[0,32,255],[0,129,0],[0,129,17],[0,129,129],[0,129,204],[0,129,255],[0,201,0],[0,201,0],[0,201,125],[0,201,201],[0,201,255],[0,255,0],[0,255,0],[0,255,120],[0,255,199],[0,255,255],[39,0,0],[39,0,33],[39,0,132],[39,0,205],[39,0,255],[32,32,0],[32,32,32],[32,32,131],[32,32,205],[32,32,255],[0,129,0],[0,129,17],[0,129,129],[0,129,204],[0,129,255],[0,201,0],[0,201,0],[0,201,125],[0,201,201],[0,201,255],[0,255,0],[0,255,0],[0,255,120],[0,255,199],[0,255,255],[150,0,0],[150,0,33],[150,0,132],[150,0,205],[150,0,255],[149,32,0],[149,32,32],[149,32,131],[149,32,205],[149,32,255],[129,129,0],[129,129,17],[129,129,129],[129,129,204],[129,129,255],[77,201,0],[77,201,0],[77,201,125],[77,201,201],[77,201,255],[0,255,0],[0,255,0],[0,255,120],[0,255,199],[0,255,255],[234,0,0],[234,0,33],[234,0,132],[234,0,205],[234,0,255],[233,32,0],[233,32,32],[233,32,131],[233,32,205],[233,32,255],[222,129,0],[222,129,17],[222,129,129],[222,129,204],[222,129,255],[201,201,0],[201,201,0],[201,201,125],[201,201,201],[201,201,255],[174,255,0],[174,255,0],[174,255,120],[174,255,199],[174,255,255],[255,0,0],[255,0,33],[255,0,132],[255,0,205],[255,0,255],[255,32,0],[255,32,32],[255,32,131],[255,32,205],[255,32,255],[255,129,0],[255,129,17],[255,129,129],[255,129,204],[255,129,255],[255,201,0],[255,201,0],[255,201,125],[255,201,201],[255,201,255],[255,255,0],[255,255,0],[255,255,120],[255,255,199],[255,255,255]],"cmyk_in":[[0,0,0,0],[255,0,0,0],[0,255,0,0],[0,0,255,0],[0,0,0,255],[255,255,255,255],[128,64,32,16],[0,0,0,128],[200,10,180,0]],"cmyk":[[255,255,255],[0,159,227],[230,0,126],[255,237,0],[31,31,29],[3,1,0],[133,165,193],[157,157,157],[23,166,111]],"srgb_in":[[255,255,255],[0,0,0],[255,0,0],[0,128,255],[128,128,128],[30,200,90]],"to_cmyk":[[0,0,0,0],[213,183,127,252],[0,247,251,0],[189,121,0,0],[129,105,104,43],[178,0,206,0]],"gray22":[0,12,62,129,201,255]};
const VALS = [0, 37, 128, 200, 255], CUBE = VALS.flatMap(r => VALS.flatMap(g => VALS.map(b => [r, g, b])));

export default async function (t) {
  // the profiles we write
  const adobe = buildProfile({ desc: 'Adobe RGB (1998) compatible', primaries: ADOBE_RGB, gamma: ADOBE_GAMMA }), pa = parseIcc(adobe);
  t.near(pa.colorants.flat(), [0.6097, 0.2053, 0.1492, 0.3111, 0.6257, 0.0632, 0.0195, 0.0609, 0.7446], 0.00015, 'Adobe RGB colorants (D50, as published)');
  t.eq([pa.space, pa.pcs, pa.cls, pa.desc, pa.version, pa.matrixShaper], ['RGB', 'XYZ', 'mntr', 'Adobe RGB (1998) compatible', 2.1, true], 'a v2.1 matrix/TRC display profile');
  t.near(pa.trc[0].g, 2.19921875, 0.002, 'gamma 563/256');
  const ps = parseIcc(srgbProfile());
  t.ok(isSrgb(ps) && !isSrgb(pa), 'our sRGB profile is recognised as sRGB, Adobe RGB is not');
  t.ok(srgbProfile().length < 3000 && profileName(srgbProfile()) === 'sRGB IEC61966-2.1', 'sRGB profile: small, named as usual');
  t.ok(isSrgbGray(parseIcc(graySrgbProfile())), 'the gray profile with the sRGB curve');
  t.eq(parseIcc(new Uint8Array(200)), null, 'not a profile: null');

  // the colour maths by hand: Adobe RGB -> linear -> XYZ (D65) -> linear sRGB -> sRGB
  const M = matrixD65(ADOBE_RGB), S = inv3(matrixD65(SRGB));
  const hand = CUBE.map(c => { const lin = c.map(v => (v / 255) ** ADOBE_GAMMA), xyz = mulv(M, lin); return mulv(S, xyz).map(v => Math.round(255 * srgbEncode(Math.min(1, Math.max(0, v))))); });
  const diff = (a, b) => Math.max(...a.flatMap((p, i) => p.map((v, j) => Math.abs(v - b[i][j]))));
  t.ok(diff(hand, REF.adobe) <= 1, 'LittleCMS (Pillow) agrees with the maths within 1 (max ' + diff(hand, REF.adobe) + ')');

  const e = await engine();
  t.ok(!!e, 'Little CMS loads (WebAssembly)');
  const n = CUBE.length, src = Uint8Array.from(CUBE.flat());
  const r = await toSrgb8({ samples: src, width: n, height: 1, space: 'rgb', icc: adobe });
  const got = CUBE.map((_, i) => [...r.data.subarray(i * 4, i * 4 + 3)]);
  t.eq(r.by, 'lcms', 'converted by Little CMS');
  t.ok(diff(got, REF.adobe) === 0, 'Adobe RGB -> sRGB: same as LittleCMS 2.17 in Pillow (max ' + diff(got, REF.adobe) + ')');
  t.ok(diff(got, hand) <= 1, 'and within 1 of the maths by hand');
  t.ok(r.data.every((v, i) => i % 4 !== 3 || v === 255), 'opaque');
  // the JavaScript converter (no WebAssembly): the same within 1
  const js = shaperToSrgb(pa)(src, n, { bits: 8, stride: 3 });
  const gotJs = CUBE.map((_, i) => [0, 1, 2].map(j => Math.round(js[i * 4 + j] / 257)));
  t.ok(diff(gotJs, REF.adobe) <= 1, 'the JavaScript matrix/TRC converter agrees within 1 (max ' + diff(gotJs, REF.adobe) + ')');
  // 16-bit Adobe RGB with alpha: dithered to 8 bits, averages stay right, alpha kept
  const W = 64, H = 64, s16 = new Uint16Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { s16[i * 4] = 40000; s16[i * 4 + 1] = 20000; s16[i * 4 + 2] = 9000; s16[i * 4 + 3] = 32768; }
  const r16 = await toSrgb8({ samples: s16, width: W, height: H, space: 'rgb', bits: 16, alpha: true, icc: adobe });
  const mean = k => { let s = 0; for (let i = 0; i < W * H; i++) s += r16.data[i * 4 + k]; return s / (W * H); };
  const exp = mulv(S, mulv(M, [40000, 20000, 9000].map(v => (v / 65535) ** ADOBE_GAMMA))).map(v => 255 * srgbEncode(Math.max(0, Math.min(1, v))));
  t.near([mean(0), mean(1), mean(2)], exp, 0.35, '16-bit: the averages of the dithered 8-bit result are right');
  t.near(mean(3), 32768 / 257, 0.6, '16-bit alpha kept');
  // a file without a profile, or with sRGB: pixels exactly as they are
  const same = await toSrgb8({ samples: src, width: n, height: 1, icc: srgbProfile() });
  t.ok(same.by === 'srgb' && CUBE.every((c, i) => c.every((v, j) => same.data[i * 4 + j] === v)), 'sRGB pictures are not touched');
  const bad = await toSrgb8({ samples: src, width: n, height: 1, icc: new Uint8Array(300) });
  t.ok(bad.by === 'srgb' && /damaged/.test(bad.note), 'a damaged profile: pixels as they are, with a note');

  // gray: a gamma 2.2 profile
  const g22 = buildProfile({ desc: 'Gray gamma 2.2', gray: true, gamma: 2.2 });
  const rg = await toSrgb8({ samples: Uint8Array.from([0, 20, 64, 128, 200, 255]), width: 6, height: 1, space: 'gray', icc: g22 });
  t.eq([0, 1, 2, 3, 4, 5].map(i => rg.data[i * 4]), REF.gray22, 'gray gamma 2.2 -> sRGB like LittleCMS in Pillow');
  t.ok([0, 1, 2, 3, 4, 5].every(i => rg.data[i * 4] === rg.data[i * 4 + 1] && rg.data[i * 4 + 1] === rg.data[i * 4 + 2]), 'grays stay gray');

  // CMYK: Coated FOGRA39 (the default CMYK profile)
  const fog = await defaultCmyk();
  t.eq([fog.length, parseIcc(fog).space, parseIcc(fog).desc], [122044, 'CMYK', 'FOGRA39L Coated'], 'Coated FOGRA39 profile is there');
  const rc = await toSrgb8({ samples: Uint8Array.from(REF.cmyk_in.flat()), width: REF.cmyk_in.length, height: 1, space: 'cmyk' });
  const gotC = REF.cmyk_in.map((_, i) => [...rc.data.subarray(i * 4, i * 4 + 3)]);
  t.ok(diff(gotC, REF.cmyk) <= 1, 'CMYK -> sRGB like LittleCMS in Pillow (max ' + diff(gotC, REF.cmyk) + ')');
  // Photoshop / Adobe JPEG CMYK is stored inverted (0 = full ink)
  const inv = Uint8Array.from(REF.cmyk_in.flat().map(v => 255 - v));
  const ri = await toSrgb8({ samples: inv, width: REF.cmyk_in.length, height: 1, space: 'cmyk', inverted: true });
  t.eq(Array.from(ri.data), Array.from(rc.data), 'inverted CMYK gives the same colours');
  const rgba = Uint8ClampedArray.from(REF.srgb_in.flatMap(c => [...c, 255]));
  const tc = await fromSrgb8(rgba, REF.srgb_in.length, 1, { space: 'cmyk' });
  const gotK = REF.srgb_in.map((_, i) => [...tc.samples.subarray(i * 4, i * 4 + 4)]);
  t.ok(diff(gotK, REF.to_cmyk) <= 1, 'sRGB -> CMYK like LittleCMS in Pillow (max ' + diff(gotK, REF.to_cmyk) + ')');
  t.eq([tc.channels, tc.icc.length], [4, 122044], 'CMYK samples come with their profile');
  const t16 = await fromSrgb8(rgba, REF.srgb_in.length, 1, { space: 'cmyk', bits: 16, alpha: true });
  t.ok(t16.samples instanceof Uint16Array && t16.channels === 5 && t16.samples[4] === 65535, '16-bit CMYK with alpha');
  t.ok(Math.abs(t16.samples[5 * 2 + 0] / 257 - REF.to_cmyk[2][0]) <= 1.5, '16-bit CMYK values agree with 8-bit');
  // back to the original profile when saving: sRGB -> Adobe RGB -> sRGB returns the colours within 2 (8-bit Adobe RGB
  // steps are coarser than sRGB's where sRGB is near 0, e.g. the red of (0, 128, 0); Photoshop's round trip does the same)
  const ta = await fromSrgb8(Uint8ClampedArray.from(CUBE.flatMap(c => [...c, 255])), n, 1, { space: 'rgb', icc: adobe });
  const back = await toSrgb8({ samples: ta.samples, width: n, height: 1, icc: adobe });
  t.ok(CUBE.every((c, i) => c.every((v, j) => Math.abs(back.data[i * 4 + j] - v) <= 2)), 'sRGB -> Adobe RGB -> sRGB round trip within 2');
  await t.throws(() => fromSrgb8(rgba, 6, 1, { space: 'cmyk', icc: adobe }), 'an RGB profile for CMYK saving is refused', e => /not a CMYK profile/.test(e.message));

  // soft proof through FOGRA39: white stays white, a pure blue (outside the printable colours) gets duller
  const pr = await proofer({});
  const pv = Uint8ClampedArray.from([255, 255, 255, 255, 0, 0, 255, 255, 128, 128, 128, 200]);
  pr.apply(pv, 3);
  t.eq([...pv.subarray(0, 4)], [255, 255, 255, 255], 'proof: paper white');
  t.ok(pv[6] < 240 && pv[4] > 20, 'proof: pure blue cannot be printed, it gets duller (' + [...pv.subarray(4, 7)] + ')');
  t.eq(pv[11], 200, 'proof: alpha kept');
  pr.free();
  const gp = await proofer({ gamut: true }), gv = Uint8ClampedArray.from([0, 0, 255, 255, 128, 128, 128, 255]);
  gp.apply(gv, 2);
  t.eq([...gv.subarray(0, 3)], [128, 128, 128], 'gamut warning: unprintable blue turns grey');
  gp.free();
  const lp = await proofer({ lab: true }), lv = Uint8ClampedArray.from(CUBE.flatMap(c => [...c, 255]));
  lp.apply(lv, n);
  // 8-bit Lab rounds L to 0.4 and a / b to 1 unit: colour differences stay below about 1 (Delta E), although RGB numbers
  // near 0 can move more (sRGB's dark end is very steep)
  const dE = CUBE.map((c, i) => { const p = srgbToLab(...c), q = srgbToLab(lv[i * 4], lv[i * 4 + 1], lv[i * 4 + 2]); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); });
  t.ok(Math.max(...dE) < 1.3, 'Lab proof: 8-bit Lab keeps the colours within Delta E 1.3 (max ' + Math.max(...dE).toFixed(2) + ')');
  const [L, a, b] = srgbToLab(255, 0, 0);
  t.near([L, a, b], [54.29, 80.80, 69.89], 0.05, 'sRGB red in Lab (D50, as Photoshop and ICC)');
  t.eq(labToSrgb(L, a, b), [255, 0, 0], 'and back');
  lp.free();
}
const mulv = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
// linear RGB -> XYZ with the white of the primaries (no adaptation)
function matrixD65({ white, r, g, b }) {
  const xyz = ([x, y]) => [x / y, 1, (1 - x - y) / y], P = [r, g, b].map(xyz), Pm = [0, 1, 2].map(i => P.map(p => p[i]));
  const S = mulv(inv3(Pm), xyz(white));
  return Pm.map(row => row.map((v, j) => v * S[j]));
}
