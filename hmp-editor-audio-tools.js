/* Pure helpers for the media editor: dB gain, time text, loudness (BS.1770-style K-weighting), reverse, ruler ticks. */
(() => {
  'use strict';
  const MIN_DB = -60, MAX_DB = 24;

  // A clip's gain in dB. undefined = 0 dB; null / -Infinity / below -60 = silent (null is how JSON stores -Infinity).
  function gainLinear(clip) {
    const db = clip?.gainDb;
    if (db === undefined) return 1;
    if (db === null || !Number.isFinite(db) || db < MIN_DB) return 0;
    return 10 ** (db / 20);
  }
  const dbOf = linear => linear > 0 ? 20 * Math.log10(linear) : -Infinity;
  function formatDb(db, digits = 1) {
    if (db === null || db === undefined) db = 0;
    if (!Number.isFinite(db) || db < MIN_DB) return '-∞ dB';
    return (db > 0 ? '+' : db < 0 ? '−' : '') + Math.abs(db).toFixed(digits) + ' dB';
  }
  // Typed dB text: "-6", "+3.5 dB", "-inf", "mute", "silent". Returns a number, -Infinity, or NaN.
  function parseDb(text) {
    const t = String(text).trim().toLowerCase().replace(/−/g, '-').replace(/db$/, '').trim();
    if (!t) return NaN;
    if (/^(-?\s*(inf|infinity|∞)|mute|muted|silent|off)$/.test(t)) return -Infinity;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
    const v = Number(t);
    return v < MIN_DB ? -Infinity : Math.min(MAX_DB, v);
  }

  // Friendly time text. Accepts 83.5, 1:23.456, 1:02:03.5, "12s", "1m30s"; returns seconds or NaN.
  function parseTime(text) {
    const t = String(text).trim().toLowerCase().replace(/,/g, '.');
    if (!t) return NaN;
    let m = /^(\d+(?:\.\d+)?|\.\d+)\s*s?$/.exec(t);
    if (m) return Number(m[1]);
    m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+(?:\.\d+)?)\s*s)?$/.exec(t);
    if (m && (m[1] || m[2] || m[3])) return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    m = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(t);
    if (m) {
      if (Number(m[3]) >= 60 || (m[1] !== undefined && Number(m[2]) >= 60)) return NaN;
      return (+m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    }
    return NaN;
  }
  function formatTime(seconds, decimals = 3) {
    if (!Number.isFinite(seconds)) return '0:00.000';
    const sign = seconds < 0 ? '-' : '';
    const ms = Math.round(Math.abs(seconds) * 10 ** decimals);
    const unit = 10 ** decimals, whole = Math.floor(ms / unit), frac = ms % unit;
    const h = Math.floor(whole / 3600), m = Math.floor(whole / 60) % 60, s = whole % 60;
    const body = (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
    return sign + body + (decimals ? '.' + String(frac).padStart(decimals, '0') : '');
  }

  // Ruler: a step (seconds) so that labels are at least minPx apart.
  const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400];
  function rulerStep(pps, minPx = 100) {
    return STEPS.find(step => step * pps >= minPx) || STEPS.at(-1);
  }
  const rulerDecimals = step => step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;

  // Output sample k of a reversed clip is source[base - k]. Fills dst[0..n) for output samples k0..k0+n.
  function reverseInto(source, dst, base, k0, n) {
    for (let i = 0; i < n; i++) {
      const index = base - (k0 + i);
      dst[i] = index >= 0 && index < source.length ? source[index] : 0;
    }
    return dst;
  }

  // Integrated loudness, ITU-R BS.1770-4 style: K-weighting (48 kHz coefficients), 400 ms blocks every 100 ms,
  // -70 LUFS absolute gate and -10 LU relative gate. Streaming: only one energy value per 100 ms is stored.
  const KW = {
    shelf: { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] },
    high: { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] },
  };
  class LoudnessMeter {
    constructor(channels = 2, sampleRate = 48000) {
      this.sub = Math.round(sampleRate * 0.1);
      this.channels = channels;
      this.f = Array.from({ length: channels }, () => new Float64Array(8));
      this.sum = 0; this.n = 0; this.energies = []; this.peak = 0;
    }
    // planes: array of Float32Array (one per channel), all the same length. Channels beyond two get weight 1 (no surround weighting).
    push(planes, from = 0, to = planes[0].length) {
      const sh = KW.shelf, hp = KW.high;
      const length = to - from;
      let at = 0;
      while (at < length) {
        const take = Math.min(this.sub - this.n, length - at);
        for (let c = 0; c < planes.length; c++) {
          const s = this.f[c], x = planes[c];
          let x1 = s[0], x2 = s[1], y1 = s[2], y2 = s[3], p1 = s[4], p2 = s[5], q1 = s[6], q2 = s[7], acc = 0, peak = this.peak;
          for (let i = from + at, end = i + take; i < end; i++) {
            const v = x[i], av = v < 0 ? -v : v;
            if (av > peak) peak = av;
            const y = sh.b[0] * v + sh.b[1] * x1 + sh.b[2] * x2 - sh.a[0] * y1 - sh.a[1] * y2;
            x2 = x1; x1 = v; y2 = y1; y1 = y;
            const z = hp.b[0] * y + hp.b[1] * p1 + hp.b[2] * p2 - hp.a[0] * q1 - hp.a[1] * q2;
            p2 = p1; p1 = y; q2 = q1; q1 = z;
            acc += z * z;
          }
          s[0] = x1; s[1] = x2; s[2] = y1; s[3] = y2; s[4] = p1; s[5] = p2; s[6] = q1; s[7] = q2;
          this.peak = peak;
          this.sum += acc;
        }
        this.n += take; at += take;
        if (this.n >= this.sub) { this.energies.push(this.sum / this.sub); this.sum = 0; this.n = 0; }
      }
    }
    // Integrated loudness in LUFS (-Infinity when everything is gated out / silent).
    integrated() {
      const e = this.energies, blocks = [];
      for (let i = 0; i + 4 <= e.length; i++) blocks.push((e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4);
      if (!blocks.length && e.length) blocks.push(e.reduce((a, b) => a + b, 0) / e.length); // shorter than 400 ms
      const lufs = z => -0.691 + 10 * Math.log10(z);
      const absolute = blocks.filter(z => z > 0 && lufs(z) > -70);
      if (!absolute.length) return -Infinity;
      const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
      const gate = lufs(mean(absolute)) - 10;
      const relative = absolute.filter(z => lufs(z) > gate);
      return relative.length ? lufs(mean(relative)) : -Infinity;
    }
    peakDb() { return this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity; }
  }

  globalThis.HMPEditorTools = { MIN_DB, MAX_DB, gainLinear, dbOf, formatDb, parseDb, parseTime, formatTime,
    rulerStep, rulerDecimals, reverseInto, LoudnessMeter };
})();
