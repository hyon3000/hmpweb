/* Compact subtitle store for the media editor: up to 200,000 cues in typed arrays.
 * Times live in Float64Arrays, the text of all cues in one UTF-8 byte array addressed through an offset table.
 * Parsing runs in short time slices (the page stays responsive); lookup of the cues shown at a time is a binary search. */
(() => {
  'use strict';
  const MAX_CUES = 200000, MAX_TEXT_BYTES = 96 * 1024 * 1024;
  const enc = new TextEncoder(), dec = new TextDecoder();
  let revision = 0;
  const clock = value => {
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(value.trim());
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] || '0').padEnd(3, '0')) / 1000;
  };
  // One cue block (a few lines) -> [start, end, text] or null.
  function block(source) {
    const lines = source.split('\n');
    const at = lines.findIndex(l => l.includes('-->'));
    if (at < 0 || /^(NOTE|STYLE|REGION)/.test(lines[0])) return null;
    const [a, rest] = lines[at].split('-->');
    const start = clock(a), end = clock((rest || '').trim().split(/\s+/)[0] || '');
    const text = lines.slice(at + 1).join('\n').replace(/<[^>]*>/g, '').trim();
    if (start === null || end === null || !text || end <= start) return null;
    return [start, end, text];
  }
  function finish(starts, ends, offs, bytes, n, name, truncated) {
    let s = starts.slice(0, n), e = ends.slice(0, n), o = offs.slice(0, n + 1), b = bytes.slice(0, o[n]);
    let sorted = true;
    for (let i = 1; i < n; i++) if (s[i] < s[i - 1]) { sorted = false; break; }
    if (!sorted) {
      const order = Uint32Array.from({ length: n }, (_, i) => i).sort((x, y) => s[x] - s[y] || x - y);
      const s2 = new Float64Array(n), e2 = new Float64Array(n), o2 = new Uint32Array(n + 1), b2 = new Uint8Array(b.length);
      let used = 0;
      for (let k = 0; k < n; k++) {
        const i = order[k], len = o[i + 1] - o[i];
        s2[k] = s[i]; e2[k] = e[i]; o2[k] = used; b2.set(b.subarray(o[i], o[i + 1]), used); used += len;
      }
      o2[n] = used; s = s2; e = e2; o = o2; b = b2;
    }
    const maxEnd = new Float64Array(n);
    for (let i = 0; i < n; i++) maxEnd[i] = i ? Math.max(maxEnd[i - 1], e[i]) : e[0];
    return { rev: ++revision, n, starts: s, ends: e, maxEnd, offs: o, bytes: b, name: name || 'Subtitles', truncated: !!truncated };
  }
  const yieldNow = () => new Promise(resolve => setTimeout(resolve, 0));
  // Parses SRT / WebVTT text. Resolves with a store (possibly with n = 0). Time-sliced; opts.signal aborts, opts.onProgress(fraction).
  async function parse(source, opts = {}) {
    let text = String(source);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (text.includes('\r')) text = text.replace(/\r\n?/g, '\n');
    const len = text.length;
    let cap = 1024, n = 0, used = 0, truncated = false;
    let starts = new Float64Array(cap), ends = new Float64Array(cap), offs = new Uint32Array(cap + 1), bytes = new Uint8Array(1 << 16);
    let pos = 0;
    while (pos < len && !truncated) {
      const t0 = performance.now();
      while (pos < len && performance.now() - t0 < 10) {
        while (text.charCodeAt(pos) === 10) pos++;
        let e = text.indexOf('\n\n', pos);
        if (e < 0) e = len;
        const cue = block(text.substring(pos, e));
        pos = e + 2;
        if (!cue) continue;
        if (n >= MAX_CUES || used > MAX_TEXT_BYTES) { truncated = true; break; }
        if (n >= cap) {
          cap *= 2;
          const s = new Float64Array(cap), en = new Float64Array(cap), o = new Uint32Array(cap + 1);
          s.set(starts); en.set(ends); o.set(offs); starts = s; ends = en; offs = o;
        }
        let want = cue[2].length * 3 + 8;
        if (bytes.length - used < want) {
          const b = new Uint8Array(Math.max(bytes.length * 2, used + want)); b.set(bytes.subarray(0, used)); bytes = b;
        }
        const { written } = enc.encodeInto(cue[2], bytes.subarray(used));
        starts[n] = cue[0]; ends[n] = cue[1]; offs[n] = used; used += written; n++; offs[n] = used;
      }
      opts.onProgress?.(Math.min(1, pos / len));
      if (opts.signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
      await yieldNow();
    }
    return finish(starts, ends, offs, bytes, n, opts.name, truncated);
  }
  const textOf = (store, i) => dec.decode(store.bytes.subarray(store.offs[i], store.offs[i + 1]));
  // First index whose start is greater than t.
  function upper(store, t) {
    let lo = 0, hi = store.n;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (store.starts[mid] <= t) lo = mid + 1; else hi = mid; }
    return lo;
  }
  // First index i such that some cue at or before i still runs past t (prefix maximum of the end times).
  function firstLive(store, t) {
    let lo = 0, hi = store.n;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (store.maxEnd[mid] > t) hi = mid; else lo = mid + 1; }
    return lo;
  }
  // Indices of the cues shown at time t (at most `limit`, newest first). O(log n + shown).
  function active(store, t, limit = 3) {
    const out = [];
    if (!store?.n) return out;
    for (let i = upper(store, t) - 1, steps = 0; i >= 0 && store.maxEnd[i] > t && steps < 64 && out.length < limit; i--, steps++) {
      if (store.ends[i] > t) out.push(i);
    }
    return out;
  }
  // Cues overlapping [t0, t1) as {from, to}: index range (to exclusive), found by binary search.
  function range(store, t0, t1) {
    if (!store?.n) return { from: 0, to: 0 };
    return { from: firstLive(store, t0), to: Math.min(store.n, upper(store, t1)) };
  }
  const pad = (n, w) => String(n).padStart(w, '0');
  // A blank line ends a cue in SRT / VTT, so blank lines inside a text (titles may have them) are dropped.
  const cueText = text => String(text).trim().replace(/\n(?:[ \t]*\n)+/g, '\n');
  function stamp(seconds, comma) {
    const ms = Math.round(seconds * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${comma ? ',' : '.'}${pad(ms % 1000, 3)}`;
  }
  // Text of the store as SRT or VTT, built in pieces so the string stays one allocation per 2,000 cues.
  function format(store, kind) {
    const parts = [kind === 'vtt' ? 'WEBVTT\n\n' : ''];
    let chunk = [];
    for (let i = 0; i < store.n; i++) {
      const head = kind === 'vtt' ? '' : (i + 1) + '\n';
      chunk.push(`${head}${stamp(store.starts[i], kind !== 'vtt')} --> ${stamp(store.ends[i], kind !== 'vtt')}\n${cueText(textOf(store, i))}\n`);
      if (chunk.length >= 2000) { parts.push(chunk.join('\n') + '\n'); chunk = []; }
    }
    if (chunk.length) parts.push(chunk.join('\n'));
    return parts.join('');
  }
  // Store from an array of {start, end, text} (used for tests and small edits).
  function fromCues(cues, name) {
    const n = cues.length, starts = new Float64Array(n), ends = new Float64Array(n), offs = new Uint32Array(n + 1);
    const pieces = cues.map(c => enc.encode(c.text));
    let used = 0;
    pieces.forEach((p, i) => { starts[i] = cues[i].start; ends[i] = cues[i].end; offs[i] = used; used += p.length; });
    offs[n] = used;
    const bytes = new Uint8Array(used); let at = 0;
    for (const p of pieces) { bytes.set(p, at); at += p.length; }
    return finish(starts, ends, offs, bytes, n, name, false);
  }
  const without = (store, index) => {
    const cues = [];
    for (let i = 0; i < store.n; i++) if (i !== index) cues.push({ start: store.starts[i], end: store.ends[i], text: textOf(store, i) });
    return fromCues(cues, store.name);
  };
  const memoryBytes = store => store.starts.byteLength + store.ends.byteLength + store.maxEnd.byteLength + store.offs.byteLength + store.bytes.byteLength;
  globalThis.HMPEditorSubs = { MAX_CUES, parse, textOf, active, range, format, fromCues, without, memoryBytes, stamp };
})();
