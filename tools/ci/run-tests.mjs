// Runs the repository tests listed in tools/ci/tests.json.  Usage: node tools/ci/run-tests.mjs <node|selenium|check>
//  check    : fails when a test file exists in the repository but is not listed in the manifest (or the reverse)
//  node     : runs every kind "node" test with node; selenium: every kind "selenium" test with python3 (GECKO env = geckodriver)
// Tests with "skip" are printed as SKIP with their reason. A summary lists failures; exit code 1 if any.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mode = process.argv[2] || 'check';
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'tools/ci/tests.json'), 'utf8')).tests;
const listed = new Set(manifest.map(t => t.file));
// tracked or new-but-not-ignored files only, so a local run matches a fresh CI clone (ignored scratch tests are skipped)
const gitFiles = (...pats) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...pats], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const found = [...new Set([...gitFiles('test-*.cjs', 'test-*.mjs', 'test-*.py').filter(f => !f.includes('/')), ...gitFiles('*.test.mjs')])];
const missing = found.filter(f => !listed.has(f)), stale = [...listed].filter(f => !fs.existsSync(path.join(root, f)));
for (const f of missing) console.log('NOT IN MANIFEST ' + f);
for (const f of stale) console.log('LISTED BUT MISSING ' + f);
if (mode === 'check') { console.log(missing.length || stale.length ? 'manifest out of date' : `manifest ok (${manifest.length} tests, ${manifest.filter(t => t.skip).length} skipped with a reason)`); process.exit(missing.length || stale.length ? 1 : 0); }

const fx = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-ci-fx-'));
execFileSync(process.execPath, [path.join(root, 'tools/ci/make-fixtures.mjs'), fx], { stdio: 'ignore' });
process.on('exit', () => fs.rmSync(fx, { recursive: true, force: true }));
const python = process.env.PYTHON || 'python3';
const failed = []; let ran = 0, skipped = 0;
for (const t of manifest.filter(t => t.kind === mode)) {
  if (t.skip) { skipped++; console.log(`SKIP ${t.file} -- ${t.skip}`); continue; }
  const cmd = mode === 'node' ? process.execPath : python, args = [t.file, ...(t.args || []).map(a => a.replaceAll('{fx}', fx))];
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: (t.timeoutSec || 600) * 1000, maxBuffer: 64 << 20, env: process.env });
  ran++;
  const ok = r.status === 0;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${t.file} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (!ok) { failed.push(t.file); console.log(`::group::output of ${t.file}\n${(r.stdout || '').slice(-6000)}\n${(r.stderr || '').slice(-3000)}${r.error ? '\n' + r.error.message : ''}\n::endgroup::`); }
}
console.log(`\n${mode}: ${ran} run, ${failed.length} failed, ${skipped} skipped`);
if (failed.length) console.log('FAILED: ' + failed.join(' '));
process.exit(failed.length ? 1 : 0);
