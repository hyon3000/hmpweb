/* HMP app module "./player.js" - moved out of index_dev.html unchanged; registered here, required by the page bundle. */
(globalThis.__hmpModules??={})["./player.js"]=function(module,exports,require){
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Player = void 0;
const video_pitch_js_1 = require("./video-pitch.js");
const media_noise_js_1 = require("./media-noise.js");
const media_effects_js_1 = require("./media-effects.js");
const external_stream_js_1 = require("./external-stream.js");
const media_stretch_js_1 = require("./media-stretch.js");
const realtime_js_1 = require("./realtime.js");
const hmp_rules_js_1 = require("./hmp-rules.js");
class Player {
    constructor(synth) { this.synth = synth; this.mediaBalance = 0; this.mediaChorus = 0; this.mediaReverb = 0; this.mediaNoise = 0; this.mediaEQ = []; this.mediaCompressor = false; this.compressorThreshold = -24; this.compressorRatio = 4; this.mediaTailUntil = null; this.output = null; this.realtimeMode = false; this.speed = 1; this.pitch = 0; this.pos = 0; this.playing = false; this.index = 0; this.generation = 0; this.timer = setInterval(() => this.schedule(), 4); }
    get events() { return this.song?.events || []; }
    get time() { if (this.video)
        return this.videoReverse?.time ?? (this.videoSilent&&this.signedSpeed<0?this.pos:this.video.currentTime||0);
        if (this.playing && this.mediaStream?.clock) return this.mediaStream.sourceTime;
        return this.playing ? Math.min(this.song.duration, this.pos + (this.mediaStream ? this.mediaStream.elapsed : this.liveStream ? this.liveStream.elapsed : Math.max(0, this.synth.ctx.currentTime - this.anchor)) * this.speed) : this.pos; }
    load(song) { this.pause(); if (this.song !== song) {
        this.invalidatePCM();
        this.song?.mevClient?.close();
        if (this.song)
            delete this.song.mevClient;
    } this.song = song; this.video = null; this.videoSilent=false; this.audioBuffer = null; this.pcm = null; this.seek(0); }
    setMediaBalance(value) { this.mediaBalance = Math.max(-100, Math.min(100, Number(value) || 0)); this.audioRoute?.set(this.mediaBalance); this.videoRoute?.set(this.mediaBalance); }
    setMediaEffects(chorus, reverb) { this.mediaChorus = Math.max(0, Math.min(100, Number(chorus) || 0)); this.mediaReverb = Math.max(0, Math.min(100, Number(reverb) || 0)); this.audioRoute?.setEffects(this.mediaChorus, this.mediaReverb); this.videoRoute?.setEffects(this.mediaChorus, this.mediaReverb); }
    setMediaNoise(value) { this.mediaNoise = Math.max(0, Math.min(100, Number(value) || 0)); if (this.audioBuffer)
        this.mediaStream?.engine.set?.(this.mediaNoise); }
    setMediaEQ(points) { this.mediaEQ = points.map(p => ({ ...p })); if (this.audioBuffer)
        this.mediaStream?.engine.setEQ?.(this.mediaEQ); }
    // Natural endings retain the full effect response; explicit pause/seek still stops immediately.
    mediaTailDone(end) { if (this.mediaTailUntil === null)
        this.mediaTailUntil = end + (this.mediaReverb > 0 ? 1.5 : this.mediaChorus > 0 ? .035 : 0) + ((this.videoPitch?.onaudioprocess || this.video && this.pitch !== 0) ? 0.08 : 0); return this.synth.ctx.currentTime >= this.mediaTailUntil; }
    setCompressor(enabled, threshold, ratio) { this.mediaCompressor = !!enabled; this.compressorThreshold = threshold; this.compressorRatio = ratio; this.audioRoute?.setCompressor(this.mediaCompressor, threshold, ratio); }
    async connectVideo(v) { const ctx = this.synth.ctx; if (!this.videoSource)
        this.videoSource = ctx.createMediaElementSource(v); if (!this.videoRoute) {
        this.videoRoute = (0, media_effects_js_1.createMediaEffects)(ctx, this.synth.master, this.mediaBalance, this.mediaChorus, this.mediaReverb);
        const route = this.videoRoute;
        try {
            const node = await (0, video_pitch_js_1.videoPitchNode)(ctx, this.pitch);
            if (this.videoRoute !== route) {
                node.disconnect();
                return;
            }
            this.videoPitch = node;
            node.parameters.get('semitones').value = this.pitch;
            this.videoSource.connect(node);
            node.connect(route.input);
        }
        catch (e) {
            if (this.videoRoute !== route)
                return;
            if (this.pitch !== 0) {
                route.close();
                this.videoRoute = null;
                throw e;
            }
            this.videoSource.connect(route.input);
        }
    } this.videoRoute.set(this.mediaBalance); v.volume = 1; }
    async play() { if (this.signedSpeed===0 || !this.song || this.playing || this.starting || this.isRecordingAudio?.())
        return; const request = {}; this.startRequest = request; this.starting = true; try {
        return await this._play();
    }
    finally {
        if (this.startRequest === request) {
            this.startRequest = null;
            this.starting = false;
        }
    } }
    async _play() { if(this.song?.reverse&&this.output)throw Error("Reverse MIDI requires internal PCM output"); if (!this.song || this.playing)
        return; const token = ++this.generation; if(!this.video||!this.videoSilent)await this.synth.ctx.resume(); if (token !== this.generation)
        return; if(this.video&&this.signedSpeed<0){
        if(!this.videoSilent)throw Error('Reverse video with audio requires the segmented decoder');
        const v=this.video;v.pause();
        if(this.pos<=0)this.pos=this.song.duration;
        v.currentTime=this.pos;
        this.videoReverse=new HMPNativeVideoSpeed.ReverseClock(v,this.pos,Math.abs(this.signedSpeed));
        this.playing=true;return;
    } if (this.pos >= this.song.duration)
        this.pos = 0; if (this.video) {
        const v = this.video;
        if(!this.videoSilent)await this.connectVideo(v);
        if (token !== this.generation)
            return;
        if(Math.abs(v.currentTime-this.pos)>.001)v.currentTime = this.pos;
        HMPNativeVideoSpeed.setRate(v,this.nativeVideoRate?.(v.currentTime)??this.speed);
        v.preservesPitch = true;
        this.playing = true;
        try {
            await v.play();
        }
        catch (e) {
            if(token!==this.generation&&e?.name==='AbortError')return;
            if (token === this.generation)
                this.playing = false;
            throw e;
        }
        if (token !== this.generation && this.video === v && !this.playing)
            v.pause();
        return;
    } if (this.audioBuffer) {
        const module = await (0, media_noise_js_1.noiseModule)();
        if (token !== this.generation)
            return;
        const ctx = this.synth.ctx;
        this.audioNoiseModule=module;
        const bundle=this.makeAudioBundle(this.audioBuffer,this.pos);this.adoptAudioBundle(bundle);
        this.onAudioStart?.(this.audioBuffer.sampleRate, this.audioBuffer.numberOfChannels, this.pos, this.speed, bundle.stream);
        this.mediaStream.onPCM = (data, offset) => this.onAudioPCM?.(data, offset);
        this.anchor = ctx.currentTime + .06;
        this.playing = true;
        this.mediaStream.start(this.anchor);
        return;
    }
    if(this.song.streaming&&this.automationCurves?.(this.song)){
        if(this.output)throw Error('MIDI graph playback currently requires the internal PCM synthesizer.');
        const stream=this.liveStream=this.prepareProgressivePCM(this.song);
        try{await Promise.all([stream.initPromise,this.prepareScore?this.prepareScore(this.song,()=>token===this.generation):Promise.resolve()]);await stream.waitForPosition(this.pos);}
        catch(e){if(token!==this.generation||stream.closed&&e.name==='AbortError')return;this.pause();throw e;}
        if(token!==this.generation||stream.closed)return;this.anchor=this.synth.ctx.currentTime+.06;this.playing=true;stream.start(this.anchor,this.pos);return;
    }
    const vocalTask = this.song.streaming && !this.song.reverse && this.prepareVocal ? this.prepareVocal(this.song) : Promise.resolve(null); vocalTask.catch(() => { });
    const scoreTask = this.song.streaming && this.prepareScore ? this.prepareScore(this.song, () => token === this.generation) : Promise.resolve();
    scoreTask.catch(() => { });
    if (this.song.streaming && (this.realtimeMode || this.output) && !this.song.reverse && this.prepareVisual) {
        await this.prepareVisual(this.song, this.pos, this.speed, () => token === this.generation);
        if (token !== this.generation)
            return;
    } if (this.output && this.song.streaming) {
        await vocalTask;
        if (token !== this.generation)
            return;
        const stream = this.liveStream = new external_stream_js_1.ExternalStream(this.synth, this.output, (e, t, silent) => this.event(e, t, this.pitch, silent), e => { this.pause(); this.onerror?.(e); }, this.onMevProgress);
        try {
            await Promise.all([scoreTask, stream.init(this.song, this.pos, this.speed, this.realtimeRate || 44100)]);
        }
        catch (e) {
            if (token !== this.generation)
                return;
            this.pause();
            throw e;
        }
        if (token !== this.generation || stream.closed)
            return;
        this.anchor = this.synth.ctx.currentTime + .06;
        this.playing = true;
        stream.start(this.anchor);
        return;
    } if (this.realtimeMode && !this.song.reverse && !this.output && !this.pcm && !this.song.streaming) {
        const stream = this.liveStream = new realtime_js_1.RealtimeMev(this.synth, e => { this.pause(); this.onerror?.(e); });
        try {
            await stream.init(this.song, this.pos, this.speed, this.pitch, this.realtimeRate || 44100);
        }
        catch (e) {
            if (token !== this.generation)
                return;
            this.pause();
            throw e;
        }
        if (token !== this.generation || stream.closed)
            return;
        this.anchor = this.synth.ctx.currentTime + .06;
        this.playing = true;
        stream.start(this.anchor);
        return;
    } if (!this.pcm && !this.output && this.prepareProgressivePCM) {
        const stream = this.liveStream = this.prepareProgressivePCM(this.song);
        try {
            const [vocal] = await Promise.all([vocalTask, scoreTask, (async () => {
                await stream.initPromise;
                await stream.waitForPosition?.(this.pos);
            })()]);
            stream.vocal = vocal;
        }
        catch (e) {
            if (token !== this.generation || stream.closed)
                return;
            this.pause();
            throw e;
        }
        if (token !== this.generation || stream.closed)
            return;
        this.anchor = this.synth.ctx.currentTime + .06;
        this.playing = true;
        stream.start(this.anchor, this.pos);
        return;
    } if (!this.pcm && !this.output && this.preparePCM) {
        const controller = this.renderAbort = new AbortController();
        let audio;
        try {
            audio = await this.preparePCM(this.song, controller.signal);
        }
        catch (e) {
            if (controller.signal.aborted)
                return;
            throw e;
        }
        finally {
            if (this.renderAbort === controller)
                this.renderAbort = null;
        }
        if (token !== this.generation)
            return;
        this.pcm = audio;
    } if (!this.pcm) {
        if (this.output && this.prepareMev) {
            await this.prepareMev(this.song);
            if (token !== this.generation)
                return;
            const client = this.song.mevClient;
            if (client) {
                const prefix = await client.range(0, this.pos);
                if (token !== this.generation)
                    return;
                this.restore(prefix);
                this.streamCursor = this.pos;
                this.streamPending = null;
                this.streamQueue = [];
                this.streamNext = Infinity;
            }
            else
                this.restore();
        }
        else
            this.restore();
    } await scoreTask; if (token !== this.generation) return;
    this.anchor = this.synth.ctx.currentTime + .04; this.playing = true; if (this.pcm) {
        const src = this.pcmSource = this.synth.ctx.createBufferSource();
        src.buffer = this.pcm;
        src.playbackRate.value = 1;
        src.connect(this.synth.master);
        src.start(this.anchor, this.pos);
        return;
    } for (const e of this.held) {
        this.event(e, this.anchor, this.pitch);
        if (e.restoredSustain)
            this.event({ ...e, s: 0x80 + e.ch, b: 0 }, this.anchor, this.pitch);
    } this.schedule(); }
    makeAudioBundle(buffer,pos=0,file){const ctx=this.synth.ctx,gain=ctx.createGain(),split=ctx.createChannelSplitter(buffer.numberOfChannels);gain.connect(this.synth.master);const route=(0,media_effects_js_1.createMediaEffects)(ctx,gain,this.mediaBalance,this.mediaChorus,this.mediaReverb);route.setCompressor(this.mediaCompressor,this.compressorThreshold,this.compressorRatio);const clock=this.audioPlaybackClock?.(buffer,this.speed,this.pitch,file);const stream=new media_stretch_js_1.MediaStream(ctx,buffer,route.input,split,pos,this.speed,this.pitch,this.audioNoiseModule,this.mediaNoise,this.mediaEQ,clock);return {stream,route,split,gain};}
    adoptAudioBundle(b){this.audioBundle=b;this.mediaStream=b.stream;this.audioRoute=b.route;this.audioSplitter=b.split;}
    closeAudioBundle(b){if(!b)return;b.stream.close();b.route.close();b.split.disconnect();b.gain.disconnect();}
    cancelAudioTransition(){const p=this.audioTransition;if(!p)return;this.audioTransition=null;const now=this.synth.ctx.currentTime;const g=this.audioBundle?.gain.gain;if(g){g.cancelScheduledValues(now);g.setValueAtTime(1,now);}this.closeAudioBundle(p.bundle);}
    pumpAudioTransition(){const now=this.synth.ctx.currentTime;
      for(const b of this.audioRetired||[]){b.stream.pump();if(b.stream.done&&now>=b.stream.next+(this.mediaReverb>0?1.5:this.mediaChorus>0?.035:0)){this.closeAudioBundle(b);b.closed=true;}}
      if(this.audioRetired)this.audioRetired=this.audioRetired.filter(b=>!b.closed);
      let p=this.audioTransition;
      if(p&&!this.onAudioNextValid?.(p.job)){this.cancelAudioTransition();p=null;}
      if(p){p.bundle.stream.pump();if(now>=p.at){const old=this.audioBundle;old.stream.onPCM=null;(this.audioRetired??=[]).push(old);this.audioTransition=null;this.adoptAudioBundle(p.bundle);this.audioBuffer=p.job.buffer;this.song={duration:p.job.buffer.duration,notes:[],events:[],tracks:p.job.buffer.numberOfChannels};this.pos=0;this.anchor=p.at;this.mediaTailUntil=null;try{this.onAudioAdvance?.(p.job);}catch(e){console.error(e);}this.onAudioStart?.(this.audioBuffer.sampleRate,this.audioBuffer.numberOfChannels,0,this.speed);for(const [d,o] of p.pcm)this.onAudioPCM?.(d,o);p.bundle.stream.onPCM=(d,o)=>this.onAudioPCM?.(d,o);return true;}return true;}
      const job=this.onAudioNext?.();if(!job||!this.audioBundle)return false;
      const stream=this.mediaStream,remaining=(stream.engine.total-stream.engine.cursor)/stream.rate,end=stream.next+remaining;
      const requested=Math.max(0,this.crossfadeSeconds||0),fade=Math.min(requested,job.buffer.duration/this.speed*.5,this.song.duration/this.speed*.5);
      if(fade>0?end-now>fade+.18:remaining>0||end-now>.25)return false;
      let at=Math.max(now+.012,end-fade),overlap=Math.max(0,end-at);if(!fade){if(end<now+.008)return false;at=end;overlap=0;}
      const b=this.makeAudioBundle(job.buffer,0,job.item?.file),pcm=[];b.stream.onPCM=(d,o)=>pcm.push([d,o]);
      if(overlap>.008){const g=this.audioBundle.gain.gain;g.setValueAtTime(1,at);g.linearRampToValueAtTime(0,end);b.gain.gain.setValueAtTime(0,now);b.gain.gain.setValueAtTime(0,at);b.gain.gain.linearRampToValueAtTime(1,end);}
      this.audioTransition={job,bundle:b,at,pcm};b.stream.start(at);return true;
    }
    pause() { this.cancelAudioTransition();for(const b of this.audioRetired||[])this.closeAudioBundle(b);this.audioRetired=[];if(this.audioBundle){this.audioBundle.gain.disconnect();this.audioBundle=null;} this.mediaTailUntil = null; this.startRequest = null; this.starting = false; this.renderAbort?.abort(); ++this.generation; this.streamPending = null; if (this.playing)
        this.pos = this.time; this.playing = false; this.video?.pause(); if(this.videoReverse){this.videoReverse=null;if(this.video&&Math.abs(this.video.currentTime-this.pos)>.001)this.video.currentTime=this.pos;} this.mediaStream?.close(); this.mediaStream = null; this.audioRoute?.close(); this.audioRoute = null; if (this.videoRoute) {
        this.videoSource.disconnect();
        this.videoPitch?.disconnect();
        this.videoPitch = null;
        this.videoRoute.close();
        this.videoRoute = null;
    } if (this.liveStream?.reusable)
        this.liveStream.detach();
    else
        this.liveStream?.close(); this.liveStream = null; if (this.pcmSource) {
        try {
            this.pcmSource.stop();
            this.pcmSource.disconnect();
        }
        catch { }
        this.pcmSource = null;
    } this.audioSplitter?.disconnect(); this.audioSplitter = null; this.analyzers = []; this.synth.reset(); this.output?.reset(); }
    restore(source = this.events) { this.synth.reset(); this.output?.reset(); this.index = 0; const held = new Map(), sustained = new Map(), pedal = Array(16).fill(false); while (this.song && this.index < source.length && source[this.index].time < this.pos) {
        const e = source[this.index++], type = e.s >> 4, k = e.ch * 128 + e.a;
        if (type === 9 && e.b) {
            if (!held.has(k))
                held.set(k, []);
            held.get(k).push(e);
        }
        else if (type === 8 || type === 9) {
            const n = held.get(k)?.shift();
            if (n && pedal[e.ch]) {
                if (!sustained.has(k))
                    sustained.set(k, []);
                sustained.get(k).push(n);
            }
        }
        else if (type === 11) {
            if (e.a === 64) {
                pedal[e.ch] = e.b >= 64;
                if (!pedal[e.ch])
                    for (const k of sustained.keys())
                        if (k >> 7 === e.ch)
                            sustained.delete(k);
            }
            if (e.a === 120 || e.a === 123)
                for (const map of [held, sustained])
                    for (const k of map.keys())
                        if (k >> 7 === e.ch)
                            map.delete(k);
        }
        this.event(e, this.synth.ctx.currentTime, this.pitch, true);
    } this.held = [...held.values()].flat().concat([...sustained.values()].flat().map(e => ({ ...e, restoredSustain: true }))); }
    seek(pos) { const was = this.playing || this.starting || !!this.liveStream; this.pause(); this.pos = Math.max(0, Math.min(this.song?.duration || 0, pos)); if (this.video)
        this.video.currentTime = this.pos; if (was)
        return this.play(); }
    setSpeed(s) { if (this.video) {
        const old=this.signedSpeed??this.speed;
        if(s<0&&!this.videoSilent)throw Error('Reverse video with audio requires the segmented decoder');
        if(s<0||old<0||s===0){
            const was=this.playing||this.starting;
            this.pause();this.signedSpeed=s;
            if(s!==0)this.speed=Math.abs(s);
            if(s<0&&old>=0&&this.pos<=0)this.pos=this.song.duration;
            if(s>0&&old<0&&this.pos>=this.song.duration)this.pos=0;
            if(Math.abs(this.video.currentTime-this.pos)>.001)this.video.currentTime=this.pos;
            if(s>0)HMPNativeVideoSpeed.setRate(this.video,s);
            if(was&&s!==0)return this.play();
            return;
        }
        HMPNativeVideoSpeed.setRate(this.video,s);
        this.speed = this.signedSpeed = s;
        return;
    } if (this.audioBuffer) {
        const was = this.playing;
        this.pause();
        this.speed = s;
        if (was)
            return this.play();
    }
    else
        return this.change(() => this.speed = s); }
    setPitch(p) { if (this.video) {
        const value = Math.max(-48, Math.min(48, p));
        if (this.videoPitch) {
            this.pitch = value;
            this.videoPitch.parameters.get('semitones').value = value;
            return;
        }
        if (this.playing)
            return this.change(() => this.pitch = value);
        this.pitch = value;
        return;
    } return this.change(() => this.pitch = Math.max(-48, Math.min(48, p))); }
    invalidatePCM() { this.pcmJob?.close(); this.pcmJob = null; this.pcm = null; }
    change(fn) { const was = this.playing || this.starting || !!this.liveStream; this.pause(); this.invalidatePCM(); fn(); if (was)
        return this.play(); }
    event(e, t, pitch, silent = false) { if (this.synth.mirror && [8, 9].includes(e.s >> 4))
        e = { ...e, a: 127 - e.a }; if (this.output) {
        this.output.options = this.synth.options;
        this.output.event(e, t, pitch, silent);
    }
    else
        this.synth.event(e, t, pitch, silent); }
    schedule() { if (!this.playing)
        return; if (this.video) {
        if(this.videoReverse){if(this.videoReverse.tick()){this.pause();this.pos=0;this.onended?.();}return;}
        if (this.video.ended && this.mediaTailDone(this.synth.ctx.currentTime)) {
            this.pause();
            this.pos = this.song.duration;
            this.onended?.();
        }
        return;
    } const t = this.synth.ctx.currentTime; if (this.mediaStream) {
        this.mediaStream.pump();
        if(this.pumpAudioTransition())return;
        if (this.mediaStream.done && this.mediaTailDone(this.mediaStream.next)) {
            this.pause();
            this.pos = this.song.duration;
            this.onended?.();
        }
        return;
    } if (this.liveStream) {
        this.liveStream.pump();
        if (!this.liveStream.reusable && this.liveStream.samples && !this.liveStream.startOffset && !this.liveStream.pending && !this.pcm) {
            const s = this.liveStream, b = this.synth.ctx.createBuffer(1, s.total, s.rate);
            b.getChannelData(0).set(s.samples);
            this.pcm = b;
        }
        if (!this.liveStream.remaining && (!this.liveStream.pending || this.liveStream.tailDone) && t >= this.liveStream.next) {
            this.pause();
            this.pos = this.song.duration;
            this.onended?.();
        }
        return;
    } if (this.pcm || this.audioBuffer) {
        if (this.time >= this.song.duration) {
            this.pause();
            this.pos = this.song.duration;
            this.onended?.();
        }
        return;
    } if (this.output && this.song.mevClient) {
        this.scheduleMev(t);
        return;
    } while (this.index < this.events.length) {
        const e = this.events[this.index], at = this.anchor + (e.time - this.pos) / this.speed;
        if (at > t + .08)
            break;
        this.event(e, Math.max(t, at), this.pitch);
        this.index++;
    } if (this.time >= this.song.duration) {
        this.pause();
        this.pos = this.song.duration;
        this.onended?.();
    } }
    scheduleMev(t) {
        // Prefetch independently, but dispatch only when the original block becomes due.
        const queue = this.streamQueue ?? (this.streamQueue = []);
        while (queue.length && queue[0].time <= this.time && t >= this.anchor) {
            let j = 1;
            while (j < queue.length && queue[j].time === queue[0].time)
                j++;
            const next = queue[j]?.time ?? this.streamNext ?? Infinity;
            (0, hmp_rules_js_1.dispatchBlock)(queue.splice(0, j), next, e => this.event(e, this.synth.ctx.currentTime, this.pitch), () => this.time, () => this.output?.allNotesOff?.());
        }
        if (this.streamPending)
            return;
        const end = Math.min(this.song.duration + .001, this.pos + Math.max(0, t + .15 - this.anchor) * this.speed);
        if (end <= this.streamCursor) {
            if (this.time >= this.song.duration && !queue.length) {
                this.pause();
                this.pos = this.song.duration;
                this.onended?.();
            }
            return;
        }
        const token = this.generation, client = this.song.mevClient, req = client.window(this.streamCursor, end);
        this.streamPending = req;
        req.then(({ events, nextTime }) => { if (token !== this.generation || !this.playing)
            return; queue.push(...events); this.streamNext = nextTime; this.streamCursor = end; this.scheduleMev(this.synth.ctx.currentTime); }).catch(e => { if (token === this.generation) {
            this.pause();
            this.onerror?.(e);
        } }).finally(() => { if (this.streamPending === req)
            this.streamPending = null; });
    }
}
exports.Player = Player;

};
