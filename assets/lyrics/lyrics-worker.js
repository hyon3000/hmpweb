/*
 * lyrics-worker.js  --  browser-only lyrics transcription (Whisper large-v3-turbo ONNX via transformers.js 4.x)
 *
 * Classic Web Worker. No modules, no build step. Create it from a Blob:
 *     new Worker(URL.createObjectURL(new Blob([workerSource], {type:'text/javascript'})))
 * (the main-thread wrapper lyrics-client.js does exactly that).
 *
 * The worker dynamically import()s the vendored transformers.js bundle from an ABSOLUTE url, and points
 * ONNX Runtime at the vendored ort-wasm-simd-threaded.asyncify.{mjs,wasm} (also absolute urls), so there is
 * no CDN for code. Only the model weights come from huggingface.co (cached by the browser Cache API).
 *
 * Messages  main -> worker
 *   {type:'init', id, transformersUrl, wasmBase, model?, device?, dtype?, numThreads?, vendorLogs?}
 *   {type:'run',  id, audio:Float32Array(16 kHz mono), opts:{...}}      (audio should be transferred)
 *   {type:'cancel', id}                                                  (cancels init or run with that id)
 *   {type:'dispose', id}                                                 (release GPU memory / sessions)
 * Messages  worker -> main
 *   {type:'loadprogress', id, loaded, total, file, status}               (model download/load)
 *   {type:'inited', id, info}                                            (reply to init; model not yet loaded)
 *   {type:'progress', id, stage, done, total, fraction, newLines?}       (stage: load|vad|language|transcribe)
 *   {type:'result', id, lines, meta}                                     (reply to run)
 *   {type:'disposed', id}
 *   {type:'error', id, name, message}                                    (name === 'AbortError' on cancel)
 */
'use strict';

const SR = 16000;

// HMP v193: these are the official self-contained Q4 ONNX files (not LFS pointers).
const HMP_WHISPER_CACHE = 'hmp-whisper-verified-v194';
const HMP_WHISPER_Q4 = Object.freeze({
  'encoder_model_q4.onnx': { size:424942775, sha256:'7e64b20dd7b556cb7a2c1c65d9fbf31af985323c006f993d2a9dd10083547d78' },
  'decoder_model_merged_q4.onnx': { size:334147222, sha256:'8b933ac24074a24a1635084d06a4ed37e387ef22d980f184a5fc27418e9ceeb8' }
});
const hmpModelName = url => String(url).split(/[?#]/)[0].split('/').pop();
const hmpHex = bytes => Array.from(bytes.subarray(0,16),x=>x.toString(16).padStart(2,'0')).join(' ');
const hmpModelSources = new Map();
const hmpRejectedModelSources = new Map();
function hmpModelSpec(url) { const name=hmpModelName(url); return Object.hasOwn(HMP_WHISPER_Q4,name)?HMP_WHISPER_Q4[name]:undefined; }
async function hmpVerifyBytes(bytes, spec, label) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== spec.size)
    throw new Error('Invalid ONNX length: '+label+'; expected '+spec.size+', got '+(bytes?.byteLength??'unknown')+'; first16='+ (bytes instanceof Uint8Array?hmpHex(bytes):'?'));
  if (!globalThis.crypto?.subtle) throw new Error('ONNX integrity verification requires a secure context (HTTPS).');
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==spec.sha256) throw new Error('ONNX SHA-256 mismatch: '+label+'; got '+hash+'; first16='+hmpHex(bytes));
}
// Called by the vendored loader on the exact bytes passed to ORT, before cache write.
globalThis.__hmpWhisperValidateModel = async (name, bytes, info) => {
  const spec=hmpModelSpec(name);
  if(!spec) return;
  const label=(info?.cached?'cache: ': '')+(hmpModelSources.get(hmpModelName(name))||info?.url||name);
  await hmpVerifyBytes(bytes,spec,label);
  log('Verified ONNX '+hmpModelName(name)+' ('+bytes.byteLength+' bytes; '+(info?.cached?'cache':'network')+')');
};
// A bad full download must not be retried against the same source indefinitely.
globalThis.__hmpWhisperRetryModel = (name,url) => {
  if(!hmpModelSpec(name)) return false;
  const key=hmpModelName(name), failed=hmpModelSources.get(key);
  if(!failed) return false;
  let rejected=hmpRejectedModelSources.get(key);
  if(!rejected) hmpRejectedModelSources.set(key,rejected=new Set());
  rejected.add(failed);
  const remaining=hmpWhisperSources(url).some(s=>!rejected.has(s));
  if(remaining) log('Retrying '+key+' from alternate binary source after integrity/read failure.');
  return remaining;
};
function hmpWhisperSources(url) {
  // Our storage repo: the shared helper (hmp-storage-fetch.js) tries media / raw / jsDelivr with retries; huggingface stays the last resort.
  // Other hosts (e.g. a local test server) are left alone.
  if(url.startsWith('https://raw.githubusercontent.com/hyon3000/hmpweb_storage/main/')) {
    const u=new URL(url);
    return [url,'https://huggingface.co/'+u.pathname.slice('/hyon3000/hmpweb_storage/main/'.length)+u.search];
  }
  return [url];
}
async function hmpWhisperFetch(fetcher,input,init) {
  const url=String(input?.url||input), spec=hmpModelSpec(url);
  if(!spec) return fetcher(input,init);
  const attempts=[];
  const requestHeaders=new Headers(init?.headers||input?.headers);
  const range=requestHeaders.get('range');
  for(const source of hmpWhisperSources(url)) {
    if(hmpRejectedModelSources.get(hmpModelName(url))?.has(source)) continue;
    let res, reader;
    try {
      // Bypass browser HTTP cache, while Transformers' verified Cache API remains enabled.
      res=(self.hmpStorage&&source.startsWith(self.hmpStorage.RAW_BASE))
        ? await self.hmpStorage.fetchStorage(source,{signal:init?.signal,bytes:spec.size,init:{...init,cache:'no-store'},fetch:fetcher})
        : await fetcher(source,{...init,cache:'no-store'});
      const lengthHeader=res.headers.get('content-length'), length=lengthHeader===null?null:Number(lengthHeader);
      if(range && res.status===206) {
        const total=Number((res.headers.get('content-range')||'').split('/').pop());
        if(total!==spec.size) throw Error('invalid Content-Range '+res.headers.get('content-range'));
        return res;
      }
      if(res.status!==200) throw Error('HTTP '+res.status);
      const encoding=res.headers.get('content-encoding');
      if(!res.body) throw Error('missing response body');
      // Check a small prefix; never decode a model binary as text.
      reader=res.body.getReader();
      const first=await reader.read();
      const prefix=first.value||new Uint8Array();
      const starts=pattern=>prefix.length>=pattern.length&&pattern.every((v,i)=>prefix[i]===v);
      const pointer=starts([118,101,114,115,105,111,110,32,104,116,116,112]); // "version http"
      if(first.done||pointer||prefix[0]===60 || ((encoding===null||encoding==='identity')&&length!==null&&length!==spec.size))
        throw Error('not a complete ONNX: length='+length+'; first16='+hmpHex(prefix));
      // Replay the prefix without buffering the entire file a second time.
      let seen=prefix.length;
      if(seen>spec.size) throw Error('response exceeds expected model length');
      const body=new ReadableStream({
        start(c){if(prefix.length)c.enqueue(prefix);},
        async pull(c){try{
          const part=await reader.read();
          if(part.done){if(seen!==spec.size)throw Error('truncated ONNX: '+seen+' / '+spec.size+' bytes');c.close();}
          else {seen+=part.value.length;if(seen>spec.size)throw Error('oversized ONNX: '+seen+' / '+spec.size+' bytes');c.enqueue(part.value);}
        }catch(e){try{await reader.cancel();}catch(_){}c.error(e);}},
        cancel(reason){return reader.cancel(reason);}
      });
      const headers=new Headers(res.headers);
      headers.delete('content-encoding'); headers.set('content-length',String(spec.size));
      hmpModelSources.set(hmpModelName(url),source);
      fetchedBytes+=spec.size; fetchedFiles[hmpModelName(url)]=spec.size;
      log('ONNX source '+source+' HTTP '+res.status+' first16='+hmpHex(prefix));
      return new Response(body,{status:200,headers});
    } catch(e) {
      attempts.push(source+': '+e.message);
      try { if(reader) await reader.cancel(); else if(res?.body) await res.body.cancel(); } catch(_){}
      log('ONNX source rejected: '+attempts[attempts.length-1]);
      if(init?.signal?.aborted) throw e;
    }
  }
  throw Error('Whisper ONNX download failed ('+hmpModelName(url)+'): '+attempts.join(' | '));
}


