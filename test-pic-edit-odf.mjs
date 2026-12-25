// Picture edits in OpenDocument files (visual-viewers/pic-edit/odf.mjs + odf-frames.mjs): synthetic odt / odp / odg and flat fodt / fodp / fodg.
// Edits are applied, the result is re-read, untouched parts are compared, and (when soffice + pdftoppm exist) LibreOffice draws the file and pixels are probed.
// Run: node test-pic-edit-odf.mjs
import { parseOdf, assignIds, imageDims, cropFromClip, parseClip, overTextSet, runsThrough } from './visual-viewers/pic-edit/odf-frames.mjs?v=f7331d3c';
import { applyEdits, applyEditsFlat } from './visual-viewers/pic-edit/odf.mjs?v=4a4b4283';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let good = 0, bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); c ? good++ : bad++; };
const SCR = process.env.PIC_ODF_SCRATCH || '/tmp/claude-1000/s/820384823152/scratchpad/pic-odf'; fs.mkdirSync(SCR, { recursive: true });
import { makeZip, readZip, makeFile, flatXml, contentXml, frame, P1, P2, P3, RED, BLUE, GREEN, MAG, MIME, dec, enc } from './tests/odf_pic_fixtures.mjs';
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
  check([...r.ids.values()].join() === (ext === 'odt' ? 'p2:0|Inline,p3:0|A,p3:1|B' : 's0:0|A,s0:1|B,s0:2|C'), `${ext}: ids are place + draw:name`);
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
  const idA = '|A';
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
    r = await both(ext, { pictures: [E('|C', { width: 100, height: 70, crop: { l: 0, t: 0, r: 0, b: 0 } })], zorder: [] });
    for (const k of ['zip', 'flat']) { const f = r[k].by.C, cr = cropFromClip(parseClip(/fo:clip="([^"]*)"/.exec(r[k].p.styles.get(f.styleName).gp.tag)?.[1]), imageDims(P1)); check(cr.l === 0 && cr.r === 0, `${ext}/${k}: crop reset on C`); }
  }
  // z: A to front -> A above B and C
  r = await both(ext, { pictures: [], zorder: [{ page: 0, id: idA, to: 'front' }] });
  for (const k of ['zip', 'flat']) { const z = n => r[k].by[n].z; check(z('A') > z('B') && (ext === 'odt' || z('A') > z('C')), `${ext}/${k}: front puts A on top (${z('A')} ${z('B')})`); }
  r = await both(ext, { pictures: [], zorder: [{ page: 0, id: '|B', to: 'back' }] });
  for (const k of ['zip', 'flat']) { const z = n => r[k].by[n].z; check(z('B') < z('A') && (ext === 'odt' || z('B') < z('C')), `${ext}/${k}: back puts B at the bottom`); }
  r = await both(ext, { pictures: [], zorder: [{ page: 0, id: idA, to: { above: '|B' } }] });
  for (const k of ['zip', 'flat']) { const z = n => r[k].by[n].z; check(z('A') > z('B') && (ext === 'odp' ? z('A') < z('C') : true), `${ext}/${k}: A above B`); }
  // move
  r = await both(ext, { pictures: [E(idA, { width: 4 * CM, height: 3 * CM, at: { kind: 'page', page: 0, x: 100, y: 200 } })], zorder: [] });
  for (const k of ['zip', 'flat']) check(near(r[k].by.A.x, 100, 0.01) && near(r[k].by.A.y, 200, 0.01), `${ext}/${k}: move A to (100, 200)`);
}
// inline -> front of text on odt
{
  const r = await both('odt', { pictures: [E('|Inline', { width: 3 * CM, height: 2.25 * CM, at: { kind: 'page', page: 0, x: 300, y: 100 } })], zorder: [] });
  for (const k of ['zip', 'flat']) { const f = r[k].by.Inline; check(f.anchor === 'page' && f.pageNum === 1 && near(f.x, 300, 0.01) && near(f.y, 100, 0.01), `odt/${k}: inline picture becomes page-anchored at the drop place`); const g = r[k].p.styles.get(f.styleName).gp.tag; check(/run-through/.test(g) && /vertical-rel="page"/.test(g), `odt/${k}: and sits in front of the text`); check(f.z > r[k].by.B.z, `odt/${k}: and above the other pictures`); }
}
// no edits: byte-identical
check(applyEditsFlat({ xml: flatXml('odt'), edits: { pictures: [], zorder: [] }, added: [] }) === flatXml('odt'), 'no edit, no change');
// move between slides
{
  const r = await both('odp', { pictures: [E('|A', { width: 6 * CM, height: 4.5 * CM, at: { kind: 'page', page: 1, x: 30, y: 40 } })], zorder: [] });
  for (const k of ['zip', 'flat']) check(r[k].by.A.page === 1 && near(r[k].by.A.x, 30, 0.01), `odp/${k}: move A to slide 2`);
}
// frames added by the core (HmpImage marks) are reached by 'pic:<n>'
{
  const xml = flatXml('odt').replace('</text:p></office:text>', frame({ style: 'fr1', name: 'HmpImage1', anchor: 'page', pg: 1, x: '1cm', y: '1cm', w: '2cm', h: '2cm', z: 100, bin: P2 }) + '</text:p></office:text>');
  const out = rows(applyEditsFlat({ xml, edits: { pictures: [], zorder: [{ page: 0, id: 'pic:1', to: 'back' }] }, added: [{ key: 'pic:1', part: 'content.xml', mark: 'HmpImage1' }] }));
  check(out.by.HmpImage1.z < out.by.A.z && out.by.HmpImage1.z === 0, 'z op on a new picture (added mark)');
}

