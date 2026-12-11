#!/usr/bin/env python3
# Thin HMP launcher: serves the HMP page on 127.0.0.1 and hands one media file
# to it (hmp-open.js drops it onto the page). Stdlib only, Python 3.8+.
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
import mimetypes
import secrets
import shutil
import subprocess
import sys
import time

PAGE = 'index.html'
MEDIA = {
    '.mid': 'audio/midi', '.midi': 'audio/midi',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
    '.tif': 'image/tiff', '.tiff': 'image/tiff',
}

root = Path(__file__).resolve().parent
index = root / PAGE
if not index.is_file():
    sys.exit(f'Put this launcher next to {PAGE}.')
arg = sys.argv[1] if len(sys.argv) > 1 else None
if arg and arg.startswith('file://'):
    arg = unquote(urlsplit(arg).path)
media = Path(arg).resolve() if arg else None
if media and (media.suffix.lower() not in MEDIA or not media.is_file()):
    sys.exit('Choose an existing image (png, jpg, gif, webp, bmp, tif) or MIDI file.')
token = secrets.token_hex(16)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.serve(True)

    def do_HEAD(self):
        self.serve(False)

    def serve(self, body):
        if self.headers.get('Host') != host:
            self.send_error(400)
            return
        route = unquote(urlsplit(self.path).path)
        self.server.last_request = time.monotonic()
        if route == '/__hmp_launcher_ping':
            self.send_response(204)
            self.end_headers()
            return
        selected = (media and route == '/__hmp_open/' + token
                    and self.headers.get('Sec-Fetch-Site') == 'same-origin')
        if route == '/__hmp_launcher.js':
            path = root / 'hmp-open.js'
        elif selected:
            path = media
        else:
            parts = route.strip('/').split('/')
            if any(part.startswith('.') for part in parts):
                self.send_error(404)
                return
            path = (root.joinpath(*parts) if route != '/' else index).resolve()
            if root not in path.parents:  # Python 3.8 has no Path.is_relative_to
                self.send_error(404)
                return
        try:
            source = path.open('rb')
        except OSError:
            self.send_error(404)
            return
        with source:
            data = None
            kind = MEDIA.get(path.suffix.lower()) if selected else None
            kind = kind or {'.wasm': 'application/wasm', '.mjs': 'text/javascript',
                            '.js': 'text/javascript'}.get(path.suffix, mimetypes.guess_type(str(path))[0])
            if path == index:
                data = source.read() + b'\n<script src="/__hmp_launcher.js"></script>\n'
            elif route == '/ffmpeg/ffmpeg-core.js' or (route.startswith('/ort/') and route.endswith('.mjs')):
                data = source.read().replace(b'\r\n', b'\n')
            self.send_response(200)
            self.send_header('Content-Type', kind or 'application/octet-stream')
            self.send_header('Content-Length', str(len(data) if data is not None else path.stat().st_size))
            self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
            self.send_header('Cross-Origin-Embedder-Policy', 'credentialless')
            self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
            self.send_header('Cache-Control', 'no-store')
            if selected:
                self.send_header('X-HMP-Name', quote(media.name))
            self.end_headers()
            if body:
                if data is not None:
                    self.wfile.write(data)
                else:
                    shutil.copyfileobj(source, self.wfile)

    def log_message(self, *_):
        pass


browser = next((p for name in ('chromium', 'chromium-browser', 'google-chrome', 'microsoft-edge')
                if (p := shutil.which(name))), None)
opener = browser or shutil.which('xdg-open')
if not opener:
    sys.exit('Install Chromium or a desktop browser to open HMP.')
with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
    server.timeout = 2
    server.last_request = time.monotonic()
    host = f'127.0.0.1:{server.server_port}'
    url = f'http://{host}/{PAGE}' + ('#hmp-open=' + token if media else '')
    subprocess.Popen([opener, '--app=' + url if browser else url])
    while time.monotonic() - server.last_request < 12 * 60:
        server.handle_request()
