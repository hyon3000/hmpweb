// SPDX-License-Identifier: GPL-3.0-or-later
// HMP score converter module - shared helpers (GPL-3.0-or-later, written fresh for HMP from public format documentation).
// See ../README.md. Nothing outside this folder imports this file.

export const WHOLE = 3840; // ticks per whole note (= 4 x 960 TPQ, the .hmpscore resolution)

export class ConvertError extends Error {
  constructor(message, code) { super(message); this.name = 'ConvertError'; this.code = code || 'bad'; this.friendly = message; }
}
export const NWC_UNSUPPORTED = 'This NoteWorthy file version is not supported yet';
export const BAD_FILE = 'This score file could not be read';

export const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];
// diatonic number (octave*7 + step index) + alter -> midi
export function midiOf(dia, alter) {
  const oct = Math.floor(dia / 7), s = dia - oct * 7;
  return (oct + 1) * 12 + STEP_SEMI[s] + alter;
}
export function pitchOf(dia, alter) {
  const oct = Math.floor(dia / 7), s = dia - oct * 7;
  return { step: STEPS[s], alt: alter, oct, midi: midiOf(dia, alter) };
}

// Decode a Uint8Array chunk stream to lines (handles CR, CRLF, LF; UTF-8 with optional BOM; falls back to latin1 on bad UTF-8).
export async function* linesOf(chunks) {
  const dec = new TextDecoder('utf-8', { fatal: false });
  let carry = '', first = true;
  for await (const c of chunks) {
    let s = dec.decode(c, { stream: true });
    if (first) { if (s.charCodeAt(0) === 0xfeff) s = s.slice(1); first = false; }
    s = carry + s;
    let a = 0, i;
    for (i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      if (ch === 10 || ch === 13) {
        yield s.slice(a, i);
        if (ch === 13 && s.charCodeAt(i + 1) === 10) i++;
        a = i + 1;
      }
    }
    carry = s.slice(a);
    // a single line must not grow without bound (a binary file fed to a text parser)
    if (carry.length > 64 * 1024 * 1024) throw new ConvertError(BAD_FILE);
  }
  carry += dec.decode();
  if (carry) yield carry;
}

export async function* textChunksOf(chunks) {
  const dec = new TextDecoder('utf-8', { fatal: false });
  let first = true;
  for await (const c of chunks) {
    let s = dec.decode(c, { stream: true });
    if (first && s.length) { if (s.charCodeAt(0) === 0xfeff) s = s.slice(1); first = false; }
    if (s) yield s;
  }
  const t = dec.decode();
  if (t) yield t;
}

// Normalise any accepted input to an async iterable of Uint8Array.
export function chunkIter(src) {
  if (src instanceof Uint8Array) return (async function* () { for (let p = 0; p < src.length; p += 1 << 20) yield src.subarray(p, Math.min(p + (1 << 20), src.length)); })();
  if (src && typeof src.getReader === 'function') return (async function* () {
    const r = src.getReader();
    try { for (;;) { const { done, value } = await r.read(); if (done) return; yield value; } } finally { r.releaseLock?.(); }
  })();
  if (src && typeof src[Symbol.asyncIterator] === 'function') return src;
  if (src && typeof src.stream === 'function') return chunkIter(src.stream());
  throw new ConvertError(BAD_FILE);
}

// Spell a MIDI note number as a diatonic number + alteration (sharps by default, flats when `flats` is true); returns pitchOf() form.
const SPELL_SHARP = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0]];
const SPELL_FLAT = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
export function spellMidi(midi, flats) {
  const pc = ((midi % 12) + 12) % 12, oct = Math.floor(midi / 12) - 1;
  const [s, a] = (flats ? SPELL_FLAT : SPELL_SHARP)[pc];
  return pitchOf(oct * 7 + s, a);
}
// Line-of-fifths number (0 = C, 1 = G, -1 = F, ...) + MIDI number -> pitch with that spelling.
export function spellFifths(fifths, midi) {
  const idx = (((fifths + 1) % 7) + 7) % 7, step = 'FCGDAEB'[idx], alt = Math.floor((fifths + 1) / 7);
  const si = STEPS.indexOf(step), oct = Math.round((midi - STEP_SEMI[si] - alt) / 12 - 1);
  return pitchOf(oct * 7 + si, alt);
}
