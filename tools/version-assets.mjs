#!/usr/bin/env node
// Content-derived cache-busting versions: replaces hand-picked `?v=NNN` with `?v=<hash>`.
//
//   node tools/version-assets.mjs --check      exit 1 if a reference is stale / mixed / missing its ?v (CI)
//   node tools/version-assets.mjs --dry-run    print what --write would change
//   node tools/version-assets.mjs --write      rewrite the references in place (minimal byte edits)
// Options: --add-missing[=all]  also add ?v= to module references that have none (see below)
//          --root <dir>         tree to process (default: the repository this file lives in)
//          --verbose            list every item instead of the first few
//
// How a version is made
//   * A reference is a quoted string that names a local file (.js .mjs .css .wasm .json .html), optionally with ?v=value:
//     <script src>, <link href>, static `from '...'`, import('...'), new URL('...'), new Worker('...'), importScripts('...', '...'),
//     manifest rows, workerSources-style strings (escaped quotes are fine). The path is resolved against the referencing file's folder,
//     then against the repository root (pages and blob workers use the page folder).
//   * version(file) = first 8 hex digits of sha256( digest of the file's own bytes with every tracked `?v=value` blanked out
//                     + the sorted (child path, child version) list of the files it references with ?v ).
//     Blanking makes the version independent of the numbers currently written in the file, so --write is idempotent, and a file's
//     version changes when ANY transitive child changes (a cached parent can never keep loading a stale child URL).
//   * Computed bottom-up; a cycle (strongly connected component) shares one version over all its members.
//   * index.html, index_dev2.html, lab/test pages, tests/ tools/ build/ folders are not sources (same list as test-module-query.cjs);
//     index_dev.html is the source page; index.html is produced by the deploy copy and is never touched.
//   * --add-missing adds ?v= to module-context references (import/from/src/href/new URL/Worker/importScripts) that have none, but only
//     when the same file is referenced WITH ?v= elsewhere (a mixed spelling loads the module twice); --add-missing=all adds it to every
//     module-context reference. Without the flag such references are reported (and fail --check when they are the mixed kind).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = n => args.includes(n);
const mode = ['--check', '--write', '--dry-run'].filter(flag);
const addAll = flag('--add-missing=all'), addMissing = flag('--add-missing') || addAll;
const verbose = flag('--verbose');
const ri = args.indexOf('--root');
const ROOT = path.resolve(ri >= 0 ? args[ri + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
if (mode.length !== 1) {
  console.error('usage: node tools/version-assets.mjs (--check | --dry-run | --write) [--add-missing[=all]] [--root dir] [--verbose]');
  process.exit(2);
}

const SKIP_DIR = new Set(['.git', '.claude', 'node_modules', 'tests', 'test', 'build', 'performance', 'tools', '__pycache__']);
const SKIP_FILE = new Set(['index.html', 'index_dev2.html', 'hmp-media-lab.html', 'pdf-test.html', 'mcp.js', 'mcp-server.js']);
const SCAN_EXT = /\.(m?js|cjs|html?|css)$/i;
const MAX_SCAN = 30e6;
const VER = /^[A-Za-z0-9_.\-]+$/;

// "path.ext" or "path.ext?v=value" directly inside quotes (an escaped quote \" is accepted too: workerSources strings).
const REF = /(?<=["'`])([A-Za-z0-9_@.\-/]+?\.(?:m?js|css|wasm|json|html?))(\?v=([A-Za-z0-9_.\-]+))?(?=\\?["'`])/g;
// text before the quote that makes a reference a module load (same contexts as test-module-query.cjs)
const MODULE_CTX = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new\s+URL\s*\(\s*|importScripts\s*\([^)]*?|new\s+(?:Shared)?Worker\s*\(\s*|\bsrc\s*=\s*|\bhref\s*=\s*)\\?$/;
const MODULE_EXT = /\.(m?js|css|wasm)$/;

const rel = p => path.relative(ROOT, p).split(path.sep).join('/');
const sha = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(p); return h.digest('hex'); };

// ---- 1. collect and scan sources -------------------------------------------------------------------------------------------
const sources = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(p); continue; }
    if (!e.isFile() || !SCAN_EXT.test(e.name) || SKIP_FILE.has(rel(p))) continue;
    if (fs.statSync(p).size > MAX_SCAN) continue;
    sources.push(p);
  }
})(ROOT);
sources.sort();

