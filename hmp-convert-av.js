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
    // One "animation" family (silent, looping forever, frames bounded): per-format picture rate, width, length and name.
    // tb = encoder time base; bpp = typical bytes per pixel per picture (size estimates only, measured on 1280x720 clips); palette = GIF needs a colour table built per frame.
    const ANIM = {
        gif: { fps: 10, width: 480, seconds: 15, tb: '1:100', bpp: 0.6, palette: true, name: 'GIF', keeps: '' },
        webp: { fps: 15, width: 640, seconds: 20, tb: '1:1000', bpp: 0.04, name: 'WebP', keeps: ' Smooth colours and small files.' },
        apng: { fps: 10, width: 400, seconds: 6, tb: '1:100', bpp: 1.5, name: 'APNG', keeps: ' Full colours with no quality loss, so the file is large.' },
    };
    const GIF = ANIM.gif;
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
        webp: ['image/webp', 'webp', '-c:v', 'libwebp_anim', '-loop', '0', '-lossless', '0', '-q:v', '65', '-compression_level', '3'],
        apng: ['image/apng', 'apng', '-c:v', 'apng', '-plays', '0', '-pred', 'mixed'],
    };
    const formats = {
        audio: ['wav', 'mp3', 'webm', 'flac', 'ogg', 'opus', 'm4a', 'aiff', 'wma'],
        video: ['avi', 'mp4', 'webm', 'mkv', 'mov', 'gif', 'webp', 'apng', 'mp3', 'wav', 'flac', 'opus', 'm4a'],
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
            webp: 'WebP animation (small, for web pages)', apng: 'APNG (animated PNG, best quality, large)',
            mp3: 'Audio only: MP3', wav: 'Audio only: WAV', flac: 'Audio only: FLAC', opus: 'Audio only: Opus', m4a: 'Audio only: M4A',
        },
    };
    const api = {
        formats, labels, GIF, ANIM,
        animated(ext) { return Object.hasOwn(ANIM, ext); },
        label(kind, ext) { return labels[kind]?.[ext] ?? String(ext).toUpperCase(); },
        audioOnly(ext) { return audioOnlyExt.has(ext); },
        // Add the new encoder settings to the worker's tables.
        extend(specs, maps) {
            Object.assign(specs.audio, audio);
            Object.assign(specs.video, video);
        },
        // Last adjustments just before FFmpeg starts (animations: small, silent, bounded).
        finish(ext, mapping, codec, timing) {
            mapping = mapping.slice(); codec = codec.slice(); timing = timing.slice();
            if (!Object.hasOwn(ANIM, ext)) return { mapping, codec, timing };
            const A = ANIM[ext];
            const chain = `fps=${A.fps},scale='min(${A.width},iw)':-2:flags=lanczos` + (A.palette ? ',split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1' : '');
            const vf = mapping.indexOf('-vf'), fc = mapping.indexOf('-filter_complex');
            if (fc >= 0) mapping[fc + 1] = mapping[fc + 1].replace(/\[vout\]$/, ',' + chain + '[vout]');
            else if (vf >= 0) mapping[vf + 1] = mapping[vf + 1] + ',' + chain; else mapping.push('-vf', chain);
            const px = mapping.indexOf('-pix_fmt');
            if (px >= 0) mapping.splice(px, 2);
            mapping.push('-an');
            const eb = timing.indexOf('-enc_time_base');
            if (eb >= 0) timing[eb + 1] = A.tb;
            // Keep only the first seconds, whatever the effects timing says.
            const t = timing.indexOf('-t');
            if (t >= 0) timing.splice(t, 2);
            timing.push('-t', String(A.seconds));
            return { mapping, codec, timing };
        },
        // Short friendly text shown under the format list.
        note(kind, ext, size, converted) {
            if (kind !== 'audio' && kind !== 'video') return '';
            if (kind === 'video' && Object.hasOwn(ANIM, ext)) { const A = ANIM[ext]; return `${A.name} keeps only the first ${A.seconds} seconds, at up to ${A.width} pixels wide and ${A.fps} pictures per second, with no sound. It repeats forever.${A.keeps} Choose MP4 for the full video.`; }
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
