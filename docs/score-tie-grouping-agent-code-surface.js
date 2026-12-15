/*
 * External-agent code surface for HMP dev2 score tie grouping.
 *
 * This is an adaptation template, not a drop-in replacement. The agent must
 * wire it into score-pages/workerSources and preserve the existing note data.
 */

export function isTieBoundary(at, beat, length) {
  return at % beat === 0 || at === length;
}

export function canTie(left, right, {
  beat,
  length,
  percussion = false,
  minimumLen = 8
} = {}) {
  if (!left || !right || percussion) return false;
  if (left.k < 0 || right.k < 0 || left.k !== right.k) return false;
  if (left.at + left.len !== right.at) return false;
  if (!left.tieOut || !right.tieIn) return false;
  if (left.reattack || right.reattack ||
      left.attackAfterStart || right.attackAfterStart) return false;
  return left.len >= Math.max(minimumLen, beat / 2) ||
    isTieBoundary(right.at, beat, length);
}

export function filterTieFlags(segments, options = {}) {
  const out = segments.map(s => ({ ...s, tieIn: false, tieOut: false }));
  const byPitch = new Map();
  for (const s of out) {
    if (s.k < 0) continue;
    let a = byPitch.get(s.k);
    if (!a) byPitch.set(s.k, a = []);
    a.push(s);
  }
  for (const a of byPitch.values()) {
    a.sort((x, y) => x.at - y.at);
    for (let i = 0; i + 1 < a.length; i++) {
      const left = a[i], right = a[i + 1];
      if (canTie(left, right, options)) {
        left.tieOut = true;
        right.tieIn = true;
      }
    }
  }
  return out;
}

export function percussionRestRuns(used, beat) {
  const out = [];
  for (let i = 0; i < used.length;) {
    if (used[i]) { i++; continue; }
    let j = i + 1;
    while (j < used.length && !used[j]) j++;
    let at = i;
    while (j - at >= beat) {
      out.push({ at, len: beat, k: -1 });
      at += beat;
    }
    if (at < j) out.push({ at, len: j - at, k: -1 });
    i = j;
  }
  return out;
}
