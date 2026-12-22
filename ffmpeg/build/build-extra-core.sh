#!/bin/bash
# Reproducible build of the HMP "extra" FFmpeg core (single-thread WebAssembly, decode-focused superset).
#
#   FFmpeg 5.1.4 (same release as the stock 0.12.10 core) with every native decoder/demuxer/parser/bitstream filter/filter, plus
#   libdav1d (AV1 decode), libopenmpt (tracker modules), libgme (game music), libopenjpeg (JPEG 2000).
#   No non-free code (no fdk-aac, no libnpp). GPL-2.0-or-later (configure --enable-gpl).
#
# Usage:   WORK=/some/dir  bash ffmpeg/build/build-extra-core.sh        (needs ~6 GB disk, network for sources)
# Requires: emsdk (emcc, tested 3.1.40, the version ffmpeg.wasm 0.12.10 used; 6.0.12 builds but its WORKERFS fails past 2 GB; set EMSDK=...), python >= 3.10 on PATH as python3 (emscripten),
#           pkg-config, make, cmake, autoconf/automake not needed (release tarballs), pip (meson, ninja via venv).
# Output:  $WORK/out/ffmpeg-core-extra.js, ffmpeg-core-extra.wasm  (+ sha256 printed)
# Resource etiquette: run as  taskset -c 0-15 nice -n 10 bash build-extra-core.sh   (JOBS defaults to 12).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:?set WORK to a scratch directory}"; JOBS="${JOBS:-12}"; EMSDK="${EMSDK:-/home/a/build/emsdk}"
PREFIX="$WORK/prefix"; SRC="$WORK/src"; B="$WORK/build"; OUT="$WORK/out"
mkdir -p "$PREFIX" "$SRC" "$B" "$OUT"
# shellcheck disable=SC1091
source "$EMSDK/emsdk_env.sh" >/dev/null 2>&1
export PKG_CONFIG_LIBDIR="$PREFIX/lib/pkgconfig" PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig"
export EM_PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig"
CF="-O3 -fexceptions -I$PREFIX/include"           # -fexceptions: libopenmpt/libgme are C++
export CFLAGS="$CF" CXXFLAGS="$CF" LDFLAGS="-L$PREFIX/lib -fexceptions"

fetch() { # url sha256 file
  [ -f "$SRC/$3" ] || curl -sSfL -o "$SRC/$3" "$1"
  echo "$2  $SRC/$3" | sha256sum -c - >/dev/null || { echo "checksum mismatch: $3" >&2; exit 1; }
}
fetch https://ffmpeg.org/releases/ffmpeg-5.1.4.tar.xz 54383bb890a1cd62580e9f1eaa8081203196ed53bde9e98fb6b0004423f49063 ffmpeg-5.1.4.tar.xz
fetch https://github.com/ffmpegwasm/ffmpeg.wasm/archive/refs/tags/v0.12.10.tar.gz 3f1c3f94143d11e3bbb322bd8a1a3189965f31162cf7e889fd3b7e21a928d1ea ffmpegwasm-0.12.10.tar.gz
fetch https://code.videolan.org/videolan/dav1d/-/archive/1.5.1/dav1d-1.5.1.tar.gz fa635e2bdb25147b1384007c83e15de44c589582bb3b9a53fc1579cb9d74b695 dav1d-1.5.1.tar.gz
fetch "https://lib.openmpt.org/files/libopenmpt/src/libopenmpt-0.7.13+release.autotools.tar.gz" dcd7cde4f9c498eb496c4556e1c1b81353e2a74747e8270a42565117ea42e1f1 libopenmpt-0.7.13.tar.gz
fetch https://github.com/libgme/game-music-emu/archive/refs/tags/0.6.3.tar.gz 4c5a7614acaea44e5cb1423817d2889deb82674ddbc4e3e1291614304b86fca0 game-music-emu-0.6.3.tar.gz
fetch https://github.com/uclouvain/openjpeg/archive/refs/tags/v2.5.3.tar.gz 368fe0468228e767433c9ebdea82ad9d801a3ad1e4234421f352c8b06e7aa707 openjpeg-2.5.3.tar.gz
unp() { [ -d "$B/$2" ] || { mkdir -p "$B/$2"; tar -xf "$SRC/$1" -C "$B/$2" --strip-components=1; }; }