/* ----------------------------------------------------------------------------------------------- *
 * defaults (every key can be overridden through run opts)
 * ----------------------------------------------------------------------------------------------- */
const DEFAULT_OPTS = {
  language: null,            // explicit override ('ko','ja','en',... or 'korean'); null = auto-detect once per song
  languageCandidates: null,  // optional list, e.g. ['ko','ja','en']: detection is restricted to these
  detectSegments: 2,         // number of loudest segments used for language detection (one encoder pass each)
  task: 'transcribe',
  // --- VAD (RMS on the vocal stem) ---
  vadHopMs: 10,
  vadWinMs: 30,
  vadRelDb: 30,              // speech threshold = p98 level - vadRelDb ...
  vadAbsDb: -58,             //   ... but never below this absolute dBFS level
  silenceSec: 1.0,           // gaps shorter than this do not split a segment
  minSegSec: 1.0,            // shorter voiced runs are dropped (unless >= minKeepRmsDb)
  maxSegSec: 26.0,           // whisper window is 30 s
  padSec: 0.15,
  overlapSec: 1.5,           // inference context, not a change to the source time axis
  // --- decoding ---
  returnTimestamps: true,    // use whisper's own timestamp tokens to split a segment into lines
  cutMinDipDb: 5,            // a refinement cut needs a vocal pause at least this many dB below its surroundings
  maxLineSec: 10,            // a line longer than this (whisper often emits one 20-30 s line) is re-transcribed in ~7 s pieces cut at vocal pauses; 0 = off
  capitalize: true,          // upper-case the first letter of lines that start with a lowercase latin letter
  maxNewTokens: 256,
  // --- hallucination filtering ---
  logprobThreshold: -1.2,    // drop segment/line text when mean token logprob is below this
  weakLogprob: -1.0,         // "weak" confidence: junk-prone phrases are dropped below this
  maxCompression: 2.8,       // gzip-like compression ratio above which text is a repetition loop
  filterJunk: true,
  snapToValleys: false,      // raw Whisper times are authoritative; energy is not vocal alignment
  keepDropped: false,        // return dropped lines (with reason) in meta.dropped
  release: true,             // dispose the model (free GPU memory) when the run is finished
};

/* ----------------------------------------------------------------------------------------------- *
 * state
 * ----------------------------------------------------------------------------------------------- */
let T = null;              // transformers.js module namespace
let cfg = null;            // init config
let pipe = null;           // ASR pipeline (loaded lazily, released after each run unless release:false)
let loadedInfo = null;
const cancelled = new Set();
let fetchedBytes = 0, fetchedFiles = {};
let gpuVerified = false;     // set once the loaded WebGPU model produced a sane language distribution

let curRunId = 0;
function log(msg) { post({ type: 'log', id: curRunId, msg: String(msg) }); }
function post(msg, transfer) { self.postMessage(msg, transfer || []); }
function abortError() { const e = new Error('aborted'); e.name = 'AbortError'; return e; }
// A 'cancel' message is only delivered when the worker returns to its event loop, which does not happen during a decoder loop
// (everything is chained microtasks), so the client also writes the cancelled id into a SharedArrayBuffer (needs crossOriginIsolated).
let abortFlag = null;
function isCancelled(id) { return cancelled.has(id) || (abortFlag !== null && Atomics.load(abortFlag, 0) === id); }
function checkAbort(id) { if (isCancelled(id)) throw abortError(); }
const yieldLoop = () => new Promise((r) => setTimeout(r, 0));    // lets a pending 'cancel' message in (non-isolated fallback)
const now = () => performance.now();

/* ----------------------------------------------------------------------------------------------- *
 * init / load
 * ----------------------------------------------------------------------------------------------- */
