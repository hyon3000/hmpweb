// The one rule that finds the layout / master shape a slide placeholder inherits from (shared by the slide drawing and the picture scanner).
// A placeholder is described as { type, idx } (both optional: type defaults to 'obj', idx to '0'); candidates are { type, idx, ref } of the
// placeholder shapes of the layout or master. Same idx AND type wins, else the first of the same type. Returns the candidate's `ref`, or null.
export const phKey = ph => ({ type: ph?.type ?? 'obj', idx: ph?.idx ?? '0' });
export function matchPlaceholder(ph, candidates) {
  if (!ph) return null;
  const want = phKey(ph), list = candidates.map(c => ({ ...phKey(c), ref: c.ref }));
  return (list.find(c => c.idx === want.idx && c.type === want.type) ?? list.find(c => c.type === want.type))?.ref ?? null;
}