const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
let ambiguous = 0;
function resolveRef(from, p) {
  if (/^[a-z][a-z0-9+.\-]*:/i.test(p) || p.startsWith('//')) return null;
  const bases = p.startsWith('/') ? [ROOT] : /\.html?$/i.test(from) ? [path.dirname(from)] : [path.dirname(from), ROOT];
  const hits = [];
  for (const b of bases) {
    const c = path.resolve(b, p.startsWith('/') ? p.slice(1) : p);
    if (c.startsWith(ROOT + path.sep) && isFile(c) && !hits.includes(c)) hits.push(c);
  }
  if (hits.length > 1) ambiguous++;
  return hits.length ? rel(hits[0]) : null;
}

// Fallback for a reference whose base is a variable (new URL('x.js?v=1', assetsFolder)): a UNIQUE file whose path ends with the string.
let byName = null, byNameHits = 0;
function resolveByName(p) {
  if (!byName) {
    byName = new Map();
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const q = path.join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(q); continue; }
        if (e.isFile()) { const l = byName.get(e.name) || byName.set(e.name, []).get(e.name); l.push(rel(q)); }
      }
    })(ROOT);
  }
  const clean = p.replace(/^(\.{0,2}\/)+/, '');
  const hits = (byName.get(clean.split('/').pop()) || []).filter(f => f === clean || f.endsWith('/' + clean));
  if (hits.length === 1) { byNameHits++; return hits[0]; }
  return null;
}

