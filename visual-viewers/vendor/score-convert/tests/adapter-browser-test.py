# Headless-Firefox checks for the adapter's start-up failure and AbortSignal handling (WebDriver BiDi). Usage:
#   HMP_FIREFOX=/usr/bin/firefox python3 adapter-browser-test.py
# Serves visual-viewers/vendor/ over HTTP and runs adapter-browser.html (real workers, abort) and adapter-blocked.html
# (CSP refuses workers, so the module Worker cannot start) in one fresh profile. Needs the `websocket-client` package.
import http.server, json, os, socketserver, sys, threading, time
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
from ff_driver import FFox
mod = os.path.dirname(here)
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=os.path.dirname(mod), **k)
    def log_message(s, *a): pass
    def guess_type(s, p):
        return 'text/javascript' if p.endswith('.mjs') or p.endswith('.js') else super().guess_type(p)
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
prof = os.environ.get('HMP_ADAPTER_FF_PROFILE', os.path.join(os.path.expanduser('~'), '.cache', 'hmp-score-adapter-ffprof'))
ff = FFox(9334, prof)
PAGES = ['/score-convert/tests/adapter-browser.html', '/score-convert/tests/adapter-blocked.html']
bad = 0
try:
    for page in PAGES:
        ff.go(f'http://127.0.0.1:{port}{page}')
        for _ in range(300):
            if ff.js('window.DONE===true'): break
            time.sleep(0.2)
        res = json.loads(ff.js('(async()=>JSON.stringify(await window.RESULT))()'))
        print(page)
        for s in res.get('steps', []):
            print('  ', 'PASS' if s['ok'] else 'FAIL', s['n'], '|', s.get('extra', ''))
            bad += not s['ok']
        if res.get('error'): print('  ERROR', res['error']); bad += 1
        ff.logs.clear()
    print('FAILED' if bad else 'ALL PASSED', bad)
    sys.exit(1 if bad else 0)
finally:
    ff.close(); srv.shutdown()
