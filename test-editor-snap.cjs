// Unit test: editor snap maths (node test-editor-snap.cjs)
const S = require('./hmp-editor-snap.js'); let bad = 0;
const t = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
t(JSON.stringify(S.lines(1200)) === '[0,300,400,600,800,900,1200]', 'seven lines of 1200');
t(S.snap(405, 1200, 8).value === 400 && S.snap(405, 1200, 8).line === 400, 'left edge near 1/3 sticks');
t(S.snap(420, 1200, 8).line === null && S.snap(420, 1200, 8).value === 420, 'nothing within reach leaves value');
t(S.snap(408, 1200, 8).line === 400, 'exactly at reach sticks');
t(S.snap(409, 1200, 8).line === null, 'just beyond reach does not');
const m = S.snap(497, 1200, 8, [0, 200, 400]); // right edge 897 -> 900 (offset 400), centre 697 no, left 497 no (500? not a line)
t(m.line === 900 && m.value === 500, 'right edge picks 3/4, value shifts accordingly');
const d = S.snap(502, 1200, 8, [0, 100]); // centre 602 -> 600 gap 2; left 502 none
t(d.line === 600 && d.value === 500, 'centre wins when closest');
const e = S.snap(398, 1200, 8, [0, 400]); // left 398->400 gap 2; right 798->800 gap 2
t(e.value === 400, 'tie keeps a consistent line');
t(S.snap(-3, 720, 8).value === 0, 'frame edge 0');
t(S.snap(721, 720, 8).line === 720, 'frame edge 1');
t(S.snap(240.4, 720, 8).value === 240, 'result is an integer');
t(S.snap(5, 1200, 0).line === null, 'zero reach: nothing');
process.exit(bad ? 1 : 0);
