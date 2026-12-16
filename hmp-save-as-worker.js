/*!
 * SPDX-License-Identifier: GPL-2.0-or-later
 * HMP FFmpeg Save As worker. Core and corresponding source information are
 * documented in ffmpeg/README.txt and THIRD_PARTY_NOTICES.md.
 */
'use strict';
importScripts('./hmp-media-save-fx.js');
importScripts('./hmp-convert-av.js');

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
HMPConvertAV.extend(specs);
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

async function encode({ file, kind, ext, core, target, effects, reverseTargets }) {
    if (kind === 'video' && HMPConvertAV.audioOnly(ext)) kind = 'audio'; // video -> sound only
    if (!Object.hasOwn(specs, kind) || !Object.hasOwn(specs[kind], ext)) throw Error('Unsupported export format. Choose WAV, MP3, AVI, MP4 or WebM as appropriate.');
    let [type, muxer, ...codec] = specs[kind][ext];
    const output = '/export.' + ext, disk = kind !== 'image';
    if (disk && !target?.createSyncAccessHandle) throw Error('Audio/video conversion requires browser private file storage (OPFS).');
    if (effects && !disk) throw Error('Invalid media effects export');

    self.postMessage({ stage: 'Loading FFmpeg…' });
    const ff = await loadCore(core);
    if (ff.HEAPU8.byteLength > HEAP_LIMIT) throw Error('FFmpeg initial WASM heap exceeds the 512 MiB budget.');
    const { FS } = ff;
    const source = 'source' + (/\.[a-z0-9]{1,12}$/i.exec(file.name)?.[0] || '.bin'), input='/input/'+source;
    FS.mkdir('/input');
    FS.mount(FS.filesystems.WORKERFS, { blobs: [{ name: source, data: file }] }, '/input');
    const logger = [];
    ff.setLogger(({ message }) => { logger.push(message); if (logger.length > 8) logger.shift(); });
    // The same bounded codec settings are used for intermediate and final passes.
    const common=['-hide_banner','-nostdin','-y','-v','error','-max_alloc','134217728','-filter_threads','1','-threads','1'];
    let access, diskError;const temps=[];
    function run(method,args,probe=false){
        logger.length=0;heapLimitHit=false;diskError=null;
        try{ff[method](...args);if(diskError)throw diskError;
            if(ff.ret!==0&&!(probe&&ff.ret===-1&&FS.analyzePath('/probe.json').exists)){
                if(heapLimitHit)throw Error('This conversion needs more than the 512 MiB FFmpeg WASM heap budget.');
                throw Error('FFmpeg '+method+' exit '+ff.ret+': '+logger.join('\n'));
            }
        }finally{ff.reset();}
    }
    async function rawStage(handle,path,args,unit){
        if(!handle?.createSyncAccessHandle)throw Error('Reverse export requires an OPFS scratch file');
        const raw=await handle.createSyncAccessHandle();temps.push(raw);raw.truncate(0);
        attachDiskFile(FS,path,raw,error=>{diskError??=error;});
        run('exec',[...common,...args,path]);raw.flush();
        const size=raw.getSize();if(!size||size%unit)throw Error('Incomplete reverse media stage');
        FS.unlink(path);attachDiskFile(FS,path,HMPMediaSaveFx.reverseAccess(raw,unit),error=>{diskError??=error;});
        return size/unit;
    }
    try {
        let inputs=['-i',input], mapping=maps[kind], timing=[], audioFilters=[],videoFilters=[],reverseDuration=null;
        if(effects){
            const speed=Number(effects.speed);if(!Number.isFinite(speed)||speed===0||Math.abs(speed)>5)throw Error('Invalid or zero export speed');
            run('ffprobe',['-v','error','-show_entries','format=duration:stream=index,codec_type,channels,sample_rate,width,height,avg_frame_rate,duration,sample_aspect_ratio:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate','-of','json','-o','/probe.json',input],true);
            const meta=JSON.parse(FS.readFile('/probe.json',{encoding:'utf8'}));FS.unlink('/probe.json');
            const audios=meta.streams.filter(s=>s.codec_type==='audio'),audio=Number.isInteger(effects.audioStreamIndex)?audios.find(s=>s.index===effects.audioStreamIndex):audios[0];
            const video=kind==='video'?meta.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic):null;
            if((kind==='audio'&&!audio)||(kind==='video'&&!video)||(Number.isInteger(effects.audioStreamIndex)&&!audio))throw Error('Requested media stream is unavailable');
            const rate=Number(audio?.sample_rate),channels=Number(audio?.channels);
            const knownDuration=(...values)=>values.map(Number).find(v=>Number.isFinite(v)&&v>0);
            if(audio&&channels>2){if(ext==='mp3')throw Error('MP3 supports at most two channels; choose WAV or a compatible multichannel codec');const ac=codec.indexOf('-ac');if(ac>=0)codec.splice(ac,2);}
            if(audio){if(!Number.isInteger(rate)||rate<1||!Number.isInteger(channels)||channels<1||channels>64)throw Error('Invalid audio stream geometry');audioFilters=HMPMediaSaveFx.audio(effects,rate,channels);}
            if(video){videoFilters=HMPMediaSaveFx.video(effects);timing=['-vsync','passthrough','-enc_time_base',ext==='avi'?'1:60000':'1:1000000'];}
            mapping=[...(video?['-map','0:'+video.index]:['-vn']),...(audio?['-map','0:'+audio.index]:['-an'])];
            if(speed<0){
                // Reverse by writing a sequential raw decode to disk, then expose a
                // seekable reversed view to FFmpeg. No reverse/areverse filter or
                // duration-sized PCM/frame allocation is used. Video is CFR at the
                // source average frame rate; timestamps of VFR inputs are resampled.
                inputs=[];mapping=[];let index=0, duration=null;
                if(video){
                    const rotation=Number(video.side_data_list?.find(x=>x.rotation!==undefined)?.rotation??video.tags?.rotate??0);
                    if(!Number.isFinite(rotation)||rotation%90!==0)throw Error('Reverse export requires orthogonal source rotation metadata');
                    const swap=Math.abs(rotation%180)===90;
                    const w=Math.ceil(Number(swap?video.height:video.width)/2)*2,h=Math.ceil(Number(swap?video.width:video.height)/2)*2,fr=String(video.avg_frame_rate).split('/').map(Number),fps=fr[0]/(fr[1]??1),seconds=knownDuration(video.duration,meta.format?.duration);
                    if(!Number.isInteger(w)||w<2||!Number.isInteger(h)||h<2||!Number.isFinite(fps)||fps<=0||fps>1000||!Number.isFinite(seconds)||seconds<=0||w*h*1.5>32*1048576)throw Error('Reverse video requires known duration and a frame within the 32 MiB raw decode budget');
                    const count=Math.max(1,Math.ceil(seconds*fps-1e-8));if(!Number.isSafeInteger(count))throw Error('Reverse frame count overflow');
                    const fpsText=String(video.avg_frame_rate);if(!/^\d+(?:\/\d+)?$/.test(fpsText))throw Error('Invalid source frame rate');
                    self.postMessage({stage:'Decoding video to a disk-backed reverse stage (source cadence)…'});
                    const frames=await rawStage(reverseTargets?.video,'/reverse-video.yuv',['-i',input,'-map','0:'+video.index,'-an','-sn','-dn','-vf',`fps=${fpsText}:start_time=0,tpad=stop_mode=clone:stop_duration=${seconds},pad=${w}:${h}:0:0`,'-frames:v',String(count),'-pix_fmt','yuv420p','-c:v','rawvideo','-threads','1','-f','rawvideo'],w*h*1.5);
                    if(frames!==count)throw Error('Reverse video frame count mismatch');duration=reverseDuration=frames/fps;
                    inputs.push('-f','rawvideo','-pixel_format','yuv420p','-video_size',w+'x'+h,'-framerate',fpsText,'-i','/reverse-video.yuv');mapping.push('-map',(index++)+':v:0');
                    const sar=String(video.sample_aspect_ratio||'1:1').split(':').map(Number);if(sar.length===2&&sar.every(n=>Number.isSafeInteger(n)&&n>0)&&sar[0]!==sar[1])videoFilters.unshift('setsar='+(swap?sar[1]+'/'+sar[0]:sar[0]+'/'+sar[1]));
                }
                if(audio){
                    self.postMessage({stage:'Decoding audio to a disk-backed reverse stage…'});
                    const args=['-i',input,'-map','0:'+audio.index,'-vn','-sn','-dn'];
                    // Align the audio start/end to the shared video timeline before reversing.
                    if(duration!==null){const samples=Math.round(duration*rate);if(!Number.isSafeInteger(samples)||samples<1)throw Error('Reverse audio frame count overflow');args.push('-af',`aresample=${rate}:async=1:first_pts=0,apad=whole_len=${samples},atrim=end_sample=${samples}`);}
                    args.push('-c:a','pcm_f32le','-ar',String(rate),'-ac',String(channels),'-f','f32le');
                    const samples=await rawStage(reverseTargets?.audio,'/reverse-audio.f32',args,channels*4);
                    if(duration!==null&&Math.abs(samples-Math.round(duration*rate))>1)throw Error('Reverse audio duration mismatch');
                    inputs.push('-f','f32le','-ar',String(rate),'-ac',String(channels),'-i','/reverse-audio.f32');mapping.push('-map',(index++)+':a:0');
                }
                if(!video)mapping.push('-vn');if(!audio)mapping.push('-an');
            }
            if(video){
                // Keep the full video timeline, with audio silence if necessary.
                // Effect tails beyond the video end are trimmed rather than producing a video-less tail.
                const duration=knownDuration(video.duration,meta.format?.duration);
                if(!Number.isFinite(duration)||duration<=0)throw Error('Effect video export requires a known duration');
                if(audio)audioFilters.push('apad');
                if(speed>=0)timing.push('-t',String(duration/Math.abs(speed)));
                else timing.push('-t',String(reverseDuration/Math.abs(speed)));
                mapping.push('-vf',videoFilters.join(','),'-pix_fmt','yuv420p');
            }
            if(audioFilters.length)mapping.push('-af',audioFilters.join(','));
        }
        if (disk) {
            access = await target.createSyncAccessHandle();access.truncate(0);
            attachDiskFile(FS, output, access, error => { diskError ??= error; });
        }
        self.postMessage({ stage: 'Converting to .' + ext + ' (saved to disk as it goes)…' });
        ff.setProgress(({ progress }) => { if (Number.isFinite(progress) && progress >= 0 && progress <= 1) self.postMessage({ progress }); });
        { const f = HMPConvertAV.finish(ext, mapping, codec, timing); mapping = f.mapping; codec = f.codec; timing = f.timing; }
        run('exec',[...common,...inputs,...mapping,'-sn','-dn',...codec,...timing,'-threads','1','-f',muxer,output]);
        if (disk) {
            const size=access.getSize();if(!size)throw Error('Encoder produced an empty export.');
            access.flush();access.close();access=null;
            self.postMessage({ size, type, heapBytes: ff.HEAPU8?.byteLength });
        } else {
            const bytes=FS.readFile(output);if(!bytes.byteLength)throw Error('Encoder produced an empty export.');
            self.postMessage({ data: bytes.buffer, type }, [bytes.buffer]);
        }
    } finally {
        access?.close();for(const raw of temps)try{raw.close();}catch{}
    }
}

self.onmessage = ({ data }) => {
    encode(data).catch(error => self.postMessage({ error: HMPConvertAV.friendly(String(error?.message || error)) }));
};