// This worker is dedicated to speech inference. Count submitted WebGPU compute
// dispatches, rather than claiming GPU execution solely because device='webgpu'.
let hmpGpuAudit = null;
function hmpIsSoftwareAdapter(a) {
  return a?.isFallbackAdapter === true || a?.info?.isFallbackAdapter === true ||
    /swiftshader|llvmpipe|lavapipe|software rasterizer|basic render driver/i.test(
      [a?.info?.vendor,a?.info?.architecture,a?.info?.device,a?.info?.description].filter(Boolean).join(' '));
}
function hmpInstallGpuAudit() {
  if (hmpGpuAudit) return hmpGpuAudit;
  const audit = { dispatches:0, submits:0, hardwareAdapters:0 };
  const patches=[];
  const wrap=(proto,key,factory,optional=false)=>{
    const original=proto?.[key];
    if(typeof original!=='function') {
      if(optional)return;
      throw new Error('Cannot verify WebGPU execution: missing '+key);
    }
    const wrapped=factory(original);
    proto[key]=wrapped;
    if(proto[key]!==wrapped)throw new Error('Cannot verify WebGPU execution: '+key);
    patches.push([proto,key,original]);
  };
  try {
    // ORT's internal adapter requests may bypass its public env.adapter option.
    // Enforce a hardware adapter on those requests too.
    wrap(Object.getPrototypeOf(navigator.gpu),'requestAdapter',original=>async function(options) {
      const adapter=await original.call(this,{...options,powerPreference:'high-performance',forceFallbackAdapter:false});
      if(!adapter||hmpIsSoftwareAdapter(adapter))throw new Error('WebGPU hardware adapter unavailable (software adapter rejected).');
      audit.hardwareAdapters++;
      return adapter;
    });
    const compute=globalThis.GPUComputePassEncoder?.prototype;
    wrap(compute,'dispatchWorkgroups',original=>function(...args){const r=original.apply(this,args);audit.dispatches++;return r;});
    wrap(compute,'dispatchWorkgroupsIndirect',original=>function(...args){const r=original.apply(this,args);audit.dispatches++;return r;},true);
    wrap(globalThis.GPUQueue?.prototype,'submit',original=>function(...args){const r=original.apply(this,args);audit.submits++;return r;});
  }catch(e){
    for(const [proto,key,original] of patches.reverse()){try{proto[key]=original;}catch{}}
    throw e;
  }
  return hmpGpuAudit=audit;
}
function hmpGpuSnapshot(){return hmpGpuAudit?{...hmpGpuAudit}:null;}
function hmpRequireGpuWork(before,stage){
  if(cfg.device!=='webgpu')return;
  if(!before||!hmpGpuAudit||hmpGpuAudit.hardwareAdapters<1||
    hmpGpuAudit.dispatches<=before.dispatches||hmpGpuAudit.submits<=before.submits)
    throw new Error('GpuBroken: '+stage+' did not submit WebGPU compute work; CPU-only transcription rejected.');
}
async function webgpuInfo() {
  const r = { available: false, shaderF16: false, adapter: null, limits: null };
  try {
    if (!('gpu' in navigator)) return r;
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance', forceFallbackAdapter: false });
    if (!a) return r;
    r.fallbackAdapter = hmpIsSoftwareAdapter(a);
    if(r.fallbackAdapter)return r;
    r.available = true;
    r.shaderF16 = a.features.has('shader-f16');
    r.limits = { maxBufferSize: a.limits.maxBufferSize, maxStorageBufferBindingSize: a.limits.maxStorageBufferBindingSize };
    try { r.adapter = (a.info && (a.info.description || a.info.device || a.info.vendor)) || null; } catch (_) {}
  } catch (_) {}
  return r;
}

async function doInit(m) {
  if (m.abortBuf && !abortFlag) abortFlag = new Int32Array(m.abortBuf);
  const given = {};
  for (const k in m) if (m[k] !== undefined && m[k] !== null) given[k] = m[k];     // undefined must not override defaults
  cfg = Object.assign({
    model: 'onnx-community/whisper-large-v3-turbo',
    device: 'webgpu',     // WebGPU required unless the user explicitly chooses WASM CPU
    dtype: 'auto',        // 'auto' = q4f16 when shader-f16 else q4; or 'q4f16' | 'q4' | 'fp16' | 'q8' ... | {encoder_model, decoder_model_merged}
    numThreads: 0,        // 0 = auto: 1 for webgpu, min(4, hardwareConcurrency) for wasm
    debugGpu: false,
  }, given);
  if (cfg.debugGpu && !self.__conFwd) {
    self.__conFwd = true;                       // forward ORT / transformers.js console output (first 200 chars/line) to the host
    for (const k of ['log', 'info', 'warn', 'error']) { const f = console[k].bind(console); console[k] = (...a) => { try { log('console.' + k + ': ' + a.map(String).join(' ').slice(0, 200)); } catch (_) {} f(...a); }; }
  }
  if (cfg.debugGpu && self.GPUAdapter && !self.GPUAdapter.prototype.__dbg) {
    // diagnostics: report device loss reasons and uncaptured validation errors
    const orig = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.__dbg = true;
    GPUAdapter.prototype.requestDevice = async function (desc) {
      log('requestDevice ' + JSON.stringify({ features: desc && desc.requiredFeatures, limits: desc && desc.requiredLimits }));
      const d = await orig.call(this, desc);
      d.lost.then((i) => log('DEVICE LOST reason=' + i.reason + ' message=' + i.message));
      d.addEventListener('uncapturederror', (e) => log('UNCAPTURED ' + (e.error && e.error.message)));
      return d;
    };
  }
  const gpu = cfg.device === 'wasm' ? { available: false, shaderF16: false, adapter: null, limits: null, skipped: true } : await webgpuInfo();
  let device = cfg.device, dtype = cfg.dtype;
  if (device === 'auto') device = 'webgpu';
  if (device !== 'webgpu' && device !== 'wasm') throw new Error('Unsupported speech backend: '+device);
  if (device === 'webgpu' && !gpu.available) throw new Error(gpu.fallbackAdapter?'WebGPU returned a software adapter; choose WASM CPU explicitly or enable a hardware GPU.':'WebGPU hardware adapter is not available. Enable hardware acceleration or choose WASM CPU explicitly.');
  if (device === 'webgpu') hmpInstallGpuAudit();
  // Only these Q4 weights have a pinned byte length and SHA-256 in this handoff.
  if (dtype === 'auto') dtype = 'q4';
  if (!T) {
    // Shared hosted-storage fetch (retry + fallback sources); absent helper = plain fetch as before.
    if (!self.hmpStorage) { try { importScripts(new URL('../../hmp-storage-fetch.js?v=aab2be74', cfg.transformersUrl).href); } catch (_) {} }
    if (cfg.ortUrl) { const ort = await import(cfg.ortUrl); globalThis[Symbol.for('onnxruntime')] = ort; }   // transformers.js picks this ORT up instead of its bundled one
    T = await import(cfg.transformersUrl);
    const env = T.env;
    env.allowLocalModels = false;
    if (cfg.remoteHost) {
      env.remoteHost = cfg.remoteHost;
      env.remotePathTemplate = cfg.remotePathTemplate || '{model}/resolve/{revision}/';
    }
    env.useBrowserCache = true;
    // Keep this cache namespace separate from v191/v192, which could contain
    // responses produced while the storage URL template was malformed.
    env.cacheKey = HMP_WHISPER_CACHE;
    if (cfg.ortUrl) env.useWasmCache = false;      // external ORT loads its own mjs/wasm from the absolute urls below
    // vendored ORT wasm: absolute URLs (a Blob worker cannot resolve relative ones)
    const base = cfg.wasmBase.endsWith('/') ? cfg.wasmBase : cfg.wasmBase + '/';
    const wf = cfg.wasmFiles || { mjs: 'ort-wasm-simd-threaded.asyncify.mjs', wasm: 'ort-wasm-simd-threaded.asyncify.wasm' };
    env.backends.onnx.wasm.wasmPaths = { mjs: base + wf.mjs, wasm: base + wf.wasm };
    env.backends.onnx.wasm.numThreads = cfg.numThreads || (device === 'wasm' ? Math.max(1, Math.min(4, self.navigator && navigator.hardwareConcurrency || 2)) : 1);
    env.backends.onnx.wasm.proxy = false;
    if(device==='webgpu'){
      env.backends.onnx.webgpu.powerPreference='high-performance';
      env.backends.onnx.webgpu.forceFallbackAdapter=false;
    }
    // Validate actual model downloads and allow fallback to the official source.
    const f0 = env.fetch || globalThis.fetch.bind(globalThis);
    env.fetch = (input, init) => hmpWhisperFetch(f0, input, init);

  }
  cfg.device = device; cfg.dtype = dtype;
  loadedInfo = {
    model: cfg.model, device, dtype, webgpu: gpu, transformersVersion: T.env && T.env.version || null,
    crossOriginIsolated: self.crossOriginIsolated === true,
  };
  return loadedInfo;
}

