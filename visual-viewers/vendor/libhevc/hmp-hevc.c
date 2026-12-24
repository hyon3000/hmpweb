// HMP Web: a small C interface to libhevc's decoder (Ittiam / Android, Apache-2.0) for Paint's HEIC reader
// (visual-viewers/paint/ext/files/avif-codec.mjs). One HEVC still picture at a time (a HEIC photo is one picture or a grid
// of tiles, each a picture). Input: an Annex-B byte stream (start codes) with VPS, SPS, PPS and the picture's slices.
// Output: the YUV planes (8-bit, or 16-bit words for 9 to 16-bit streams), converted to RGB by the page.
// Licence: MIT (HMP Web). libhevc: Apache-2.0.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "ihevc_typedefs.h"
#include "iv.h"
#include "ivd.h"
#include "ihevcd_cxa.h"

#define KEEP __attribute__((used, visibility("default")))

static char lastError[160];
static void setError(const char * what, uint32_t code)
{
    static const char hex[] = "0123456789abcdef";
    size_t n = 0;
    for (const char * s = what; *s && n < sizeof(lastError) - 12; ++s) lastError[n++] = *s;
    lastError[n++] = ' ';
    lastError[n++] = '0';
    lastError[n++] = 'x';
    for (int i = 7; i >= 0; --i) lastError[n++] = hex[(code >> (i * 4)) & 15];
    lastError[n] = 0;
}
KEEP const char * hmp_last_error(void) { return lastError; }
KEEP void * hmp_malloc(uint32_t n) { return malloc(n ? n : 1); }
KEEP void hmp_free(void * p) { free(p); }

static void * alignedAlloc(void * ctx, WORD32 alignment, WORD32 size)
{
    (void)ctx;
    void * p = NULL;
    if (posix_memalign(&p, alignment < (WORD32)sizeof(void *) ? sizeof(void *) : (size_t)alignment, size)) return NULL;
    return p;
}
static void alignedFree(void * ctx, void * p)
{
    (void)ctx;
    free(p);
}

// What hmp_hevc_decode returns (read by the page as 32-bit words; keep the order).
typedef struct HmpFrame
{
    uint32_t width, height;            // luma size after the conformance window
    uint32_t bitDepth;                 // 8, or 9..16 (then the planes hold 16-bit words)
    uint32_t chroma;                   // 0: 4:0:0, 1: 4:2:0, 2: 4:2:2, 3: 4:4:4
    uint8_t * y, * u, * v;             // planes (u and v 0 for 4:0:0)
    uint32_t yStride, uvStride;        // in samples
    uint32_t uvWidth, uvHeight;
    uint32_t vuiPresent;               // the stream has colour information (video_signal_type_present_flag)
    uint32_t fullRange, colourPrimaries, transfer, matrix;
    uint32_t chromaLocPresent, chromaLoc;
} HmpFrame;

typedef struct HmpHevc
{
    iv_obj_t * codec;
    int chroma;
    uint32_t width, height, bitDepth;
    int used;
    uint8_t * bufs[3];
    uint32_t sizes[3];
    HmpFrame frame;
} HmpHevc;

static IV_API_CALL_STATUS_T api(HmpHevc * h, void * ip, void * op) { return ihevcd_cxa_api_function(h->codec, ip, op); }

static void freeBufs(HmpHevc * h)
{
    for (int i = 0; i < 3; ++i) {
        free(h->bufs[i]);
        h->bufs[i] = NULL;
        h->sizes[i] = 0;
    }
}

