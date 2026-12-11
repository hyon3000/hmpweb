import { LibreDwg } from './libredwg/dist/libredwg-web.js';

self.onmessage = async ({ data: bytes }) => {
    try {
        const signature = new TextDecoder().decode(bytes.slice(0, 6));
        if (!/^(?:AC\d{4}|MC0\.0)$/.test(signature)) {
            throw new Error('The file does not have a recognized DWG header.');
        }

        // The deployed WASM sits beside its Emscripten glue. Pass its local directory explicitly.
        const wasmDirectory = new URL('./libredwg/wasm/', import.meta.url).href.slice(0, -1);
        const converter = await LibreDwg.create(wasmDirectory);
        const converted = converter.dwg_write_dxf(bytes);
        if (!converted?.byteLength) {
            throw new Error(`LibreDWG could not convert this drawing (${signature}) to DXF.`);
        }
        const dxf = converted.buffer.slice(converted.byteOffset, converted.byteOffset + converted.byteLength);
        self.postMessage({ dxf }, [dxf]);
    } catch (error) {
        self.postMessage({ error: error.message || String(error) });
    }
};