async function ensureLoaded(id) {
  if (pipe) return 0;
  const t0 = now();
  const dt = typeof cfg.dtype === 'string'
    ? { encoder_model: cfg.dtype, decoder_model_merged: cfg.dtype }
    : cfg.dtype;
  const files = {};
  // with an external ORT (cfg.ortUrl) transformers.js cannot enumerate devices: pass the execution provider explicitly
  const ext = {
    device: cfg.ortUrl ? 'auto' : cfg.device,
    session_options: { executionProviders: [cfg.device === 'webgpu' ? 'webgpu' : 'wasm'] }
  };
  pipe = await T.pipeline('automatic-speech-recognition', cfg.model, {
    ...ext,
    dtype: dt,
    progress_callback: (p) => {
      if (p.status === 'progress' && p.file) files[p.file] = { loaded: p.loaded, total: p.total };
      if (p.status === 'progress' || p.status === 'done' || p.status === 'ready' || p.status === 'initiate' || p.status === 'download') {
        let loaded = 0, total = 0;
        for (const k in files) { loaded += files[k].loaded; total += files[k].total; }
        post({ type: 'loadprogress', id, status: p.status, file: p.file || null, loaded, total });
      }
    },
  });
  log('Whisper session created with requested backend '+cfg.device+(loadedInfo.webgpu?.adapter?' ('+loadedInfo.webgpu.adapter+')':''));
  loadedInfo.loadMs = now() - t0;
  loadedInfo.networkBytes = fetchedBytes;
  loadedInfo.networkFiles = Object.assign({}, fetchedFiles);
  return loadedInfo.loadMs;
}

async function doDispose() {
  gpuVerified = false;
  if (pipe) {
    try { await pipe.dispose(); } catch (_) {}
    pipe = null;
  }
}

/* ----------------------------------------------------------------------------------------------- *
 * VAD: RMS-energy based voiced-region detection on the vocal stem
 * ----------------------------------------------------------------------------------------------- */
function frameEnergyDb(audio, hopMs, winMs) {
  const hop = Math.round(SR * hopMs / 1000), win = Math.round(SR * winMs / 1000);
  const n = Math.max(1, Math.ceil(audio.length / hop));
  const db = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const s0 = f * hop;
    let acc = 0;
    const count = Math.min(win, audio.length - s0);
    for (let i = 0; i < count; i++) { const v = audio[s0 + i]; acc += v * v; }
    db[f] = 10 * Math.log10(acc / Math.max(1, count) + 1e-12);
  }
  return { db, hop, win, hopSec: hop / SR };
}

function percentile(arr, p) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

/** returns [{start,end,rmsDb}] in seconds; also returns the energy envelope used */
function planSegments(audio, o) {
  const { db, hopSec } = frameEnergyDb(audio, o.vadHopMs, o.vadWinMs);
  const n = db.length;
  const peak = percentile(db, 0.98);
  const thr = Math.max(o.vadAbsDb, peak - o.vadRelDb);
  const act = new Uint8Array(n);
  for (let i = 0; i < n; i++) act[i] = db[i] > thr ? 1 : 0;
  // fill short gaps
  const gap = Math.round(o.silenceSec / hopSec);
  let runs = [];
  let i = 0;
  while (i < n) {
    if (!act[i]) { i++; continue; }
    let j = i; while (j < n && act[j]) j++;
    if (runs.length && i - runs[runs.length - 1][1] < gap) runs[runs.length - 1][1] = j;
    else runs.push([i, j]);
    i = j;
  }
  // smoothed envelope for cut-point search (0.3 s moving mean of linear power in dB)
  const sm = smoothDb(db, Math.round(0.3 / hopSec));
  const maxF = Math.round(o.maxSegSec / hopSec);
  const minF = Math.round(o.minSegSec / hopSec);
  const out = [];
  for (const [a0, b0] of runs) {
    let a = a0; const b = b0;
    while (b - a > maxF) {
      // cut at the quietest point in the last 40% of the allowed window
      const lo = a + Math.round(maxF * 0.6), hi = a + maxF;
      let best = lo, bv = Infinity;
      for (let k = lo; k < hi; k++) if (sm[k] < bv) { bv = sm[k]; best = k; }
      out.push([a, best]); a = best;
    }
    out.push([a, b]);
  }
  const segs = [];
  const total = audio.length / SR;
  for (let k = 0; k < out.length; k++) {
    const [a, b] = out[k];
    // Keep a short but strong tail/isolated phrase instead of discarding it solely by duration.
    if (b - a < minF) {
      if (b-a < Math.ceil(.20 / hopSec)) continue;
      let pk = -Infinity; for (let k=a;k<b;k++) pk=Math.max(pk,db[k]);
      if (pk < thr + 8) continue;
    }
    let s = a * hopSec - o.padSec, e = b * hopSec + o.padSec;
    // do not overlap neighbours
    const prevEnd = segs.length ? segs[segs.length - 1].end : 0;
    s = Math.max(s, prevEnd, 0); e = Math.min(e, total);
    if (e - s < 0.20) continue;
    let acc = 0, cnt = 0;
    for (let f = a; f < b; f++) { if (db[f] > thr) { acc += Math.pow(10, db[f] / 10); cnt++; } }
    segs.push({ start: s, end: e, rmsDb: cnt ? 10 * Math.log10(acc / cnt) : -99 });
  }
  const activeFrac = act.reduce((x, y) => x + y, 0) / n;
  return { segs, db, sm, hopSec, thr, peak, activeFrac };
}

function smoothDb(db, w) {
  const n = db.length, out = new Float32Array(n);
  const half = Math.max(1, w >> 1);
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + Math.pow(10, db[i] / 10);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half), b = Math.min(n, i + half + 1);
    out[i] = 10 * Math.log10((pre[b] - pre[a]) / (b - a) + 1e-12);
  }
  return out;
}

/** snap time t (s) to the quietest point within +-radius s of the envelope */
function snapTime(t, env, radius) {
  const f0 = Math.round(t / env.hopSec), r = Math.round(radius / env.hopSec);
  let best = Math.min(env.sm.length - 1, Math.max(0, f0)), bv = Infinity;
  for (let k = Math.max(0, f0 - r); k <= Math.min(env.sm.length - 1, f0 + r); k++) {
    const v = env.sm[k] + 0.0005 * Math.abs(k - f0) * 100; // tiny bias towards the original time
    if (v < bv) { bv = v; best = k; }
  }
  return best * env.hopSec;
}

