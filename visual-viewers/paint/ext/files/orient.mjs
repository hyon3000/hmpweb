// Paint: a picture turned upright by its EXIF / TIFF orientation o (1 = as it is), with Paint's own lossless turns and flips
// (paint-geom.mjs). Used when photos, raw files and TIFFs are opened. Pure module (no DOM).
import { rotate90, flipH, flipV } from '../../paint-geom.mjs?v=30277c2e';

export function orient(img, o) {
  switch (o) {
    case 2: return flipH(img);
    case 3: return rotate90(img, 2);
    case 4: return flipV(img);
    case 5: return flipH(rotate90(img, 1));
    case 6: return rotate90(img, 1);
    case 7: return flipV(rotate90(img, 1));
    case 8: return rotate90(img, 3);
    default: return img;
  }
}
