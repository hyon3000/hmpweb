// SPDX-License-Identifier: MIT OR Beerware
// Password-protected files for the headless tools (mcp.js). The password NEVER travels through the tool arguments: the caller passes a
// REFERENCE (`passwordFile` = path of a local file holding it, inside the allowed folders; or `passwordEnv` = NAME of an environment
// variable), the server reads it here, uses it once, and zeroes the buffer. No plain `password` argument exists.
// All crypto is done by the app's own modules (visual-viewers/password/*.mjs, the same ones the browser gate uses); this file only
// finds out what protection a file has (mirrors detect()/tryPassword() of visual-viewers/password/gate.mjs, minus the dialog) and
// hands the tools a decrypted copy. PDFs are decrypted by pdf.js itself (the password goes to pdf.js through an AsyncLocalStorage context).
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();            // { pdfPassword } for the duration of one tool call
const MSG_NEEDED = 'This file is password-protected; pass passwordFile or passwordEnv.';
const MSG_WRONG = 'The password is incorrect or missing (passwordFile / passwordEnv).';
const GATED = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm doc dot xls xlt ppt pps pot odt ott ods ots odp otp hwp hwpx cbz zip rar 7z cbr cb7 mxl mscz'.split(' '));
const OOX = new Set('docx docm dotx dotm xlsx xlsm xltx xltm pptx pptm ppsx ppsm potx potm'.split(' ')), LEG = new Set(['doc', 'dot', 'xls', 'xlt']), PPT = new Set(['ppt', 'pps', 'pot']), ODFX = new Set('odt ott ods ots odp otp hwpx'.split(' '));
const SIZE_LIMIT = 1 << 30;
const PW_PROPS = {
  passwordFile: { type: 'string', description: 'Optional. Absolute path of a local file (inside the allowed folders) whose content is the password of a password-protected file. The password itself is never sent through the protocol: write it to a temp file, pass the path here, delete the file afterwards.' },
  passwordEnv: { type: 'string', description: 'Optional. NAME (not value) of an environment variable of the server process that holds the password of a password-protected file.' }
};

class PwFail extends Error { constructor(m, hint) { super(m); this.hint = hint || ''; } }

// ---- reading the password reference. Returns a Buffer (caller must zero it) or null when no reference was given.
function readReference(args, ctx) {
  const f = args.passwordFile, e = args.passwordEnv;
  if (f === undefined && e === undefined) return null;
  if (f !== undefined && e !== undefined) throw new PwFail('Pass only one of passwordFile and passwordEnv.');
  if (f !== undefined) {
    if (typeof f !== 'string' || !f) throw new PwFail('passwordFile must be a path.');
    const abs = path.resolve(f);
    if (!ctx.insideRoots(abs)) throw new PwFail('The password file is outside the allowed folders: ' + abs, 'Put it inside one of the allowed folders (HMP_MCP_ROOTS) and delete it afterwards.');
    let fd, buf;
    try {
      fd = fs.openSync(abs, 'r'); const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > 4096) throw new Error('bad');
      buf = Buffer.alloc(st.size); fs.readSync(fd, buf, 0, st.size, 0);
    } catch { throw new PwFail('The password file could not be read (it must be a small regular file).', abs); }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ } }
    let n = buf.length; while (n > 0 && (buf[n - 1] === 10 || buf[n - 1] === 13)) n--;   // trailing newline only
    const out = Buffer.from(buf.subarray(0, n)); buf.fill(0);
    return out;
  }
  if (typeof e !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(e)) throw new PwFail('passwordEnv must be the name of an environment variable.');
  const v = process.env[e];
  if (v === undefined) throw new PwFail('The environment variable ' + e + ' is not set in the server process.');
  return Buffer.from(v, 'utf8');
}

