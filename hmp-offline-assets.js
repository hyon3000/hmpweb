/* HMP offline asset layer (hmp-offline-assets.js).
 * Companion files (SoundFont, decoders, models, WASM) are read with hmpFetchAsset(path)
 * or hmpAssetBlobUrl(path). Lookup order:
 *   1. persistent store (IndexedDB, Blob parts; works with the network off)
 *   2. the file next to the page (same origin, or file:// where the browser allows it)
 *   3. the HMP folder the user chose (showDirectoryPicker, or a folder input where that API is missing)
 *   4. hosted storage URL (hmpweb_storage); on file:// copies the result is saved to the store
 *   5. a friendly dialog: choose the HMP folder or download, then try again
 * Big files are copied in 16 MiB Blob parts while streaming; nothing huge is held in one buffer.
 * MANIFEST rows: [path, bytes, sha256 or "", source, optional absolute URL (tests only)]
 *   source "s"  = in hmpweb_storage only
 *   source "l"  = in the git repo next to the page only
 *   source "sl" = in both
 * globalThis.HMP_OFFLINE_MANIFEST_OVERRIDE, when set to an array of rows, replaces MANIFEST (tests).
 */
(() => {
  'use strict';
  const DB_NAME = 'hmp-offline-assets', PART = 16 * 1024 * 1024, SHA_MAX = 64 * 1024 * 1024;
  const MANIFEST = [
    ["assets/chiaki/parts/004-00.bin",1477,"da4b39b25ad329ac771a3d5a43194e0e25a4b19780dec9fac417c599abed7eb8","sl"],
    ["assets/chiaki/parts/008-00.bin",52655844,"2c341b47e5314dbf8122dde24f9f1b23ab1e32e8dea0efe26e8aa13d20e4fe53","s"],
    ["assets/chiaki/parts/010-00.bin",148,"cfb2d18eba6797b3d1005d2b1fcfcd50bcee4109bd41fa8917950168647b10bf","sl"],
    ["assets/chiaki/parts/026-00.bin",71815,"214cffcd522f4d67d0a6e5afed8539d73f68b6340e89a23e859c5f88c6ef7af8","sl"],
    ["assets/chiaki/parts/030-00.bin",56191,"de8b089719edd1d1b6f6eb6cf8c82c0ade63629a38c7ac60f69c1cb5b41bc667","sl"],
    ["assets/chiaki/parts/044-00.bin",1472,"984c2fbe3b678f8607e0e3289d3331b7fd37b2f7d831bf6626e30c331c360e19","sl"],
    ["assets/chiaki/parts/045-00.bin",6150,"f9161f7a5a87e45de545b44ca3b19ded8dae0aa2a59f8a412b31dea7e4802765","sl"],
    ["assets/chiaki/parts/050-00.bin",7199,"23e5823512a0f888c3a4880aa7c17681930e7e56e334e49639717c2adbabadd0","sl"],
    ["assets/chiaki/parts/056-00.bin",1474,"deacb59cf5f2f25ff8e02f7ef2764de11ff8ee150b9734ed2346e5e3223a54c1","sl"],
    ["assets/chiaki/parts/062-00.bin",152,"1d7828e6e5868c10de662c1bb0e819c0d8b324680cc7e122ccf310ba3c3dacf3","sl"],
    ["assets/chiaki/parts/066-00.bin",4158,"8806c03408c3f472eec4e14bd9f13922b2ff6834180fd80406d9e5b9bc6e9fbf","sl"],
    ["assets/chiaki/parts/082-00.bin",83886080,"9d36fa2ac262fe15708c83c5c46433653e1f745b4acfe29d68fc1da71cb90210","s"],
    ["assets/chiaki/parts/082-01.bin",83886080,"60834a08aa1905f85a5fac0f970e1c0a61bc179e36992b5c8eb828b70dfd1240","s"],
    ["assets/chiaki/parts/082-02.bin",16259451,"4cc7986e62fbf2cf7ee023f51fc6377aada4951282c3dbd68ad484f9d18bd8ed","s"],
    ["assets/chiaki/parts/087-00.bin",435,"a1dd284305ae4b167cafac069c342282540e8ef81f856284e9299df72f1d89d0","sl"],
    ["assets/chiaki/parts/089-00.bin",1477,"e509ec820ea38ebed0bc64eb5b6d7dbf799af4bcba66bdf9df9fd4aefe7a8d76","sl"],
    ["assets/demucs/htdemucs_p00.onnx",28110,"dc981b294afd05180890334d7a1994bd01af049c828634f5e9589c996baf9342","sl"],
    ["assets/demucs/htdemucs_p01.onnx",16551977,"a3dbe16bfa14cc438bc9906e7949658794d4df8a23260815d4ebc7bbaa0e2cba","s"],
    ["assets/demucs/htdemucs_p02.onnx",293808,"2dd65ec05b6d1b3eba32394b7c39c3081d7086542373a5011e01a414b4f8504e","sl"],
    ["assets/demucs/htdemucs_p03.onnx",6207085,"e306ad650ef8f41c34f5c68b0f25fbc2d9944ebecc810dddfd00e96f9370bf82","sl"],
    ["assets/demucs/htdemucs_p04.onnx",21052,"b67b06ddbacdce6d25f3c2390018b1c3cac81124e85e99abeaab223b7a5ea4bd","sl"],
    ["assets/demucs/htdemucs_p05.onnx",36401,"72800f59b4897a8d4768ae89a60712c24c3b35528348b6d3298a53cceed1df2a","sl"],
    ["assets/demucs/htdemucs_p06.onnx",293435,"3a13a16ba15a5a6b1afb99597ab4dc72333d002d634964017244b46fec14be7d","sl"],
    ["assets/demucs/htdemucs_p07.onnx",6205601,"745602c473ea3887e483fd2ced4ed191356294c9591d0cf595c9cf048c81ebf1","sl"],
    ["assets/demucs/htdemucs_p08.onnx",16789948,"9885a20cd42090b0033c2dc9be4f236b15e930896d0040caf684f0600402e0a0","s"],
    ["assets/demucs/htdemucs_p09.onnx",12663168,"c477f4ce84e2a936effab2a2c6260dba42a4062e02fddeb5f18afe1d2c757615","s"],
    ["assets/demucs/htdemucs_p10.onnx",12656234,"56cc39a9bb812a5cd4daefe0a0d903dc7b752866d88694b4e7063dcf764a6060","s"],
    ["assets/demucs/htdemucs_p11.onnx",12663251,"6bbb50b8afe31ea1dce6c9c2a5025d5dd35a05331841eeeade983ac443b21e09","s"],
    ["assets/demucs/htdemucs_p12.onnx",12655956,"857583f4618a255f675cb146aef3276cf3aca682a0df34c05c2913ef6197ed50","s"],
    ["assets/demucs/htdemucs_p13.onnx",22007636,"a72774f04ee131596066c9768f430f8671e85635a44b56972310e368a3a5f71b","s"],
    ["assets/demucs/htdemucs_p14.onnx",5149584,"90542229d4662c01e428282838d1b39b840dfce7f2081a4ac5157e7b6fd3b6e3","sl"],
    ["assets/demucs/htdemucs_p15.onnx",884773,"e46d3a24d84627ed85b13328a07e2717a9ddfdfb7fe8e318739d08db022b97c3","sl"],
    ["assets/demucs/htdemucs_p16.onnx",441716,"1f4acdec85a277613cc7929d4f51601ce0a58bee5f77034f437192b7a8db0d66","sl"],
    ["assets/demucs/htdemucs_p17.onnx",184145,"396a306a69ab388eb4b6773106c10862bb3249808109144c2d8e9b49c1d28988","sl"],
    ["assets/demucs/htdemucs_p18.onnx",43437,"488d9cb2672cb1211a719a9170c76eef1cf1d278d832f8a756ce4cfa85836346","sl"],
    ["assets/demucs/htdemucs_p19.onnx",73203,"331d197571f917b752416592b3cc776ede027a87258adf461d65bfd5753db327","sl"],
    ["assets/demucs/htdemucs_p20.onnx",30725,"b7acdfcda80ca8d1f23768af12ec8b93d5b46d5f3918629859380ee5d864777e","sl"],
    ["assets/demucs/htdemucs_split_manifest.json",5318,"3b8f5089fa43b9483b816c837d69a955aeb8d0fb88bc8a0b57b778c1e9005768","sl"],
    ["assets/gm.sf2",5969788,"c5378b62028c920cb11e4803327983fee2f2cdff5dc89c708e39da417e51c854","l"],
    ["assets/lyrics/ort-wasm-simd-threaded.asyncify.wasm",26861777,"49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082","s"],
    ["drums.onnx",47610914,"3bb7679ab3993c4093d3076c682b14ffff0814fd1c66c57f5aec5214762e8e06","s"],
    ["ffmpeg/ffmpeg-core-extra.js?v=aaf672cf",203564,"7cecf476bdca2dd38568a03d605ac08562f6ad0d76753dca2bbbfc6fa8ac28c3","l"],
    ["ffmpeg/ffmpeg-core-extra.wasm",19321014,"d1a115dd68657e5f0a9b5c78938710eec06d8bc3a742c4d970ba480e645f71b2","s"],
    ["ffmpeg/ffmpeg-core.js",112059,"b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21","sl"],
    ["ffmpeg/ffmpeg-core.wasm",32232419,"9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7","s"],
    ["grouper.onnx",32133736,"fc14704c2d874d0ce88b065f416d3ce1bafcdaffbecd79997d981a03db5a6e8f","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/added_tokens.json",34648,"3c51f66c4c21f9e126970078f11ae77a78c74aee8df606ee9daba86e467108e0","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/config.json",1332,"35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/generation_config.json",3897,"16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/merges.txt",493869,"2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/normalizer.json",52666,"bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/onnx/decoder_model_merged_q4.onnx",334147222,"8b933ac24074a24a1635084d06a4ed37e387ef22d980f184a5fc27418e9ceeb8","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/onnx/encoder_model_q4.onnx",424942775,"7e64b20dd7b556cb7a2c1c65d9fbf31af985323c006f993d2a9dd10083547d78","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/preprocessor_config.json",340,"7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/special_tokens_map.json",2186,"baea4ea09372eb4fca86b4e4346139fd73cb807d5087e9de0948e971739c3e74","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/tokenizer.json",2480617,"6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/tokenizer_config.json",282843,"844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389","s"],
    ["onnx-community/whisper-large-v3-turbo/resolve/main/vocab.json",1036558,"e2aa043ef015641d363d8288e7c241c85e36a5c761fb303598e0710233344387","s"],
    ["ort/ort-wasm-simd-threaded.asyncify.mjs",51913,"249b4dc791f081d33bd11760bfd669fe85f97289e679bbeb291b874272125dff","sl"],
    ["ort/ort-wasm-simd-threaded.asyncify.wasm",25499390,"babec0bbddb6d3082623b99b7e1391b75e0729bcca076ff8424d7753af97fada","s"],
    ["ort/ort-wasm-simd-threaded.jsep.mjs",49998,"c7b70c8003f077c62849e15275d0b1f1d1cf1a6dfc63b967400567c7224bfdbe","sl"],
    ["ort/ort-wasm-simd-threaded.jsep.wasm",23824254,"ac0d8f1cfbf2732420ad78a86072b8507253c63885a61c3fd640b3055256d31d","s"],
    ["ort/ort.all.min.mjs",792252,"beb21a31851e20bef9f0f329e5dec5429d123193005f81857e5aadb60181e6df","sl"],
    ["ort/ort.webgpu.min.mjs",66261,"8ae8f1340dd86f8aaa5acc0fd5ec2f42ae874ffd7c9cd804281b73fd177c9864","sl"],
    ["transcriber-taps-gpu.onnx",84195814,"c8b792a93e4ef2f78a9435bb9bde287bf790c87a6bb7bbeb5c32464568313931","s"],
    ["transcriber-taps.onnx",81872415,"e15f791010bec6c420508cbd5db2c14ff6282a1dcf0c54db9d909bff6292c73c","s"],
    ["visual-viewers/vendor/office-wasm/bin/soffice.data.gz",27545260,"853808776c063a5a9d3268edeef8b935c2e8642cb1b39f69136b1c75f72876eb","s"],
    ["visual-viewers/vendor/office-wasm/bin/soffice.wasm.gz",52721317,"e1c64d5c9b6064165c5db990f4ec7906c33808dab7e1e54a77e1f77d7f4b91d4","s"],
    ["visual-viewers/vendor/rhwp/rhwp_bg.wasm",11821756,"54cf95014312e605c51b98eb9021247ea79ef2bbd0a7080e11c011d0246e3989","s"],
  ];
  const rowsNow = () => (Array.isArray(globalThis.HMP_OFFLINE_MANIFEST_OVERRIDE) ? globalThis.HMP_OFFLINE_MANIFEST_OVERRIDE : MANIFEST);
  const entries = () => rowsNow().map(([path, size, sha, src, url]) => ({ path, size: size || 0, sha: sha || '', src, url: url || '' }));
  const normPath = p => String(p).replace(/^\.\//, '');
  const byPath = p => entries().find(e => e.path === normPath(p)) || null;
  const isFile = () => location.protocol === 'file:';
  const fmt = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  const mimeFor = p => /\.wasm(\.gz)?$/.test(p) ? 'application/wasm' : /\.m?js$/.test(p) ? 'text/javascript' : /\.json$/.test(p) ? 'application/json' : /\.txt$/.test(p) ? 'text/plain' : 'application/octet-stream';
  const siblingUrl = e => new URL(e.path, document.baseURI).href;
  const storageUrl = e => e.url || (typeof hmpStorageFetchUrl === 'function' ? hmpStorageFetchUrl(e.path) : '');
  const optedIn = () => { try { return localStorage.getItem('hmp-offline-optin') === '1'; } catch { return false; } };
  const friendlyName = p => String(p).split('/').pop();
  const laterChosen = () => { try { return sessionStorage.getItem('hmp-offline-later') === '1'; } catch { return false; } };

  /* ---------- persistent store (IndexedDB) ---------- */
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((resolve, reject) => {
    const q = indexedDB.open(DB_NAME, 1);
    q.onupgradeneeded = () => { q.result.createObjectStore('files'); q.result.createObjectStore('kv'); };
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error || new Error('storage unavailable'));
  }).catch(err => { dbp = null; throw err; })); // a failed open is retried next time, not cached forever
  async function dbRun(store, mode, make) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = make(t.objectStore(store));
      t.oncomplete = () => resolve(req.result);
      t.onerror = t.onabort = () => reject(t.error || new Error('storage error'));
    });
  }
  const getRecord = path => dbRun('files', 'readonly', s => s.get(path));
  const putRecord = (path, rec) => dbRun('files', 'readwrite', s => s.put(rec, path));
  const kvGet = key => dbRun('kv', 'readonly', s => s.get(key));
  const kvPut = (key, val) => dbRun('kv', 'readwrite', s => s.put(val, key));
  let persistAsked = false;
  function askPersist() {
    if (persistAsked) return;
    persistAsked = true;
    try { const p = navigator.storage && navigator.storage.persist && navigator.storage.persist(); if (p && p.catch) p.catch(() => {}); } catch {}
  }

  /* ---------- reading and copying ---------- */
  const localOk = new Map();
  async function isLocal(e) {
    if (!/l/.test(e.src)) return false;
    if (!isFile() && /s/.test(e.src)) return false; // hosted: storage-backed rows are read from storage, as before
    if (localOk.has(e.path)) return localOk.get(e.path);
    let ok = false;
    try { const r = await fetch(siblingUrl(e)); ok = r.ok; if (r.body) r.body.cancel().catch(() => {}); } catch {}
    localOk.set(e.path, ok);
    return ok;
  }
  let folder = null; // { handle } (showDirectoryPicker) or { files: Map } (folder input)
  async function folderFile(path) {
    if (!folder) return null;
    if (folder.files) {
      if (folder.files.has(path)) return folder.files.get(path);
      for (const [k, f] of folder.files) if (k.endsWith('/' + path)) return f;
      return null;
    }
    const h = folder.handle;
    if (!h) return null;
    if (h.queryPermission && (await h.queryPermission({ mode: 'read' })) !== 'granted') return null;
    const walk = async root => {
      const seg = path.split('/'), name = seg.pop();
      let d = root;
      for (const s of seg) d = await d.getDirectoryHandle(s);
      return (await d.getFileHandle(name)).getFile();
    };
    try { return await walk(h); } catch {}
    for await (const child of h.values()) {
      if (child.kind !== 'directory') continue;
      try { return await walk(child); } catch {}
    }
    return null;
  }
  async function copyFile(file, signal, onBytes) {
    const parts = [];
    for (let off = 0; off < file.size; off += PART) {
      signal?.throwIfAborted();
      const end = Math.min(file.size, off + PART);
      parts.push(new Blob([await file.slice(off, end).arrayBuffer()]));
      onBytes?.(end - off);
    }
    return parts;
  }
  async function streamToParts(body, signal, onBytes) {
    const parts = [], reader = body.getReader();
    let buf = [], n = 0;
    try {
      for (;;) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        buf.push(value); n += value.byteLength; onBytes?.(value.byteLength);
        if (n >= PART) { parts.push(new Blob(buf)); buf = []; n = 0; }
      }
    } catch (err) { reader.cancel().catch(() => {}); throw err; }
    if (n) parts.push(new Blob(buf));
    return parts;
  }
  async function save(e, parts) {
    const blob = new Blob(parts, { type: mimeFor(e.path) });
    if (e.size && blob.size !== e.size) throw new Error('size mismatch: ' + e.path);
    if (e.sha && blob.size <= SHA_MAX && globalThis.crypto?.subtle && hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) !== e.sha) throw new Error('checksum mismatch: ' + e.path);
    await putRecord(e.path, { size: blob.size, type: blob.type, parts, at: Date.now() });
    askPersist();
    return blob;
  }
  async function fromStore(e) {
    const rec = await getRecord(e.path);
    return rec ? new Blob(rec.parts, { type: rec.type }) : null;
  }
  // Returns { blob, how } when the content is in the store, { response, how } for a read that is not kept, or null.
  async function acquire(e, { signal, keep, onBytes, network = true, preferStore = false } = {}) {
    const stored = await fromStore(e);
    if (stored) return { blob: stored, how: 'store' };
    if (!preferStore && await isLocal(e)) return { response: await fetch(siblingUrl(e), { signal }), how: 'local' };
    const f = await folderFile(e.path).catch(() => null);
    if (f) {
      try {
        const blob = await save(e, await copyFile(f, signal, onBytes));
        return { blob, how: 'folder' };
      } catch (err) { if (err.name === 'AbortError') throw err; }
    }
    if (network && /s/.test(e.src) && storageUrl(e)) {
      let r = null;
      try { r = (!e.url && globalThis.hmpStorage) ? await hmpStorage.fetchStorage(e.path, { signal, bytes: e.size || undefined }) : await fetch(storageUrl(e), { signal }); } catch (err) { if (err.name === 'AbortError') throw err; }
      if (r && r.ok && r.body) {
        if (keep) {
          const blob = await save(e, await streamToParts(r.body, signal, onBytes));
          return { blob, how: 'download' };
        }
        return { response: r, how: 'stream' };
      }
      if (r && r.body) r.body.cancel().catch(() => {});
    }
    if (keep && preferStore && /l/.test(e.src)) {
      const r = await fetch(siblingUrl(e), { signal });
      if (r.ok && r.body) return { blob: await save(e, await streamToParts(r.body, signal, onBytes)), how: 'download' };
    }
    return null;
  }
  async function getResponse(e, signal) {
    const got = await acquire(e, { signal, keep: isFile() || optedIn() });
    if (!got) return null;
    if (got.response) return got.response;
    return new Response(got.blob, { headers: { 'Content-Type': got.blob.type || 'application/octet-stream' } });
  }
  async function missingEntries(ignoreLocal = false) {
    const out = [];
    for (const e of entries()) {
      if (await getRecord(e.path)) continue;
      if (!ignoreLocal && await isLocal(e)) continue;
      out.push(e);
    }
    return out;
  }

  /* ---------- public read API ---------- */
  const NEED_WAIT_MS = 12000, NEED_QUIET_MS = 60000; let gaveUpAt = 0;
  async function fetchAsset(path, init = {}) {
    const e = byPath(path) || { path: normPath(path), size: 0, sha: '', src: 'l', url: '' };
    for (let round = 0; round < 2; round++) {
      const r = await getResponse(e, init.signal);
      if (r) return r;
      // Ask the person once (the banner stays up). Nobody may be there to answer (playlist auto-advance, unattended playback): after
      // NEED_WAIT_MS give up with the friendly error below so the caller can skip the item; while the banner is ignored, other
      // missing files do not wait again (NEED_QUIET_MS) - an undecodable item must never hang the playlist.
      if (round === 0 && Date.now() - gaveUpAt > NEED_QUIET_MS) {
        const w = { list: [e], res: null, timer: 0 };
        const answered = await new Promise(res => {
          w.res = res; waiters.push(w); openDialog({ mode: 'need' });
          w.timer = setTimeout(() => { waiters = waiters.filter(x => x !== w); res(false); }, NEED_WAIT_MS);
          init.signal?.addEventListener('abort', () => { clearTimeout(w.timer); waiters = waiters.filter(x => x !== w); res(false); }, { once: true });
        });
        clearTimeout(w.timer);
        if (!answered) { gaveUpAt = Date.now(); break; }
      } else if (round === 0) break;
    }
    const err = new Error('HMP needs "' + friendlyName(e.path) + '", which is not saved for offline use yet. Choose your HMP folder, or connect to the internet once, then try again.');
    err.hmpFriendly = true;
    throw err;
  }
  async function blobUrl(path) {
    const r = await fetchAsset(path);
    return URL.createObjectURL(await r.blob());
  }

  /* ---------- dialog ---------- */
  let dlg = null, waiters = [], ctrl = null, cur = { mode: 'setup' }, pickResolve = null;
  const uniq = list => [...new Map(list.map(e => [e.path, e])).values()];
  async function available(e) { return !!(await getRecord(e.path)) || (await isLocal(e)); }
  function ui() {
    if (dlg) return dlg;
    const d = document.createElement('dialog');
    d.id = 'hmp-offline-dialog';
    d.style.cssText = 'max-width:min(480px,92vw);border:1px solid #888;padding:14px 16px;font:13px/1.45 system-ui,sans-serif;color:#111;background:#f4f4f4';
    d.innerHTML = '<form method="dialog" style="margin:0">'
      + '<h3 data-r="title" style="margin:0 0 8px;font-size:15px"></h3>'
      + '<p data-r="text" style="margin:0 0 8px"></p>'
      + '<progress data-r="bar" max="1000" value="0" style="display:none;width:100%;margin:2px 0 6px"></progress>'
      + '<p data-r="status" style="margin:4px 0;min-height:1.3em;color:#333"></p>'
      + '<ul data-r="list" hidden style="margin:4px 0 8px;padding-left:18px;max-height:130px;overflow:auto;font-size:12px"></ul>'
      + '<div style="display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap">'
      + '<button type="button" data-a="perm" hidden>Allow access to HMP folder</button>'
      + '<button type="button" data-a="folder">Choose HMP folder…</button>'
      + '<button type="button" data-a="go">Download now</button>'
      + '<button type="button" data-a="stop" hidden>Stop</button>'
      + '<button type="button" data-a="retry" hidden>Retry</button>'
      + '<button type="button" data-a="later">Download later</button>'
      + '<button type="button" data-a="x" title="Close" aria-label="Close">×</button>'
      + '</div>'
      + '<input type="file" data-r="picker" webkitdirectory multiple hidden></form>';
    document.body.append(d);
    const q = s => d.querySelector(s);
    dlg = { el: d, r: n => q('[data-r="' + n + '"]'), a: n => q('[data-a="' + n + '"]') };
    dlg.a('folder').onclick = () => chooseFolder().then(ok => { if (ok) return afterFolder(); });
    dlg.a('perm').onclick = () => allowFolder().then(() => refresh());
    dlg.a('go').onclick = () => {
      if (dlg.a('go').textContent === 'Close') { d.close(); return; }
      downloadNow();
    };
    dlg.a('stop').onclick = () => { if (ctrl) ctrl.abort(); };
    dlg.a('retry').onclick = () => { localOk.clear(); downloadNow(); };
    dlg.a('x').onclick = () => d.close();
    // non-modal notice: Esc closes it (modal dialogs already close on Esc)
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && d.open && d.classList.contains('hmp-offline-banner')) d.close(); });
    dlg.a('later').onclick = () => { try { sessionStorage.setItem('hmp-offline-later', '1'); } catch {} d.close(); };
    dlg.r('picker').onchange = () => {
      const input = dlg.r('picker'), files = input.files;
      const done = pickResolve; pickResolve = null;
      if (files && files.length) folderFromFiles(files);
      input.value = '';
      if (done) done(!!(files && files.length));
    };
    d.addEventListener('cancel', () => { if (ctrl) ctrl.abort(); });
    d.addEventListener('close', () => {
      if (ctrl) ctrl.abort();
      const w = waiters; waiters = [];
      w.forEach(x => x.res(false));
    });
    return dlg;
  }
  function folderFromFiles(list) {
    const files = new Map();
    for (const f of list) {
      const rel = f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(1).join('/') : f.name;
      if (rel) files.set(rel, f);
    }
    folder = { files };
  }
  function chooseFolder() {
    if (typeof window.showDirectoryPicker === 'function') {
      return window.showDirectoryPicker({ id: 'hmp-folder', mode: 'read' }).then(async handle => {
        folder = { handle };
        try { await kvPut('folder', handle); } catch {}
        return true;
      }, () => false);
    }
    return new Promise(resolve => {
      pickResolve = resolve;
      ui().r('picker').click();
    });
  }
  async function allowFolder() {
    const h = folder && folder.handle;
    if (h && h.requestPermission) { try { await h.requestPermission({ mode: 'read' }); } catch {} }
  }
  async function loadFolderHandle() {
    if (folder) return;
    try { const h = await kvGet('folder'); if (h && !folder) folder = { handle: h }; } catch {}
  }
  async function folderNeedsPermission() {
    const h = folder && folder.handle;
    if (!h || !h.queryPermission) return false;
    try { return (await h.queryPermission({ mode: 'read' })) !== 'granted'; } catch { return false; }
  }
  async function currentList() {
    return cur.mode === 'need' ? uniq(waiters.flatMap(w => w.list)) : await missingEntries(cur.mode === 'hosted');
  }
  // Resolves waiting readers whose files are now available; closes the dialog when nobody waits on it.
  async function checkWaiting() {
    for (const w of waiters.slice()) {
      let ok = true;
      for (const e of w.list) if (!(await available(e))) { ok = false; break; }
      if (ok) { waiters = waiters.filter(x => x !== w); w.res(true); }
    }
    if (cur.mode === 'need' && !waiters.length && dlg && dlg.el.open) {
      // On a local copy, keep offering the full setup while files are still missing; otherwise just close.
      if (isFile() && !laterChosen() && (await missingEntries()).length) { dlg.el.close(); openDialog({ mode: 'setup' }); }
      else dlg.el.close();
    }
  }
  async function afterFolder() {
    const list = await currentList();
    await runDownload(list, { network: false });
  }
  async function downloadNow() {
    await runDownload(await currentList(), { network: true });
  }
  async function runDownload(list, { network }) {
    const u = ui();
    if (ctrl) return;
    ctrl = new AbortController();
    const signal = ctrl.signal;
    const total = list.reduce((a, e) => a + (e.size || 0), 0) || 1;
    let got = 0, n = 0, copied = 0;
    const failed = [];
    u.a('go').hidden = true; u.a('stop').hidden = false; u.a('later').hidden = true; u.a('folder').hidden = true;
    u.r('bar').style.display = '';
    const bar = () => { u.r('bar').value = Math.min(1000, Math.round(got / total * 1000)); };
    for (const e of list) {
      if (signal.aborted) break;
      n++;
      u.r('status').textContent = (network ? 'Saving ' : 'Copying ') + n + ' of ' + list.length + ': ' + e.path;
      try {
        const res = await acquire(e, { signal, keep: true, network, preferStore: cur.mode === 'hosted', onBytes: x => { got += x; bar(); } });
        if (res && res.response && res.response.body) res.response.body.cancel().catch(() => {});
        if (!res) failed.push(e);
        else if (res.how === 'folder' || res.how === 'download') copied++;
        got += res && res.how === 'store' ? (e.size || 0) : 0;
      } catch (err) {
        if (signal.aborted || err.name === 'AbortError') break;
        failed.push(e);
      }
      bar();
    }
    const stopped = signal.aborted;
    ctrl = null;
    u.a('stop').hidden = true; u.a('later').hidden = false; u.a('folder').hidden = false;
    u.r('bar').style.display = 'none';
    await checkWaiting();
    await refresh();
    if (stopped) {
      u.r('status').textContent = 'Stopped. Files that were already saved are kept. You can continue later.';
    } else if (!network) {
      u.r('status').textContent = 'Copied ' + copied + ' file(s) from your HMP folder.' + (failed.length ? ' ' + failed.length + ' file(s) were not in that folder. Press Download now to fetch them from the internet.' : '');
    } else if (failed.length) {
      u.r('status').textContent = 'Some files are not saved yet. Check your internet connection, or choose the HMP folder that contains them, then press Download now again.';
    } else {
      u.r('status').textContent = 'All set. HMP works offline now.';
    }
  }
  async function refresh() {
    const u = ui();
    await loadFolderHandle();
    const list = await currentList();
    const size = list.reduce((a, e) => a + (e.size || 0), 0);
    const down = list.filter(e => /s/.test(e.src));
    const local = list.filter(e => !/s/.test(e.src));
    if (cur.mode === 'need') {
      const e = list[0];
      u.r('title').textContent = list.length > 1 ? 'A few files are needed' : 'One file is needed';
      u.r('text').textContent = e ? 'HMP needs "' + friendlyName(e.path) + '" (' + fmt(e.size) + ') to continue. Choose your HMP folder (the folder that contains index.html) and HMP will copy it, or download it now.' : '';
    } else if (cur.mode === 'hosted') {
      u.r('title').textContent = 'Make HMP available offline';
      u.r('text').textContent = 'Saves the companion files in this browser, so HMP keeps working without a connection. About ' + fmt(size) + ' in total.';
    } else {
      u.r('title').textContent = 'Use HMP without internet';
      u.r('text').textContent = 'HMP keeps its large companion files (sound font, audio separation, lyrics, document engines) in this browser. Download them once; after that HMP works offline.';
    }
    if (!list.length) {
      u.r('text').textContent = 'HMP is ready to use offline.';
      u.r('status').textContent = '';
    } else {
      u.r('status').textContent = list.length + ' file(s) still needed' + (size ? ', about ' + fmt(size) + ' to download' : '') + '.' + (local.length ? ' Some come from your HMP folder: choose it and HMP copies them.' : '');
    }
    const ul = u.r('list');
    ul.replaceChildren(...list.slice(0, 200).map(e => {
      const li = document.createElement('li');
      li.textContent = e.path + (e.size ? ' (' + fmt(e.size) + ')' : '');
      return li;
    }));
    ul.hidden = !list.length;
    u.a('go').textContent = list.length ? 'Download now' : 'Close';
    u.a('go').hidden = list.length > 0 && !down.length;
    u.a('perm').hidden = !(await folderNeedsPermission());
    u.a('retry').hidden = cur.mode !== 'need';
    u.a('folder').hidden = false;
    u.a('later').hidden = false;
  }
  function placeBanner(el, banner) {
    const st = el.style;
    el.classList.toggle('hmp-offline-banner', banner);
    if (banner) { st.position = 'fixed'; st.right = '12px'; st.bottom = '12px'; st.left = 'auto'; st.top = 'auto'; st.margin = '0'; st.maxWidth = 'min(440px,92vw)'; st.zIndex = '2147483000'; if (!el.open) el.show(); }
    else { st.position = ''; st.right = ''; st.bottom = ''; st.left = ''; st.top = ''; st.margin = ''; st.maxWidth = 'min(480px,92vw)'; st.zIndex = ''; }
  }
  function openDialog(opts) {
    const u = ui();
    if (u.el.open) return;
    cur = { mode: opts.mode };
    if (opts.mode === 'need') placeBanner(u.el, true); else { placeBanner(u.el, false); u.el.showModal(); }
    refresh();
  }
  async function startup() {
    if (!isFile() || laterChosen()) return;
    if (!document.body) await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
    const missing = await missingEntries();
    if (missing.length) openDialog({ mode: 'setup' });
  }

  globalThis.hmpFetchAsset = (path, init) => fetchAsset(path, init);
  globalThis.hmpAssetBlobUrl = path => blobUrl(path);
  globalThis.hmpOfflineStartup = startup;
  globalThis.hmpOffline = {
    entries,
    missingEntries,
    openSetup: () => { if (!isFile()) { try { localStorage.setItem('hmp-offline-optin', '1'); } catch {} } openDialog({ mode: isFile() ? 'setup' : 'hosted' }); },
    status: async () => {
      const keys = [];
      for (const e of entries()) if (await getRecord(e.path)) keys.push(e.path);
      return { total: entries().length, stored: keys.length, missing: (await missingEntries()).map(e => e.path) };
    },
    clearStore: () => new Promise((resolve, reject) => {
      db().then(d => {
        d.close(); // our own open connection would block the delete
        const r = indexedDB.deleteDatabase(DB_NAME);
        dbp = null; localOk.clear();
        r.onsuccess = () => resolve(true);
        r.onerror = () => reject(r.error);
        r.onblocked = () => resolve(false);
      }, reject);
    }),
    setFolderFiles: folderFromFiles,
  };
})();
