// Small engraved preview of one control object (used by the control dialogs). Loads the engraver only when a dialog opens. MIT.
import { normalizeScore, defaultHeader, BLOCK } from './score-model.mjs?v=ea6c3712';
let fontCss = null;
async function font(url) {
  if (fontCss !== null) return fontCss;
  try { const b = new Uint8Array(await (await fetch(url)).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); fontCss = "@font-face{font-family:'Bravura';src:url(data:font/woff2;base64," + btoa(s) + ") format('woff2')}"; } catch { fontCss = ''; }
  return fontCss;
}
const n = (p, d, x = {}) => ({ k: 'n', p, d, ...x });
// events: what to put among four quarter notes. Returns an SVG string (or '' when something is invalid).
export async function previewSvg(events, o = {}) {
  const { Engraver, SvgCtx, resolveStatesX } = await import('./score-engrave.mjs?v=9fb0b397');
  const hdr = { ...defaultHeader(), bars: 'manual', ...(o.hdr || {}) }, staves = [{ staff: 0, name: '', clef: 'g', prog: 0, ch: 0, trans: 0, vol: 100, pan: 64 }];
  const pitches = ['C5', 'D5', 'E5', 'F5', 'G5', 'A5'], v = [];
  pitches.forEach((p, i) => { for (const e of events.filter(x => x.at === i)) { const { at, ...r } = e; v.push(r); } v.push(n(p, 4)); });
  for (const e of events.filter(x => x.at >= pitches.length)) { const { at, ...r } = e; v.push(r); }
  const ms = [{ m: 0, v: [[v]] }, { m: 1, v: [[[n('C5', 4), n('D5', 4), n('E5', 4), n('F5', 4)]]] }]; if (o.ts) ms[0].ts = o.ts;
  const sc = { hdr, staves, measures: ms }; normalizeScore(sc);
  const W = o.width || 520, sp = o.sp || 8, eng = new Engraver({ sp }); eng.setScore(sc.hdr, sc.staves, { total: 2 });
  const sts = resolveStatesX(sc.measures, sc.staves), preps = eng.prepBlock(sc.measures, sts, 0, sc.staves), systems = eng.layoutBlock(preps, sc.staves, W - 20, true);
  const verses = eng.verseCount(preps, sc.staves), ext = eng.extents(preps, sc.staves, verses), spans = eng.collectSpans(preps), L = { preps, staves: sc.staves, verses, ext, spans, total: 2, sys: systems[0], sysIndex: 0 };
  const H = eng.systemHeightOf(L, systems[0]) + 14, g = new SvgCtx(W, H, await font(o.fontUrl), eng.paper); eng.drawSystem(g, L, 10, 8, W - 20, {});
  void BLOCK; return g.toString();
}
export const svgUrl = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
