(()=>{const modules={"./reverse-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// HMP GPU selection.  Probe every adapter the browser exposes (high-performance, low-power, default request),
// classify it, choose one (discrete first) and make EVERY worker use that same GPU: a GPUAdapter cannot be sent
// to another worker, so sub-workers get {opt,key} and must obtain an adapter whose description matches `key`.
function hmpGpuDescribe(adapter, opt) {
 const i = adapter.info || {}, l = adapter.limits || {};
 const info = { vendor: i.vendor || '', architecture: i.architecture || '', device: i.device || '', description: i.description || '', type: i.type || '', fallback: !!(i.isFallbackAdapter || adapter.isFallbackAdapter) };
 const limits = { maxBufferSize: l.maxBufferSize, maxStorageBufferBindingSize: l.maxStorageBufferBindingSize, maxComputeWorkgroupStorageSize: l.maxComputeWorkgroupStorageSize, maxComputeInvocationsPerWorkgroup: l.maxComputeInvocationsPerWorkgroup, maxStorageBuffersPerShaderStage: l.maxStorageBuffersPerShaderStage };
 const features = ['shader-f16', 'subgroups', 'timestamp-query'].filter(f => adapter.features?.has(f));
 const name = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'unidentified GPU';
 // limits/features are part of the key so two GPUs with empty info strings are still told apart
 const key = JSON.stringify([info.vendor, info.architecture, info.device, info.description, info.fallback, limits.maxBufferSize, limits.maxStorageBufferBindingSize, limits.maxComputeWorkgroupStorageSize, limits.maxComputeInvocationsPerWorkgroup, features.join()]);
 return { opt: opt || '', info, limits, features, name, key, cls: hmpGpuClassify(info) };
}
// discrete | integrated | software | unknown.  WebGPU exposes no VRAM size and no "discrete" flag (Chrome's non-standard
// info.type exists only with chrome://flags/#enable-webgpu-developer-features), so vendor/architecture/description text.
function hmpGpuClassify(info) {
 const t = String(info.type || '').toLowerCase(), s = [info.vendor, info.architecture, info.device, info.description].join(' ').toLowerCase();
 if (info.fallback || /\bcpu\b/.test(t) || /swiftshader|llvmpipe|lavapipe|softpipe|basic render|\bwarp\b|^\s*microsoft\b/.test(s)) return 'software';
 if (/discrete/.test(t)) return 'discrete';
 if (/integrated/.test(t)) return 'integrated';
 if (/intel/.test(s)) return /xe-?2?-?hpg|\bdg2\b|alchemist|battlemage|arc(\(tm\))?\s*(pro\s*)?[ab]\d{2,3}/.test(s) ? 'discrete' : 'integrated';   // Arc A/B-series cards; "Arc Graphics" in Core Ultra is integrated
 if (/apple|qualcomm|adreno|\barm\b|mali|imagination|powervr|broadcom|tegra/.test(s)) return 'integrated';
 if (/nvidia|geforce|quadro|\brtx\b|\bgtx\b|tesla/.test(s)) return 'discrete';
 if (/\bamd\b|\bati\b|radeon/.test(s)) {
  if (/radeon(\(tm\))?\s*(\d{3}m\b|graphics|vega\s*\d+\s*graphics)|\b\d{3}m\b|8060s|8050s|8040s|\bvangogh|rembrandt|phoenix|raphael|renoir|cezanne|strix/.test(s)) return 'integrated';
  if (/rx\s*\d|radeon\s*pro|\bw\d{4}|instinct/.test(s)) return 'discrete';
  return 'unknown';   // AMD with only vendor + architecture (Chrome's default): APU and card look the same
 }
 return 'unknown';
}
async function hmpSelectAdapter(want) {
 if (!navigator.gpu) return { adapter: null, reason: 'navigator.gpu unavailable in this worker' };
 const opts = ['high-performance', 'low-power', ''];
 const get = async o => { try { return await navigator.gpu.requestAdapter(o ? { powerPreference: o } : undefined); } catch { return null; } };
 if (want && want.key) {   // sub-worker / re-acquire: must land on the SAME GPU that was chosen
  for (const o of [want.opt, ...opts.filter(x => x !== want.opt)]) { const a = await get(o); if (a && hmpGpuDescribe(a, o).key === want.key) return { adapter: a, pick: want }; }
  return { adapter: null, reason: 'could not obtain the selected GPU (' + want.name + ') in this worker' };
 }
 const seen = [];
 for (const o of opts) {
  const a = await get(o); if (!a) continue;
  const g = hmpGpuDescribe(a, o), same = seen.find(x => x.key === g.key);
  if (same) { same.opts.push(o || 'default'); continue; }
  g.adapter = a; g.opts = [o || 'default']; seen.push(g);
 }
 if (!seen.length) return { adapter: null, reason: 'browser returned no GPU adapter' };
 // How capable is each GPU?  Short FP32 compute test on a SEPARATE adapter object of the same GPU (an adapter that
 // created a device cannot be handed to ORT any more).  Names are often hidden (Firefox: empty adapter.info), and
 // then this number is what tells the integrated and the discrete GPU apart.
 for (const g of seen) if (g.cls !== 'software') {
  const a = await get(g.opt);
  g.gflops = a && hmpGpuDescribe(a, g.opt).key === g.key ? await hmpGpuBench(a) : 0;
 }
 const rank = { discrete: 3, unknown: 2, integrated: 1, software: 0 };
 let best = seen[0];   // class first, then measured speed; full ties keep the high-performance answer (first)
 for (const g of seen) if (rank[g.cls] > rank[best.cls] || rank[g.cls] === rank[best.cls] && (g.gflops || 0) > 1.5 * (best.gflops || 0)) best = g;
 const pick = { opt: best.opt, key: best.key, name: best.name, cls: best.cls, gflops: best.gflops || 0, limits: best.limits, features: best.features, seen: seen.map(g => ({ name: g.name, cls: g.cls, opts: g.opts, gflops: g.gflops || 0 })) };
 return { adapter: best.adapter, pick };
}
async function hmpGpuBench(adapter) {   // FP32 FMA throughput in GFLOPS (0 = failed).  Uses GPU timestamps when available:
 // Firefox resolves onSubmittedWorkDone only every ~100 ms, so wall-clock timing there needs much bigger batches.
 let dev = null;
 try {
  const ts = adapter.features.has('timestamp-query');
  dev = await adapter.requestDevice(ts ? { requiredFeatures: ['timestamp-query'] } : undefined);
  const N = 1 << 20, IT = 2048, CH = 4, buf = dev.createBuffer({ size: N * 16, usage: GPUBufferUsage.STORAGE });
  const code = '@group(0) @binding(0) var<storage, read_write> b: array<vec4<f32>>;\n@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) g: vec3<u32>) {\n let y = vec4<f32>(0.9999); let z = vec4<f32>(0.0001); let s = b[g.x];\n var x0 = s; var x1 = s + y; var x2 = s + z; var x3 = s - z;\n for (var i = 0u; i < ' + IT + 'u; i++) { x0 = fma(x0, y, z); x1 = fma(x1, y, z); x2 = fma(x2, y, z); x3 = fma(x3, y, z); }\n b[g.x] = x0 + x1 + x2 + x3;\n}';
  const pipe = dev.createComputePipeline({ layout: 'auto', compute: { module: dev.createShaderModule({ code }), entryPoint: 'main' } });
  const bg = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }] });
  let qs = null, qb = null, rb = null;
  if (ts) { qs = dev.createQuerySet({ type: 'timestamp', count: 2 }); qb = dev.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }); rb = dev.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); }
  const go = async reps => {
   const e = dev.createCommandEncoder(), p = e.beginComputePass(ts ? { timestampWrites: { querySet: qs, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : undefined);
   p.setPipeline(pipe); p.setBindGroup(0, bg); for (let r = 0; r < reps; r++) p.dispatchWorkgroups(N / 256); p.end();
   if (ts) { e.resolveQuerySet(qs, 0, 2, qb, 0); e.copyBufferToBuffer(qb, 0, rb, 0, 16); }
   const t = performance.now(); dev.queue.submit([e.finish()]); await dev.queue.onSubmittedWorkDone(); const wall = performance.now() - t;
   if (!ts) return { ms: wall, ts: false };
   await rb.mapAsync(GPUMapMode.READ); const v = new BigUint64Array(rb.getMappedRange()), ns = Number(v[1] - v[0]); rb.unmap();
   return ns > 0 && ns < 1e10 ? { ms: ns / 1e6, ts: true } : { ms: wall, ts: false };
  };
  await go(1);   // compile + first use
  const base = (await go(0)).ms;   // submit -> done latency (only subtracted from wall-clock results)
  const t0 = performance.now(); let reps = 1, ms = 0;
  for (;;) {
   const r = await go(reps); ms = r.ts ? r.ms : r.ms - base;
   if (ms >= (r.ts ? 25 : 200) || reps >= 1024 || performance.now() - t0 > 3000) break;
   reps *= 2;
  }
  return ms > 0 ? Math.round(reps * N * IT * CH * 8 / (ms * 1e6)) : 0;
 } catch { return 0; } finally { try { dev?.destroy(); } catch {} }
}
function hmpGpuHint(integrated) {
 return integrated
  ? 'Integrated GPU in use. If this PC also has an NVIDIA/AMD GPU: Windows Settings > System > Display > Graphics > your browser > High performance (Chrome/Edge also: chrome://flags/#force-high-performance-gpu), then restart the browser.'
  : 'If this PC has a discrete GPU, set the browser to High performance in Windows Settings > System > Display > Graphics (Chrome/Edge: chrome://flags/#force-high-performance-gpu) and restart it, or select WASM CPU in Settings.';
}
// the pool code lives in another bundle module: share the helpers through the worker global
Object.assign(self, { hmpGpuDescribe, hmpGpuClassify, hmpSelectAdapter, hmpGpuBench, hmpGpuHint });
function hmpParseGpuOverride(s) {   // test/diagnostic override from localStorage 'hmpGpuOverride', e.g. "cls=integrated" "pool=2" "failinit=2,killothers" "failrun=all"
 const o = {}; for (const p of String(s || '').split(/[,;&\s]+/)) { if (!p) continue; const [k, v] = p.split('='); o[k] = v === undefined ? true : (/^\d+$/.test(v) ? +v : v); } return o;
}
async function loadLocalOrt(files, report=()=>{}, backend="gpu", gpuWant=null){
 const jsep=backend==="gpu";const names=jsep?["ort.all.min.mjs","ort-wasm-simd-threaded.jsep.mjs","ort-wasm-simd-threaded.jsep.wasm"]:["ort.webgpu.min.mjs","ort-wasm-simd-threaded.asyncify.mjs","ort-wasm-simd-threaded.asyncify.wasm"];
 if(!files||names.some(n=>!(files[n] instanceof Blob)))throw Error('Missing ONNX Runtime Web 1.23.2 files.');
 const magic=await files[names[2]].slice(0,4).arrayBuffer();if(new DataView(magic).getUint32(0,true)!==0x6d736100)throw Error('Invalid local WASM runtime');
 const urls=[];const url=(file,type)=>{const u=URL.createObjectURL(new Blob([file],{type}));urls.push(u);return u;};
 try{
  const ort=await import(url(files[names[0]],'text/javascript'));
  if(!ort.env?.wasm||!ort.InferenceSession)throw Error('Invalid ONNX Runtime Web module');
  const version=ort.env.versions?.web;if(version&&version!=='1.23.2')throw Error('ONNX Runtime Web version mismatch: '+version);
  ort.env.logLevel='warning';ort.env.wasm.numThreads=globalThis.crossOriginIsolated?Math.max(1,Math.min(4,Math.floor((navigator.hardwareConcurrency||2)/2))):1;ort.env.wasm.proxy=false;
  ort.env.wasm.wasmPaths={mjs:url(files[names[1]],'text/javascript'),wasm:url(files[names[2]],'application/wasm')};
  let adapter=null,gpu=false,reason=self.hmpForceCpu?'switched off for this run after a GPU problem':'navigator.gpu unavailable in this worker',gpuPick=null;try{if(backend!=="cpu"&&!self.hmpForceCpu&&navigator.gpu){const sel=await hmpSelectAdapter(gpuWant);adapter=sel.adapter;gpuPick=sel.pick||null;reason=adapter?'':sel.reason;gpu=!!adapter;}}catch(e){reason=e.message;}
  if(backend!=="cpu"&&!gpu){if(gpuWant)throw Error("WebGPU unavailable: "+reason);self.hmpGpuFallbackReason=reason;report('GPU not in use ('+reason+'); this run uses the WASM CPU backend');}const info=adapter?.info;if(backend!=="cpu"&&gpu&&(info?.isFallbackAdapter||adapter?.isFallbackAdapter||gpuPick?.cls==="software")){if(gpuWant)throw Error("WebGPU returned a software adapter");gpu=false;adapter=null;self.hmpGpuFallbackReason='software GPU adapter only';report('Only a software GPU adapter; this run uses the WASM CPU backend');}const adapterName=info?[info.vendor,info.architecture,info.device,info.description].filter(Boolean).join(' / '):'';
  if(gpu){ort.env.webgpu.adapter=adapter;ort.env.webgpu.powerPreference='high-performance';report('WebGPU adapter: '+(adapterName||'unidentified')+' — hardware GPU requested; individual CPU operators allowed');}else report('WASM CPU explicitly selected');
  // ORT's native WebGPU EP does not necessarily use env.webgpu.adapter for its
  // own device creation. Supply a device from the requested high-performance adapter.
  let device=null,deviceFailure='',dispatches=0,dispatchObservable=false,gpuErrors=[],gpuFatal=0;
  const watchDevice=d=>{if(!d||d===device&&d.__hmpWatched)return;try{d.addEventListener('uncapturederror',e=>{gpuErrors.push(e.error?.message||String(e.error));if(/OutOfMemory|Internal/.test(e.error?.constructor?.name||'')||/out of memory/i.test(e.error?.message||''))gpuFatal++;if(gpuErrors.length>8)gpuErrors.shift();console.warn('WebGPU device error: '+gpuErrors.at(-1));});d.lost.then(info=>{deviceFailure='GPU device lost: '+info.reason+' '+info.message;report(deviceFailure);});}catch{}};
  const errorText=e=>[typeof e==='number'?'ORT native WASM exception (pointer '+e+'); see browser console for native diagnostic':e?.message||String(e),deviceFailure,...gpuErrors].filter(Boolean).join(' | ');
  try{const proto=globalThis.GPUComputePassEncoder?.prototype;for(const key of ['dispatchWorkgroups','dispatchWorkgroupsIndirect']){const original=proto?.[key];if(typeof original!=='function')continue;const wrap=function(...args){const result=original.apply(this,args);dispatches++;return result;};proto[key]=wrap;if(proto[key]===wrap)dispatchObservable=true;}}catch{}
  async function getDevice(){if(device)return device;if(!adapter)return null;try{
    const requiredLimits={};for(const key of ['maxBufferSize','maxStorageBufferBindingSize','maxComputeWorkgroupStorageSize','maxComputeInvocationsPerWorkgroup','maxComputeWorkgroupSizeX','maxComputeWorkgroupSizeY','maxComputeWorkgroupSizeZ','maxComputeWorkgroupsPerDimension','maxStorageBuffersPerShaderStage','maxUniformBuffersPerShaderStage','maxBindGroups']){const value=adapter.limits[key];if(Number.isFinite(value))requiredLimits[key]=value;}
    const requiredFeatures=['shader-f16','subgroups'].filter(x=>adapter.features.has(x));
    let d;try{d=await adapter.requestDevice({requiredLimits,requiredFeatures});}catch(e){report('GPU optional feature request failed: '+(e.message||String(e))+'; retrying with limits preserved');d=await adapter.requestDevice({requiredLimits});}
    device=d;watchDevice(d);d.lost.then(info=>{if(device===d){device=null;deviceFailure='GPU device lost: '+info.message;}});return d;
  }catch(e){deviceFailure=e.message||String(e);return null;}}
  const create=async(bytes,label)=>{
   // grouper and drums run on WASM CPU: measured faster than WebGPU and GPU results drift from CPU (grouper).
 let useGPU=backend!=='cpu'&&gpu&&!/^(grouper|drums).onnx$/.test(label), session, failure='',custom=null;
   const open=async()=>ort.InferenceSession.create(new Uint8Array(bytes),{executionProviders:useGPU?[custom?{name:'webgpu',device:custom}:'webgpu']:['wasm'],graphOptimizationLevel:'all',logSeverityLevel:2,...(useGPU&&label==='transcriber-taps.onnx'?{preferredOutputLocation:{hidden:'gpu-buffer',stem:'gpu-buffer'}}:{})});
   const backendLabel=()=>label+': '+(useGPU?('WebGPU requested'+(adapterName?' ['+adapterName+']':'')+(info?.isFallbackAdapter?' (software adapter)':'')+'; CPU operator fallback possible'):('WASM CPU'+(failure?' — '+failure:'')));
   try{report('Initializing '+label+' ('+(useGPU?(jsep?'WebGPU JSEP':'WebGPU native'):'WASM CPU')+')…');if(useGPU&&self.hmpGpuOv?.gpufail)throw Error('Simulated GPU out-of-memory at session creation (test override)');session=await open();if(useGPU){const actual=custom||ort.env.webgpu.device;watchDevice(actual);{const ai=actual?.adapterInfo,ik=i=>i?[i.vendor,i.architecture,i.device,i.description].map(x=>x||'').join('|'):'';if(ai&&info&&ik(ai)!==ik(info)){await session.release();throw Error('the model device is on GPU "'+ik(ai)+'", not on the selected GPU "'+(adapterName||'?')+'"');}if(!actual){}else report('Model device verified on '+(gpuPick?.name||adapterName||'GPU')+(ai?' (device.adapterInfo matches the selected adapter)':ort.env.webgpu.adapter===adapter?' (ORT holds the selected adapter)':' (browser cannot confirm the adapter)'));}report('WebGPU storage buffers per shader stage: adapter '+adapter.limits.maxStorageBuffersPerShaderStage+', device '+(actual?.limits?.maxStorageBuffersPerShaderStage??'unknown')+(jsep?' (automatic Concat grouping enabled)':''));}if(useGPU&&!custom&&!ort.env.webgpu.device){await session.release();throw Error(deviceFailure||'No GPUDevice was initialized');}}
   catch(e){throw Error(label+': '+(useGPU?'WebGPU initialization failed: ':'WASM CPU initialization failed: ')+errorText(e)+(useGPU?' — '+hmpGpuHint():''));}
   self.hmpTranscriptionBackend=backendLabel();report(self.hmpTranscriptionBackend);
   let ran=false;
   return {get inputNames(){return session.inputNames;},get outputNames(){return session.outputNames;},get inputMetadata(){return session.inputMetadata;},get outputMetadata(){return session.outputMetadata;},async run(...args){const before=dispatches;if(useGPU&&self.hmpGpuOv?.failseq&&++self.hmpSeqRuns===self.hmpGpuOv.failseq){try{ort.env.webgpu.device?.destroy?.();}catch{}throw Error(label+': WebGPU inference failed: simulated device loss (test override)');}try{const active=useGPU?(custom||ort.env.webgpu.device):null;let output,validation=null;const scoped=!!active?.pushErrorScope;const fatal0=gpuFatal;let oom=null;if(scoped){active.pushErrorScope('out-of-memory');active.pushErrorScope('validation');}try{const lostP=active?.lost?new Promise((_,rej)=>active.lost.then(i=>rej(Error('GPU device lost: '+(i?.reason||'')+' '+(i?.message||''))))):null;lostP?.catch(()=>{});output=await (lostP?Promise.race([session.run(...args),lostP]):session.run(...args));if(active?.queue?.onSubmittedWorkDone)await active.queue.onSubmittedWorkDone();}finally{if(scoped){validation=await active.popErrorScope();oom=await active.popErrorScope();}}if(oom)throw Error('WebGPU out of memory: '+oom.message);if(validation)throw Error('WebGPU validation: '+validation.message);if(gpuFatal>fatal0)throw Error('WebGPU device error during inference: '+gpuErrors.at(-1));if(deviceFailure)throw Error(deviceFailure);if(useGPU&&dispatchObservable){const n=dispatches-before;self.hmpTranscriptionBackend=label+': '+(n>0?'WebGPU compute observed ('+n+' dispatches)':'No WebGPU compute observed in latest inference')+(adapterName?' ['+adapterName+']':'')+(info?.isFallbackAdapter?' (software adapter)':'');}if(!ran){ran=true;report(self.hmpTranscriptionBackend);if(useGPU&&dispatchObservable&&dispatches===before)throw Error('No WebGPU compute dispatch observed; refusing silent CPU-only inference');}return output;}catch(e){throw Error(label+': '+(useGPU?'WebGPU inference failed: ':'WASM CPU inference failed: ')+errorText(e)+(useGPU?' — try the other WebGPU backend in Settings.':'') );}},async release(){await session.release();}};
  };
  return {ort,create,pick:gpuPick,get gpu(){return gpu;},state:()=>({failure:deviceFailure,fatal:gpuFatal,errors:gpuErrors.slice()}),refresh:async()=>{if(!gpuPick)return false;const sel=await hmpSelectAdapter(gpuPick);if(!sel.adapter)throw Error(sel.reason);adapter=sel.adapter;ort.env.webgpu.adapter=adapter;deviceFailure='';gpuErrors.length=0;gpuFatal=0;return true;},dispose:()=>urls.forEach(u=>URL.revokeObjectURL(u))};
 }catch(e){urls.forEach(u=>URL.revokeObjectURL(u));throw e;}
}
const dettato_web_js_1 = require("./dettato-web.js");
self.onmessage = async ({ data }) => { if(data?.type==='hmpDynamicsCalibration')return;try {
    self.hmpCalibrateDynamics=!!data.hmpCalibrateDynamics;
    self.reverseLocalModels = data.reverseLocalModels;
    self.hmpOrtFiles = data.ortFiles; self.hmpBackend = data.backend;
    self.hmpGpuOv = hmpParseGpuOverride(data.gpuOverride); self.hmpGpuSummary = ''; self.hmpSeqRuns = 0; self.hmpGatherCalls = 0;
    self.hmpForceCpu = false; self.hmpKeepModels = data.backend !== 'cpu';   // keep the model bytes: a CPU retry needs them
    const stageOut = stage => self.postMessage({ stage: [stage, self.hmpGpuSummary, self.hmpTranscriptionBackend].filter(Boolean).join(' · ') });
    const attempt = async () => {
        self.postMessage({ stage: 'Loading embedded ONNX Runtime Web…' });
        self.hmpTranscriptionBackend = ''; self.hmpGpuPick = null;
        const runtime = await loadLocalOrt(data.ortFiles, stage => self.postMessage({ stage }), data.backend);
        self.hmpOrtRuntime = runtime;
        const pick = runtime.pick; self.hmpGpuPick = pick;
        if (pick) {
            if (self.hmpGpuOv.cls) { pick.cls = String(self.hmpGpuOv.cls); pick.forced = true; }
            self.postMessage({ stage: 'GPUs seen: ' + pick.seen.map(g => g.name + ' [' + g.cls + (g.gflops ? ', ~' + g.gflops + ' GFLOPS' : '') + '; ' + g.opts.join('/') + ']').join(', ') + ' → using ' + pick.name + ' [' + pick.cls + (pick.forced ? ', override' : '') + ']' });
            if (pick.cls === 'integrated') hmpNotice('integrated', pick.name);
        }
        if (data.backend !== 'cpu' && !runtime.gpu) { self.hmpBackend = 'cpu'; self.hmpGpuSummary = 'CPU mode'; hmpNotice('cpu', self.hmpGpuFallbackReason); }
        try { return await (0, dettato_web_js_1.transcribe)(runtime.ort, data.a16, data.a44, stageOut); }
        finally { runtime.dispose(); }
    };
    let midi;
    try { midi = await attempt(); }
    catch (e) {
        if (data.backend === 'cpu' || self.hmpForceCpu) throw e;
        // Never fail because of the GPU: whatever went wrong there (OOM, device loss, driver), finish on WASM CPU.
        const why = e?.message || String(e);
        self.hmpForceCpu = true; self.hmpBackend = 'cpu'; self.hmpGpuSummary = 'CPU mode';
        console.warn('[hmp] GPU path stopped, CPU retry:', why);
        self.postMessage({ stage: 'The graphics card stopped working for this file; continuing on the CPU (slower, but it will finish)' });
        hmpNotice('cpu', why);
        midi = await attempt();
    }
    self.postMessage({ midi }, [midi.buffer]);
}
catch (e) {
    self.postMessage({ error: e?.message || String(e) });
} };
function hmpNotice(kind, detail) { self.postMessage({ notice: { kind, gpu: self.hmpGpuPick?.name || '', detail: String(detail || '').slice(0, 300) } }); }

},"./dettato-web.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NAMES = exports.PROGRAMS = exports.ORT_ROOT = exports.MODEL_ROOT = void 0;
exports.slicePad = slicePad;
exports.windowStarts = windowStarts;
exports.decodeMaps = decodeMaps;
exports.noteMeta = noteMeta;
exports.gatherWindow = gatherWindow;
exports.normalizeTaps = normalizeTaps;
exports.groupWindows = groupWindows;
exports.applyInstrumentLogits = applyInstrumentLogits;
exports.drumNotes = drumNotes;
exports.encodeMidi = encodeMidi;
exports.transcribe = transcribe;
// Browser adaptation of Dettato (Copyright 2026 KobiMusic, Apache-2.0).
// ONNX exports by fpp-ableton; see Help > User Guide / assets/DETTATO-NOTICE.txt.
// Evidence repair and original track embedding clustering are not ported.
exports.MODEL_ROOT = '';
exports.ORT_ROOT = '';
const hashes = { 'transcriber-taps.onnx': 'e15f791010bec6c420508cbd5db2c14ff6282a1dcf0c54db9d909bff6292c73c', 'grouper.onnx': 'fc14704c2d874d0ce88b065f416d3ce1bafcdaffbecd79997d981a03db5a6e8f', 'drums.onnx': '3bb7679ab3993c4093d3076c682b14ffff0814fd1c66c57f5aec5214762e8e06' };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const L = 88, W = 400, C = 368, STEP = 200, HS = 6 * L;
exports.PROGRAMS = [0, 4, 6, 7, 46, 8, 9, 10, 11, 12, 13, 14, 15, 108, 112, 114, 16, 19, 20, 21, 22, 24, 26, 104, 105, 106, 107, 32, 33, 38, 40, 41, 42, 44, 50, 52, 54, 56, 57, 58, 60, 61, 62, 64, 65, 66, 67, 68, 69, 70, 71, 109, 111, 72, 73, 74, 75, 76, 77, 78, 79, 55, 80, 88, 96, 47, 113, 115, 116, 117, 118, 119, 120];
exports.NAMES = 'piano electric_piano harpsichord clavinet harp celesta glockenspiel music_box vibraphone marimba xylophone tubular_bells dulcimer kalimba tinkle_bell steel_drums organ church_organ reed_organ accordion harmonica acoustic_guitar electric_guitar sitar banjo shamisen koto double_bass electric_bass synth_bass violin viola cello string_ensemble synth_strings voice synth_voice trumpet trombone tuba french_horn brass_section synth_brass soprano_sax alto_sax tenor_sax baritone_sax oboe english_horn bassoon clarinet bagpipe shanai piccolo flute recorder pan_flute blown_bottle shakuhachi whistle ocarina orchestra_hit synth_lead synth_pad synth_fx timpani agogo woodblock taiko melodic_tom synth_drum reverse_cymbal sound_effect'.split(' ');
function slicePad(audio, start, length) { const out = new Float32Array(length), lo = Math.max(0, start), hi = Math.min(audio.length, start + length); if (hi > lo)
    out.set(audio.subarray(lo, hi), lo - start); return out; }