/* ----------------------------------------------------------------------------------------------- *
 * text post-processing: junk / hallucination filtering
 * ----------------------------------------------------------------------------------------------- */
const NOTE_RE = /[♪♫♬♩\u{1D160}\u{1F3B5}\u{1F3B6}]/gu;      // music-note symbols
// phrases whisper invents on silence / music (matched on the whole, normalised line)
const JUNK_ALWAYS = [
  /^(thanks?|thank you)( so much| very much)?( for| 4)? (watching|listening|viewing|your attention|joining)( this video| the video| us)?( and see you next time)?$/,
  /^(please |don't forget to |do not forget to )?(like,? )?(and |& )?subscribe( to (my|the|our) channel)?( and (hit|click) the bell)?( for more)?$/,
  /^(see you|bye)( bye)?( in| on| at)?( the)? (next|later)( time| video)?$/,
  /^subtitles? (by|from|made by).*$/, /^(captions?|transcribed|translated) by.*$/, /amara\.org/, /^(www\.|https?:)/,
  /^(\[|\()?(music|applause|laughter|singing|silence|instrumental|no speech|inaudible|blank_audio)(\]|\))?$/,
  /^(\[|\()?(音楽|박수|음악|음악 소리|拍手|笑い)(\]|\))?$/,
  /ご視聴(ありがとう|ください)/, /チャンネル登録/, /最後まで(ご視聴|見て)/,
  /字幕(由|by|制作|提供)/, /请不吐?点赞|订阅|转发打赏/, /谢谢观看/,
  /시청해 주셔서 감사합니다/, /구독과 좋아요/, /좋아요와 구독/, /한글자막/, /자막 제공/, /MBC 뉴스/,
  /^(다음 영상에서 만나요|다음 시간에 만나요)$/,
];
// short phrases that can be real lyrics: dropped only when confidence is low or they stand alone on a short segment
const JUNK_WEAK = [
  /^(thank you|thanks)( very much| so much)?$/, /^(bye|goodbye|bye bye|okay|ok|yeah|hmm+|uh+|um+|you)$/,
  /^네$/, /^감사합니다$/, /^ありがとう(ございます)?$/, /^ありがとうございました$/,
];

function normForJunk(t) {
  return t.toLowerCase().replace(NOTE_RE, ' ').replace(/[.,!?;:"'‘’“”。、！？~\-…]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanText(t) {
  t = t.replace(NOTE_RE, ' ').replace(/\s+/g, ' ').trim();
  // sound-effect tags like [Music] (Applause) [음악] are not lyrics
  t = t.replace(/[\[\(]\s*(music|applause|laughter|silence|singing|instrumental|음악|박수|音楽|拍手)\s*[\]\)]/gi, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

/** collapses runaway repetition ("la la la la la la ...") to at most `keep` repeats; returns {text, collapsed} */
function collapseRepeats(text, keep) {
  keep = keep || 3;
  // word-level (space separated languages)
  const w = text.split(' ');
  let out = [], collapsed = false;
  for (let unit = 1; unit <= 6; unit++) {
    out = []; let i = 0; let did = false;
    while (i < w.length) {
      let rep = 1;
      while (i + (rep + 1) * unit <= w.length && sameSlice(w, i, i + rep * unit, unit)) rep++;
      if (rep > Math.max(keep, 4)) {
        for (let r = 0; r < keep; r++) for (let u = 0; u < unit; u++) out.push(w[i + r * unit + u]);
        i += rep * unit; did = true;
      } else { out.push(w[i]); i++; }
    }
    if (did) { collapsed = true; w.length = 0; w.push(...out); }
  }
  let s = w.join(' ');
  // character-level (CJK has no spaces): any 2..12 char unit repeated > 6 times in a row
  s = s.replace(/(.{2,12}?)\1{6,}/gsu, (m, u) => { collapsed = true; return u.repeat(keep); });
  return { text: s, collapsed };
}
function sameSlice(w, a, b, n) { for (let k = 0; k < n; k++) if (w[a + k] !== w[b + k]) return false; return true; }

/** cheap compression ratio: utf8 bytes / (LZ-ish distinct 4-gram coverage) -- see compressionRatio */
function compressionRatio(text) {
  // uses distinct-substring counting as a gzip proxy (no async CompressionStream needed)
  const s = text; if (s.length < 24) return 1;
  const seen = new Set(); let novel = 0; const K = 4;
  for (let i = 0; i + K <= s.length; i++) { const g = s.substr(i, K); if (!seen.has(g)) { seen.add(g); novel++; } }
  return (s.length - K + 1) / Math.max(1, novel);
}

/* ----------------------------------------------------------------------------------------------- *
 * whisper helpers
 * ----------------------------------------------------------------------------------------------- */
function makeCapture() {
  // collects log-prob of each greedy-chosen token; stays LAST in the list so it sees the final (processed) logits
  const st = { sum: 0, n: 0, min: 0, loop: false };
  const capture = (ids, logits) => {
    const d = logits.data; let mx = -Infinity;
    for (let i = 0; i < d.length; i++) if (d[i] > mx) mx = d[i];
    let s = 0; for (let i = 0; i < d.length; i++) s += Math.exp(d[i] - mx);
    const lp = -Math.log(s);
    st.sum += lp; st.n++; if (lp < st.min) st.min = lp;
    return logits;
  };
  const list = [capture];
  list.push = function (...items) { this.splice(this.length - 1, 0, ...items); return this.length; };
  return { list, st };
}

async function detectLanguage(seg, candidates, id) {
  const model = pipe.model, proc = pipe.processor;
  const gc = model._prepare_generation_config(null, {});   // WhisperGenerationConfig with lang_to_id
  const l2id = gc.lang_to_id;                       // {"<|en|>": 50259, ...}
  const sot = gc.decoder_start_token_id;
  if (!l2id) throw new Error('no lang_to_id; model.generation_config keys=' + JSON.stringify(Object.keys(model.generation_config || {})) + ' configs=' + JSON.stringify(Object.keys(model.configs || {})) + ' gc=' + JSON.stringify(Object.keys(gc)));
  const feats = (await proc(seg)).input_features;
  let snap = null;
  const cap = (ids, logits) => { if (!snap) snap = Float32Array.from(logits.data); return logits; };
  await model.generate({ inputs: feats, decoder_input_ids: [sot], max_new_tokens: 1, logits_processor: [cap] });
  checkAbort(id);
  const keys = Object.keys(l2id).filter((k) => !candidates || candidates.includes(k.replace(/[<|>]/g, '')));
  let mx = -Infinity;
  for (const k of keys) mx = Math.max(mx, snap[l2id[k]]);
  let z = 0; const p = {};
  for (const k of keys) { p[k] = Math.exp(snap[l2id[k]] - mx); z += p[k]; }
  for (const k of keys) p[k] /= z;
  return p;
}

/** WebGPU smoke test: broken devices (lost / zeroed buffers) give a uniform or NaN language distribution */
function checkGpuProbs(p) {
  const v = Object.values(p).sort((a, b) => b - a);
  const ok = v.length && isFinite(v[0]) && (v[0] > 0.3 || (v[0] > 0.05 && v[0] - (v[1] || 0) > 1e-3));
  if (!ok) { const e = new Error('GpuBroken: WebGPU produced invalid output (language top-1 ' + v[0] + ')'); e.name = 'GpuBroken'; throw e; }
  gpuVerified = true;
}

function addTo(acc, p) { for (const k in p) acc[k] = (acc[k] || 0) + p[k]; }

/** one whisper call on audio[seg.start..seg.end]; returns lines in absolute seconds (not yet filtered) */
async function asrOnce(id, audio, seg, plan, language, o, extra) {
  // Use the real integer sample offset, not the nominal VAD time.
  const lo = Math.max(0, Math.round(seg.start * SR)), hi = Math.min(audio.length, Math.round(seg.end * SR));
  const a = audio.subarray(lo, hi), origin = lo / SR, segDur = a.length / SR;
  const cap = makeCapture();
  const gpuBefore=hmpGpuSnapshot();
  const out = await pipe(a, Object.assign({
    language, task: o.task, return_timestamps: !!o.returnTimestamps,
    max_new_tokens: o.maxNewTokens, num_beams: 1, do_sample: false,
    logits_processor: cap.list,
    stopping_criteria: [(ids) => ids.map(() => isCancelled(id))],
  }, extra || {}));
  checkAbort(id);
  hmpRequireGpuWork(gpuBefore,'Whisper inference');
  const avgLogprob = cap.st.n ? cap.st.sum / cap.st.n : 0;
  const chunks = o.returnTimestamps && out.chunks?.length ? out.chunks : [{text: out.text, timestamp: [null,null]}];
  const lines = [];
  for (let k=0;k<chunks.length;k++) {
    const c=chunks[k], stamp=c.timestamp||[], next=chunks[k+1]?.timestamp?.[0];
    const hasStart=Number.isFinite(stamp[0]), hasEnd=Number.isFinite(stamp[1]);
    const s=Math.max(0,Math.min(segDur,hasStart?stamp[0]:(lines.at(-1)?.end-origin||0)));
    const e=Math.max(s,Math.min(segDur,hasEnd?stamp[1]:(Number.isFinite(next)?next:segDur)));
    if (e<=s || !String(c.text||'').trim()) continue;
    lines.push({start:origin+s,end:origin+e,text:c.text,avgLogprob,segDur,
      timing:hasStart&&hasEnd?'model':'estimated'});
  }
  // Never extend a lyric to a VAD edge or fill silence between two lyric lines.
  // A model timestamp is quantized at 20 ms; it is not a verified vocal onset.
  const hitMax = cap.st.n >= o.maxNewTokens - 1;
  // degenerate = runaway generation: no EOS, repetition loop, or the same line many times in a row
  let sameRun = 1, maxSame = 1;
  for (let k = 1; k < lines.length; k++) {
    sameRun = normForJunk(lines[k].text) === normForJunk(lines[k - 1].text) ? sameRun + 1 : 1;
    if (sameRun > maxSame) maxSame = sameRun;
  }
  const degenerate = hitMax || compressionRatio(out.text) > o.maxCompression || maxSame >= 4;
  return { lines, text: out.text, avgLogprob, tokens: cap.st.n, degenerate };
}

/** whisper on a segment; on degenerate output the segment is split at its quietest point and both halves are retried */
async function transcribeSegment(id, audio, seg, plan, language, o, depth) {
  let r = await asrOnce(id, audio, seg, plan, language, o);
  if (!r.degenerate) return Object.assign(r, { split: false });
  const dur = seg.end - seg.start;
  if (depth === 0 && dur >= 8) {
    const f0 = Math.round((seg.start + dur * 0.3) / plan.hopSec), f1 = Math.round((seg.start + dur * 0.7) / plan.hopSec);
    let best = f0, bv = Infinity;
    for (let k = f0; k <= f1 && k < plan.sm.length; k++) if (plan.sm[k] < bv) { bv = plan.sm[k]; best = k; }
    const cut = best * plan.hopSec;
    const A = await transcribeSegment(id, audio, { start: seg.start, end: cut, rmsDb: seg.rmsDb }, plan, language, o, 1);
    const B = await transcribeSegment(id, audio, { start: cut, end: seg.end, rmsDb: seg.rmsDb }, plan, language, o, 1);
    return {
      lines: A.lines.concat(B.lines), text: (A.text + ' ' + B.text).trim(), avgLogprob: (A.avgLogprob + B.avgLogprob) / 2,
      tokens: A.tokens + B.tokens, degenerate: A.degenerate || B.degenerate, split: true,
    };
  }
  // still degenerate: keep at most 2 identical consecutive lines
  const out = [];
  let run = 0;
  for (const L of r.lines) {
    const prev = out[out.length - 1];
    run = prev && normForJunk(prev.text) === normForJunk(L.text) ? run + 1 : 1;
    if (run <= 2) out.push(L);
  }
  r.lines = out;
  return Object.assign(r, { split: false });
}

/** re-transcribes over-long lines in shorter pieces whose cut points sit on the quietest spots of the vocal envelope */
async function refineLongLines(id, audio, seg, res, plan, language, o) {
  if (!res.lines.some((L) => L.end - L.start > o.maxLineSec)) return res;
  const out = []; let tokens = res.tokens, did = false;
  for (const L of res.lines) {
    const d = L.end - L.start;
    if (d <= o.maxLineSec) { out.push(L); continue; }
    const n = Math.max(2, Math.min(Math.floor(d / 3), Math.round(d / (o.maxLineSec * 0.7))));
    const cuts = [L.start];
    for (let i = 1; i < n; i++) {
      // cut only at a real pause: the quietest point near the ideal position, at least cutMinDipDb below the loudest point around it
      const t = L.start + d * i / n, rad = Math.min(2.0, 0.35 * d / n);
      const f0 = Math.max(0, Math.round((t - rad) / plan.hopSec)), f1 = Math.min(plan.sm.length - 1, Math.round((t + rad) / plan.hopSec));
      let best = f0, bv = Infinity, pk = -Infinity;
      for (let k = f0; k <= f1; k++) { if (plan.sm[k] < bv) { bv = plan.sm[k]; best = k; } if (plan.sm[k] > pk) pk = plan.sm[k]; }
      const tc = best * plan.hopSec;
      if (pk - bv >= o.cutMinDipDb && tc - cuts[cuts.length - 1] >= 2.5 && L.end - tc >= 2.5) cuts.push(tc);
    }
    cuts.push(L.end);
    if (cuts.length < 3) { out.push(L); continue; }       // no usable pause: keep the long line as whisper gave it
    const alternatives=[];
    for (let k = 0; k + 1 < cuts.length; k++) {
      checkAbort(id);
      const r = await asrOnce(id, audio, { start: cuts[k], end: cuts[k + 1], rmsDb: seg.rmsDb }, plan, language, o);
      tokens += r.tokens;
      if (!r.degenerate) alternatives.push(...r.lines);
    }
    const text=alternatives.map(x=>x.text).join(' ');
    if(alternatives.length>1 && lineSimilarity(text,L.text)>=.70 &&
       alternatives.every(x=>x.avgLogprob>=o.logprobThreshold) &&
       Math.max(...alternatives.map(x=>x.end-x.start)) < d-.20){
      out.push(...alternatives);did=true;
    }else out.push(L);
  }
  if (!did) return res;
  return Object.assign({}, res, { lines: out, tokens, refined: true });
}

// Decode with real audio on both sides of a planned seam. No zero padding offset.
function inferenceWindow(core, total, o) {
  const pad=Math.min(1.9,Math.max(0,Number(o.overlapSec)||0));
  return {...core,start:Math.max(0,core.start-pad),end:Math.min(total,core.end+pad)};
}
function lineKey(t) { return String(t||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,''); }
function lineSimilarity(a,b) {
  a=lineKey(a);b=lineKey(b);if(a===b)return 1;if(!a.length||!b.length)return 0;
  if(a.length>512||b.length>512)return 0;
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]!==b[j-1]));prev=row;}
  return 1-prev[b.length]/Math.max(a.length,b.length);
}
// Keep legitimate repetition at distinct times; only reconcile hypotheses from different windows.
function mergeWindowLines(lines) {
  const out=[];
  for(const L of lines.sort((a,b)=>a.start-b.start||a.windowIndex-b.windowIndex)){
    let duplicate=-1;
    for(let k=out.length-1;k>=0;k--){
      const P=out[k];if(P.start<L.start-30)break;if(P.end<L.start-.05)continue;
      if(P.windowIndex===L.windowIndex)continue;
      const shared=Math.min(P.end,L.end)-Math.max(P.start,L.start);
      const short=Math.min(P.end-P.start,L.end-L.start);
      const pk=lineKey(P.text),lk=lineKey(L.text);
      let pref=0;while(pref<Math.min(pk.length,lk.length)&&pk[pref]===lk[pref])pref++;
      const similar=lineSimilarity(P.text,L.text)>=.80 ||
        (pref>=4 && pref>=.50*Math.min(pk.length,lk.length) && shared>=.75*short);
      if(shared>0 && shared>=.50*short && similar){duplicate=k;break;}
    }
    if(duplicate<0)out.push(L);
    else {
      const P=out[duplicate],score=x=> (x.timing==='model'?1:0)+Math.min(2,x.contextMargin||0)*.15+(x.avgLogprob||0);
      if(score(L)>score(P))out[duplicate]=L;
    }
  }
  return out.sort((a,b)=>a.start-b.start);
}
function selectWindowLines(lines,core,window,index) {
  return lines.filter(L=>{const mid=(L.start+L.end)/2;return mid>=core.start-1e-6 && mid<core.end+1e-6;})
    .map(L=>({...L,windowIndex:index,contextMargin:Math.min(L.start-window.start,window.end-L.end)}));
}
/* ----------------------------------------------------------------------------------------------- *
 * main job
 * ----------------------------------------------------------------------------------------------- */
async function doRun(id, audio, userOpts) {
  const o = Object.assign({}, DEFAULT_OPTS, userOpts || {});
  curRunId = id;
  const meta = { opts: o, timings: {}, dropped: [], segments: [], language: null, languageProbs: null };
  const T0 = now();
  const dur = audio.length / SR;
  meta.durationSec = dur;

  // 1) VAD
  post({ type: 'progress', id, stage: 'vad', done: 0, total: 1, fraction: 0 });
  let t0 = now();
  const plan = planSegments(audio, o);
  meta.timings.vadMs = now() - t0;
  meta.vad = { thresholdDb: plan.thr, peakDb: plan.peak, activeFraction: plan.activeFrac, segments: plan.segs.length };
  checkAbort(id);
  if (!plan.segs.length) { meta.timings.totalMs = now() - T0; return { lines: [], meta }; }

  // 2) load model (lazy; cached by the browser after the first download)
  t0 = now();
  post({ type: 'progress', id, stage: 'load', done: 0, total: 1, fraction: 0 });
  await ensureLoaded(id);
  meta.timings.loadMs = now() - t0;
  meta.model = Object.assign({}, loadedInfo);
  checkAbort(id);

  // 3) language: detect once on the loudest segments, then force it for the whole song
  let language = o.language;
  if (cfg.device === 'webgpu' && !gpuVerified && language) {
    const s0 = plan.segs.reduce((m, s) => (s.rmsDb > m.rmsDb ? s : m), plan.segs[0]);
    checkGpuProbs(await detectLanguage(audio.subarray(Math.round(s0.start * SR), Math.round(s0.end * SR)), null, id));
  }
  if (language) {
    meta.language = language; meta.languageSource = 'override';
  } else {
    t0 = now();
    const order = plan.segs.map((s, i) => ({ s, i, w: (s.end - s.start >= 4 ? 1 : 0) * 1000 + s.rmsDb }))
      .sort((a, b) => b.w - a.w).slice(0, Math.max(1, o.detectSegments));
    const acc = {};
    for (let k = 0; k < order.length; k++) {
      post({ type: 'progress', id, stage: 'language', done: k, total: order.length, fraction: k / order.length });
      const s = order[k].s;
      const p = await detectLanguage(audio.subarray(Math.round(s.start * SR), Math.round(s.end * SR)), o.languageCandidates, id);
      if (cfg.device === 'webgpu' && !gpuVerified) checkGpuProbs(p);
      addTo(acc, p);
    }
    let best = null, bp = -1, z = 0;
    for (const k in acc) z += acc[k];
    const probs = {};
    for (const k in acc) { probs[k.replace(/[<|>]/g, '')] = acc[k] / z; if (acc[k] > bp) { bp = acc[k]; best = k; } }
    language = best.replace(/[<|>]/g, '');
    meta.language = language; meta.languageSource = 'auto';
    meta.languageProbs = Object.fromEntries(Object.entries(probs).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => [k, +v.toFixed(3)]));
    meta.timings.languageMs = now() - t0;
  }
  checkAbort(id);

  // 4) transcribe every segment (no conditioning on previous text: each call is independent)
  const lines = [];
  const totalDur = plan.segs.reduce((a, s) => a + (s.end - s.start), 0);
  let doneDur = 0;
  t0 = now();
  for (let si = 0; si < plan.segs.length; si++) {
    await yieldLoop();
    checkAbort(id);
    const seg = plan.segs[si];
    const ts0 = now();
    const inputWindow = inferenceWindow(seg,dur,o);
    let res = await transcribeSegment(id, audio, inputWindow, plan, language, o, 0);
    if (o.maxLineSec > 0 && !res.degenerate && res.avgLogprob >= o.weakLogprob && res.text.replace(/\s/g, '').length >= 12) res = await refineLongLines(id, audio, inputWindow, res, plan, language, o);
    const dropped=[];
    const filterCandidate=(r,win)=>{
      const kept=[];
      for(const original of selectWindowLines(r.lines,seg,win,si)){
        const L={...original};
        const reason=filterLine(L,L.avgLogprob,L.segDur,r.lines.length,o);
        if(reason){if(o.keepDropped)dropped.push({start:L.start,end:L.end,text:L.text,reason});continue;}
        kept.push(L);
      }
      return kept;
    };
    let kept=filterCandidate(res,inputWindow), retried=false;
    const poor=kept.length===0||res.degenerate||res.avgLogprob<-.65||
      kept.some(L=>L.timing!=='model'||L.end-L.start>Math.max(10,o.maxLineSec));
    // The overlapping context can introduce a hallucination or a very long
    // timestamp. Retry without context rather than silently losing the core.
    if(poor && (inputWindow.start<seg.start-.05||inputWindow.end>seg.end+.05)){
      checkAbort(id);
      const alt=await transcribeSegment(id,audio,seg,plan,language,o,0);
      const other=filterCandidate(alt,seg);
      const score=(lines,r)=>lines.length? (r.avgLogprob||0) - (r.degenerate?.8:0) -
        .04*lines.reduce((sum,L)=>sum+Math.max(0,L.end-L.start-10),0) -
        .25*lines.filter(L=>L.timing!=='model').length: -Infinity;
      if(other.length && (!kept.length||score(other,alt)>score(kept,res)+.02)){
        res=alt;kept=other;
      }
      retried=true;
    }
    if(o.keepDropped)meta.dropped.push(...dropped);
    const segInfo={start:seg.start,end:seg.end,rmsDb:+seg.rmsDb.toFixed(1),avgLogprob:+res.avgLogprob.toFixed(3),tokens:res.tokens,
      ms:Math.round(now()-ts0),degenerate:res.degenerate,split:res.split,refined:!!res.refined,contextRetried:retried,raw:res.text};
    meta.segments.push(segInfo);
    log('seg '+si+' ['+seg.start.toFixed(1)+'-'+seg.end.toFixed(1)+'] '+segInfo.ms+' ms, '+segInfo.tokens+' tok, lp '+segInfo.avgLogprob+(retried?' (context retry)':''));
    for (const L of kept) lines.push(L);
    doneDur += seg.end - seg.start;
    post({ type: 'progress', id, stage: 'transcribe', done: si + 1, total: plan.segs.length, fraction: doneDur / totalDur, newLines: kept.map((l) => ({ start: l.start, end: l.end, text: l.text })) });
  }
  meta.timings.asrMs = now() - t0;

  // 5) final tidy: merge accidental exact duplicates that touch (hallucination echo), sort, round
  const final = [];
  const reconciled = mergeWindowLines(lines);
  meta.timing = {modelLines:reconciled.filter(L=>L.timing==="model").length,estimatedLines:reconciled.filter(L=>L.timing!=="model").length,longLines:reconciled.filter(L=>L.end-L.start>10).length,overlappingLines:reconciled.filter((L,i)=>i>0&&L.start<reconciled[i-1].end-.02).length};
  for (const L of reconciled) {
    const p = final[final.length - 1];
    if (p && p.text === L.text && L.start - p.end < 0.05 && /^(thank|bye)/i.test(L.text)) { p.end = L.end; continue; }
    let txt = o.capitalize ? L.text.replace(/^([a-z])/, (m) => m.toUpperCase()) : L.text;
    if (o.capitalize && language === 'en') txt = txt.replace(/\bi\b(?=$|[\s,.!?;:'’-])/g, 'I');   // whisper's lowercase-only mode writes "i"

    final.push({ start: +L.start.toFixed(3), end: +L.end.toFixed(3), text: txt, timing:L.timing });
  }
  meta.timings.totalMs = now() - T0;
  meta.rtf = meta.timings.asrMs / 1000 / dur;
  if(cfg.device==='webgpu'){
    meta.gpuExecution={...hmpGpuSnapshot(),verified:true};
    log('Verified WebGPU compute: '+meta.gpuExecution.dispatches+' dispatches, '+meta.gpuExecution.submits+' submissions');
  }
  return { lines: final, meta };
}

/** returns a reason string if the line must be dropped, else null. Mutates L.text (cleaned). */
function filterLine(L, avgLogprob, segDur, nLines, o) {
  let t = cleanText(L.text || '');
  if (!t) return 'empty/music-note only';
  const col = collapseRepeats(t, 3);
  t = col.text;
  L.text = t;
  const alnum = t.replace(/[\s\p{P}\p{S}]/gu, '');
  if (!alnum) return 'punctuation only';
  if (avgLogprob < o.logprobThreshold) return 'low logprob ' + avgLogprob.toFixed(2);
  const cr = compressionRatio(t);          // after collapsing: only long texts that are still repetitive are real loops
  if (cr > o.maxCompression && t.length >= 40) return 'repetition loop (cr ' + cr.toFixed(1) + ')';
  if (col.collapsed && avgLogprob < o.weakLogprob) return 'collapsed loop + weak';
  if (o.filterJunk) {
    const nt = normForJunk(t);
    const tl = t.toLowerCase();
    for (const re of JUNK_ALWAYS) if (re.test(nt) || re.test(tl)) return 'junk phrase';
    const alone = nLines === 1 && segDur < 6;
    const held = (L.end - L.start) >= 3.5;   // a 1-2 word filler "held" for 3.5+ s is whisper filling an instrumental gap
    for (const re of JUNK_WEAK) if (re.test(nt) && (avgLogprob < o.weakLogprob || alone || held)) return 'weak junk phrase';
  }
  return null;
}

/* ----------------------------------------------------------------------------------------------- *
 * message loop
 * ----------------------------------------------------------------------------------------------- */
self.onmessage = async (ev) => {
  const m = ev.data;
  if (!m || !m.type) return;
  if (m.type === 'cancel') { cancelled.add(m.id); return; }
  try {
    if (m.type === 'init') {
      const info = await doInit(m);
      post({ type: 'inited', id: m.id, info });
    } else if (m.type === 'run') {
      if (!cfg) throw new Error('init first');
      let res;
      try { res = await doRun(m.id, m.audio, m.opts); }
      finally { if ((m.opts && m.opts.release === false) ? false : DEFAULT_OPTS.release) await doDispose(); }
      post({ type: 'result', id: m.id, lines: res.lines, meta: res.meta });
    } else if (m.type === 'dispose') {
      await doDispose();
      post({ type: 'disposed', id: m.id });
    }
  } catch (err) {
    post({ type: 'error', id: m.id, name: err && err.name || 'Error', message: String(err && err.message || err), stack: err && err.stack });
  } finally {
    cancelled.delete(m.id);
  }
};
