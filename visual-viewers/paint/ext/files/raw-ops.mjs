// Camera raw: the jobs of raw-worker.mjs; the page runs the same jobs here when no worker can start. No DOM.
//   rawOp(state, message, { onProgress, signal }) -> result. Messages ({ op, ... }):
//     open { file, token }          a DNG Paint decodes: { kind: 'dng', info } (the session stays in state for the next
//                                   jobs); anything else: { kind: 'preview', reason, previews } (raw-preview.mjs)
//     preview / render { token, opts }   a picture (RawSession.render; preview: from the small copy), or { error: 'nocache' }
//                                   when this worker no longer holds the session (it was stopped by a Cancel)
//     previews { file }             the previews of a file
//     jpeg / rgb { file, preview }  one preview decoded here (UTIF's JPEG decoder; used when the browser's cannot)
//     close { token }               forget the session
// The file is a File / Blob, read in pieces; pictures come back as { width, height, data (RGBA Uint8ClampedArray) }.
import { RawSession } from './raw-dng.mjs?v=b6a957df';
import { findPreviews } from './raw-preview.mjs?v=7f99b2c7';
import { ByteSource } from './raw-tiff.mjs?v=e1288471';

export const makeState = () => ({ token: null, session: null });

export async function rawOp(state, m, ctx = {}) {
  switch (m?.op) {
    case 'open': {
      state.session = null; state.token = null;
      try {
        const s = await RawSession.open(m.file);
        Object.assign(state, { session: s, token: m.token });
        return { kind: 'dng', info: s.info() };
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        const found = await findPreviews(m.file, ctx);
        return { kind: 'preview', reason: e?.notDng ? null : e?.unsupported || 'its raw data could not be read', previews: found.previews };
      }
    }
    case 'preview': case 'render': {
      if (!state.session || state.token !== m.token) return { error: 'nocache' };
      return state.session.render({ ...m.opts, preview: m.op === 'preview' }, ctx);
    }
    case 'previews': return { previews: (await findPreviews(m.file, ctx)).previews };
    case 'jpeg': return decodeJpeg(m.file, m.preview);
    case 'rgb': return decodeRgb(m.file, m.preview);
    case 'close': if (!m.token || state.token === m.token) { state.session = null; state.token = null; } return { ok: true };
  }
  return { error: 'unknown job' };
}

async function decodeJpeg(file, pv) {
  const UT = await (await import('./tiff-codec.mjs?v=a903b772')).loadUtif(), b = await ByteSource.of(file).read(pv.offset, pv.length);
  const d = new UT.JpegDecoder();
  d.parse(b);
  const W = d.width, H = d.height;
  if (!(W > 0 && H > 0) || W * H > 120e6) return { error: 'too big' };
  const px = d.getData(W, H), comps = Math.round(px.length / (W * H)), out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0, j = 0; i < W * H; i++, j += comps) {
    if (comps >= 3) { out[i * 4] = px[j]; out[i * 4 + 1] = px[j + 1]; out[i * 4 + 2] = px[j + 2]; } else out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = px[j];
    out[i * 4 + 3] = 255;
  }
  return { width: W, height: H, data: out };
}
async function decodeRgb(file, pv) {
  const src = ByteSource.of(file), { width: W, height: H } = pv, out = new Uint8ClampedArray(W * H * 4);
  let i = 0;
  for (const [off, len] of pv.strips) {
    const b = await src.read(off, len);
    for (let j = 0; j + 2 < b.length && i < W * H; j += 3, i++) { out[i * 4] = b[j]; out[i * 4 + 1] = b[j + 1]; out[i * 4 + 2] = b[j + 2]; out[i * 4 + 3] = 255; }
  }
  for (; i < W * H; i++) out[i * 4 + 3] = 255;
  return { width: W, height: H, data: out };
}
