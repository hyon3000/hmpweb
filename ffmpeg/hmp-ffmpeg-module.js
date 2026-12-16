/*!
 * SPDX-License-Identifier: GPL-2.0-or-later
 *
 * HMP Web - FFmpeg module. This file is HMP's glue for the FFmpeg core, kept as a separate
 * GPL-2.0-or-later module (the rest of HMP is MIT OR Beerware and only talks to it by postMessage).
 * It is the only file in HMP Web that calls the FFmpeg.wasm core API
 * (ffmpeg/ffmpeg-core.js and ffmpeg/ffmpeg-core.wasm, FFmpeg 5.1 series).
 * It is loaded by the HMP worker stub hmp-ffmpeg-worker.js (importScripts) and is driven only by postMessage:
 * requests in, ArrayBuffers out (transferred, never copied back to the page).
 * Corresponding source and build notes: THIRD_PARTY_NOTICES.md, FFmpeg core section;
 * ffmpeg/README.txt.
 */
'use strict';

let ff = null, input = null, info = null, audio = null, gapPolicy = 'strict', logs = [];

const post = (msg, transfer = []) => self.postMessage(msg, transfer);
const unlink = (p) => { try { ff.FS.unlink(p); } catch {} };
const tail = (n) => logs.slice(-n).join('\n');

// Core load. Either the page passes verified Blobs ({js, wasm}; the page checks SHA-256),
// or a same-origin URL is used (segment path, streamed by the browser as before).
// Blob cores use wasmBinary, exactly as the legacy glue did.
async function loadCore(core, coreURL) {
  let jsURL, wasmURL, wasmBinary = null;
  const revoke = [];
  if (core) {
    if (!core.js || !core.wasm) throw Error('FFmpeg bundle is missing');
    jsURL = URL.createObjectURL(core.js);
    wasmURL = URL.createObjectURL(core.wasm);
    revoke.push(jsURL, wasmURL);
    wasmBinary = new Uint8Array(await core.wasm.arrayBuffer());
  } else {
    jsURL = new URL(coreURL || 'ffmpeg/ffmpeg-core.js', self.location.href).href;
    wasmURL = jsURL.replace(/\.js$/i, '.wasm');
  }
  try {
    importScripts(jsURL);
    const config = jsURL + '#' + btoa(JSON.stringify({ wasmURL, workerURL: '' }));
    const opts = { mainScriptUrlOrBlob: config, locateFile: (n) => (n.endsWith('.wasm') ? wasmURL : n) };
    if (wasmBinary) opts.wasmBinary = wasmBinary;
    ff = await self.createFFmpegCore(opts);
  } finally {
    revoke.forEach((u) => URL.revokeObjectURL(u));
  }
  if (!ff.FS.filesystems.WORKERFS) throw Error('WORKERFS missing');
  ff.setLogger(({ message }) => { logs.push(message); if (logs.length > 100) logs.shift(); });
}

// One FFmpeg run. Clears the log window first; ff.reset() is cheap and always runs.
function run(method, args) {
  logs = [];
  try {
    ff[method](...args);
    // ffprobe may return -1 after writing its JSON file; the caller then reads that file.
    if (ff.ret !== 0 && !(method === 'ffprobe' && ff.ret === -1 && ff.FS.analyzePath('/probe.json').exists))
      throw Error(method + ' failed (' + ff.ret + '): ' + tail(8));
  } finally {
    ff.reset();
  }
}

