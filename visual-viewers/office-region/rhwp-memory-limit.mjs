// Cap the pinned rHWP build's single, defined wasm32 memory for large exports.
// Changing the binary's memory limits also covers memory.grow inside WASM.
export function capRhwpMemory(bytes, maxPages) {
    const unsupported = () => Error('This rHWP WASM build does not support bounded large-document export.');
    if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 97 || bytes[2] !== 115 ||
        bytes[3] !== 109 || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 65536)
        throw unsupported();
    let cursor = 8;
    function read(end) {
        let value = 0;
        for (let shift = 0; shift <= 28; shift += 7) {
            if (cursor >= end) throw unsupported();
            const b = bytes[cursor++];
            if (shift === 28 && b > 15) throw unsupported();
            value += (b & 127) * 2 ** shift;
            if (b < 128) return value;
        }
        throw unsupported();
    }
    function write(value) {
        const out = [];
        while (value > 127) {
            out.push((value & 127) | 128);
            value = Math.floor(value / 128);
        }
        return [...out, value];
    }
    while (cursor < bytes.length) {
        const start = cursor, id = bytes[cursor++];
        const size = read(bytes.length), end = cursor + size;
        if (end > bytes.length) throw unsupported();
        if (id !== 5) {
            cursor = end;
            continue;
        }
        if (read(end) !== 1) throw unsupported();
        const flags = read(end);
        if (flags !== 0 && flags !== 1) throw unsupported();
        const min = read(end), cap = flags === 1 ? Math.min(maxPages, read(end)) : maxPages;
        if (cursor !== end || min > cap) throw unsupported();
        const limits = [1, 1, ...write(min), ...write(cap)];
        const section = Uint8Array.of(5, ...write(limits.length), ...limits);
        const result = new Uint8Array(start + section.length + bytes.length - end);
        result.set(bytes.subarray(0, start));
        result.set(section, start);
        result.set(bytes.subarray(end), start + section.length);
        return result;
    }
    throw unsupported();
}