// chroma: the stream's chroma_format_idc (from the HEIF hvcC box), so the output keeps it.
KEEP HmpHevc * hmp_hevc_open(int chroma)
{
    lastError[0] = 0;
    HmpHevc * h = (HmpHevc *)calloc(1, sizeof(HmpHevc));
    if (!h) return NULL;
    h->chroma = chroma;
    ihevcd_cxa_create_ip_t cip;
    ihevcd_cxa_create_op_t cop;
    memset(&cip, 0, sizeof(cip));
    memset(&cop, 0, sizeof(cop));
    cip.s_ivd_create_ip_t.e_cmd = IVD_CMD_CREATE;
    cip.s_ivd_create_ip_t.u4_share_disp_buf = 0;
    cip.s_ivd_create_ip_t.e_output_format = chroma == 0 ? IV_GRAY : chroma == 2 ? IV_YUV_422P : chroma == 3 ? IV_YUV_444P : IV_YUV_420P;
    cip.s_ivd_create_ip_t.pf_aligned_alloc = alignedAlloc;
    cip.s_ivd_create_ip_t.pf_aligned_free = alignedFree;
    cip.s_ivd_create_ip_t.pv_mem_ctxt = NULL;
    cip.s_ivd_create_ip_t.u4_size = sizeof(ihevcd_cxa_create_ip_t);
    cip.u4_keep_threads_active = 0;
    cip.u4_enable_yuv_formats = 1 | 2 | 4 | 8; // 4:0:0, 4:2:0, 4:2:2, 4:4:4
    cip.u4_enable_hbd = 1;
    cop.s_ivd_create_op_t.u4_size = sizeof(ihevcd_cxa_create_op_t);
    if (ihevcd_cxa_api_function(NULL, &cip, &cop) != IV_SUCCESS) {
        setError("create", cop.s_ivd_create_op_t.u4_error_code);
        free(h);
        return NULL;
    }
    h->codec = (iv_obj_t *)cop.s_ivd_create_op_t.pv_handle;
    h->codec->pv_fxns = (void *)ihevcd_cxa_api_function;
    h->codec->u4_size = sizeof(iv_obj_t);
    return h;
}

KEEP void hmp_hevc_close(HmpHevc * h)
{
    if (!h) return;
    if (h->codec) {
        ivd_delete_ip_t dip;
        ivd_delete_op_t dop;
        memset(&dip, 0, sizeof(dip));
        memset(&dop, 0, sizeof(dop));
        dip.e_cmd = IVD_CMD_DELETE;
        dip.u4_size = sizeof(dip);
        dop.u4_size = sizeof(dop);
        api(h, &dip, &dop);
    }
    freeBufs(h);
    free(h);
}

static int setMode(HmpHevc * h, IVD_VIDEO_DECODE_MODE_T mode)
{
    ivd_ctl_set_config_ip_t ip;
    ivd_ctl_set_config_op_t op;
    memset(&ip, 0, sizeof(ip));
    memset(&op, 0, sizeof(op));
    ip.u4_disp_wd = 0;
    ip.e_frm_skip_mode = IVD_SKIP_NONE;
    ip.e_frm_out_mode = IVD_DISPLAY_FRAME_OUT;
    ip.e_vid_dec_mode = mode;
    ip.e_cmd = IVD_CMD_VIDEO_CTL;
    ip.e_sub_cmd = IVD_CMD_CTL_SETPARAMS;
    ip.u4_size = sizeof(ip);
    op.u4_size = sizeof(op);
    return api(h, &ip, &op) == IV_SUCCESS;
}

static int allocBufs(HmpHevc * h)
{
    freeBufs(h);
    uint32_t px = h->bitDepth > 8 ? 2 : 1, w = h->width, ht = h->height, cw = (w + 1) >> 1, ch = (ht + 1) >> 1;
    uint32_t n = 3;
    h->sizes[0] = w * ht * px;
    if (h->chroma == 0) n = 1;
    else if (h->chroma == 3) h->sizes[1] = h->sizes[2] = w * ht * px;
    else if (h->chroma == 2) h->sizes[1] = h->sizes[2] = cw * ht * px;
    else h->sizes[1] = h->sizes[2] = cw * ch * px;
    for (uint32_t i = 0; i < n; ++i) {
        h->bufs[i] = (uint8_t *)alignedAlloc(NULL, 16, (WORD32)h->sizes[i]);
        if (!h->bufs[i]) return 0;
    }
    return 1;
}

