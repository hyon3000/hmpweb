// The page is split into files (docs/index-split-plan.md): index_dev.html keeps only the HTML, the early inline scripts and the four
// "HMP Web v245" version labels. Everything else is a plain file next to it, loaded by <link> / <script src> in the same place:
//   hmp-main.css, hmp-page.css, hmp-psd-viewer.js, hmp-menus.js, hmp-page-main.js (the main closure) and modules/*.js (app modules).
// This test checks that
//  - every inline <script> and every split-out file has valid syntax (and nothing big is left inline),
//  - every split-out file exists, is referenced once with ?v=, and is loaded before the main script when it must be (modules),
//  - each modules/*.js registers itself, is picked up by the bundle in hmp-page-main.js, and has no page-closure variable (free-variable check = tools/ docs),
//  - the version labels are still in the HTML (the release bumps them there).
// A moved module must not use variables of the page closure; the free-variable check is done when it is moved.
// Run: node test-app-modules.cjs
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, 'index_dev.html'), 'utf8'), dir = path.join(__dirname, 'modules');
let bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const syntax = (src, name) => { try { new vm.Script(src, { filename: name }); return true; } catch (e) { console.log('     ' + name + ': ' + e.message); return false; } };
// 1. inline scripts
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].filter(m => !/type="module"/.test(m[1]));
check(inline.length >= 4, 'inline scripts found: ' + inline.length);
inline.forEach((m, i) => check(syntax(m[2], 'inline-' + (i + 1)), 'inline script ' + (i + 1) + ' (' + m[2].length + ' bytes): syntax ok'));
check(Math.max(...inline.map(m => m[2].length)) < 12000, 'no big inline script is left in the page (largest < 12 KB)');
check(html.length < 150000, 'index_dev.html stays small (' + html.length + ' bytes)');
check(!/<style[\s>]/.test(html.replace(/<style>html\.hmp-app \.titlebar\{display:none!important\}<\/style>/, '')), 'no CSS block is left inline except the hmp-app one');
// 2. version labels
check((html.match(/HMP Web v\d+/g) || []).length >= 4, 'the "HMP Web vNN" labels are in the HTML (' + (html.match(/HMP Web v\d+/g) || []).length + ')');
// 3. the split-out files
const mainTag = html.indexOf('<script src="./hmp-page-main.js?v=');
check(mainTag > 0, 'hmp-page-main.js is loaded by <script src>');
for (const f of ['hmp-psd-viewer.js', 'hmp-menus.js', 'hmp-page-main.js']) {
  const n = html.split('<script src="./' + f + '?v=').length - 1, p = path.join(__dirname, f);
  check(n === 1 && fs.existsSync(p), f + ': referenced once with ?v= and exists');
  check(fs.existsSync(p) && syntax(fs.readFileSync(p, 'utf8'), f), f + ': syntax ok');
}
for (const f of ['hmp-main.css', 'hmp-page.css']) {
  const n = html.split('<link rel="stylesheet" href="./' + f + '?v=').length - 1, p = path.join(__dirname, f);
  check(n === 1 && fs.existsSync(p), f + ': linked once with ?v= and exists');
  check(fs.existsSync(p) && !/<\/?style/i.test(fs.readFileSync(p, 'utf8')), f + ': plain CSS (no style tag)');
}
const main = fs.readFileSync(path.join(__dirname, 'hmp-page-main.js'), 'utf8');
check(main.startsWith('(()=>{const embeddedAssets'), 'hmp-page-main.js is the main closure');
check(!/document\.currentScript/.test(main), 'the main closure does not read document.currentScript');
// 4. modules
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
  const name = './' + f, tag = html.indexOf('<script src="./modules/' + f + '?v=');
  check(tag > 0 && tag < mainTag, f + ': loaded before the main script with ?v=');
  check(main.includes('"' + name + '":globalThis.__hmpModules["' + name + '"]'), f + ': bundle picks it up');
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  check(src.includes('(globalThis.__hmpModules??={})["' + name + '"]=function(module,exports,require){'), f + ': registers itself');
  check(syntax(src, f), f + ': syntax ok');
}
console.log(bad ? 'FAILED: ' + bad : 'ALL OK'); process.exit(bad ? 1 : 0);
