'use strict';
// HMP native shell (Electron): the same web code, in a real window, on Windows / Linux / macOS.
// - serves the HMP folder on 127.0.0.1 (same cross-origin-isolation headers as hmp-launcher.py, plus byte ranges)
// - local files are read by path (no file-picker prompts); dialogs may become their own OS windows (see shim.js)
const { app, BrowserWindow, Menu, shell, ipcMain, session, desktopCapturer, dialog } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const findRoot = () => {
  if (process.env.HMP_ROOT) return process.env.HMP_ROOT;
  if (!app.isPackaged) return path.join(__dirname, '..');
  const up = start => { let d = start; for (let i = 0; i < 4; i++, d = path.dirname(d)) if (fs.existsSync(path.join(d, 'index.html'))) return d; return ''; };
  if (process.env.APPIMAGE) { const r = up(path.dirname(process.env.APPIMAGE)); if (r) return r; }   // AppImage: the program runs from a temporary mount, so look next to the .AppImage file
  const r0 = up(path.dirname(process.execPath)); if (r0) return r0;
  if (process.platform === 'linux') for (const c of ['/opt/HMP', '/usr/share/hmp', path.join(require('os').homedir(), 'HMP'), path.join(require('os').homedir(), 'hmpweb')]) if (fs.existsSync(path.join(c, 'index.html'))) return c;
  let d = path.dirname(process.execPath);           // HMP folder = the nearest folder up from the program that holds index.html
  for (let i = 0; i < 4; i++, d = path.dirname(d)) if (fs.existsSync(path.join(d, 'index.html'))) return d;
  return path.dirname(process.execPath);
};
// An AppImage cannot use the kernel sandbox helper (not setuid inside the image); the shell only loads its own local server.
if (process.platform === 'linux' && process.env.APPIMAGE) app.commandLine.appendSwitch('no-sandbox');
const ROOT = (() => { const r = path.resolve(findRoot()); try { return fs.realpathSync(r); } catch { return r; } })();
const PAGE = process.env.HMP_PAGE || 'index.html';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.onnx': 'application/octet-stream', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.sf2': 'application/octet-stream' };
const HIDDEN = new Set(['.git', 'node_modules', 'native', 'dist']);
const tokens = new Map();               // token -> absolute path of a local file the user opened
let server, port = 0, host = '';
const windows = new Set();

function mimeOf(p) { return MIME[path.extname(p).toLowerCase()] || 'application/octet-stream'; }

// Same as hmp-launcher.py: these two scripts must reach the page with LF line ends (a CRLF checkout breaks them).
const needsLF = route => route === '/ffmpeg/ffmpeg-core.js' || (route.startsWith('/ort/') && route.endsWith('.mjs'));
// True when `file` (already a real path) is `base` or lies inside it.
const insideOf = (base, file) => { const r = path.relative(base, file); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

function sendFile(req, res, file, extra = {}) {
  let st; try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end(); }
  if (!st.isFile()) { res.writeHead(404); return res.end(); }
  const headers = {
    'Content-Type': extra.type || mimeOf(file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff', ...(extra.headers || {})
  };
  if (extra.lf) {                                    // small script, sent whole with CRLF -> LF (no byte ranges, like the launcher)
    let data; try { data = Buffer.from(fs.readFileSync(file, 'latin1').replace(/\r\n/g, '\n'), 'latin1'); } catch { res.writeHead(404); return res.end(); }
    headers['Accept-Ranges'] = 'none'; headers['Content-Length'] = data.length;
    res.writeHead(200, headers);
    return res.end(req.method === 'HEAD' ? undefined : data);
  }
  let start = 0, end = st.size - 1, code = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); } else { start = Math.max(0, st.size - +m[2]); }
    if (start > end || start >= st.size) { res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + st.size }); return res.end(); }
    code = 206; headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(code, headers);
  if (req.method === 'HEAD' || st.size === 0) return res.end();
  const rs = fs.createReadStream(file, { start, end });
  rs.on('error', () => res.destroy());
  res.on('close', () => rs.destroy());
  rs.pipe(res);
}

