#!/bin/sh
# Builds hevc_dec.wasm for Paint's HEIC photos (visual-viewers/paint/ext/files/avif-codec.mjs): libhevc 1.8.8's decoder
# (Ittiam Systems / Android, Apache-2.0; its plain C functions, as its riscv64 port selects them) + hmp-hevc.c (MIT), compiled
# with Emscripten 6.0.12 as a standalone WebAssembly module (no JavaScript glue, one thread, no exceptions).
# Source:  https://github.com/ittiam-systems/libhevc/archive/refs/tags/v1.8.8.tar.gz
#            (sha256 672a566e10dc6385d6c3ef175c8969af3d736886393e5202192bfa9bc778043d)
# Usage:   HEVC=/path/to/libhevc-1.8.8 [EMCC=emcc] [WORK=/tmp/hmp-hevc-build] sh build.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
: "${HEVC:?set HEVC to the unpacked libhevc-1.8.8 folder}"
EMCC=${EMCC:-emcc}
WORK=${WORK:-/tmp/hmp-hevc-build}
mkdir -p "$WORK"
FLAGS="-O2 -DNDEBUG -DENABLE_MAIN_REXT_PROFILE -DDISABLE_AVX2 -I$HEVC/common/riscv64 -I$HEVC/common -I$HEVC/decoder -Wno-everything"
OBJS=""
for s in ithread ihevc_quant_tables ihevc_inter_pred_filters ihevc_weighted_pred ihevc_padding ihevc_deblk_edge_filter \
  ihevc_deblk_tables ihevc_cabac_tables ihevc_common_tables ihevc_intra_pred_filters ihevc_chroma_intra_pred_filters ihevc_mem_fns \
  ihevc_sao ihevc_trans_tables ihevc_recon ihevc_itrans ihevc_itrans_res ihevc_itrans_recon ihevc_iquant_recon \
  ihevc_iquant_itrans_recon ihevc_itrans_recon_32x32 ihevc_itrans_recon_16x16 ihevc_itrans_recon_8x8 ihevc_chroma_itrans_recon \
  ihevc_chroma_iquant_recon ihevc_chroma_iquant_itrans_recon ihevc_chroma_recon ihevc_chroma_itrans_recon_16x16 \
  ihevc_chroma_itrans_recon_32x32 ihevc_chroma_itrans_recon_8x8 ihevc_buf_mgr ihevc_disp_mgr ihevc_dpb_mgr \
  ihevc_quant_iquant_ssd ihevc_resi_trans ihevc_function_selector_generic ihevc_hbd_chroma_intra_pred_filters \
  ihevc_hbd_chroma_iquant_recon ihevc_hbd_chroma_itrans_recon ihevc_hbd_chroma_itrans_recon_32x32 \
  ihevc_hbd_chroma_itrans_recon_16x16 ihevc_hbd_chroma_itrans_recon_8x8 ihevc_hbd_chroma_recon ihevc_hbd_deblk_edge_filter \
  ihevc_hbd_inter_pred_filters ihevc_hbd_intra_pred_filters ihevc_hbd_iquant_recon ihevc_hbd_itrans_recon \
  ihevc_hbd_itrans_recon_16x16 ihevc_hbd_itrans_recon_32x32 ihevc_hbd_itrans_recon_8x8 ihevc_hbd_padding ihevc_hbd_recon \
  ihevc_hbd_sao ihevc_hbd_weighted_pred; do
  "$EMCC" $FLAGS -c "$HEVC/common/$s.c" -o "$WORK/c_$s.o"; OBJS="$OBJS $WORK/c_$s.o"
done
for s in ihevcd_version ihevcd_api ihevcd_decode ihevcd_nal ihevcd_bitstream ihevcd_parse_headers ihevcd_parse_slice_header \
  ihevcd_parse_slice ihevcd_parse_residual ihevcd_cabac ihevcd_intra_pred_mode_prediction ihevcd_process_slice ihevcd_utils \
  ihevcd_job_queue ihevcd_ref_list ihevcd_get_mv ihevcd_mv_pred ihevcd_mv_merge ihevcd_iquant_itrans_recon_ctb \
  ihevcd_itrans_recon_dc ihevcd_common_tables ihevcd_boundary_strength ihevcd_deblk ihevcd_inter_pred ihevcd_sao \
  ihevcd_fmt_conv ihevcd_function_selector_generic; do
  "$EMCC" $FLAGS -c "$HEVC/decoder/$s.c" -o "$WORK/d_$s.o"; OBJS="$OBJS $WORK/d_$s.o"
done
"$EMCC" $FLAGS -c "$HEVC/decoder/riscv64/ihevcd_function_selector.c" -o "$WORK/d_selector.o"
"$EMCC" $FLAGS -c "$here/hmp-hevc.c" -o "$WORK/hmp-hevc.o"
"$EMCC" $FLAGS -o "$here/hevc_dec.wasm" $OBJS "$WORK/d_selector.o" "$WORK/hmp-hevc.o" --no-entry -sSTANDALONE_WASM=1 -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=16MB -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=1MB -sFILESYSTEM=0 -sERROR_ON_UNDEFINED_SYMBOLS=1 \
  -sEXPORTED_FUNCTIONS=_hmp_malloc,_hmp_free,_hmp_last_error,_hmp_hevc_open,_hmp_hevc_decode,_hmp_hevc_close
ls -l "$here/hevc_dec.wasm"