const hann = Float32Array.from({ length: W }, (_, i) => Math.max(.001, .5 - .5 * Math.cos(2 * Math.PI * i / (W - 1))));
function windowStarts(frames) { const a = []; for (let s = -STEP; s < frames; s += 100)
    a.push(s); return a; }
function tensor(ort, data, dims) { return new ort.Tensor('float32', data, dims); }
function checkDims(t, dims, name) { if (!t || t.dims.length !== dims.length || dims.some((v, i) => v !== -1 && t.dims[i] !== v))
    throw Error('Unexpected ' + name + ' shape: ' + t?.dims); return t.data; }
async function model(ort, name, report) {
    const data = self.reverseLocalModels?.[name];
    if (!(data instanceof ArrayBuffer)) throw Error('Local model missing: ' + name + '. Check embedded or same-directory models.');
    const session = await self.hmpOrtRuntime.create(data,name);
    if (!self.hmpKeepModels) delete self.reverseLocalModels[name];
    return session;
}
function decodeMaps(maps, T, duration = T * .02) {
    const notes = [], at = (h, t, l) => maps[(h * T + t) * L + l], peak = (h, t, l, th) => at(h, t, l) >= th && (t === 0 || at(h, t, l) > at(h, t - 1, l)) && (t === T - 1 || at(h, t, l) >= at(h, t + 1, l)), refine = (h, t, l) => { const c = at(h, t, l), a = t > 0 ? at(h, t - 1, l) : c, b = t + 1 < T ? at(h, t + 1, l) : c, d = 2 * (c - Math.min(a, b)); return d > 1e-6 ? clamp((b - a) / d, -.5, .5) : 0; };
    for (let slot = 0; slot < 2; slot++) {
        const h = slot * 3;
        for (let l = 0; l < L; l++) {
            let ons = [];
            const high=l+21>=76, baseThreshold=slot?.3:.25;
            const supported=t=>{
                // A subthreshold onset must be supported by sustained frame evidence.
                // Never invent pitches outside the model's 88-key output.
                let strong=0, max=0;
                for(let j=t;j<Math.min(T,t+5);j++){
                    const v=at(h+1,j,l);if(v>=.48)strong++;max=Math.max(max,v);
                }
                return strong>=3&&max>=.65;
            };
            for (let t = 0; t < T; t++)
                if (peak(h, t, l, baseThreshold) || (high && peak(h,t,l,slot?.19:.16) && supported(t)))
                    ons.push(t);
            if(high) {
                const onSet=new Set(ons);
                for(let t=0;t<T;t++){
                    if(at(h+1,t,l)<.65 || (t>0&&at(h+1,t-1,l)>=.48) || !supported(t))continue;
                    let k=t;
                    for(let j=Math.max(0,t-2);j<=Math.min(T-1,t+2);j++)if(at(h,j,l)>at(h,k,l))k=j;
                    if(at(h,k,l)>=(slot?.14:.12) && ![-3,-2,-1,0,1,2,3].some(d=>onSet.has(k+d))){ons.push(k);onSet.add(k);}
                }
                ons.sort((a,b)=>a-b);
            }
            const selected = new Set();
            for (const t of [...ons].sort((a, b) => at(h, b, l) - at(h, a, l) || a - b)) {
                let ok = true;
                for (let i = -3; i <= 3; i++)
                    if (selected.has(t + i)) {
                        // Permit a fast re-attack in the high register only if the
                        // intervening frame evidence falls (rather than a second peak of one note).
                        if(high&&Math.abs(i)>=2){
                            let valley=Infinity;
                            for(let j=Math.min(t,t+i)+1;j<Math.max(t,t+i);j++)valley=Math.min(valley,at(h+1,j,l));
                            if(valley<.30)continue;
                        }
                        ok = false;
                        break;
                    }
                if (ok)
                    selected.add(t);
            }
            ons = ons.filter(t => selected.has(t));
            for (let i = 0; i < ons.length; i++) {
                const t = ons[i], next = ons[i + 1] ?? T;
                let end = next, frac = next < T ? refine(h, next, l) : 0;
                for (let j = t + 1; j <= next && j < T; j++) {
                    if (j >= t + 2 && peak(h + 2, j, l, .3)) {
                        end = j;
                        frac = refine(h + 2, j, l);
                        break;
                    }
                    if (at(h + 1, j, l) < .4 && (j + 1 === T || at(h + 1, j + 1, l) < .4)) {
                        end = j;
                        frac = -.5;
                        break;
                    }
                }
                const start = clamp((t + refine(h, t, l)) * .02, 0, duration);
                if (start >= duration)
                    continue;
                notes.push({ start, end: Math.min(duration, Math.max(start + .02, (end + frac) * .02)), pitch: l + 21, slot, confidence: at(h, t, l), recoveredHigh: high && at(h,t,l)<baseThreshold, program: 0, taps: new Float32Array(3 * C), weights: new Float32Array(3) });
            }
        }
    }
    return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
function noteMeta(n, maps, T, base = 0) { const l = n.pitch - 21, t = clamp(Math.round(n.start * 50), 0, T - 1), e = clamp(Math.ceil(n.end * 50), t + 1, T), at = (h, i) => maps[(h * T + clamp(i, 0, T - 1)) * L + l], mx = (h, i) => Math.max(at(h, i - 1), at(h, i), at(h, i + 1)), mean = h => { let s = 0; for (let i = t; i < e; i++)
    s += at(h, i); return s / (e - t); }; return [n.start - base, Math.min(25, n.end - base), n.pitch, n.slot, mx(0, t), mx(3, t), at(1, t), at(4, t), mean(1), mean(4), mx(2, e - 1), mx(5, e - 1)]; }
// Gather only note-level taps, not a full-song T×88×368 feature tensor.
function gatherWindow(notes, hidden, stem, s, T) { for (const n of notes) {
    const t = clamp(Math.round(n.start * 50), 0, T - 1), end = clamp(Math.ceil(n.end * 50), t + 1, T), l = n.pitch - 21;
    if (t >= s + W || end <= s)
        continue;
    const accumulate = (plane, src, stride, from, to) => { const lo = Math.max(from, s), hi = Math.min(to, s + W), den = to - from; if (hi <= lo)
        return; for (let j = lo; j < hi; j++) {
        const i = j - s, w = hann[i] / den;
        n.weights[plane] += w;
        for (let c = 0; c < C; c++)
            n.taps[plane * C + c] += src[(c * W + i) * stride + l] * w;
    } };
    accumulate(0, hidden, L, t, t + 1);
    accumulate(1, hidden, L, t, Math.min(end, t + 50));
    accumulate(2, stem, 96, t, Math.min(end, t + 10));
} }
function normalizeTaps(notes) { for (const n of notes)
    for (let p = 0; p < 3; p++) {
        const w = n.weights[p];
        if (w > 0)
            for (let c = 0; c < C; c++)
                n.taps[p * C + c] /= w;
    } }
// ===== GPU-side note-tap gather for transcribe() pass 2 (drop-in for dettato-web.js) =====
// Replaces the ~108 MB readback of `hidden` [1,C,W,L] + `stem` [1,C,W,96] per window by a tiny
// second ONNX model that runs on the SAME WebGPU device and reads those tensors in place
// (preferredOutputLocation gpu-buffer).  Only 3*N*C floats (N = notes in the window) are read back.
//
// Needs (all already defined in dettato-web.js): L, W, C, hann, clamp.
// Plain JS, no build step; paste next to gatherWindow().  Public pieces:
//   hmpGatherModelBytes()                         -> Uint8Array (ONNX model, built at runtime, ~1.5 KB)
//   hmpGatherSession(ort, providers, deferred)    -> Promise<InferenceSession>; providers = the SAME executionProviders as the transcriber
//   gatherWindowGPU(ort, gather, hidden, stem, notes, s, T)       async; same effect on `notes` as gatherWindow()
//   gatherWindowGPUStart / gatherWindowGPUFinish                  optional two-step form (deferred readback, see below)
const HMP_P1 = 50, HMP_P2 = 10, HMP_CHUNK = 256; // max frames of plane 1 / plane 2; notes per GPU call (bounds the [C,N,P] intermediate to ~20 MB)

// ---- minimal ONNX (protobuf) writer ----
function hmpGatherModelBytes() {
    const te = new TextEncoder();
    const cat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
    const varint = v => { const a = []; while (v > 127) { a.push((v % 128) | 128); v = Math.floor(v / 128); } a.push(v); return Uint8Array.from(a); };
    const vi = (f, v) => cat([varint(f * 8), varint(v)]);                       // varint field
    const by = (f, b) => cat([varint(f * 8 + 2), varint(b.length), b]);          // length-delimited field
    const st = (f, s) => by(f, te.encode(s));
    // ValueInfoProto: dims are numbers (fixed) or strings (symbolic)
    const info = (name, elem, dims) => cat([st(1, name), by(2, by(1, cat([vi(1, elem), by(2, cat(dims.map(d => by(1, typeof d === 'number' ? vi(1, d) : st(2, d)))))])))]);
    const i64 = a => { const b = new Uint8Array(8 * a.length), dv = new DataView(b.buffer); a.forEach((v, i) => dv.setBigInt64(8 * i, BigInt(v), true)); return b; };
    const init = (name, dims, vals) => cat([...dims.map(d => vi(1, d)), vi(2, 7), st(8, name), by(9, i64(vals))]); // TensorProto INT64 (raw_data)
    const node = (op, ins, outs, attrs = []) => cat([...ins.map(x => st(1, x)), ...outs.map(x => st(2, x)), st(3, outs[0]), st(4, op), ...attrs.map(a => by(5, a))]);
    const aInt = (name, v) => cat([st(1, name), vi(3, v), vi(20, 2)]);           // AttributeProto INT
    const F = 1, I32 = 6;
    const nodes = [
        node('Reshape', ['hidden', 'shH'], ['rh']),                              // [1,C,W,L]  -> [C, W*L]  (zero copy)
        node('Reshape', ['stem', 'shS'], ['rs']),                                // [1,C,W,96] -> [C, W*96]
        node('Gather', ['rh', 'idx0'], ['g0'], [aInt('axis', 1)]),               // plane 0: [C,N]
        node('Mul', ['g0', 'w0'], ['m0']),
        node('Gather', ['rh', 'idx1'], ['g1'], [aInt('axis', 1)]),               // plane 1: [C,N,P1]
        node('Mul', ['g1', 'w1'], ['m1']),
        node('ReduceSum', ['m1', 'ax2'], ['s1'], [aInt('keepdims', 0)]),         // -> [C,N]
        node('Gather', ['rs', 'idx2'], ['g2'], [aInt('axis', 1)]),               // plane 2: [C,N,P2]
        node('Mul', ['g2', 'w2'], ['m2']),
        node('ReduceSum', ['m2', 'ax2'], ['s2'], [aInt('keepdims', 0)]),
        node('Concat', ['m0', 's1', 's2'], ['taps'], [aInt('axis', 1)])          // [C, 3N]: column = plane*N + note
    ];
    const graph = cat([
        ...nodes.map(n => by(1, n)), st(2, 'hmp_gather'),
        by(5, init('shH', [2], [C, W * L])), by(5, init('shS', [2], [C, W * 96])), by(5, init('ax2', [1], [2])),
        by(11, info('hidden', F, [1, C, W, L])), by(11, info('stem', F, [1, C, W, 96])),
        by(11, info('idx0', I32, ['N'])), by(11, info('w0', F, ['N'])),
        by(11, info('idx1', I32, ['N', HMP_P1])), by(11, info('w1', F, ['N', HMP_P1])),
        by(11, info('idx2', I32, ['N', HMP_P2])), by(11, info('w2', F, ['N', HMP_P2])),
        by(12, info('taps', F, [C, 'M']))
    ]);
    return cat([vi(1, 8), st(2, 'hmp'), by(8, cat([st(1, ''), vi(2, 13)])), by(7, graph)]); // ir_version 8, opset 13
}

// providers: the same executionProviders array as the transcriber session
// (JSEP: ['webgpu'];  native: [{name:'webgpu', device}] with the SAME custom device).
function hmpGatherSession(ort, providers, deferred = false) {
    return ort.InferenceSession.create(hmpGatherModelBytes(), { executionProviders: providers, graphOptimizationLevel: 'all', logSeverityLevel: 2, ...(deferred ? { preferredOutputLocation: { taps: 'gpu-buffer' } } : {}) });
}

// Same effect on `notes` as gatherWindow(notes, hidden.data, stem.data, s, T), but `hidden`/`stem` are the GPU
// tensors returned by the transcriber session (preferredOutputLocation gpu-buffer). The caller still disposes them
// (right after this resolves is fine). Do NOT call hidden.getData() before this: that turns the tensor into a CPU tensor.
// `notes` (taps, weights) are only modified at the very end, in one synchronous step, so if this throws the notes are
// untouched and the caller can fall back to gatherWindow(notes, await hidden.getData(), await stem.getData(), s, T).
async function gatherWindowGPU(ort, gather, hidden, stem, notes, s, T) {
    await gatherWindowGPUFinish(await gatherWindowGPUStart(ort, gather, hidden, stem, notes, s, T));
}

// Two-step variant that lets the GPU keep working while the CPU is busy:
//   job = await gatherWindowGPUStart(...)   // builds indices, enqueues the gather on the GPU
//   hidden.dispose(); stem.dispose();       // safe immediately (WebGPU keeps buffers alive for queued work)
//   ... start the next window ...
//   await gatherWindowGPUFinish(job)        // later, jobs in window order: downloads 3*N*C floats, adds into n.taps / n.weights
// Start() is only non-blocking if the gather session was created with deferred=true (taps stay on the GPU until Finish).
async function gatherWindowGPUStart(ort, gather, hidden, stem, notes, s, T) {
    const act = [];
    for (const n of notes) {
        const t = clamp(Math.round(n.start * 50), 0, T - 1), end = clamp(Math.ceil(n.end * 50), t + 1, T);
        if (t >= s + W || end <= s) continue;
        act.push({ n, t, end, l: n.pitch - 21 });
    }
    const jobs = [];
    try {
        for (let a0 = 0; a0 < act.length; a0 += HMP_CHUNK) {
            const part = act.slice(a0, a0 + HMP_CHUNK), N = part.length;
            const idx0 = new Int32Array(N), w0 = new Float32Array(N), idx1 = new Int32Array(N * HMP_P1), w1 = new Float32Array(N * HMP_P1), idx2 = new Int32Array(N * HMP_P2), w2 = new Float32Array(N * HMP_P2);
            const wd = [new Float64Array(N), new Float64Array(N * HMP_P1), new Float64Array(N * HMP_P2)]; // exact (double) weights, added to n.weights like gatherWindow() does
            part.forEach(({ t, end, l }, k) => {
                const fill = (plane, idx, w, P, stride, from, to) => {
                    const lo = Math.max(from, s), hi = Math.min(to, s + W), den = to - from;
                    for (let j = lo, m = 0; j < hi; j++, m++) {
                        const i = j - s, wt = hann[i] / den;
                        idx[k * P + m] = i * stride + l;
                        w[k * P + m] = wt;
                        wd[plane][k * P + m] = wt;
                    }
                };
                fill(0, idx0, w0, 1, L, t, t + 1);
                fill(1, idx1, w1, HMP_P1, L, t, Math.min(end, t + 50));
                fill(2, idx2, w2, HMP_P2, 96, t, Math.min(end, t + 10));
            });
            const feeds = { hidden, stem, idx0: new ort.Tensor('int32', idx0, [N]), w0: new ort.Tensor('float32', w0, [N]), idx1: new ort.Tensor('int32', idx1, [N, HMP_P1]), w1: new ort.Tensor('float32', w1, [N, HMP_P1]), idx2: new ort.Tensor('int32', idx2, [N, HMP_P2]), w2: new ort.Tensor('float32', w2, [N, HMP_P2]) };
            jobs.push({ part, N, wd, out: (await gather.run(feeds, ['taps'])).taps });
        }
    }
    catch (e) { for (const j of jobs) j.out.dispose?.(); throw e; }
    return jobs;
}
async function gatherWindowGPUFinish(jobs) {
    try {
        const datas = await Promise.all(jobs.map(j => j.out.getData()));
        for (const j of jobs)
            if (j.out.dims[0] !== C || j.out.dims[1] !== 3 * j.N) throw Error('Unexpected gather shape: ' + j.out.dims);
        jobs.forEach(({ part, N, wd }, q) => {   // only now are the notes modified (synchronously)
            const out = datas[q];
            part.forEach(({ n }, k) => {
                for (let p = 0; p < 3; p++) {
                    const P = p === 0 ? 1 : p === 1 ? HMP_P1 : HMP_P2;
                    for (let m = 0; m < P; m++) n.weights[p] += wd[p][k * P + m]; // pads are 0
                    for (let c = 0; c < C; c++)
                        n.taps[p * C + c] += out[c * 3 * N + p * N + k];
                }
            });
        });
    }
    finally { for (const j of jobs) j.out.dispose?.(); }
}

// HMP (unit X): a failed GPU gather may only fall back to a CPU copy of hidden/stem (~103 MiB per window) when the
// failure is NOT a GPU memory problem or a device loss and the device is still healthy.  After an OOM / device loss
// that readback adds memory pressure exactly when there is none left (integrated GPUs share system RAM), so the caller
// disposes the tensors and throws hmpGpuFatalError(): the fallback chain takes over (pool instance -> fewer instances
// -> fresh sequential GPU session -> WASM CPU).  Returns '' when a CPU copy is allowed, otherwise the reason.
async function hmpGpuGatherFatal(e, device, state) {
    const m = String(e?.message || e || ''), nm = ((e?.name || '') + ' ' + (e?.constructor?.name || '')).trim();
    if (e?.hmpGpuFatal) return m;
    if (typeof GPUOutOfMemoryError !== 'undefined' && e instanceof GPUOutOfMemoryError) return 'GPUOutOfMemoryError: ' + m;
    if (/OutOfMemory|GPUInternalError/i.test(nm)) return nm + ': ' + m;
    if (/out[ -]of[ -]memory|\bOOM\b|device (?:was |is |has been )?lost|lost device|context lost|mapping\b[^|]*\bfailed|mapAsync|device error|destroyed/i.test(m)) return m;
    if (state?.failure) return state.failure;
    if (state?.fatal) return 'WebGPU device error: ' + (state.errors?.at(-1) || 'out of memory / internal');
    if (!device) return 'WebGPU device unavailable';
    if (device.lost) { let t; const lost = await Promise.race([device.lost.then(i => 'GPU device lost: ' + (i?.reason || '') + ' ' + (i?.message || '')), new Promise(r => { t = setTimeout(() => r(''), 200); })]); clearTimeout(t); if (lost) return lost; }
    return '';
}
function hmpGpuFatalError(why) { const e = Error('WebGPU out of memory or device lost during the note gather (no CPU readback): ' + String(why).slice(0, 400)); e.name = 'HmpGpuFatalError'; e.hmpGpuFatal = true; return e; }
// test override gatherfail / poolgatherfail: oom = a GPUOutOfMemoryError, lost = real device loss + a generic error, other = generic error
function hmpGatherSimFail(kind, device) {
    if (kind === 'lost') { try { device?.destroy?.(); } catch {} return Error('simulated gather failure (test override)'); }
    if (kind === 'oom') { try { return new GPUOutOfMemoryError('simulated gather failure (test override)'); } catch { return Object.assign(Error('simulated gather failure (test override)'), { name: 'GPUOutOfMemoryError' }); } }
    return Error('simulated gather failure (test override)');
}

// dettato-pool.js  --  parallel window pool for transcriber-taps.onnx (HMP Web)
// Plain JS, no build step.  Works in a classic Worker (or the page).  Nothing here touches the DOM.
//
// WHY: transcribe() runs the 25 (45 s clip) / ~100 (3 min) windows strictly one after another
// (run -> readback -> CPU work -> next run), so the GPU idles between windows.  The windows are
// independent, so this file runs N model instances, each in its OWN dedicated sub-Worker with its
// OWN ONNX Runtime wasm instance + InferenceSession (one ORT wasm instance cannot run two
// sessions concurrently), and a scheduler that keeps every instance busy.
//
// PUBLIC API (all globals; paste into dettato-web.js module scope or importScripts it):
//
//   const pool = await createWindowPool({
//       ortFiles,            // {name: Blob}  the same object reverse-worker.js gets as data.ortFiles
//       model,               // Blob (preferred: shared, no copy) or ArrayBuffer of transcriber-taps.onnx
//       backend: 'gpu',      // 'gpu' (JSEP) | 'native' (native WebGPU) | 'cpu'
//       n: 2,                // wanted instances; if some fail to initialise the pool runs with fewer
//       depth: 2,            // jobs in flight per instance (2 = next job already queued in the sub-worker)
//       numThreads: 1,       // ort.env.wasm.numThreads inside each sub-worker (see RESULT.md)
//       runMode: 'full',     // 'full' = current wrapper | 'nosync' = skip onSubmittedWorkDone | 'raw' = also skip error scope
//       jobTimeoutMs: 120000, // an instance that returns nothing for this long is declared dead and its jobs go to the others
//       report: msg => {},   // status strings
//   });
//   pool.size                                  // instances actually alive
//   const maps = await pool.maps(a16, T, starts, progress)         // === pass 1 of transcribe(), normalised, ready for decodeMaps
//   await pool.taps(a16, T, starts, notes, progress)               // === pass 2 of transcribe(); fills n.taps / n.weights (caller then runs normalizeTaps(notes))
//   await pool.dispose()                                           // releases the sessions/devices, then terminates the sub-workers
//   FAILURE: pool.maps()/pool.taps() reject only when ALL instances died (jobs of a dead instance are re-issued to the survivors);
//   the caller should catch that and fall back to the sequential code path.
//   progress(done, total)  is optional.
//
// DETERMINISM: results are merged in WINDOW ORDER whatever the completion order.
//   * pass 1: the parent receives the raw [1,6,400,88] maps of each window and runs exactly the same
//     overlap-add loop as transcribe() in window order -> bit-identical to the sequential code.
//   * pass 2: every window's per-note contribution is accumulated in the sub-worker starting from 0, then added to
//     the note in window order in the parent.  Same maths, different float32 rounding order, so taps differ from the
//     sequential path at the 1e-7 relative level (measured in RESULT.md); the result is deterministic.
//
// SWAP POINT for a GPU-side gather: `hmpPoolGather` inside hmpPoolWorkerMain() (one function call, contract in its comment).

// ---------------------------------------------------------------------------------------------
// ORT loader: verbatim copy of loadLocalOrt() from reverse-worker.js with TWO additions (marked ADD):
//   ADD 1: optional 4th argument numThreads (0/undefined = original formula).
//   ADD 2: self.hmpRunMode switches the per-run wrapper: 'full' (original) | 'nosync' | 'raw'.
async function hmpLoadLocalOrt(files, report=()=>{}, backend="gpu", numThreads=0, gpuWant=null){
 const jsep=backend==="gpu";const names=jsep?["ort.all.min.mjs","ort-wasm-simd-threaded.jsep.mjs","ort-wasm-simd-threaded.jsep.wasm"]:["ort.webgpu.min.mjs","ort-wasm-simd-threaded.asyncify.mjs","ort-wasm-simd-threaded.asyncify.wasm"];
 if(!files||names.some(n=>!(files[n] instanceof Blob)))throw Error('Missing ONNX Runtime Web 1.23.2 files.');
 const magic=await files[names[2]].slice(0,4).arrayBuffer();if(new DataView(magic).getUint32(0,true)!==0x6d736100)throw Error('Invalid local WASM runtime');
 const urls=[];const url=(file,type)=>{const u=URL.createObjectURL(new Blob([file],{type}));urls.push(u);return u;};
 try{
  const ort=await import(url(files[names[0]],'text/javascript'));
  if(!ort.env?.wasm||!ort.InferenceSession)throw Error('Invalid ONNX Runtime Web module');
  const version=ort.env.versions?.web;if(version&&version!=='1.23.2')throw Error('ONNX Runtime Web version mismatch: '+version);
  ort.env.logLevel='warning';ort.env.wasm.numThreads=numThreads>0?numThreads:(globalThis.crossOriginIsolated?Math.max(1,Math.min(4,Math.floor((navigator.hardwareConcurrency||2)/2))):1);ort.env.wasm.proxy=false;
  ort.env.wasm.wasmPaths={mjs:url(files[names[1]],'text/javascript'),wasm:url(files[names[2]],'application/wasm')};
  let adapter=null,gpu=false,reason=self.hmpForceCpu?'switched off for this run after a GPU problem':'navigator.gpu unavailable in this worker',gpuPick=null;try{if(backend!=="cpu"&&!self.hmpForceCpu&&navigator.gpu){const sel=await hmpSelectAdapter(gpuWant);adapter=sel.adapter;gpuPick=sel.pick||null;reason=adapter?'':sel.reason;gpu=!!adapter;}}catch(e){reason=e.message;}
  if(backend!=="cpu"&&!gpu){if(gpuWant)throw Error("WebGPU unavailable: "+reason);self.hmpGpuFallbackReason=reason;report('GPU not in use ('+reason+'); this run uses the WASM CPU backend');}const info=adapter?.info;if(backend!=="cpu"&&gpu&&(info?.isFallbackAdapter||adapter?.isFallbackAdapter||gpuPick?.cls==="software")){if(gpuWant)throw Error("WebGPU returned a software adapter");gpu=false;adapter=null;self.hmpGpuFallbackReason='software GPU adapter only';report('Only a software GPU adapter; this run uses the WASM CPU backend');}const adapterName=info?[info.vendor,info.architecture,info.device,info.description].filter(Boolean).join(' / '):'';
  if(gpu){ort.env.webgpu.adapter=adapter;ort.env.webgpu.powerPreference='high-performance';report('WebGPU adapter: '+(adapterName||'unidentified')+' — hardware GPU requested; individual CPU operators allowed');}else report('WASM CPU explicitly selected');
  // ORT's native WebGPU EP does not necessarily use env.webgpu.adapter for its
  // own device creation. Supply a device from the requested high-performance adapter.
  let device=null,deviceFailure='',dispatches=0,dispatchObservable=false,gpuErrors=[],gpuFatal=0;
  const watchDevice=d=>{if(!d||d===device&&d.__hmpWatched)return;try{d.addEventListener('uncapturederror',e=>{gpuErrors.push(e.error?.message||String(e.error));if(/OutOfMemory|Internal/.test(e.error?.constructor?.name||'')||/out of memory/i.test(e.error?.message||''))gpuFatal++;if(gpuErrors.length>8)gpuErrors.shift();console.warn('WebGPU device error: '+gpuErrors.at(-1));});d.lost.then(info=>{deviceFailure='GPU device lost: '+info.reason+' '+info.message;report(deviceFailure);});}catch{}};
  const errorText=e=>[typeof e==='number'?'ORT native WASM exception (pointer '+e+'); see browser console for native diagnostic':e?.message||String(e),deviceFailure,...gpuErrors].filter(Boolean).join(' | ');
  try{const proto=globalThis.GPUComputePassEncoder?.prototype;for(const key of ['dispatchWorkgroups','dispatchWorkgroupsIndirect']){const original=proto?.[key];if(typeof original!=='function')continue;const wrap=function(...args){const result=original.apply(this,args);dispatches++;return result;};proto[key]=wrap;if(proto[key]===wrap)dispatchObservable=true;}}catch{}
  async function getDevice(){if(device)return device;if(!adapter)return null;try{
    const requiredLimits={};for(const key of ['maxBufferSize','maxStorageBufferBindingSize','maxComputeWorkgroupStorageSize','maxComputeInvocationsPerWorkgroup','maxComputeWorkgroupSizeX','maxComputeWorkgroupSizeY','maxComputeWorkgroupSizeZ','maxComputeWorkgroupsPerDimension','maxStorageBuffersPerShaderStage','maxUniformBuffersPerShaderStage','maxBindGroups']){const value=adapter.limits[key];if(Number.isFinite(value))requiredLimits[key]=value;}
    const requiredFeatures=['shader-f16','subgroups'].filter(x=>adapter.features.has(x));
    let d;try{d=await adapter.requestDevice({requiredLimits,requiredFeatures});}catch(e){report('GPU optional feature request failed: '+(e.message||String(e))+'; retrying with limits preserved');d=await adapter.requestDevice({requiredLimits});}
    device=d;watchDevice(d);d.lost.then(info=>{if(device===d){device=null;deviceFailure='GPU device lost: '+info.message;}});return d;
  }catch(e){deviceFailure=e.message||String(e);return null;}}
  const create=async(bytes,label)=>{
   // grouper and drums run on WASM CPU: measured faster than WebGPU and GPU results drift from CPU (grouper).
 let useGPU=backend!=='cpu'&&gpu&&!/^(grouper|drums).onnx$/.test(label), session, failure='',custom=null;
   const open=async()=>ort.InferenceSession.create(new Uint8Array(bytes),{executionProviders:useGPU?[custom?{name:'webgpu',device:custom}:'webgpu']:['wasm'],graphOptimizationLevel:'all',logSeverityLevel:2,...(useGPU&&label==='transcriber-taps.onnx'?{preferredOutputLocation:{hidden:'gpu-buffer',stem:'gpu-buffer'}}:{})});
   const backendLabel=()=>label+': '+(useGPU?('WebGPU requested'+(adapterName?' ['+adapterName+']':'')+(info?.isFallbackAdapter?' (software adapter)':'')+'; CPU operator fallback possible'):('WASM CPU'+(failure?' — '+failure:'')));
   try{report('Initializing '+label+' ('+(useGPU?(jsep?'WebGPU JSEP':'WebGPU native'):'WASM CPU')+')…');if(useGPU&&self.hmpGpuOv?.gpufail)throw Error('Simulated GPU out-of-memory at session creation (test override)');session=await open();if(useGPU){const actual=custom||ort.env.webgpu.device;watchDevice(actual);{const ai=actual?.adapterInfo,ik=i=>i?[i.vendor,i.architecture,i.device,i.description].map(x=>x||'').join('|'):'';if(ai&&info&&ik(ai)!==ik(info)){await session.release();throw Error('the model device is on GPU "'+ik(ai)+'", not on the selected GPU "'+(adapterName||'?')+'"');}if(!actual){}else report('Model device verified on '+(gpuPick?.name||adapterName||'GPU')+(ai?' (device.adapterInfo matches the selected adapter)':ort.env.webgpu.adapter===adapter?' (ORT holds the selected adapter)':' (browser cannot confirm the adapter)'));}report('WebGPU storage buffers per shader stage: adapter '+adapter.limits.maxStorageBuffersPerShaderStage+', device '+(actual?.limits?.maxStorageBuffersPerShaderStage??'unknown')+(jsep?' (automatic Concat grouping enabled)':''));}if(useGPU&&!custom&&!ort.env.webgpu.device){await session.release();throw Error(deviceFailure||'No GPUDevice was initialized');}}
   catch(e){throw Error(label+': '+(useGPU?'WebGPU initialization failed: ':'WASM CPU initialization failed: ')+errorText(e)+(useGPU?' — '+hmpGpuHint():''));}
   self.hmpTranscriptionBackend=backendLabel();report(self.hmpTranscriptionBackend);
   let ran=false;
   return {get inputNames(){return session.inputNames;},get outputNames(){return session.outputNames;},get inputMetadata(){return session.inputMetadata;},get outputMetadata(){return session.outputMetadata;},
    // ADD 2: run mode.  'full' is byte-for-byte the original behaviour.
    async run(...args){const before=dispatches;if(useGPU&&self.hmpGpuOv?.failseq&&++self.hmpSeqRuns===self.hmpGpuOv.failseq){try{ort.env.webgpu.device?.destroy?.();}catch{}throw Error(label+': WebGPU inference failed: simulated device loss (test override)');}const mode=self.hmpRunMode||'full';try{const active=useGPU?(custom||ort.env.webgpu.device):null;let output,validation=null;const scoped=!!active?.pushErrorScope&&mode!=='raw';const fatal0=gpuFatal;let oom=null;if(scoped){active.pushErrorScope('out-of-memory');active.pushErrorScope('validation');}try{const lostP=active?.lost?new Promise((_,rej)=>active.lost.then(i=>rej(Error('GPU device lost: '+(i?.reason||'')+' '+(i?.message||''))))):null;lostP?.catch(()=>{});output=await (lostP?Promise.race([session.run(...args),lostP]):session.run(...args));if(mode==='full'&&active?.queue?.onSubmittedWorkDone)await active.queue.onSubmittedWorkDone();}finally{if(scoped){validation=await active.popErrorScope();oom=await active.popErrorScope();}}if(oom)throw Error('WebGPU out of memory: '+oom.message);if(validation)throw Error('WebGPU validation: '+validation.message);if(gpuFatal>fatal0)throw Error('WebGPU device error during inference: '+gpuErrors.at(-1));if(deviceFailure)throw Error(deviceFailure);if(useGPU&&dispatchObservable){const n=dispatches-before;self.hmpTranscriptionBackend=label+': '+(n>0?'WebGPU compute observed ('+n+' dispatches)':'No WebGPU compute observed in latest inference')+(adapterName?' ['+adapterName+']':'')+(info?.isFallbackAdapter?' (software adapter)':'');}if(!ran){ran=true;report(self.hmpTranscriptionBackend);if(useGPU&&dispatchObservable&&dispatches===before)throw Error('No WebGPU compute dispatch observed; refusing silent CPU-only inference');}return output;}catch(e){throw Error(label+': '+(useGPU?'WebGPU inference failed: ':'WASM CPU inference failed: ')+errorText(e)+(useGPU?' — try the other WebGPU backend in Settings.':'') );}},async release(){await session.release();}};
  };
  return {ort,create,pick:gpuPick,get gpu(){return gpu;},state:()=>({failure:deviceFailure,fatal:gpuFatal,errors:gpuErrors.slice()}),refresh:async()=>{if(!gpuPick)return false;const sel=await hmpSelectAdapter(gpuPick);if(!sel.adapter)throw Error(sel.reason);adapter=sel.adapter;ort.env.webgpu.adapter=adapter;deviceFailure='';gpuErrors.length=0;gpuFatal=0;return true;},dispose:()=>urls.forEach(u=>URL.revokeObjectURL(u))};
 }catch(e){urls.forEach(u=>URL.revokeObjectURL(u));throw e;}
}

// ---------------------------------------------------------------------------------------------
// Sub-worker.  Serialised with toString() so it is self-contained; it is NOT run in the parent.
function hmpPoolWorkerMain(){
 'use strict';
 const L = 88, W = 400, C = 368;
 const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
 const hann = Float32Array.from({ length: W }, (_, i) => Math.max(.001, .5 - .5 * Math.cos(2 * Math.PI * i / (W - 1))));
 // verbatim from dettato-web.js
 function gatherWindow(notes, hidden, stem, s, T) { for (const n of notes) {
    const t = clamp(Math.round(n.start * 50), 0, T - 1), end = clamp(Math.ceil(n.end * 50), t + 1, T), l = n.pitch - 21;
    if (t >= s + W || end <= s)
        continue;
    const accumulate = (plane, src, stride, from, to) => { const lo = Math.max(from, s), hi = Math.min(to, s + W), den = to - from; if (hi <= lo)
        return; for (let j = lo; j < hi; j++) {
        const i = j - s, w = hann[i] / den;
        n.weights[plane] += w;
        for (let c = 0; c < C; c++)
            n.taps[plane * C + c] += src[(c * W + i) * stride + l] * w;
    } };
    accumulate(0, hidden, L, t, t + 1);
    accumulate(1, hidden, L, t, Math.min(end, t + 50));
    accumulate(2, stem, 96, t, Math.min(end, t + 10));
 } }
 function checkDims(t, dims, name) { if (!t || t.dims.length !== dims.length || dims.some((v, i) => v !== -1 && t.dims[i] !== v))
    throw Error('Unexpected ' + name + ' shape: ' + t?.dims); return t.data; }
 const now = () => performance.timeOrigin + performance.now();
 let runtime = null, ort = null, session = null, chain = Promise.resolve(), sim = {}, jobsDone = 0;
 // test hook (localStorage hmpGpuOverride): destroy this instance's device = a real device loss, as an OOM would cause
 function simCheck(d) {
  const hit = d.warm ? sim.failWarm : (sim.failAfter && ++jobsDone === sim.failAfter);
  if (!hit) return;
  if (!sim.nodestroy) try { ort?.env?.webgpu?.device?.destroy?.(); } catch {}
  throw Error('Simulated GPU out-of-memory / device loss (test override)');
 }
 const post = (m, tr) => self.postMessage(m, tr || []);

 // ===== GATHER SWAP POINT ==========================================================================
 // hmpPoolGather(input, notes, s, T) -> { taps: Float32Array(notes.length*3*C), weights: Float32Array(notes.length*3), tRun }
 //   input : Float32Array(128000)  the slicePad()ed audio of the window starting at frame s
 //   notes : Float64Array [start,end,pitch]*n  (seconds, seconds, MIDI pitch) of the notes overlapping the window
 //   taps/weights are the contributions of THIS window only (accumulated from zero); the parent sums windows in order.
 // A GPU-side gather replaces the body of this function (run ['hidden','stem'] on the GPU, gather on the GPU, read back
 // only 3*C floats per note) without touching the scheduler / protocol.
 // GPU path (unit X): hidden/stem stay on the GPU (preferredOutputLocation gpu-buffer) and the gather model reads them in
 // place on the same device; only 3*N*C floats come back.  OOM / device loss: no getData() fallback, the job fails and
 // the parent reassigns the window (fewer instances / sequential / CPU).  Other gather errors on a healthy device: CPU copy.
 let gather = null, gatherCalls = 0;
 async function hmpPoolGather(input, notesBuf, s, T, d = {}) {
  const n = notesBuf.length / 3, notes = new Array(n);
  for (let i = 0; i < n; i++)
    notes[i] = { start: notesBuf[3 * i], end: notesBuf[3 * i + 1], pitch: notesBuf[3 * i + 2], taps: new Float32Array(3 * C), weights: new Float32Array(3) };
  const tensor = new ort.Tensor('float32', input, [1, 128000]), dev = () => ort.env.webgpu?.device;
  let r = null, rb = 0, failed = '';
  try {
   r = await session.run({ audio: tensor }, ['hidden', 'stem']);
   const tRun = now();
   if (r.hidden?.location === 'gpu-buffer') {
    for (const [t, dims, name] of [[r.hidden, [1, C, W, L], 'hidden'], [r.stem, [1, C, W, 96], 'stem']])
     if (!t || t.dims.length !== dims.length || dims.some((v, i) => t.dims[i] !== v)) throw Error('Unexpected ' + name + ' shape: ' + t?.dims);
    if (sim.gatherFail) for (const t of [r.hidden, r.stem]) { const g = t.getData.bind(t); t.getData = (...a) => { rb++; return g(...a); }; }
    let gpuDone = false;
    if (gather) try {
     if (sim.gatherFail && !d.warm && ++gatherCalls === (+sim.gatherAt || 3)) throw hmpGatherSimFail(sim.gatherFail, dev());
     await gatherWindowGPU(ort, gather, r.hidden, r.stem, notes, s, T);
     gpuDone = true;
    } catch (e) {
     const fatal = await hmpGpuGatherFatal(e, dev(), runtime.state());
     failed = (fatal ? 'GPU memory/device problem, no readback' : 'other error, CPU copy') + ' (' + (e?.message || e) + ')';
     if (fatal) throw hmpGpuFatalError(fatal);
     post({ type: 'log', msg: 'GPU gather failed, CPU copy for this window: ' + (e?.message || e) });
    }
    if (!gpuDone) gatherWindow(notes, await r.hidden.getData(), await r.stem.getData(), s, T);   // notes untouched by a failed GPU gather
   }
   else gatherWindow(notes, checkDims(r.hidden, [1, C, W, L], 'hidden'), checkDims(r.stem, [1, C, W, 96], 'stem'), s, T);
   const taps = new Float32Array(n * 3 * C), weights = new Float32Array(n * 3);
   for (let i = 0; i < n; i++) { taps.set(notes[i].taps, i * 3 * C); weights.set(notes[i].weights, i * 3); }
   return { taps, weights, tRun };
  } finally {
   r?.hidden?.dispose?.(); r?.stem?.dispose?.(); tensor.dispose?.();
   if (failed && sim.gatherFail) post({ type: 'log', msg: '[test] gather failure (window s=' + s + '): ' + failed + '; hidden/stem getData calls: ' + rb + '; tensors disposed' });
  }
 }
 // ==================================================================================================

 async function init(d) {
  const t0 = now();
  sim = d.sim || {};
  let muted = false;   // gather.onnx init lines go to the console only (not "Model device verified" twice per instance)
  runtime = await hmpLoadLocalOrt(d.ortFiles, m => post({ type: 'log', msg: muted && !/^GPU device lost/.test(m) ? 'gather: ' + m : m }), d.backend, d.numThreads, d.gpu || null);
  ort = runtime.ort;
  self.hmpRunMode = d.runMode || 'full';
  const bytes = d.model instanceof Blob ? await d.model.arrayBuffer() : d.model;
  session = await runtime.create(bytes, 'transcriber-taps.onnx');
  const label = self.hmpTranscriptionBackend;
  if (runtime.gpu) {
   muted = true;
   try { gather = await runtime.create(hmpGatherModelBytes(), 'gather.onnx'); }
   catch (e) { const fatal = await hmpGpuGatherFatal(e, ort.env.webgpu?.device, runtime.state()); if (fatal) throw hmpGpuFatalError(fatal); gather = null; post({ type: 'log', msg: 'GPU gather unavailable, CPU gather: ' + (e?.message || e) }); }
   finally { muted = false; }
  }
  post({ type: 'ready', ms: now() - t0, label });
 }
 async function jobMaps(d) {
  simCheck(d);
  self.hmpRunMode = d.runMode || self.hmpRunMode;
  const t0 = now(), tensor = new ort.Tensor('float32', d.audio, [1, 128000]);
  const r = await session.run({ audio: tensor }, ['maps']);
  const t1 = now(), data = checkDims(r.maps, [1, 6, W, L], 'maps');
  if (d.verbose) post({ type: 'log', msg: 'maps job k=' + d.k + ' run ' + (t1 - t0).toFixed(0) + 'ms byteOffset=' + data.byteOffset + ' bufLen=' + data.buffer.byteLength + ' len=' + data.byteLength + ' shared=' + (typeof SharedArrayBuffer !== 'undefined' && data.buffer instanceof SharedArrayBuffer) });
  const sab = typeof SharedArrayBuffer !== 'undefined' && data.buffer instanceof SharedArrayBuffer;   // crossOriginIsolated: never transfer wasm heap memory
  const out = !sab && data.byteOffset === 0 && data.buffer.byteLength === data.byteLength ? data : data.slice();
  let nan = 0; for (let i = 0; i < out.length; i += 997) if (out[i] !== out[i]) nan++;   // cheap NaN probe
  r.maps.dispose?.(); tensor.dispose?.();
  post({ type: 'maps', k: d.k, maps: out, t0, t1, nan }, [out.buffer]);
 }
 async function jobTaps(d) {
  simCheck(d);
  self.hmpRunMode = d.runMode || self.hmpRunMode;
  const t0 = now(), g = await hmpPoolGather(d.audio, d.notes, d.s, d.T, d), t2 = now();
  post({ type: 'taps', k: d.k, taps: g.taps, weights: g.weights, t0, t1: g.tRun, t2 }, [g.taps.buffer, g.weights.buffer]);
 }
 self.onmessage = ({ data }) => {
  // every message is chained: the session sees exactly one run at a time, but the next job is already
  // queued here, so there is no parent round trip between two runs of the same instance.
  chain = chain.then(async () => {
   try {
    if (data.type === 'init') await init(data);
    else if (data.type === 'maps') await jobMaps(data);
    else if (data.type === 'taps') await jobTaps(data);
    else if (data.type === 'health') { const s = runtime?.state?.() || {}; post({ type: 'health', failure: s.failure || '', fatal: s.fatal || 0, last: s.errors?.at(-1) || '' }); }
    else if (data.type === 'simkill') { try { ort?.env?.webgpu?.device?.destroy?.(); } catch {} }
    else if (data.type === 'close') { try { await gather?.release(); } catch {} gather = null; try { await session?.release(); } catch {} try { ort?.env?.webgpu?.device?.destroy?.(); } catch {} runtime?.dispose(); post({ type: 'closed' }); }
   } catch (e) { post({ type: 'error', k: data.k, job: data.type, error: e?.message || String(e) }); }
  });
 };
}
function hmpPoolWorkerSource() { return [self.hmpGpuDescribe, self.hmpGpuClassify, self.hmpSelectAdapter, self.hmpGpuBench, self.hmpGpuHint, hmpLoadLocalOrt, hmpGatherModelBytes, gatherWindowGPU, gatherWindowGPUStart, gatherWindowGPUFinish, hmpGpuGatherFatal, hmpGpuFatalError, hmpGatherSimFail].map(f => f.toString()).join('\n') +
    '\nconst L = ' + L + ', W = ' + W + ', C = ' + C + ', HMP_P1 = ' + HMP_P1 + ', HMP_P2 = ' + HMP_P2 + ', HMP_CHUNK = ' + HMP_CHUNK + ', clamp = ' + clamp.toString() + ', hann = Float32Array.from(' + JSON.stringify(Array.from(hann)) + ');\n' +
    ';(' + hmpPoolWorkerMain.toString() + ')();\n'; }

// ---------------------------------------------------------------------------------------------
// Parent side.
const HMP_L = 88, HMP_W = 400, HMP_C = 368;
const hmpHann = Float32Array.from({ length: HMP_W }, (_, i) => Math.max(.001, .5 - .5 * Math.cos(2 * Math.PI * i / (HMP_W - 1))));
function hmpSlicePad(audio, start, length) { const out = new Float32Array(length), lo = Math.max(0, start), hi = Math.min(audio.length, start + length); if (hi > lo)
    out.set(audio.subarray(lo, hi), lo - start); return out; }

async function createWindowPool(opts) {
 const { ortFiles, model, backend = 'gpu', n = 2, depth = 2, numThreads = 1, runMode = 'full', jobTimeoutMs = 120000, initTimeoutMs = 180000, gpu = null, sim = {}, warmAudio = null, minGain = 1.1, report = () => {} } = opts;
 const url = URL.createObjectURL(new Blob([hmpPoolWorkerSource()], { type: 'text/javascript' }));
 const workers = [];   // alive instances
 const pool = { size: 0, initMs: 0, initInfo: [], backend, depth, runMode, lastTimeline: [], failures: [], nanProbe: 0, _all: [], _cur: null, _onFail: null };
 const t0 = performance.now();
 pool._fail = (w, error) => {
  if (!w.alive) return;
  w.alive = false; pool.failures.push('instance ' + w.id + ': ' + error); report('GPU instance ' + w.id + ' stopped (' + hmpPlainGpuReason(error) + '); the others take over its windows'); console.warn('[hmp pool] instance ' + w.id + ':', error);
  try { w.worker.terminate(); } catch {}
  const idx = workers.indexOf(w); if (idx >= 0) workers.splice(idx, 1);
  pool.size = workers.length;
  if (pool._onFail) pool._onFail(w, error);
 };
 // HMP: grow the pool ONE verified instance at a time (upper bound n).  Instance k is accepted only when
 //   (1) it initialises on the selected GPU (sub-worker checks the device's adapter),
 //   (2) it runs a warm-up window alone (heavy hidden/stem outputs = peak memory),
 //   (3) all accepted instances + k then run one window CONCURRENTLY with no device loss / OOM / internal error
 //       on ANY of them (an OOM can take the others down too), and
 //   (4) that concurrent round is >= minGain x the throughput with one instance fewer (on Windows a GPU that runs
 //       out of VRAM may page into shared system memory instead of failing: it then just gets slower).
 // The first rejected instance stops the growth; the earlier ones are re-verified and recreated once if they died.
 let nextId = 0;
 const warmSrc = warmAudio instanceof Float32Array && warmAudio.length === 128000 ? warmAudio : new Float32Array(128000);
 const call = (w, msg, ms) => new Promise(res => {
  const t = setTimeout(() => { if (w.wait) { w.wait = null; res({ type: 'error', error: 'no answer for ' + Math.round(ms / 1000) + ' s' }); } }, ms);
  w.wait = data => { clearTimeout(t); res(data); };
  try { w.worker.postMessage(msg); } catch (e) { w.wait = null; clearTimeout(t); res({ type: 'error', error: e?.message || String(e) }); }
 });
 const kill = async w => { if (!w || w.dead) return; w.alive = false; w.dead = true; const r = sim.noclose ? { type: 'skipped' } : await call(w, { type: 'close' }, 4000); if (sim.debug) report('[pool ' + w.id + '] close: ' + (r.type === 'closed' ? 'ok' : r.type + ' ' + (r.error || ''))); try { w.worker.terminate(); } catch {} };
 const spawn = async simOne => {
  const id = nextId++, w = { id, worker: new Worker(url), load: 0, alive: false, jobs: new Set(), wait: null };
  pool._all.push(w);
  w.worker.onerror = e => { e.preventDefault?.(); const m = e.message || 'worker error'; if (w.wait) { const f = w.wait; w.wait = null; f({ type: 'error', error: m }); } else if (w.alive) pool._fail(w, m); };
  w.worker.onmessage = ({ data }) => {
   if (data.type === 'log') {
    if (/^Model device verified|^\[test\]/.test(data.msg)) report('[pool ' + id + '] ' + data.msg); else console.log('[hmp pool ' + id + ']', data.msg);
    // the sub-worker's device was lost: fail this instance now instead of waiting for its job timeout
    if (/^GPU device lost/.test(data.msg)) { if (w.wait) { const f = w.wait; w.wait = null; f({ type: 'error', error: data.msg }); } else if (w.alive) pool._fail(w, data.msg); }
   }
   else if (w.wait) { const f = w.wait; w.wait = null; f(data); }
   else if (data.type === 'error') { if (w.alive) pool._fail(w, data.error); }
   else if (pool._cur && w.alive) pool._cur(w, data);
  };
  // model: Blob = shared, not copied (preferred); ArrayBuffer = structured-cloned once per instance.
  const r = await call(w, { type: 'init', ortFiles, model, backend, numThreads, runMode, gpu, sim: Object.assign({}, simOne || {}, sim.poolgatherfail ? { gatherFail: sim.poolgatherfail, gatherAt: sim.gatherat } : {}) }, initTimeoutMs);
  if (r.type !== 'ready') { await kill(w); throw Error(r.error || 'init failed'); }
  w.label = r.label; w.initMs = r.ms; return w;
 };
 const warmNotes = new Float64Array(3 * 256);
 for (let i = 0; i < 256; i++) { warmNotes[3 * i] = (i % 64) * 0.12; warmNotes[3 * i + 1] = (i % 64) * 0.12 + 1.2; warmNotes[3 * i + 2] = 21 + (i * 7) % 88; }
 const warmMsg = () => ({ type: 'taps', warm: true, k: -1, audio: warmSrc.slice(), notes: warmNotes.slice(), s: 0, T: HMP_W });
 const health = async w => { const r = await call(w, { type: 'health' }, 30000); return r.type === 'health' && !r.failure && !r.fatal ? '' : (r.error || r.failure || 'GPU error: ' + (r.last || 'out of memory / internal')); };
 const round = async ws => {
  const t = performance.now(), rs = await Promise.all(ws.map(w => call(w, warmMsg(), jobTimeoutMs))), wall = performance.now() - t;
  const hs = await Promise.all(ws.map(health));
  return { bad: ws.map((w, i) => rs[i].type !== 'taps' ? (rs[i].error || 'check window failed') : hs[i]), wall, tput: ws.length / wall * 1000 };
 };
 const accepted = []; let prev = 0;
 for (let k = 0; k < n; k++) {
  const num = k + 1, simOne = sim.failinit === num || sim.gpufail ? { failWarm: true, nodestroy: sim.nodestroy } : (sim.failrun === 'all' || sim.failrun === num ? { failAfter: 3 } : {});
  let w = null, why = '', r = null;
  try {
   w = await spawn(simOne);
   const a = await call(w, warmMsg(), jobTimeoutMs);
   if (a.type !== 'taps') throw Error(a.error || 'warm-up failed');
   r = await round([...accepted, w]);
   const bad = r.bad.map((x, i) => x && ((i < accepted.length ? 'instance ' + accepted[i].id : 'new instance') + ': ' + x)).filter(Boolean);
   if (bad.length) throw Error('concurrent check failed: ' + bad.join(' | '));
   if (k && r.tput < prev * minGain) throw Error('no worthwhile speed gain (' + prev.toFixed(2) + ' -> ' + r.tput.toFixed(2) + ' windows/s)');
  } catch (e) { why = e?.message || String(e); }
  if (!why) { accepted.push(w); prev = r.tput; report('GPU instance ' + num + ' verified (' + accepted.length + ' concurrent: ' + r.tput.toFixed(2) + ' windows/s)'); continue; }
  report('GPU instance ' + num + ' not used (' + hmpPlainGpuReason(why) + ')'); console.warn('[hmp pool] instance ' + num + ' rejected:', why);
  pool.failures.push('instance ' + num + ': ' + why);
  if (sim.killothers && accepted[0]) accepted[0].worker.postMessage({ type: 'simkill' });   // test: the OOM also took instance 1 down
  await kill(w);
  if (accepted.length) {   // re-verify the earlier instances; recreate (once) any that died
   const rv = await round(accepted), dead = accepted.filter((x, i) => rv.bad[i]);
   for (const x of dead) { report('GPU instance ' + x.id + ' was reset; recreating it'); console.warn('[hmp pool] instance ' + x.id + ' lost:', rv.bad[accepted.indexOf(x)]); }
   for (const x of dead) { accepted.splice(accepted.indexOf(x), 1); await kill(x); }
   for (let i = 0; i < dead.length; i++) {
    let w2 = null;
    try { w2 = await spawn({}); const a = await call(w2, warmMsg(), jobTimeoutMs); if (a.type !== 'taps') throw Error(a.error || 'warm-up failed'); accepted.push(w2); }
    catch (e) { await kill(w2); report('A GPU instance could not be recreated (' + hmpPlainGpuReason(e?.message || String(e)) + ')'); break; }
   }
   if (dead.length && accepted.length) {
    const rv2 = await round(accepted);
    for (let i = accepted.length - 1; i >= 0; i--) if (rv2.bad[i]) { report('GPU instance ' + accepted[i].id + ' was reset again'); console.warn('[hmp pool]', rv2.bad[i]); await kill(accepted[i]); accepted.splice(i, 1); }
   }
  }
  break;
 }
 for (const w of accepted) w.alive = true;
 workers.push(...accepted);
 workers.sort((a, b) => a.id - b.id);
 pool.size = workers.length;
 pool.initMs = performance.now() - t0;
 pool.initInfo = accepted.map(w => ({ i: w.id, ms: w.initMs, label: w.label }));
 for (const w of pool._all) if (!w.alive) { try { w.worker.terminate(); } catch {} }
 if (!workers.length) { URL.revokeObjectURL(url); throw Error('No pool instance could be verified: ' + pool.failures.join(' | ')); }

 // Generic scheduler.  count jobs; build(k) -> {msg, transfer} (called again if a job must be re-issued);
 // accept(k, result) is called strictly in order k = 0..count-1 regardless of completion order.
 // Every instance keeps `depth` jobs outstanding; a finished job immediately frees a slot for the next window.
 function schedule(count, build, accept, progress) {
  return new Promise((resolve, reject) => {
   let next = 0, merged = 0; const requeue = [], results = new Array(count), timeline = [];
   const wd = setInterval(() => {   // watchdog: no result from an instance with outstanding jobs for jobTimeoutMs
    const t = performance.now();
    for (const w of workers.slice()) if (w.alive && w.load > 0 && t - w.last > jobTimeoutMs) pool._fail(w, 'no result for ' + jobTimeoutMs + ' ms (device hang?)');
   }, 2000);
   const done = () => clearInterval(wd);
   const pump = () => {
    for (;;) {
     let best = null;
     for (const w of workers) if (w.alive && w.load < depth && (!best || w.load < best.load)) best = w;
     if (!best) return;
     let k;
     if (requeue.length) k = requeue.shift(); else if (next < count) k = next++; else return;
     const { msg, transfer } = build(k);
     msg.k = k; msg.runMode = pool.runMode; msg.verbose = pool.verbose; if (best.load === 0) best.last = performance.now(); best.load++; best.jobs.add(k);
     best.worker.postMessage(msg, transfer || []);
    }
   };
   pool._onFail = w => {   // an instance died: re-issue its jobs elsewhere
    for (const k of w.jobs) requeue.push(k);
    w.jobs.clear(); w.load = 0;
    if (!workers.length) { done(); pool._cur = null; reject(Error('All pool instances failed: ' + pool.failures.join(' | '))); } else pump();
   };
   pool._cur = (w, d) => {
    w.load--; w.jobs.delete(d.k); w.last = performance.now();
    timeline.push({ k: d.k, w: w.id, t0: d.t0, t1: d.t1, t2: d.t2 });
    results[d.k] = d;
    while (merged < count && results[merged]) {
     try { accept(merged, results[merged]); } catch (e) { done(); pool._cur = null; reject(e); return; }
     results[merged] = null; merged++; progress?.(merged, count);
    }
    if (merged === count) { done(); pool._cur = null; pool.lastTimeline = timeline; resolve(); } else pump();
   };
   pump();
  });
 }

 // ---- pass 1: maps ----
 pool.maps = async (a16, T, starts, progress) => {
  const maps = new Float32Array(6 * T * HMP_L), weights = new Float32Array(T);
  pool.nanProbe = 0;
  await schedule(starts.length,
   k => { const audio = hmpSlicePad(a16, starts[k] * 320, 128000); return { msg: { type: 'maps', audio }, transfer: [audio.buffer] }; },
   (k, d) => {   // overlap-add, identical loop to transcribe(), executed in window order
    pool.nanProbe += d.nan;
    const s = starts[k], data = d.maps;
    for (let i = Math.max(0, -s); i < Math.min(HMP_W, T - s); i++) {
     const t = s + i, w = hmpHann[i];
     weights[t] += w;
     for (let h = 0; h < 6; h++)
      for (let l = 0; l < HMP_L; l++)
       maps[(h * T + t) * HMP_L + l] += data[(h * HMP_W + i) * HMP_L + l] * w;
    }
   }, progress);
  for (let t = 0; t < T; t++)
   for (let h = 0; h < 6; h++)
    for (let l = 0; l < HMP_L; l++)
     maps[(h * T + t) * HMP_L + l] /= weights[t] || 1;
  return maps;
 };

 // ---- pass 2: per-note taps ----
 // Same window/note bookkeeping as transcribe(): notes sorted by start, contiguous [cursor,end) range per window.
 pool.windowNoteRanges = (notes, starts) => {
  const out = []; let cursor = 0;
  for (let k = 0; k < starts.length; k++) {
   const s = starts[k];
   while (cursor < notes.length && notes[cursor].end * 50 <= s) cursor++;
   let end = cursor;
   while (end < notes.length && notes[end].start * 50 < s + HMP_W) end++;
   out.push(end > cursor ? [cursor, end] : null);
  }
  return out;
 };
 pool.taps = async (a16, T, starts, notes, progress) => {
  const ranges = pool.windowNoteRanges(notes, starts), jobs = [];
  ranges.forEach((r, k) => { if (r) jobs.push(k); });
  if (!jobs.length) return;
  await schedule(jobs.length,
   j => {
    const k = jobs[j], [a, b] = ranges[k], nb = new Float64Array((b - a) * 3);
    for (let i = a; i < b; i++) { nb[3 * (i - a)] = notes[i].start; nb[3 * (i - a) + 1] = notes[i].end; nb[3 * (i - a) + 2] = notes[i].pitch; }
    const audio = hmpSlicePad(a16, starts[k] * 320, 128000);
    return { msg: { type: 'taps', audio, notes: nb, s: starts[k], T }, transfer: [audio.buffer, nb.buffer] };
   },
   (j, d) => {   // window order; start-from-zero partials added to the notes
    const k = jobs[j], [a, b] = ranges[k];
    for (let i = a; i < b; i++) {
     const nn = notes[i], o = (i - a) * 3 * HMP_C;
     for (let q = 0; q < 3 * HMP_C; q++) nn.taps[q] += d.taps[o + q];
     for (let p = 0; p < 3; p++) nn.weights[p] += d.weights[(i - a) * 3 + p];
    }
   }, progress);
 };

 pool.dispose = async () => {
  const all = pool._all.filter(w => w.alive);
  await Promise.all(all.map(w => new Promise(res => { const t = setTimeout(res, 4000); w.worker.onmessage = ({ data }) => { if (data.type === 'closed') { clearTimeout(t); res(); } }; w.worker.postMessage({ type: 'close' }); })));
  for (const w of pool._all) { w.alive = false; try { w.worker.terminate(); } catch {} }
  URL.revokeObjectURL(url); workers.length = 0; pool.size = 0;
 };
 return pool;
}

// Parallel transcription windows (HMP): windows are independent, so N model instances (nested Workers) run them
// concurrently; results are accumulated in window order (identical maps, taps equal up to float32 rounding).
// Upper bound only; the real size is found by createWindowPool's verified growth.  Integrated GPUs share system
// memory with the browser and the OS: no pool there (sequential, one model instance).
function hmpPoolSize(backend) {
    const pick = self.hmpGpuPick, ov = self.hmpGpuOv || {};
    if (backend === 'cpu' || !pick) return 0;
    if (Number.isFinite(ov.pool)) return Math.max(0, Math.min(3, ov.pool));
    // name hidden (always in Firefox): conservative N=1 unless the short compute test shows a clearly high-end GPU
    // (this test measures ~17-19k on an RTX 5090; integrated GPUs are far below 8000)
    if (pick.cls === 'unknown') return pick.gflops >= 8000 ? 3 : 1;
    return { discrete: 3, integrated: 1, software: 0 }[pick.cls] ?? 1;
}
// progress text is read by non-technical users: plain words, details go to the console
function hmpPlainGpuReason(m) { m = String(m || ''); return /memory|oom/i.test(m) ? 'not enough GPU memory' : /speed gain/i.test(m) ? 'no speed gain' : /lost|destroy|reset/i.test(m) ? 'GPU reset' : /no answer|timeout/i.test(m) ? 'GPU not responding' : 'GPU not available'; }
async function pooledNoteAnalysis(a16, T, starts, duration, report, progress) {
    const files = self.hmpOrtFiles, backend = self.hmpBackend, model = self.reverseLocalModels?.['transcriber-taps.onnx'], pick = self.hmpGpuPick;
    const gname = pick ? pick.name + ' [' + pick.cls + ']' : 'GPU', seq = () => { if (backend !== 'cpu') self.hmpGpuSummary = '1 GPU instance (sequential) on ' + gname; };
    const n = hmpPoolSize(backend);
    if (n < 2 || !files || !(model instanceof ArrayBuffer) || typeof Worker === 'undefined') { seq(); return null; }
    let pool = null;
    try {
        pool = await createWindowPool({ ortFiles: files, model: new Blob([model]), backend, n, depth: 2, numThreads: 1, report, gpu: pick, sim: self.hmpGpuOv || {}, minGain: Number.isFinite(parseFloat(self.hmpGpuOv?.mingain)) ? parseFloat(self.hmpGpuOv.mingain) : 1.1, warmAudio: hmpSlicePad(a16, starts[0] * 320, 128000) });
        self.hmpGpuSummary = pool.size + ' GPU instance' + (pool.size > 1 ? 's' : '') + ' verified on ' + gname;
        const verified = pool.size;
        report('Parallel transcription ready');
        const maps = await pool.maps(a16, T, starts, (done, total) => progress('Note analysis', done, total));
        const notes = decodeMaps(maps, T, duration);
        await pool.taps(a16, T, starts, notes, (done, total) => progress('Instrument features', done, total));
        if (pool.size < verified) self.hmpGpuSummary += ' (' + pool.size + ' still alive at the end)';
        return { maps, notes };
    } catch (e) {
        report('Parallel GPU mode stopped (' + hmpPlainGpuReason(e?.message || String(e)) + '); continuing with one GPU instance'); console.warn('[hmp pool]', e);
        await pool?.dispose(); pool = null;
        // the main worker has not created a WebGPU device yet: re-acquire the same GPU on a fresh adapter so the
        // sequential session does not inherit anything from the failed instances
        try { if (await self.hmpOrtRuntime?.refresh?.()) report('Re-acquired ' + gname + ' for sequential analysis'); } catch (e2) { console.warn('[hmp] GPU re-acquire:', e2); }
        seq();
        return null;
    } finally {
        await pool?.dispose();
    }
}

// Bounded 24-second groups; instrument logits, not the upstream embedding-based track decoder.
function groupWindows(notes) { const out = []; let i = 0; while (i < notes.length) {
    const start = notes[i].start, end = start + 24;
    let j = i;
    while (j < notes.length && j - i < 768 && notes[j].start < end)
        j++;
    out.push({ start, notes: notes.slice(i, j) });
    i = j;
} return out; }
function applyInstrumentLogits(notes, logits) { for (let i = 0; i < notes.length; i++) {
    let k = 0;
    for (let j = 1; j < 73; j++)
        if (logits[i * 73 + j] > logits[i * 73 + k])
            k = j;
    notes[i].program = exports.PROGRAMS[k];
    notes[i].instrument = exports.NAMES[k];
} }
function drumNotes(prob, vel, T, keys, base = 0, from = 0, to = Infinity, program = -1) { const out = []; for (let k = 0; k < keys.length; k++) {
    let last = -3;
    for (let t = 0; t < T; t++) {
        const p = prob[t * keys.length + k];
        if (p < .5 || t - last < 3 || (t && p <= prob[(t - 1) * keys.length + k]) || (t + 1 < T && p < prob[(t + 1) * keys.length + k]))
            continue;
        const start = base + t * .02;
        if (start < from || start >= to)
            continue;
        last = t;
        const v = vel ? vel[t * keys.length + k] : p;
        out.push({ start, end: start + .08, pitch: keys[k], velocity: clamp(Math.round(v * 127), 1, 127), program, drum: program === -1, fromPercussionModel:true, instrument: program === -1 ? 'Drums' : 'Timpani' });
    }
} return out; }
// Standard MIDI type 1. One GM channel per selected instrument, channel 10 for drums.
// More than 15 melodic instruments are explicitly rejected, rather than silently misassigned.
const be = (v, n) => Array.from({ length: n }, (_, i) => (v >>> ((n - i - 1) * 8)) & 255);
const ascii = s => Array.from(new TextEncoder().encode(s));
function vlq(v) { let a = [v & 127]; while ((v >>>= 7) > 0)
    a.unshift((v & 127) | 128); return a; }
function track(events) { events.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const a = []; let last = 0; for (const [t, , bytes] of events) {
    a.push(...vlq(t - last), ...bytes);
    last = t;
} a.push(0, 255, 47, 0); const out = new Uint8Array(a.length + 8); out.set([...ascii('MTrk'), ...be(a.length, 4)]); out.set(a, 8); return out; }
// Score quantization of transcribed notes (HMP): beat tracking from audio onsets + note accents with tempo continuity,
// meter/downbeat from bass and kick accents, grid (8th/16th/triplet) limited by the measured timing jitter,
// note values snapped to standard lengths and held to the next onset in the same staff.
// HMP transcription quantizer: beat tracking on audio, meter/downbeat, grid resolution, note-value snapping.
function hmpStableBeatGrid(on,fps,c0,notes){
 const F=on.length;if(F<fps*24)return null;
 const W=Math.min(F,Math.round(fps*18)),parts=Math.min(8,Math.floor(F/W));if(parts<2)return null;
 const windows=[];for(let j=0;j<parts;j++){
  const start=Math.round(j*(F-W)/(parts-1));let total=0;for(let i=0;i<W;i++)total+=on[start+i];
  if(total>1e-6)windows.push({start,total});
 }if(windows.length<2)return null;
 // A bounded number of samples, evenly spanning the track. Search a musical quarter
 // pulse, not the much stronger eighth-note subdivision. Weight each window equally.
 function pulse(bpm,detail=false){const w=2*Math.PI*bpm/(60*fps),cr=Math.cos(w),sr=Math.sin(w);let re=0,im=0,local=0,support=0;
  for(const {start,total} of windows){let c=Math.cos(w*start),s=Math.sin(w*start),r=0,z=0;
   for(let i=0;i<W;i++){const v=on[start+i];r+=v*c;z+=v*s;const nc=c*cr-s*sr;s=s*cr+c*sr;c=nc;}
   r/=total;z/=total;const a=Math.hypot(r,z);re+=r;im+=z;local+=a;if(a>=.055)support++;
  }
  const strength=Math.hypot(re,im)/windows.length,coherence=Math.hypot(re,im)/Math.max(1e-12,local),score=strength*Math.exp(-.5*(Math.log2(bpm/120)/.6)**2);
  return {bpm,strength,coherence,support,score,phase:Math.atan2(im,re)/w/fps+c0};
 }
 // Eighth-note subdivisions may carry the strongest coherent energy. Test the
 // fundamental AND its second harmonic, but never interpret a third harmonic as a beat.
 function candidate(bpm){const a=pulse(bpm),h=pulse(bpm*2);const prior=Math.exp(-.5*(Math.log2(bpm/120)/.6)**2);const usable=(a.strength>=.035&&a.support>=Math.ceil(windows.length*.75))||(h.strength>.30&&h.coherence>.95&&h.support===windows.length);const useH=usable&&h.strength*.75>a.strength;const p=useH?h:a;return {...p,bpm,harmonic:useH?2:1,score:prior*(useH?.75*h.strength:a.strength)};}
 let best=null;for(let bpm=72;bpm<=180;bpm+=.25){const p=candidate(bpm);if(!best||p.score>best.score)best=p;}
 const coarse=best.bpm;for(let i=-30;i<=30;i++){const p=candidate(coarse+i*.01);if(p.score>best.score)best=p;}
 // Refuse to turn genuine rubato/tempo changes or weak periodic material into a rigid grid.
 if(best.strength<(best.harmonic===2?.18:.075)||best.coherence<.86||best.support<Math.ceil(windows.length*.75))return null;
 const period=60/best.bpm,mod=(x,m)=>((x%m)+m)%m;
 // Choose the quarter-beat phase from the fundamental or, for an eighth-note pulse,
 // the two possible alternating beat positions. Note attacks refine detector latency.
 let phase=mod(best.phase,period/best.harmonic),r=0,z=0,n=0;
 if(notes)for(const note of notes){if(!Number.isFinite(note.start))continue;const a=2*Math.PI*note.start/(period/2);r+=Math.cos(a);z+=Math.sin(a);n++;}
 if(n&&Math.hypot(r,z)/n>.25){const half=period/2,q=mod(Math.atan2(z,r)*half/(2*Math.PI),half);let delta=mod(q-phase+half/2,half)-half/2;if(Math.abs(delta)<period*.18)phase=mod(phase+delta,period);}
 if(best.harmonic===2){const vote=[0,0];if(notes)for(const note of notes){const q=(note.start-phase)/(period/2),k=Math.round(q);if(Math.abs(q-k)>.25)continue;vote[mod(k,2)]+=note.drum&&(note.pitch===35||note.pitch===36)?3:!note.drum&&note.pitch<55?2:.25;}if(vote[1]>vote[0]*1.15)phase=mod(phase+period/2,period);}
 // A weak eighth-note harmonic does not imply a weak rhythmic grid. A strong
 // sixteenth pulse can expose a stable sub-beat phase error in the audio fundamental.
 // Refine frequency from unwrapped phase drift in four equal time windows, only
 // when independent audio and note attacks both support the subdivision.
 let beatPeriod=period, beatBpm=best.bpm;
 if(notes?.length>=128){
  const candidates=[4,6].map(subdiv=>{const cell=period/subdiv,audio=pulse(best.bpm*subdiv);let r=0,z=0,n=0;for(const note of notes){if(!Number.isFinite(note.start))continue;const a=2*Math.PI*note.start/cell;r+=Math.cos(a);z+=Math.sin(a);n++;}return {subdiv,cell,audio,score:Math.hypot(r,z)/Math.max(1,n)*audio.strength*audio.coherence};}).sort((a,b)=>b.score-a.score);
  const {subdiv,cell,audio}=candidates[0];
  const bins=Array.from({length:4},()=>({r:0,z:0,t:0,n:0}));
  let rr=0,zz=0,nn=0;
  for(const note of notes){const t=note.start;if(!Number.isFinite(t)||t<0||t>F/fps)continue;
   const a=2*Math.PI*t/cell,c=Math.cos(a),s=Math.sin(a),q=bins[Math.min(3,Math.floor(4*t/(F/fps)))];
   q.r+=c;q.z+=s;q.t+=t;q.n++;rr+=c;zz+=s;nn++;}
  if(nn>=128&&Math.hypot(rr,zz)/nn>.75&&audio.strength>.22&&audio.coherence>.85&&bins.every(q=>q.n>=16&&Math.hypot(q.r,q.z)/q.n>.65)){
   const pts=[];for(const q of bins){let y=Math.atan2(q.z,q.r)*cell/(2*Math.PI);if(pts.length)y=pts.at(-1)[1]+mod(y-pts.at(-1)[1]+cell/2,cell)-cell/2;pts.push([q.t/q.n,y]);}
   const mx=pts.reduce((s,p)=>s+p[0],0)/pts.length,my=pts.reduce((s,p)=>s+p[1],0)/pts.length;
   const slope=pts.reduce((s,p)=>s+(p[0]-mx)*(p[1]-my),0)/Math.max(1e-12,pts.reduce((s,p)=>s+(p[0]-mx)**2,0));
   const intercept=my-slope*mx,err=Math.max(...pts.map(p=>Math.abs(p[1]-intercept-slope*p[0])));
   if(Math.abs(slope)<.002&&err<cell*.12){
    beatPeriod=period*(1+slope);beatBpm=60/beatPeriod;
    const fine=beatPeriod/subdiv;let r=0,z=0;
    for(const note of notes){if(!Number.isFinite(note.start))continue;const a=2*Math.PI*note.start/fine;r+=Math.cos(a);z+=Math.sin(a);}
    const q=mod(Math.atan2(z,r)*fine/(2*Math.PI),fine);
    // Preserve the already selected quarter-beat phase, only correct sub-beat error.
    phase=mod(phase+mod(q-phase+fine/2,fine)-fine/2,beatPeriod);
   }
  }
 }
 // Resolve alternating half-beat phases with independently repeated backbeat evidence.
 // An eighth-note pulse alone cannot identify the quarter-note phase.
 if(best.harmonic===2&&notes?.length){
  const votes=[0,0],windows=Array.from({length:4},()=>[0,0]);
  for(const note of notes){if(!note.drum||note.pitch<37||note.pitch>40)continue;
   const q=(note.start-phase)/(beatPeriod/2),k=Math.round(q);if(Math.abs(q-k)>.18)continue;
   const j=mod(k,2),w=Math.min(3,Math.max(0,Math.floor(4*note.start/(F/fps))));votes[j]++;windows[w][j]++;}
  const total=votes[0]+votes[1],active=windows.filter(w=>w[0]+w[1]>=8);
  if(total>=32&&votes[1]>votes[0]*2&&active.length>=2&&active.every(w=>w[1]>w[0]*1.5))phase=mod(phase+beatPeriod/2,beatPeriod);
 }
 // Keep a small origin offset as a single lead-in interval, not cumulative
 // tempo wobble or a spurious pickup. This aligns the actual detected attacks
 // without changing their playback seconds (the encoder projects seconds).
 const beats=[];let first=0;
 if(Math.min(phase,beatPeriod-phase)<beatPeriod*.13){const offset=phase>beatPeriod/2?phase-beatPeriod:phase;phase=offset;beats.push(0);first=1;}
 for(let i=first;phase+i*beatPeriod<=F/fps+beatPeriod;i++)beats.push(phase+i*beatPeriod);
 return {bpm:beatBpm,beats,locked:true,lock:{strength:best.strength,coherence:best.coherence,support:best.support,windows:windows.length,phase,harmonic:best.harmonic}};
}

function hmpBeatTrack(x,rate,notes){
 const n1=rate>32000?2048:1024,h1=n1/4,fps=rate/h1,F=Math.max(0,Math.floor((x.length-n1)/h1)+1);if(F<fps*4)return {bpm:0,beats:[]};
 const NB=40,mel=f=>2595*Math.log10(1+f/700),imel=m=>700*(10**(m/2595)-1),edges=[],kmax=n1/2;
 for(let i=0;i<=NB+1;i++)edges.push(imel(mel(30)+(mel(Math.min(8000,rate/2-1))-mel(30))*i/(NB+1))*n1/rate);
 const cs=new Float64Array(n1/2),sn=new Float64Array(n1/2),rev=new Uint32Array(n1),win=new Float64Array(n1),re=new Float64Array(n1),im=new Float64Array(n1);
 for(let i=0;i<n1/2;i++){cs[i]=Math.cos(2*Math.PI*i/n1);sn[i]=-Math.sin(2*Math.PI*i/n1);}
 for(let i=0,j=0;i<n1;i++){rev[i]=j;let b=n1>>1;while(b&&(j&b)){j^=b;b>>=1;}j^=b;}
 for(let i=0;i<n1;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/n1);
 const env=new Float64Array(F);let prev=new Float64Array(NB),cur=new Float64Array(NB);
 for(let f=0;f<F;f++){const at=f*h1;for(let i=0;i<n1;i++){re[rev[i]]=(x[at+i]||0)*win[i];im[rev[i]]=0;}
  for(let size=2;size<=n1;size<<=1){const half=size>>1,step=n1/size;for(let i=0;i<n1;i+=size)for(let k=0;k<half;k++){const c=cs[k*step],s=sn[k*step],a=i+k,b=a+half,tr=re[b]*c-im[b]*s,ti=re[b]*s+im[b]*c;re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;}}
  let flux=0;for(let b=0;b<NB;b++){const lo=edges[b],mid=edges[b+1],hi=edges[b+2];let e=0;
   for(let k=Math.max(1,Math.ceil(lo));k<=Math.min(kmax,Math.floor(hi));k++){const w=k<=mid?(k-lo)/(mid-lo):(hi-k)/(hi-mid),m2=re[k]*re[k]+im[k]*im[k];e+=w*m2;}
   cur[b]=Math.log(1+1000*e);const d=cur[b]-prev[b];if(d>0&&f)flux+=d;}
  env[f]=flux;const t=prev;prev=cur;cur=t;}
 const W=Math.max(1,Math.round(fps*.5)),cum=new Float64Array(F+1);for(let i=0;i<F;i++)cum[i+1]=cum[i]+env[i];
 const on=new Float64Array(F);let ss=0;for(let i=0;i<F;i++){const a=Math.max(0,i-W),b=Math.min(F,i+W+1),v=Math.max(0,env[i]-(cum[b]-cum[a])/(b-a));on[i]=v;ss+=v*v;}
 const sd=Math.sqrt(ss/F)||1;for(let i=0;i<F;i++)on[i]/=sd;
 const c0=n1/2/rate,nf=t=>Math.round((t-c0)*fps);let shift=0;
 const stable=hmpStableBeatGrid(on,fps,c0,notes);if(stable)return stable;
 if(notes&&notes.length){const ne=new Float64Array(F);for(const n of notes){const f=nf(n.start);if(f<0||f>=F)continue;
   ne[f]+=((n.velocity||64)/127)*(n.drum?(n.pitch===35||n.pitch===36?2:n.pitch===38||n.pitch===40?1.2:.4):(n.pitch<52?1.6:1));}
  const sm=new Float64Array(F);for(let i=0;i<F;i++)for(let d=-1;d<=1;d++){const j=i+d;if(j>=0&&j<F)sm[j]+=ne[i]*(d?.5:1);}
  let s2=0;for(let i=0;i<F;i++)s2+=sm[i]*sm[i];const sd2=Math.sqrt(s2/F)||1;
  // align the audio onset curve to the transcribed note times (the notes are what gets quantized)
  const R=Math.round(fps*.12);let bs=-Infinity;for(let d=-R;d<=R;d++){let c=0;for(let i=Math.max(0,-d);i<F&&i+d<F;i++)c+=on[i+d]*sm[i];if(c>bs){bs=c;shift=d;}}
  if(shift){const o2=new Float64Array(F);for(let i=0;i<F;i++){const j=i+shift;o2[i]=j>=0&&j<F?on[j]:0;}on.set(o2);}for(let i=0;i<F;i++)on[i]=on[i]+.5*sm[i]/sd2;}
 const minL=Math.max(2,Math.floor(fps*60/220)),maxL=Math.min(F-1,Math.ceil(fps*60/40)),ac=new Float64Array(2*maxL+3);
 // windowed autocorrelation: robust to slow tempo drift (rubato) that smears long lags of a global AC
 const WN=Math.round(fps*10),WH=Math.round(fps*5);
 for(let w0=0;w0===0||w0+WN<=F;w0+=WH){const w1=Math.min(F,w0+WN),loc=new Float64Array(2*maxL+3);let z=0;
  for(let l=minL-1;l<=2*maxL+1&&l<w1-w0;l++){let s=0;for(let i=w0;i+l<w1;i++)s+=on[i]*on[i+l];loc[l]=s/(w1-w0-l);if(l<=maxL)z=Math.max(z,loc[l]);}
  if(z>0)for(let l=0;l<loc.length;l++)ac[l]+=loc[l]/z;if(w1>=F)break;}
 // accent function: low/bass and chord onsets mark beats more than melody fill-ins
 const acc=new Float64Array(F);if(notes)for(const n of notes){const f=nf(n.start);if(f>=0&&f<F)acc[f]+=n.drum?(n.pitch===35||n.pitch===36?2:.3):(n.pitch<55?1.5:.35);}
 const accS=new Float64Array(F);for(let i=0;i<F;i++)for(let d=-2;d<=2;d++){const j=i+d;if(j>=0&&j<F)accS[i]+=acc[j]*(1-Math.abs(d)/3);}
 const cands=[];for(let l=minL;l<=maxL;l++){const bpm=60*fps/l,w=Math.exp(-.5*(Math.log2(bpm/105)/.75)**2),sc=(ac[l]+.5*(ac[2*l]||0))*w;
  if(ac[l]>=ac[l-1]&&ac[l]>=ac[l+1])cands.push([sc,l]);}
 cands.sort((x,y)=>y[0]-x[0]);let bl=cands.length?cands[0][1]:Math.round(fps*60/120);
 const refine=l=>{if(l>minL&&l<maxL){const a=ac[l-1],b=ac[l],c=ac[l+1],d=a-2*b+c;if(d<0)return l+.5*(a-c)/d;}return l;};
 // tempo-continuity DP over (beat frame, interval): each interval is compared with the previous one, so rubato is followed
 const track=p0=>{const kLo=Math.max(2,Math.floor(p0*.7)),kHi=Math.ceil(p0*1.45),K=kHi-kLo+1,S=new Float32Array(F*K).fill(-1e9),B=new Int16Array(F*K).fill(-1),pen=new Float32Array(K*K);
  for(let a=0;a<K;a++)for(let b=0;b<K;b++)pen[a*K+b]=300*Math.log((a+kLo)/(b+kLo))**2;
  const pri=new Float32Array(K);for(let k=0;k<K;k++)pri[k]=20*Math.log((k+kLo)/p0)**2;
  const ob=t=>1*on[t]+1.5*(accS[t]||0);
  for(let t=0;t<F;t++)for(let k=0;k<K;k++){const u=t-(k+kLo);let best=0,arg=-1;
   if(u>=0){const row=u*K;for(let k2=0;k2<K;k2++){const v=S[row+k2];if(v<=-1e8)continue;const c=v-pen[k*K+k2];if(c>best){best=c;arg=k2;}}}
   else if(u<-(k+kLo)*.5)continue;
   S[t*K+k]=ob(t)+best-pri[k];B[t*K+k]=arg;}
  let end=0,ek=0,ev=-Infinity;for(let t=Math.max(0,F-Math.round(p0*1.5));t<F;t++)for(let k=0;k<K;k++)if(S[t*K+k]>ev){ev=S[t*K+k];end=t;ek=k;}
  const out=[];let t=end,k=ek;while(t>=0){out.push(t);const pk=B[t*K+k];if(pk<0)break;t-=k+kLo;k=pk;}
  out.reverse();return {beats:out,score:ev};};
 let lag=refine(bl),res=track(lag),bpm=60*fps/lag;
 // octave check: track at half tempo too; keep the slower one if bass/chord accents prefer it
 if(60*fps/(2*lag)>=45){const strength=(bf,sh)=>{let s=0;for(const f of bf){const g=Math.round(f+sh);if(g>=0&&g<F)s+=accS[g]+.3*on[g];}return s/Math.max(1,bf.length);};
  const bf=res.beats,ev=bf.filter((_,i)=>!(i&1)),od=bf.filter((_,i)=>i&1),se=strength(ev,0),so=strength(od,0),mx=Math.max(se,so),mn=Math.min(se,so);
  if(mx>1.35*mn&&60*fps/lag>=400){const keep=se>=so?0:1;res={beats:bf.filter((_,i)=>(i&1)===keep)};bpm/=2;}}
 const bf=res.beats;
 return {bpm,shift:shift/fps,beats:bf.map(t=>t/fps+c0)};}
// notes: [{start,end,pitch,velocity,drum,program}] seconds. Returns {notes:[{...,ta,tb}], ppq, tempos:[[tick,usPerQuarter]], meter, pickup, grid}
function hmpQuantize(notes,beatInfo,duration,opts={}){
 const PPQ=480;let b=(beatInfo.beats||[]).filter((t,i,a)=>!i||t>a[i-1]+.05);
 // remove frame-rate jitter from beat times: local linear fit over +-3 beats (keeps real tempo changes, drops 1-frame wobble)
 if(!beatInfo.locked&&b.length>7){const sm=b.map((_,i)=>{const lo=Math.max(0,i-3),hi=Math.min(b.length-1,i+3);let n=0,sx=0,sy=0,sxx=0,sxy=0;for(let k=lo;k<=hi;k++){n++;sx+=k;sy+=b[k];sxx+=k*k;sxy+=k*b[k];}const d=n*sxx-sx*sx,sl=d?(n*sxy-sx*sy)/d:0;return (sy-sl*sx)/n+sl*i;});
  if(sm.every((t,i)=>!i||t>sm[i-1]+.05))b=sm;}
 if(b.length<4){const p=60/120;b=[];for(let t=0;t<=duration+p;t+=p)b.push(t);}
 const per=(()=>{const d=[];for(let i=1;i<b.length;i++)d.push(b[i]-b[i-1]);d.sort((x,y)=>x-y);return d[d.length>>1];})();
 while(b[b.length-1]<duration+per)b.push(b[b.length-1]+per);
 // leading region before the first tracked beat: whole beats at the median period
 let lead=b[0]>1e-8?Math.max(1,Math.round(b[0]/per)):0;const pos=t=>{if(t<b[0])return lead-(b[0]-t)/(b[0]/Math.max(1,lead)||per);let lo=0,hi=b.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(b[m]<=t)lo=m;else hi=m;}return lead+lo+(t-b[lo])/(b[lo+1]-b[lo]);};
 // Keep the detected beat phase; do not round it away at the origin.
 // ---- meter + downbeats: per-beat cues (harmonic change, bass/kick attacks, long-note starts) + bar-position Viterbi ----
 const nb=lead+b.length,bass=new Float64Array(nb),kick=new Float64Array(nb),snare=new Float64Array(nb),longs=new Float64Array(nb),chroma=Array.from({length:nb},()=>new Float64Array(12));
 for(const n of notes){const p0=pos(n.start),p1=pos(n.end),i=Math.round(p0),near=Math.abs(p0-i)<=.15&&i>=0&&i<nb,v=(n.velocity||64)/127;
  if(n.drum){if(near&&(n.pitch===35||n.pitch===36))kick[i]+=v;else if(near&&n.pitch>=37&&n.pitch<=40)snare[i]+=v;continue;}
  if(near){if(n.pitch<55)bass[i]+=v*(n.pitch<43?1.5:1);if(p1-p0>=1.8)longs[i]+=v;}
  for(let k=Math.max(0,Math.floor(p0));k<Math.min(nb,Math.ceil(p1));k++){const o=Math.min(p1,k+1)-Math.max(p0,k);if(o>0)chroma[k][n.pitch%12]+=o*v*(n.pitch<55?1.5:1);}}
 const hchg=new Float64Array(nb),norm=c=>Math.hypot(...c)||1;
 for(let i=1;i<nb;i++){const a=chroma[i-1],c=chroma[i];let d=0;for(let k=0;k<12;k++)d+=a[k]*c[k];const na=norm(a),nc=norm(c);hchg[i]=(Math.hypot(...a)>0&&Math.hypot(...c)>0)?1-d/(na*nc):0;}
 const z=x=>{let m=0,s=0;for(const v of x)m+=v;m/=x.length||1;for(const v of x)s+=(v-m)**2;s=Math.sqrt(s/(x.length||1))||1;return Array.from(x,v=>(v-m)/s);};
 const zb=z(bass),zk=z(kick),zl=z(longs),zh=z(hchg),zs=z(snare),cue=new Float64Array(nb);for(let i=0;i<nb;i++)cue[i]=.4*zh[i]+zb[i]+.8*zk[i]+.6*zl[i]-zs[i];
 const viterbi=M=>{const JUMP=-40,S=new Float64Array(M),B=[];let cur=new Float64Array(M);
  for(let p=0;p<M;p++)cur[p]=p===0?cue[0]:0;
  for(let i=1;i<nb;i++){const nx=new Float64Array(M).fill(-Infinity),bk=new Int8Array(M);
   for(let p=0;p<M;p++)for(let q=0;q<M;q++){const v=cur[q]+((q+1)%M===p?0:JUMP);if(v>nx[p]){nx[p]=v;bk[p]=q;}}
   for(let p=0;p<M;p++)nx[p]+=p===0?cue[i]:0;B.push(bk);cur=nx;}
  let p=0;for(let q=1;q<M;q++)if(cur[q]>cur[p])p=q;const score=cur[p],path=new Int8Array(nb);path[nb-1]=p;
  for(let i=nb-1;i>0;i--){p=B[i-1][p];path[i-1]=p;}return {score,path};};
 // meter choice: mean downbeat cue per bar, small preference for 4
 let meter=4,best=null,bestS=-Infinity;if(!beatInfo.locked)for(const M of [4,3]){const r=viterbi(M);let s=0,c=0;for(let i=0;i<nb;i++)if(r.path[i]===0){s+=cue[i];c++;}const sc=s/Math.max(1,c)*(M===4?1.1:1);if(sc>bestS){bestS=sc;best=r;meter=M;}}
 if(beatInfo.locked){
  // Phase is a single cyclic offset, not a state that can jump between bars.
  // Compare repeated accents per phase; require a substantial advantage for triple meter.
  const fixed=M=>{let winner={score:-Infinity,phase:0};for(let p=0;p<M;p++){let sum=0,count=0;for(let i=p;i<nb;i+=M){sum+=cue[i];count++;}const score=sum/Math.max(1,count);if(score>winner.score)winner={score,phase:p};}return winner;};
  const four=fixed(4),three=fixed(3);meter=three.score>four.score+.45?3:4;const phase=(meter===3?three:four).phase;
  best={path:Int8Array.from({length:nb},(_,i)=>(i-phase+meter)%meter)};
 }
 const downs=[];for(let i=0;i<nb;i++)if(best.path[i]===0)downs.push(i);
 const phase=downs.length?downs[0]:0,tsEvents=[];if(phase>0)tsEvents.push([0,phase]);
 for(let k=0;k<downs.length;k++){const len=(k+1<downs.length?downs[k+1]:Infinity)-downs[k],num=Number.isFinite(len)&&len!==meter&&len>0&&len<=8?len:meter;if(!tsEvents.length||tsEvents[tsEvents.length-1][1]!==num)tsEvents.push([downs[k],num]);}
 // timing noise: spread of onsets that are close to a beat or an 8th (seconds); the grid may not be finer than ~2.5 sigma
 const dev=[];for(const n of notes){if(n.drum)continue;const p=pos(n.start),f2=p*2,d=Math.abs(f2-Math.round(f2))/2;if(d<.12)dev.push(d*per);}
 dev.sort((x,y)=>x-y);const sigma=Math.max(.008,(dev[Math.floor(dev.length*.68)]||.02)),tolS=Math.max(.025,2*sigma);
 const fr=[];for(const n of notes){const p=pos(n.start);fr.push([p-Math.floor(p),n.drum?.5:1]);}
 const cover=G=>{let c=0,w=0;const tl=Math.min(tolS,per/G/2*.7);for(const [f,wt] of fr){const d=Math.abs(f*G-Math.round(f*G))/G*per;c+=wt*(d<=tl?1:0);w+=wt;}return w?c/w:1;};
 const cands=[1,2,4,3,6,8].filter(G=>G<=4||per/G/2>tolS*1.15),cv=Object.fromEntries(cands.map(G=>[G,cover(G)]));
 // share of onsets that sit clearly on odd subdivisions (e.g. the 2nd/4th 16th of a beat) and could not be a coarser position
 const odd=G=>{const tl=Math.min(tolS,per/G/2*.7);let c=0,w=0;for(const [f,wt] of fr){w+=wt;const x=f*G,k=Math.round(x);if(k%2===1&&Math.abs(x-k)/G*per<=tl)c+=wt;}return w?c/w:0;};
 let grid=opts.grid||0;if(!grid){grid=odd(2)>=.03?2:1;if(grid===2&&odd(4)>=.03)grid=4;if(grid===4&&cands.includes(8)&&odd(8)>=.05)grid=8;
  if(cv[3]>=Math.max(cv[4],cv[2])+.1)grid=cv[6]!=null&&cv[6]>cv[3]+.06?6:3;}
 const unit=PPQ/grid,tick=t=>Math.max(0,Math.round(pos(t)*grid))*unit;
 // ---- note onsets/lengths: snap to grid, merge duplicates, standard note values ----
 const allowedBeats=grid%3===0?[1/3,2/3,1,4/3,2,3,4]:[.25,.5,.75,1,1.5,2,3,4];
 const allowed=allowedBeats.map(x=>Math.round(x*PPQ)).filter(t=>t%unit===0||t>=PPQ);if(!allowed.includes(unit))allowed.unshift(unit);
 const byKey=new Map();for(const n of notes){const k=(n.drum?'d':n.program)+':'+n.pitch;let a=byKey.get(k);if(!a)byKey.set(k,a=[]);a.push({...n,ta:tick(n.start),tbRaw:Math.round(pos(n.end)*PPQ)});}
 // If separate attacks collide in a snapped cell, restore their measured positions.
 // Cluster onsets within 15 ms so chord tones share one restored onset.
 const cells=new Map();for(const n of [...byKey.values()].flat()){let a=cells.get(n.ta);if(!a)cells.set(n.ta,a=[]);a.push(n);}
 for(const a of cells.values()){a.sort((x,y)=>x.start-y.start||x.pitch-y.pitch);const clusters=[];for(const n of a){let c=clusters[clusters.length-1];if(!c||n.start-c.anchor>.015){c={anchor:n.start,notes:[]};clusters.push(c);}c.notes.push(n);}if(clusters.length>1){let prior=-Infinity;const minRestore=Math.max(1,Math.round(unit/4));for(const c of clusters){const onset=c.notes.reduce((sum,n)=>sum+n.start,0)/c.notes.length;let t=Math.round(pos(onset)*PPQ);if(t<=prior)t=prior+minRestore;for(const n of c.notes){n.ta=t;n.collisionRestored=true;}prior=t;}}}
 const merged=[];
 for(const a of byKey.values()){a.sort((x,y)=>x.ta-y.ta||x.start-y.start);for(const n of a){const l=merged.length&&merged[merged.length-1];if(l&&l.ta===n.ta&&l.pitch===n.pitch&&l.drum===n.drum&&l.program===n.program){l.velocity=Math.max(l.velocity||0,n.velocity||0)||clamp(Math.round(20+107*Math.max(l.confidence||0,n.confidence||0)),1,127);l.tbRaw=Math.max(l.tbRaw,n.tbRaw);}else merged.push(n);}}
 // per staff (treble/bass) onset list: a note is held until the next onset in its staff unless a clear rest was played
 const staffOn=[[],[],[]];for(const n of merged)staffOn[n.drum?2:n.pitch<60?1:0].push(n.ta);for(const l of staffOn)l.sort((x,y)=>x-y);
 const nextIn=(l,t)=>{let lo=0,hi=l.length;while(lo<hi){const m=(lo+hi)>>1;if(l[m]<=t)lo=m+1;else hi=m;}return lo<l.length?l[lo]:Infinity;};
 const samePitchNext=new Map();{const g=new Map();for(const n of merged){const k=(n.drum?'d':n.program)+':'+n.pitch;let a=g.get(k);if(!a)g.set(k,a=[]);a.push(n);}
  for(const a of g.values()){a.sort((x,y)=>x.ta-y.ta);for(let i=0;i<a.length;i++)samePitchNext.set(a[i],a[i+1]?a[i+1].ta:Infinity);}}
 const out=[],fit=(want,max)=>{let len=0;for(const v of allowed)if(v<=max&&(!len||Math.abs(v-want)<Math.abs(len-want)))len=v;return len||Math.max(1,Math.min(unit,max));};
 const lastTa=merged.reduce((m,n)=>Math.max(m,n.ta),0);
 for(const n of merged){const lim=samePitchNext.get(n);let len;
  if(n.collisionRestored){const maxLen=Math.min(lim-n.ta,Math.max(unit,n.tbRaw-n.ta));len=fit(Math.max(unit,n.tbRaw-n.ta),maxLen);}
  else if(n.drum){const span=Math.min(nextIn(staffOn[2],n.ta),lim)-n.ta;len=fit(Math.min(span,PPQ),Math.min(span,PPQ));}
  else{const played=Math.max(unit,n.tbRaw-n.ta),nx=nextIn(staffOn[n.pitch<60?1:0],n.ta),span=nx-n.ta;
   const want=span<Infinity&&played>=span*.45&&played<=span*1.6?span:played;len=fit(want,Math.min(lim-n.ta,want===span?span:Infinity));}
  if(n.ta===lastTa&&!n.drum)len=Math.max(len,n.tbRaw-n.ta); // final chord keeps its real hold: the score shows it as a fermata
  out.push({...n,tb:n.ta+Math.max(1,len)});}
 // ---- tempo map: one tempo per beat interval so playback keeps the original timing ----
 const tempos=[];if(lead>0)tempos.push([0,Math.round(b[0]/lead*1e6)]);
 for(let i=0;i+1<b.length;i++){const us=Math.round((b[i+1]-b[i])*1e6);if(!tempos.length||tempos.at(-1)[1]!==us)tempos.push([(lead+i)*PPQ,us]);}
 // The first tracked beat can occur after a fractional beat. Do not encode
 // the entire lead-in as a quarter note. Use a representable pickup on the
 // subdivision grid, preserving seconds with a short initial tempo segment.
 let conductorTempos=tempos, signatureTicks=null, conductorNotes=out;
 if(beatInfo.locked&&lead>0){
  const leadTicks=Math.max(PPQ/4,Math.round(b[0]/per*4)*PPQ/4),delta=leadTicks-lead*PPQ;
  conductorTempos=[[0,Math.round(b[0]*PPQ/leadTicks*1e6)],...tempos.filter(([t])=>t>=lead*PPQ).map(([t,us])=>[t+delta,us])];
  // Ensure the first real beat resumes the measured tempo, even if the
  // original integer-lead tempo map happened to suppress that event.
  if(conductorTempos.length===1||conductorTempos[1][0]!==leadTicks)conductorTempos.splice(1,0,[leadTicks,Math.round((b[1]-b[0])*1e6)]);
  const mapTick=t=>Math.max(0,Math.round(t<lead*PPQ?t*leadTicks/(lead*PPQ):t+delta));
  conductorNotes=out.map(n=>{const ta=mapTick(n.ta);return {...n,ta,tb:Math.max(ta+1,mapTick(n.tb))};});
  const firstDown=downs.find(i=>i>=lead);
  if(firstDown!==undefined){const pickupTicks=firstDown*PPQ+delta;
   if(pickupTicks>0){let den=4,num=pickupTicks/PPQ;while(!Number.isInteger(num)&&den<16){den*=2;num*=2;}
    if(Number.isInteger(num)&&num>0){signatureTicks=[[0,num,Math.log2(den)],[pickupTicks,meter,2]];}
   }
  }
 }
 return {notes:conductorNotes,ppq:PPQ,tempos:conductorTempos,meter,pickup:phase,tsEvents,signatureTicks,grid,bpm:60/per,coverage:cv,sigma};}

