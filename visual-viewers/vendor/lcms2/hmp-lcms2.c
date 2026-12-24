/* HMP's small C surface over Little CMS 2 (MIT, lcms2-2.16), built to WebAssembly by build.sh.
   Used by visual-viewers/paint/ext/colour/cms.mjs (ICC profiles in Paint: convert to sRGB on open, proof colours,
   CMYK export, keep the original profile on save). No file I/O, no printing: errors are reported by return values. */
#include "lcms2.h"
#include <stdlib.h>

#define KEEP __attribute__((used, visibility("default")))

static void quiet(cmsContext id, cmsUInt32Number code, const char *text) { (void)id; (void)code; (void)text; }

KEEP void hmp_init(void) { cmsSetLogErrorHandler(quiet); }
KEEP void *hmp_malloc(cmsUInt32Number n) { return malloc(n); }
KEEP void hmp_free(void *p) { free(p); }

/* ---- profiles ---- */
KEEP cmsHPROFILE hmp_open(const void *mem, cmsUInt32Number len) { return cmsOpenProfileFromMem(mem, len); }
KEEP cmsHPROFILE hmp_srgb(void) { return cmsCreate_sRGBProfile(); }
KEEP cmsHPROFILE hmp_lab(void) { return cmsCreateLab4Profile(NULL); } /* D50 */
/* A gray profile with the sRGB tone curve (D50 PCS, D65 white like sRGB) */
KEEP cmsHPROFILE hmp_gray_srgb(void) {
  cmsFloat64Number p[5] = { 2.4, 1.0 / 1.055, 0.055 / 1.055, 1.0 / 12.92, 0.04045 };
  cmsToneCurve *c = cmsBuildParametricToneCurve(NULL, 4, p);
  cmsCIExyY d65 = { 0.3127, 0.3290, 1.0 };
  cmsHPROFILE h = c ? cmsCreateGrayProfile(&d65, c) : NULL;
  if (c) cmsFreeToneCurve(c);
  return h;
}
/* An RGB matrix/TRC profile: white xy, primaries xy (r, g, b), a parametric curve (type 1..5 params as lcms) */
KEEP cmsHPROFILE hmp_rgb(double wx, double wy, double rx, double ry, double gx, double gy, double bx, double by, int curveType, double g0, double g1, double g2, double g3, double g4) {
  cmsCIExyY w = { wx, wy, 1.0 };
  cmsCIExyYTRIPLE pr = { { rx, ry, 1.0 }, { gx, gy, 1.0 }, { bx, by, 1.0 } };
  cmsFloat64Number p[5] = { g0, g1, g2, g3, g4 };
  cmsToneCurve *c = cmsBuildParametricToneCurve(NULL, curveType, p);
  cmsToneCurve *t[3] = { c, c, c };
  cmsHPROFILE h = c ? cmsCreateRGBProfile(&w, &pr, t) : NULL;
  if (c) cmsFreeToneCurve(c);
  return h;
}
KEEP void hmp_close(cmsHPROFILE p) { if (p) cmsCloseProfile(p); }
KEEP cmsUInt32Number hmp_space(cmsHPROFILE p) { return (cmsUInt32Number)cmsGetColorSpace(p); }
KEEP cmsUInt32Number hmp_pcs(cmsHPROFILE p) { return (cmsUInt32Number)cmsGetPCS(p); }
KEEP cmsUInt32Number hmp_class(cmsHPROFILE p) { return (cmsUInt32Number)cmsGetDeviceClass(p); }
KEEP int hmp_is_matrix_shaper(cmsHPROFILE p) { return cmsIsMatrixShaper(p); }
KEEP int hmp_supports_intent(cmsHPROFILE p, int intent, int dir) { return cmsIsIntentSupported(p, (cmsUInt32Number)intent, (cmsUInt32Number)dir); }
/* Description (ASCII); returns the length written (with the zero) */
KEEP cmsUInt32Number hmp_desc(cmsHPROFILE p, char *buf, cmsUInt32Number n) { return cmsGetProfileInfoASCII(p, cmsInfoDescription, "en", "US", buf, n); }
KEEP int hmp_set_desc(cmsHPROFILE p, const char *text) {
  cmsMLU *m = cmsMLUalloc(NULL, 1); int ok = 0;
  if (m && cmsMLUsetASCII(m, "en", "US", text)) ok = cmsWriteTag(p, cmsSigProfileDescriptionTag, m);
  if (m) cmsMLUfree(m);
  return ok;
}
KEEP void hmp_set_version(cmsHPROFILE p, double v) { cmsSetProfileVersion(p, v); }
/* Serialises a profile: call with buf = NULL to get the size; returns -1 on failure */
KEEP int hmp_save(cmsHPROFILE p, void *buf, cmsUInt32Number n) {
  cmsUInt32Number len = n;
  if (!cmsSaveProfileToMem(p, buf, &len)) return -1;
  return (int)len;
}
/* Media white point of a profile into out[3] (XYZ); 1 when present */
KEEP int hmp_white(cmsHPROFILE p, double *out) {
  cmsCIEXYZ *w = (cmsCIEXYZ *)cmsReadTag(p, cmsSigMediaWhitePointTag);
  if (!w) return 0;
  out[0] = w->X; out[1] = w->Y; out[2] = w->Z; return 1;
}