// ---- 2b. more writer cases ---------------------------------------------------------------------------------------------
{ // removing the picture part: only when nothing else uses it
  const files = readZip(makeFile('odt')), outParts = new Map(), removed = [];
  await applyEdits({ kind: 'odf', getPart: async n => files.get(n) ?? null, setPart: (n, v) => outParts.set(n, v), removePart: n => removed.push(n), edits: { pictures: [E('|A', { width: 1, height: 1, deleted: true })], zorder: [] }, added: [] });
  check(removed.join() === 'Pictures/p2.png', 'delete A removes its picture part, and only that one: ' + removed);
  check(!/Pictures\/p2\.png/.test(outParts.get('META-INF/manifest.xml')) && /Pictures\/p3\.png/.test(outParts.get('META-INF/manifest.xml')), 'its manifest entry is gone, the others stay');
  const entries = [['mimetype', 'application/vnd.oasis.opendocument.text', true]]; for (const [n, b] of files) if (n !== 'mimetype' && !removed.includes(n)) entries.push([n, outParts.has(n) ? outParts.get(n) : b]);
  const zipOut = makeZip(entries), names = [...readZip(zipOut).keys()];
  check(!names.includes('Pictures/p2.png') && !Buffer.from(zipOut).includes(P2.subarray(40, 90)), 'the deleted picture bytes are not in the saved file');
  // a picture used twice stays
  const shared = dec.decode(files.get('content.xml')).replace('Pictures/p3.png', 'Pictures/p2.png'), f2 = new Map(files); f2.set('content.xml', shared);
  const rem2 = []; await applyEdits({ kind: 'odf', getPart: async n => f2.get(n) ?? null, setPart() {}, removePart: n => rem2.push(n), edits: { pictures: [E('|A', { width: 1, height: 1, deleted: true })], zorder: [] }, added: [] });
  check(rem2.length === 0, 'a picture file still used by another frame is not removed');
  const rem3 = []; await applyEdits({ kind: 'odf', getPart: async n => files.get(n) ?? null, setPart() {}, edits: { pictures: [E('|A', { width: 1, height: 1, deleted: true })], zorder: [] }, added: [] });
  check(rem3.length === 0, 'without removePart nothing breaks');
}
{ // crop kept in a COMMON style (styles.xml)
  const files = readZip(makeFile('odt')); const sx = dec.decode(files.get('styles.xml')).replace('<style:style style:name="Graphics" style:family="graphic"/>', '<style:style style:name="Graphics" style:family="graphic"><style:graphic-properties fo:clip="rect(0.1in, 0in, 0in, 0.2in)"/></style:style>'); files.set('styles.xml', enc.encode(sx));
  const get = async n => files.get(n) ?? null, parts = new Map();
  await applyEdits({ kind: 'odf', getPart: get, setPart: (n, v) => parts.set(n, v), edits: { pictures: [E('|A', { width: 90, height: 60, crop: { l: 0, t: 0, r: 0, b: 0 } })], zorder: [] }, added: [] });
  const r = rows(parts.get('content.xml')), st = r.p.styles.get(r.by.A.styleName);
  check(st && /fo:clip="rect\(0in, 0in, 0in, 0in\)"/.test(st.gp.tag) && st.parent === 'Graphics', 'resetting a crop that comes from a common style writes an explicit zero crop in a new style');
  const none = new Map(); await applyEdits({ kind: 'odf', getPart: get, setPart: (n, v) => none.set(n, v), edits: { pictures: [E('|A', { width: 90, height: 60, crop: cropFromClip(parseClip('rect(0.1in, 0in, 0in, 0.2in)'), imageDims(P2)) })], zorder: [] }, added: [] });
  check(rows(none.get('content.xml')).by.A.styleName === rows(contentXml('odt')).by.A.styleName, 'the same crop as the common style is not rewritten');
}
{ // two frames moved into the same empty (self-closing) slide
  const xml = contentXml('odp').replace('<draw:page draw:name="page2" draw:master-page-name="Default"></draw:page>', '<draw:page draw:name="page2" draw:master-page-name="Default"/>');
  const flat = flatXml('odp');
  for (const [tag, x0, run] of [['zip', null, async e => { const files = readZip(makeFile('odp')); files.set('content.xml', enc.encode(xml)); const o = new Map(); await applyEdits({ kind: 'odf', getPart: async n => files.get(n) ?? null, setPart: (n, v) => o.set(n, v), edits: e, added: [] }); return o.get('content.xml'); }], ['flat', null, async e => applyEditsFlat({ xml: flat, edits: e, added: [] })]]) {
    const out = rows(await run({ pictures: [E('|A', { width: 170, height: 127, at: { kind: 'page', page: 1, x: 10, y: 10 } }), E('|B', { width: 170, height: 127, at: { kind: 'page', page: 1, x: 50, y: 50 } })], zorder: [] }));
    check(out.by.A.page === 1 && out.by.B.page === 1 && out.by.C.page === 0 && out.p.frames.length === 3, `odp/${tag}: two moves into the same slide both land there`);
  }
}
{ // text preview move: the frame is anchored to the paragraph under the drop point
  const part = { tops: [[1, 0], [2, 20], [3, 60]], textLeft: 36 };
  const E2 = (id, at) => ({ ...E(id, { width: 100, height: 70, at }), ref: { part } });
  for (const [tag, run] of [['zip', async e => editZip('odt', e)], ['flat', async e => applyEditsFlat({ xml: flatXml('odt'), edits: e, added: [] })]]) {
    const out = rows(await run({ pictures: [E2('|A', { kind: 'flow', page: 0, x: 136, y: 30 }), E2('|Inline', { kind: 'flow', page: 0, x: 90, y: 10 })], zorder: [] }));
    const A = out.by.A, I = out.by.Inline;
    check(A.para === 2 && A.anchor === 'paragraph' && near(A.x, 100, 0.01) && near(A.y, 10, 0.01), `odt/${tag}: A re-anchored to paragraph 2 at 100, 10 from it`);
    check(I.para === 1 && I.anchor === 'paragraph' && near(I.x, 54, 0.01) && near(I.y, 10, 0.01) && I.z > out.by.B.z, `odt/${tag}: the inline picture floats in paragraph 1 in front of everything`);
    const g = out.p.styles.get(I.styleName).gp.tag; check(/horizontal-rel="paragraph"/.test(g) && /run-through/.test(g), `odt/${tag}: with a front-of-text, paragraph-relative style`);
  }
}

