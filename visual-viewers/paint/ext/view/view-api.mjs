// Helpers for the view features that the feature API (ext/index.mjs) does not offer yet; candidates to become API methods.
// They read Paint's main View through paint.app (the read-only escape hatch) and only call the View's own methods:
//   view.rot / view.flipped / view.turned, view.setTurn(deg, flipped)  (turn or mirror the view, paint-view.mjs)
//   view.centerOn(x, y), view.visibleRect()                             (navigator)
//   view.mirrors (a Set of other views that redraw with it)            (Window > New view)
export const viewOf = paint => paint.app?.view || null;
// The picture area element (.pt-canvaswrap) another view is placed in.
export const viewArea = paint => paint.app?.shell?.wrap || null;
// The App, for the few things a view of the picture needs (the pointer plumbing of paint-tools.mjs).
export const appOf = paint => paint.app || null;
// Opens a tab of the Advanced panels (turns Advanced on; on phones the panels slide in), as Adjustments > Histogram does.
export function showPanel(paint, id) {
  const app = paint.app; if (!app) return;
  if (!app.advanced) app.setAdvanced?.(true);
  app.showPanel?.(id);
  app.shell?.root?.classList.add('pt-panels-open');
  app.refreshPanels?.();
}