function quantizeTranscription(notes, a16) { try { const dur = a16.length / 16000; return hmpQuantize(notes, hmpBeatTrack(a16, 16000, notes), dur); } catch (e) { console.warn('Quantization skipped:', e); return null; } }
function projectDetectedNotes(notes, tempos, ppq) {
    const map = [{ tick: 0, seconds: 0, tempo: 500000 }];
    for (const [tick, value] of tempos) {
        const last = map[map.length - 1];
        const tempo = clamp(value, 1, 16777215);
        if (tick === last.tick) last.tempo = tempo;
        else map.push({
            tick,
            seconds: last.seconds + (tick - last.tick) * last.tempo / (ppq * 1e6),
            tempo
        });
    }
    const toTick = seconds => {
        let lo = 0, hi = map.length;
        while (lo + 1 < hi) {
            const mid = (lo + hi) >>> 1;
            if (map[mid].seconds <= seconds) lo = mid;
            else hi = mid;
        }
        const point = map[lo];
        return Math.max(0, Math.round(point.tick + (seconds - point.seconds) * ppq * 1e6 / point.tempo));
    };
    const program = note => note.drum ? -1 : note.program;
    const ordered = notes.filter(n => Number.isFinite(n.start) && Number.isFinite(n.end) &&
        n.end > n.start && Number.isInteger(n.pitch) && n.pitch >= 0 && n.pitch <= 127)
        .sort((a, b) => program(a) - program(b) || a.pitch - b.pitch || a.start - b.start);
    const merged = [];
    for (const note of ordered) {
        const earlier = merged[merged.length - 1];
        const ta = toTick(note.start);
        const tb = Math.max(ta + 1, toTick(note.end));
        if (earlier && program(earlier) === program(note) && earlier.pitch === note.pitch &&
            (note.start - earlier.start <= .015 || ta === earlier.ta)) {
            earlier.tb = Math.max(earlier.tb, tb);
            earlier.velocity = Math.max(earlier.velocity || 0, note.velocity || 0) || undefined;
            earlier.confidence = Math.max(earlier.confidence || 0, note.confidence || 0);
        } else merged.push({ ...note, ta, tb });
    }
    return merged;
}

