// Draws page 1 of a .hwp / .hwpx with the bundled rHWP engine (node) and prints the pictures it drew as JSON: [{ x, y, w, h (pt), crop: {l,t,r,b}, bytes }].
// Used by the browser test to check that rHWP draws a saved file the way the editor showed it. Needs visual-viewers/vendor/rhwp/rhwp_bg.wasm (not in git: the app
// fetches it from the asset mirror); exits with code 3 when it is missing.  Usage: node rhwp-render.mjs <file> [page]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), vend = path.join(here, '../../vendor/rhwp');
if (!fs.existsSync(path.join(vend, 'rhwp_bg.wasm'))) { console.error('no rhwp_bg.wasm'); process.exit(3); }
const { default: init, HwpDocument } = await import(path.join(vend, 'rhwp.js'));
await init({ module_or_path: fs.readFileSync(path.join(vend, 'rhwp_bg.wasm')) });
const doc = new HwpDocument(new Uint8Array(fs.readFileSync(process.argv[2])));
const svg = doc.renderPageSvg(+(process.argv[3] || 0)), out = [], P = 0.75;
for (const m of svg.matchAll(/<svg x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)" viewBox="([\d.\s-]+)"[^>]*><image width="([\d.-]+)" height="([\d.-]+)"[^>]*?href="([^"]*)"|<image x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"[^>]*?href="([^"]*)"/g)) {
  if (m[1] !== undefined) { const [vx, vy, vw, vh] = m[5].trim().split(/\s+/).map(Number), iw = +m[6], ih = +m[7];
    out.push({ x: +m[1] * P, y: +m[2] * P, w: +m[3] * P, h: +m[4] * P, crop: { l: vx / iw, t: vy / ih, r: 1 - (vx + vw) / iw, b: 1 - (vy + vh) / ih }, bytes: m[8].length }); }
  else out.push({ x: +m[9] * P, y: +m[10] * P, w: +m[11] * P, h: +m[12] * P, crop: { l: 0, t: 0, r: 0, b: 0 }, bytes: m[13].length });
}
console.log(JSON.stringify(out));
