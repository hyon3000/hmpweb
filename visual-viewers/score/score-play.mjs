// Whole-score playback for the score panel and the music stand. MIT.
// The score is turned into a MIDI file in blocks (score-midi.mjs, flat memory for any length), handed to the player through
// hmpMidiBridge, and the player position is mapped back to a measure so a cursor can follow along.
import { scoreToMidiBlob, locate } from './score-midi.mjs?v=219';

// getDoc() -> { staves, hdr, count, read(a, b) -> Promise<measure[]>, title }
// onPos(measureIndex | null), onState('playing' | 'paused' | 'stopped'), say(text)
// The app's player stalls on MIDI files that are very long (about 600+ measures of this kind), so the score is played in consecutive
// windows of CHUNK measures; the next window is prepared and started when one ends, so it sounds like one piece.
const CHUNK = 256;
export function createPlayback({ getDoc, onPos = () => {}, onState = () => {}, say = () => {} }) {
  let winTo = 0, gen = 0, ac = null, timer = 0, last = 0, state = 'stopped', seen = false, busy = false, doc = null, idx = null;
  const bridge = () => globalThis.hmpMidiBridge;
  const setState = s => { if (state !== s) { state = s; onState(s); } };
  const halt = () => { clearInterval(timer); timer = 0; ac?.abort(); ac = null; };
  async function tick(my) {
    if (busy || my !== gen) return; busy = true;
    try {
      const p = bridge()?.position?.(); if (!p) return;
      if (p.playing) {
        seen = true; if (state !== 'playing') setState('playing');
        const m = await locate(idx, p.t, { staves: doc.staves, count: doc.count, read: doc.read });
        if (my === gen) { last = m; onPos(m); }
      } else if (seen && state === 'playing') { // end of this window (or somebody else stopped it)
        if (winTo < doc.count) { const next = winTo; halt(); busy = false; void play(next, true); return; }
        halt(); setState('stopped'); onPos(null);
      }
    } catch { /* a cursor glitch must never stop the music */ } finally { busy = false; }
  }
  async function play(from = 0, chain = false) {
    if (!bridge() || !getDoc()) { say('Playback is not available in this view.'); return false; }
    halt(); const my = ++gen; ac = new AbortController(); seen = false;
    try {
      doc = { ...getDoc() }; const n = doc.count, raw = doc.read; let ck = null, cv = null;
      doc.read = async (x, y) => { const k = x + ':' + y; if (k !== ck) { cv = await raw(x, y); ck = k; } return cv; }; // locate re-reads the same block many times
      if (!chain) say('Playing from measure ' + (from + 1) + '…');
      const r = await scoreToMidiBlob({ staves: doc.staves, hdr: doc.hdr, count: n, read: raw, from: Math.max(0, Math.min(n - 1, from)), to: Math.min(n, from + CHUNK), opts: { title: doc.title, repeats: true, signal: ac.signal } });
      if (my !== gen) return false;
      idx = r.index; last = from; winTo = r.full ? n : Math.min(n, from + CHUNK);   // r.full: the score has user repeats / jumps, played in one piece
      if (r.plan && r.plan.length) say(r.plan[0]);
      const ok = await bridge().playBytes(r.blob, (doc.title || 'score') + '.mid');
      if (my !== gen) return false;
      if (!ok) { say('Playback could not start. Try again.'); setState('stopped'); return false; }
      if (!chain) say('Playing from measure ' + (from + 1) + '.'); setState('playing'); if (r.mtRounded) say('Some quarter-tone notes were rounded because too many play at once.'); timer = setInterval(() => void tick(my), 100); return true;
    } catch (e) { if (my === gen) { console.warn('[score] play', e); say('Playback could not start. Try again.'); setState('stopped'); } return false; }
  }
  return {
    play,
    pause() { if (state !== 'playing') return; ++gen; halt(); bridge()?.pause?.(); setState('paused'); },
    resume() { return play(last); },
    stop() { ++gen; halt(); bridge()?.stop?.(); idx = null; setState('stopped'); onPos(null); },
    toggle(from) { if (state === 'playing') this.pause(); else if (state === 'paused') return this.resume(); else return play(from); },
    get state() { return state; }, get measure() { return last; },
  };
}