// A note probability measures confidence, not source loudness. Estimate harmonic
// amplitude from the original signal and map it with a fixed, song-wide scale.
// This is approximate in polyphony; do not flatten the original dynamics.

function hmpDetectHighRegister(audio, sr) {
    // Conservative, dominant narrowband high-register detector.
    if(!audio?.length || !(sr>=16000)) return [];
    const N=sr>=32000?4096:2048, half=N>>1, hop=Math.round(sr*.02), dur=audio.length/sr;
    const win=Float64Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(N-1)));
    const rev=new Uint32Array(N), cos=new Float64Array(half), sin=new Float64Array(half);
    for(let i=1;i<N;i++)rev[i]=(rev[i>>1]>>1)|((i&1)*half);
    for(let i=0;i<half;i++){cos[i]=Math.cos(2*Math.PI*i/N);sin[i]=-Math.sin(2*Math.PI*i/N);}
    const re=new Float64Array(N),im=new Float64Array(N),mag=new Float64Array(half);
    const minBin=Math.max(2,Math.floor(440*Math.pow(2,(99.5-69)/12)*N/sr));
    const maxBin=Math.min(half-3,Math.ceil(440*Math.pow(2,(127.5-69)/12)*N/sr));
    const detected=[];
    let run=null;
    const finish=()=>{
        if(run){
            const strong=run.frames.filter(x=>x.amp>=run.amp*.55);
            if(strong.length>=5&&strong.at(-1).t-strong[0].t>=.079){
                detected.push({...run,start:strong[0].t,end:strong.at(-1).t});
            }
        }
        run=null;
    };
    for(let center=0;center<audio.length;center+=hop){
        for(let i=0;i<N;i++){const j=center-half+i;re[rev[i]]=(j>=0&&j<audio.length?audio[j]:0)*win[i];im[rev[i]]=0;}
        for(let len=2;len<=N;len*=2){const h=len>>1,step=N/len;for(let i=0;i<N;i+=len)for(let j=0;j<h;j++){
            const a=i+j,b=a+h,k=j*step,tr=re[b]*cos[k]-im[b]*sin[k],ti=re[b]*sin[k]+im[b]*cos[k];
            re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
        }}
        let peak=0, kmax=0;
        for(let k=1;k<half;k++){mag[k]=Math.hypot(re[k],im[k])*4/N;if(k>=minBin&&k<=maxBin&&mag[k]>(mag[kmax]||0))kmax=k;if(mag[k]>peak)peak=mag[k];}
        const t=center/sr, amp=mag[kmax]||0;
        let pitch=-1;
        if(kmax>1&&amp>=.003&&amp>=.48*peak&&amp>=mag[kmax-1]&&amp>=mag[kmax+1]){
            const a=Math.log(Math.max(1e-12,mag[kmax-1])),b=Math.log(amp),c=Math.log(Math.max(1e-12,mag[kmax+1]));
            const delta=Math.max(-.5,Math.min(.5,.5*(a-c)/(a-2*b+c||1)));
            const f=(kmax+delta)*sr/N, p=69+12*Math.log2(f/440), rounded=Math.round(p);
            let lower=0;for(let h=2;h<=6;h++){
                const k=kmax/h,rad=Math.max(2,Math.ceil(k*.012));
                for(let j=Math.max(1,Math.round(k)-rad);j<=Math.min(half-1,Math.round(k)+rad);j++)lower=Math.max(lower,mag[j]);
            }
            let local=0;for(let j=Math.max(1,kmax-10);j<=Math.min(half-1,kmax+10);j++)if(Math.abs(j-kmax)>3)local=Math.max(local,mag[j]);
            if(rounded>=100&&rounded<=127&&Math.abs(p-rounded)<=.27&&amp>lower*1.5&&amp>local*2.2)pitch=rounded;
        }
        if(pitch<0){if(run&&t-run.end>.041)finish();continue;}
        if(run&&run.pitch===pitch&&t-run.end<=.061){run.end=t;run.count++;run.amp=Math.max(run.amp,amp);run.frames.push({t,amp});}
        else {finish();run={pitch,start:t,end:t,count:1,amp,frames:[{t,amp}]};}
    }
    finish();

    return detected.map(r=>{
        const a=r.frames.filter(x=>x.amp>=r.amp*.55).map(x=>x.amp).sort((a,b)=>a-b);
        return {pitch:r.pitch,start:Math.max(0,r.start-.01),end:Math.min(dur,r.end+.01),sourceAmplitude:a[a.length>>1]};
    });
}
function hmpRepairHighRegister(notes,audio,sr) {
    const spans=hmpDetectHighRegister(audio,sr), added=[],removed=new Set();
    const melodic=notes.filter(n=>!n.drum), existing=melodic.filter(n=>n.pitch>=84&&n.pitch<=108).sort((a,b)=>a.start-b.start);
    for(const r of spans){
        const overlap=n=>Math.max(0,Math.min(n.end,r.end)-Math.max(n.start,r.start));
        const hits=melodic.filter(n=>!removed.has(n)&&n.pitch===r.pitch&&n.end>r.start-.04&&n.start<r.end+.04);
        if(r.pitch<=108){
            // Keep credible model notes and real attacks; repair only a severe
            // coverage deficit in a continuous, dominant spectral event.
            if(r.end-r.start<.24)continue;
            const ranges=hits.map(n=>[Math.max(n.start,r.start),Math.min(n.end,r.end)]).sort((a,b)=>a[0]-b[0]);
            let coverage=0,end=r.start;
            for(const [a,b] of ranges){coverage+=Math.max(0,b-Math.max(end,a));end=Math.max(end,b);}
            if(coverage>=.55*(r.end-r.start))continue;
            if(hits.some(n=>n.start<r.start-.04||n.end>r.end+.04))continue;
        }else if(hits.length)continue;
        let nearest=null,best=Infinity;
        if(hits.length){nearest=hits.reduce((a,b)=>overlap(a)>=overlap(b)?a:b);best=0;}
        else {
            for(const n of existing.concat(added)){if(removed.has(n))continue;const d=Math.max(0,r.start-n.end,n.start-r.end)+.08*Math.abs(r.pitch-n.pitch);if(d<best){best=d;nearest=n;}}
        }
        for(const n of hits)removed.add(n);
        added.push({...r,start:Math.min(r.start,...hits.map(n=>n.start)),end:Math.max(r.end,...hits.map(n=>n.end)),program:best<2.5?nearest.program:0,slot:nearest?.slot||0,
            instrument:best<2.5?nearest.instrument:undefined,confidence:null,recoveredAboveModel:r.pitch>108,repairedHigh:true});
    }
    return {notes:notes.filter(n=>!removed.has(n)).concat(added).sort((a,b)=>a.start-b.start||a.pitch-b.pitch), added, removed:removed.size, spans};
}


