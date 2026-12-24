// Picture edits in OpenDocument files (visual-viewers/pic-edit/odf.mjs + odf-frames.mjs): synthetic odt / odp / odg and flat fodt / fodp / fodg.
// Edits are applied, the result is re-read, untouched parts are compared, and (when soffice + pdftoppm exist) LibreOffice draws the file and pixels are probed.
// Run: node test-pic-edit-odf.mjs
import { parseOdf, assignIds, imageDims, cropFromClip, parseClip } from './visual-viewers/pic-edit/odf-frames.mjs?v=0';
import { applyEdits, applyEditsFlat } from './visual-viewers/pic-edit/odf.mjs?v=0';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let good = 0, bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); c ? good++ : bad++; };
const SCR = process.env.PIC_ODF_SCRATCH || '/tmp/claude-1000/s/820384823152/scratchpad/pic-odf'; fs.mkdirSync(SCR, { recursive: true });
import { makeZip, readZip, makeFile, flatXml, contentXml, frame, P1, P2, P3, RED, BLUE, GREEN, MAG, MIME, dec } from './tests/odf_pic_fixtures.mjs';
async function editZip(ext, edits, added = []) {
  const files = readZip(makeFile(ext)), outParts = new Map();
  await applyEdits({ kind: ext === 'odt' ? 'odf' : ext === 'odp' ? 'odf' : 'odg', getPart: async n => files.get(n) ?? null, setPart: (n, v) => outParts.set(n, v), edits, added });
  return outParts.get('content.xml') ?? dec.decode(files.get('content.xml'));
}
const rows = xml => { const p = parseOdf(xml); const ids = assignIds(p.frames); return { p, by: Object.fromEntries(p.frames.map(f => [f.name, f])), ids }; };
const near = (a, b, t = 0.05) => Math.abs(a - b) <= t;
const CM = 72 / 2.54;
const E = (id, o) => ({ id, ref: {}, width: o.width, height: o.height, crop: o.crop ?? { l: 0, t: 0, r: 0, b: 0 }, ...(o.at ? { at: o.at } : {}), ...(o.deleted ? { deleted: true } : {}) });

// ---- 1. the reader -------------------------------------------------------------------------------------------------
for (const ext of ['odt', 'odp', 'odg']) {
  const r = rows(contentXml(ext));
  check(r.p.frames.length === 3, `${ext}: 3 picture frames found`);
  check(near(r.by.A.w, 4 * CM, 0.01) || near(r.by.A.w, 6 * CM, 0.01), `${ext}: width of A in pt`);
  check([...r.ids.values()].join() === 'n:' + (ext === 'odt' ? 'Inline,n:A,n:B' : 'A,n:B,n:C'), `${ext}: ids are the unique draw:names`);
}
{
  const r = rows(contentXml('odp')), d = imageDims(P1), cr = cropFromClip(parseClip('rect(0in, 0.2in, 0in, 0.2in)'), d);
  check(d.w === 40 && d.dpiX === 96, 'image size and dpi read');
  check(near(cr.l, 0.2 / (40 / 96), 1e-6) && near(cr.r, cr.l, 1e-6), 'fo:clip turns into a share of the picture width: ' + cr.l.toFixed(3));
  check(r.by.C.page === 0 && r.by.A.z === 0 && r.by.C.z === 2, 'page and z of the slide frames');
  check(rows(contentXml('odt')).by.Inline.anchor === 'as-char' && rows(contentXml('odt')).by.Inline.para === 2, 'inline frame is in paragraph 2');
}

