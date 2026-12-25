// SPDX-License-Identifier: AGPL-3.0-or-later
// HMP glue for the SwiftLaTeX pdfTeX engine (swiftlatexpdftex.js / .wasm, AGPL-3.0). This file is part of the
// AGPL module in this folder, not of HMP's MIT code. It is plain JavaScript, so the file is its own source.
//
// Runs as a classic Worker next to swiftlatexpdftex.js. The engine normally downloads TeX Live files on demand from a
// remote server. Here the "server" is the static tree in ../texlive/ (pdftex/<kpathsea format number>/<name>, listed in
// manifest.json), so no network service is needed. Names that are not in the manifest answer "not found" without a request.
//
// Messages in : {t:'run', file:File|ArrayBuffer, name:'main.tex', passes:1..3, extra?:[{path, file:File|Blob}]}
// (extra = project files the document refers to; they are written next to main.tex in /work, so LaTeX finds them like on a disk)
// Messages out: {t:'ready'} | {t:'unavailable'} | {t:'progress', text} | {t:'done', ok:boolean, pdf?:ArrayBuffer, log:string, status:number}
'use strict';
console.log = console.error = () => {}; // the engine logs every fetched file and every failed build; HMP shows its own friendly note
const here = new URL(self.location.href);
// The adapter may pass the TeX Live base URL as ?tree= (hosted copy); default is the static tree next to this folder.
const TREE = new URL(here.searchParams.get('tree') || '../texlive/', here).href;
// Shared hosted-storage helper (retry + raw / jsDelivr fallback). Without it the glue reads the tree directly, as before.
try { importScripts(new URL('../../../../hmp-storage-fetch.js?v=aab2be74', here).href); } catch (_) {}
const STORAGE_TREE_PATH = self.hmpStorage && TREE.startsWith(self.hmpStorage.RAW_BASE) ? self.hmpStorage.storagePathOf(TREE) : null;
let fetchedBytes = 0;
const RealXHR = self.XMLHttpRequest;
const realPost = self.postMessage.bind(self);
let manifest = null, fileCounter = 0, engineReady = null, pending = null;

try {
  let x;
  if (STORAGE_TREE_PATH) { const r = self.hmpStorage.fetchStorageSync(STORAGE_TREE_PATH + 'manifest.json', { responseType: 'text' }); x = { status: r.status, responseText: r.responseText }; }
  else { x = new RealXHR(); x.open('GET', TREE + 'manifest.json', false); x.send(); }
  if (x.status !== 200) throw new Error('no manifest');
  manifest = new Set(JSON.parse(x.responseText));
  if (!manifest.has('10/swiftlatexpdftex.fmt')) throw new Error('no format');
} catch (e) { realPost({ t: 'unavailable' }); }

if (manifest) {
  // The engine asks for files with a synchronous XMLHttpRequest and reads the "fileid" response header.
  self.XMLHttpRequest = class TreeRequest {
    open(method, url) { this.url = String(url); this.timeout = 0; this.status = 0; this.response = null; }
    send() {
      const m = /pdftex\/(\d+)\/(.*)$/.exec(this.url);
      if (!m) { this.status = 301; return; }
      const name = decodeURIComponent(m[2]);
      if (!manifest.has(m[1] + '/' + name)) { this.status = 301; return; }
      const rel = 'pdftex/' + m[1] + '/' + encodeURIComponent(name);
      let x;
      if (STORAGE_TREE_PATH) { const r = self.hmpStorage.fetchStorageSync(STORAGE_TREE_PATH + rel); x = { status: r.status, response: r.response }; }
      else { x = new RealXHR(); x.open('GET', TREE + rel, false); x.responseType = 'arraybuffer'; x.send(); }
      if (x.status === 200) { this.status = 200; this.response = x.response; if (TREE.indexOf(here.origin) !== 0) { fetchedBytes += x.response.byteLength; realPost({ t: 'download', bytes: fetchedBytes }); } this.id = 'f' + (fileCounter++); } else this.status = 301;
    }
    getResponseHeader() { return this.id; }
  };
  // The engine reports through postMessage; keep its protocol private and use realPost for ours.
  self.postMessage = (m) => {
    if (m && m.cmd === 'compile' && pending) { const p = pending; pending = null; p(m); }
    else if (m && m.result === 'ok' && !m.cmd && engineReady) { engineReady(); engineReady = null; }
  };
  const ready = new Promise((r) => { engineReady = r; });
  importScripts('swiftlatexpdftex.js');
  self.texlive_endpoint = TREE;
  const engineOnMessage = self.onmessage;
  const compileOnce = () => new Promise((res) => { pending = res; engineOnMessage({ data: { cmd: 'compilelatex' } }); });
  const clip = (s) => String(s || '').slice(-65536);
  const AGAIN = /Rerun to get|may have changed|There were undefined (?:references|citations)|No file [^\n]*\.(?:aux|toc|out|lof|lot)\b/;
  self.onmessage = async ({ data: m }) => {
    if (!m || m.t !== 'run') return;
    try {
      await ready;
      realPost({ t: 'progress', text: 'Typesetting…' });
      const bytes = m.file instanceof ArrayBuffer ? new Uint8Array(m.file) : new Uint8Array(await m.file.arrayBuffer());
      const name = /^[A-Za-z0-9_.-]{1,60}$/.test(m.name) ? m.name : 'main.tex';
      FS.writeFile('/work/' + name, bytes);
      for (const x of Array.isArray(m.extra) ? m.extra : []) { // project files: path is relative to the folder of main.tex ('..' allowed)
        try {
          const parts = ['work']; for (const s of String(x.path).replace(/\\/g, '/').split('/')) { if (!s || s === '.') continue; if (s === '..') { if (!parts.length) throw 0; parts.pop(); } else parts.push(s); }
          if (!parts.length) continue;
          const abs = '/' + parts.join('/'), dir = abs.slice(0, abs.lastIndexOf('/'));
          FS.mkdirTree(dir); FS.writeFile(abs, new Uint8Array(await x.file.arrayBuffer()));
        } catch (e) { /* one unreadable file must not stop the build */ }
      }
      engineOnMessage({ data: { cmd: 'setmainfile', url: name } });
      let r = null, log = '';
      const passes = Math.max(1, Math.min(3, m.passes | 0 || 1));
      for (let i = 1; i <= passes; i++) {
        if (i > 1) realPost({ t: 'progress', text: 'Typesetting (pass ' + i + ')…' });
        r = await compileOnce();
        log = clip(r.log);
        if (r.result !== 'ok' || i === passes || !AGAIN.test(r.log || '')) break;
      }
      if (r.result === 'ok') {
        const buf = r.pdf;
        realPost({ t: 'done', ok: true, pdf: buf, log, status: r.status }, [buf]);
      } else realPost({ t: 'done', ok: false, log, status: r.status });
    } catch (e) { realPost({ t: 'done', ok: false, log: 'The TeX engine stopped unexpectedly.', status: -1 }); }
  };
  ready.then(() => realPost({ t: 'ready' }));
}