// HMP dynamics v4: maintain a coherent, spectrally verified high-register phrase.
// Do not relabel an ordinary polyphonic passage or a phrase without matching anchors.
function hmpMedian(a){const b=a.filter(Number.isFinite).sort((x,y)=>x-y);return b.length?b[b.length>>1]:NaN;}
function hmpStabilizeHighPhrase(notes,spans){
    const m=notes.filter(n=>!n.drum).sort((a,b)=>a.start-b.start), groups=[];
    for(const r of spans){
        const g=groups.at(-1);
        if(g&&r.start-g.end<.28){g.end=r.end;g.spans.push(r);}
        else groups.push({start:r.start,end:r.end,spans:[r]});
    }
    let changed=0;
    for(const g of groups){
        if(g.spans.length<2||!g.spans.some(r=>r.pitch>108))continue;
        // Anchor only to the highest non-overlapping pre/post notes near the phrase.
        const side=(before)=>{
            const a=m.filter(n=>n.pitch>=67&&n.pitch<100&&n.end-n.start>=.075&&
                (before?n.end<=g.start+.025&&n.end>=g.start-1.8:n.start>=g.end-.025&&n.start<=g.end+1.8));
            const top=a.filter(n=>!a.some(x=>x!==n&&x.pitch>n.pitch+3&&x.start<n.end-.035&&x.end>n.start+.035));
            const w=new Map();for(const n of top)w.set(n.program,(w.get(n.program)||0)+Math.min(.4,n.end-n.start));
            const rank=[...w].sort((a,b)=>b[1]-a[1]);
            if(!rank.length||rank[0][1]<.18||rank[0][1]<1.8*(rank[1]?.[1]||0))return null;
            return top.filter(n=>n.program===rank[0][0]).sort((a,b)=>before?b.end-a.end:a.start-b.start)[0];
        };
        const left=side(true),right=side(false);
        if(!left||!right||left.program!==right.program)continue;
        // Only the actual dominant high-pitch spans, not concurrent accompaniment.
        for(const r of g.spans)for(const n of m){
            if(n.start>=r.end+.03)break;
            if(n.pitch!==r.pitch||n.end<=r.start-.03)continue;
            if(n.program!==left.program){
                n.program=left.program;n.instrument=left.instrument||exports.NAMES?.[exports.PROGRAMS?.indexOf(left.program)]||undefined;
                changed++;
            }
            n.hmpCoherentHigh=true;
        }
    }
    return changed;
}
const HMP_DYN_VELS=[40,56,72,80,88,104,120,127];
const HMP_DYN_DURS=[.055,.11,.18,.32,.60,1.0];
function hmpDynKey(n){
    const d=Math.max(.025,n.end-n.start);
    let k=0;while(k<HMP_DYN_DURS.length-1&&d>Math.sqrt(HMP_DYN_DURS[k]*HMP_DYN_DURS[k+1]))k++;
    return `${n.program}:${n.pitch}:${k}`;
}
function hmpDynamicsRequests(notes){
    const counts=new Map();
    for(const n of notes)if(!n.drum&&!n.fromPercussionModel&&Number.isInteger(n.program)&&n.program>=0&&n.program<128&&Number.isInteger(n.pitch)&&n.pitch>=0&&n.pitch<128&&n.end>n.start){
        const key=hmpDynKey(n);counts.set(key,(counts.get(key)||0)+1);
    }
    // Bound the calibration workload; rare combinations use the original velocity.
    return [...counts].sort((a,b)=>b[1]-a[1]).slice(0,1024).map(x=>x[0]);
}
function hmpApplySynthDynamics(notes,levels){
    if(!levels)return {changed:0,measured:0,unreachable:0};
    const rows=[],groups=new Map();
    for(const n of notes){
        if(n.drum||n.fromPercussionModel||!Number.isFinite(n.velocity))continue;
        const values=levels[hmpDynKey(n)];
        if(!Array.isArray(values)||values.length!==HMP_DYN_VELS.length||!Number.isFinite(values[3]))continue;
        const row={n,values,ref:values[3]};
        rows.push(row);let g=groups.get(n.program);if(!g)groups.set(n.program,g=[]);g.push(row);
    }
    let changed=0,unreachable=0;
    for(const g of groups.values()){
        const ref=hmpMedian(g.map(r=>r.ref));if(!Number.isFinite(ref))continue;
        g.sort((a,b)=>a.n.start-b.n.start);
        const initial=g.map(r=>r.n.velocity);
        for(let i=0;i<g.length;i++){
            const {n,values}=g[i],v0=n.velocity;
            // Preserve source dynamics; limit only isolated large velocity jumps in
            // an otherwise continuous non-polyphonic line, never flatten the track.
            let sourceDb=40*Math.log10(Math.max(1,v0)/80);
            const adjacent=[];
            for(let j=Math.max(0,i-4);j<=Math.min(g.length-1,i+4);j++){
                if(j===i)continue;const x=g[j].n;
                if(Math.abs(x.start-n.start)>.75||Math.abs(x.pitch-n.pitch)>12||
                    Math.min(x.end,n.end)-Math.max(x.start,n.start)>.035)continue;
                adjacent.push(40*Math.log10(Math.max(1,initial[j])/80));
            }
            if(adjacent.length>=3){const med=hmpMedian(adjacent);sourceDb=Math.max(med-6,Math.min(med+6,sourceDb));}
            const original=values[3]+40*Math.log10(Math.max(1,v0)/80);
            // No global AGC and no forced equal loudness across instruments.
            const target=Math.max(original-12,Math.min(original+12,ref+sourceDb));
            let best=v0,error=Infinity;
            for(let j=0;j<HMP_DYN_VELS.length-1;j++){
                const a=values[j],b=values[j+1];if(!Number.isFinite(a)||!Number.isFinite(b))continue;
                const x=HMP_DYN_VELS[j],y=HMP_DYN_VELS[j+1];
                const f=Math.max(0,Math.min(1,(target-a)/(b-a||1e-9)));
                const v=Math.round(Math.exp(Math.log(x)+f*(Math.log(y)-Math.log(x))));
                const est=a+(b-a)*(Math.log(v/x)/Math.log(y/x));
                const e=Math.abs(est-target)+.0001*Math.abs(v-v0);
                if(e<error){error=e;best=v;}
            }
            if(error===Infinity)continue;
            if(error>3)unreachable++;
            if(best!==v0){n.velocity=best;changed++;}
        }
    }
    return {changed,measured:rows.length,unreachable};
}
async function hmpRequestSynthDynamics(notes,report){
    if(typeof self==='undefined'||!self.hmpCalibrateDynamics)return null;
    const keys=hmpDynamicsRequests(notes);if(!keys.length)return null;
    report('Measuring selected SoundFont note levels…');
    return await new Promise(resolve=>{
        const done=levels=>{clearTimeout(timer);self.removeEventListener('message',receive);resolve(levels);};
        const receive=({data})=>{if(data?.type==='hmpDynamicsCalibration')done(data.levels||null);};
        const timer=setTimeout(()=>done(null),180000);
        self.addEventListener('message',receive);
        self.postMessage({hmpDynamicsKeys:keys});
    });
}