const files = new Map();    // rel -> { abs, text (latin1), refs[] }
let unresolvedVersioned = [];
for (const abs of sources) {
  const text = fs.readFileSync(abs).toString('latin1');
  const refs = [];
  for (const m of text.matchAll(REF)) {
    const version = m[3] ?? null;
    const target = resolveRef(abs, m[1]) || (version != null && !/^[a-z][a-z0-9+.\-]*:|^\/\//i.test(m[1]) ? resolveByName(m[1]) : null);
    if (!target) { if (version != null) unresolvedVersioned.push(rel(abs) + ': ' + m[1] + '?v=' + version); continue; }
    if (target === rel(abs)) continue;
    const pathEnd = m.index + m[1].length;
    const ctx = text.slice(Math.max(0, m.index - 300), m.index - 1);   // text before the opening quote
    refs.push({
      file: rel(abs), target, version, pathEnd,
      verStart: version == null ? -1 : pathEnd + 3, verEnd: version == null ? -1 : pathEnd + 3 + version.length,
      moduleCtx: MODULE_EXT.test(m[1]) && MODULE_CTX.test(ctx),
    });
  }
  files.set(rel(abs), { abs, text, refs });
}
// ---- 2. classify references -------------------------------------------------------------------------------------------------
const versionedTargets = new Set();
for (const f of files.values()) for (const r of f.refs) if (r.version != null) versionedTargets.add(r.target);
const tracked = [];            // references whose ?v is (or should be) managed
for (const f of files.values()) {
  for (const r of f.refs) {
    r.state = r.version != null ? 'versioned' : r.moduleCtx && versionedTargets.has(r.target) ? 'missing' : r.moduleCtx ? 'unversioned' : 'plain';
    if (r.state === 'versioned' || r.state === 'missing' || (addAll && r.state === 'unversioned')) tracked.push(r);
  }
}
const edges = new Map();       // file -> Set(child)
for (const r of tracked) { if (!edges.has(r.file)) edges.set(r.file, new Set()); edges.get(r.file).add(r.target); }

// ---- 3. versions (own digest -> SCC -> bottom-up) -------------------------------------------------------------------------
const ownDigest = new Map();
function own(relPath) {
  if (ownDigest.has(relPath)) return ownDigest.get(relPath);
  const f = files.get(relPath);
  let d;
  if (f) {
    const parts = []; let at = 0;
    for (const r of f.refs) {
      if (r.version == null) continue;                 // blank only values we manage
      parts.push(f.text.slice(at, r.pathEnd)); at = r.verEnd;
    }
    parts.push(f.text.slice(at));
    d = sha(Buffer.from(parts.join(''), 'latin1'));
  } else d = sha(fs.readFileSync(path.join(ROOT, relPath)));
  ownDigest.set(relPath, d);
  return d;
}
const version = new Map();
{
  let idx = 0; const index = new Map(), low = new Map(), onStack = new Set(), stack = [];
  const visit = v => {
    index.set(v, idx); low.set(v, idx); idx++; stack.push(v); onStack.add(v);
    for (const w of edges.get(v) || []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const comp = []; let w;
      do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
      comp.sort();
      const set = new Set(comp), kids = new Set();
      for (const m of comp) for (const c of edges.get(m) || []) if (!set.has(c)) kids.add(c);   // already versioned (Tarjan emits children first)
      const h = sha(comp.map(m => m + '\0' + own(m)).join('\n'), '\n--\n', [...kids].sort().map(c => c + ':' + version.get(c)).join('\n')).slice(0, 8);
      for (const m of comp) version.set(m, h);
    }
  };
  const starts = new Set(tracked.map(r => r.target));
  for (const s of [...starts].sort()) if (!index.has(s)) visit(s);
}

// ---- 4. compare ------------------------------------------------------------------------------------------------------------
const stale = [], missing = [], edits = new Map();
const valuesByTarget = new Map();
for (const r of tracked) {
  const want = version.get(r.target);
  if (r.state === 'versioned') {
    if (!valuesByTarget.has(r.target)) valuesByTarget.set(r.target, new Map());
    const m = valuesByTarget.get(r.target); if (!m.has(r.version)) m.set(r.version, new Set()); m.get(r.version).add(r.file);
    if (r.version !== want) { stale.push(r); (edits.get(r.file) || edits.set(r.file, []).get(r.file)).push({ at: r.verStart, end: r.verEnd, text: want }); }
  } else {
    missing.push(r);
    (edits.get(r.file) || edits.set(r.file, []).get(r.file)).push({ at: r.pathEnd, end: r.pathEnd, text: '?v=' + want });
  }
}
const mixed = [...valuesByTarget].filter(([, m]) => m.size > 1);
const unversionedPlain = [];
for (const f of files.values()) for (const r of f.refs) if (r.state === 'unversioned' && !addAll) unversionedPlain.push(r);

// ---- 5. references the tool cannot see (runtime-built URLs) -----------------------------------------------------------------
const lineOf = (text, i) => { let n = 1; for (let k = text.indexOf('\n'); k >= 0 && k < i; k = text.indexOf('\n', k + 1)) n++; return n; };
const invisible = [], dynCalls = [];
const DYN_CALL = /\b(?:import|importScripts|new\s+Worker|new\s+SharedWorker|new\s+URL)\s*\(\s*(?!["'`\s)]|import\.meta|\.\.\.)[^)\n]{0,40}/g;
for (const [name, f] of files) {
  const seen = new Set(f.refs.filter(r => r.version != null).map(r => r.pathEnd + 1));
  for (const m of f.text.matchAll(/\?v=/g)) {
    if (seen.has(m.index + 1)) continue;
    invisible.push(name + ':' + lineOf(f.text, m.index) + '  ' + f.text.slice(Math.max(0, m.index - 40), m.index + 24).replace(/\s+/g, ' '));
  }
  if (/\.(m?js|cjs|html?)$/i.test(name)) for (const m of f.text.matchAll(DYN_CALL)) dynCalls.push(name + ':' + lineOf(f.text, m.index) + '  ' + m[0].replace(/\s+/g, ' '));
}

// ---- 6. report / apply -----------------------------------------------------------------------------------------------------
const cap = (arr, n = 12) => verbose ? arr : arr.slice(0, n);
const more = (arr, n = 12) => !verbose && arr.length > n ? ['  ... ' + (arr.length - n) + ' more (use --verbose)'] : [];
const lines = [];
const targetsAll = new Set(tracked.map(r => r.target));
lines.push(`sources scanned: ${files.size}; tracked files: ${targetsAll.size}; tracked references: ${tracked.length} (${tracked.filter(r => r.state === 'versioned').length} with ?v, ${missing.length} without)`);
lines.push(`stale references: ${stale.length} in ${new Set(stale.map(r => r.file)).size} files; mixed paths: ${mixed.length}; module references missing ?v (mixed kind): ${missing.length}; other unversioned module references: ${unversionedPlain.length}`);
lines.push(`references the tool cannot see: ${invisible.length} runtime/odd '?v=' spots, ${dynCalls.length} non-literal import/Worker/URL call sites; unresolved ?v refs: ${unresolvedVersioned.length}; ambiguous base resolutions: ${ambiguous}; resolved by unique file name (variable base): ${byNameHits}`);
for (const [t, m] of cap(mixed)) lines.push('MIXED   ' + t + '  ' + [...m].map(([v, s]) => v + ' <- ' + [...s].slice(0, 3).join(',')).join(' | '));
for (const r of cap(stale)) lines.push('STALE   ' + r.file + '  ' + r.target + '?v=' + r.version + ' -> ' + version.get(r.target));
for (const r of cap(missing)) lines.push('MISSING ' + r.file + '  ' + r.target + ' (add ?v=' + version.get(r.target) + ')');
if (verbose) {
  for (const r of unversionedPlain) lines.push('UNVERSIONED ' + r.file + '  ' + r.target);
  for (const s of unresolvedVersioned) lines.push('UNRESOLVED ' + s);
  for (const s of invisible) lines.push('INVISIBLE ' + s);
  for (const s of dynCalls) lines.push('DYNCALL ' + s);
}
lines.push(...more(stale), ...more(missing));
console.log(lines.join('\n'));

if (mode[0] === '--check') {
  const bad = stale.length + mixed.length + missing.length;
  if (bad) { console.error(`version-assets: ${stale.length} stale, ${mixed.length} mixed, ${missing.length} missing. Run: node tools/version-assets.mjs --write` + (missing.length ? ' --add-missing' : '')); process.exit(1); }
  console.log('version-assets: all ?v values match file contents');
} else if (mode[0] === '--write') {
  let changed = 0, n = 0;
  for (const [name, es0] of edits) {
    const es = addMissing ? es0 : es0.filter(e => e.end > e.at);   // pure insertions (missing ?v) only with --add-missing
    if (!es.length) continue;
    const f = files.get(name); let t = f.text;
    for (const e of es.sort((a, b) => b.at - a.at)) t = t.slice(0, e.at) + e.text + t.slice(e.end);
    fs.writeFileSync(f.abs, Buffer.from(t, 'latin1')); changed++; n += es.length;
  }
  console.log(`version-assets: wrote ${n} reference(s) in ${changed} file(s)`);
} else {
  let n = 0; const per = [];
  for (const [name, es] of edits) { const k = addMissing ? es.length : es.filter(e => e.end > e.at).length; if (k) { n += k; per.push(`  ${name}: ${k}`); } }
  console.log(`version-assets dry run: would rewrite ${n} reference(s) in ${per.length} file(s)`);
  console.log(cap(per, 30).join('\n'));
}
