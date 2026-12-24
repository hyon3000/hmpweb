// HMP Web: a small C interface to libavif for Paint's AVIF worker (visual-viewers/paint/ext/files/avif-codec.mjs).
// Built twice: -DHMP_ENC (libavif + libaom encoder, 8-bit) and -DHMP_DEC (libavif + libaom decoder, 8 to 12 bits).
// Plain exported functions (no embind): the page passes pointers into the module's memory.
// Licence: MIT (HMP Web). libavif: BSD-2-Clause; libaom: BSD-2-Clause and the AOM patent licence 1.0.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "avif/avif.h"

#define KEEP __attribute__((used, visibility("default")))

static char lastError[256];
static void setError(const char * what, avifResult r, const avifDiagnostics * diag)
{
    const char * d = diag && diag->error[0] ? diag->error : "";
    size_t n = 0;
    lastError[0] = 0;
    for (const char * s = what; *s && n < sizeof(lastError) - 1; ++s) lastError[n++] = *s;
    for (const char * s = ": "; *s && n < sizeof(lastError) - 1; ++s) lastError[n++] = *s;
    for (const char * s = avifResultToString(r); *s && n < sizeof(lastError) - 1; ++s) lastError[n++] = *s;
    if (*d) {
        for (const char * s = " ("; *s && n < sizeof(lastError) - 1; ++s) lastError[n++] = *s;
        for (const char * s = d; *s && n < sizeof(lastError) - 2; ++s) lastError[n++] = *s;
        lastError[n++] = ')';
    }
    lastError[n] = 0;
}
KEEP const char * hmp_last_error(void) { return lastError; }
KEEP void * hmp_malloc(uint32_t n) { return malloc(n ? n : 1); }
KEEP void hmp_free(void * p) { free(p); }
KEEP const char * hmp_version(void)
{
    static char v[256];
    avifCodecVersions(v);
    return v;
}

#ifdef HMP_ENC
// Progress of the AV1 encoder (0..1), reported to the page while a picture is encoded.
__attribute__((import_module("env"), import_name("hmp_progress"))) extern void hmp_progress(double v);
static int progressPhase = 0, progressPhases = 1;
static double progressLast = -1, progressInPhase = 0;
// Called by libaom (one line added to av1_encode_tile, see aom-progress.patch) after each row of superblocks.
void hmp_aom_progress(int tileIndex, int tileCount, int rowsDone, int rows)
{
    double f = ((double)tileIndex + (rows > 0 ? (double)rowsDone / rows : 1.0)) / (tileCount > 0 ? tileCount : 1);
    if (f + 0.25 < progressInPhase && progressPhase + 1 < progressPhases) progressPhase++; // the next picture (alpha) started
    progressInPhase = f;
    // colour takes 85% of the time when there is an alpha plane
    double all = progressPhases > 1 ? (progressPhase == 0 ? f * 0.85 : 0.85 + f * 0.15) : f;
    if (all >= progressLast + 0.01 || all >= 1.0) {
        progressLast = all;
        hmp_progress(all > 1.0 ? 1.0 : all);
    }
}

