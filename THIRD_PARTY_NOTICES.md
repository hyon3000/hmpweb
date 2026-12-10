# Third-party notices and redistribution notes

The root [license](license) retains the original HMP Beer-Ware license for HMP-owned code. It does not relicense third-party libraries, model weights, sound samples or other third-party assets. Keep the original copyright and license notices when redistributing HMP Web.

## ONNX Runtime Web — 1.23.2

Copyright (c) Microsoft Corporation.

License: MIT. See the [upstream MIT license](https://github.com/microsoft/onnxruntime/blob/v1.23.2/LICENSE). HMP embeds ONNX Runtime Web JavaScript and WASM artifacts to allow local operation and uses the WebGPU and WASM execution providers.

- [Upstream source and license](https://github.com/microsoft/onnxruntime/tree/v1.23.2)
- [Upstream third-party notices](https://github.com/microsoft/onnxruntime/blob/v1.23.2/ThirdPartyNotices.txt)

**Before redistribution:** obtain and retain the complete version-specific upstream third-party notices. They were not present in the supplied npm archive and could not be retrieved during this documentation pass. The MIT license alone is not a substitute for those notices.

## Dettato / Dettato ONNX

Original author: Nathan Mills / KobiMusic (Copyright 2026 KobiMusic). ONNX conversion: fpp-ableton. HMP uses the `transcriber-taps.onnx`, `grouper.onnx` and `drums.onnx` exports, with its own browser-side loading, inference orchestration and MIDI generation. The evidence-repair stage is not included. This is an independent integration, not an official Dettato release.

License: Apache License, Version 2.0 ([full license text](https://www.apache.org/licenses/LICENSE-2.0)).

- [Dettato source](https://github.com/kobimusic/dettato) / [LICENSE](https://github.com/kobimusic/dettato/blob/main/LICENSE) / [NOTICE](https://github.com/kobimusic/dettato/blob/main/NOTICE)
- [Dettato ONNX model repository](https://huggingface.co/fpp-ableton/dettato-onnx) / [LICENSE](https://huggingface.co/fpp-ableton/dettato-onnx/blob/main/LICENSE) / [NOTICE](https://huggingface.co/fpp-ableton/dettato-onnx/blob/main/NOTICE)
- Original models: [transcriber](https://huggingface.co/kobimusic/dettato), [drums](https://huggingface.co/kobimusic/dettato-drums), [grouper](https://huggingface.co/kobimusic/dettato-grouper).

**Before redistribution:** retain the exact upstream NOTICE files accompanying the model weights, including conversion-specific attribution and change notices. The upstream ONNX NOTICE could not be retrieved in this documentation pass; this summary does not replace it. The model weights are not included in this documentation package.

## js-yaml — 4.1.0

The optional singing workflow loads js-yaml from jsDelivr. Copyright (C) 2011–2015 by Vitaly Puzrin. License: MIT. See the [upstream license](https://github.com/nodeca/js-yaml/blob/4.1.0/LICENSE). If bundling this library in a future release, include its complete license with the bundle.

## DiffSinger / CHiAKi (optional, user-provided)

HMP can import a compatible extracted voicebank. CHiAKi (voice by Suzukaze Chiaki) is referenced as an experimental example. Model weights and voicebank files are not included by HMP's import feature. Their use and redistribution are governed by the relevant voicebank-specific terms. See the [CHiAKi voicebank repository](https://huggingface.co/chiakic/chiaki-diffsinger) for its terms.

## Embedded General MIDI SoundFont — `gm.sf2`

The player includes an SF2 bank inherited from the original HMP. Its inspected metadata identifies the bank as `gm`, created using `Virtual Sampler`, with an `E-mu 10K1` target engine. No author or copyright field was found in the inspected INFO chunk. This metadata is not proof of ownership or a redistribution license.

**Unresolved:** the original sample provenance and redistribution permission have not been established. Beer-Ware does not establish rights to these samples. Confirm those rights with the owner or replace the embedded bank with a verified redistributable SoundFont before distributing the HTML publicly. If replaced, include the replacement bank's full license and required attribution.

## Release checklist

- Keep the root HMP LICENSE and the applicable third-party license texts with the release.
- Include the exact ONNX Runtime third-party notices and the original Dettato / ONNX export NOTICE files.
- Resolve the embedded SoundFont's redistribution rights; do not assume the project's code license covers it.
- Keep documentation consistent with the version actually deployed.

This file documents known components identified in HMP Web v82. It is not a certification that every embedded dependency or asset has been fully audited.
