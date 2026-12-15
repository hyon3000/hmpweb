/*
 * lyrics-client.js -- main-thread wrapper around lyrics-worker.js (plain script, no modules).
 *
 *   const lt = new LyricsTranscriber({
 *     baseUrl: 'lyrics/',              // folder with lyrics-worker.js, transformers.min.js and the two ort-wasm-simd-threaded.asyncify.* files
 *     model: 'onnx-community/whisper-large-v3-turbo',   // default
 *     device: 'auto',                  // 'auto' (= WebGPU if present and it passes a smoke test, else wasm) | 'webgpu' | 'wasm'
 *     dtype: 'auto',                   // 'auto' = q4f16 (webgpu + shader-f16) | q4 (everything else) | any transformers.js dtype
 *     retries: 1,                      // re-tries after a lost / invalid WebGPU device
 *     fallbackToWasm: true,            // after that, continue on the CPU instead of failing
 *   });
 *   const res = await lt.transcribe(float32Mono16k, {
 *     language: null,                  // null = auto-detect once per song ('ko', 'ja', 'en', ... forces it)
 *     languageCandidates: null,        // e.g. ['ko','ja','en'] restricts the auto-detection
 *     signal: abortController.signal,  // optional AbortSignal (cancels within ~one decoder step)
 *     onProgress: (p) => {},           // {stage:'vad'|'load'|'language'|'transcribe'|'fallback', fraction, loaded?, total?, newLines?}
 *     // ...every key of DEFAULT_OPTS in lyrics-worker.js (maxSegSec, silenceSec, logprobThreshold, maxLineSec, keepDropped, release, ...)
 *   });
 *   res.lines  -> [{start, end, text}]   seconds
 *   res.meta   -> language, languageProbs, timings{vadMs,loadMs,languageMs,asrMs,totalMs}, rtf, model{device,dtype,...}, segments[], dropped[]
 *   LyricsTranscriber.toLRC(res.lines, {meta:{ti,ar,al,by}, offset})    -> '[00:12.34]text\n...'
 *   LyricsTranscriber.toMidiLyricEvents(res.lines)                      -> [[seconds, text], ...]   (MIDI meta event 0x05 "Lyric")
 *   await lt.release();   // free GPU / wasm memory but keep the worker (model reloads from the browser cache on the next call)
 *   lt.terminate();       // kill the worker
 * By default every transcribe() call releases the model when it finishes (opts.release === false keeps it for the next song).
 */
