// Paint: Image > Content-aware scale… (Photoshop's Edit > Content-Aware Scale, Alt+Shift+Ctrl+C). Makes the picture
// narrower or wider, lower or higher, by taking out (or doubling) the paths of pixels people notice least (seam carving),
// so a marked object (the selection or a saved channel), and skin tones when asked, keep their shape while the background
// gives way. The window, its live preview and the engine (seams.mjs, run in seams-worker.mjs) load on first use.
// Command 'transform.cas': without arguments it opens the window; with { width, height (pixels) or widthPercent,
// heightPercent, amount (0..100), protect ('none' | 'selection' | 'channel:<index>'), skin, scope ('image' | 'layer') } it
// makes the change at once (actions, scripts, tests).
export default {
  id: 'transform.cas',
  name: 'Content-aware scale',
  setup(paint) {
    paint.addStyle(new URL('./cas.css?v=58a5c3ff', import.meta.url));
    const go = async args => {
      const m = await import('./cas-dialog.mjs?v=6a71c895');
      return args && typeof args === 'object' ? m.applyCas(paint, args) : m.openCasDialog(paint);
    };
    // the key sits on the menu item: Ctrl+Alt keys go to the menus before Paint's own Shift+Ctrl+C (Copy merged) is looked at
    paint.addMenuItem({ menu: 'Image', label: 'Content-aware scale…', after: 'Resize and skew…', key: 'Alt+Shift+Ctrl+C', run: () => go() });
    paint.addCommand({ id: 'transform.cas', name: 'Content-aware scale', run: (p, args) => go(args) });
  },
};