// rgba: width*height*4 bytes (straight alpha, sRGB). quality 0..100, speed 0..10. lossless: exact RGB (4:4:4, identity
// matrix). alpha: keep the alpha channel (else the picture is encoded opaque). yuv444: no chroma subsampling.
// Returns the AVIF file (free it with hmp_free) and its size in *outSize, or 0 (hmp_last_error() says why).
KEEP uint8_t * hmp_avif_encode(const uint8_t * rgba, int width, int height, int quality, int qualityAlpha, int speed,
                               int lossless, int alpha, int yuv444, const uint8_t * icc, uint32_t iccSize, uint32_t * outSize)
{
    *outSize = 0;
    lastError[0] = 0;
    progressPhase = 0;
    progressPhases = alpha ? 2 : 1;
    progressLast = -1;
    progressInPhase = 0;
    uint8_t * result = NULL;
    avifImage * image = avifImageCreate((uint32_t)width, (uint32_t)height, 8, (lossless || yuv444) ? AVIF_PIXEL_FORMAT_YUV444 : AVIF_PIXEL_FORMAT_YUV420);
    avifEncoder * encoder = NULL;
    avifRWData output = AVIF_DATA_EMPTY;
    avifResult r;
    if (!image) {
        setError("out of memory", AVIF_RESULT_OUT_OF_MEMORY, NULL);
        return NULL;
    }
    image->colorPrimaries = AVIF_COLOR_PRIMARIES_BT709;
    image->transferCharacteristics = AVIF_TRANSFER_CHARACTERISTICS_SRGB;
    image->matrixCoefficients = lossless ? AVIF_MATRIX_COEFFICIENTS_IDENTITY : AVIF_MATRIX_COEFFICIENTS_BT601;
    image->yuvRange = AVIF_RANGE_FULL;
    if (icc && iccSize) {
        r = avifImageSetProfileICC(image, icc, iccSize);
        if (r != AVIF_RESULT_OK) {
            setError("colour profile", r, NULL);
            goto done;
        }
    }
    avifRGBImage rgb;
    avifRGBImageSetDefaults(&rgb, image);
    rgb.format = AVIF_RGB_FORMAT_RGBA;
    rgb.depth = 8;
    rgb.ignoreAlpha = alpha ? AVIF_FALSE : AVIF_TRUE;
    rgb.pixels = (uint8_t *)rgba;
    rgb.rowBytes = (uint32_t)width * 4;
    rgb.chromaDownsampling = AVIF_CHROMA_DOWNSAMPLING_AVERAGE;
    r = avifImageRGBToYUV(image, &rgb);
    if (r != AVIF_RESULT_OK) {
        setError("colour conversion", r, NULL);
        goto done;
    }
    encoder = avifEncoderCreate();
    if (!encoder) {
        setError("out of memory", AVIF_RESULT_OUT_OF_MEMORY, NULL);
        goto done;
    }
    encoder->maxThreads = 1;
    encoder->speed = speed < 0 ? 0 : speed > 10 ? 10 : speed;
    encoder->quality = lossless ? AVIF_QUALITY_LOSSLESS : (quality < 0 ? 0 : quality > 100 ? 100 : quality);
    encoder->qualityAlpha = lossless ? AVIF_QUALITY_LOSSLESS : (qualityAlpha < 0 ? 0 : qualityAlpha > 100 ? 100 : qualityAlpha);
    r = avifEncoderAddImage(encoder, image, 1, AVIF_ADD_IMAGE_FLAG_SINGLE);
    if (r != AVIF_RESULT_OK) {
        setError("encoding", r, &encoder->diag);
        goto done;
    }
    r = avifEncoderFinish(encoder, &output);
    if (r != AVIF_RESULT_OK) {
        setError("writing", r, &encoder->diag);
        goto done;
    }
    result = (uint8_t *)malloc(output.size);
    if (!result) {
        setError("out of memory", AVIF_RESULT_OUT_OF_MEMORY, NULL);
        goto done;
    }
    memcpy(result, output.data, output.size);
    *outSize = (uint32_t)output.size;
done:
    avifRWDataFree(&output);
    if (encoder) avifEncoderDestroy(encoder);
    avifImageDestroy(image);
    return result;
}
#endif

#ifdef HMP_DEC
// The decoded picture: what hmp_avif_decode returns (read by the page as 32-bit words; keep the order).
typedef struct HmpPicture
{
    uint32_t width, height;  // of the decoded picture, before clap / irot / imir
    uint32_t depth;          // 8: pixels are 8-bit RGBA; 16: 16-bit RGBA (values 0..65535)
    uint32_t hasAlpha;       // the file has an alpha plane
    uint8_t * pixels;        // RGBA, straight alpha
    uint32_t pixelsSize;
    uint8_t * icc;           // ICC profile or 0
    uint32_t iccSize;
    uint32_t transformFlags; // 1 pasp, 2 clap, 4 irot, 8 imir (as libavif)
    uint32_t irotAngle;      // anti-clockwise, in quarter turns
    uint32_t imirAxis;       // 0: top and bottom exchanged; 1: left and right exchanged
    uint32_t clapValid;      // the crop below is valid
    uint32_t cropX, cropY, cropW, cropH;
    uint32_t colorPrimaries, transferCharacteristics, matrixCoefficients, yuvRange;
    uint32_t imageCount;     // > 1 for an animation (the first frame is returned)
    uint32_t sourceDepth;    // bit depth in the file (8, 10, 12)
    uint32_t yuvFormat;      // libavif's avifPixelFormat
} HmpPicture;

