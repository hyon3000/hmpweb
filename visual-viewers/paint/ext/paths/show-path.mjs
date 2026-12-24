// Paint: the path picked in the Paths panel stays on the screen whatever tool is in use, as a thin line (Photoshop), so a
// path made from a selection or drawn with the Pen can be seen while selecting or painting. The Pen and the Direct selection
// tool draw paths themselves, with their anchor points.
import { drawPaths } from '../../paint-tools.mjs?v=0';

const OWN = new Set(['pen', 'direct-select']);
export default {
  id: 'paths.show-path',
  name: 'Show the current path',
  setup(paint) {
    let on = false;
    const hook = () => { // the view is made after the features start: hook in once it is there
      if (on || !paint.app.view?.overlays) return;
      on = true;
      paint.addOverlay((o, v) => {
        if (OWN.has(paint.tool)) return;
        const path = paint.currentPath;
        if (path && paint.paths.includes(path)) drawPaths(o, v, paint.app, { current: path, only: true, anchors: false });
      });
    };
    queueMicrotask(hook);
    for (const ev of ['doc', 'tool', 'history', 'view']) paint.on(ev, hook);
  },
};