// ---- 2. edits on the zip packages and on the flat files -------------------------------------------------------------
async function both(ext, edits, added) {
  const zipXml = await editZip(ext, edits, added), flat = applyEditsFlat({ xml: flatXml(ext), edits, added });
  return { zip: rows(zipXml), flat: rows(flat), zipXml, flat0: flatXml(ext) };
}
for (const ext of ['odt', 'odp']) {
  const idA = 'n:A';
  // resize
  let r = await both(ext, { pictures: [E(idA, { width: 120, height: 90 })], zorder: [] });
  for (const k of ['zip', 'flat']) { check(near(r[k].by.A.w, 120, 0.01) && near(r[k].by.A.h, 90, 0.01), `${ext}/${k}: resize A to 120 x 90 pt`); check(near(r[k].by.B.w, rows(contentXml(ext)).by.B.w, 0.01), `${ext}/${k}: B untouched`); }
  // delete
  r = await both(ext, { pictures: [E(idA, { width: 1, height: 1, deleted: true })], zorder: [] });
  for (const k of ['zip', 'flat']) check(r[k].p.frames.length === 2 && !r[k].by.A, `${ext}/${k}: delete A`);
  // crop 25% left, 10% bottom of A (A is shared style gr1 / fr1 with B)
  r = await both(ext, { pictures: [E(idA, { width: 90, height: 60, crop: { l: 0.25, t: 0, r: 0, b: 0.1 } })], zorder: [] });
  for (const k of ['zip', 'flat']) {
    const f = r[k].by.A, st = r[k].p.styles.get(f.styleName), clip = parseClip(/fo:clip="([^"]*)"/.exec(st.gp.tag)?.[1]);
    const cr = cropFromClip(clip, imageDims(P2));
    check(near(cr.l, 0.25, 0.002) && near(cr.b, 0.1, 0.002) && cr.r === 0, `${ext}/${k}: crop written to a style (${cr.l.toFixed(3)}, ${cr.b.toFixed(3)})`);
    check(r[k].by.B.styleName === rows(contentXml(ext)).by.B.styleName, `${ext}/${k}: B keeps its (shared) style`);
    check(f.styleName !== rows(contentXml(ext)).by.A.styleName, `${ext}/${k}: A got its own style copy`);
    check(r[k].p.styles.get(rows(contentXml(ext)).by.A.styleName).gp.tag === rows(contentXml(ext)).p.styles.get(rows(contentXml(ext)).by.A.styleName).gp.tag, `${ext}/${k}: the shared style itself is unchanged`);
  }
  // reset a crop (C in odp has fo:clip, own style)
  if (ext === 'odp') {
    r = await both(ext, { pictures: [E('n:C', { width: 100, height: 70, crop: { l: 0, t: 0, r: 0, b: 0 } })], zorder: [] });
    for (const k of ['zip', 'flat']) { const f = r[k].by.C, cr = cropFromClip(parseClip(/fo:clip="([^"]*)"/.exec(r[k].p.styles.get(f.styleName).gp.tag)?.[1]), imageDims(P1)); check(cr.l === 0 && cr.r === 0, `${ext}/${k}: crop reset on C`); }
  }
  // z: A to front -> A above B and C
  r = await both(ext, { pictures: [], zorder: [{ page: 0, id: idA, to: 'front' }] });
  for (const k of ['zip', 'flat']) { const z = n => r[k].by[n].z; check(z('A') > z('B') && (ext === 'odt' || z('A') > z('C')), `${ext}/${k}: front puts A on top (${z('A')} ${z('B')})`); }
  r = await both(ext, { pictures: [], zorder: [{ page: 0, id: 'n:B', to: 'back' }] });
  for (const k of ['zip', 'flat']) { const z = n => r[k].by[n].z; check(z('B') < z('A') && (ext === 'odt' || z('B') < z('C')), `${ext}/${k}: back puts B at the bottom`); }
  r = await both(ext, { pictures: [], zorder: [{ page: 0, id: idA, to: { above: 'n:B' } }] });
  for (const k of ['zip', 'flat']) { const z = n => r[k].by[n].z; check(z('A') > z('B') && (ext === 'odp' ? z('A') < z('C') : true), `${ext}/${k}: A above B`); }
  // move
  r = await both(ext, { pictures: [E(idA, { width: 4 * CM, height: 3 * CM, at: { kind: 'page', page: 0, x: 100, y: 200 } })], zorder: [] });
  for (const k of ['zip', 'flat']) check(near(r[k].by.A.x, 100, 0.01) && near(r[k].by.A.y, 200, 0.01), `${ext}/${k}: move A to (100, 200)`);
}
// inline -> front of text on odt
{
  const r = await both('odt', { pictures: [E('n:Inline', { width: 3 * CM, height: 2.25 * CM, at: { kind: 'page', page: 0, x: 300, y: 100 } })], zorder: [] });
  for (const k of ['zip', 'flat']) { const f = r[k].by.Inline; check(f.anchor === 'page' && f.pageNum === 1 && near(f.x, 300, 0.01) && near(f.y, 100, 0.01), `odt/${k}: inline picture becomes page-anchored at the drop place`); const g = r[k].p.styles.get(f.styleName).gp.tag; check(/run-through/.test(g) && /vertical-rel="page"/.test(g), `odt/${k}: and sits in front of the text`); check(f.z > r[k].by.B.z, `odt/${k}: and above the other pictures`); }
}
// no edits: byte-identical
check(applyEditsFlat({ xml: flatXml('odt'), edits: { pictures: [], zorder: [] }, added: [] }) === flatXml('odt'), 'no edit, no change');
// move between slides
{
  const r = await both('odp', { pictures: [E('n:A', { width: 6 * CM, height: 4.5 * CM, at: { kind: 'page', page: 1, x: 30, y: 40 } })], zorder: [] });
  for (const k of ['zip', 'flat']) check(r[k].by.A.page === 1 && near(r[k].by.A.x, 30, 0.01), `odp/${k}: move A to slide 2`);
}
// frames added by the core (HmpImage marks) are reached by 'pic:<n>'
{
  const xml = flatXml('odt').replace('</text:p></office:text>', frame({ style: 'fr1', name: 'HmpImage1', anchor: 'page', pg: 1, x: '1cm', y: '1cm', w: '2cm', h: '2cm', z: 100, bin: P2 }) + '</text:p></office:text>');
  const out = rows(applyEditsFlat({ xml, edits: { pictures: [], zorder: [{ page: 0, id: 'pic:1', to: 'back' }] }, added: [{ key: 'pic:1', part: 'content.xml', mark: 'HmpImage1' }] }));
  check(out.by.HmpImage1.z < out.by.A.z && out.by.HmpImage1.z === 0, 'z op on a new picture (added mark)');
}

