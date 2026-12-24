// Paint: one place that calls the layer library's heavy operations by name. Used by the worker (paint-worker.mjs) and,
// when a worker cannot start, by the page itself.
export function dispatch(L, op, args = {}, opts = {}) {
  const o = { ...(args.o || {}), ...opts };
  if (op === 'decompose') return L.decompose(args.img, args.mode, opts);
  if (op === 'compose') return L.compose(args.layers, args.mode, opts);
  if (op === 'decontaminate') return L.decontaminate(args.img, args.mask, o, opts);
  if (op === 'align') { const t = L.align(args.layers, o, opts); return { transforms: t, layers: args.layers.map((l, i) => i === (o.reference | 0) ? l : L.applyAlign(l, t[i], opts)) }; }
  if (['separateColors', 'separateTones', 'separateObjects', 'separateTiles', 'extractSubject', 'colorRange'].includes(op)) return L[op](args.img, o, opts);
  if (['focusStack', 'exposureFusion', 'stackMedian', 'stackMean'].includes(op)) return L[op](args.layers, o, opts);
  throw Object.assign(new Error('This part of Paint is still being added.'), { friendly: true });
}
export const plain = res => Array.isArray(res) ? { layers: Array.from(res), notes: res.notes || [] } : res;
