// Share (checklist 245) and "Save at screen size for a wallpaper" (checklist 240), both in the File menu.
// A browser cannot set the desktop wallpaper, so Paint saves a copy at the screen's pixel size and says how to set it.
import { h } from '../../paint-ui.mjs?v=ff480f9c';

// Pure: the size and placement of a picture on a wallpaper. mode 'fill' covers the screen (crops), 'fit' shows it all (bars).
export function wallpaperPlacement(pw, ph, sw, sh, mode) {
  const k = mode === 'fit' ? Math.min(sw / pw, sh / ph) : Math.max(sw / pw, sh / ph), w = Math.round(pw * k), hh = Math.round(ph * k);
  return { w, h: hh, x: Math.round((sw - w) / 2), y: Math.round((sh - hh) / 2) };
}
export const screenPixels = (scr = globalThis.screen, dpr = globalThis.devicePixelRatio || 1) => ({ w: Math.max(1, Math.round((scr?.width || 1920) * dpr)), h: Math.max(1, Math.round((scr?.height || 1080) * dpr)) });
export const WALLPAPER_HINT = 'To use it: Windows – right-click the saved file and choose "Set as desktop background". Mac – right-click it and choose "Set Desktop Picture". Phone – open it in Photos and choose "Use as wallpaper".';

export default {
  id: 'app.share',
  name: 'Share and wallpaper',
  setup(paint) {
    paint.addStyle(new URL('./app.css?v=53fddc41', import.meta.url));
    paint.addMenuItem({ menu: 'File', label: 'Share…', before: 'Print…', run: () => share() });
    paint.addMenuItem({ menu: 'File', label: 'Save at screen size for a wallpaper…', before: 'Print…', run: () => wallpaper() });

    const whole = () => paint.renderCanvas(undefined, { background: null });
    const toBlob = (cv, type = 'image/png', q) => new Promise(res => cv.toBlob(res, type, q));
    async function share() {
      const name = paint.fileName.replace(/\.[^.]+$/, '') + '.png';
      let blob = null;
      try { const cv = whole(); blob = await toBlob(cv); cv.width = 0; } catch { blob = null; }
      if (!blob) { paint.toast('The picture could not be prepared for sharing.', 'error'); return; }
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        try { await navigator.share({ files: [file], title: name }); } catch (e) { if (e?.name !== 'AbortError') await fallback(blob, name); }
        return;
      }
      await fallback(blob, name);
    }
    async function fallback(blob, name) {
      const r = await paint.dialog('Share', { body: h('div', { class: 'pt-msg' }, h('p', { textContent: "This browser can't open the share sheet for pictures." }), h('p', { class: 'pt-hint', textContent: 'You can copy the picture and paste it into a message, or save it and attach the file.' })), buttons: [['Copy picture', 'copy', { primary: true }], ['Save…', 'save'], ['Cancel', 'cancel']] }).result;
      if (r === 'copy') {
        let ok = false;
        try { if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); ok = true; } } catch { ok = false; }
        paint.toast(ok ? 'The picture is copied. Paste it where you want to share it.' : 'This browser would not copy the picture. Use Save instead.', ok ? undefined : 'error');
      } else if (r === 'save') await paint.files.save(blob, name, 'png');
    }

    async function wallpaper() {
      const scr = screenPixels(), mode = h('select', { 'aria-label': 'Placement' }, [['fill', 'Fill the screen (crop the edges)'], ['fit', 'Fit (all of the picture, bars around)']].map(([v, n]) => h('option', { value: v, textContent: n })));
      const w = h('input', { type: 'number', min: '16', max: '16384', value: String(scr.w), 'aria-label': 'Width' }), hh = h('input', { type: 'number', min: '16', max: '16384', value: String(scr.h), 'aria-label': 'Height' });
      const body = h('div', { class: 'pt-app-grid' }, h('label', { textContent: 'Size (pixels)' }), h('div', { class: 'pt-row' }, w, ' × ', hh), h('label', { textContent: 'Placement' }), mode,
        h('p', { class: 'pt-hint', textContent: `Your screen is ${scr.w} × ${scr.h} pixels. A web page cannot set the wallpaper itself, so Paint saves a copy at that size.` }), h('p', { class: 'pt-hint', textContent: WALLPAPER_HINT }));
      const r = await paint.dialog('Save for a wallpaper', { body, buttons: [['Save', 'ok', { primary: true }], ['Cancel', 'cancel']] }).result;
      if (r !== 'ok') return;
      const sw = Math.min(16384, Math.max(16, Math.round(+w.value) || scr.w)), sh = Math.min(16384, Math.max(16, Math.round(+hh.value) || scr.h));
      if (sw * sh > await paint.files.maxPixels()) { paint.toast('That size is too big for this device. Try a smaller size.', 'error'); return; }
      const src = whole(), p = wallpaperPlacement(src.width, src.height, sw, sh, mode.value);
      const cv = document.createElement('canvas'); cv.width = sw; cv.height = sh;
      const g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, sw, sh); g.imageSmoothingQuality = 'high'; g.drawImage(src, p.x, p.y, p.w, p.h); src.width = 0;
      const enc = await paint.files.encode('jpg', { canvas: cv, quality: 0.95 });
      if (!enc) return;
      const out = await paint.files.save(enc.blob, paint.fileName.replace(/\.[^.]+$/, '') + ` wallpaper ${sw}x${sh}.${enc.ext || 'jpg'}`, enc.ext || 'jpg');
      if (out) paint.toast(`Saved ${out.name}. ` + WALLPAPER_HINT);
    }
  },
};