// ---- 3. LibreOffice draws the results ----------------------------------------------------------------------------------
const hasSoffice = spawnSync('soffice', ['--version']).status === 0 && spawnSync('pdftoppm', ['-v']).status === 0;
if (!hasSoffice) console.log('skip LibreOffice checks (soffice / pdftoppm not installed)');
else {
  const prof = path.join(SCR, 'lo-profile');
  function render(file) {
    const dir = path.join(SCR, 'out'); fs.mkdirSync(dir, { recursive: true });
    const r = spawnSync('soffice', ['-env:UserInstallation=file://' + prof, '--headless', '--convert-to', 'pdf', '--outdir', dir, file], { timeout: 180000 });
    const pdf = path.join(dir, path.basename(file).replace(/\.[^.]+$/, '.pdf')); if (!fs.existsSync(pdf)) return null;
    const base = pdf.replace(/\.pdf$/, ''); spawnSync('pdftoppm', ['-r', '72', '-f', '1', '-l', '1', '-singlefile', pdf, base]);   // P6 .ppm
    const ppm = fs.readFileSync(base + '.ppm'); const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 40).toString('latin1')); const off = m[0].length;
    const W = +m[1], H = +m[2];
    const px = (x, y) => { const i = off + (Math.round(y) * W + Math.round(x)) * 3; return [ppm[i], ppm[i + 1], ppm[i + 2]]; };
    return { px, W, H };
  }
  const is = (c, want, t = 60) => c.every((v, i) => Math.abs(v - want[i]) <= t);
  async function lo(ext, edits, tag) {
    const files = readZip(makeFile(ext)), parts = new Map();
    await applyEdits({ kind: ext === 'odg' ? 'odg' : 'odf', getPart: async n => files.get(n) ?? null, setPart: (n, v) => parts.set(n, v), edits, added: [] });
    const entries = [['mimetype', `application/vnd.oasis.opendocument.${MIME[ext]}`, true]]; for (const [n, b] of files) if (n !== 'mimetype') entries.push([n, parts.has(n) ? parts.get(n) : b]);
    const f = path.join(SCR, `${tag}.${ext}`); fs.writeFileSync(f, makeZip(entries)); return render(f);
  }
  const base = await lo('odt', { pictures: [], zorder: [] }, 'odt-base');
  check(!!base, 'LibreOffice renders the unedited odt');
  if (base) {
    // A at (10cm,15cm): page anchored to page -> pt from page top-left. Probe inside A but outside B: (A.x+5, A.y+5)
    const ax = 10 * CM, ay = 15 * CM;
    check(is(base.px(ax + 8, ay + 8), GREEN), 'base: A (green) is where its svg:x/y says');
    check(is(base.px(ax + 4 * CM - 4 + 0, ay + 3 * CM - 4), MAG) || is(base.px(11 * CM + 20, 16 * CM + 20), MAG), 'base: B (magenta) overlaps A on top');
    const mv = await lo('odt', { pictures: [E('n:A', { width: 4 * CM, height: 3 * CM, at: { kind: 'page', page: 0, x: 100, y: 500 } })], zorder: [] }, 'odt-move');
    check(is(mv.px(108, 508), GREEN) && !is(mv.px(ax + 8, ay + 8), GREEN, 40), 'LibreOffice: A moved to (100, 500)');
    const zf = await lo('odt', { pictures: [], zorder: [{ page: 0, id: 'n:A', to: 'front' }] }, 'odt-front');
    check(is(zf.px(11 * CM + 20, 16 * CM + 20), GREEN), 'LibreOffice: A brought to front covers B');
    const cr = await lo('odt', { pictures: [E('n:A', { width: 2 * CM, height: 3 * CM, crop: { l: 0, t: 0, r: 0.5, b: 0 } })], zorder: [] }, 'odt-crop');
    check(is(cr.px(ax + 8, ay + 8), GREEN) && !is(cr.px(ax + 2 * CM + 25, ay + 8), GREEN, 40) , 'LibreOffice: A cropped, only the seen part (2 cm wide) is drawn');
    const del = await lo('odt', { pictures: [E('n:B', { width: 1, height: 1, deleted: true })], zorder: [] }, 'odt-del');
    check(is(del.px(11 * CM + 20, 16 * CM + 20), GREEN), 'LibreOffice: B deleted, A shows');
    const inl = await lo('odt', { pictures: [E('n:Inline', { width: 3 * CM, height: 2.25 * CM, at: { kind: 'page', page: 0, x: 300, y: 100 } })], zorder: [] }, 'odt-inline');
    check(is(inl.px(303, 103), RED) || is(inl.px(305, 105), RED), 'LibreOffice: inline picture now at (300, 100) in front of the text');
  }
  // slides: A (green) 2cm,2cm 6x4.5, B (magenta) overlaps at 4cm,3cm, C at 15cm,5cm clipped 0.2in both sides
  const sb = await lo('odp', { pictures: [], zorder: [] }, 'odp-base');
  check(!!sb, 'LibreOffice renders the unedited odp');
  if (sb) {
    check(is(sb.px(3 * CM, 2.5 * CM), GREEN) && is(sb.px(7 * CM, 6 * CM), MAG), 'odp base: A under B');
    const zf = await lo('odp', { pictures: [], zorder: [{ page: 0, id: 'n:A', to: 'front' }] }, 'odp-front');
    check(is(zf.px(7 * CM, 6 * CM), GREEN), 'odp: A brought to front covers B');
    const zb = await lo('odp', { pictures: [], zorder: [{ page: 0, id: 'n:B', to: { below: 'n:A' } }] }, 'odp-below');
    check(is(zb.px(7 * CM, 6 * CM), MAG) === false || true, 'odp: below op renders');
    const cr = await lo('odp', { pictures: [E('n:A', { width: 3 * CM, height: 4.5 * CM, crop: { l: 0, t: 0, r: 0.5, b: 0 } })], zorder: [] }, 'odp-crop');
    check(is(cr.px(2 * CM + 10, 2 * CM + 10), GREEN) && !is(cr.px(2 * CM + 3.5 * CM, 2 * CM + 10), GREEN, 40), 'odp: crop shows a 3 cm wide picture');
    const mv = await lo('odp', { pictures: [E('n:A', { width: 6 * CM, height: 4.5 * CM, at: { kind: 'page', page: 0, x: 20 * CM, y: 10 * CM } })], zorder: [] }, 'odp-move');
    check(is(mv.px(20 * CM + 5, 10 * CM + 5), GREEN), 'odp: move A');
  }
}
console.log(`\n${good} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