function hmpSetMelodicVelocity(notes,a16) {
    if(!a16?.length)return;
    const N=1024, longN=2048, shortN=512;
    const windows=new Map([shortN,N,longN].map(n=>[n,Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(n-1)))]));
    const coeff=Array.from({length:128},(_,p)=>[1,2,3].map(h=>{
        const f=440*Math.pow(2,(p-69)/12)*h;return f<7600?2*Math.cos(2*Math.PI*f/16000):null;
    }));
    function amplitudeWindow(note,centerTime){
        const duration=note.end-note.start;
        const n=duration<.064?shortN:note.pitch<48&&duration>=.128?longN:N, win=windows.get(n);
        // Center the window inside the note, near its attack/sustain transition.
        const center=Math.round(centerTime*16000);
        let start=center-(n>>1);
        // At song edges, translate the window rather than padding with silence.
        start=Math.max(0,Math.min(start,a16.length-n));
        const c=coeff[note.pitch], q0=[0,0,0],q1=[0,0,0];let sumW=0;
        const end=Math.min(n,a16.length-start);
        for(let i=0;i<end;i++){
            const x=a16[start+i]*win[i];sumW+=win[i];
            for(let h=0;h<3;h++)if(c[h]!==null){const z=x+c[h]*q0[h]-q1[h];q1[h]=q0[h];q0[h]=z;}
        }
        let power=0;
        for(let h=0;h<3;h++)if(c[h]!==null)power+=Math.max(0,q0[h]*q0[h]+q1[h]*q1[h]-c[h]*q0[h]*q1[h])*[1,.5,.25][h];
        return 10*Math.log10(power/Math.max(1,sumW*sumW)+1e-12);
    }
    function amplitude(note){
        const duration=note.end-note.start;
        const offsets=duration<.095?[.5]:[.22,.50,.78];
        return hmpMedian(offsets.map(f=>amplitudeWindow(note,note.start+duration*f)));
    }
    const rows=[],by=new Map();
    for(const note of notes){
        if(note.drum||note.velocity!=null||!Number.isInteger(note.pitch)||note.pitch<0||note.pitch>127||!(note.end>note.start))continue;
        const db=Number.isFinite(note.sourceAmplitude)&&note.sourceAmplitude>0?20*Math.log10(note.sourceAmplitude/2):amplitude(note);if(!Number.isFinite(db))continue;
        rows.push([note,db]);
        let g=by.get(note.program);if(!g)by.set(note.program,g=[]);g.push(db);
    }
    if(!rows.length)return;
    const median=arr=>{const a=arr.slice().sort((x,y)=>x-y);return a[Math.floor((a.length-1)/2)];};
    const globalRef=median(rows.map(x=>x[1])), refs=new Map([...by].map(([program,x])=>[program,x.length>=8?median(x):globalRef]));
    for(const [note,db] of rows){
        // Partial per-instrument compensation avoids changing all tracks to the same loudness.
        const ref=.65*globalRef+.35*refs.get(note.program);
        const d=clamp(db-ref,-32,23);
        note.velocity=clamp(Math.round(78+1.35*d),35,112);
    }
}

