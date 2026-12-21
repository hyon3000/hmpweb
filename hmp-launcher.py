#!/usr/bin/env python3
# Thin HMP launcher: serves the HMP page on 127.0.0.1 and hands one file to it (hmp-open.js drops it onto the page).
# Stdlib only, Python 3.8+. Works for every kind of file the page opens: the page decides by name and content,
# the launcher only delivers bytes. Unknown extensions are handed over too; the page shows its own friendly message.
#
#   python3 hmp-launcher.py [options] [FILE or file:// URL]
#     --page NAME      page to serve from this folder (default index.html; e.g. index_dev.html)
#     --no-browser     do not open a browser; print the address instead (tests, remote desktops)
#     --port N         listen on this local port (default: any free port)
#     --idle SECONDS   stop after this long without any request from the page (default 300)
#     --capture-dev2   Windows only: serve index_dev2.html with the global F2 capture hotkey
#
# Routes (all on 127.0.0.1, Host header checked, no CORS):
#   /<page files>              the web app, read only, only inside this folder (no dot-folders, no symlinks out)
#   /__hmp_open/<token>        the one file handed over (streamed, Range supported)
#   /__hmp_dir/<token>/        list of the files in the SAME folder as the handed file (read only, JSON)
#   /__hmp_dir/<token>/<path>  one file from that folder (no traversal, no dot-files, no symlinks out)
#   /__hmp_launcher_ping       keep-alive from the page
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
import hmac
import json
import mimetypes
import os
import secrets
import shutil
import subprocess
import sys
import time
import webbrowser

# One place for content types. Used for the page's own files and for the handed file / its folder.
# Anything missing falls back to the system table, then to application/octet-stream (the page sniffs the content).
MIME = {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.xhtml': 'text/html; charset=utf-8',
    '.js': 'text/javascript', '.mjs': 'text/javascript', '.cjs': 'text/javascript',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.svgz': 'image/svg+xml',
    '.onnx': 'application/octet-stream', '.sf2': 'audio/x-soundfont', '.sf3': 'audio/x-soundfont',
    '.md': 'text/markdown; charset=utf-8', '.markdown': 'text/markdown; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.tsv': 'text/tab-separated-values; charset=utf-8',
    '.xml': 'application/xml', '.lrc': 'text/plain; charset=utf-8', '.srt': 'text/plain; charset=utf-8',
    '.vtt': 'text/vtt; charset=utf-8', '.ass': 'text/plain; charset=utf-8',
    '.mid': 'audio/midi', '.midi': 'audio/midi', '.kar': 'audio/midi', '.rmi': 'audio/midi',
    '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
    '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.aif': 'audio/aiff', '.aiff': 'audio/aiff',
    '.wma': 'audio/x-ms-wma', '.amr': 'audio/amr', '.mka': 'audio/x-matroska',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo', '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv', '.ogv': 'video/ogg',
    '.ts': 'video/mp2t', '.mts': 'video/mp2t', '.m2ts': 'video/mp2t', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
    '.3gp': 'video/3gpp',
    '.png': 'image/png', '.apng': 'image/apng', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.avif': 'image/avif',
    '.ico': 'image/x-icon', '.cur': 'image/x-icon', '.heic': 'image/heic', '.heif': 'image/heif', '.jxl': 'image/jxl',
    '.jp2': 'image/jp2', '.psd': 'image/vnd.adobe.photoshop',
    '.pdf': 'application/pdf', '.ai': 'application/pdf', '.eps': 'application/postscript',
    '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
    '.odp': 'application/vnd.oasis.opendocument.presentation', '.rtf': 'application/rtf',
    '.hwp': 'application/x-hwp', '.hwpx': 'application/x-hwpx+zip',
    '.dxf': 'image/vnd.dxf', '.dwg': 'image/vnd.dwg', '.stl': 'model/stl', '.obj': 'model/obj', '.step': 'model/step',
    '.stp': 'model/step', '.iges': 'model/iges', '.igs': 'model/iges', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.zip': 'application/zip', '.gz': 'application/gzip',
}
# Desktop-entry MIME types for the Linux file manager ("Open with HMP"). Keep hmp-launcher.desktop in step with this.
DESKTOP_MIME = ('audio/midi;audio/x-midi;audio/wav;audio/x-wav;audio/mpeg;audio/flac;audio/ogg;audio/mp4;audio/aac;audio/x-matroska;'
                'video/mp4;video/webm;video/x-matroska;video/quicktime;video/x-msvideo;video/mpeg;video/ogg;video/mp2t;'
                'image/png;image/jpeg;image/gif;image/webp;image/bmp;image/tiff;image/avif;image/svg+xml;image/heif;image/x-icon;'
                'application/pdf;application/postscript;text/plain;text/html;text/markdown;text/csv;application/msword;'
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document;application/vnd.ms-excel;'
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;application/vnd.ms-powerpoint;'
                'application/vnd.openxmlformats-officedocument.presentationml.presentation;application/vnd.oasis.opendocument.text;'
                'application/vnd.oasis.opendocument.spreadsheet;application/vnd.oasis.opendocument.presentation;application/rtf;'
                'image/vnd.dxf;image/vnd.dwg;model/stl;')
