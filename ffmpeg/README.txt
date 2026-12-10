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
