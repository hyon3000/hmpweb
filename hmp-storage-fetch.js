/* HMP hosted-storage fetch (hmp-storage-fetch.js).
 * ONE small, DOM-free helper that reads the companion files of the public repo hyon3000/hmpweb_storage.
 * Plain classic script, so every kind of caller can load it:
 *   page / classic script   a <script> tag with this file name and its ?v tag
 *   module / module worker  a side-effect import of this file (with its ?v tag), then use globalThis.hmpStorage
 *   classic worker / SW     importScripts('.../hmp-storage-fetch.js');
 *   node (tests)            require('./hmp-storage-fetch.js')
 * API (globalThis.hmpStorage):
 *   storageSources(path, {bytes})  -> ordered list of URLs for the same file
 *       raw.githubusercontent.com, then jsDelivr (only files up to its 20 MB limit);
 *       Git LFS files (raw serves a 134-byte pointer text for them) come from media.githubusercontent.com only.
 *   fetchStorage(path, {signal, bytes, sha256, init, fetch, sleep})  -> Promise<Response> (streaming body)
 *       tries the sources in order; 429 / 5xx / network errors are retried with backoff (Retry-After honoured, at most
 *       RETRY_CAP_MS of waiting per source), then the next source is tried. An LFS pointer text or a wrong size
 *       (when `bytes` is known) counts as a failure. 404 and other 4xx are not retried. Aborts at once on `signal`.
 *       When every source fails it returns the last non-ok Response (callers keep checking r.ok) or throws the last network error.
 *   isLfsPath(path), storagePathOf(urlOrPath)  -> helpers; constants RAW_BASE, MEDIA_BASE, JSDELIVR_BASE, JSDELIVR_MAX_BYTES.
 * Only public URLs of our own repo are requested; nothing about the user is sent.
 */
