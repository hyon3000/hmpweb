// Dev test server: node browser-server.mjs <root> <outdir> ; serves files, /sample?f=, /font?f=, collects /result and /log.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const [root, outdir] = process.argv.slice(2); const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html', '.wasm': 'application/wasm' };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/sample' || u.pathname === '/font') { try { res.end(fs.readFileSync(u.searchParams.get('f'))); } catch { res.statusCode = 404; res.end(); } return; }
  if (req.method === 'POST') { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { const b = Buffer.concat(c); if (u.pathname === '/result') fs.writeFileSync(path.join(outdir, u.searchParams.get('name')), b); else { fs.writeFileSync(path.join(outdir, 'log.json'), b); console.log(b.toString()); setTimeout(() => process.exit(0), 200); } res.end('ok'); }); return; }
  const f = path.join(root, decodeURIComponent(u.pathname)); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; res.end(); return; }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
});
srv.listen(18765, '127.0.0.1');