static void readVui(HmpHevc * h, HmpFrame * f)
{
    ihevcd_cxa_ctl_get_vui_params_ip_t ip;
    ihevcd_cxa_ctl_get_vui_params_op_t op;
    memset(&ip, 0, sizeof(ip));
    memset(&op, 0, sizeof(op));
    ip.e_cmd = IVD_CMD_VIDEO_CTL;
    ip.e_sub_cmd = (IVD_CONTROL_API_COMMAND_TYPE_T)IHEVCD_CXA_CMD_CTL_GET_VUI_PARAMS;
    ip.u4_size = sizeof(ip);
    op.u4_size = sizeof(op);
    if (api(h, &ip, &op) != IV_SUCCESS) return;
    f->vuiPresent = op.u1_video_signal_type_present_flag;
    f->fullRange = op.u1_video_full_range_flag;
    if (op.u1_colour_description_present_flag) {
        f->colourPrimaries = op.u1_colour_primaries;
        f->transfer = op.u1_transfer_characteristics;
        f->matrix = op.u1_matrix_coefficients;
    } else {
        f->colourPrimaries = f->transfer = f->matrix = 2; // unspecified
    }
    f->chromaLocPresent = op.u1_chroma_loc_info_present_flag;
    f->chromaLoc = op.u1_chroma_sample_loc_type_top_field;
}

