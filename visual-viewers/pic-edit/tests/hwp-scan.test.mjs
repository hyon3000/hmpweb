// Node test of the SVG reading in pic-scan/hwp.mjs (the page SVG of rHWP): plain image, cropped picture inside a nested <svg>, translated and rotated groups.
import { svgPictures, hwpxCandidates } from '../../pic-scan/hwp.mjs';
import { makeHwpx } from './hwpx-fixture.mjs';
let pass = 0, fails = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fails++; console.log('FAIL', m); } };
const near = (a, b) => Math.abs(a - b) < 0.01;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="793.7" height="1122.5" viewBox="0 0 793.7 1122.5">
<defs><clipPath id="c"><rect x="0" y="0" width="5" height="5"/></clipPath></defs><rect x="0" y="0" width="793" height="1122" fill="#fff"/>
<g clip-path="url(#c)"><text x="1" y="2">hello</text></g>
<image x="133.33" y="266.67" width="192" height="144" preserveAspectRatio="none" href="data:image/png;base64,AAAA"/>
<svg x="240" y="346.67" width="120" height="160" viewBox="15 0 45 80" preserveAspectRatio="none"><image width="60" height="80" preserveAspectRatio="none" href="data:image/png;base64,BBBB"/></svg>
<g transform="translate(10 20)"><image x="0" y="0" width="40" height="40" href="data:image/png;base64,CCCC"/></g>
<g transform="rotate(30 100 100)"><image x="50" y="50" width="40" height="20" href="data:image/png;base64,DDDD"/></g>
</svg>`;
const p = svgPictures(svg);
ok(p.length === 4, '4 pictures: ' + p.length);
ok(near(p[0].x, 100) && near(p[0].y, 200) && near(p[0].w, 144) && near(p[0].h, 108), 'plain image: 100 / 200, 144 x 108 pt');
ok(near(p[1].x, 180) && near(p[1].w, 90) && near(p[1].h, 120) && near(p[1].crop.l, 0.25) && near(p[1].crop.r, 0) && near(p[1].crop.t, 0), 'cropped picture: box of the nested svg, crop 25 % from the left');
ok(near(p[2].x, 7.5) && near(p[2].y, 15) && !p[2].rotation, 'translated group moves the picture');
ok(p[3].rotation === 30, 'rotated group is reported as rotated');
// contract item 18: overText = a floating picture in front of the text (the fixture's floating pictures are IN_FRONT_OF_TEXT, its inline ones are not)
const cands = await hwpxCandidates(new Blob([await makeHwpx({ lines: true })]), { section: 1, first: 1, count: 99 });
ok(cands.length > 0 && cands.every((c) => c.overText === !c.inline) && cands.some((c) => c.overText) && cands.some((c) => !c.overText), `overText only on floating in-front pictures (${cands.filter((c) => c.overText).length} of ${cands.length})`);
console.log(`\n${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