(function (g) {
  'use strict';
  const REPO = 'hyon3000/hmpweb_storage';
  const RAW_BASE = 'https://raw.githubusercontent.com/' + REPO + '/main/';
  const MEDIA_BASE = 'https://media.githubusercontent.com/media/' + REPO + '/main/';
  const JSDELIVR_BASE = 'https://cdn.jsdelivr.net/gh/' + REPO + '@main/';
  // jsDelivr answers 403 "File size exceeded the configured limit of 20 MB" above this (19.3 MB served, 22 MB refused).
  const JSDELIVR_MAX_BYTES = 20 * 1000 * 1000;
  const RETRY_CAP_MS = 8000, MAX_TRIES = 4, BASE_DELAY_MS = 400;
  const LFS_RE = /^onnx-community\/.*\.onnx$/; // .gitattributes of the storage repo: onnx-community/**/onnx/*.onnx are LFS objects
  // Only these are compared with Content-Length: a CDN may compress text/wasm (content-length is then the compressed size,
  // and cross-origin pages cannot always see Content-Encoding), so a size check on them would reject good answers.
  const SIZE_CHECK_RE = /\.(onnx|bin|gz|data|sf2|sf3|ort|zip|mid|ttf|otf|woff2?)$/i;

  const isLfsPath = p => LFS_RE.test(String(p));
  function storagePathOf(u) {
    u = String(u);
    for (const b of [RAW_BASE, MEDIA_BASE, JSDELIVR_BASE]) if (u.startsWith(b)) return u.slice(b.length);
    return u.replace(/^\.\//, '');
  }
  function storageSources(path, { bytes } = {}) {
    const p = storagePathOf(path);
    if (isLfsPath(p)) return [MEDIA_BASE + p];
    const out = [RAW_BASE + p];
    if (!(bytes > JSDELIVR_MAX_BYTES)) out.push(JSDELIVR_BASE + p);
    return out;
  }

  // A source that just answered 429 / 5xx / network error is tried last for a while, so a rate-limited host does not cost every file a retry round.
  const DOWN_MS = 30000, down = new Map();
  const hostOf = u => u.slice(0, u.indexOf('/', 8));
  const markDown = u => down.set(hostOf(u), Date.now() + DOWN_MS);
  const isDown = u => (down.get(hostOf(u)) || 0) > Date.now();
  const ordered = list => list.filter(u => !isDown(u)).concat(list.filter(isDown));
  const resetHealth = () => down.clear();

  const abortError = () => { try { return new DOMException('Aborted', 'AbortError'); } catch { const e = new Error('Aborted'); e.name = 'AbortError'; return e; } };
  const isAbort = e => !!e && e.name === 'AbortError';
  const defaultSleep = (ms, signal) => new Promise((res, rej) => {
    if (signal && signal.aborted) return rej(abortError());
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', on); res(); }, ms);
    const on = () => { clearTimeout(t); rej(abortError()); };
    if (signal) signal.addEventListener('abort', on, { once: true });
  });
  function retryAfterMs(r) {
    const v = r.headers && r.headers.get && r.headers.get('retry-after');
    if (!v) return null;
    if (/^\s*\d+(\.\d+)?\s*$/.test(v)) return Math.round(parseFloat(v) * 1000);
    const t = Date.parse(v);
    return isNaN(t) ? null : Math.max(0, t - Date.now());
  }
  const retryable = s => s === 429 || s === 408 || s >= 500;
  async function badBody(r, path, bytes) {
    if (r.status === 206) return false; // ranged read: size and pointer checks do not apply
    const cl = r.headers.get('content-length'), n = cl === null || cl === '' ? NaN : Number(cl);
    if (!isNaN(n) && n <= 300 && !(bytes != null && bytes <= 300)) {
      try { if (/^version https:\/\/git-lfs/.test(await r.clone().text())) return true; } catch { /* unreadable: judged by size below */ }
    }
    if (bytes != null && bytes > 0 && !isNaN(n) && SIZE_CHECK_RE.test(path) && !r.headers.get('content-encoding') && n !== bytes) return true;
    return false;
  }
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

  async function fetchStorage(path, opts = {}) {
    const { signal, bytes, sha256 } = opts;
    const doFetch = opts.fetch || ((u, i) => g.fetch(u, i)), sleep = opts.sleep || defaultSleep, p = storagePathOf(path);
    const init = Object.assign({}, opts.init || {}); if (signal) init.signal = signal;
    let lastResp = null, lastErr = null;
    for (const url of ordered(storageSources(p, { bytes }))) {
      let waited = 0;
      for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
        if (signal && signal.aborted) throw abortError();
        let r = null, wait = null;
        try { r = await doFetch(url, init); } catch (e) { if (isAbort(e) || (signal && signal.aborted)) throw isAbort(e) ? e : abortError(); lastErr = e; markDown(url); wait = BASE_DELAY_MS * 2 ** attempt; }
        if (r) {
          if (r.ok) {
            if (!(await badBody(r, p, bytes))) {
              if (sha256 && g.crypto && g.crypto.subtle) {
                const buf = await r.arrayBuffer();
                if (hex(await g.crypto.subtle.digest('SHA-256', buf)) === sha256) return new Response(buf, { status: 200, headers: r.headers });
                lastErr = new Error('checksum mismatch'); break;
              }
              return r;
            }
            if (r.body) r.body.cancel().catch(() => {});
            lastErr = new Error('unexpected content from ' + url); break; // pointer text / wrong size: another source
          }
          lastResp = r;
          if (retryable(r.status)) markDown(url);
          if (!retryable(r.status)) { if (r.body) r.body.cancel().catch(() => {}); break; }
          const ra = retryAfterMs(r);
          wait = ra != null ? ra : BASE_DELAY_MS * 2 ** attempt;
          if (r.body) r.body.cancel().catch(() => {});
          if (ra != null && ra > RETRY_CAP_MS - waited) break; // asked to wait longer than we may: next source
        }
        if (attempt === MAX_TRIES - 1 || waited + wait > RETRY_CAP_MS) break;
        waited += wait;
        await sleep(wait, signal);
      }
    }
    if (lastResp) return lastResp;
    throw lastErr || new TypeError('Storage unreachable');
  }

  // Synchronous variant for the one caller that cannot be async (the TeX engine reads files with a synchronous XMLHttpRequest
  // inside its worker). Same sources and rules; waits with Atomics.wait (workers only) and gives up on a source after 2 tries.
  function fetchStorageSync(path, { responseType = 'arraybuffer', bytes } = {}) {
    const p = storagePathOf(path);
    let status = 0;
    for (const url of ordered(storageSources(p, { bytes }))) {
      for (let attempt = 0; attempt < 2; attempt++) {
        let x = null, wait = 500;
        try {
          x = new XMLHttpRequest(); x.open('GET', url, false); x.responseType = responseType; x.send();
        } catch { x = null; }
        if (x && x.status === 200) {
          const len = responseType === 'arraybuffer' ? x.response.byteLength : (x.responseText || '').length;
          let lfs = false;
          if (len <= 300 && !(bytes != null && bytes <= 300)) {
            const t = responseType === 'arraybuffer' ? new TextDecoder().decode(x.response) : x.responseText;
            lfs = /^version https:\/\/git-lfs/.test(t);
          }
          if (!lfs && !(bytes != null && bytes > 0 && SIZE_CHECK_RE.test(p) && len !== bytes)) return { status: 200, response: x.response, responseText: responseType === 'text' ? x.responseText : '', url };
          break;
        }
        if (x) status = x.status;
        if (x && !retryable(x.status)) break;
        markDown(url);
        if (attempt === 0) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait); } catch { /* no SharedArrayBuffer: retry at once */ } }
      }
    }
    return { status: status || 0, response: null, responseText: '' };
  }

  const api = { fetchStorageSync, resetHealth, storageSources, fetchStorage, isLfsPath, storagePathOf, RAW_BASE, MEDIA_BASE, JSDELIVR_BASE, JSDELIVR_MAX_BYTES, RETRY_CAP_MS };
  g.hmpStorage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
