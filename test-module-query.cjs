// Cache-busting consistency: every module / worker / script the app loads must be referenced with ONE query string (?v=NN or none) everywhere.
// Two spellings of one module load it twice (two ES module instances with separate state) and let one of them come from a stale browser cache.
// Run: ELECTRON_RUN_AS_NODE=1 /usr/share/code/code test-module-query.cjs
const fs = require('node:fs'), path = require('node:path');
const root = __dirname, skipDir = new Set(['.git', '.claude', 'node_modules', 'tests', 'test', 'build', 'performance', 'tools', '__pycache__']);
// Pages that are not the app (the public copy is replaced at release; dev2 / lab / test pages load files without queries on purpose); mcp.js runs in node.
const skipFile = new Set(['index.html', 'hmp-media-lab.html', 'pdf-test.html', 'mcp.js', 'mcp-server.js']);
const ref = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new\s+URL\s*\(\s*|importScripts\s*\([^)]*?|new\s+(?:Shared)?Worker\s*\(\s*|src\s*=\s*|href\s*=\s*)["'`]((?:\.{0,2}\/)?[A-Za-z0-9_\-./]*?\.(?:m?js|wasm|css))(\?v=[A-Za-z0-9_.]+)?["'`]/g;
const seen = new Map();
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!skipDir.has(e.name)) walk(p); continue; }
    if (!/\.(m?js|html)$/.test(e.name) || skipFile.has(path.relative(root, p)) || fs.statSync(p).size > 30e6) continue;
    const text = fs.readFileSync(p, 'utf8'), base = e.name.endsWith('.html') ? root : dir;
    for (const m of text.matchAll(ref)) {
      if (/^[a-z]+:/i.test(m[1])) continue;
      const target = path.resolve(m[1].startsWith('/') ? root : base, m[1]);
      if (!fs.existsSync(target)) continue;   // a name built at run time or a comment-like string, not a file of this repo
      const key = path.relative(root, target), q = m[2] || '(none)';
      if (!seen.has(key)) seen.set(key, new Map());
      const by = seen.get(key); if (!by.has(q)) by.set(q, new Set()); by.get(q).add(path.relative(root, p));
    }
  }
})(root);
// --tags: print {module: query} (the query most files use, '' for none) for tests that import a page module inside the page
// and must get the page's own copy (tests/page_modules.py).
if (process.argv.includes('--tags')) {
  const page = files => [...files].filter(f => !/^test-/.test(path.basename(f))).length;   // the page never loads the node test files
  const tags = Object.fromEntries([...seen].map(([k, by]) => [k, [...by].sort((a, b) => page(b[1]) - page(a[1]) || b[1].size - a[1].size)[0][0].replace('(none)', '')]));
  process.stdout.write(JSON.stringify(tags)); process.exit(0);
}
const bad = [...seen].filter(([, by]) => by.size > 1);
for (const [k, by] of bad) console.error('MIXED', k, JSON.stringify(Object.fromEntries([...by].map(([q, s]) => [q, [...s]]))));
if (bad.length) { console.error(bad.length + ' module(s) referenced with more than one query string'); process.exit(1); }
console.log('module query strings consistent (' + seen.size + ' modules)');
