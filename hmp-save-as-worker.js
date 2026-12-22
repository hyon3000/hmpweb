/*!
 * SPDX-License-Identifier: GPL-2.0-or-later
 * HMP FFmpeg Save As worker. Core and corresponding source information are
 * documented in ffmpeg/README.txt and THIRD_PARTY_NOTICES.md.
 */
'use strict';
importScripts('./hmp-media-save-fx.js');
importScripts('./hmp-v120-stretch.js');
importScripts('./hmp-video-fx.js');
importScripts('./hmp-convert-av.js');
importScripts('./hmp-two-core.js');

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

async function encode({ file, kind, ext, core, target, effects, reverseTargets, videoKbps }) {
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
    // Second core (the extra decoder), used only when the main core cannot decode the picture: see hmp-two-core.js.
    let split=null,ff2=null,FS2=null;const logger2=[];
    function run2(method,args,track=true){
        logger2.length=0;if(track)diskError=null;
        try{ff2[method](...args);if(track&&diskError)throw diskError;
            if(ff2.ret!==0)throw Error('FFmpeg(extra) '+method+' exit '+ff2.ret+': '+logger2.join('\n'));
        }finally{ff2.reset();}
    }
    const sizeIn=(F,p)=>F.analyzePath(p).exists?F.stat(p).size:0;
    // Decide whether the picture must be decoded by the extra core. Returns null (normal path) or the split description.
    async function trySplit(meta0,video0){
        if(kind!=='video')return null;
        if(HMPTwoCore.canDecode(a=>run('exec',a),p=>sizeIn(FS,p),p=>FS.unlink(p),input))return null;
        let meta=meta0,video=video0;
        try{
            if(!meta){run('ffprobe',['-v','error','-show_entries','format=duration:stream=index,codec_name,start_time,codec_type,channels,sample_rate,width,height,avg_frame_rate,r_frame_rate,duration,sample_aspect_ratio:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate','-of','json','-o','/probe.json',input],true);
                meta=JSON.parse(FS.readFile('/probe.json',{encoding:'utf8'}));FS.unlink('/probe.json');}
            video=video||meta.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
            if(!video)return null;
            const audio=meta.streams.find(s=>s.codec_type==='audio');
            let packets=0;
            if(!(Number(video.duration)>0)){
                run('ffprobe',['-v','error','-count_packets','-select_streams','v:'+0,'-show_entries','stream=nb_read_packets','-of','json','-o','/probe.json',input],true);
                packets=Number(JSON.parse(FS.readFile('/probe.json',{encoding:'utf8'})).streams?.[0]?.nb_read_packets)||0;FS.unlink('/probe.json');}
            if(!(HMPTwoCore.rate(video.avg_frame_rate)>0)&&HMPTwoCore.rate(video.r_frame_rate)>0)video.avg_frame_rate=video.r_frame_rate;
            const g=HMPTwoCore.geometry(video,meta,packets);
            const extra=await requestExtraCore();if(!extra)return null;
            self.postMessage({stage:'Loading the extra video decoder…'});
            ff2=await loadCore(extra);if(ff2.HEAPU8.byteLength>HEAP_LIMIT)throw Error('FFmpeg initial WASM heap exceeds the 512 MiB budget.');
            FS2=ff2.FS;ff2.setLogger(({message})=>{logger2.push(message);if(logger2.length>8)logger2.shift();});
            FS2.mkdir('/input');FS2.mount(FS2.filesystems.WORKERFS,{blobs:[{name:source,data:file}]},'/input');
            if(!HMPTwoCore.canDecode(a=>run2('exec',a,false),p=>sizeIn(FS2,p),p=>FS2.unlink(p),input)){ff2=null;return null;}
            const src=HMPTwoCore.frameSource({g,input,streamIndex:video.index,
                decode:(args,p,expected)=>{run2('exec',args,false);if(sizeIn(FS2,p)!==expected)throw Error('The decoder returned an incomplete picture.');},
                readWin:(p,buf,pos)=>{const st=FS2.open(p,'r');try{return FS2.read(st,buf,0,buf.length,pos);}finally{FS2.close(st);}},
                dropWin:p=>{try{FS2.unlink(p);}catch{}}});
            attachDiskFile(FS,'/pipe.yuv',src,error=>{diskError??=error;});
            const delta=Number(audio?.start_time)-Number(video.start_time);
            const pipeIn=['-f','rawvideo','-pixel_format','yuv420p','-video_size',g.w+'x'+g.h,'-framerate',g.fpsText,'-i','/pipe.yuv'];
            const audioIn=audio?[...(Number.isFinite(delta)&&Math.abs(delta)>0.001?['-itsoffset',String(delta)]:[]),'-i',input]:[];
            return {g,video,audio,src,inputs:[...pipeIn,...audioIn],pipeIn,audioIn,codec:String(video.codec_name||'video').toUpperCase()};
        }catch(e){if(e&&e.name==='AbortError')throw e;ff2=null;return null;}
    }
    async function rawStage(handle,path,args,unit,viaExtra=false){
        if(!handle?.createSyncAccessHandle)throw Error('Reverse export requires an OPFS scratch file');
        const raw=await handle.createSyncAccessHandle();temps.push(raw);raw.truncate(0);
        const F=viaExtra?FS2:FS;
        attachDiskFile(F,path,raw,error=>{diskError??=error;});
        (viaExtra?run2:run)('exec',[...common,...args,path]);raw.flush();
        const size=raw.getSize();if(!size||size%unit)throw Error('Incomplete reverse media stage');
        F.unlink(path);attachDiskFile(FS,path,HMPMediaSaveFx.reverseAccess(raw,unit),error=>{diskError??=error;});
        return size/unit;
    }
    try {
        let inputs=['-i',input], mapping=maps[kind], timing=[], audioFilters=[],videoFilters=[],reverseDuration=null;
        if(effects){
            const speed=Number(effects.speed);if(!Number.isFinite(speed)||speed===0||Math.abs(speed)>5)throw Error('Invalid or zero export speed');
            run('ffprobe',['-v','error','-show_entries','format=duration:stream=index,codec_name,start_time,codec_type,channels,sample_rate,width,height,avg_frame_rate,r_frame_rate,duration,sample_aspect_ratio:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate','-of','json','-o','/probe.json',input],true);
            const meta=JSON.parse(FS.readFile('/probe.json',{encoding:'utf8'}));FS.unlink('/probe.json');
            const audios=meta.streams.filter(s=>s.codec_type==='audio'),audio=Number.isInteger(effects.audioStreamIndex)?audios.find(s=>s.index===effects.audioStreamIndex):audios[0];
            const video=kind==='video'?meta.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic):null;
            if(video){const ok=r=>{const q=String(r||'').split('/').map(Number);return q[0]/(q[1]??1)>0;};if(!ok(video.avg_frame_rate)&&ok(video.r_frame_rate))video.avg_frame_rate=video.r_frame_rate;}// IVF / raw streams report avg_frame_rate 0/0: use the container's base rate (same fallback as hmp-video-sync-dev2.js)
            if((kind==='audio'&&!audio)||(kind==='video'&&!video)||(Number.isInteger(effects.audioStreamIndex)&&!audio))throw Error('Requested media stream is unavailable');
            if(video)split=await trySplit(meta,video);
            const rate=Number(audio?.sample_rate),channels=Number(audio?.channels);
            const knownDuration=(...values)=>values.map(Number).find(v=>Number.isFinite(v)&&v>0);
            if(audio&&channels>2){if(ext==='mp3')throw Error('MP3 supports at most two channels; choose WAV or a compatible multichannel codec');const ac=codec.indexOf('-ac');if(ac>=0)codec.splice(ac,2);}
            if(audio){if(!Number.isInteger(rate)||rate<1||!Number.isInteger(channels)||channels<1||channels>64)throw Error('Invalid audio stream geometry');audioFilters=HMPMediaSaveFx.audio(effects,rate,channels);}
            if(video){videoFilters=HMPMediaSaveFx.video(effects);timing=['-vsync','passthrough','-enc_time_base',ext==='avi'?'1:60000':'1:1000000'];}
            mapping=[...(video?['-map',split?'0:0':'0:'+video.index]:['-vn']),...(audio?['-map',(split?'1:':'0:')+audio.index]:['-an'])];
            if(split)inputs=split.inputs;
            // ---- Time graphs (automation curves): every graph parameter follows its curve over the source time ----
            let curvePlan=null;
            {
                const curves={};for(const key of Object.keys(effects.curves||{})){const n=HMPVideoFx.norm(effects.curves[key]);if(n.length)curves[key]=n;}
                if(Object.keys(curves).length){
                    const rev=speed<0;
                    const D=knownDuration(video?.duration,audio?.duration,meta.format?.duration);
                    if(!Number.isFinite(D)||D<=0)throw Error('Time graphs need a file with a known length.');
                    const F=HMPVideoFx,base=effects.curveBase||{},sp=Math.abs(speed)*100;
                    // Reverse playback: every curve is keyed to the source position, so on the reversed clock it is mirrored (x -> 1-x).
                    // The sound's volume still runs on the forward source clock (before the stream is reversed).
                    const fwdVolume=curves.volume;
                    if(rev)for(const k of Object.keys(curves))curves[k]=F.mirror(curves[k]);
                    if(rev&&video){const fr=String(video.avg_frame_rate).split('/').map(Number),fps=fr[0]/(fr[1]||1);
                        if(fps>0)for(const k of ['brightness','contrast','saturation','gamma','hue','rotation','scaleX','scaleY'])if(curves[k])curves[k]=F.shift(curves[k],1/fps/D);}
                    const clock=F.clock(curves.speed,D,curves.speed?(base.speed??sp):sp,curves.speed?.1:.01,5);
                    const total=clock.total;curvePlan={D,total};
                    const clipV=e=>'clip('+e+',0,1)';
                    // ---- audio ----
                    // ---- audio: stage 1 (decode on the source clock, volume) -> optional reverse view -> optional warp (speed, pitch) ----
                    // Balance, chorus and reverb are applied LAST, on the output clock (after the speed warp), so reverb tails are not
                    // stretched: the final encode evaluates their curves at the source time that each output instant shows.
                    let aFile=null,aBase=[],wetOn=false;
                    if(audio){
                        const heavy=!!(curves.speed||curves.pitch),needRaw=heavy||rev;
                        wetOn=!!(curves.balance||curves.chorus||curves.reverb);
                        if(curves.balance&&channels!==2)throw Error('Stereo balance cannot be saved on a multichannel source. Clear the balance graph.');
                        const flat={...effects,chorus:curves.chorus?0:effects.chorus,reverb:curves.reverb?0:effects.reverb,balance:curves.balance?0:effects.balance,gain:curves.volume?1:effects.gain};
                        if(!needRaw){
                            const volume=curves.volume?'volume=volume=\''+clipV(F.expr(curves.volume,D,base.volume??effects.gain,'t'))+'\':eval=frame':null;
                            aBase=[...(volume?[volume]:[]),...HMPMediaSaveFx.audio(flat,rate,channels)];
                        }else{
                            const scratch2=reverseTargets?.extra||reverseTargets?.video;
                            if(!reverseTargets?.audio||!scratch2)throw Error('Time graphs need browser private file storage (OPFS) for the sound stage.');
                            const N=Math.round(D*rate),volume=fwdVolume?'volume=volume=\''+clipV(F.expr(fwdVolume,D,base.volume??effects.gain,'t'))+'\':eval=frame':null;
                            self.postMessage({stage:'Preparing the sound…'});
                            const raw1=await reverseTargets.audio.createSyncAccessHandle();temps.push(raw1);raw1.truncate(0);
                            attachDiskFile(FS,'/curve-audio.f32',raw1,error=>{diskError??=error;});
                            run('exec',[...common,'-i',input,'-map','0:'+audio.index,'-af',['aresample='+rate+':async=1:first_pts=0','apad=whole_len='+N,'atrim=end_sample='+N,...(volume?[volume]:[])].join(','),'-vn','-sn','-dn','-c:a','pcm_f32le','-ar',String(rate),'-ac',String(channels),'-f','f32le','/curve-audio.f32']);
                            raw1.flush();const bytes=raw1.getSize(),unit=channels*4;if(!bytes||bytes%unit)throw Error('Incomplete sound stage');
                            const frames=bytes/unit,src=rev?HMPMediaSaveFx.reverseAccess(raw1,unit):raw1;
                            if(rev){FS.unlink('/curve-audio.f32');attachDiskFile(FS,'/curve-audio.f32',src,error=>{diskError??=error;});}
                            if(!heavy){aFile='/curve-audio.f32';aBase=HMPMediaSaveFx.audio(flat,rate,channels);}
                            else{
                                const outFrames=Math.max(1,Math.round(total*rate));
                                self.postMessage({stage:'Changing speed and pitch…'});
                                const raw2=await scratch2.createSyncAccessHandle();temps.push(raw2);raw2.truncate(0);
                                const rb=new Uint8Array(Math.min(frames,Math.max(rate*8,65536))*unit);/* same window as warpAudio's read */let wpos=0;
                                const pitchBase=curves.pitch?(base.pitch??0):(effects.pitch||0);
                                await HMPVideoFx.warpAudio({total:frames,rate,channels,clock,outFrames,
                                    pitch:s2=>F.value(curves.pitch,s2/D,pitchBase),
                                    read:(start,count)=>{const view=new Uint8Array(rb.buffer,0,count*unit),n=src.read(view,{at:start*unit});const f=new Float32Array(view.buffer,0,Math.floor(n/4)),planes=Array.from({length:channels},()=>new Float32Array(count));for(let i=0;i<Math.floor(n/unit);i++)for(let c=0;c<channels;c++)planes[c][i]=f[i*channels+c];return planes;},
                                    write:planes=>{const n=planes[0].length,out=new Float32Array(n*channels);for(let c=0;c<channels;c++)for(let i=0;i<n;i++)out[i*channels+c]=planes[c][i];const w=raw2.write(new Uint8Array(out.buffer),{at:wpos});if(w!==out.byteLength)throw Error('Short write to browser storage. Check available space.');wpos+=w;},
                                    progress:p=>self.postMessage({progress:p})});
                                raw2.flush();
                                attachDiskFile(FS,'/curve-warped.f32',raw2,error=>{diskError??=error;});
                                aFile='/curve-warped.f32';aBase=HMPMediaSaveFx.audio({...flat,speed:1,pitch:0},rate,channels);
                            }
                        }
                    }
                    // ---- video ----
                    let videoMap=['-vn'],vIn=null;
                    if(video){
                        const rot=Number(video.side_data_list?.find(x=>x.rotation!==undefined)?.rotation??video.tags?.rotate??0),swap=Math.abs(rot%180)===90;
                        let w=Number(swap?video.height:video.width),h=Number(swap?video.width:video.height);
                        if(!(w>=2&&h>=2))throw Error('Unknown video size');
                        const vSpec=rev?'0:v:0':split?'0:0':'0:'+video.index;
                        if(rev){
                            // Reverse: decode once to a disk-backed raw stage (never in memory), read back newest frame first.
                            if(rot%90!==0)throw Error('Reverse export requires orthogonal source rotation metadata');
                            w=Math.ceil(w/2)*2;h=Math.ceil(h/2)*2;
                            const fr=String(video.avg_frame_rate).split('/').map(Number),fps=fr[0]/(fr[1]??1),seconds=knownDuration(video.duration,meta.format?.duration);
                            if(!Number.isFinite(fps)||fps<=0||fps>1000||!Number.isFinite(seconds)||seconds<=0||w*h*1.5>32*1048576)throw Error('Reverse video requires known duration and a frame within the 32 MiB raw decode budget');
                            const count=Math.max(1,Math.ceil(seconds*fps-1e-8)),fpsText=String(video.avg_frame_rate);if(!/^\d+(?:\/\d+)?$/.test(fpsText))throw Error('Invalid source frame rate');
                            self.postMessage({stage:'Decoding video to a disk-backed reverse stage (source cadence)…'});
                            const frames=await rawStage(reverseTargets?.video,'/reverse-video.yuv',['-i',input,'-map','0:'+video.index,'-an','-sn','-dn','-vf',`fps=${fpsText}:start_time=0,tpad=stop_mode=clone:stop_duration=${seconds},pad=${w}:${h}:0:0`,'-frames:v',String(count),'-pix_fmt','yuv420p','-c:v','rawvideo','-threads','1','-f','rawvideo'],w*h*1.5,!!split);
                            if(frames!==count)throw Error('Reverse video frame count mismatch');
                            vIn=['-f','rawvideo','-pixel_format','yuv420p','-video_size',w+'x'+h,'-framerate',fpsText,'-i','/reverse-video.yuv'];
                        }
                        const cb=effects.color||{},col={},defs={brightness:100,contrast:100,saturation:100,gamma:1,hue:0};
                        for(const k of Object.keys(defs))col[k]={points:curves[k]||[],base:curves[k]?(base[k]??cb[k]??defs[k]):(cb[k]??defs[k])};
                        const geo={rotation:{points:curves.rotation||[],base:curves.rotation?(base.rotation??0):(effects.rotation??0)},scaleX:{points:curves.scaleX||[],base:curves.scaleX?(base.scaleX??100):(effects.scaleX??100)},scaleY:{points:curves.scaleY||[],base:curves.scaleY?(base.scaleY??100):(effects.scaleY??100)}};
                        const colorCurved=Object.keys(defs).some(k=>curves[k]),geoCurved=Object.keys(geo).some(k=>curves[k]);
                        const head=['setpts=PTS-STARTPTS'];
                        if(colorCurved&&effects.colorGeq)head.push('format=gbrp',F.colorGeq(col,D,'T'),'format=yuv420p');
                        else if(colorCurved){const fr=String(video.avg_frame_rate||'').split('/').map(Number),cf=F.colorFast(col,D,fr[0]/(fr[1]||1),'/colors.txt');
                            if(cf.commands){FS.writeFile('/colors.txt',cf.commands);head.push('sendcmd=f=/colors.txt');}head.push(...cf.filters);}
                        else head.push(...HMPMediaSaveFx.video({speed:1,color:cb}).filter(x=>!/^pad=/.test(x)));
                        const tail=['settb=AVTB','setpts=\''+clock.expr('(PTS*TB)')+'/TB\'','pad=ceil(iw/2)*2:ceil(ih/2)*2','format=yuv420p'];
                        if(geoCurved){
                            const [cw,ch,k]=F.frameSize(w,h,geo.rotation,geo.scaleX,geo.scaleY,D),g=F.geometryGraph(cw,ch,geo.rotation,geo.scaleX,geo.scaleY,D,'t',k);
                            if(k<1)self.postMessage({stage:'Output is limited to 64 megapixels, so the picture is scaled down to fit.'});
                            const graph='['+vSpec+']'+head.join(',')+',split[fa][fb];[fb]'+g.bg+'[fbg];[fa]'+g.scale+'[fs];[fbg][fs]'+g.overlay+','+g.rotate+','+tail.join(',')+'[vout]';
                            videoMap=['-filter_complex',graph,'-map','[vout]'];
                        }else{
                            const st=HMPMediaSaveFx.video({speed:1,color:defs,rotation:geo.rotation.base,scaleX:geo.scaleX.base,scaleY:geo.scaleY.base}).filter(x=>!/^pad=/.test(x));
                            videoMap=['-vf',[...head,...st,...tail].join(','),'-map',vSpec];
                        }
                        timing=['-vsync','passthrough','-enc_time_base',ext==='avi'?'1:60000':'1:1000000','-t',String(total)];
                    }else timing=['-t',String(total)];
                    // ---- inputs and the final sound graph ----
                    inputs=video?(rev?vIn:split?[...split.pipeIn]:['-i',input]):[];
                    let aSpec=null;
                    if(audio){
                        if(aFile){inputs.push('-f','f32le','-ar',String(rate),'-ac',String(channels),'-i',aFile);aSpec=(video?1:0)+':a:0';}
                        else if(video){if(split&&!rev){inputs.push(...split.audioIn);aSpec='1:'+audio.index;}else aSpec='0:'+audio.index;}
                        else{inputs.push('-i',input);aSpec='0:'+audio.index;}
                    }
                    let audioMap=['-an'];audioFilters=[];
                    if(audio){
                        if(!wetOn){audioMap=['-map',aSpec];audioFilters=[...aBase,...(video?['apad']:[])];}
                        else{
                            const T0='st(0,'+clock.invExpr('t')+');',E=(pts)=>F.expr(pts,D,0,'ld(0)'),q=e=>'\''+e+'\'';
                            const out=['['+aSpec+']'+(aBase.length?aBase.join(',')+',':'')+'anull[s0]'];let last='s0',n=0;
                            const wet=(filter,points)=>{const cl=clipV('('+E(points)+')/100'),a='w'+(++n);
                                out.push('['+last+']asplit=2[d'+a+'][e'+a+']','[e'+a+']'+filter+'[f'+a+']',
                                    '[d'+a+']volume=volume='+q(T0+'1-'+cl)+':eval=frame[g'+a+']','[f'+a+']volume=volume='+q(T0+cl)+':eval=frame[h'+a+']',
                                    '[g'+a+'][h'+a+']amix=inputs=2:normalize=0[m'+a+']');last='m'+a;};
                            if(curves.chorus)wet('chorus=1:1:18|24:0.225|0.225:0.75|0.92:3|3',curves.chorus);
                            if(curves.reverb)wet('aecho=1:1:47|113|211|401|701|1103:'+[.16,.13,.11,.09,.07,.045].join('|'),curves.reverb);
                            if(curves.balance){const b='('+E(curves.balance)+')/100';
                                out.push('['+last+']channelsplit=channel_layout=stereo[cl][cr]','[cl]volume=volume='+q(T0+clipV('1-max(0,'+b+')'))+':eval=frame[cl2]',
                                    '[cr]volume=volume='+q(T0+clipV('1+min(0,'+b+')'))+':eval=frame[cr2]','[cl2][cr2]join=inputs=2:channel_layout=stereo[mb]');last='mb';}
                            out.push('['+last+']'+(video?'apad':'anull')+'[ao]');
                            audioMap=['-filter_complex',out.join(';'),'-map','[ao]'];
                        }
                    }
                    mapping=[...videoMap,...audioMap];
                    if(video)mapping.push('-pix_fmt','yuv420p');
                }
            }
            if(!curvePlan&&speed<0){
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
                    const frames=await rawStage(reverseTargets?.video,'/reverse-video.yuv',['-i',input,'-map','0:'+video.index,'-an','-sn','-dn','-vf',`fps=${fpsText}:start_time=0,tpad=stop_mode=clone:stop_duration=${seconds},pad=${w}:${h}:0:0`,'-frames:v',String(count),'-pix_fmt','yuv420p','-c:v','rawvideo','-threads','1','-f','rawvideo'],w*h*1.5,!!split);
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
            if(video&&!curvePlan){
                // Keep the full video timeline, with audio silence if necessary.
                // Effect tails beyond the video end are trimmed rather than producing a video-less tail.
                const duration=knownDuration(video.duration,meta.format?.duration);
                if(!Number.isFinite(duration)||duration<=0)throw Error('Effect video export requires a known duration');
                if(audio)audioFilters.push('apad');
                if(speed>=0)timing.push('-t',String(duration/Math.abs(speed)));
                else timing.push('-t',String(reverseDuration/Math.abs(speed)));
                mapping.push('-vf',videoFilters.join(','),'-pix_fmt','yuv420p');
            }
            // A mono source going into a forced stereo output is copied to both channels at full level (as the player does); ffmpeg's own upmix would lower each channel by 3 dB.
            if(audio&&channels===1&&codec.some((v,i)=>v==='-ac'&&codec[i+1]==='2'))audioFilters.push('pan=stereo|c0=c0|c1=c0');
            if(audioFilters.length)mapping.push('-af',audioFilters.join(','));
        }
        if(kind==='video'&&!effects&&(split=await trySplit(null,null))){
            const a=split.audio;inputs=split.inputs;
            mapping=['-map','0:0',...(a?['-map','1:'+a.index]:[]),'-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-pix_fmt','yuv420p'];
        }
        if (disk) {
            access = await target.createSyncAccessHandle();access.truncate(0);
            attachDiskFile(FS, output, access, error => { diskError ??= error; });
        }
        self.postMessage({ stage: split ? 'Decoding ' + split.codec + ' and encoding ' + ext.toUpperCase() + ' (saved to disk as it goes)…' : 'Converting to .' + ext + ' (saved to disk as it goes)…' });
        ff.setProgress(({ progress }) => { if (Number.isFinite(progress) && progress >= 0 && progress <= 1) self.postMessage({ progress }); });
        // The editor's export dialog can ask for a video bitrate: the x264 quality factor is then replaced by a target bitrate.
        { const kb = Math.round(Number(videoKbps)); const at = codec.indexOf('-crf'); if (kind === 'video' && kb >= 100 && kb <= 200000 && codec.includes('libx264') && at >= 0) codec.splice(at, 2, '-b:v', kb + 'k', '-maxrate', Math.round(kb * 1.25) + 'k', '-bufsize', kb * 2 + 'k'); }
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
        split?.src.close();access?.close();for(const raw of temps)try{raw.close();}catch{}
    }
}

// The page answers needExtraCore with {extraAck} at once and {extraCore} (verified blobs, or null) when the extra decoder is loaded.
let extraWaiter = null;
function requestExtraCore() {
    return new Promise(res => {
        extraWaiter = { res, ack: false };
        self.postMessage({ needExtraCore: true });
        setTimeout(() => { if (extraWaiter && !extraWaiter.ack) { extraWaiter = null; res(null); } }, 4000); // a page that does not know this request
    });
}
self.onmessage = ({ data }) => {
    if (data && data.extraAck) { if (extraWaiter) extraWaiter.ack = true; return; }
    if (data && 'extraCore' in data) { const w = extraWaiter; extraWaiter = null; w?.res(data.extraCore || null); return; }
    encode(data).catch(error => self.postMessage({ error: HMPConvertAV.friendly(String(error?.message || error)) }));
};