# --- meson/ninja in a venv (only for dav1d) ---
[ -x "$WORK/venv/bin/meson" ] || { python3 -m venv "$WORK/venv"; "$WORK/venv/bin/pip" install -q meson ninja; }
export PATH="$WORK/venv/bin:$PATH"

# --- libdav1d (BSD-2-Clause) ---
if [ ! -f "$PREFIX/lib/libdav1d.a" ]; then
  unp dav1d-1.5.1.tar.gz dav1d
  # Single-thread core: do not let meson add -pthread (it would turn on wasm atomics/shared memory).
  sed -i "s/thread_dependency = dependency('threads')/thread_dependency = dependency('', required: false)/" "$B/dav1d/meson.build"
  cat > "$B/emscripten.cross" <<CROSS
[binaries]
c = 'emcc'
cpp = 'em++'
ar = 'emar'
ranlib = 'emranlib'
strip = 'emstrip'
pkgconfig = 'pkg-config'
[built-in options]
c_args = ['-O3']
[host_machine]
system = 'emscripten'
cpu_family = 'wasm32'
cpu = 'wasm32'
endian = 'little'
CROSS
  (cd "$B/dav1d" && meson setup bld --cross-file "$B/emscripten.cross" --prefix "$PREFIX" --libdir lib --buildtype release \
     --default-library static -Denable_asm=false -Denable_tools=false -Denable_tests=false -Denable_examples=false -Denable_docs=false \
   && ninja -C bld -j"$JOBS" install)
fi
# --- libopenjpeg (BSD-2-Clause) ---
if [ ! -f "$PREFIX/lib/libopenjp2.a" ]; then
  unp openjpeg-2.5.3.tar.gz openjpeg
  (cd "$B/openjpeg" && emcmake cmake -S . -B bld -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
     -DBUILD_CODEC=OFF -DBUILD_TESTING=OFF -DBUILD_DOC=OFF -DBUILD_PKGCONFIG_FILES=ON -DCMAKE_C_FLAGS="$CF" \
   && cmake --build bld -j"$JOBS" && cmake --install bld)
fi
# --- libgme (LGPL-2.1-or-later) ---
if [ ! -f "$PREFIX/lib/libgme.a" ]; then
  unp game-music-emu-0.6.3.tar.gz gme
  (cd "$B/gme" && emcmake cmake -S . -B bld -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
     -DENABLE_UBSAN=OFF -DCMAKE_C_FLAGS="$CF" -DCMAKE_CXX_FLAGS="$CF" \
   && cmake --build bld -j"$JOBS" && cmake --install bld)
fi
# --- libopenmpt (BSD-3-Clause) ---
if [ ! -f "$PREFIX/lib/libopenmpt.a" ]; then
  unp libopenmpt-0.7.13.tar.gz openmpt
  (cd "$B/openmpt" && emconfigure ./configure --host=wasm32-unknown-emscripten --prefix="$PREFIX" --disable-shared --enable-static \
     --disable-openmpt123 --disable-examples --disable-tests --disable-doxygen-doc --without-zlib --without-mpg123 --without-ogg \
     --without-vorbis --without-vorbisfile --without-portaudio --without-portaudiocpp --without-pulseaudio --without-sdl2 \
     --without-sndfile --without-flac --disable-libmpg123 --disable-libvorbis --disable-libvorbisfile \
   && emmake make -j"$JOBS" && emmake make install)
fi

