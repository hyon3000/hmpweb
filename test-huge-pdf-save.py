#!/usr/bin/env python3.12
"""Headless-Firefox check of the two big-PDF saves (synthetic file, built on disk inside the browser's OPFS):
  * password: encryptPdf() of a PDF above 256 MB writes a disk-backed File piece by piece; it opens with the password only;
  * OCR text: writeOcrText() of the same file returns the original File plus appended bytes (no size limit), original bytes untouched.
Measures RSS (peak minus idle, all processes of the browser tree) during each save. HMP_BIG=1: 1 GB file instead of 300 MB.
Run: taskset -c 0-15 nice -n 10 python3.12 test-huge-pdf-save.py     (PORT=... to fix the port; skips itself without OPFS)"""
import functools, http.server, os, pathlib, sys, tempfile, threading, time, shutil
import psutil
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
root = pathlib.Path(__file__).resolve().parent; fails = []
PAGES = 100 if os.environ.get('HMP_BIG') == '1' else 30
def check(n, ok, i=''):
    print(('PASS ' if ok else 'FAIL ') + n, i); (not ok) and fails.append(n)
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root)); h.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT', 0))), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = tempfile.mkdtemp(prefix='ffp-'); o = Options(); o.add_argument('-headless'); o.add_argument('-profile'); o.add_argument(prof)
d = webdriver.Firefox(options=o, service=Service('/home/a/.cache/selenium/geckodriver/linux64/0.37.1/geckodriver'))
pid = d.service.process.pid; stop = False; peak = [0]
def tree_rss():
    try: p = psutil.Process(pid); return sum(x.memory_info().rss for x in [p] + p.children(recursive=True)) / 1048576
    except Exception: return 0
def sampler():
    while not stop: peak[0] = max(peak[0], tree_rss()); time.sleep(0.05)