{ // a picture inside a hyperlink (draw:a): the link moves with it, and goes when the picture is deleted
  const link = x => x.replace(/(<draw:frame[^>]*draw:name="C"[\s\S]*?<\/draw:frame>)/, '<draw:a xlink:href="https://example.com/" xlink:type="simple">$1</draw:a>');
  const files = readZip(makeFile('odp')); files.set('content.xml', enc.encode(link(dec.decode(files.get('content.xml')))));
  const run = async edits => { const out = new Map(); await applyEdits({ kind: 'odf', getPart: async n => files.get(n) ?? null, setPart: (n, v) => out.set(n, v), edits, added: [] }); return out.get('content.xml') ?? dec.decode(files.get('content.xml')); };
  const id = Object.fromEntries([...rows(dec.decode(files.get('content.xml'))).ids].map(([f, i]) => [f.name, i]));
  const r0 = rows(dec.decode(files.get('content.xml'))); check(r0.by.C && r0.by.C.linked && r0.by.C.wrap, 'the reader sees that C sits inside a link');
  const mv = await run({ pictures: [E(id.C, { width: 100, height: 70, at: { kind: 'page', page: 1, x: 30, y: 40 } })], zorder: [] });
  const r1 = rows(mv), page2 = mv.slice(mv.indexOf('draw:name="page2"'));
  check(r1.by.C && r1.by.C.page === 1 && /<draw:a [^>]*xlink:href="https:\/\/example.com\/"[^>]*><draw:frame[^>]*draw:name="C"/.test(page2), 'moved to slide 2: the link wrapper went with the picture (link kept)');
  check((mv.match(/<draw:a\b/g) || []).length === 1 && (mv.match(/<\/draw:a>/g) || []).length === 1, 'and no empty wrapper is left on slide 1');
  const del = await run({ pictures: [E(id.C, { width: 1, height: 1, deleted: true })], zorder: [] });
  check(!/draw:a\b/.test(del) && !/draw:name="C"/.test(del) && rows(del).p.frames.length === 2, 'deleted: the emptied link is removed too');
  const link2 = dec.decode(files.get('content.xml')).replace('<draw:a xlink:href="https://example.com/" xlink:type="simple">', '<draw:a xlink:href="https://example.com/" xlink:type="simple"><text:p>other</text:p>');
  files.set('content.xml', enc.encode(link2)); const del2 = await run({ pictures: [E(id.C, { width: 1, height: 1, deleted: true })], zorder: [] });
  check(/<draw:a\b[^>]*><text:p>other<\/text:p><\/draw:a>/.test(del2), 'a link that holds other things stays when only the picture goes');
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
    const mv = await lo('odt', { pictures: [E('|A', { width: 4 * CM, height: 3 * CM, at: { kind: 'page', page: 0, x: 100, y: 500 } })], zorder: [] }, 'odt-move');
    check(is(mv.px(108, 508), GREEN) && !is(mv.px(ax + 8, ay + 8), GREEN, 40), 'LibreOffice: A moved to (100, 500)');
    const zf = await lo('odt', { pictures: [], zorder: [{ page: 0, id: '|A', to: 'front' }] }, 'odt-front');
    check(is(zf.px(11 * CM + 20, 16 * CM + 20), GREEN), 'LibreOffice: A brought to front covers B');
    const cr = await lo('odt', { pictures: [E('|A', { width: 2 * CM, height: 3 * CM, crop: { l: 0, t: 0, r: 0.5, b: 0 } })], zorder: [] }, 'odt-crop');
    check(is(cr.px(ax + 8, ay + 8), GREEN) && !is(cr.px(ax + 2 * CM + 25, ay + 8), GREEN, 40) , 'LibreOffice: A cropped, only the seen part (2 cm wide) is drawn');
    const del = await lo('odt', { pictures: [E('|B', { width: 1, height: 1, deleted: true })], zorder: [] }, 'odt-del');
    check(is(del.px(11 * CM + 20, 16 * CM + 20), GREEN), 'LibreOffice: B deleted, A shows');
    const inl = await lo('odt', { pictures: [E('|Inline', { width: 3 * CM, height: 2.25 * CM, at: { kind: 'page', page: 0, x: 300, y: 100 } })], zorder: [] }, 'odt-inline');
    check(is(inl.px(303, 103), RED) || is(inl.px(305, 105), RED), 'LibreOffice: inline picture now at (300, 100) in front of the text');
  }
  // slides: A (green) 2cm,2cm 6x4.5, B (magenta) overlaps at 4cm,3cm, C at 15cm,5cm clipped 0.2in both sides
  const sb = await lo('odp', { pictures: [], zorder: [] }, 'odp-base');
  check(!!sb, 'LibreOffice renders the unedited odp');
  if (sb) {
    check(is(sb.px(3 * CM, 2.5 * CM), GREEN) && is(sb.px(7 * CM, 6 * CM), MAG), 'odp base: A under B');
    const zf = await lo('odp', { pictures: [], zorder: [{ page: 0, id: '|A', to: 'front' }] }, 'odp-front');
    check(is(zf.px(7 * CM, 6 * CM), GREEN), 'odp: A brought to front covers B');
    const zb = await lo('odp', { pictures: [], zorder: [{ page: 0, id: '|B', to: { below: '|A' } }] }, 'odp-below');
    check(is(zb.px(7 * CM, 6 * CM), GREEN), 'odp: B sent below A, A (green) is on top at the overlap');
    const cr = await lo('odp', { pictures: [E('|A', { width: 3 * CM, height: 4.5 * CM, crop: { l: 0, t: 0, r: 0.5, b: 0 } })], zorder: [] }, 'odp-crop');
    check(is(cr.px(2 * CM + 10, 2 * CM + 10), GREEN) && !is(cr.px(2 * CM + 3.5 * CM, 2 * CM + 10), GREEN, 40), 'odp: crop shows a 3 cm wide picture');
    const mv = await lo('odp', { pictures: [E('|A', { width: 6 * CM, height: 4.5 * CM, at: { kind: 'page', page: 0, x: 20 * CM, y: 10 * CM } })], zorder: [] }, 'odp-move');
    check(is(mv.px(20 * CM + 5, 10 * CM + 5), GREEN), 'odp: move A');
  }
  // saved odg, the flat files, and paragraph-anchored moves, all drawn again by LibreOffice
  async function loFlat(ext, edits, tag) { const f = path.join(SCR, `${tag}.fod${ext[2]}`); fs.writeFileSync(f, applyEditsFlat({ xml: flatXml(ext), edits, added: [] })); return render(f); }
  const og = await lo('odg', { pictures: [], zorder: [] }, 'odg-base');
  check(!!og && is(og.px(3 * CM, 2.5 * CM), GREEN) && is(og.px(7 * CM, 6 * CM), MAG), 'LibreOffice renders the unedited odg: A under B');
  if (og) {
    const f = await lo('odg', { pictures: [], zorder: [{ page: 0, id: '|A', to: 'front' }] }, 'odg-front'); check(is(f.px(7 * CM, 6 * CM), GREEN), 'odg: A to front covers B');
    const c = await lo('odg', { pictures: [E('|A', { width: 3 * CM, height: 4.5 * CM, crop: { l: 0, t: 0, r: 0.5, b: 0 } })], zorder: [] }, 'odg-crop'); check(is(c.px(2 * CM + 10, 2 * CM + 10), GREEN) && !is(c.px(2 * CM + 3.5 * CM, 2 * CM + 10), GREEN, 40), 'odg: crop');
    const m = await lo('odg', { pictures: [E('|A', { width: 6 * CM, height: 4.5 * CM, at: { kind: 'page', page: 0, x: 20 * CM, y: 10 * CM } })], zorder: [] }, 'odg-move'); check(is(m.px(20 * CM + 5, 10 * CM + 5), GREEN), 'odg: move');
    const d = await lo('odg', { pictures: [E('|B', { width: 1, height: 1, deleted: true })], zorder: [] }, 'odg-del'); check(is(d.px(7 * CM, 6 * CM), GREEN), 'odg: B deleted, A shows');
  }
  const ft = await loFlat('odt', { pictures: [E('|A', { width: 4 * CM, height: 3 * CM, at: { kind: 'page', page: 0, x: 100, y: 500 } }), E('|B', { width: 1, height: 1, deleted: true })], zorder: [] }, 'fodt-edit');
  check(ft && is(ft.px(108, 508), GREEN) && !is(ft.px(11 * CM + 20, 16 * CM + 20), MAG, 40), 'fodt: move A and delete B, drawn by LibreOffice');
  const fc = await loFlat('odt', { pictures: [E('|A', { width: 2 * CM, height: 3 * CM, crop: { l: 0, t: 0, r: 0.5, b: 0 } })], zorder: [] }, 'fodt-crop');
  check(fc && is(fc.px(10 * CM + 8, 15 * CM + 8), GREEN) && !is(fc.px(10 * CM + 2 * CM + 25, 15 * CM + 8), GREEN, 40), 'fodt: crop');
  const fp = await loFlat('odp', { pictures: [], zorder: [{ page: 0, id: '|A', to: 'front' }] }, 'fodp-front');
  check(fp && is(fp.px(7 * CM, 6 * CM), GREEN), 'fodp: A to front');
  const fg = await loFlat('odg', { pictures: [E('|A', { width: 6 * CM, height: 4.5 * CM, at: { kind: 'page', page: 0, x: 20 * CM, y: 10 * CM } })], zorder: [{ page: 0, id: '|B', to: 'front' }] }, 'fodg-edit');
  check(fg && is(fg.px(20 * CM + 5, 10 * CM + 5), GREEN) && is(fg.px(7 * CM, 6 * CM), MAG), 'fodg: move A, B to front');
  // text document: the frame goes to the paragraph under the drop; x / y from the paragraph; z between floats
  const part = { tops: [[1, 0]], textLeft: 0 }, E2 = (id, x, y) => ({ ...E(id, { width: 4 * CM, height: 3 * CM, at: { kind: 'flow', page: 0, x, y } }), ref: { part } });
  const m1 = await lo('odt', { pictures: [E2('|A', 100, 20), E2('|B', 110, 30)], zorder: [] }, 'odt-para-move');
  const px0 = 2 * CM, py0 = 2 * CM;
  check(m1 && is(m1.px(px0 + 100 + 8, py0 + 20 + 8), GREEN) && is(m1.px(px0 + 110 + 30, py0 + 30 + 30), MAG) && !is(m1.px(10 * CM + 8, 15 * CM + 8), GREEN, 40), 'odt: A and B re-anchored to paragraph 1 stand where the drop said, B on top (LibreOffice)');
  const m2 = await lo('odt', { pictures: [E2('|A', 100, 20), E2('|B', 110, 30)], zorder: [{ page: 0, id: '|A', to: 'front' }] }, 'odt-para-front');
  check(m2 && is(m2.px(px0 + 110 + 30, py0 + 30 + 30), GREEN), 'odt: z change on paragraph-anchored pictures (A to front) shows in LibreOffice');
  const m3 = await lo('odt', { pictures: [E2('|Inline', 150, 40)], zorder: [] }, 'odt-para-inline');
  check(m3 && is(m3.px(px0 + 150 + 5, py0 + 40 + 5), RED), 'odt: an inline picture dropped into paragraph 1 floats there in front of the text (LibreOffice)');
