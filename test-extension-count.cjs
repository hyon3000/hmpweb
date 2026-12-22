// The extension count in readme.md must equal what tools/count-extensions.mjs derives from the code.
// Run: node test-extension-count.cjs   (fails loudly if a source cannot be parsed or the readme is stale)
const fs = require('fs'), path = require('path'), assert = require('assert');
(async () => {
  const { countExtensions } = await import(require('url').pathToFileURL(path.join(__dirname, 'tools', 'count-extensions.mjs')).href);
  const r = countExtensions();
  const md = fs.readFileSync(path.join(__dirname, 'readme.md'), 'utf8');
  const one = (re, what) => { const m = [...md.matchAll(re)]; assert.strictEqual(m.length, 1, 'readme.md must contain exactly one ' + what); return m[0]; };
  const all = [...md.matchAll(/(\d+) file extensions/g)].map(m => +m[1]);
  assert.ok(all.length >= 2, 'readme.md must state the extension count at least twice (summary and What opens)');
  for (const n of all) assert.strictEqual(n, r.total, 'readme says ' + n + ' extensions, the code recognises ' + r.total + ' (run: node tools/count-extensions.mjs --list)');
  const names = +one(/<!-- ext-count:special-names=(\d+) -->/g, 'ext-count:special-names marker')[1];
  assert.strictEqual(names, r.specialNames.length, 'readme special-name count is stale');
  // per-category table rows: | label | N | ... | <!-- cat:key -->
  const rows = [...md.matchAll(/<!-- cat:([a-z0-9-]+) -->\s*(\d+)/g)];
  const seen = {};
  for (const [, key, n] of rows) { assert.ok(key in r.byCat, 'unknown category in readme: ' + key); assert.strictEqual(+n, r.byCat[key].length, 'readme count for ' + key + ' is stale'); seen[key] = 1; }
  for (const key of Object.keys(r.byCat)) if (r.byCat[key].length) assert.ok(seen[key], 'readme has no row for category ' + key);
  assert.strictEqual(Object.values(r.byCat).reduce((a, v) => a + v.length, 0), r.total, 'categories do not add up to the total');
  assert.deepStrictEqual(r.manifestOnly, [], 'manifest file_handlers lists extensions the app does not route: ' + r.manifestOnly.join(' '));
  assert.deepStrictEqual(r.missingFromRuntimePicker, [], 'routed but missing from the file picker: ' + r.missingFromRuntimePicker.join(' '));
  console.log('EXTENSION COUNT: OK (' + r.total + ' extensions, ' + r.specialNames.length + ' special names)');
})().catch(e => { console.error('EXTENSION COUNT FAILED: ' + (e && e.message || e)); process.exit(1); });
