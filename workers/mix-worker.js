(()=>{const modules={"./mix-worker.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const wasm_engine_js_1 = require("./wasm-engine.js");
let m, input, output, max = 0, maxOut=0, gpu = null, attempted = false;
// f32 WebGPU is used only as a candidate. The f64 WASM reference is authoritative.
async function openGPU() { if (attempted)
    return gpu; attempted = true; try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter)
        return null;
    const device = await adapter.requestDevice();
    const module = device.createShaderModule({ code: `struct Size {n:u32,parts:u32}; @group(0) @binding(0) var<storage,read> samples:array<f32>; @group(0) @binding(1) var<storage,read_write> result:array<f32>; @group(0) @binding(2) var<uniform> size:Size; @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) id:vec3<u32>){let i=id.x;if(i>=size.n){return;}var v:f32=0.0;for(var k:u32=0u;k<size.parts;k++){v=v+samples[k*size.n+i];}let q=clamp(v*32768.0,-32768.0,32767.0);result[i]=floor(q)/32768.0;}` });
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    gpu = { device, pipeline };
    device.lost.then(() => { gpu = null; });
    return gpu;
}
catch {
    return null;
} }
async function candidate(parts, n) { const g = await openGPU(); if (!g)
    return null; const { device, pipeline } = g; const bufs = []; try {
    const data = new Float32Array(n * parts.length);
    parts.forEach((p, i) => data.set(p, i * n));
    const a = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), b = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), u = device.createBuffer({ size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), r = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    bufs.push(a, b, u, r);
    device.queue.writeBuffer(a, 0, data);
    device.queue.writeBuffer(u, 0, new Uint32Array([n, parts.length]));
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: a } }, { binding: 1, resource: { buffer: b } }, { binding: 2, resource: { buffer: u } }] });
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(n / 256));
    pass.end();
    enc.copyBufferToBuffer(b, 0, r, 0, n * 4);
    device.queue.submit([enc.finish()]);
    await r.mapAsync(GPUMapMode.READ);
    const result = new Float32Array(r.getMappedRange()).slice();
    r.unmap();
    return result;
}
catch {
    return null;
}
finally {
    bufs.forEach(x => x.destroy());
} }
self.onmessage = async ({ data: d }) => { try {
    if (d.type === 'load') {
        m = await (0, wasm_engine_js_1.engine)(d.wasm);
        self.postMessage({ id: d.id, ready: true });
        return;
    }
    const n = d.parts[0].length, need = n * d.parts.length;
    if (need > max) {
        max = need;
        input = m.alloc(max * 8);
        }
    if(n>maxOut){maxOut=n;output=m.alloc(n*4);}
    const a = m.f64(input, need);
    d.parts.forEach((p, i) => a.set(p, i * n));
    m.x.pcm_mix(input, output, n, d.parts.length);
    const exact = new Float32Array(m.x.memory.buffer, output, n).slice();
    let result = exact, backend = 'WASM f64';
    if (d.gpu && n >= 16384 && d.parts.length > 1) {
        const trial = await candidate(d.parts, n);
        if (trial && trial.every((v, i) => v === exact[i])) {
            result = trial;
            backend = 'WebGPU verified';
        }
        else if (trial) {
            backend = 'WASM f64 (GPU rounding fallback)';
            gpu = null;
        }
    }
    self.postMessage({ id: d.id, result, backend }, [result.buffer]);
}
catch (e) {
    self.postMessage({ id: d.id, error: String(e) });
} };

},"./wasm-engine.js":function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.engine = engine;
async function engine(bytes) { let x; const imports = { math: { pow: Math.pow, sin: Math.sin, log10: Math.log10 }, env: { memset: (p, v, n) => { new Uint8Array(x.memory.buffer, p, n).fill(v); return p; } } }; x = (await WebAssembly.instantiate(bytes, imports)).instance.exports; let end = x.heap_base(); return { x, alloc(n) { const p = Math.ceil(end / 8) * 8; end = p + n; const missing = end - x.memory.buffer.byteLength; if (missing > 0)
        x.memory.grow(Math.ceil(missing / 65536)); return p; }, f64(p, n) { return new Float64Array(x.memory.buffer, p, n); }, u32(p, n) { return new Uint32Array(x.memory.buffer, p, n); }, u8(p, n) { return new Uint8Array(x.memory.buffer, p, n); } }; }

}};const cache={};function require(n){if(cache[n])return cache[n].exports;const m=cache[n]={exports:{}};modules[n](m,m.exports,require);return m.exports}return require("./mix-worker.js")})()