// Whole-score playback for the score panel and the music stand. MIT.
// The score is turned into a MIDI file in blocks (score-midi.mjs, flat memory for any length), handed to the player through
// hmpMidiBridge, and the player position is mapped back to a measure so a cursor can follow along.
import { scoreToMidiBlob, locate } from './score-midi.mjs?v=f970a4e6';
import { settings as pbSettings, loopRange } from './score-playback-ext.mjs?v=2519b7ae';

// getDoc() -> { staves, hdr, count, read(a, b) -> Promise<measure[]>, title }
// onPos(measureIndex | null), onState('playing' | 'paused' | 'stopped'), say(text)
// The app's player stalls on MIDI files that are very long (about 600+ measures of this kind), so the score is played in consecutive
// windows of CHUNK measures; the next window is prepared and started when one ends, so it sounds like one piece.
const CHUNK = 256;
export function createPlayback({ getDoc, onPos = () => {}, onState = () => {}, say = () => {} }) {
  let winTo = 0, gen = 0, ac = null, timer = 0, last = 0, state = 'stopped', seen = false, busy = false, doc = null, idx = null, spd = 1, loopA = null, loopEnd = -1;
  const bridge = () => globalThis.hmpMidiBridge;
  const setState = s => { if (state !== s) { state = s; onState(s); } };
  const halt = () => { clearInterval(timer); timer = 0; ac?.abort(); ac = null; };
  async function tick(my) {
    if (busy || my !== gen) return; busy = true;
    try {
      const p = bridge()?.position?.(); if (!p) return;
      if (p.playing) {
        seen = true; if (state !== 'playing') setState('playing');
        const m = await locate(idx, p.t, { staves: doc.staves, count: doc.count, read: doc.read, speed: spd });
        if (my === gen) { last = m; onPos(m); }
      } else if (seen && state === 'playing') { // end of this window (or somebody else stopped it)
        if (loopA != null && winTo === loopEnd) { const a = loopA; halt(); busy = false; void play(a, true); return; }   // loop range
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
      const ps = pbSettings(), lp = loopRange(ps, n, from), toM = Math.min(n, from + CHUNK, lp ? lp.b + 1 : n); spd = ps.speed / 100;
      const r = await scoreToMidiBlob({ staves: doc.staves, hdr: doc.hdr, count: n, read: raw, from: Math.max(0, Math.min(n - 1, from)), to: toM, opts: { title: doc.title, repeats: true, signal: ac.signal, playback: true, pbChain: chain } });
      if (my !== gen) return false;
      idx = r.index; last = from; winTo = r.full ? n : toM; loopA = lp && !r.full && toM === lp.b + 1 ? lp.a : null; loopEnd = lp ? lp.b + 1 : -1;   // r.full: the score has user repeats / jumps, played in one piece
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