KEEP void hmp_picture_free(HmpPicture * p)
{
    if (!p) return;
    free(p->pixels);
    free(p->icc);
    free(p);
}

// data: the AVIF file. Returns a picture (free it with hmp_picture_free), or 0 (hmp_last_error() says why).
KEEP HmpPicture * hmp_avif_decode(const uint8_t * data, uint32_t size)
{
    lastError[0] = 0;
    HmpPicture * out = NULL;
    avifRGBImage rgb;
    memset(&rgb, 0, sizeof(rgb));
    avifDecoder * decoder = avifDecoderCreate();
    if (!decoder) {
        setError("out of memory", AVIF_RESULT_OUT_OF_MEMORY, NULL);
        return NULL;
    }
    decoder->maxThreads = 1;
    decoder->strictFlags = AVIF_STRICT_DISABLED; // as lenient as browsers
    decoder->ignoreXMP = AVIF_TRUE;
    decoder->ignoreExif = AVIF_TRUE;
    avifResult r = avifDecoderSetIOMemory(decoder, data, size);
    if (r == AVIF_RESULT_OK) r = avifDecoderParse(decoder);
    if (r != AVIF_RESULT_OK) {
        setError("reading", r, &decoder->diag);
        goto done;
    }
    r = avifDecoderNextImage(decoder);
    if (r != AVIF_RESULT_OK) {
        setError("decoding", r, &decoder->diag);
        goto done;
    }
    const avifImage * im = decoder->image;
    avifRGBImageSetDefaults(&rgb, im);
    rgb.format = AVIF_RGB_FORMAT_RGBA;
    rgb.depth = im->depth > 8 ? 16 : 8;
    rgb.alphaPremultiplied = AVIF_FALSE; // libavif takes premultiplied files back to straight alpha
    rgb.chromaUpsampling = AVIF_CHROMA_UPSAMPLING_BEST_QUALITY;
    r = avifRGBImageAllocatePixels(&rgb);
    if (r == AVIF_RESULT_OK) r = avifImageYUVToRGB(im, &rgb);
    if (r != AVIF_RESULT_OK) {
        setError("colour conversion", r, &decoder->diag);
        goto done;
    }
    out = (HmpPicture *)calloc(1, sizeof(HmpPicture));
    if (!out) {
        setError("out of memory", AVIF_RESULT_OUT_OF_MEMORY, NULL);
        goto done;
    }
    out->width = im->width;
    out->height = im->height;
    out->depth = rgb.depth;
    out->hasAlpha = im->alphaPlane != NULL;
    out->pixelsSize = rgb.rowBytes * rgb.height;
    out->pixels = rgb.pixels; // handed over
    rgb.pixels = NULL;
    if (im->icc.size) {
        out->icc = (uint8_t *)malloc(im->icc.size);
        if (out->icc) {
            memcpy(out->icc, im->icc.data, im->icc.size);
            out->iccSize = (uint32_t)im->icc.size;
        }
    }
    out->transformFlags = im->transformFlags;
    out->irotAngle = im->irot.angle;
    out->imirAxis = im->imir.axis;
    if (im->transformFlags & AVIF_TRANSFORM_CLAP) {
        avifCropRect rect;
        avifDiagnostics diag;
        avifDiagnosticsClearError(&diag);
        if (avifCropRectFromCleanApertureBox(&rect, &im->clap, im->width, im->height, &diag)) {
            out->clapValid = 1;
            out->cropX = rect.x;
            out->cropY = rect.y;
            out->cropW = rect.width;
            out->cropH = rect.height;
        }
    }
    out->colorPrimaries = im->colorPrimaries;
    out->transferCharacteristics = im->transferCharacteristics;
    out->matrixCoefficients = im->matrixCoefficients;
    out->yuvRange = im->yuvRange;
    out->imageCount = (uint32_t)(decoder->imageCount > 0 ? decoder->imageCount : 1);
    out->sourceDepth = im->depth;
    out->yuvFormat = im->yuvFormat;
done:
    avifRGBImageFreePixels(&rgb);
    avifDecoderDestroy(decoder);
    return out;
}
#endif
