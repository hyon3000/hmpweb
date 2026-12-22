/*!
 * HMP "two-core pipeline" helper (MIT OR Beerware). Used by hmp-save-as-worker.js.
 *
 * Some inputs can only be DECODED by the extra FFmpeg core (AV1 via libdav1d) while only the main core can ENCODE
 * what the user asked for (libx264 for MP4). This file lets the two cores work together in one worker with O(1) memory:
 * the extra core decodes the picture window by window (a fixed number of frames, raw yuv420p, kept in its small in-memory
 * file system), and the main core reads those frames through a virtual file whose read() asks for the window it needs.
 * Nothing but the two most recent windows exists at any time, no scratch file on disk is needed, and the main core's
 * encoder paces the decoder. This file never touches FFmpeg internals: it only receives callbacks (exec, probe) from the
 * worker, so the GPL cores stay separate, replaceable modules.
 *
 * Timing: the raw intermediate has a constant frame rate (the source's average, or base, frame rate; frames of a variable
 * frame rate source are repeated or dropped to fit it, exactly like the reverse export). Audio is never piped: the main core
 * reads it straight from the source (-itsoffset keeps it aligned with the picture).
 */
(function (root) {
    'use strict';
    const WINDOW_BYTES = 24 * 1048576, MAX_FRAME_BYTES = 32 * 1048576;
    const known = (...v) => v.map(Number).find(x => Number.isFinite(x) && x > 0);
    const rate = r => { const q = String(r || '').split('/').map(Number); return q[0] / (q[1] ?? 1); };

    // Picture geometry of a probed video stream (the raw intermediate is even-sized, autorotated by the decoding core).
    function geometry(video, meta, packetCount) {
        const rot = Number(video.side_data_list?.find(x => x.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0);
        if (!Number.isFinite(rot) || rot % 90 !== 0) throw Error('This video\'s rotation is not supported for AV1 conversion.');
        const swap = Math.abs(rot % 180) === 90;
        const w = Math.ceil(Number(swap ? video.height : video.width) / 2) * 2, h = Math.ceil(Number(swap ? video.width : video.height) / 2) * 2;
        let fpsText = String(video.avg_frame_rate);
        if (!(rate(fpsText) > 0)) fpsText = String(video.r_frame_rate);
        const fps = rate(fpsText);
        if (!/^\d+(?:\/\d+)?$/.test(fpsText) || !(fps > 0 && fps <= 1000)) throw Error('The video\'s frame rate is unknown.');
        // a container length is rounded to milliseconds and can add a phantom frame, so a counted packet total (one per picture) wins
        let seconds = packetCount > 0 ? packetCount / fps : known(video.duration, meta.format?.duration);
        if (!seconds) throw Error('The video\'s length is unknown.');
        if (!(w >= 2 && h >= 2) || w * h * 1.5 > MAX_FRAME_BYTES) throw Error('This picture is too large for AV1 conversion.');
        return { w, h, fps, fpsText, seconds, count: Math.max(1, Math.ceil(seconds * fps - 1e-8)), frameBytes: w * h * 1.5 };
    }

    // A decoding probe: does this core produce at least one picture from the file? (a decode error may still exit 0)
    // exec(args) runs FFmpeg on the core; sizeOf(path) returns the output file's size (0 when missing); drop(path) deletes it.
    function canDecode(exec, sizeOf, drop, inputPath) {
        const out = '/hmp-probe.gray';
        try {
            exec(['-hide_banner', '-nostdin', '-y', '-v', 'error', '-i', inputPath, '-map', '0:V:0', '-an', '-sn', '-dn', '-frames:v', '1',
                '-vf', 'scale=16:16', '-pix_fmt', 'gray', '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo', out]);
            return sizeOf(out) > 0;
        } catch { return false; } finally { try { drop(out); } catch {} }
    }

    // The virtual file for the main core: read(buf,{at}) is served from decoded windows. g = geometry(); decode(args) runs the
    // extra core; readWin(path, buf, pos) copies bytes of a window file out of the extra core's file system.
    function frameSource({ g, input, streamIndex, decode, readWin, dropWin, onProgress }) {
        const N = Math.max(1, Math.min(g.count, Math.floor(WINDOW_BYTES / g.frameBytes))), winBytes = N * g.frameBytes, total = g.count * g.frameBytes;
        const wins = new Map(); // window index -> path (at most two kept)
        const winPath = k => '/hmp-win-' + (k & 1) + '.yuv';
        function ensure(k) {
            if (wins.get(k)) return wins.get(k);
            for (const [j, p] of wins) if (j !== k && j !== k - 1 && j !== k + 1) { dropWin(p); wins.delete(j); }
            let p = winPath(k);
            for (const [j, q] of wins) if (q === p) { dropWin(q); wins.delete(j); }
            const first = k * N, n = Math.min(N, g.count - first);
            const shift = first > 0 ? 0.5 / g.fps : 0, start = first / g.fps - shift;
            const span = (n + 2) / g.fps;
            decode(['-hide_banner', '-nostdin', '-y', '-v', 'error', '-max_alloc', '134217728', '-filter_threads', '1', '-threads', '1',
                ...(start > 0 ? ['-ss', start.toFixed(6)] : []), '-i', input, '-map', '0:' + streamIndex, '-an', '-sn', '-dn',
                '-vf', `setpts=PTS-${shift.toFixed(6)}/TB,fps=${g.fpsText}:round=near:start_time=0,tpad=stop_mode=clone:stop_duration=${span.toFixed(3)},pad=${g.w}:${g.h}:0:0`,
                '-frames:v', String(n), '-pix_fmt', 'yuv420p', '-c:v', 'rawvideo', '-f', 'rawvideo', p], p, n * g.frameBytes);
            wins.set(k, p);
            onProgress?.(Math.min(1, (first + n) / g.count));
            return p;
        }
        return {
            frames: g.count,
            getSize: () => total,
            truncate() {},
            write() { throw Error('read-only'); },
            flush() {}, close() { for (const p of wins.values()) dropWin(p); wins.clear(); },
            read(buf, { at }) {
                let done = 0;
                while (done < buf.length && at + done < total) {
                    const pos = at + done, k = Math.floor(pos / winBytes), off = pos - k * winBytes;
                    const want = Math.min(buf.length - done, winBytes - off, total - pos);
                    const n = readWin(ensure(k), buf.subarray(done, done + want), off);
                    if (n <= 0) break;
                    done += n;
                }
                return done;
            },
        };
    }

    root.HMPTwoCore = { geometry, canDecode, frameSource, rate, WINDOW_BYTES };
})(typeof self !== 'undefined' ? self : globalThis);
