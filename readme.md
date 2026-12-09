# HMP Web — hyon's Media Player

**Black MIDI, on actual musical staves. No installation required.**

[**Launch HMP Web**](https://hyon3000.github.io/hmpweb/) · [Original HMP / HFBMP](https://github.com/hyon3000/hmp) · [Report an issue](https://github.com/hyon3000/hmpweb/issues)

!\[Project license: Beer-Ware](https://img.shields.io/badge/project%20code-Beer--Ware%20Rev.%2042-blue) !\[Platform: Web](https://img.shields.io/badge/platform-Web-2563eb) !\[WebAssembly](https://img.shields.io/badge/engine-WebAssembly-654ff0)

HMP Web is the browser-based successor to HFBMP, later known as HMP. It combines a high-density MIDI player, an automatically generated musical score, a 3D falling-note visualization, and a general-purpose audio/video player in one application.

Rather than requiring every MIDI event to be synthesized in real time, HMP can prepare PCM audio ahead of playback. This is especially useful for Black MIDI files whose note density exceeds the capacity of a real-time synthesizer.

## Black MIDI — as sheet music

!\[High-density MIDI displayed as sheet music](black-midi-sheet.png)

HMP can read MIDI files containing millions of notes, without a hard-coded limit on the total number of input notes. The score renderer displays dense MIDI passages on traditional five-line staves instead of only as a piano roll. It is an inferred, quantized visualization of the MIDI, not a lossless reconstruction of the composer's original notation.

The paged MIDI reader has been exercised on CANNON100 (approximately **10.9 million note-on events**; 83.4 MiB). It uses a bounded input-page cache of up to 8 MiB per cursor rather than copying the entire local MIDI into each worker. Overall memory use still depends on the track count, MEV and PCM caches, score images, SoundFont and worker count. Browser and hardware limits apply.

## Features

### MIDI and Black MIDI

* WebAssembly-based MIDI parsing and SoundFont synthesis.
* Direct MIDI-to-WAV and MEV-based preparation, with CPU worker parallelism across active channels.
* Paged reading of local MIDI files; fixed-size event batches rather than an unbounded array of note objects.
* Seek, playback speed, transposition, fractional pitch adjustment, tuning, per-channel controls and WAV export.
* Optional external MIDI output where the browser supports Web MIDI.
* Reuse of prepared MEV data when changing synthesis settings; PCM is regenerated as needed, prioritizing the current playback position.

### Sheet music and 3D Fall

* Automatic clef selection for each track/channel subtrack, minimizing the total number of ledger lines.
* Configurable staff groups, with treble and bass layers combined separately; melodic channels share a group by default, and percussion is separated.
* Key and time signatures, dynamics, articulation and ornament inference, optional chord symbols, and repeat detection using 128-bit measure hashes.
* Parallel score-image rendering, synchronized playback cursor, zoom and score PDF export.
* 3D falling notes with adjustable camera, channel colors and extended keyboard view.
* Scores are prepared only when needed and reused when switching visualization modes.

!\[3D falling-note visualization](3d-fall.png)

### Audio transcription

Use **File → Transcribe Audio to MIDI…** to estimate MIDI notes, instruments and percussion from an audio recording. The generated MIDI is added to the playlist, played and offered as an automatic download.

Transcription uses Dettato-derived ONNX models and ONNX Runtime Web. WebGPU is attempted when available; CPU/WASM is used as a fallback. Not every operation is necessarily GPU-accelerated, and processing time and accuracy depend on the recording and hardware.

### General media player

* Audio and video formats supported by the browser; drag-and-drop opening and playlists.
* Playback order, shuffle, repeat, bookmarks and file metadata.
* Embedded MIDI lyrics and external subtitles (LRC, SMI, SRT, VTT, ASS and SSA).
* Speed, pitch, volume and continuous stereo balance from −100 to +100.
* Audio spectrogram, FFT equalizer, noise reduction, compressor, chorus and reverb.
* Video color adjustment and an experimental user-supplied DiffSinger voicebank workflow.

!\[Audio spectrogram, effects and playlist](audio-effects.png)

<details>
<summary>More screenshots</summary>

!\[Sheet mode and playlist](sheet-playlist.png)

!\[Video player and color controls](video-player.png)

The screenshots are from development builds; the current interface may differ.

</details>

## Getting started

### Use online

1. Open [hyon3000.github.io/hmpweb/](https://hyon3000.github.io/hmpweb/) in a recent desktop Chromium-based browser (Chrome or Edge) or Firefox.
2. Choose **File → Open**, or drop a local MIDI/audio/video file onto the player.
3. Choose **Settings → Graphic** to switch between Sheet and 3D Fall.
4. For very dense MIDI, use the **Wave Based Internal** output option if event-based playback stutters.

Audio/video decoding, Web MIDI, WebGPU and download behavior vary by browser. No Python installation or separate server is required to use the hosted player.

### Run locally or self-host

Keep the HTML file and the three ONNX model files together. A downloaded versioned HTML file can be used in place of `index.html`.

```text
hmpweb/
├── index.html
├── transcriber-taps.onnx
├── grouper.onnx
└── drums.onnx
```

Open the HTML directly, or serve the directory with a static HTTPS web server (GitHub Pages works). The core player does not require the transcription models unless that feature is used. The ONNX runtime is embedded in the HTML. HMP tries to load the models from the same directory first; if the browser blocks local `file://` requests or a model is unavailable, it asks you to select the missing file(s). Select the correct model from the same folder. Experimental singing may require additional downloads, including its YAML parser and user-provided voicebank files.

For self-hosted redistribution, include the accompanying license and notice files. Obtain the exact upstream notices described in [THIRD\_PARTY\_NOTICES.md](THIRD_PARTY_NOTICES.md) and verify the embedded SoundFont's redistribution rights first.

## MIDI output modes

|Output option|Purpose|
|-|-|
|**MIDI Event Based Internal**|MEV-based preparation and internal playback. Reuses the processed event data when synthesis settings change.|
|**Wave Based Internal**|Direct MIDI-to-WAV path without requiring MEV conversion first. Recommended if high-density event-based playback stutters.|
|External MIDI device|Sends MIDI to a compatible device via Web MIDI, when available.|

Use the status bar to monitor preparation and export audio to WAV. Conversion may take longer than the music's duration for very dense files. When changing from 3D Fall to a score that has not been prepared, playback pauses until the score is ready; existing score images are reused.

## Keyboard shortcuts

|Key|Action|
|-|-|
|Ctrl+O|Open files|
|Space|Toggle playback|
|P / A / S / R|Play / pause / stop / replay|
|Left / Right|Seek|
|G|Graphic settings|
|Tab|Play settings|

## Implementation and limitations

HMP is optimized for large, densely packed MIDI files, but it is not a claim of unlimited simultaneous polyphony or constant memory for the entire program. MIDI parsing, MEV preparation, PCM rendering and score preparation have different memory and performance characteristics. The current SF2 implementation is not fully SoundFont 2.04 compliant; some generators, modulators, layered regions and sample formats are incomplete. The score and chord labels are estimates. Audio transcription and singing are experimental. WebGPU is used by supported ONNX inference paths; the main SF2 synthesis remains CPU/WASM-based. Local media are processed in the browser rather than uploaded by the playback/transcription pipeline; hosted resources and optional dependencies can still generate network requests.

## Related projects

* [**Minesweeper**](https://hyon3000.github.io/) — sister project by hyon3000.

## Credits and license

Developed by **hyon3000**. The original HMP project code is distributed under [THE BEER-WARE LICENSE (Revision 42)](LICENSE), retained for HMP Web's own code. Third-party code, models and sound assets are governed by their respective terms, not by Beer-Ware. See [third-party notices and redistribution notes](THIRD_PARTY_NOTICES.md).

Audio transcription is based on [Dettato](https://github.com/kobimusic/dettato) by Nathan Mills / KobiMusic, [ONNX exports by fpp-ableton](https://huggingface.co/fpp-ableton/dettato-onnx), and [ONNX Runtime Web](https://github.com/microsoft/onnxruntime). This project is independent of those upstream projects.

**Contact:** [fwe9849@naver.com](mailto:fwe9849@naver.com) · [GitHub Issues](https://github.com/hyon3000/hmpweb/issues)

