// Worker programs live in workers/*.js (loaded by makeWorker() through importScripts). Checks that
//  - every worker name used by the page (makeWorker('x') / hmpWorkerSource('x')) has a file and a version entry,
//  - every file in workers/ is listed in HMP_WORKER_VERSION and passes `node --check`,
//  - the reverse (transcription) worker still carries the rhythm revision the page expects (stale-merge guard).
// Run: node test-worker-files.cjs
const fs = require('fs'), path = require('path'), cp = require('child_process');
const dir = path.join(__dirname, 'workers'), html = require('./tools/page-source.cjs').pageSource(path.join(__dirname, 'index_dev.html'));
let bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const listed = (html.match(/const HMP_WORKER_VERSION=\{([^}]*)\}/) || [, ''])[1].split(',').map(x => (x.match(/'([^']+)':(\d+)/) || [])[1]).filter(Boolean);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
const used = new Set([...html.matchAll(/(?:makeWorker|hmpWorkerSource)\(\s*['"]([\w.-]+\.js)['"]/g)].map(m => m[1]));
check(listed.length > 0, 'HMP_WORKER_VERSION found (' + listed.length + ' entries)');
for (const n of used) check(listed.includes(n) && files.includes(n), 'used worker has a file and a version: ' + n);
for (const f of files) {
  check(listed.includes(f), 'file is in HMP_WORKER_VERSION: ' + f);
  const r = cp.spawnSync(process.execPath, ['--check', path.join(dir, f)], { encoding: 'utf8' });
  check(r.status === 0, 'syntax ok: ' + f + (r.status ? ' ' + r.stderr.slice(0, 200) : ''));
}
for (const n of listed) check(files.includes(n), 'listed worker file exists: ' + n);
check(fs.readFileSync(path.join(dir, 'reverse-worker.js'), 'utf8').includes('HMP rhythm v4'), 'reverse-worker.js has "HMP rhythm v4"');
check(!/const workerSources\s*=/.test(html), 'page no longer embeds worker sources');
console.log(bad ? 'FAILED: ' + bad : 'ALL OK'); process.exit(bad ? 1 : 0);
