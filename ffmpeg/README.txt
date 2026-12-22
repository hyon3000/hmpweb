FFmpeg.wasm core 0.12.10 (single-thread, UMD build) — unmodified files from
the npm package @ffmpeg/core@0.12.10:

  ffmpeg-core.js    sha256 b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21
  ffmpeg-core.wasm  sha256 9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7

HMP loads these only when a file needs the FFmpeg codec fallback.

License: this core is FFmpeg built with GPL components (for example libx264),
so the binary is distributed under the GNU GPL version 2 or later. The
ffmpeg.wasm wrapper code is MIT.

Corresponding source and build scripts:
  https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10
  https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10/build
  https://ffmpeg.org/legal.html

----------------------------------------------------------------------
Extra core (added): FFmpeg 5.1.4 + libdav1d 1.5.1 + libopenmpt 0.7.13 + libgme 0.6.3 + OpenJPEG 2.5.3
(GPL-2.0-or-later). Loaded only when the main core cannot open a file.

  ffmpeg-core-extra.js    sha256 7cecf476bdca2dd38568a03d605ac08562f6ad0d76753dca2bbbfc6fa8ac28c3
  ffmpeg-core-extra.wasm  sha256 d1a115dd68657e5f0a9b5c78938710eec06d8bc3a742c4d970ba480e645f71b2
                          (19,321,014 bytes; served from hmpweb_storage, not in this repository)

Build: ffmpeg/build/build-extra-core.sh (pinned source tarballs with SHA-256, Emscripten 3.1.40).
Tests: ffmpeg/build/test-extra-core.py and test-extra-huge.py (headless Firefox, real app path).
Sources: see THIRD_PARTY_NOTICES.md, section "FFmpeg extra core".
