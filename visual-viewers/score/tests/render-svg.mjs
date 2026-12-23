// Node harness: renders a .hmpscore (small files) to SVG with the engraver, Bravura embedded. Usage: node render-svg.mjs in.hmpscore out.svg [from] [to] [width] [sp] [concert]
import fs from 'node:fs';
import { BLOCK, parseLine, newUpgrader } from '../score-model.mjs';
import { Engraver, SvgCtx, resolveStatesX } from '../score-engrave.mjs';
export function loadScore(path) {
  const hdr = {}, staves = [], measures = [];
  const up = newUpgrader();   // old files (tpq 960) are scaled to the current tick resolution
  for (const ln of fs.readFileSync(path, 'utf8').split('\n')) { const o = parseLine(ln); if (!o) continue; up(o); if (o.hmpscore != null) Object.assign(hdr, o); else if (o.staff != null && o.m == null) staves.push(o); else if (o.m != null) measures.push(o); }
  return { hdr, staves, measures };
}
export function renderSvg(sc, o = {}) {
  const { from = 0, to = sc.measures.length, width = 1100, sp = 8, margin = 28 } = o;
  const eng = new Engraver({ sp });
  if (o.staves) { const pv = eng.partView(sc.staves, sc.measures, { staves: o.staves }); sc = { hdr: { ...sc.hdr, groups: undefined }, staves: pv.staves, measures: pv.measures }; } eng.setScore(sc.hdr, sc.staves, { concert: !!o.concert, total: sc.measures.length, pickOffset: sc.measures[0] && sc.measures[0].pick ? 1 : 0 });
  const fontCss = "@font-face{font-family:'Bravura';src:url(data:font/woff2;base64," + fs.readFileSync(new URL('../../../assets/fonts/Bravura.woff2', import.meta.url)).toString('base64') + ") format('woff2')}";
  const items = []; let H = 30;
  for (let b = Math.floor(from / BLOCK); b * BLOCK < to && b * BLOCK < sc.measures.length; b++) {
    const a = Math.max(0, b - 1) * BLOCK, z = Math.min(sc.measures.length, (b + 1) * BLOCK), ms = sc.measures.slice(a, z);
    const sts = resolveStatesX(ms, sc.staves), preps = eng.prepBlock(ms, sts, b * BLOCK - a, sc.staves);
    const systems = eng.layoutBlock(preps, sc.staves, width - 2 * margin, b === 0);
    const verses = eng.verseCount(preps, sc.staves);
    const ext = eng.extents(preps, sc.staves, verses), spans = eng.collectSpans(preps), L = { preps, staves: sc.staves, verses, ext, spans, total: sc.measures.length };
    for (let i = 0; i < systems.length; i++) { const s = systems[i], am = preps[s.a].m.m, zm = preps[s.b - 1].m.m; if (zm < from || am >= to) continue; items.push({ L: { ...L, sys: s }, h: eng.systemHeightOf({ ...L, sys: s }, s) }); H += items[items.length - 1].h + 6; }
  }
  const tb = new SvgCtx(10, 10); eng.sp = sp; const th = o.title === false ? 0 : eng.titleBlock(tb, 0, 0, width - 2 * margin); H += th;
  const g = new SvgCtx(width, H, fontCss, eng.paper); let y = 12;
  if (th) { eng.titleBlock(g, margin, y, width - 2 * margin); y += th; }
  const hits = { events: [], measures: [], systems: [], caret: null };
  items.forEach((it, i) => { it.L.sysIndex = i; y += eng.drawSystem(g, it.L, margin, y, width - 2 * margin, { hits, hint: o.hint }); });
  return { svg: g.toString(), hits, systems: items.length, height: H };
}
if (process.argv[1] && process.argv[1].endsWith('render-svg.mjs') && process.argv[2]) {
  const [, , inp, out, from, to, width, sp, concert] = process.argv; const stv = process.env.STAVES ? process.env.STAVES.split(',').map(Number) : null; const sc = loadScore(inp);
  const r = renderSvg(sc, { from: +from || 0, to: +to || sc.measures.length, width: +width || 1100, sp: +sp || 8, concert: concert === '1', staves: stv });
  fs.writeFileSync(out, r.svg); console.log('systems', r.systems, 'height', r.height, 'svg bytes', r.svg.length);
}
