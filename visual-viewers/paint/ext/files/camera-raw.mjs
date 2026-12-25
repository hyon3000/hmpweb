// Camera raw import (checklist 219): opens the raw photos of digital cameras.
// - DNG (Adobe Digital Negative, also what phones and the free Adobe DNG Converter write) is developed for real: the raw
//   sensor data is decoded, demosaiced and turned into colours with the file's own colour matrices, white balance and
//   exposure, in a worker with a progress bar and Cancel (raw-dng.mjs, raw-demosaic.mjs, raw-colour.mjs). A small Camera
//   Raw window offers White balance (As shot, Auto, presets), Exposure and a preview first.
// - The other raw formats open the camera's own full-size or large preview stored in the file, with a note saying how to
//   get the full raw data (raw-preview.mjs).
// Files are read in pieces, never whole, so very big raws open too. The heavy parts load on first use (raw-import.mjs).
export const RAW_EXT = ['dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', '3fr', 'erf', 'kdc', 'dcr', 'mrw', 'iiq', 'rwl', 'x3f'];

export default {
  id: 'files.camera-raw',
  name: 'Camera raw import',
  setup(paint) {
    paint.addFormat({
      id: 'files.raw', name: 'Camera raw photo', ext: RAW_EXT,
      open: async file => (await import('./raw-import.mjs?v=4d7b5e77')).openRawFile(paint, file),
    });
  },
};
