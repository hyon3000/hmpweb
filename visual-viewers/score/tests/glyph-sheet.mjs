// Writes an HTML contact sheet of every glyph in score-glyphs.mjs (Bravura embedded) for visual verification.
// Usage: node glyph-sheet.mjs <out.html>
import fs from 'node:fs';
import { GL, FLAG, DYNG, ARTG, cp } from '../score-glyphs.mjs';
const font = fs.readFileSync(new URL('../../../assets/fonts/Bravura.woff2', import.meta.url)).toString('base64');
const cells = [];
for (const [k, v] of Object.entries(GL)) cells.push([k, v]);
for (const [k, v] of Object.entries(FLAG)) v.forEach((c, i) => cells.push(['flag' + k + (i ? 'D' : 'U'), c]));
for (const [k, v] of Object.entries(DYNG)) cells.push(['dyn' + k, v]);
for (const [k, v] of Object.entries(ARTG)) v.forEach((c, i) => cells.push([k + (i ? 'B' : 'A'), c]));
const html = `<meta charset=utf-8><style>@font-face{font-family:B;src:url(data:font/woff2;base64,${font})}body{font:11px sans-serif;margin:8px}
.c{display:inline-block;width:92px;height:84px;border:1px solid #ddd;margin:2px;text-align:center;vertical-align:top;position:relative}
.g{font:44px B;line-height:56px;height:56px;display:block;overflow:visible}.l{position:absolute;bottom:0;left:0;right:0}</style>
${cells.map(([k, c]) => `<div class=c><span class=g>${cp(c)}</span><div class=l>${k}<br>${c.toString(16).toUpperCase()}</div></div>`).join('')}`;
fs.writeFileSync(process.argv[2], html);