FILE_LIMIT = 100000      # most files listed from the handed file's folder
LIST_DEPTH = 8
LIST_SECONDS = 4
SKIP_DIRS = {'node_modules', '__pycache__'}


def mime_for(path):
    ext = os.path.splitext(str(path))[1].lower()
    return MIME.get(ext) or mimetypes.guess_type('x' + ext)[0] or 'application/octet-stream'


QUIET = [bool(os.environ.get('HMP_LAUNCHER_NO_BROWSER'))]  # --no-browser: never show dialogs (tests, headless)


def notify_user(message):
    """Show a plain message when nobody is watching a terminal (double-click / file manager launch)."""
    if QUIET[0]:
        return
    try:
        if os.name == 'nt':
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, 'HMP', 0x40)
        elif not sys.stderr.isatty():
            for cmd in (['zenity', '--info', '--title=HMP', '--no-markup', '--text=' + message],
                        ['kdialog', '--title', 'HMP', '--msgbox', message],
                        ['notify-send', 'HMP', message]):
                if shutil.which(cmd[0]):
                    subprocess.run(cmd, timeout=60, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    break
    except Exception:
        pass


def fail(message, code=1):
    print(message, file=sys.stderr)
    notify_user(message)
    sys.exit(code)


def path_from_arg(arg):
    """A plain path or a file:// URL (also file:///C:/x and file://server/share/x) -> Path."""
    if arg[:5].lower() == 'file:':
        from urllib.request import url2pathname
        parts = urlsplit(arg)
        local = unquote(parts.path) if os.name != 'nt' else url2pathname(parts.path)
        if parts.netloc and parts.netloc.lower() != 'localhost':
            local = ('//' + parts.netloc + parts.path) if os.name == 'nt' else local
            if os.name == 'nt':
                local = local.replace('/', '\\')
        elif os.name == 'nt' and local[:1] in ('/', '\\') and local[2:3] == ':':
            local = local[1:]
        arg = local
    return Path(arg).expanduser().resolve()


def parse_range(header, size):
    """('full'|'range'|'bad', start, end) for a single Range header; several ranges are answered with the whole file."""
    if not header or not header.lower().startswith('bytes='):
        return 'full', 0, size - 1
    spec = header[6:].strip()
    if ',' in spec or '-' not in spec:
        return 'full', 0, size - 1
    a, _, b = spec.partition('-')
    try:
        if a == '':
            n = int(b)
            if n <= 0:
                return 'bad', 0, 0
            start, end = max(0, size - n), size - 1
        else:
            start = int(a)
            end = min(int(b), size - 1) if b != '' else size - 1
    except ValueError:
        return 'full', 0, size - 1
    if start >= size or start > end:
        return 'bad', 0, 0
    return 'range', start, end


def inside(base, path):
    """True when the real path of `path` lies inside the real folder `base` (Python 3.8 has no is_relative_to)."""
    return base == path or base in path.parents


def hidden(parts):
    return any(p.startswith('.') or p in ('', '..') for p in parts)


def list_folder(base):
    """Files below `base` (relative, forward slashes): no dot-names, no symlinks leaving `base`, capped in count, depth and time."""
    out, deadline = [], time.monotonic() + LIST_SECONDS
    stack = [(base, '', 0)]
    while stack and len(out) < FILE_LIMIT and time.monotonic() < deadline:
        folder, prefix, depth = stack.pop()
        try:
            entries = sorted(os.scandir(folder), key=lambda e: e.name)
        except OSError:
            continue
        for entry in entries:
            name = entry.name
            if name.startswith('.') or len(out) >= FILE_LIMIT:
                continue
            try:
                if entry.is_symlink():
                    real = Path(entry.path).resolve()
                    if not inside(base, real):
                        continue
                if entry.is_dir():
                    if depth < LIST_DEPTH and name not in SKIP_DIRS and not entry.is_symlink():
                        stack.append((entry.path, prefix + name + '/', depth + 1))
                elif entry.is_file():
                    st = entry.stat()
                    out.append({'path': prefix + name, 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
            except OSError:
                continue
    return out


def make_handler(state):
    root, page, token = state['root'], state['page'], state['token']
    files = state['files']          # handoff token -> Path of the file handed over under that token
    index = root / page
    capture = state['capture']
    hotkey_route = state['hotkey_route']

    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        server_version = 'HMPLauncher'
        sys_version = ''
        timeout = 120

        def do_GET(self):
            self.serve(True)

        def do_HEAD(self):
            self.serve(False)

        def end_headers(self):
            # Cross-origin isolation (SharedArrayBuffer, wasm threads, ffmpeg) for EVERY response: page, workers, wasm, errors.
            for k, v in (('Cross-Origin-Opener-Policy', 'same-origin'), ('Cross-Origin-Embedder-Policy', 'credentialless'),
                         ('Cross-Origin-Resource-Policy', 'same-origin'), ('X-Content-Type-Options', 'nosniff'),
                         ('Cache-Control', 'no-store')):
                if k not in self.__dict__.get('_sent', ()):
                    self.send_header(k, v)
            super().end_headers()

        def send_header(self, key, value):
            self.__dict__.setdefault('_sent', set()).add(key)
            super().send_header(key, value)

        def send_error(self, code, message=None, explain=None):
            self.close_connection = True
            body = ('%d %s' % (code, self.responses.get(code, ('',))[0])).encode('ascii')
            self.send_response(code)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Connection', 'close')
            if code == 416 and getattr(self, '_size', None) is not None:
                self.send_header('Content-Range', 'bytes */%d' % self._size)
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(body)

        def authorized_site(self):
            # Browsers send Sec-Fetch-Site; when present it must say "same-origin" (or a direct address-bar load).
            site = self.headers.get('Sec-Fetch-Site')
            return site in (None, 'same-origin', 'none')

        def serve(self, body):
            self._sent = set()
            self._size = None
            try:
                self.serve_inner(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
                self.close_connection = True
            except (OSError, ValueError):
                try:
                    self.send_error(404)
                except OSError:
                    pass

        def serve_inner(self, body):
            if self.headers.get('Host') != state['host']:
                self.send_error(400)
                return
            if self.command not in ('GET', 'HEAD'):
                self.send_error(405)
                return
            raw = urlsplit(self.path).path
            route = unquote(raw)
            if '\x00' in route or '\\' in route:
                self.send_error(404)
                return
            state['last_request'] = time.monotonic()
            if capture and route == hotkey_route:
                if not body or self.headers.get('Sec-Fetch-Site') != 'same-origin':
                    self.send_error(403)
                else:
                    send_capture_hotkey(self)
                return
            if route == '/__hmp_launcher_ping':
                self.send_response(204)
                self.end_headers()
                return
            data, path, kind, extra = None, None, None, {}
            if route == '/__hmp_launcher.js':
                path = root / 'hmp-open.js'
            elif route.startswith('/__hmp_open/'):
                media = self.file_for(route[len('/__hmp_open/'):])
                if media is None:
                    self.send_error(404)
                    return
                path = media
                kind = mime_for(media)
                extra = {'X-HMP-Name': quote(media.name), 'X-HMP-Dir': '1',
                         'Content-Disposition': 'attachment', 'Content-Security-Policy': 'sandbox'}
            elif route.startswith('/__hmp_dir/'):
                path, kind, data, extra = self.folder_route(route[len('/__hmp_dir/'):])
                if path is None and data is None:
                    return
            elif route.startswith('/__hmp_'):
                self.send_error(404)
                return
            else:
                parts = route.strip('/').split('/')
                if route != '/' and hidden(parts):
                    self.send_error(404)
                    return
                path = (root.joinpath(*parts) if route != '/' else index).resolve()
                if not inside(root, path):
                    self.send_error(404)
                    return
            if data is None:
                try:
                    source = path.open('rb')
                except OSError:
                    self.send_error(404)
                    return
            else:
                source = None
            try:
                if source is not None and not path.is_file():
                    self.send_error(404)
                    return
                if data is None:
                    kind = kind or {'.wasm': 'application/wasm', '.mjs': 'text/javascript', '.js': 'text/javascript'}.get(path.suffix) or mime_for(path)
                    if path == index:
                        data = source.read() + b'\n<script src="/__hmp_launcher.js"></script>\n'
                        if capture:
                            data += f'<script>globalThis.hmpRecordHotkeyURL="{hotkey_route}";</script>\n'.encode('ascii')
                    elif route == '/ffmpeg/ffmpeg-core.js' or (route.startswith('/ort/') and route.endswith('.mjs')):
                        data = source.read().replace(b'\r\n', b'\n')
                size = len(data) if data is not None else os.fstat(source.fileno()).st_size
                self._size = size
                mode, start, end = ('full', 0, size - 1) if data is not None else parse_range(self.headers.get('Range'), size)
                if mode == 'bad':
                    self.send_error(416)
                    return
                length = end - start + 1 if size else 0
                if mode == 'range':
                    self.send_response(206)
                    self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, end, size))
                else:
                    self.send_response(200)
                self.send_header('Content-Type', kind or 'application/octet-stream')
                self.send_header('Content-Length', str(length))
                self.send_header('Accept-Ranges', 'bytes' if data is None else 'none')
                for k, v in extra.items():
                    self.send_header(k, v)
                self.end_headers()
                if not body or not length:
                    return
                if data is not None:
                    self.wfile.write(data)
                else:
                    source.seek(start)
                    left = length
                    while left > 0:
                        chunk = source.read(min(1 << 20, left))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        left -= len(chunk)
            finally:
                if source is not None:
                    source.close()

        def file_for(self, tok):
            tok_bytes = tok.encode('utf-8')  # compare_digest raises TypeError for non-ASCII str
            found = next((p for t, p in list(files.items()) if hmac.compare_digest(t.encode('ascii'), tok_bytes)), None)
            return found if found is not None and self.authorized_site() else None

        def do_POST(self):
            # A second launch hands its file to this running instance. Needs the control secret from the user-only instance file.
            self._sent = set()
            try:
                length = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(min(length, 65536))
                ok = (self.headers.get('Host') == state['host'] and urlsplit(self.path).path == '/__hmp_register'
                      and hmac.compare_digest(self.headers.get('X-HMP-Control', '').encode('utf-8'), state['control'].encode('ascii')))
                if not ok:
                    self.send_error(404)
                    return
                req = json.loads(body.decode('utf-8') or '{}')
                tok = None
                if req.get('path'):
                    media = Path(req['path']).resolve()
                    if not media.is_file() or len(files) > 500:
                        self.send_error(404)
                        return
                    tok = secrets.token_hex(16)
                    files[tok] = media
                state['last_request'] = time.monotonic()
                data = json.dumps({'token': tok, 'page': page}).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except (OSError, ValueError):
                try:
                    self.send_error(400)
                except OSError:
                    pass

        def folder_route(self, rest):
            """(path, kind, data, extra) for /__hmp_dir/...; (None, None, None, {}) after an error was sent."""
            nothing = (None, None, None, {})
            tok, _, rel = rest.partition('/')
            media = self.file_for(tok)
            if media is None:
                self.send_error(404)
                return nothing
            base = media.parent.resolve()
            if rel == '':
                data = json.dumps({'name': base.name, 'files': list_folder(base)}).encode('utf-8')
                return None, 'application/json', data, {}
            parts = rel.split('/')
            if hidden(parts):
                self.send_error(404)
                return nothing
            target = base.joinpath(*parts).resolve()
            if not inside(base, target) or not target.is_file():
                self.send_error(404)
                return nothing
            return target, mime_for(target), None, {'Content-Disposition': 'attachment', 'Content-Security-Policy': 'sandbox'}

        def log_message(self, *_):
            pass

    return Handler


def send_capture_hotkey(request, user32=None):
    """Windows only: stream "toggle" events for the global F2 key. The hotkey belongs to THIS request thread
    (RegisterHotKey, PeekMessageW and UnregisterHotKey must run on the same thread)."""
    import ctypes
    from ctypes import wintypes

    wm_hotkey = 0x0312
    user32 = user32 or ctypes.windll.user32
    message = wintypes.MSG()
    registered = user32.RegisterHotKey(None, 1, 0x4000, 0x71)  # MOD_NOREPEAT, VK_F2
    try:
        request.send_response(200)
        request.send_header('Content-Type', 'text/event-stream')
        request.send_header('Cache-Control', 'no-store')
        request.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        request.end_headers()
        request.close_connection = True
        request.connection.settimeout(3)

        def notify(data):
            request.wfile.write(data)
            request.wfile.flush()

        notify(b'data: ready\n\n' if registered else b'data: unavailable\n\n')
        if not registered:
            return
        heartbeat = time.monotonic()
        while True:
            while user32.PeekMessageW(ctypes.byref(message), None, wm_hotkey, wm_hotkey, 1):
                if message.wParam == 1:
                    notify(b'data: toggle\n\n')
            now = time.monotonic()
            if now >= heartbeat:
                notify(b': alive\n\n')
                request.server.state['last_request'] = now
                heartbeat = now + 1
            time.sleep(.025)
    except OSError:
        pass
    finally:
        if registered:
            user32.UnregisterHotKey(None, 1)


def data_dir():
    """Private folder for the app window's own browser profile and the running-instance file."""
    env = os.environ.get('HMP_DATA_DIR')
    if env:
        return Path(env)
    if os.name == 'nt':
        return Path(os.environ.get('LOCALAPPDATA') or Path.home()) / 'HMP'
    return Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local' / 'share') / 'HMP'


def set_process_name(name='HMP'):
    """Linux: make `ps`, `top` and the system monitor show this process as HMP (comm + argv[0]). Windows: app identity for the taskbar."""
    try:
        if os.name == 'nt':
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID('HMP.App')
            return
        import ctypes
        libc = ctypes.CDLL(None, use_errno=True)
        libc.prctl(15, name.encode(), 0, 0, 0)  # PR_SET_NAME
    except Exception:
        pass


def find_browser(capture):
    """A Chromium-family browser (opened as an app window) or None. HMP_BROWSER overrides the search."""
    forced = os.environ.get('HMP_BROWSER')
    if forced and Path(forced).is_file():
        return forced
    if os.name == 'nt':
        candidates = []
        for env, app in (('ProgramFiles(x86)', 'Microsoft/Edge/Application/msedge.exe'),
                         ('ProgramFiles', 'Google/Chrome/Application/chrome.exe'),
                         ('ProgramFiles', 'Microsoft/Edge/Application/msedge.exe'),
                         ('ProgramFiles(x86)', 'Google/Chrome/Application/chrome.exe'),
                         ('LOCALAPPDATA', 'Google/Chrome/Application/chrome.exe'),
                         ('LOCALAPPDATA', 'Microsoft/Edge/Application/msedge.exe')):
            if os.environ.get(env):
                candidates.append(Path(os.environ[env]) / app)
        return next((str(c) for c in candidates if c.is_file()), None)
    for name in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge',
                 'microsoft-edge-stable', 'brave-browser'):
        found = shutil.which(name)
        if found:
            return found
    return None


def app_window_command(browser, url, capture):
    """Command line for the app window: no tabs or address bar, its own profile, window class / process name HMP."""
    exe, args = browser, ['--app=' + url.replace('#', ('&' if '?' in url else '?') + 'hmpapp=1#', 1) if '#' in url else '--app=' + url + ('&' if '?' in url else '?') + 'hmpapp=1']
    if capture:  # the F2 capture mode keeps its own profile and timer flags
        profile = Path(os.environ['LOCALAPPDATA']) / 'HMP' / 'CaptureBrowser'
        return [exe] + args + ['--user-data-dir=' + str(profile), '--disable-background-timer-throttling',
                                '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
    real = os.path.realpath(browser)
    snap = real.startswith('/snap/') or browser.startswith('/snap/')  # snap browsers cannot use a profile or link outside their sandbox
    if not snap:
        try:
            folder = data_dir()
            (folder / 'Browser').mkdir(parents=True, exist_ok=True)
            args.append('--user-data-dir=' + str(folder / 'Browser'))
            if os.name != 'nt':
                link = folder / 'HMP'  # a link named HMP: the browser's main process then shows as "HMP" in ps / top
                if link.is_symlink() and os.readlink(link) != real:
                    link.unlink()
                if not link.exists() and not link.is_symlink():
                    link.symlink_to(real)
                exe = str(link)
        except OSError:
            exe = browser
    args += ['--no-first-run', '--no-default-browser-check', '--window-size=1280,820']
    if os.name != 'nt':
        args.append('--class=HMP')
    return [exe] + args


def check_file(media):
    """Friendly error text for a path HMP cannot hand over, or None."""
    if media.is_dir():
        return 'That is a folder. Choose a file to open in HMP.'
    if not media.is_file():
        return 'HMP could not find that file. Check that it still exists and try again.'
    try:
        media.open('rb').close()
    except OSError:
        return 'HMP is not allowed to read that file. Check its permissions and try again.'
    return None


def join_running(folder, page, media):
    """If another HMP launcher is already running (same page), give it the file. Returns (host, token or None) or None."""
    import http.client
    try:
        info = json.loads((folder / ('instance-' + page + '.json')).read_text())
        host = '127.0.0.1:%d' % int(info['port'])
        if info.get('page') != page:
            return None
        conn = http.client.HTTPConnection('127.0.0.1', int(info['port']), timeout=3)
        conn.request('POST', '/__hmp_register', json.dumps({'path': str(media) if media else ''}),
                     {'Host': host, 'X-HMP-Control': str(info['control']), 'Content-Type': 'application/json'})
        resp = conn.getresponse()
        data = json.loads(resp.read().decode('utf-8'))
        conn.close()
        return (host, data.get('token')) if resp.status == 200 else None
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        return None  # no instance, or a stale file from a crashed one


def parse_args(argv):
    if '--no-browser' in argv:
        QUIET[0] = True
    opts = {'page': None, 'no_browser': bool(os.environ.get('HMP_LAUNCHER_NO_BROWSER')), 'port': 0, 'idle': 5 * 60,
            'capture': False, 'file': None}
    i = 0
    try:
        while i < len(argv):
            a = argv[i]
            if a == '--capture-dev2':
                opts['capture'] = True
            elif a == '--no-browser':
                opts['no_browser'] = True
            elif a in ('--page', '--port', '--idle'):
                i += 1
                value = argv[i]
                opts[a[2:]] = value if a == '--page' else int(value)
            elif a == '--':
                if i + 1 < len(argv):
                    opts['file'] = argv[i + 1]
                break
            elif a in ('-h', '--help'):
                fail(usage_text(), 0)
            elif a.startswith('--') and opts['file'] is None and not Path(a).exists():
                fail('Unknown option ' + a + '. Use --help to see the options.')
            elif opts['file'] is None:
                opts['file'] = a
            i += 1
    except (IndexError, ValueError):
        fail('The options are not valid. Use --help to see them.')
    return opts


def usage_text():
    return ('HMP launcher\nUsage: hmp-launcher.py [--page NAME] [--no-browser] [--port N] [--idle SECONDS] [FILE or file:// URL]\n'
            'Opens HMP in your browser and hands it the file.')


def open_window(browser, url, capture, state):
    """Open the app window (or, without a Chromium browser, an ordinary browser window). Returns the Popen or None; False = failed."""
    if browser:
        try:
            return subprocess.Popen(app_window_command(browser, url, capture))
        except OSError:
            pass
    if capture:
        return False
    try:
        if webbrowser.open(url):
            note = 'HMP opens as its own app window when Microsoft Edge, Google Chrome or Chromium is installed. Install one of them for the app window.'
            marker = data_dir() / 'firefox-note-shown'
            print(note, file=sys.stderr)
            if not marker.exists():  # tell people only once
                try:
                    marker.parent.mkdir(parents=True, exist_ok=True)
                    marker.write_text('1')
                    notify_user(note)
                except OSError:
                    pass
            return None
    except Exception:
        pass
    return False


def main(argv=None):
    opts = parse_args(sys.argv[1:] if argv is None else argv)
    QUIET[0] = QUIET[0] or opts['no_browser']
    capture = opts['capture']
    if capture and os.name != 'nt' and not os.environ.get('HMP_LAUNCHER_TEST_CAPTURE'):
        fail('The global F2 capture launcher requires Windows.')
    set_process_name('HMP')
    page = 'index_dev2.html' if capture else (opts['page'] or 'index.html')
    root = Path(__file__).resolve().parent
    if '/' in page or '\\' in page or not page.lower().endswith(('.html', '.htm')) or not (root / page).is_file():
        fail('Put this launcher next to ' + page + '.')
    media = None
    if opts['file'] and not capture:
        try:
            media = path_from_arg(opts['file'])
        except (OSError, ValueError, RuntimeError):
            fail('That file path could not be read. Choose an existing file.')
        problem = check_file(media)
        if problem:
            fail(problem)
    browser = None if opts['no_browser'] else find_browser(capture)
    if capture and not browser and not opts['no_browser']:
        fail('Install Microsoft Edge or Google Chrome to use the F2 capture mode.')
    folder = data_dir()
    # A second launch reuses the running instance: it registers its file there and opens one more app window.
    if not capture and not opts['port']:
        joined = join_running(folder, page, media)
        if joined:
            host, tok = joined
            url = 'http://%s/%s' % (host, page) + ('#hmp-open=' + tok if tok else '')
            if opts['no_browser']:
                print(url, flush=True)
            elif open_window(browser, url, False, None) is False:
                fail('HMP could not open a browser. Install Chromium, Chrome or Edge, or open this address yourself:\n' + url)
            return
    token = secrets.token_hex(16)
    state = {'root': root, 'page': page, 'files': {token: media} if media else {}, 'token': token, 'capture': capture,
             'hotkey_route': '/__hmp_global_f2/' + token, 'host': '', 'last_request': time.monotonic(),
             'control': secrets.token_hex(16)}
    try:
        server = ThreadingHTTPServer(('127.0.0.1', opts['port']), make_handler(state))
    except OSError:
        fail('HMP could not start its local page (port ' + str(opts['port']) + ' is busy). Try again.')
    server.state = state
    try:
        import signal
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # clean exit: removes the instance file
    except (ImportError, ValueError, OSError):
        pass
    instance = folder / ('instance-' + page + '.json')
    with server:
        server.timeout = 2
        state['host'] = '127.0.0.1:%d' % server.server_port
        url = 'http://%s/%s' % (state['host'], page) + ('#hmp-open=' + token if media else '')
        if not capture and not opts['port']:
            try:
                folder.mkdir(parents=True, exist_ok=True)
                fd = os.open(str(instance), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, 'w') as f:
                    json.dump({'port': server.server_port, 'control': state['control'], 'page': page, 'pid': os.getpid()}, f)
            except OSError:
                instance = None
        else:
            instance = None
        child = None
        try:
            if opts['no_browser']:
                print(url, flush=True)
            else:
                child = open_window(browser, url, capture, state)
                if child is False:
                    fail('HMP could not open a browser. Install Chromium, Chrome or Edge, or open this address yourself:\n' + url)
            last_tick = time.monotonic()
            while True:
                server.handle_request()
                now = time.monotonic()
                if now - last_tick > 30:  # this computer was asleep: do not count that time as idle
                    state['last_request'] = now
                last_tick = now
                # The page pings every 15 s. After the browser process has exited the window is (nearly) surely closed.
                limit = 150 if child is not None and child.poll() is not None else opts['idle']
                if now - state['last_request'] > limit:
                    break
        except KeyboardInterrupt:
            pass
        finally:
            if instance:
                try:
                    if json.loads(instance.read_text()).get('pid') == os.getpid():
                        instance.unlink()
                except (OSError, ValueError):
                    pass


if __name__ == '__main__':
    main()