// The File is mounted through WORKERFS: FFmpeg reads only the byte ranges it needs.
// The file is never read as a whole here.
function mountFile(file) {
  const ext = (file.name?.match(/\.[a-z0-9]{1,12}$/i) || ['.bin'])[0];
  ff.FS.mkdir('/input');
  ff.FS.mount(ff.FS.filesystems.WORKERFS, { blobs: [{ name: 'source' + ext, data: file }] }, '/input');
  return '/input/source' + ext;
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
// f32le bytes -> Float32Array (view when possible; no copy on little-endian hosts).
function f32le(raw, count) {
  if (LITTLE_ENDIAN && raw.byteOffset % 4 === 0) return new Float32Array(raw.buffer, raw.byteOffset, count);
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = v.getFloat32(i * 4, true);
  return out;
}

async function open(m) {
  await loadCore(m.core, m.coreURL);
  input = mountFile(m.file);
  // ffprobe writes JSON to a bounded temporary result, not a media copy.
  run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=index,codec_type,codec_name,channels,sample_rate,duration,width,height,avg_frame_rate', '-of', 'json', '-o', '/probe.json', input]);
  info = JSON.parse(ff.FS.readFile('/probe.json', { encoding: 'utf8' }));
  unlink('/probe.json');
  const tracks = info.streams.filter((s) => s.codec_type === 'audio');
  const video = info.streams.find((s) => s.codec_type === 'video');
  audio = m.audioStreamIndex === undefined ? tracks[0] : tracks.find((s) => s.index === m.audioStreamIndex);
  if (m.audioStreamIndex !== undefined && !audio) throw Error('Requested audio stream does not exist');
  gapPolicy = m.gapPolicy ?? 'strict';
  if (!['strict', 'legacy-pad'].includes(gapPolicy)) throw Error('Unknown gap policy');
  if (!audio && !video) throw Error('No playable stream');
  const duration = Number(audio?.duration || info.format?.duration || video?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw Error('Unknown duration: indexed container required');
  post({ id: m.id, result: { duration, channels: audio?.channels || 0, rate: Number(audio?.sample_rate || 0), audio: !!audio, video: !!video, videoInfo: video || null, audioStreamIndex: audio?.index ?? null, audioTracks: tracks } });
}

function decode(m) {
  const { start, count, rate, channels, bits = 32 } = m;
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isInteger(count) || count < 1 || count > rate * 2 || !Number.isInteger(rate) || rate < 8000 || rate > 192000 || !Number.isInteger(channels) || channels < 1 || channels > 64) throw Error('Invalid block');
  if (!audio) {
    const planes = Array.from({ length: channels }, () => new Float32Array(count));
    post({ id: m.id, result: planes }, planes.map((p) => p.buffer));
    return;
  }
  const filters = [];
  if (audio.channels > channels) {
    const terms = Array.from({ length: audio.channels - channels }, (_, i) => '+0.5*c' + (i + channels)).join('');
    filters.push('pan=' + channels + 'c|' + Array.from({ length: channels }, (_, i) => 'c' + i + '=c' + i + terms).join('|'));
  }
  // Resample with FFmpeg's anti-aliasing filter. Decode from a short preroll to
  // reduce filter/codec startup artifacts at block boundaries.
  const lead = Math.min(start, Math.round(rate * 0.25)), at = (start - lead) / rate;
  filters.push('aresample=' + rate);
  if (lead) filters.push('atrim=start_sample=' + lead);
  filters.push('asetpts=PTS-STARTPTS');
  // Container millisecond seek granularity can return a few samples short. Pad only within declared duration.
  const declared = Number(audio.duration || info.format?.duration);
  const expected = Math.min(count, Math.max(0, Math.ceil(declared * rate) - start));
  if (gapPolicy === 'legacy-pad' && expected > 0) filters.push('apad=whole_len=' + expected);
  const path = '/block.f32';
  unlink(path);
  try {
    run('exec', ['-hide_banner', '-v', 'error', ...(at > 0 ? ['-ss', String(at)] : []), '-i', input, '-map', '0:' + audio.index, '-vn', '-sn', '-dn', '-af', filters.join(','), '-ac', String(channels), '-ar', String(rate), '-t', String(count / rate), '-c:a', 'pcm_f32le', '-f', 'f32le', path]);
    const raw = ff.FS.readFile(path);
    if (raw.byteLength % (4 * channels)) throw Error('Partial decoded PCM frame');
    const n = Math.min(count, Math.floor(raw.byteLength / (4 * channels)));
    // Patch: a few-sample shortfall (<=5 ms) and an undecodable tail within 50 ms of the declared end are
    // padded with silence under every policy (50 ms: a few Opus/AAC packets lost at a muxer or loop seam); larger gaps before the declared end still fail in strict mode.
    const tiny = Math.ceil(rate * 0.05), tail = Math.ceil(rate * 0.05), declaredEnd = Math.floor(declared * rate);
    const inTail = start >= declaredEnd - tail;
    if (!n && !inTail) throw Error('No decoded samples at requested position');
    if (gapPolicy === 'strict' && n < count - tiny && start + count < declaredEnd) throw Error('Short audio block before declared end; no synthetic padding');
    const padded = expected > n && (expected - n <= tiny || inTail) ? expected : n;
    const planes = Array.from({ length: channels }, () => new Float32Array(padded));
    const src = f32le(raw, n * channels);
    const scale = bits === 16 || bits === 24 ? 2 ** (bits - 1) : 0;
    for (let c = 0; c < channels; c++) {
      const out = planes[c];
      for (let i = 0; i < n; i++) {
        let x = src[i * channels + c];
        x = Math.max(-1, Math.min(1, Number.isFinite(x) ? x : 0));
        if (scale) x = Math.max(-scale, Math.min(scale - 1, Math.round(x * scale))) / scale;
        out[i] = x;
      }
    }
    post({ id: m.id, result: planes }, planes.map((p) => p.buffer));
  } finally {
    unlink(path);
  }
}

function video(m) {
  const { at, seconds, width, height, fps } = m;
  const count=m.frameCount??Math.ceil(seconds*fps-1e-8);
  if (!Number.isFinite(at) || at < 0 || !Number.isFinite(seconds) || seconds <= 0 || seconds > Math.max(1,1/fps)+1e-8 || !Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || !Number.isFinite(fps) || fps <= 0 || fps > 1000 || !Number.isInteger(count) || count<1 || count>Math.max(1,Math.ceil(seconds*fps+1e-8)) || width * height * 4 * count > 32 * 1024 ** 2) throw Error('Video output exceeds bound');
  const path = '/frames.rgba';
  unlink(path);
  try {
    run('exec', ['-hide_banner', '-v', 'error', '-ss', String(at), '-i', input, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`, '-t', String(seconds), '-frames:v', String(count), '-c:v', 'rawvideo', '-pix_fmt', 'rgba', '-f', 'rawvideo', path]);
    const raw = ff.FS.readFile(path);
    if (raw.byteLength % (width * height * 4)) throw Error('Invalid video block');
    // Transfer the FS copy itself when it is a whole buffer; copy only when it is a view.
    const bytes = raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength ? raw : raw.slice();
    post({ id: m.id, result: { at, width, height, fps, bytes } }, [bytes.buffer]);
  } finally {
    unlink(path);
  }
}

// Legacy whole-file decode (small files only): page sends {op:'legacy', file, video, core}.
// Progress and stage messages keep the shape the page already handles.
async function legacy(m) {
  const { file, video: wantVideo, core } = m;
  if (!core?.js || !core?.wasm) throw Error('FFmpeg bundle is missing');
  post({ stage: 'Loading bundled FFmpeg decoder…' });
  await loadCore(core);
  ff.setProgress(({ progress }) => post({ progress: Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0 }));
  const ext = (file.name.match(/\.[a-z0-9]{1,12}$/i) || ['.bin'])[0].toLowerCase(), name = 'input' + ext;
  // Files remain in this worker; no media data is sent anywhere.
  ff.FS.writeFile(name, new Uint8Array(await file.arrayBuffer()));
  post({ stage: 'Decoding ' + file.name + ' locally…' });
  const output = wantVideo ? 'output.mp4' : 'output.wav';
  const common = ['-hide_banner', '-nostdin', '-y', '-i', name];
  const args = wantVideo
    ? ['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output]
    : ['-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le', output];
  ff.exec(...common, ...args);
  const ret = ff.ret;
  ff.reset();
  if (ret !== 0) throw Error('FFmpeg exit ' + ret + ': ' + tail(5));
  const data = ff.FS.readFile(output);
  if (!data.length) throw Error('Decoder produced no output');
  post({ data: data.buffer, type: wantVideo ? 'video/mp4' : 'audio/wav' }, [data.buffer]);
}

// Encode a recorder-produced WAV without pulling the input into a JS ArrayBuffer.
// WORKERFS reads the File lazily; only bounded MP3 output blocks cross postMessage.
async function encodeMp3(m) {
  if (!(m.file instanceof File) || m.file.size < 44) throw Error('Temporary WAV is missing or empty');
  if (!m.outputHandle || typeof m.outputHandle.createSyncAccessHandle !== 'function') throw Error('Streaming OPFS output is unavailable');
  await loadCore(m.core, m.coreURL);
  const inputPath = mountFile(m.file);
  const probePath = '/recording-probe.json';
  const outputPath = '/dev/hmp-mp3-stream.mp3';
  let output = null;
  post({ id: m.id, stage: 'Encoding MP3 locally…' });
  try {
    ff.ffprobe('-v', 'error', '-show_entries', 'format=duration:stream=sample_rate,channels', '-of', 'json', '-o', probePath, inputPath);
    const probeRet = ff.ret;
    ff.reset();
    if (probeRet !== 0 && !ff.FS.analyzePath(probePath).exists) throw Error('Could not inspect the temporary WAV');
    const meta = JSON.parse(ff.FS.readFile(probePath, { encoding: 'utf8' }));
    unlink(probePath);
    const audioInfo = meta.streams?.find(s => Number(s.sample_rate) > 0 && Number(s.channels) > 0);
    const duration = Number(audioInfo?.duration || meta.format?.duration);
    const rate = Number(audioInfo?.sample_rate), channels = Number(audioInfo?.channels);
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(rate) || !channels) throw Error('Could not read the temporary WAV audio format');
    // One FFmpeg invocation keeps libmp3lame's encoder delay/padding state continuous.
    // Its non-seekable MP3 output device writes directly to OPFS; no full output resides in MEMFS.
    try { output = await m.outputHandle.createSyncAccessHandle(); output.truncate(0); }
    catch (e) { throw Error('OPFS sync handle: ' + String(e?.stack || e)); }
    let outputBytes = 0, outputWriteError = null;
    let deviceNode;
    try { deviceNode = ff.FS.createDevice('/dev', 'hmp-mp3-stream.mp3', null, () => {}); }
    catch (e) { throw Error('FFmpeg output device create: ' + String(e?.stack || e)); }
    if (!deviceNode?.rdev) throw Error('FFmpeg output device was not created');
    try { ff.FS.registerDevice(deviceNode.rdev, {
      open: stream => { stream.seekable = true; },
      close: () => {},
      llseek: (stream, offset, whence) => whence === 0 ? offset : whence === 1 ? stream.position + offset : outputBytes + offset,
      write: (_stream, buffer, offset, length, position) => {
      try {
        const written = output.write(buffer.subarray(offset, offset + length), { at: position });
        if (written !== length) throw Error('Short write to temporary MP3 file');
        outputBytes = Math.max(outputBytes, position + written);
      } catch (e) { outputWriteError ||= e; }
      return length;
      }
    }); } catch (e) { throw Error('FFmpeg device registration: ' + String(e?.stack || e)); }
    ff.setProgress(({ progress }) => {
      if (Number.isFinite(progress)) post({ id: m.id, progress: Math.max(0, Math.min(1, progress)) });
    });
    try {
      run('exec', ['-hide_banner', '-nostdin', '-y', '-i', inputPath, '-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-b:a', '128k',
        '-id3v2_version', '0', '-write_id3v1', '0', '-f', 'mp3', outputPath]);
    } catch (e) { throw Error('MP3 file output failed: ' + String(e?.stack || e) + ' | ' + tail(12)); }
    if (outputWriteError) throw Error('Could not stream MP3 to OPFS: ' + String(outputWriteError.message || outputWriteError));
    if (!outputBytes) throw Error('FFmpeg produced an empty MP3: ' + tail(20));
    output.flush();
    output.close();
    output = null;
    post({ id: m.id, done: true, size: outputBytes, duration });
  } finally {
    if (output) { try { output.close(); } catch {} }
    unlink(probePath);
    try { ff.FS.unmount('/input'); } catch {}
    try { ff.FS.rmdir('/input'); } catch {}
  }
}

// Whole-file format conversion, isolated in its own short-lived worker.
async function saveAs(m) {
  const audio = {
    wav: ['audio/wav', 'wav', '-c:a', 'pcm_s16le'],
    mp3: ['audio/mpeg', 'mp3', '-c:a', 'libmp3lame', '-ac', '2', '-q:a', '2'],
    webm: ['audio/webm', 'webm', '-c:a', 'libvorbis', '-ac', '2', '-q:a', '5'],
  };
  const video = {
    avi: ['video/x-msvideo', 'avi', '-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'pcm_s16le', '-ac', '2'],
    mp4: ['video/mp4', 'mp4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-movflags', '+faststart'],
    webm: ['video/webm', 'webm', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '6', '-crf', '12', '-b:v', '2M', '-c:a', 'libvorbis', '-ac', '2', '-q:a', '5'],
  };
  const image = {
    bmp: ['image/bmp', 'image2', '-c:v', 'bmp', '-pix_fmt', 'bgr24'],
    tif: ['image/tiff', 'image2', '-c:v', 'tiff', '-pix_fmt', 'rgba'],
  };
  const table = { audio, video, image };
  if (!Object.hasOwn(table, m.kind) || !Object.hasOwn(table[m.kind], m.ext)) throw Error('Unsupported export format.');
  const [type, muxer, ...codec] = table[m.kind][m.ext];
  const maps = {
    audio: ['-map', '0:a:0', '-vn'],
    video: ['-map', '0:V:0', '-map', '0:a:0?', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p'],
    image: ['-map', '0:v:0', '-frames:v', '1', '-update', '1'],
  };
  const limit = 256 * 1024 ** 2;
  post({ stage: 'Loading FFmpeg…' });
  await loadCore(m.core);
  const source = mountFile(m.file), output = '/export.' + m.ext;
  post({ stage: 'Encoding .' + m.ext + ' locally…' });
  run('exec', ['-hide_banner', '-nostdin', '-y', '-i', source, ...maps[m.kind], '-sn', '-dn',
    ...codec, '-threads', '1', '-f', muxer, '-fs', String(limit), output]);
  const size = ff.FS.stat(output).size;
  if (!size || size >= limit) throw Error('Export is empty or exceeds the 256 MiB output limit.');
  const data = ff.FS.readFile(output);
  const bytes = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data : data.slice();
  post({ data: bytes.buffer, type }, [bytes.buffer]);
}

self.onmessage = async ({ data: m }) => {
  try {
    switch (m.op) {
      case 'open': await open(m); break;
      case 'decode': decode(m); break;
      case 'video': video(m); break;
      case 'legacy': await legacy(m); break;
      case 'save-as': await saveAs(m); break;
      case 'encode-mp3': await encodeMp3(m); break;
      default: throw Error('Unknown command');
    }
  } catch (e) {
    post({ id: m.id, error: String(e?.message || e) });
  }
};
