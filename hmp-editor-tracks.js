/* Track model for the media editor: pure functions (no DOM). A clip has clip.track = track id.
 * Tracks are listed top to bottom; an upper video track is drawn above the tracks below it. */
(() => {
  'use strict';
  const HEIGHTS = [56, 72, 96];
  let counter = 0;
  const newId = () => 't' + Date.now().toString(36) + (counter++).toString(36);
  const clipKind = (clip, kindOf) => kindOf(clip) === 'audio' ? 'audio' : 'video';
  const makeTrack = (kind, name, h = 56) => ({ id: newId(), kind, name, locked: false, muted: false, solo: false, hidden: false, h });
  function nextName(tracks, kind) {
    const label = kind === 'audio' ? 'Audio ' : 'Video ';
    let n = tracks.filter(t => t.kind === kind).length + 1;
    while (tracks.some(t => t.name === label + n)) n++;
    return label + n;
  }
  const clean = track => ({ id: String(track.id), kind: track.kind === 'audio' ? 'audio' : 'video',
    name: String(track.name || '').slice(0, 40) || 'Track', locked: !!track.locked, muted: !!track.muted,
    solo: !!track.solo, hidden: !!track.hidden, h: HEIGHTS.includes(track.h) ? track.h : 56,
    ...(Number.isFinite(track.gainDb) && track.gainDb !== 0 ? { gainDb: Math.max(-60, Math.min(12, track.gainDb)) } : {}) });
  // Old projects (no tracks): every clip gets a level above every earlier clip it overlaps, so the old
  // "later in the list is drawn on top" order is kept exactly. Level 1 is the lowest track.
  function migrate(clips, kindOf, endOf) {
    const levels = { video: new Map(), audio: new Map() }, done = [];
    for (const clip of clips) {
      const kind = clipKind(clip, kindOf);
      let level = 1;
      for (const other of done) {
        if (clipKind(other, kindOf) !== kind) continue;
        if (other.start < endOf(clip) - 1e-6 && endOf(other) > clip.start + 1e-6) level = Math.max(level, levels[kind].get(other) + 1);
      }
      levels[kind].set(clip, level); done.push(clip);
    }
    const top = kind => Math.max(0, ...levels[kind].values());
    const tracks = [];
    for (let l = Math.max(1, top('video')); l >= 1; l--) tracks.push({ ...makeTrack('video', 'Video ' + l), level: l });
    for (let l = 1; l <= Math.max(1, top('audio')); l++) tracks.push({ ...makeTrack('audio', 'Audio ' + l), level: l });
    for (const clip of clips) {
      const kind = clipKind(clip, kindOf);
      clip.track = tracks.find(t => t.kind === kind && t.level === levels[kind].get(clip)).id;
    }
    return tracks.map(({ level, ...t }) => t);
  }
  // Drawing order, bottom to top: lower tracks first, then list order inside a track.
  function drawOrder(clips, tracks, kindOf) {
    const rank = new Map(tracks.map((t, i) => [t.id, tracks.length - i]));
    return clips.map((clip, i) => ({ clip, i })).filter(({ clip }) => kindOf(clip) !== 'audio')
      .sort((a, b) => (rank.get(a.clip.track) ?? 0) - (rank.get(b.clip.track) ?? 0) || a.i - b.i).map(e => e.clip);
  }
  const soloing = tracks => tracks.some(t => t.solo);
  function audible(clips, tracks) {
    const byId = new Map(tracks.map(t => [t.id, t])), solo = soloing(tracks);
    return clips.filter(clip => { const t = byId.get(clip.track); return !t || (!t.muted && (!solo || t.solo)); });
  }
  const rowTops = tracks => { let y = 0; return tracks.map(t => { const top = y; y += t.h; return top; }); };
  globalThis.HMPEditorTracks = { HEIGHTS, makeTrack, nextName, clean, migrate, drawOrder, audible, soloing, rowTops, clipKind };
})();