function encodeMidi(notes, q) { const PPQ = 480, groups = new Map(), src = q ? projectDetectedNotes(notes, q.tempos, PPQ) : notes; for (const n of src) {
    if (!(q ? n.tb > n.ta : n.end > n.start) || n.pitch < 0 || n.pitch > 127)
        continue;
    const key = n.drum ? -1 : n.program;
    let list = groups.get(key);
    if (!list)
        groups.set(key, list = []);
    list.push(n);
} const melodic = [...groups.keys()].filter(x => x !== -1); if (melodic.length > 15)
    throw Error('More than 15 detected melodic instruments; single-port GM MIDI cannot preserve all of them.');
const conductor = [];
const revision=ascii("HMP rhythm v4");conductor.push([0,-3,[255,1,...vlq(revision.length),...revision]]);
if (q) {
    for (const [t, us] of q.tempos)
        conductor.push([t, 0, [255, 81, 3, ...be(Math.max(1, Math.min(16777215, us)), 3)]]);
    const ts = (num, t, den=2) => conductor.push([t, -1, [255, 88, 4, num, den, 24, 8]]);
    if(q.signatureTicks) for(const [tick,num,den] of q.signatureTicks) ts(num,tick,den);
    else if (q.tsEvents && q.tsEvents.length)
        for (const [beat, num] of q.tsEvents)
            ts(num, beat * PPQ);
    else if (q.pickup > 0) { ts(q.pickup, 0); ts(q.meter, q.pickup * PPQ); }
    else ts(q.meter, 0);
}
else
    conductor.push([0, 0, [255, 81, 3, 7, 161, 32]]);
const tracks = [track(conductor)], channels = Array.from({ length: 16 }, (_, i) => i).filter(i => i !== 9); for (const [program, list] of groups) {
    const ch = program === -1 ? 9 : channels[melodic.indexOf(program)], label = ascii(list[0].instrument || 'Instrument ' + program), events = [[0, -2, [255, 3, ...vlq(label.length), ...label]]];
    if (program === -1)
        events.push([0, -1, [0xb0 + ch, 0, 127]], [0, -1, [0xc0 + ch, 0]]);
    else
        events.push([0, -1, [0xc0 + ch, program]]);
    const byPitch = new Map();
    for (const n of list) {
        let arr = byPitch.get(n.pitch);
        if (!arr)
            byPitch.set(n.pitch, arr = []);
        arr.push(n);
    }
    const on = n => q ? n.ta : Math.max(0, Math.round(n.start * 960)), off = n => q ? n.tb : Math.round(n.end * 960);
    for (const [pitch, arr] of byPitch) {
        arr.sort((a, b) => on(a) - on(b));
        for (let i = 0; i < arr.length; i++) {
            const n = arr[i], a = on(n), next = arr[i + 1] ? on(arr[i + 1]) : Infinity;
            if (next <= a)
                continue;
            const b = Math.max(a + 1, Math.min(next, off(n))), rawVelocity = n.velocity ?? 78, v = clamp(Math.round(rawVelocity) || 1, 1, 127);
            events.push([a, 1, [0x90 + ch, pitch, v]], [b, 0, [0x80 + ch, pitch, 0]]);
        }
    }
    tracks.push(track(events));
} const header = Uint8Array.from([...ascii('MThd'), 0, 0, 0, 6, 0, 1, ...be(tracks.length, 2), 1, 224]); const out = new Uint8Array(header.length + tracks.reduce((s, t) => s + t.length, 0)); out.set(header); let p = header.length; for (const t of tracks) {
    out.set(t, p);
    p += t.length;
} return out; }
async function transcribe(ort, a16, a44, report = () => { }, load = (name) => model(ort, name, report)) {
    const T = Math.ceil(a16.length / 320), duration = a16.length / 16000;
    if (!T)
        throw Error('Empty audio');
    if (T > 90000)
        throw Error('Browser transcription limit: 30 minutes.');
    const maps = new Float32Array(6 * T * L), weights = new Float32Array(T), starts = windowStarts(T), analysisStarted = performance.now();
    const progress = (label, done, total) => { const elapsed = (performance.now() - analysisStarted) / 1000; const next = done < total && done ? elapsed / done * (total - done) : 0; report(`${label} ${Math.round(100 * done / Math.max(1, total))}% · ${done}/${total} windows · next ${next.toFixed(1)}s`); };
    progress('Note analysis', 0, starts.length);
    const pooled = await pooledNoteAnalysis(a16, T, starts, duration, report, progress);
    let session = pooled ? null : await load('transcriber-taps.onnx');
    let gather = null, gatherOff = false;
    try {
        let notes;
        if (pooled) { maps.set(pooled.maps); notes = pooled.notes; }
        else {
        for (let k = 0; k < starts.length; k++) {
            const s = starts[k], input = tensor(ort, slicePad(a16, s * 320, 128000), [1, 128000]), r = await session.run({ audio: input }, ['maps']);
            const data = checkDims(r.maps, [1, 6, W, L], 'maps');
            for (let i = Math.max(0, -s); i < Math.min(W, T - s); i++) {
                const t = s + i, w = hann[i];
                weights[t] += w;
                for (let h = 0; h < 6; h++)
                    for (let l = 0; l < L; l++)
                        maps[(h * T + t) * L + l] += data[(h * W + i) * L + l] * w;
            }
            r.maps.dispose?.();
            input.dispose?.();
            progress('Note analysis', k + 1, starts.length);
        }
        for (let t = 0; t < T; t++)
            for (let h = 0; h < 6; h++)
                for (let l = 0; l < L; l++)
                    maps[(h * T + t) * L + l] /= weights[t] || 1;
        notes = decodeMaps(maps, T, duration);
        let cursor = 0;
        for (let k = 0; k < starts.length && notes.length; k++) {
            const s = starts[k];
            while (cursor < notes.length && notes[cursor].end * 50 <= s)
                cursor++;
            let end = cursor;
            while (end < notes.length && notes[end].start * 50 < s + W)
                end++;
            if (end > cursor) {
                const input = tensor(ort, slicePad(a16, s * 320, 128000), [1, 128000]), nw = notes.slice(cursor, end), ov = self.hmpGpuOv || {};
                let r = null, rb = 0, failed = '';
                try {
                    r = await session.run({ audio: input }, ['hidden', 'stem']);
                    if (r.hidden?.location === 'gpu-buffer') {
                        // hidden/stem stay on the GPU; a tiny second model gathers the note taps there (see gather-gpu.js)
                        const dev = () => ort.env.webgpu?.device;
                        if (ov.gatherfail) for (const t of [r.hidden, r.stem]) { const g = t.getData.bind(t); t.getData = (...a) => { rb++; return g(...a); }; }
                        let gpuDone = false;
                        if (!gatherOff) try {
                            gather ??= await self.hmpOrtRuntime.create(hmpGatherModelBytes(), 'gather.onnx');
                            if (ov.gatherfail && ++self.hmpGatherCalls === (+ov.gatherat || 3)) throw hmpGatherSimFail(ov.gatherfail, dev());
                            await gatherWindowGPU(ort, gather, r.hidden, r.stem, nw, s, T);
                            gpuDone = true;
                        } catch (e) {
                            // GPU OOM / device loss: NO readback of hidden/stem (~103 MiB); they are disposed below and
                            // transcribe() rejects, so the worker redoes the file on WASM CPU.
                            const fatal = await hmpGpuGatherFatal(e, dev(), self.hmpOrtRuntime?.state?.());
                            failed = (fatal ? 'GPU memory/device problem, no readback' : 'other error, CPU copy') + ' (' + (e?.message || e) + ')';
                            if (fatal) throw hmpGpuFatalError(fatal);
                            console.warn('[hmp] GPU gather failed (device healthy); CPU copy for this window:', e);
                            if (!gather) gatherOff = true;   // the gather model could not be created: CPU gather from now on
                        }
                        if (!gpuDone) gatherWindow(nw, await r.hidden.getData(), await r.stem.getData(), s, T); // notes are untouched by a failed GPU gather
                    }
                    else
                        gatherWindow(nw, checkDims(r.hidden, [1, C, W, L], 'hidden'), checkDims(r.stem, [1, C, W, 96], 'stem'), s, T);
                }
                finally {
                    r?.hidden?.dispose?.();
                    r?.stem?.dispose?.();
                    input.dispose?.();
                    if (failed && ov.gatherfail) report('[test] gather failure in window ' + k + ': ' + failed + '; hidden/stem getData calls: ' + rb + '; tensors disposed');
                }
            }
            progress('Instrument features', k + 1, starts.length);
        }
        }
        normalizeTaps(notes);
        await session?.release();
        await gather?.release();
        gather = null;
        session = null;
        if (notes.length) {
            session = await load('grouper.onnx');
            const groups = groupWindows(notes);
            for (let i = 0; i < groups.length; i++) {
                const g = groups[i], meta = new Float32Array(768 * 12), mask = new Float32Array(768), feat = new Float32Array(768 * 3 * C);
                for (let j = 0; j < 768; j++)
                    meta[j * 12 + 2] = 60;
                g.notes.forEach((n, j) => { meta.set(noteMeta(n, maps, T, g.start), j * 12); mask[j] = 1; feat.set(n.taps, j * 3 * C); });
                const feeds = { audio: tensor(ort, slicePad(a16, Math.round((g.start - .5) * 16000), 408000), [1, 408000]), notes: tensor(ort, meta, [1, 768, 12]), mask: tensor(ort, mask, [1, 768]), feat: tensor(ort, feat, [1, 768, 3, C]) }, r = await session.run(feeds, ['inst']);
                applyInstrumentLogits(g.notes, checkDims(r.inst, [1, 768, 73], 'inst'));
                r.inst.dispose?.();
                for (const f of Object.values(feeds))
                    f.dispose?.();
                report(`Instrument classification ${Math.round(100 * (i + 1) / groups.length)}%`);
            }
            await session.release();
            session = null;
        }
        for (const n of notes) {
            delete n.taps;
            delete n.weights;
        }
        if (a44?.length) {
            session = await load('drums.onnx');
            const count = Math.ceil(duration / 20), kitKeys = Array.from({ length: 61 }, (_, i) => 27 + i), timKeys = Array.from({ length: 13 }, (_, i) => 41 + i);
            for (let i = 0; i < count; i++) {
                const from = i * 20, to = Math.min(duration, from + 20), base = Math.max(0, from - 2), end = Math.min(duration, to + 2), x = slicePad(a44, Math.round(base * 44100), Math.max(441, Math.round((end - base) * 44100))), y = slicePad(a16, Math.round(base * 16000), Math.max(160, Math.round((end - base) * 16000))), frames = Math.min(Math.floor(y.length / 160), Math.floor((x.length - 1) / 441) + 1), feeds = { audio44: tensor(ort, x, [1, x.length]), audio16: tensor(ort, y, [1, y.length]), frames: new ort.Tensor('int64', BigInt64Array.of(BigInt(frames)), []) }, r = await session.run(feeds), kit = r.router.data[0] < .5, p = r[kit ? 'kit' : 'drum'], v = r[kit ? 'kit_vel' : 'vel'];
                notes.push(...drumNotes(checkDims(p, [1, -1, 61], 'drums'), checkDims(v, [1, p.dims[1], 61], 'drum velocity'), p.dims[1], kitKeys, base, from, to));
                if (!kit && r.timpani)
                    notes.push(...drumNotes(checkDims(r.timpani, [1, -1, 13], 'timpani'), null, r.timpani.dims[1], timKeys, base, from, to, 47));
                for (const f of Object.values(feeds))
                    f.dispose?.();
                for (const o of Object.values(r))
                    o.dispose?.();
                report(`Percussion analysis ${Math.round(100 * (i + 1) / count)}%`);
            }
        }
        report('Repairing dominant high-register notes…');
        const repair=hmpRepairHighRegister(notes,a44?.length?a44:a16,a44?.length?44100:16000);
        notes=repair.notes;
        hmpStabilizeHighPhrase(notes,repair.spans||[]);
        report('Estimating melodic note dynamics…');
        hmpSetMelodicVelocity(notes,a16);
        const dynamics=hmpApplySynthDynamics(notes,await hmpRequestSynthDynamics(notes,report));
        report(`SoundFont dynamics: ${dynamics.measured} notes measured, ${dynamics.changed} adjusted, ${dynamics.unreachable} limited`);
        report('Quantizing to beats and note values (rhythm v4)…');
        const quant = quantizeTranscription(notes, a16);
        report('Writing MIDI…');
        return encodeMidi(notes, quant);
    }
    finally {
        await session?.release();
        await gather?.release();
    }
}

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./reverse-worker.js")})()