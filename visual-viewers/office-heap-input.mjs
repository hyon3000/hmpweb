// The bundled Emscripten build exposes a fixed-length heap and regular
// MEMFS nodes. Use that heap as the read-only backing store for one input.
export async function mountOfficeHeapInput(engine, file, path) {
    const { Module, FS, HEAPU8 } = engine;
    const length = file.size;
    if (!Number.isSafeInteger(length) || length < 1) throw Error('The Office document is empty.');
    if (!(HEAPU8 instanceof Uint8Array) || typeof Module._malloc !== 'function' ||
        typeof Module._free !== 'function' || !FS?.lookupPath)
        throw Error('The installed LibreOffice engine does not expose its input heap.');
    if (length > 0xffffffff) throw Error('The file cannot be addressed by the LibreOffice WASM32 importer.');

    // The allocator makes the decision. No file-size allowance is guessed
    // from nominal heap size or from browser device-memory hints.
    let ptr;
    try {
        ptr = Module._malloc(length) >>> 0;
        if (!ptr || ptr + length > HEAPU8.byteLength)
            throw Error('The engine could not reserve a contiguous input buffer.');
    } catch (error) {
        throw Error('LibreOffice could not allocate the document input in its WASM heap: ' + error.message);
    }
    let mounted = false;
    try {
        const blockSize = 256 * 1024;
        for (let offset = 0; offset < length; offset += blockSize) {
            const end = Math.min(offset + blockSize, length);
            const data = new Uint8Array(await file.slice(offset, end).arrayBuffer());
            if (data.length !== end - offset) throw Error('Short read of the Office document.');
            HEAPU8.set(data, ptr + offset);
        }
        const stream = FS.open(path, 'w');
        try {
            const node = stream.node;
            node.contents = HEAPU8.subarray(ptr, ptr + length);
            node.usedBytes = length;
            const ops = node.node_ops;
            const denied = () => { throw new FS.ErrnoError(2); };
            node.stream_ops = { ...node.stream_ops, write: denied, allocate: denied, msync: denied };
            node.node_ops = { ...ops, setattr(target, attrs) {
                if (attrs.size !== undefined) denied();
                return ops.setattr(target, attrs);
            } };
            FS.chmod(path, 0o444);
            mounted = true;
        } finally {
            FS.close(stream);
        }
    } finally {
        // On success the iframe owns the heap and is destroyed after output
        // has drained; a delayed native reader can never see a freed buffer.
        if (!mounted) Module._free(ptr);
    }
}
