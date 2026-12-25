// Paint: the inks of a CMYK JPEG and their screen colours. UTIF.JpegDecoder (pdf.js's JPEG decoder, vendored with UTIF.js in
// visual-viewers/vendor/tiff-libraries.js) gives the samples as they are stored: Adobe files (Photoshop, and libjpeg with
// the Adobe marker) store 0 for full ink, Photoshop's YCCK included, the way libjpeg reads them. The inks go to sRGB through
// the file's CMYK profile, or Coated FOGRA39 (colour/cms.mjs). Pure module (no DOM): runs in cmyk-jpeg-worker.mjs, or on
// the page when no worker starts.
import { loadUtif } from './tiff-codec.mjs?v=a903b772';
import { toSrgb8 } from '../colour/cms.mjs?v=d1c07f41';

/**
 * bytes: the whole JPEG; width, height: its frame size; inverted: true for Adobe files; icc: its CMYK profile or null.
 * -> { samples: CMYK 8-bit, 0 = no ink, data: sRGB RGBA, by, note } or null when the decoder gives no picture of that size.
 */
export async function cmykJpegPixels(bytes, { width, height, inverted = true, icc = null, signal, progress } = {}) {
  const U = await loadUtif(), d = new U.JpegDecoder();
  d.parse(bytes);
  const raw = d.getData(width, height), n = width * height;
  if (!raw || raw.length !== n * 4) return null;
  progress?.(0.3);
  const samples = new Uint8Array(n * 4);
  for (let i = 0; i < n * 4; i++) samples[i] = inverted ? 255 - raw[i] : raw[i];
  const r = await toSrgb8({ samples, width, height, space: 'cmyk', bits: 8, icc, signal, progress: progress && (v => progress(0.3 + 0.7 * v)) });
  return { samples, data: r.data, by: r.by, note: r.note };
}
