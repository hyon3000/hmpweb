// Browser smoke suite (Playwright). Usage: node tools/ci/smoke.mjs <chromium|firefox|webkit> [page=index_dev.html]
// Starts tools/ci/serve.mjs (COOP/COEP), opens the page, opens a WAV, a MIDI, a PDF, a DOCX and a TXT through the
// normal Open input, opens the media / audio / score editors, and fails on page errors or console errors.
import { chromium, firefox, webkit } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const name = process.argv[2] || 'firefox', pageName = process.argv[3] || 'index_dev.html';
const engine = { chromium, firefox, webkit }[name];
if (!engine) { console.error('unknown browser', name); process.exit(2); }
const port = 18200 + Math.floor(Math.random() * 500), base = `http://127.0.0.1:${port}/${pageName}`;
const fx = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-smoke-'));
const fails = [];
const check = (ok, msg, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + msg + (info ? ' ' + info : '')); if (!ok) fails.push(msg); };

await new Promise((res, rej) => spawn(process.execPath, [path.join(here, 'make-fixtures.mjs'), fx], { stdio: 'inherit' }).on('exit', c => c ? rej(new Error('fixtures')) : res()));
const srv = spawn(process.execPath, [path.join(here, 'serve.mjs'), String(port), root], { stdio: 'inherit' });
await new Promise(r => setTimeout(r, 800));
const browser = await engine.launch();
// console errors that are about missing optional network resources are not app bugs
const ignore = [/Failed to load resource/i, /favicon/i, /net::ERR_/i, /ServiceWorker|service worker/i, /Could not load.*(font|model)/i, /due to access control checks/i];
try {
  const openFile = async (ctx, file) => {
    await ctx.page.goto(base); await ctx.page.waitForFunction(() => !!globalThis.hmpTools && document.getElementById('file-status'), null, { timeout: 30000 });
    await ctx.page.setInputFiles('#midi', path.join(fx, file));
  };
  const run = async (label, fn) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await ctx.newPage(), errs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !ignore.some(r => r.test(m.text()))) errs.push('console: ' + m.text()); });
    try { await fn({ page }); } catch (e) { check(false, `${label}: ${e.message.split('\n')[0]}`); }
    check(errs.length === 0, `${label}: no page/console errors`, errs.slice(0, 3).join(' | '));
    await ctx.close();
  };
  const status = (page, re) => page.waitForFunction(r => new RegExp(r).test(document.getElementById('file-status').textContent), re.source, { timeout: 45000 });

  await run('page loads', async ({ page }) => {
    await page.goto(base); await page.waitForFunction(() => !!globalThis.hmpTools, null, { timeout: 30000 });
    check(await page.evaluate(() => self.crossOriginIsolated), 'cross-origin isolated');
    check(await page.locator('#play').isVisible() && await page.locator('#midi').count() === 1, 'transport and Open input present');
  });
  await run('WAV', async c => { await openFile(c, 'tone.wav'); await status(c.page, /Loaded: tone\.wav/); check(await c.page.locator('canvas#spectrum').isVisible(), 'WAV: spectrum canvas visible'); });
  await run('MIDI', async c => { await openFile(c, 'scale.mid'); await status(c.page, /Preparing audio complete|Loaded/); check(await c.page.locator('#stage').isVisible() && await c.page.locator('#play').isEnabled(), 'MIDI: stage visible, Play enabled'); });
  await run('PDF', async c => { await openFile(c, 'smoke.pdf'); await status(c.page, /Loaded: smoke\.pdf/); check(await c.page.locator('#hmp-visual-stage iframe').first().isVisible(), 'PDF: viewer frame visible'); });
  await run('DOCX', async c => { await openFile(c, 'smoke.docx'); await status(c.page, /Loaded: smoke\.docx/); await c.page.waitForFunction(() => /HMP smoke DOCX/.test(document.getElementById('hmp-visual-stage')?.innerText || ''), null, { timeout: 30000 }); check(true, 'DOCX: text rendered'); });
  await run('TXT', async c => { await openFile(c, 'smoke.txt'); await status(c.page, /Loaded: smoke\.txt/); await c.page.waitForFunction(() => /HMP smoke text/.test(document.querySelector('#hmp-visual-stage textarea')?.value || ''), null, { timeout: 30000 }); check(true, 'TXT: text shown in the editor'); });
  for (const key of ['media-editor', 'audio-editor', 'score-editor']) {
    await run(key, async ({ page }) => {
      await page.goto(base); await page.waitForFunction(() => !!globalThis.hmpTools, null, { timeout: 30000 });
      await page.evaluate(k => hmpTools.open(k), key);
      const dlg = page.locator('#dlg-' + key);
      await dlg.waitFor({ state: 'visible', timeout: 20000 });
      await page.waitForTimeout(1500);
      check(await dlg.locator('button').count() > 10 && await dlg.locator('canvas, svg').count() > 0, `${key}: open with toolbar and drawing surface`);
    });
  }
} finally {
  await browser.close(); srv.kill(); fs.rmSync(fx, { recursive: true, force: true });
}
console.log(fails.length ? `\n${fails.length} FAILED (${name})` : `\nALL OK (${name})`);
process.exit(fails.length ? 1 : 0);