// ---- 4. crop and the picture's own density (core rule: imageDpi; LibreOffice sizes the clip area by the file's density) ----------------------------------
{
  const { imageDpi } = await import('./visual-viewers/doc-picture-xml.mjs?v=4a4b4283');
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const withPhys = (png, ppm) => { // a pHYs chunk right after IHDR (unit: metre)
    const d = Buffer.alloc(9); d.writeUInt32BE(ppm, 0); d.writeUInt32BE(ppm, 4); d[8] = 1;
    const t = Buffer.concat([Buffer.from('pHYs'), d]), c = Buffer.alloc(12 + 9); c.writeUInt32BE(9, 0); t.copy(c, 4); c.writeUInt32BE(crc(t), 4 + 4 + 9);
    return Buffer.concat([png.subarray(0, 33), c, png.subarray(33)]);
  };
  const jpg = dpi => { const f = path.join(SCR, `dpi${dpi}.jpg`); const r = spawnSync('python3.12', ['-c', `from PIL import Image\nim=Image.new('RGB',(40,30),(255,0,0))\nfor x in range(20,40):\n  for y in range(30): im.putpixel((x,y),(0,0,255))\nim.save(${JSON.stringify(f)},'JPEG',quality=95,dpi=(${dpi},${dpi}))`]); return r.status === 0 ? fs.readFileSync(f) : null; };
  const variants = [['png 72 dpi', withPhys(P1, 2835), 72], ['png 300 dpi', withPhys(P1, 11811), 300], ['png no density', P1, 96], ['jpeg 300 dpi', jpg(300), 300], ['jpeg 72 dpi', jpg(72), 72]].filter(v => v[1]);
  for (const [name, bytes, want] of variants) {
    const d = imageDims(bytes, imageDpi), r = imageDpi(bytes);
    check(Math.abs(d.dpiX - want) < 0.6 && Math.abs(r.x - want) < 0.6, `${name}: one density rule (writer/scanner use the core's imageDpi: ${r.x.toFixed(1)} dpi)`);
  }
  {
    for (const [name, bytes, want] of variants) {
      const files = readZip(makeFile('odp')), parts = new Map(); files.set('Pictures/p2.png', bytes);
      await applyEdits({ kind: 'odf', getPart: async n => files.get(n) ?? null, setPart: (n, v) => parts.set(n, v), edits: { pictures: [E('|A', { width: 3 * CM, height: 4.5 * CM, crop: { l: 0.5, t: 0, r: 0, b: 0 } })], zorder: [] }, added: [] });
      // the clip is written in the picture's own measure: the scanner reads the same share back
      const r2 = rows(parts.get('content.xml')), f = r2.by.A, clip = parseClip(/fo:clip="([^"]*)"/.exec(r2.p.styles.get(f.styleName).gp.tag)?.[1]);
      const back = cropFromClip(clip, imageDims(bytes, imageDpi));
      check(near(back.l, 0.5, 0.01), `${name}: the saved clip reads back as 50% (${back.l.toFixed(3)})`);
      const entries = [['mimetype', 'application/vnd.oasis.opendocument.presentation', true]]; for (const [n, b] of files) if (n !== 'mimetype') entries.push([n, parts.has(n) ? parts.get(n) : b]);
      const file = path.join(SCR, `dpi-${want}-${name.replace(/\W+/g, '')}.odp`); fs.writeFileSync(file, makeZip(entries));
      const o = render(file);
      check(!!o && is(o.px(2 * CM + 6, 2 * CM + 20), BLUE, 70) && is(o.px(2 * CM + 3 * CM - 8, 2 * CM + 20), BLUE, 70), `${name}: LibreOffice shows only the right (blue) half after a 50% crop, the red half is cut away`);
    }
  }
}
}

