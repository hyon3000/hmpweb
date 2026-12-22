// Tests for tools/version-assets.mjs on a small fixture tree. Run: node tools/tests/version-assets.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'version-assets.mjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'va-'));
const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
const get = f => fs.readFileSync(path.join(root, f), 'utf8');
const run = (...a) => spawnSync(process.execPath, [tool, ...a, '--root', root], { encoding: 'utf8' });
const ver = (f, target) => { const m = get(f).match(new RegExp(target.replace(/[.]/g, '\\.') + '\\?v=([A-Za-z0-9_.-]+)')); assert.ok(m, f + ' has no ?v for ' + target); return m[1]; };

put('index_dev.html', `<!doctype html><link rel="stylesheet" href="style.css?v=7"><script src="./app.mjs?v=3" type="module"></script>
<script>const workerSources={"w.js":"importScripts(\\"./leaf.js?v=5\\");"};
const lazy=()=>import('./dyn.mjs?v=2');</script>`);
put('style.css', 'body{color:red}');
put('app.mjs', `import { b } from './b.mjs?v=1';\nnew Worker(new URL('./worker.js?v=1', import.meta.url));\nexport const app = b;`);
put('b.mjs', `import { leaf } from './leaf.mjs?v=1';\nimport './c.mjs?v=1';\nexport const b = leaf;`);
put('leaf.mjs', 'export const leaf = 1;');
put('c.mjs', `import './d.mjs?v=1'; export const c = 1;`);
put('d.mjs', `import './c.mjs?v=1'; export const d = 1;`);
put('worker.js', `importScripts('leaf.js?v=1');`);
put('leaf.js', 'var leaf=1;');
put('dyn.mjs', 'export const dyn = 1;');
put('unrelated.mjs', `import './leaf.mjs?v=1'; export const u = 1;`);
put('other.mjs', 'export const o = 1;');
put('index.html', 'public copy: <script src="./app.mjs?v=999"></script>');

let r = run('--check');
assert.equal(r.status, 1, 'check fails before the first write');
r = run('--write'); assert.equal(r.status, 0, r.stderr);
assert.equal(run('--check').status, 0, 'check passes after write');
assert.equal(get('index.html'), 'public copy: <script src="./app.mjs?v=999"></script>', 'index.html untouched');
assert.match(get('index_dev.html'), /\\"\.\/leaf\.js\?v=[0-9a-f]{8}\\"/, 'workerSources escaped quotes preserved');
assert.match(get('app.mjs'), /new URL\('\.\/worker\.js\?v=[0-9a-f]{8}', import\.meta\.url\)/);

// idempotent: second write changes no byte
const snap = () => Object.fromEntries(fs.readdirSync(root).filter(f => fs.statSync(path.join(root, f)).isFile()).map(f => [f, get(f)]));
const before = snap();
r = run('--write'); assert.match(r.stdout, /wrote 0 reference/);
assert.deepEqual(snap(), before, 'write is idempotent');

// all references of one path agree
assert.equal(ver('b.mjs', 'leaf.mjs'), ver('unrelated.mjs', 'leaf.mjs'));
// a cycle shares one version
assert.equal(ver('c.mjs', 'd.mjs'), ver('d.mjs', 'c.mjs'));
assert.equal(ver('b.mjs', 'c.mjs'), ver('d.mjs', 'c.mjs'));

// change a leaf: leaf and all ancestors change, unrelated files keep theirs
const V0 = { leaf: ver('b.mjs', 'leaf.mjs'), b: ver('app.mjs', 'b.mjs'), app: ver('index_dev.html', 'app.mjs'), cyc: ver('d.mjs', 'c.mjs'),
  dyn: ver('index_dev.html', 'dyn.mjs'), css: ver('index_dev.html', 'style.css'), jsLeaf: ver('worker.js', 'leaf.js'), worker: ver('app.mjs', 'worker.js') };
put('leaf.mjs', 'export const leaf = 2;');
r = run('--check'); assert.equal(r.status, 1, 'check catches a stale ref'); assert.match(r.stdout, /STALE/);
run('--write');
assert.notEqual(ver('b.mjs', 'leaf.mjs'), V0.leaf, 'leaf changed');
assert.notEqual(ver('app.mjs', 'b.mjs'), V0.b, 'parent changed');
assert.notEqual(ver('index_dev.html', 'app.mjs'), V0.app, 'grandparent (page ref) changed');
assert.equal(ver('d.mjs', 'c.mjs'), V0.cyc, 'cycle not touching the leaf keeps its version');
assert.equal(ver('index_dev.html', 'dyn.mjs'), V0.dyn);
assert.equal(ver('index_dev.html', 'style.css'), V0.css);
assert.equal(ver('worker.js', 'leaf.js'), V0.jsLeaf);
assert.equal(ver('app.mjs', 'worker.js'), V0.worker);

// a change inside the cycle changes both members' versions and their ancestors
put('d.mjs', `import './c.mjs?v=1'; export const d = 2;`); run('--write');
assert.notEqual(ver('d.mjs', 'c.mjs'), V0.cyc);
assert.equal(ver('c.mjs', 'd.mjs'), ver('d.mjs', 'c.mjs'));

// a worker script change reaches the page through the workerSources string and the module
put('leaf.js', 'var leaf=2;'); run('--write');
assert.notEqual(ver('worker.js', 'leaf.js'), V0.jsLeaf);
assert.notEqual(ver('app.mjs', 'worker.js'), V0.worker);
assert.equal(ver('index_dev.html', 'leaf.js'), ver('worker.js', 'leaf.js'), 'workerSources string follows');

// hand-edited version is caught, then fixed
fs.writeFileSync(path.join(root, 'app.mjs'), get('app.mjs').replace(/leaf\.mjs\?v=\w+/, 'leaf.mjs?v=99').replace(/b\.mjs\?v=\w+/, 'b.mjs?v=99'));
assert.equal(run('--check').status, 1);
assert.equal(run('--dry-run').status, 0);
run('--write'); assert.equal(run('--check').status, 0);

// a reference without ?v to a file that is versioned elsewhere: reported, fails --check, added only with --add-missing
put('plain.mjs', `import './other.mjs'; import './other.mjs?v=1';`);
r = run('--check'); assert.equal(r.status, 1); assert.match(r.stdout, /MISSING plain\.mjs/);
run('--write');
assert.match(get('plain.mjs'), /import '\.\/other\.mjs';/, 'plain write leaves a missing ?v alone');
run('--write', '--add-missing');
assert.match(get('plain.mjs'), /import '\.\/other\.mjs\?v=[0-9a-f]{8}'; import '\.\/other\.mjs\?v=[0-9a-f]{8}';/);
assert.equal(run('--check').status, 0);
fs.rmSync(root, { recursive: true, force: true });
console.log('version-assets tests passed');