// Decodes one picture. Returns the frame (valid until the next call or hmp_hevc_close), or 0 (hmp_last_error()).
KEEP HmpFrame * hmp_hevc_decode(HmpHevc * h, const uint8_t * data, uint32_t size)
{
    lastError[0] = 0;
    if (!h || !h->codec) return NULL;
    // 0. a clean decoder for each picture (tiles are independent pictures; no flush state carried over)
    if (h->used) {
        ivd_ctl_reset_ip_t rip;
        ivd_ctl_reset_op_t rop;
        memset(&rip, 0, sizeof(rip));
        memset(&rop, 0, sizeof(rop));
        rip.e_cmd = IVD_CMD_VIDEO_CTL;
        rip.e_sub_cmd = IVD_CMD_CTL_RESET;
        rip.u4_size = sizeof(rip);
        rop.u4_size = sizeof(rop);
        api(h, &rip, &rop);
    }
    h->used = 1;
    // 1. headers: the size and bit depth of the picture
    if (!setMode(h, IVD_DECODE_HEADER)) {
        setError("set header mode", 0);
        return NULL;
    }
    uint32_t pos = 0, w = 0, ht = 0, depth = 8;
    for (int calls = 0; pos < size && calls < 64 && !(w && ht); ++calls) {
        ivd_video_decode_ip_t ip;
        ivd_video_decode_op_t op;
        memset(&ip, 0, sizeof(ip));
        memset(&op, 0, sizeof(op));
        ip.e_cmd = IVD_CMD_VIDEO_DECODE;
        ip.pv_stream_buffer = (void *)(data + pos);
        ip.u4_num_Bytes = size - pos;
        ip.u4_size = sizeof(ip);
        op.u4_size = sizeof(op);
        api(h, &ip, &op);
        pos += op.u4_num_bytes_consumed ? op.u4_num_bytes_consumed : 4;
        w = op.u4_pic_wd;
        ht = op.u4_pic_ht;
        if (op.u4_bit_depth) depth = op.u4_bit_depth;
    }
    if (!w || !ht) {
        setError("no picture size in the stream", 0);
        return NULL;
    }
    if (w != h->width || ht != h->height || depth != h->bitDepth || !h->bufs[0]) {
        h->width = w;
        h->height = ht;
        h->bitDepth = depth;
        if (!allocBufs(h)) {
            setError("out of memory", 0);
            return NULL;
        }
    }
    // 2. the picture (the whole stream again: the decoder skips headers it already has)
    if (!setMode(h, IVD_DECODE_FRAME)) {
        setError("set frame mode", 0);
        return NULL;
    }
    int got = 0;
    ivd_video_decode_op_t last;
    memset(&last, 0, sizeof(last));
    pos = 0;
    for (int calls = 0; pos < size && calls < 4096 && !got; ++calls) {
        ivd_video_decode_ip_t ip;
        ivd_video_decode_op_t op;
        memset(&ip, 0, sizeof(ip));
        memset(&op, 0, sizeof(op));
        ip.e_cmd = IVD_CMD_VIDEO_DECODE;
        ip.pv_stream_buffer = (void *)(data + pos);
        ip.u4_num_Bytes = size - pos;
        ip.u4_size = sizeof(ip);
        ip.s_out_buffer.u4_num_bufs = h->chroma == 0 ? 1 : 3;
        for (int i = 0; i < 3; ++i) {
            ip.s_out_buffer.pu1_bufs[i] = h->bufs[i];
            ip.s_out_buffer.u4_min_out_buf_size[i] = h->sizes[i];
        }
        op.u4_size = sizeof(op);
        IV_API_CALL_STATUS_T r = api(h, &ip, &op);
        if (r != IV_SUCCESS && (op.u4_error_code & 0xff) == IVD_RES_CHANGED) {
            setError("the picture size changed in the stream", op.u4_error_code);
            return NULL;
        }
        pos += op.u4_num_bytes_consumed ? op.u4_num_bytes_consumed : 4;
        if (op.u4_output_present) {
            got = 1;
            last = op;
        }
    }
    // 3. flush: a picture the decoder still holds comes out now
    if (!got) {
        ivd_ctl_flush_ip_t fip;
        ivd_ctl_flush_op_t fop;
        memset(&fip, 0, sizeof(fip));
        memset(&fop, 0, sizeof(fop));
        fip.e_cmd = IVD_CMD_VIDEO_CTL;
        fip.e_sub_cmd = IVD_CMD_CTL_FLUSH;
        fip.u4_size = sizeof(fip);
        fop.u4_size = sizeof(fop);
        api(h, &fip, &fop);
        for (int calls = 0; calls < 8 && !got; ++calls) {
            ivd_video_decode_ip_t ip;
            ivd_video_decode_op_t op;
            memset(&ip, 0, sizeof(ip));
            memset(&op, 0, sizeof(op));
            ip.e_cmd = IVD_CMD_VIDEO_DECODE;
            ip.pv_stream_buffer = (void *)data;
            ip.u4_num_Bytes = 0;
            ip.u4_size = sizeof(ip);
            ip.s_out_buffer.u4_num_bufs = h->chroma == 0 ? 1 : 3;
            for (int i = 0; i < 3; ++i) {
                ip.s_out_buffer.pu1_bufs[i] = h->bufs[i];
                ip.s_out_buffer.u4_min_out_buf_size[i] = h->sizes[i];
            }
            op.u4_size = sizeof(op);
            api(h, &ip, &op);
            if (op.u4_output_present) {
                got = 1;
                last = op;
            } else break;
        }
    }
    if (!got) {
        setError("the picture could not be decoded", last.u4_error_code);
        return NULL;
    }
    HmpFrame * f = &h->frame;
    memset(f, 0, sizeof(*f));
    f->width = last.s_disp_frm_buf.u4_y_wd;
    f->height = last.s_disp_frm_buf.u4_y_ht;
    f->bitDepth = h->bitDepth;
    f->chroma = (uint32_t)h->chroma;
    f->y = (uint8_t *)last.s_disp_frm_buf.pv_y_buf;
    f->yStride = last.s_disp_frm_buf.u4_y_strd;
    if (h->chroma) {
        f->u = (uint8_t *)last.s_disp_frm_buf.pv_u_buf;
        f->v = (uint8_t *)last.s_disp_frm_buf.pv_v_buf;
        f->uvStride = last.s_disp_frm_buf.u4_u_strd;
        f->uvWidth = last.s_disp_frm_buf.u4_u_wd;
        f->uvHeight = last.s_disp_frm_buf.u4_u_ht;
    }
    readVui(h, f);
    return f;
}