threading.Thread(target=sampler, daemon=True).start()
JS_COMMON = """const mod = async p => await import('/visual-viewers/' + p);"""
try:
    d.set_script_timeout(900); d.get(f'http://127.0.0.1:{srv.server_address[1]}/visual-viewers/opfs-temp.mjs'); time.sleep(1)
    ok = d.execute_script("return !!(navigator.storage && navigator.storage.getDirectory)")
    if not ok: print('SKIP: this browser has no OPFS'); sys.exit(0)
    # 1. build the synthetic PDF on disk (OPFS): PAGES pages, a 10 MB image stream each
    made = d.execute_async_script("""const done = arguments[arguments.length-1], PAGES = arguments[0]; (async () => { try {
      const dir = await navigator.storage.getDirectory(); try { await dir.removeEntry('hmp-bigpdf-test.pdf'); } catch {}
      const fh = await dir.getFileHandle('hmp-bigpdf-test.pdf', {create: true}), w = await fh.createWritable(), enc = new TextEncoder(), zero = new Uint8Array(10 * 1048576);
      let pos = 0; const off = []; const put = async s => { const b = typeof s === 'string' ? enc.encode(s) : s; await w.write(b); pos += b.length; };
      await put('%PDF-1.4\\n'); let id = 3; const ids = []; for (let i = 0; i < PAGES; i++) ids.push([id++, id++, id++]);
      off[1] = pos; await put('1 0 obj\\n<< /Type /Catalog /Pages 2 0 R >>\\nendobj\\n'); off[2] = pos; await put(`2 0 obj\\n<< /Type /Pages /Kids [${ids.map(p => p[0] + ' 0 R').join(' ')}] /Count ${PAGES} >>\\nendobj\\n`);
      for (let i = 0; i < PAGES; i++) { const [p, c, im] = ids[i], cs = `q 200 0 0 300 0 0 cm /Im0 Do Q BT /F1 10 Tf 5 5 Td (page ${i}) Tj ET`;
        off[p] = pos; await put(`${p} 0 obj\\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>\\nendobj\\n`);
        off[c] = pos; await put(`${c} 0 obj\\n<< /Length ${cs.length} >>\\nstream\\n${cs}\\nendstream\\nendobj\\n`);
        off[im] = pos; await put(`${im} 0 obj\\n<< /Type /XObject /Subtype /Image /Width 1000 /Height 1000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${zero.length} >>\\nstream\\n`); await put(zero); await put('\\nendstream\\nendobj\\n'); }
      const xr = pos; let x = `xref\\n0 ${id}\\n0000000000 65535 f \\n`; for (let i = 1; i < id; i++) x += String(off[i]).padStart(10, '0') + ' 00000 n \\n';
      await put(x + `trailer\\n<< /Size ${id} /Root 1 0 R >>\\nstartxref\\n${xr}\\n%%EOF\\n`); await w.close(); done({size: (await fh.getFile()).size});
    } catch (e) { done({error: String(e)}); } })()""", PAGES)
    if 'error' in made: print('SKIP: could not build the file in OPFS: ' + made['error']); sys.exit(0)
    print('file', made['size'] // 1048576, 'MB'); check('synthetic PDF is above 256 MB', made['size'] > 256 * 1048576)
    time.sleep(2); idle = tree_rss(); peak[0] = idle
    # 2. password save
    r = d.execute_async_script("""const done = arguments[arguments.length-1]; (async () => { try {
      const enc = await import('/visual-viewers/password/pdf-encrypt.mjs?v=t1'), tmp = await import('/visual-viewers/opfs-temp.mjs'), lz = await import('/visual-viewers/rebuild/pdf/pdf-lazy.mjs?v=t1');
      const dir = await navigator.storage.getDirectory(), file = await (await dir.getFileHandle('hmp-bigpdf-test.pdf')).getFile(), scope = tmp.tempScope(); let prog = 0;
      const t0 = Date.now(), out = await enc.encryptPdf(file, 'pw 한글', {scope, onProgress: p => { prog = p; }}), ms = Date.now() - t0;
      const f = new lz.PdfFile(new lz.Rd(out)); await f.open(); const e = await f.resDeep1(await f.res(f.trailer.Encrypt));
      const key = await enc.unlockPdf(e, 'pw 한글'), bad = await enc.unlockPdf(e, 'nope');
      const pg = await f.findPage(file.size > 500e6 ? 99 : 29), im = (await f.res((await f.res(pg.inh.Resources)).XObject)).Im0, st = await f.getObj(im.num);
      const plain = enc.decryptBytes(key, new Uint8Array(await out.slice(st.pos, st.pos + st.len).arrayBuffer()));
      let zeros = plain.length === 10 * 1048576; for (let i = 0; zeros && i < plain.length; i += 4099) if (plain[i]) zeros = false;
      const res = {isFile: out instanceof File, size: out.size, type: out.type, key: !!key, bad: bad === null, zeros, prog, ms}; await scope.dispose(); done(res);
    } catch (e) { done({error: String(e && e.stack || e)}); } })()""")
    p1 = peak[0]; print(r)
    check('password save: a disk-backed File of type application/pdf', bool(r.get('isFile')) and r.get('type') == 'application/pdf' and r.get('size', 0) > made['size'], str(r.get('size')))
    check('password save: opens with the password only, image stream decrypts', bool(r.get('key') and r.get('bad') and r.get('zeros')) and r.get('prog') == 1)
    print(f'RSS password save: idle {idle:.0f} MiB, peak {p1:.0f} MiB, peak-idle {p1 - idle:.0f} MiB, {r.get("ms")} ms')
    time.sleep(2); idle2 = tree_rss(); peak[0] = idle2
    # 3. OCR text save
    r = d.execute_async_script("""const done = arguments[arguments.length-1]; (async () => { try {
      const ocr = await import('/visual-viewers/ocr/ocr-pdf-write.mjs?v=t1');
      const dir = await navigator.storage.getDirectory(), file = await (await dir.getFileHandle('hmp-bigpdf-test.pdf')).getFile();
      const t0 = Date.now(), r = await ocr.writeOcrText(file, {pageIndices: [0, 7, file.size > 500e6 ? 99 : 29], getPage: async () => ({lines: [{t: 'Scanned words here', x: 100, y: 150, w: 150, h: 12, a: 0, c: .9}]}), loadEditFont: async () => new Uint8Array(0)}), ms = Date.now() - t0;
      const cmp = async (a, n) => { const x = new Uint8Array(await file.slice(a, a + n).arrayBuffer()), y = new Uint8Array(await r.blob.slice(a, a + n).arrayBuffer()); return x.every((v, i) => v === y[i]); };
      done({written: r.written, size: r.blob.size, orig: file.size, same: await cmp(0, 1 << 20) && await cmp(file.size >> 1, 1 << 20) && await cmp(file.size - (1 << 20), 1 << 20), ms});
    } catch (e) { done({error: String(e && e.stack || e)}); } })()""")
    p2 = peak[0]; print(r)
    check('OCR save: no size limit, 3 pages written, original bytes untouched, only KB appended', r.get('written') == 3 and r.get('same') is True and 0 < r.get('size', 0) - r.get('orig', 0) < 200000)
    print(f'RSS OCR save: idle {idle2:.0f} MiB, peak {p2:.0f} MiB, peak-idle {p2 - idle2:.0f} MiB, {r.get("ms")} ms')
    check('RSS stays bounded (each save adds less than 600 MiB over idle)', p1 - idle < 600 and p2 - idle2 < 600)
finally:
    stop = True
    try: d.execute_async_script("const done = arguments[arguments.length-1]; navigator.storage.getDirectory().then(d => d.removeEntry('hmp-bigpdf-test.pdf')).catch(() => {}).then(() => done(1))")
    except Exception: pass
    d.quit(); shutil.rmtree(prof, ignore_errors=True)
print('FAILED: ' + ', '.join(fails) if fails else 'ALL PASSED'); sys.exit(1 if fails else 0)