function startServer() {
  return new Promise(resolve => {
    server = http.createServer((req, res) => {
      if (req.headers.host !== host || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(400); return res.end(); }
      let route; try { route = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
      if (route.includes('\0') || route.includes('\\')) { res.writeHead(404); return res.end(); }
      if (route.startsWith('/__hmp_local/')) {
        const f = tokens.get(route.slice('/__hmp_local/'.length));
        return f ? sendFile(req, res, f, { headers: { 'Content-Disposition': 'attachment', 'Content-Security-Policy': 'sandbox' } }) : (res.writeHead(404), res.end());
      }
      const parts = route.split('/').filter(Boolean);
      if (parts.some(p => HIDDEN.has(p) || (p.startsWith('.') && p !== '.'))) { res.writeHead(404); return res.end(); }
      const asked = route === '/' ? path.join(ROOT, PAGE) : path.join(ROOT, ...parts);
      if (!insideOf(ROOT, asked)) { res.writeHead(404); return res.end(); }
      // Symlinks are followed (like hmp-launcher.py), but the real target must still lie inside the HMP folder.
      let file; try { file = fs.realpathSync(asked); } catch { res.writeHead(404); return res.end(); }
      if (!insideOf(ROOT, file)) { res.writeHead(404); return res.end(); }
      sendFile(req, res, file, { lf: needsLF(route) });
    });
    server.listen(0, '127.0.0.1', () => { port = server.address().port; host = '127.0.0.1:' + port; resolve(); });
  });
}

const pathsFromArgv = argv => argv.slice(app.isPackaged ? 1 : 2).filter(a => !a.startsWith('-') && fs.existsSync(a)).map(a => path.resolve(a));
let pendingInitial = pathsFromArgv(process.argv);

function createWindow(paths = []) {
  const win = new BrowserWindow({
    width: 1280, height: 800, backgroundColor: '#f0f0f0', autoHideMenuBar: true, show: false,
    icon: path.join(ROOT, 'assets', 'icons', process.platform === 'win32' ? 'HMP.ico' : 'hmp-128.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false, spellcheck: false }
  });
  win.once('ready-to-show', () => win.show());
  win.__hmpInitial = paths;
  windows.add(win); win.on('closed', () => windows.delete(win));
  // Dialog windows opened by the page (shim.js) are real, independent OS windows: they may leave the main window.
  win.webContents.setWindowOpenHandler(({ url, features }) => {
    const num = k => { const r = new RegExp(k + '=(\\d+)').exec(features || ''); return r ? +r[1] : undefined; };
    if (url === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: { width: num('width') || 520, height: num('height') || 420, useContentSize: true, autoHideMenuBar: true, minimizable: false, backgroundColor: '#f0f0f0', icon: undefined, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false } } };
    if (/^https?:|^mailto:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('http://' + host + '/')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.webContents.on('page-title-updated', (e, t) => { if (!t || t === 'HMP') return; });
  win.loadURL(`http://${host}/${PAGE}?hmpapp=1`);
  return win;
}

ipcMain.on('hmp:base', e => { e.returnValue = 'http://' + host; });
ipcMain.on('hmp:token', (e, p) => {
  let ok = false; try { ok = fs.statSync(p).isFile(); } catch {}
  if (!ok) { e.returnValue = ''; return; }
  let real = path.resolve(p); try { real = fs.realpathSync(real); } catch {}
  const t = crypto.randomBytes(16).toString('hex'); tokens.set(t, real); e.returnValue = t;
});
ipcMain.on('hmp:initial', e => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const list = (w && w.__hmpInitial) || []; if (w) w.__hmpInitial = []; e.returnValue = list;
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    const list = pathsFromArgv(argv);
    const w = [...windows].find(x => !x.isDestroyed());
    if (w) { if (w.isMinimized()) w.restore(); w.focus(); if (list.length) w.webContents.send('hmp:open', list); }
    else createWindow(list);
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    await startServer();
    const ses = session.defaultSession;
    // Camera, microphone, screen, MIDI, file access: allowed for the local page without a prompt (the app is the user's own program).
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(true));
    ses.setPermissionCheckHandler(() => true);
    ses.setDisplayMediaRequestHandler(async (_req, cb) => {
      try { const s = await desktopCapturer.getSources({ types: ['screen'] }); cb(s[0] ? { video: s[0], audio: process.platform === 'win32' ? 'loopback' : undefined } : {}); } catch { cb({}); }
    });
    createWindow(pendingInitial); pendingInitial = [];
    app.on('activate', () => { if (!windows.size) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
