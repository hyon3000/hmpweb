# Headless-Firefox check (WebDriver BiDi). Usage: HMP_FIREFOX=/path/to/firefox python3 browser-test.py
# Serves visual-viewers/vendor/ over HTTP, runs browser-test.html, prints the step results. Needs the `websocket-client` package.
import http.server, json, os, shutil, socketserver, sys, threading, time
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
from ff_driver import FFox
mod = os.path.dirname(here)
absent = os.path.join(here, 'absent'); os.makedirs(absent, exist_ok=True)
shutil.copy(os.path.join(mod, 'hmp-score-convert.mjs'), absent)   # adapter copy with no gpl/ next to it
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=os.path.dirname(mod), **k)
    def log_message(s, *a): pass
    def guess_type(s, p):
        return 'text/javascript' if p.endswith('.mjs') or p.endswith('.js') else super().guess_type(p)
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
ff = FFox(9333, '/tmp/hmp-score-ffprof')
try:
    ff.go(f'http://127.0.0.1:{port}/score-convert/tests/browser-test.html')
    for _ in range(300):
        if ff.js('window.DONE===true'): break
        time.sleep(0.2)
    res = json.loads(ff.js('(async()=>JSON.stringify(await window.RESULT))()'))
    bad = 0
    for s in res.get('steps', []):
        print(('PASS' if s['ok'] else 'FAIL'), s['n'], s.get('extra', ''))
        bad += not s['ok']
    if res.get('error'): print('ERROR', res['error']); bad += 1
    errs = [l for l in ff.logs if l.get('level') == 'error']
    print('console errors:', len(errs)); [print('  ', e.get('text', '')[:200]) for e in errs[:5]]
    sys.exit(1 if bad else 0)
finally:
    ff.close(); srv.shutdown(); shutil.rmtree(absent, ignore_errors=True)
