// SPDX-License-Identifier: MIT OR Beerware
// Test: MCP tools read password-protected files from a password REFERENCE (passwordFile / passwordEnv), and the password never appears in
// any JSON-RPC line, tool result or log. Generated fixtures (docx, odt, pdf) + the user's private samples 123.hwpx / 123.hwp (password 11111,
// text "123") from ~/Downloads (never copied into the repo; those cases print SKIP when absent).   Run: node test-mcp-password.cjs
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process'), { pathToFileURL } = require('url');
const ROOT = __dirname, hmp = require('./mcp.js');
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-mcp-pw-')); let fails = 0, n = 0;
  const ok = (name, c, info) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!c) fails++; };
  const P = (f) => path.join(dir, f), PW = 'Zq9-sentinel-pw', BAD = 'not-the-one-77';
  hmp.setRoots([dir, path.join(os.homedir(), 'Downloads')]);
  const before = fs.readdirSync(os.tmpdir()).filter(x => x.startsWith('hmp-unlock-')).length;
  try {
    const zb = await imp('visual-viewers/office-region/zip-build.mjs'), { encryptOoxml } = await imp('visual-viewers/password/ooxml-write.mjs'), { encryptOdf } = await imp('visual-viewers/password/odf.mjs'), { encryptPdf } = await imp('visual-viewers/password/pdf-encrypt.mjs');
    const mkzip = async (files) => zb.zipBlob(await Promise.all(Object.entries(files).map(async ([name, s]) => { const u = new TextEncoder().encode(s); return { name, data: new Blob([u]), method: 0, usize: u.length, checksum: zb.crc32(u) }; })), 2 ** 32 - 1);
    const save = async (name, blob) => fs.writeFileSync(P(name), Buffer.from(await blob.arrayBuffer()));
    await save('e.docx', await encryptOoxml(await mkzip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Secret docx text</w:t></w:r></w:p></w:body></w:document>', '[Content_Types].xml': '<x/>' }), PW, { spin: 1000 }));
    await save('e.odt', await encryptOdf(await mkzip({ mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': '<office:document-content><office:body><office:text><text:p>Secret odt text</text:p></office:text></office:body></office:document-content>', 'META-INF/manifest.xml': '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>' }), PW));
    const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 12 Tf 10 50 Td (Hello PDF) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n';
    try { await save('e.pdf', await encryptPdf(new Blob([pdf]), PW)); } catch (e) { console.log('SKIP pdf fixture (' + e.message + ')'); }
    const cases = [['e.docx', 'Secret docx text'], ['e.odt', 'Secret odt text'], ['e.pdf', 'Hello PDF']].filter(c => fs.existsSync(P(c[0])));
    const dl = (f) => path.join(os.homedir(), 'Downloads', f);
    for (const f of ['123.hwpx', '123.hwp']) if (fs.existsSync(dl(f))) cases.push([dl(f), '123', '11111']); else console.log('SKIP ' + f + ' (sample not in ~/Downloads)');
    const pwf = P('pw.txt'), badf = P('bad.txt'); let seen = '';
    // ---- direct module API
    for (const [f, needle, pw] of cases) {
      const file = path.isAbsolute(f) ? f : P(f), pass = pw || PW, nm = path.basename(file);
      fs.writeFileSync(pwf, pass + '\n'); fs.writeFileSync(badf, BAD);
      let r = await hmp.text({ file }); seen += JSON.stringify(r);
      ok(nm + ': no password -> clear non-sensitive error', r.ok === false && /password-protected; pass passwordFile or passwordEnv/.test(r.error) && !r.text);
      r = await hmp.text({ file, passwordFile: pwf }); seen += JSON.stringify(r);
      ok(nm + ': passwordFile (trailing newline trimmed) reads the text', r.ok && r.text.includes(needle) && r.file === file, JSON.stringify(r.text || r.error).slice(0, 60));
      r = await hmp.text({ file, passwordFile: badf }); seen += JSON.stringify(r);
      ok(nm + ': wrong password -> generic error, no echo', r.ok === false && /incorrect or missing/.test(r.error) && !JSON.stringify(r).includes(BAD));
      process.env.HMP_TEST_PW = pass; r = await hmp.text({ file, passwordEnv: 'HMP_TEST_PW' }); delete process.env.HMP_TEST_PW; seen += JSON.stringify(r);
      ok(nm + ': passwordEnv works', r.ok && r.text.includes(needle));
      r = await hmp.info({ file }); ok(nm + ': info without password still answers and flags encrypted', r.ok && r.encrypted === true);
    }
    let r = await hmp.text({ file: cases.length ? (path.isAbsolute(cases[0][0]) ? cases[0][0] : P(cases[0][0])) : P('x'), passwordFile: '/etc/hostname' });
    ok('passwordFile outside the allowed folders refused', r.ok === false && /outside the allowed/.test(r.error));
    r = await hmp.text({ file: P('pw.txt'), passwordEnv: 'HMP_NOPE_NOT_SET' }); ok('unset passwordEnv -> error naming only the variable', r.ok === false && /HMP_NOPE_NOT_SET/.test(r.error));
    r = await hmp.text({ file: P('pw.txt'), passwordFile: pwf, passwordEnv: 'X' }); ok('both references -> error', r.ok === false);
    ok('no plain "password" parameter exists in any tool schema', hmp.TOOLS.every(t => !('password' in t.inputSchema.properties)));
    ok('passwordFile/passwordEnv offered by text, info and the score tools only', hmp.TOOLS.filter(t => t.inputSchema.properties.passwordFile).map(t => t.name).sort().join() === 'info,score-chords,score-convert,score-edit,score-summary,text');
    ok('no decrypted temp folder is left behind', fs.readdirSync(os.tmpdir()).filter(x => x.startsWith('hmp-unlock-')).length === before);
    // ---- over the real MCP protocol: capture every byte in both directions
    if (cases.length) {
      const [f, needle, pw] = cases[cases.length - 1], file = path.isAbsolute(f) ? f : P(f), pass = pw || PW; fs.writeFileSync(pwf, pass);
      const child = spawn(process.execPath, [path.join(ROOT, 'mcp-server.js')], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HMP_MCP_ROOTS: dir + path.delimiter + path.join(os.homedir(), 'Downloads') } });
      let out = '', err = '', sent = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
      const send = (o) => { const s = JSON.stringify(o) + '\n'; sent += s; child.stdin.write(s); };
      send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
      send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'text', arguments: { file, passwordFile: pwf } } });
      send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'text', arguments: { file, passwordFile: badf } } });
      send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'text', arguments: { file, password: 'x' } } });
      send({ jsonrpc: '2.0', id: 5, method: 'tools/list' });
      await new Promise(res => { const t = setInterval(() => { if (out.split('\n').filter(Boolean).length >= 5) { clearInterval(t); res(); } }, 100); setTimeout(() => { clearInterval(t); res(); }, 60000); });
      child.stdin.end(); await new Promise(res => { child.on('exit', res); setTimeout(() => { child.kill(); res(); }, 3000); });
      const msgs = out.split('\n').filter(Boolean).map(l => JSON.parse(l)), by = (i) => msgs.find(m => m.id === i);
      ok('protocol: text with passwordFile returns the document text', by(2) && by(2).result && !by(2).result.isError && by(2).result.structuredContent.text.includes(needle));
      ok('protocol: wrong password -> isError with the generic message', by(3) && by(3).result.isError && /incorrect or missing/.test(by(3).result.structuredContent.error));
      ok('protocol: a plain "password" argument is rejected as unknown', by(4) && by(4).error && by(4).error.code === -32602);
      ok('the password never appears in the requests, responses or stderr log', !sent.includes(pass) && !out.includes(pass) && !err.includes(pass) && !seen.includes(pass), 'sent ' + sent.length + 'B, received ' + out.length + 'B, log ' + err.length + 'B');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); hmp.setRoots(null); }
  console.log(fails ? 'MCP PASSWORD TEST: ' + fails + ' of ' + n + ' FAILED' : 'MCP PASSWORD TEST: ALL ' + n + ' PASSED');
  return fails ? 1 : 0;
}
module.exports = { run };
if (require.main === module) run().then(c => { process.exitCode = c; });