# --- FFmpeg ---
unp ffmpeg-5.1.4.tar.xz ffmpeg
unp ffmpegwasm-0.12.10.tar.gz ffmpegwasm
FF="$B/ffmpeg"
# fftools: ffmpeg.wasm 0.12.10's browser-adapted copies (MIT wrapper patches on FFmpeg 5.1.x fftools: exit_program -> Module.ret + abort,
# progress callback). Using FFmpeg 5.1.6's own fftools instead broke repeated exec() calls on one core instance (stale static option state).
if [ ! -f "$FF/.patched" ]; then cp "$B/ffmpegwasm/src/fftools/"*.c "$B/ffmpegwasm/src/fftools/"*.h "$FF/fftools/" && python3 "$HERE/patch-fftools.py" "$FF/fftools" && touch "$FF/.patched"; fi
if [ ! -f "$FF/libavcodec/libavcodec.a" ]; then
  (cd "$FF" && emconfigure ./configure \
    --target-os=none --arch=x86_32 --enable-cross-compile --disable-asm --disable-stripping --disable-programs --disable-doc \
    --disable-debug --disable-runtime-cpudetect --disable-autodetect --disable-pthreads --disable-w32threads --disable-os2threads \
    --nm=emnm --ar=emar --ranlib=emranlib --cc=emcc --cxx=em++ --objcc=emcc --dep-cc=emcc \
    --pkg-config=pkg-config --pkg-config-flags=--static \
    --extra-cflags="$CF -sUSE_ZLIB=1 -sUSE_BZIP2=1" --extra-cxxflags="$CF" --extra-ldflags="-fexceptions -sUSE_ZLIB=1 -sUSE_BZIP2=1" --ld=em++ \
    --enable-gpl --enable-zlib --enable-bzlib --enable-libdav1d --enable-libopenjpeg --enable-libopenmpt --enable-libgme \
   && emmake make -j"$JOBS")
fi
cp "$FF/config.h" "$OUT/ffmpeg-config.h"; grep -E "^(FFMPEG_CONFIGURATION|CONFIG_(LIBDAV1D|LIBOPENMPT|LIBGME|LIBOPENJPEG|GPL)_)" "$FF/ffbuild/config.mak" > "$OUT/ffmpeg-config.txt" || true

# --- fftools + final link (compiled separately: ffmpeg.c and ffprobe.c both define main()) ---
mkdir -p "$B/ft"
for f in cmdutils ffmpeg ffmpeg_filter ffmpeg_hw ffmpeg_mux ffmpeg_opt opt_common ffprobe; do
  D=""; [ "$f" = ffmpeg ] && D="-Dmain=ffmpeg"; [ "$f" = ffprobe ] && D="-Dmain=ffprobe -Dshow_help_default=probe_show_help_default"
  emcc -c $D -O3 -sUSE_ZLIB=1 -I"$FF" -I"$FF/fftools" -I"$PREFIX/include" -Wno-deprecated-declarations "$FF/fftools/$f.c" -o "$B/ft/$f.o"
done
em++ "$B/ft"/*.o -L"$PREFIX/lib" -L"$FF"/libavcodec -L"$FF"/libavdevice -L"$FF"/libavfilter -L"$FF"/libavformat -L"$FF"/libavutil \
  -L"$FF"/libpostproc -L"$FF"/libswresample -L"$FF"/libswscale -lavdevice -lavfilter -lavformat -lavcodec -lpostproc -lswresample -lswscale -lavutil \
  $(pkg-config --static --libs dav1d libopenjp2 libopenmpt libgme 2>/dev/null || echo "-ldav1d -lopenjp2 -lopenmpt -lgme") \
  -O3 -fexceptions -sUSE_ZLIB=1 -sUSE_BZIP2=1 -sWASM_BIGINT -sMODULARIZE -sINCOMING_MODULE_JS_API=wasmBinary,locateFile,print,printErr,mainScriptUrlOrBlob,instantiateWasm -sEXPORT_NAME=createFFmpegCore -sENVIRONMENT=web,worker \
  -sINITIAL_MEMORY=64MB -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=2MB \
  -sEXPORTED_FUNCTIONS=_ffmpeg,_ffprobe,_abort,_malloc -sEXPORTED_RUNTIME_METHODS=FS,setValue,getValue,UTF8ToString,lengthBytesUTF8,stringToUTF8 \
  -lworkerfs.js --pre-js "$HERE/bind.js" -o "$OUT/ffmpeg-core-extra.js"
sha256sum "$OUT"/ffmpeg-core-extra.js "$OUT"/ffmpeg-core-extra.wasm; ls -l "$OUT"
