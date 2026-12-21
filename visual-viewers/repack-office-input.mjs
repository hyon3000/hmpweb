import { openZip } from './office-region/xlsx-region.mjs?v=221';
const REPACK_TARGET_BYTES = 128 * 1024 ** 2; // Optional repacking utility, not a PDF admission limit.

const MAX_SOURCE = 256 * 1024 ** 2;
const MAX_ENTRIES = 4096;
const encoder = new TextEncoder();

function header(size, sig) {
    const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
    const word = (p, v) => view.setUint16(p, v, true);
    const long = (p, v) => view.setUint32(p, v, true);
    long(0, sig);
    return { bytes, word, long };
}
function cannotPack() {
    return Error('The losslessly repacked document still exceeds the 128 MiB importer limit. Save the original file or use a native converter.');
}

// Build a temporary ZIP without changing any package member's contents.
// Copy already-deflated streams by reference and stream-compress stored members.
export async function repackOfficeInput(file, signal) {
    signal.throwIfAborted();
    const first = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (first.join(',') !== '80,75,3,4') throw Error('This input exceeds 128 MiB. The browser importer requires the complete binary document in memory. Only ZIP-based documents can try lossless repacking.');
    if (file.size > MAX_SOURCE) throw Error('Lossless ZIP repacking accepts source packages up to 256 MiB.');
    const zip = await openZip(file, signal);
    const entries = await zip.repackEntries(MAX_SOURCE, MAX_ENTRIES);
    const parts = [], directory = [];
    let offset = 0, dirLength = 0;

    const ordered = [...entries].sort(([a], [b]) => Number(b === 'mimetype') - Number(a === 'mimetype'));
    for (const [path, entry] of ordered) {
        signal.throwIfAborted();
        const name = encoder.encode(path);
        const start = await zip.memberStart(entry, path);
        const original = file.slice(start, start + entry.csize);
        let payload = original, method = entry.method;
        // ODF and HWPX expect the mimetype member to remain stored.
        if (method === 0 && path !== 'mimetype' && entry.usize) {
            const room = REPACK_TARGET_BYTES - offset - dirLength - 98 - 2 * name.length;
            if (room < 0) throw cannotPack();
            const reader = original.stream().pipeThrough(new CompressionStream('deflate-raw')).getReader();
            const chunks = [];
            let length = 0;
            try {
                for (;;) {
                    signal.throwIfAborted();
                    const { value, done } = await reader.read();
                    if (done) break;
                    length += value.byteLength;
                    if (length > room) throw cannotPack();
                    chunks.push(value);
                }
            } finally {
                await reader.cancel().catch(() => {});
                reader.releaseLock();
            }
            if (length < original.size) {
                payload = new Blob(chunks);
                method = 8;
            }
        }
        const local = header(30, 0x04034b50), central = header(46, 0x02014b50);
        local.word(4, 20); local.word(6, 2048); local.word(8, method);
        local.word(12, 33);
        local.long(14, entry.crc); local.long(18, payload.size); local.long(22, entry.usize);
        local.word(26, name.length);
        central.word(4, 20); central.word(6, 20); central.word(8, 2048); central.word(10, method);
        central.word(14, 33);
        central.long(16, entry.crc); central.long(20, payload.size); central.long(24, entry.usize);
        central.word(28, name.length); central.long(38, entry.attributes); central.long(42, offset);
        offset += 30 + name.length + payload.size;
        dirLength += 46 + name.length;
        if (offset + dirLength + 22 > REPACK_TARGET_BYTES) throw cannotPack();
        parts.push(local.bytes, name, payload);
        directory.push(central.bytes, name);
    }
    const end = header(22, 0x06054b50);
    end.word(8, entries.size); end.word(10, entries.size);
    end.long(12, dirLength); end.long(16, offset);
    return new File([...parts, ...directory, end.bytes], file.name, { type: file.type, lastModified: file.lastModified });
}