// ---- contract item 18: overText (a picture drawn in front of text) -----------------------------------------------------
{
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"';
  const pic = (n, x, y) => `<draw:frame draw:name="${n}" svg:x="${x}cm" svg:y="${y}cm" svg:width="3cm" svg:height="2cm"><draw:image xlink:href="Pictures/a.png"/></draw:frame>`;
  const box = `<draw:frame draw:name="T" svg:x="1cm" svg:y="1cm" svg:width="10cm" svg:height="3cm"><draw:text-box><text:p>Some words</text:p></draw:text-box></draw:frame>`;
  const names = (xml, scope) => { const p = parseOdf(xml); return [...overTextSet(p.shapes, p.frames, scope)].map(f => f.name).sort().join(); };
  const odp = body => `<office:document-content ${NS}><office:body><office:presentation><draw:page draw:name="p1">${body}</draw:page></office:presentation></office:body></office:document-content>`;
  check(names(odp(box + pic('Over', 2, 1.5) + pic('Away', 14, 8)), 0) === 'Over', 'item 18 odp: a picture stacked above a text box and over it is overText; a picture away from the text is not');
  check(names(odp(pic('Under', 2, 1.5) + box), 0) === '', 'item 18 odp: a picture BELOW the text box (drawn behind it) is not overText');
  const st = (wrap, rt) => name => ({ gp: { tag: `<style:graphic-properties style:wrap="${wrap}"${rt ? ` style:run-through="${rt}"` : ''}/>` }, parent: null, name });
  check(runsThrough(st('run-through', 'foreground'), 'x') === true && runsThrough(st('run-through', 'background'), 'x') === false && runsThrough(st('parallel'), 'x') === false && runsThrough(st('none'), 'x') === false,
    'item 18 odt: wrap run-through in the foreground = overText; background, parallel and none = not');
}
console.log(`\n${good} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
