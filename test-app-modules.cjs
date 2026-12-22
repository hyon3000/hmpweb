// App modules moved out of index_dev.html live in modules/*.js. Each file registers itself in globalThis.__hmpModules,
// must be loaded by a <script src="./modules/x.js?v=N"> BEFORE the main inline script, and the page's bundle must pick it up
// (`"./x.js":globalThis.__hmpModules["./x.js"]`). A moved module must not use variables of the page closure; the free-variable check is done when it is moved.
// Run: node test-app-modules.cjs
const fs = require('fs'), path = require('path'), cp = require('child_process');
const html = fs.readFileSync(path.join(__dirname, 'index_dev.html'), 'utf8'), dir = path.join(__dirname, 'modules');
let bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const main = html.indexOf('<script>(()=>{const embeddedAssets');
check(main > 0, 'main inline script found');
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
  const name = './' + f, tag = html.indexOf('<script src="./modules/' + f + '?v=');
  check(tag > 0 && tag < main, f + ': loaded before the main script with ?v=');
  check(html.includes('"' + name + '":globalThis.__hmpModules["' + name + '"]'), f + ': bundle picks it up');
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  check(src.includes('(globalThis.__hmpModules??={})["' + name + '"]=function(module,exports,require){'), f + ': registers itself');
  const r = cp.spawnSync(process.execPath, ['--check', path.join(dir, f)], { encoding: 'utf8' });
  check(r.status === 0, f + ': syntax ok');
}
console.log(bad ? 'FAILED: ' + bad : 'ALL OK'); process.exit(bad ? 1 : 0);
