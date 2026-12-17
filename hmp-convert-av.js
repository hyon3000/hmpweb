/*!
 * HMP audio/video file converter table (Save As).
 * Shared by the page (labels, notes) and by hmp-save-as-worker.js (importScripts: encoder settings).
 * No media data is handled here. All encoding runs in the Save As FFmpeg worker, which reads the
 * source lazily (WORKERFS) and writes the result straight to browser disk storage (OPFS), so
 * memory use does not grow with the size of the file (only a tiny index grows for MKV).
 */
(function (root) {
    'use strict';
    // [mime, ffmpeg muxer, ...encoder options]
    // Fragmented MP4/MOV/M4A are written without a seek-back index table, so no per-sample table
    // stays in memory. FLAC/AIFF/WAV/Ogg/MP3/WMA only patch a fixed header or a small index.
    const FRAG = ['-movflags', '+frag_keyframe+empty_moov+default_base_moof+skip_trailer', '-frag_duration', '2000000'];
    const X264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-c:a', 'aac', '-ac', '2', '-b:a', '192k'];
    const GIF = { fps: 10, width: 480, seconds: 15 };
    const audio = {
        flac: ['audio/flac', 'flac', '-c:a', 'flac', '-compression_level', '5'],
        ogg: ['audio/ogg', 'ogg', '-c:a', 'libvorbis', '-q:a', '5'],
        // compression_level 5+ crashes libopus in this WASM build, so 4 is the highest safe value.
        opus: ['audio/ogg', 'opus', '-c:a', 'libopus', '-b:a', '128k', '-compression_level', '4', '-ar', '48000'],
        m4a: ['audio/mp4', 'ipod', '-c:a', 'aac', '-b:a', '192k', ...FRAG],
        aiff: ['audio/aiff', 'aiff', '-c:a', 'pcm_s16be'],
        wma: ['audio/x-ms-wma', 'asf', '-c:a', 'wmav2', '-b:a', '192k'],
    };
    const video = {
        mkv: ['video/x-matroska', 'matroska', ...X264],
        mov: ['video/quicktime', 'mov', ...X264, ...FRAG],
        gif: ['image/gif', 'gif', '-c:v', 'gif', '-loop', '0'],
    };
    const formats = {
        audio: ['wav', 'mp3', 'webm', 'flac', 'ogg', 'opus', 'm4a', 'aiff', 'wma'],
        video: ['avi', 'mp4', 'webm', 'mkv', 'mov', 'gif', 'mp3', 'wav', 'flac', 'opus', 'm4a'],
    };
    // Extensions that mean "keep only the sound" when the source is a video.
    const audioOnlyExt = new Set(['mp3', 'wav', 'flac', 'opus', 'm4a', 'ogg', 'aiff', 'wma']);
    const labels = {
        audio: {
            wav: 'WAV (uncompressed, large)', mp3: 'MP3 (small, plays everywhere)', webm: 'WebM audio',
            flac: 'FLAC (lossless, smaller than WAV)', ogg: 'OGG (small, open format)', opus: 'Opus (small, very good quality)',
            m4a: 'M4A (AAC, phones and Apple)', aiff: 'AIFF (uncompressed, Apple)', wma: 'WMA (Windows Media Audio)',
        },
        video: {
            avi: 'AVI (old Windows video)', mp4: 'MP4 (plays almost everywhere)', webm: 'WebM (for web pages)',
            mkv: 'MKV (flexible video file)', mov: 'MOV (QuickTime)', gif: 'GIF (short silent animation)',
            mp3: 'Audio only: MP3', wav: 'Audio only: WAV', flac: 'Audio only: FLAC', opus: 'Audio only: Opus', m4a: 'Audio only: M4A',
        },
    };
    const api = {
        formats, labels, GIF,
        label(kind, ext) { return labels[kind]?.[ext] ?? String(ext).toUpperCase(); },
        audioOnly(ext) { return audioOnlyExt.has(ext); },
        // Add the new encoder settings to the worker's tables.
        extend(specs, maps) {
            Object.assign(specs.audio, audio);
            Object.assign(specs.video, video);
        },
        // Last adjustments just before FFmpeg starts (GIF: small, silent, bounded).
        finish(ext, mapping, codec, timing) {
            mapping = mapping.slice(); codec = codec.slice(); timing = timing.slice();
            if (ext !== 'gif') return { mapping, codec, timing };
            const chain = `fps=${GIF.fps},scale='min(${GIF.width},iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1`;
            const vf = mapping.indexOf('-vf'), fc = mapping.indexOf('-filter_complex');
            if (fc >= 0) mapping[fc + 1] = mapping[fc + 1].replace(/\[vout\]$/, ',' + chain + '[vout]');
            else if (vf >= 0) mapping[vf + 1] = mapping[vf + 1] + ',' + chain; else mapping.push('-vf', chain);
            const px = mapping.indexOf('-pix_fmt');
            if (px >= 0) mapping.splice(px, 2);
            mapping.push('-an');
            const eb = timing.indexOf('-enc_time_base');
            if (eb >= 0) timing[eb + 1] = '1:100';
            // Keep only the first seconds, whatever the effects timing says.
            const t = timing.indexOf('-t');
            if (t >= 0) timing.splice(t, 2);
            timing.push('-t', String(GIF.seconds));
            return { mapping, codec, timing };
        },
        // Short friendly text shown under the format list.
        note(kind, ext, size, converted) {
            if (kind !== 'audio' && kind !== 'video') return '';
            if (ext === 'gif') return `GIF keeps only the first ${GIF.seconds} seconds, at up to ${GIF.width} pixels wide and ${GIF.fps} pictures per second, with no sound. Choose MP4 for the full video.`;
            if (kind === 'video' && audioOnlyExt.has(ext)) return 'Keeps only the sound of this video. Large files are converted straight to disk, so this works for very long videos too.';
            if (ext === 'aiff' && size > 2 * 1024 ** 3) return 'AIFF files cannot be larger than 4 GB. If the result would be bigger, choose FLAC or WAV instead.';
            if (ext === 'wma') return 'WMA is an old Windows format. Choose MP3, M4A or FLAC if you are unsure.';
            if (converted && ['flac', 'ogg', 'opus', 'm4a', 'aiff', 'mkv', 'mov', 'mp3', 'mp4', 'webm', 'wav', 'avi'].includes(ext))
                return 'Converts straight to disk in small pieces, so even very large files work. Long files can take a while; you can cancel at any time.';
            return '';
        },
        // Plain-English versions of common FFmpeg failures.
        friendly(text) {
            text = String(text);
            if (/matches no streams|Output file #0 does not contain any stream/i.test(text)) return 'This file has no sound track (or no picture) to convert to the chosen format. Try a different format.';
            if (/heap limit|Cannot allocate memory|Out of memory/i.test(text)) return 'This conversion needs more memory than the browser allows. Try a simpler format such as MP3, FLAC or WAV.';
            if (/Invalid argument|Could not write header|Error initializing output stream/i.test(text) && /channel|sample rate/i.test(text))
                return 'That format does not support this file\'s sound layout (channels or sample rate). Try FLAC or WAV.';
            return text;
        },
    };
    root.HMPConvertAV = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