(function (global) {
  'use strict';

  function abortError() { const e = new Error('aborted'); e.name = 'AbortError'; return e; }

  class LyricsTranscriber {
    constructor(o) {
      o = o || {};
      this.baseUrl = new URL(o.baseUrl || './', global.location && global.location.href).href;
      if (!this.baseUrl.endsWith('/')) this.baseUrl += '/';
      this.cfg = {
        model: o.model, device: o.device, dtype: o.dtype, numThreads: o.numThreads, debugGpu: o.debugGpu, wasmFiles: o.wasmFiles,
        remoteHost: o.remoteHost, remotePathTemplate: o.remotePathTemplate,
        transformersUrl: o.transformersUrl || (this.baseUrl + 'transformers.min.js'),
        wasmBase: o.wasmBase ? new URL(o.wasmBase, global.location.href).href : this.baseUrl,
        ortUrl: o.ortUrl ? new URL(o.ortUrl, global.location.href).href : undefined,   // optional: use an already vendored onnxruntime-web ES module instead of the one bundled in transformers.min.js
      };
      this.workerUrl = o.workerUrl || (this.baseUrl + 'lyrics-worker.js');
      this.useBlob = o.useBlob !== false;     // true: fetch the worker source and start it from a Blob URL
      this.retries = o.retries != null ? o.retries : 1;      // automatic retries after a GPU device loss / invalid GPU output
      this.fallbackToWasm = o.fallbackToWasm !== false;      // then continue on the CPU (wasm threads) instead of failing
      this._worker = null; this._nextId = 1; this._pending = new Map(); this._inited = null; this.info = null;
    }

    async _start() {
      if (this._worker) return;
      let url = this.workerUrl, blobUrl = null;
      if (this.useBlob) {
        const src = await (await fetch(this.workerUrl)).text();
        blobUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        url = blobUrl;
      }
      const w = new Worker(url);                      // classic worker
      this._blobUrl = blobUrl;
      w.onmessage = (ev) => this._onMsg(ev.data);
      w.onerror = (ev) => { const err = new Error('worker error: ' + (ev.message || ev.filename || '?')); for (const [, p] of this._pending) p.reject(err); this._pending.clear(); };
      this._worker = w;
      // shared abort flag: the worker cannot receive a 'cancel' message while it is inside a decoder loop
      this._abortBuf = (typeof SharedArrayBuffer !== 'undefined' && global.crossOriginIsolated) ? new Int32Array(new SharedArrayBuffer(4)) : null;
      this.info = await this._call({ type: 'init', ...this.cfg, abortBuf: this._abortBuf ? this._abortBuf.buffer : undefined });
    }

    _onMsg(m) {
      const p = this._pending.get(m.id);
      if (m.type === 'log') { const f = (p && p.onLog) || this.onLog; if (f) f(m.msg); return; }
      if (!p) return;
      switch (m.type) {
        case 'loadprogress': p.onProgress && p.onProgress({ stage: 'load', fraction: m.total ? m.loaded / m.total : 0, loaded: m.loaded, total: m.total, file: m.file, status: m.status }); break;
        case 'progress': p.onProgress && p.onProgress(m); break;
        case 'inited': this._pending.delete(m.id); p.resolve(m.info); break;
        case 'result': this._pending.delete(m.id); p.resolve({ lines: m.lines, meta: m.meta }); break;
        case 'disposed': this._pending.delete(m.id); p.resolve(); break;
        case 'error': {
          this._pending.delete(m.id);
          const e = new Error(m.message); e.name = m.name || 'Error'; e.stack = m.stack || e.stack; p.reject(e); break;
        }
      }
    }

    _call(msg, transfer, onProgress, signal, onLog) {
      const id = this._nextId++;
      return new Promise((resolve, reject) => {
        this._pending.set(id, { resolve, reject, onProgress, onLog });
        if (signal) {
          if (signal.aborted) { this._pending.delete(id); return reject(abortError()); }
          signal.addEventListener('abort', () => { if (this._abortBuf) Atomics.store(this._abortBuf, 0, id); if (this._worker) this._worker.postMessage({ type: 'cancel', id }); }, { once: true });
        }
        this._worker.postMessage({ ...msg, id }, transfer || []);
      });
    }

    /**
     * @param {Float32Array} audio  mono, 16 kHz, vocal stem (the array is COPIED unless opts.transfer === true)
     * @param {object} opts  see DEFAULT_OPTS in lyrics-worker.js; plus signal, onProgress, transfer
     * @returns {Promise<{lines:{start:number,end:number,text:string}[], meta:object}>}
     */
    async transcribe(audio, opts) {
      opts = opts || {};
      const { signal, onProgress, onLog, transfer, ...wopts } = opts;
      let maxRetries = transfer ? 0 : (opts.retries != null ? opts.retries : this.retries);
      delete wopts.retries;
      for (let attempt = 0; ; attempt++) {
        if (signal && signal.aborted) throw abortError();
        try {
          await this._start();
          const a = transfer ? audio : new Float32Array(audio);   // keep caller's buffer intact (and reusable for a retry)
          return await this._call({ type: 'run', audio: a, opts: wopts }, [a.buffer], onProgress, signal, onLog);
        } catch (e) {
          // a lost GPU device (typically "Out of memory" caused by another WebGPU process) is recoverable: new worker, new device
          const gpuErr = /context lost|device.{0,12}lost|out of memory|GpuBroken|OrtRun|webgpu/i.test(String(e && (e.name + ' ' + e.message)));
          const onGpu = this.info && this.info.device === 'webgpu';
          if (gpuErr && onGpu && !(signal && signal.aborted)) {
            if (attempt < maxRetries) {
              if (onLog) onLog('WebGPU failed, retry ' + (attempt + 1) + '/' + maxRetries + ': ' + String(e.message).slice(0, 120));
              this.terminate();
              await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
              continue;
            }
            if (this.fallbackToWasm) {
              // WebGPU unusable here (lost device / zeroed output): continue on the CPU (wasm threads), q4 weights
              if (onLog) onLog('WebGPU unusable, falling back to wasm: ' + String(e.message).slice(0, 120));
              if (onProgress) onProgress({ stage: 'fallback', fraction: 0, reason: String(e.message).slice(0, 200) });
              this.terminate();
              this.cfg.device = 'wasm'; this.cfg.dtype = 'auto';
              attempt = -1; maxRetries = 0;
              this.fallbackToWasm = false;
              continue;
            }
          }
          throw e;
        }
      }
    }

    /** free the GPU/CPU memory held by the model but keep the worker alive (the model reloads from the browser cache) */
    async release() { if (this._worker) await this._call({ type: 'dispose' }); }

    terminate() {
      if (this._worker) { this._worker.terminate(); this._worker = null; }
      if (this._blobUrl) { URL.revokeObjectURL(this._blobUrl); this._blobUrl = null; }
      const err = abortError(); for (const [, p] of this._pending) p.reject(err); this._pending.clear();
    }

    /* ------------------------------ input / output helpers ------------------------------ */

    /**
     * Converts decoded audio (e.g. the 44.1 kHz stereo vocal stem from HT-Demucs) to the mono 16 kHz Float32Array that transcribe() needs.
     * Main thread only (uses OfflineAudioContext, which also does the stereo -> mono down-mix and the resampling).
     * @param {Float32Array[]} channels  one Float32Array per channel (all the same length)
     * @param {number} srcRate           sample rate of those channels (e.g. 44100)
     * @returns {Promise<Float32Array>}
     */
    static async to16kMono(channels, srcRate) {
      const n = channels[0].length;
      const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(n * 16000 / srcRate)), 16000);
      const buf = ctx.createBuffer(channels.length, n, srcRate);
      channels.forEach((c, i) => buf.copyToChannel(c, i));
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
      return (await ctx.startRendering()).getChannelData(0).slice();
    }


    /** Ordered, valid, non-empty transcription lines. Does not mutate ASR output. */
    static normalizeLines(lines) {
      return Array.from(lines || []).filter(L => L && Number.isFinite(L.start) && Number.isFinite(L.end) && L.end >= L.start && L.end >= 0 && typeof L.text === 'string' && L.text.trim())
        .map(L => ({start: Math.max(0, L.start), end: Math.max(0, L.end), text: L.text.replace(/\r\n?/g, '\n').trim()}))
        .sort((a, b) => a.start - b.start);
    }

    /** SAMI: millisecond start and end transitions, including overlapping captions and silence. */
    static toSMI(lines, opts) {
      opts = opts || {};
      const escape = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\n/g, '<BR>');
      const lang = /^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(opts.language || '') ? opts.language : 'und';
      const events = new Map();
      const at = t => { if (!events.has(t)) events.set(t, {on: [], off: []}); return events.get(t); };
      const rows = this.normalizeLines(lines);
      rows.forEach((L, i) => {
        const start = Math.round(L.start * 1000), end = Math.max(start + 1, Math.round(L.end * 1000));
        at(start).on.push(i); at(end).off.push(i);
      });
      const out = ['<SAMI>', '<HEAD>', '<META http-equiv="Content-Type" content="text/html; charset=UTF-8">', '<STYLE TYPE="text/css">', '<!--', '.SUBTTL { Name: Subtitle; lang: ' + lang + '; SAMIType: CC; }', '-->', '</STYLE>', '</HEAD>', '<BODY>'];
      const active = new Set();
      if (events.size && !events.has(0)) out.push('<SYNC Start=0><P Class=SUBTTL>&nbsp;');
      for (const [t, e] of [...events].sort((a, b) => a[0] - b[0])) {
        e.off.forEach(i => active.delete(i)); e.on.forEach(i => active.add(i));
        const text = [...active].sort((a,b)=>a-b).map(i => escape(rows[i].text)).join('<BR>');
        out.push('<SYNC Start=' + t + '><P Class=SUBTTL>' + (text || '&nbsp;'));
      }
      return out.concat('</BODY>', '</SAMI>', '').join('\r\n');
    }

    /** Plain UTF-8 text, no timestamps or HTML markup. */
    static toTXT(lines) { const rows = this.normalizeLines(lines); return rows.length ? rows.map(L => L.text).join('\n') + '\n' : ''; }

    static toFile(lines, name, format, opts) {
      const base = name.replace(/\.[^.]+$/, '');
      const encoders = {lrc: 'toLRC', smi: 'toSMI', txt: 'toTXT'};
      if (!Object.hasOwn(encoders, format)) throw new Error('Unsupported transcription format: ' + format);
      const text = this[encoders[format]](lines, opts);
      return new File([text], base + '.' + format, {type: 'text/plain;charset=utf-8'});
    }

    /** LRC text. opts: {meta:{ti,ar,al,by,length}, offset, hundredths:true} */
    static toLRC(lines, opts) {
      opts = opts || {};
      const out = [];
      const meta = opts.meta || {};
      for (const k of ['ti', 'ar', 'al', 'by', 'length']) if (meta[k]) out.push('[' + k + ':' + String(meta[k]).replace(/[\r\n\]]/g, ' ') + ']');
      const f = (t) => {
        t = Math.max(0, t + (opts.offset || 0));
        const cs = Math.round(t * 100);
        const m = Math.floor(cs / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
        return '[' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0') + ']';
      };
      const rows=this.normalizeLines(lines);
      for (let i=0;i<rows.length;i++) {
        const L=rows[i];
        out.push(f(L.start)+L.text.replace(/\s*\n\s*/g,' '));
        if(opts.clearGaps && (i+1===rows.length || rows[i+1].start-L.end>=.30) && L.end>L.start)
          out.push(f(L.end));
      }
      return out.join('\n') + '\n';
    }

    /** [[seconds, text], ...] for MIDI "Lyric" meta events (0xFF 0x05). The caller converts seconds to ticks. */
    static toMidiLyricEvents(lines) {
      return lines.map((L) => [L.start, L.text.replace(/\s*\n\s*/g, ' ')]);
    }
  }

  global.LyricsTranscriber = LyricsTranscriber;
})(typeof self !== 'undefined' ? self : globalThis);
