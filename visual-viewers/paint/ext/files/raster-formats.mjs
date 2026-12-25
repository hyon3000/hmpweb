// Paint: PNG, JPEG, WebP, TIFF, Photoshop and GIF files with their colour profile, metadata (EXIF, XMP) and 16 bits.
// Opening converts the file's colours to sRGB and keeps what the file was (raster-open.mjs); saving writes sRGB or the
// original profile, the metadata without the location unless asked, PNG at 16 bits, in gray or with a palette, and TIFF
// in RGB, gray or CMYK at 8 or 16 bits, and a CMYK Photoshop file in CMYK colour mode (raster-save.mjs). These take the
// place of Paint's own PNG / JPEG / WebP / TIFF / PSD / GIF types (docs/paint-extensions.md, addFormat);
// anything they can't do goes to Paint's own readers and writers. The code loads only when such a file is opened or saved.
let askNext = false; // File > Save as… shows the options window again for a picture saved before

export default {
  id: 'files.raster-formats',
  name: 'Colour profiles, metadata and 16 bits in PNG, JPEG, WebP, TIFF, PSD and GIF',
  setup(paint) {
    const open = kind => (file, p) => import('./raster-open.mjs?v=b780ee9b').then(m => m.openRaster(p, file, kind));
    const save = kind => (p, o) => import('./raster-save.mjs?v=2e8113b2').then(m => { const askNow = askNext; askNext = false; return m.saveRaster(p, o || {}, kind, { askNow }); });
    paint.addFormat({ id: 'files.png', name: 'PNG picture', ext: ['png'], mime: 'image/png', open: open('png'), save: save('png') });
    paint.addFormat({ id: 'files.jpg', name: 'JPEG picture', ext: ['jpg', 'jpeg', 'jpe', 'jfif'], mime: 'image/jpeg', quality: true, open: open('jpeg'), save: save('jpg') });
    paint.addFormat({ id: 'files.webp', name: 'WebP picture', ext: ['webp'], mime: 'image/webp', quality: true, open: open('webp'), save: save('webp') });
    paint.addFormat({ id: 'files.tif', name: 'TIFF picture', ext: ['tif', 'tiff'], mime: 'image/tiff', open: open('tiff'), save: save('tif') });
    paint.addFormat({ id: 'files.psd', name: 'Photoshop file (keeps layers)', ext: ['psd', 'psb'], mime: 'image/vnd.adobe.photoshop', layered: true, open: open('psd'), save: save('psd') });
    paint.addFormat({ id: 'files.gif', name: 'GIF picture', ext: ['gif'], mime: 'image/gif', save: save('gif') });
    paint.on('command', c => { if (/^save as/i.test(c?.label || '')) askNext = true; });
  },
};