/* ---- pixel formats (the lcms2 TYPE_* codes) ---- */
KEEP cmsUInt32Number hmp_fmt(int k) {
  switch (k) {
    case 0: return TYPE_RGBA_8;   case 1: return TYPE_RGBA_16;  case 2: return TYPE_RGB_8;    case 3: return TYPE_RGB_16;
    case 4: return TYPE_CMYK_8;   case 5: return TYPE_CMYK_16;  case 6: return TYPE_GRAY_8;   case 7: return TYPE_GRAY_16;
    case 8: return TYPE_GRAYA_8;  case 9: return TYPE_GRAYA_16; case 10: return TYPE_Lab_DBL; case 11: return TYPE_Lab_FLT;
    case 12: return TYPE_RGBA_FLT; case 13: return TYPE_RGB_FLT; case 14: return TYPE_CMYK_FLT; case 15: return TYPE_GRAY_FLT;
    case 16: return TYPE_Lab_8;   case 17: return TYPE_Lab_16;  case 18: return TYPE_CMYKA_8; case 19: return (COLORSPACE_SH(PT_CMYK)|EXTRA_SH(1)|CHANNELS_SH(4)|BYTES_SH(2));
    case 20: return TYPE_XYZ_DBL; case 21: return TYPE_ALab_8;
    default: return 0;
  }
}

/* ---- transforms ---- */
KEEP cmsHTRANSFORM hmp_transform(cmsHPROFILE in, cmsUInt32Number inFmt, cmsHPROFILE out, cmsUInt32Number outFmt, int intent, cmsUInt32Number flags) {
  return cmsCreateTransform(in, inFmt, out, outFmt, (cmsUInt32Number)intent, flags);
}
KEEP cmsHTRANSFORM hmp_proof(cmsHPROFILE in, cmsUInt32Number inFmt, cmsHPROFILE out, cmsUInt32Number outFmt, cmsHPROFILE proof, int intent, int proofIntent, cmsUInt32Number flags) {
  return cmsCreateProofingTransform(in, inFmt, out, outFmt, proof, (cmsUInt32Number)intent, (cmsUInt32Number)proofIntent, flags);
}
KEEP void hmp_alarm(int r, int g, int b) { cmsUInt16Number c[cmsMAXCHANNELS] = { 0 }; c[0] = (cmsUInt16Number)r; c[1] = (cmsUInt16Number)g; c[2] = (cmsUInt16Number)b; cmsSetAlarmCodes(c); }
KEEP void hmp_run(cmsHTRANSFORM t, const void *in, void *out, cmsUInt32Number n) { cmsDoTransform(t, in, out, n); }
KEEP void hmp_free_transform(cmsHTRANSFORM t) { if (t) cmsDeleteTransform(t); }