// ---- what protection (if any) does this file have? -> {kind, m, c} | null
async function detect(ctx, file, ext) {
  const h = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const cfb = h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0, zip = h[0] === 0x50 && h[1] === 0x4b;
  const P = (n) => ctx.repoModule('visual-viewers/password/' + n);
  if (cfb && OOX.has(ext)) { const m = await P('ooxml.mjs'), c = await m.inspectOoxml(file); if (c) return { kind: 'ooxml', m, c }; }
  if (cfb && LEG.has(ext)) { const m = await P('legacy.mjs'), c = await m.inspectLegacy(file); if (c) return { kind: 'legacy', m, c }; }
  if (cfb && PPT.has(ext)) { const m = await P('ppt.mjs'), c = await m.inspectPpt(file); if (c) return { kind: 'ppt', m, c }; }
  if (zip && ODFX.has(ext)) { const m = await P('odf.mjs'), c = await m.inspectOdf(file); if (c) return c.distribution ? { kind: 'hwpxdist', c } : { kind: 'odf', m, c }; }
  if (cfb && ext === 'hwp') { const m = await P('hwp-dist.mjs'), c = await m.inspectHwpDist(file); if (c && c.kind === 'dist') return { kind: 'hwpdist', m, c }; if (c && c.kind === 'password') return { kind: 'hwppw', m: await P('hwp-pw.mjs'), c }; }
  if ((h[0] === 0x52 && h[1] === 0x61) || (h[0] === 0x37 && h[1] === 0x7a)) { const m = await P('archive.mjs'), c = await m.inspectArchive(file); if (c) return { kind: 'archive', m, c }; }
  if (zip && (ext === 'cbz' || ext === 'zip' || ext === 'mxl' || ext === 'mscz')) { const m = await P('zip.mjs'), c = await m.inspectZip(file); if (c) return { kind: 'zip', m, c }; }
  return null;
}
// -> decrypted Blob, or null when the password is wrong. `pw` is a string that lives only inside this call.
async function tryPassword(ctx, d, file, pw) {
  if (d.kind === 'hwppw') { const k = await d.m.unlockHwpPw(d.c, pw); return k ? d.m.decryptHwpPw(file, d.c, k, {}) : null; }
  if (d.kind === 'ooxml') { const key = await d.m.deriveKey(d.c.info, pw); return key ? d.m.decryptPackage(file, d.c, key, {}) : null; }
  if (d.kind === 'legacy') { const u = await d.m.unlockLegacy(d.c, pw); return u ? d.m.decryptLegacy(file, d.c, u, {}) : null; }
  if (d.kind === 'ppt') { const l = await ctx.repoModule('visual-viewers/password/legacy.mjs'), u = await l.unlockLegacy(d.c, pw); return u ? d.m.decryptPpt(file, d.c, u, {}) : null; }
  if (d.kind === 'archive') { const u = await d.m.unlockArchive(file, d.c, pw); return u ? d.m.decryptArchive(file, d.c, u, {}) : null; }
  if (d.kind === 'odf') { const u = await d.m.unlockOdf(file, d.c, pw); return u ? d.m.decryptOdf(file, d.c, u, {}) : null; }
  const u = await d.m.unlockZip(file, d.c, pw); return u ? d.m.decryptZip(file, d.c, u, {}) : null;
}
const KNOWN = { corrupt: 'This protected file looks damaged or incomplete, so it cannot be opened.', unsupported: 'This file uses a kind of password protection that is not supported.', 'unsupported-pack': 'This protected archive uses a packing method that cannot be opened here.', 'too-big-unpacked': 'This protected archive is too large to unlock once unpacked (limit 512 MB).' };

