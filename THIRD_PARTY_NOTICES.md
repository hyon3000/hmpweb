# Third-party notices and redistribution notes

The root [license](license) retains the original HMP Beer-Ware license for HMP-owned code. It does not relicense third-party libraries, model weights, sound samples or other third-party assets. Keep the original copyright and license notices when redistributing HMP Web.

## ONNX Runtime Web — 1.23.2

Copyright (c) Microsoft Corporation.

License: MIT. See the [upstream MIT license](https://github.com/microsoft/onnxruntime/blob/v1.23.2/LICENSE). HMP embeds ONNX Runtime Web JavaScript and WASM artifacts to allow local operation and uses the WebGPU and WASM execution providers.

- [Upstream source and license](https://github.com/microsoft/onnxruntime/tree/v1.23.2)
- [Upstream third-party notices](https://github.com/microsoft/onnxruntime/blob/v1.23.2/ThirdPartyNotices.txt)

**Before redistribution:** obtain and retain the complete version-specific upstream third-party notices. They were not present in the supplied npm archive and could not be retrieved during this documentation pass. The MIT license alone is not a substitute for those notices.

## Dettato / Dettato ONNX

Original author: Nathan Mills / KobiMusic (Copyright 2026 KobiMusic). ONNX conversion: fpp-ableton. HMP uses the `transcriber-taps.onnx`, `grouper.onnx` and `drums.onnx` exports, with its own browser-side loading, inference orchestration and MIDI generation. The evidence-repair stage is not included. `transcriber-taps-gpu.onnx` is a modified version of `transcriber-taps.onnx` made by HMP: the GRU layers are unrolled into elementary operators and the first convolution's input is zero-padded from 9 to 12 channels, so the model runs entirely on WebGPU; weights and outputs are unchanged. This is an independent integration, not an official Dettato release.

License: Apache License, Version 2.0 ([full license text](https://www.apache.org/licenses/LICENSE-2.0)).

- [Dettato source](https://github.com/kobimusic/dettato) / [LICENSE](https://github.com/kobimusic/dettato/blob/main/LICENSE) / [NOTICE](https://github.com/kobimusic/dettato/blob/main/NOTICE)
- [Dettato ONNX model repository](https://huggingface.co/fpp-ableton/dettato-onnx) / [LICENSE](https://huggingface.co/fpp-ableton/dettato-onnx/blob/main/LICENSE) / [NOTICE](https://huggingface.co/fpp-ableton/dettato-onnx/blob/main/NOTICE)
- Original models: [transcriber](https://huggingface.co/kobimusic/dettato), [drums](https://huggingface.co/kobimusic/dettato-drums), [grouper](https://huggingface.co/kobimusic/dettato-grouper).

**Before redistribution:** retain the exact upstream NOTICE files accompanying the model weights, including conversion-specific attribution and change notices. The upstream ONNX NOTICE could not be retrieved in this documentation pass; this summary does not replace it. The model weights are not included in this documentation package.

## js-yaml — 4.1.0

The optional singing workflow loads js-yaml from jsDelivr. Copyright (C) 2011–2015 by Vitaly Puzrin. License: MIT. See the [upstream license](https://github.com/nodeca/js-yaml/blob/4.1.0/LICENSE). If bundling this library in a future release, include its complete license with the bundle.

## CHiAKi DiffSinger voicebank — v1.8 (bundled companion assets)

Vocal: CHiAKi (DiffSinger), voice by Suzukaze Chiaki. Character design: Suzukaze Chiaki, ArmeCyan. Illustration: shONe.

HMP ships the parts of the official CHiAKi v1.8 `Chiaki.zip` it needs for singing (`assets/chiaki/parts/`). The files are unmodified: each part is a slice of the compressed ZIP entry, and HMP checks the SHA-256 of every part and every rebuilt file. They are downloaded only when singing is actually used. The voicebank is distributed embedded in HMP as the CHiAKi terms permit for apps; it is not offered on its own. To get the voicebank by itself, use the [official download](https://huggingface.co/chiakic/chiaki-diffsinger).

- Terms: [assets/chiaki/legal/terms.txt](assets/chiaki/legal/terms.txt) (copied from the voicebank) and [chiaki.ch](https://chiaki.ch/character/chiaki#chiaki-terms). Extracting the weights for training, fine-tuning, merging or porting into other models is not permitted.
- The bundled vocoder `chiaki_vocoder 2026.12.1` is licensed separately under Apache-2.0.
- Source archive: `Chiaki.zip` v1.8, SHA-256 `ff2579d02554d253ee95b4e53d16a0918d82afeed23ad35b7a0ea904c8b9c89e`.

## FFmpeg.wasm core — 0.12.10 (codec fallback)

`ffmpeg/ffmpeg-core.js` and `ffmpeg/ffmpeg-core.wasm` are the unmodified single-thread build from npm `@ffmpeg/core@0.12.10`. They are loaded from HMP's own folder only when a file needs the codec fallback; no CDN is contacted. The core is FFmpeg built with GPL components such as libx264, so it is distributed under the GNU GPL v2 or later. The ffmpeg.wasm wrapper is MIT. Corresponding source and build scripts: [ffmpegwasm/ffmpeg.wasm v0.12.10](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10). See [ffmpeg/README.txt](ffmpeg/README.txt) and [FFmpeg legal](https://ffmpeg.org/legal.html).

## Embedded General MIDI SoundFont — `gm.sf2`

The player includes an SF2 bank inherited from the original HMP. Its inspected metadata identifies the bank as `gm`, created using `Virtual Sampler`, with an `E-mu 10K1` target engine. No author or copyright field was found in the inspected INFO chunk. This metadata is not proof of ownership or a redistribution license.

**Unresolved:** the original sample provenance and redistribution permission have not been established. Beer-Ware does not establish rights to these samples. Confirm those rights with the owner or replace the embedded bank with a verified redistributable SoundFont before distributing the HTML publicly. If replaced, include the replacement bank's full license and required attribution.

## Lyrics transcription (optional) — bundled in `assets/lyrics/`, model downloaded on demand

Used only when the user ticks "Transcribe lyrics (vocals)" in the Audio → MIDI transcription dialog. Speech recognition runs entirely in the browser (CPU / WebAssembly, in a Web Worker that is terminated afterwards); the audio never leaves the computer. Only the model weights are downloaded, once, from Hugging Face and then kept by the browser (Cache API, `transformers-cache`).

- **Transformers.js** (`@huggingface/transformers` 4.3.2) — Apache-2.0, © Hugging Face. `assets/lyrics/transformers.min.js` is the unmodified `dist/transformers.min.js` of that release (it contains a bundled copy of onnxruntime-web, MIT). Full license text: `assets/lyrics/LICENSE-transformers.js.txt`. [Source](https://github.com/huggingface/transformers.js/tree/4.3.2) / [LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE).
- **ONNX Runtime Web** `1.31.0-dev.20260914-8d85527a0` — MIT, © Microsoft Corporation. `assets/lyrics/ort-wasm-simd-threaded.asyncify.mjs` and `.wasm` (26.9 MB) are the unmodified files from that npm package; this is exactly the version Transformers.js 4.3.2 is built against and is a **second** ONNX Runtime next to the 1.23.2 one in `ort/` (the two are not interchangeable). License text: `assets/lyrics/LICENSE-onnxruntime-web.txt`. [Upstream LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) / [third-party notices](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt). The same caveat as for 1.23.2 applies: retain the exact version-specific upstream third-party notices when redistributing.
- **Whisper large-v3-turbo** — MIT, © 2022 OpenAI. The weights are **not** stored in this repository or on the HMP site. They are fetched at run time by the user's browser from [onnx-community/whisper-large-v3-turbo](https://huggingface.co/onnx-community/whisper-large-v3-turbo) (ONNX export, 4-bit `q4` quantisation: about 760 MB) and are an ONNX/quantised conversion of [openai/whisper-large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo); the onnx-community model card states no separate license of its own. Original code and model: [openai/whisper](https://github.com/openai/whisper) / [LICENSE](https://github.com/openai/whisper/blob/main/LICENSE). Reference copy of the MIT text: `assets/lyrics/LICENSE-whisper.txt`.
- `assets/lyrics/lyrics-client.js` and `lyrics-worker.js` are HMP code (voice-activity detection, language detection, line timing and hallucination filtering around the model); see the root [license](license).

Release checklist addition: keep the `assets/lyrics/` license files with the release; if the model host or revision is changed, update the link above.

## Release checklist

- Keep the root HMP LICENSE and the applicable third-party license texts with the release.
- Include the exact ONNX Runtime third-party notices and the original Dettato / ONNX export NOTICE files.
- Resolve the embedded SoundFont's redistribution rights; do not assume the project's code license covers it.
- Keep documentation consistent with the version actually deployed.

This file documents known components identified in HMP Web v82. It is not a certification that every embedded dependency or asset has been fully audited.

## HT-Demucs (MR making / vocal removal) — bundled in `assets/demucs/`

- Model: [facebookresearch/demucs](https://github.com/facebookresearch/demucs) `htdemucs`, MIT, © Meta Platforms, Inc. and affiliates.
- ONNX export: [monteslu/htdemucs-web-onnx](https://huggingface.co/monteslu/htdemucs-web-onnx), MIT (21 unmodified pieces + manifest).
- Pre/post-processing adapted from [timcsy/demucs-web](https://github.com/timcsy/demucs-web), MIT.
- Full license text: `assets/demucs/LICENSE.txt`.
