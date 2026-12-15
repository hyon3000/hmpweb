/*!
 * SPDX-License-Identifier: GPL-2.0-or-later
 * HMP FFmpeg Save As worker. Core and corresponding source information are
 * documented in ffmpeg/README.txt and THIRD_PARTY_NOTICES.md.
 */
'use strict';

// This worker owns the verified Emscripten core. Its host resize routine calls
// Memory.grow, so reject growth before the dedicated FFmpeg heap exceeds 512 MiB.
const HEAP_LIMIT = 512 * 1024 ** 2;
const growMemory = WebAssembly.Memory.prototype.grow;
let heapLimitHit = false;
WebAssembly.Memory.prototype.grow = function (pages) {
    if (this.buffer.byteLength + pages * 65536 > HEAP_LIMIT) {
        heapLimitHit = true;
        throw new RangeError('FFmpeg WASM heap limit reached.');
    }
    return growMemory.call(this, pages);
};

async function loadCore({ js, wasm }) {
    const jsURL = URL.createObjectURL(js);
    const wasmURL = URL.createObjectURL(wasm);
    try {
        importScripts(jsURL);
        return await self.createFFmpegCore({
            wasmBinary: new Uint8Array(await wasm.arrayBuffer()),
            mainScriptUrlOrBlob: jsURL + '#' + btoa(JSON.stringify({ wasmURL, workerURL: '' })),
        });
    } finally {
        URL.revokeObjectURL(jsURL);
        URL.revokeObjectURL(wasmURL);
    }
}

const specs = {
    audio: {
        wav: ['audio/wav', 'wav', '-c:a', 'pcm_s16le', '-rf64', 'auto'],
        mp3: ['audio/mpeg', 'mp3', '-c:a', 'libmp3lame', '-ac', '2', '-q:a', '2'],
        webm: ['audio/webm', 'webm', '-c:a', 'libvorbis', '-ac', '2', '-q:a', '5'],
    },
    video: {
        avi: ['video/x-msvideo', 'avi', '-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'pcm_s16le', '-ac', '2'],
        mp4: ['video/mp4', 'mp4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
            '-movflags', '+frag_keyframe+empty_moov+default_base_moof+skip_trailer', '-frag_duration', '2000000'],
        webm: ['video/webm', 'webm', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '6', '-crf', '12', '-b:v', '2M',
            '-c:a', 'libvorbis', '-ac', '2', '-q:a', '5'],
    },
    image: {
        bmp: ['image/bmp', 'image2', '-c:v', 'bmp', '-pix_fmt', 'bgr24'],
        tif: ['image/tiff', 'image2', '-c:v', 'tiff', '-pix_fmt', 'rgba'],
    },
};
const maps = {
    audio: ['-map', '0:a:0', '-vn'],
    video: ['-map', '0:V:0', '-map', '0:a:0?', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p'],
    image: ['-map', '0:v:0', '-frames:v', '1', '-update', '1'],
};

// Create a normal seekable Emscripten file, replacing its byte storage with
// OPFS. FFmpeg can patch headers and write indexes through the same POSIX fd.
function attachDiskFile(FS, path, access, recordFailure) {
    FS.writeFile(path, new Uint8Array(0));
    const { node } = FS.lookupPath(path);
    const original = node.node_ops;
    function io(operation) {
        return (...args) => {
            try { return operation(...args); }
            catch (error) {
                recordFailure(error);
                throw new FS.ErrnoError(29); // EIO
            }
        };
    }
    node.node_ops = {
        ...original,
        getattr: io(target => {
            const stats = original.getattr(target);
            stats.size = access.getSize();
            stats.blocks = Math.ceil(stats.size / stats.blksize);
            return stats;
        }),
        setattr: io((target, attrs) => {
            const { size, ...metadata } = attrs;
            if (size !== undefined) access.truncate(size);
            original.setattr(target, metadata);
        }),
    };
    node.stream_ops = {
        read: io((_stream, buffer, offset, size, position) => access.read(buffer.subarray(offset, offset + size), { at: position })),
        write: io((_stream, buffer, offset, size, position) => {
            const written = access.write(buffer.subarray(offset, offset + size), { at: position });
            if (written !== size) throw Error('Short write to browser storage. Check available space.');
            return written;
        }),
        llseek: (stream, offset, whence) => {
            const position = offset + (whence === 1 ? stream.position : whence === 2 ? access.getSize() : 0);
            if (!Number.isSafeInteger(position) || position < 0) throw new FS.ErrnoError(28); // EINVAL
            return position;
        },
    };
}

async function encode({ file, kind, ext, core, target }) {
    if (!Object.hasOwn(specs, kind) || !Object.hasOwn(specs[kind], ext)) throw Error('Unsupported export format.');
    const [type, muxer, ...codec] = specs[kind][ext];
    const output = '/export.' + ext;
    const disk = kind !== 'image';
    if (disk && !target?.createSyncAccessHandle) throw Error('Audio/video conversion requires browser private file storage (OPFS).');

    self.postMessage({ stage: 'Loading FFmpeg…' });
    const ff = await loadCore(core);
    if (ff.HEAPU8.byteLength > HEAP_LIMIT) throw Error('FFmpeg initial WASM heap exceeds the 512 MiB budget.');
    const { FS } = ff;
    const source = 'source' + (/\.[a-z0-9]{1,12}$/i.exec(file.name)?.[0] || '.bin');
    FS.mkdir('/input');
    FS.mount(FS.filesystems.WORKERFS, { blobs: [{ name: source, data: file }] }, '/input');
    const logger = [];
    ff.setLogger(({ message }) => {
        logger.push(message);
        if (logger.length > 8) logger.shift();
    });
    let access, diskError;
    try {
        if (disk) {
            access = await target.createSyncAccessHandle();
            attachDiskFile(FS, output, access, error => { diskError ??= error; });
        }
        self.postMessage({ stage: 'Encoding .' + ext + ' locally…' });
        // Bound individual allocations and codec/filter concurrency. The core's
        // compiled WASM heap ceiling remains the process-wide memory backstop.
        const args = ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-max_alloc', '134217728',
            '-filter_threads', '1', '-threads', '1', '-i', '/input/' + source,
            ...maps[kind], '-sn', '-dn', ...codec, '-threads', '1', '-f', muxer, output];
        ff.exec(...args);
        if (diskError) throw diskError;
        if (ff.ret !== 0) {
            if (heapLimitHit) throw Error('This conversion needs more than the 512 MiB FFmpeg WASM heap budget.');
            throw Error('FFmpeg exit ' + ff.ret + ': ' + logger.join('\n'));
        }
        if (disk) {
            const size = access.getSize();
            if (!size) throw Error('Encoder produced an empty export.');
            access.flush();
            access.close();
            access = null;
            // Only metadata crosses the worker boundary. The page opens a disk-backed File.
            self.postMessage({ size, type, heapBytes: ff.HEAPU8?.byteLength });
        } else {
            const bytes = FS.readFile(output);
            if (!bytes.byteLength) throw Error('Encoder produced an empty export.');
            self.postMessage({ data: bytes.buffer, type }, [bytes.buffer]);
        }
    } finally {
        access?.close();
    }
}

self.onmessage = ({ data }) => {
    encode(data).catch(error => self.postMessage({ error: String(error?.message || error) }));
};