// Is this file protected, and (if a reference was given and it fits) what are the plain bytes?
// -> { protectedBy: kind|null, plain: Buffer|null }   Throws PwFail for: needed/wrong password, unsupported protection.
async function unlock(ctx, abs, size, args) {
  const ext = path.extname(abs).slice(1).toLowerCase();
  if (!GATED.has(ext) || typeof fs.openAsBlob !== 'function') return { protectedBy: null, plain: null };
  const file = await fs.openAsBlob(abs);
  let d; try { d = await detect(ctx, file, ext); } catch (e) { d = e && e.code ? { error: e.code } : null; }
  if (!d) return { protectedBy: null, plain: null };
  if (d.kind === 'hwpdist') {                              // distribution document: readable without any password (the password only lifts the edit lock)
    const blob = await d.m.decryptHwpDist(file, d.c, {});
    return { protectedBy: 'hwp-distribution', plain: Buffer.from(await blob.arrayBuffer()) };
  }
  if (d.kind === 'hwpxdist') throw new PwFail('This is a Hancom distribution HWPX; its key is kept by Hancom Office, so it cannot be read here.');
  if (d.error) throw new PwFail(KNOWN[d.error] || KNOWN.corrupt);
  if (size > SIZE_LIMIT) throw new PwFail('This protected file is too large to unlock (limit 1 GB).');
  return { protectedBy: d.kind, d, file };
}
async function decryptWith(ctx, u, ref) {
  if (!ref) throw new PwFail(MSG_NEEDED, 'Write the password to a temp file inside an allowed folder and pass its path as passwordFile, or put it in an environment variable and pass passwordEnv.');
  let pw = ref.toString('utf8'), blob;
  try { blob = await tryPassword(ctx, u.d, u.file, pw); }
  catch (e) { if (e && e.code && KNOWN[e.code]) throw new PwFail(KNOWN[e.code]); throw new PwFail('This protected file could not be opened.'); }
  finally { pw = null; ref.fill(0); }
  if (!blob) throw new PwFail(MSG_WRONG);
  return Buffer.from(await blob.arrayBuffer());
}

// ---- the tools' entry: run fn(abs, size) on a readable copy. Protected files are decrypted to a private temp file (0700 dir, 0600 file,
//      deleted afterwards); the original is never changed. Everything the caller sees is rewritten from the temp path to the original path.
async function withUnlocked(ctx, abs, size, args, run) {
  let ref = null, tmpDir = null;
  try {
    ref = readReference(args, ctx);
    let target = abs, tsize = size;
    if (path.extname(abs).toLowerCase() === '.pdf' || isPdfHead(abs)) {
      return await als.run({ pdfPassword: ref }, () => run(abs, size));   // pdf.js verifies the password itself
    }
    const u = await unlock(ctx, abs, size, args);
    if (u.protectedBy && !u.plain) u.plain = await decryptWith(ctx, u, (r => { ref = null; return r; })(ref));
    if (u.plain) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmp-unlock-'));
      target = path.join(tmpDir, path.basename(abs)); tsize = u.plain.length;
      fs.writeFileSync(target, u.plain, { mode: 0o600 }); u.plain = null;
      ctx.allow(tmpDir);
    }
    const res = await run(target, tsize);
    return target === abs ? res : rewrite(res, target, abs, tmpDir);
  } catch (e) {
    if (e instanceof PwFail) return { ok: false, error: e.message, hint: e.hint, passwordRequired: e.message === MSG_NEEDED || e.message === MSG_WRONG };
    if (tmpDir && e && e.message) e.message = e.message.split(tmpDir).join('(decrypted copy)');
    throw e;
  } finally {
    if (ref) ref.fill(0);
    if (tmpDir) { ctx.disallow(tmpDir); fs.rmSync(tmpDir, { recursive: true, force: true }); }
  }
}
function isPdfHead(abs) { try { const fd = fs.openSync(abs, 'r'); try { const b = Buffer.alloc(5); fs.readSync(fd, b, 0, 5, 0); return b.toString('latin1') === '%PDF-'; } finally { fs.closeSync(fd); } } catch { return false; } }
function rewrite(res, from, to, dir) {
  const s = JSON.stringify(res).split(JSON.stringify(from).slice(1, -1)).join(JSON.stringify(to).slice(1, -1)).split(JSON.stringify(dir).slice(1, -1)).join('(decrypted copy)');
  return JSON.parse(s);
}
// pdf.js password for the current tool call (consumed by mcp.js pdfOpen)
const pdfPassword = () => { const s = als.getStore(); return s && s.pdfPassword ? s.pdfPassword : null; };

module.exports = { PW_PROPS, withUnlocked, pdfPassword, PwFail, MSG_NEEDED, MSG_WRONG };
