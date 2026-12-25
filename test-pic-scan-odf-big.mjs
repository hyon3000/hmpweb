// The ODF picture scanner reads a file in pieces: a big synthetic deck (flat: ~200 MB with a picture on every slide; package: ~100 MB content.xml) is scanned at
// a slide far from the start with bounded memory, and the ids match the writer's. Run: node test-pic-scan-odf-big.mjs   (needs python3 for the zip)
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { scan } from './visual-viewers/pic-scan/odf.mjs?v=56b76616';
import { applyEditsFlat } from './visual-viewers/pic-edit/odf.mjs?v=4a4b4283';
import { P1 } from './tests/odf_pic_fixtures.mjs';
const SCR = process.env.PIC_ODF_SCRATCH || '/tmp/claude-1000/s/820384823152/scratchpad/pic-odf'; fs.mkdirSync(SCR, { recursive: true });
let good = 0, bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); c ? good++ : bad++; };
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const SLIDES = +process.env.SLIDES || 2000, PAD = 'x'.repeat(100000);
const slide = (i, flat) => `<draw:page draw:name="s${i}" draw:master-page-name="Default"><draw:frame draw:style-name="gr1" draw:name="pic${i}" svg:x="${i % 7}cm" svg:y="2cm" svg:width="6cm" svg:height="4.5cm" draw:z-index="0">` +
  (flat ? `<draw:image><office:binary-data>${Buffer.from(P1).toString('base64')}${'A'.repeat(100000)}</office:binary-data></draw:image>` : '<draw:image xlink:href="Pictures/p1.png"/>') + `</draw:frame><draw:custom-shape svg:x="1cm" svg:y="9cm" svg:width="5cm" svg:height="2cm"><text:p>${i} ${flat ? '' : PAD}</text:p></draw:custom-shape></draw:page>`;
const head = flat => `<?xml version="1.0" encoding="UTF-8"?>\n<office:${flat ? 'document' : 'document-content'} ${NS} office:version="1.2"><office:automatic-styles><style:style style:name="gr1" style:family="graphic"><style:graphic-properties fo:clip="rect(0in, 0.1in, 0in, 0.1in)"/></style:style></office:automatic-styles><office:body><office:presentation>`;
const tail = flat => `</office:presentation></office:body></office:${flat ? 'document' : 'document-content'}>`;
const fakeContainer = { querySelector: s => (s.includes('data-hmp-odf-view') ? { dataset: { hmpOdfView: 'odp' } } : null) };
const rss = () => process.memoryUsage().rss / 1048576;
async function run(label, file, ext, page) {
  global.gc?.(); const base = rss(); let peak = base;
  const t = setInterval(() => { peak = Math.max(peak, rss()); }, 20);
  const t0 = Date.now();
  const r = await scan({ ext, file, container: fakeContainer, pages: [{ index: page, el: { dataset: {} } }] });
  clearInterval(t); peak = Math.max(peak, rss());
  check(r.length === 1 && r[0].id === `s${page}:0|pic${page}`, `${label}: slide ${page} found by streaming, id ${r[0]?.id}`);
  check(r[0] && Math.abs(r[0].x - (page % 7) * 72 / 2.54) < 0.5 && Math.abs(r[0].crop.l - 0.24) < 0.01, `${label}: position and the file's crop are right (crop l ${r[0]?.crop.l.toFixed(3)})`);
  const img = await r[0].image(); check(img.mime === 'image/png' || label.includes('flat'), `${label}: its picture can be read`);
  console.log(`     ${label}: ${(file.size / 1048576).toFixed(0)} MB file, scan ${Date.now() - t0} ms, memory +${(peak - base).toFixed(0)} MB`);
  check(peak - base < 150, `${label}: memory grows by less than 150 MB (${(peak - base).toFixed(0)} MB) for a ${(file.size / 1048576).toFixed(0)} MB file (the package holds ~200 MB of content.xml once unpacked)`);
}
// flat
const flatPath = path.join(SCR, 'big.fodp'); { const fd = fs.openSync(flatPath, 'w'); fs.writeSync(fd, head(true)); for (let i = 0; i < SLIDES; i++) fs.writeSync(fd, slide(i, true)); fs.writeSync(fd, tail(true)); fs.closeSync(fd); }
await run('flat', new File([await fs.openAsBlob(flatPath)], 'big.fodp'), 'fodp', SLIDES - 7);
// package (python builds the zip on disk)
const zipPath = path.join(SCR, 'big.odp'), contentPath = path.join(SCR, 'big-content.xml');
{ const fd = fs.openSync(contentPath, 'w'); fs.writeSync(fd, head(false)); for (let i = 0; i < SLIDES; i++) fs.writeSync(fd, slide(i, false)); fs.writeSync(fd, tail(false)); fs.closeSync(fd); }
fs.writeFileSync(path.join(SCR, 'p1.png'), P1); spawnSync('python3', ['-c', `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nz.writestr(zipfile.ZipInfo('mimetype'),'application/vnd.oasis.opendocument.presentation',zipfile.ZIP_STORED)\nz.write(sys.argv[2],'content.xml')\nz.write(sys.argv[3],'Pictures/p1.png')\nz.close()`, zipPath, contentPath, path.join(SCR, 'p1.png')]);
await run('zip', new File([await fs.openAsBlob(zipPath)], 'big.odp'), 'odp', SLIDES - 7);
// the writer reaches the same picture by the same id
{ const small = head(true) + slide(0, true) + slide(1, true) + tail(true);
  const out = applyEditsFlat({ xml: small, edits: { pictures: [{ id: 's1:0|pic1', ref: {}, width: 100, height: 50, crop: { l: 0, t: 0, r: 0, b: 0 } }], zorder: [] }, added: [] });
  check(/draw:name="pic1"[^>]*svg:width="100pt"/.test(out) || /svg:width="100pt"[^>]*draw:z-index="0"><draw:image><office:binary-data>[^<]*<\/office:binary-data><\/draw:image><\/draw:frame><draw:custom-shape svg:x="1cm" svg:y="9cm"[^>]*><text:p>1 /.test(out), 'the writer finds the picture by the scanner\'s id'); }
for (const f of [flatPath, zipPath, contentPath, path.join(SCR, 'p1.png')]) try { fs.unlinkSync(f); } catch {}
console.log(`\n${good} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
