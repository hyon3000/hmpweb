# HMP Web — huge media player

*An O(1) media processor for every ultra-huge media file*

**Huge music, audio, video, documents and images — in your browser, with no installation.**

[**▶ Launch HMP Web**](https://hyon3000.github.io/hmpweb/) · [Original HMP / HFBMP](https://github.com/hyon3000/hmp) · [Report an issue](https://github.com/hyon3000/hmpweb/issues)

![Project license: MIT OR Beerware](https://img.shields.io/badge/project%20code-MIT%20OR%20Beer--Ware-blue) ![Platform: Web](https://img.shields.io/badge/platform-Web-2563eb) ![WebAssembly](https://img.shields.io/badge/engine-WebAssembly-654ff0) ![Version](https://img.shields.io/badge/version-v121-informational)

## Overview

HMP (huge media player) Web is the browser-based successor to HFBMP (later HMP). It is one application with four parts:

1. **Huge MIDI player** — plays ordinary MIDI and extremely dense Black MIDI files, with a sheet view and a 3D falling-note view.
2. **Audio/media player** — plays audio and video with a spectrogram, FFT equalizer, effects, playlist and subtitles.
3. **Audio → MIDI transcription** — estimates MIDI notes from a recording, with optional lyrics recognition.
4. **Sheet music (score)** — engraves MIDI on ordinary five-line staves and exports them as A4 PDF.

HMP is a general huge-media workspace, not a Black MIDI-only player. For MIDI, it renders PCM audio ahead of playback, which lets it handle ordinary files as well as Black MIDI files too dense for real-time synthesis.

## Project showcase

HMP is designed as a single browser workspace for music, media, documents and unusually large files. These captures show the breadth of the application; the screenshots come from development builds, so labels and layout may differ slightly from the current release.

### Screen and camera recording

The recording mode can preview a shared screen, select a region, and record the result while keeping the media-player controls visible.

![HMP screen-recording preview](assets/project-showcase/remote-screen-recording.png)

### 3D media and playlist

The same playlist can contain ordinary media and 3D assets. STL files open in the interactive 3D viewer and can be rotated, panned and zoomed.

![HMP 3D STL viewer with playlist](assets/project-showcase/stl-3d-playlist.png)

### Multichannel audio

Audio is treated as a first-class medium: channel-aware waveform/spectrogram views, playback controls and metadata remain available for multichannel files.

![HMP multichannel waveform view](assets/project-showcase/multichannel-waveform.png)

### Large documents

HWP and HWPX documents are rendered as scrollable pages with bounded nearby-page rendering, preserving tables and text layout as far as the source format and available renderer allow.

![HMP HWP document viewer](assets/project-showcase/hwp-layout.png)

### Nonlinear media editing

The media editor combines video, audio and still-image clips on a timeline with trimming, time stretching, pitch and volume controls, keyframes, titles and subtitles.

![HMP media editor](assets/project-showcase/media-editor.png)

## Huge MIDI — including Black MIDI — as sheet music

![113 million-note Black MIDI, a huge-MIDI case, rendered as sheet music](black-midi-sheet.png)

*Last Brutal Sister Flandre S — 113,547,979 notes, 515 tracks, played and engraved in the browser.*

HMP reads MIDI files containing over a hundred million notes, with no hard-coded note limit. The score renderer draws dense passages on ordinary five-line staves instead of only a piano roll. The score is an inferred, quantized picture of the MIDI, not a reconstruction of the composer's notation.

![3D falling-note visualization of the same file](3d-fall.png)

## Features

### 1. High-density MIDI player

* Streaming WebAssembly track parsing, fixed-size MEV event compression, and parallel PCM synthesis across CPU workers.
* Two internal output paths: **MIDI Event Based Internal** (MIDI → MEV → WAV) and **Wave Based Internal** (direct MIDI → WAV). See [MIDI output modes](#midi-output-modes).
* MIDI file cache of 500 MiB to 16 GiB, or a custom size from 16 MiB to 64 GiB. It is allocated only as needed and shared with direct-WAV workers.
* Seek, speed (10–500 %), transposition, per-channel controls, WAV export and **PCM Play**.
* Tuning: equal temperament, Pythagorean tuning or just intonation, with optional auto modulation and a custom reference frequency (Hz).
* Sampling rate 22050 / 44100 / 48000 / 96000 Hz. WAV channels can be mono or 2-channel (dual mono), with mirror and reverse options.
* Load your own SF2 SoundFont, or use the embedded default GM bank.
* Optional external MIDI output through Web MIDI. The internal modes need no MIDI permission.
* Changing pitch or speed reuses the prepared MEV data. Only the PCM is regenerated, starting from the current playback position.
* Embedded MIDI lyrics (FF 05) and legacy text / Soft Karaoke (FF 01) are displayed at their original MIDI time.

### 2. Sheet music (score)

* Sheet is the default MIDI view. Zoom with the mouse wheel; a cursor follows playback.
* Clef is chosen automatically for each track/channel subtrack to minimize ledger lines.
* **Staff groups** (Settings → Graphic): assign channels 1–16 to groups. Melodic channels share a group by default, and CH 10 is a separate percussion staff.
* Key and time signatures, accidentals, quarter-beat triplets, stem lanes for overlapping voices, staccato with metrical beams, and dynamics/articulation/ornament inference.
* Optional chord symbols (Settings → Settings). Uncertain chords are shown as `?`.
* Repeat detection with 128-bit measure hashes folds adjacent repeats and D.C./D.S. returns, including a coda, without changing the playback timeline.
* **Skip Notation Details Threshold**: at or above this many notes per measure (minimum 50,000), ornament/articulation inference, ties and detailed notation are skipped so huge files stay fast.
* **Save Score PDF…** exports the prepared score as images, without the playback cursor, on **A4 portrait pages** with 15 mm margins. The title is on the first page and page numbers are at the bottom. The score is re-rendered for print (about 260 DPI) with four measures per line. The button stays disabled until the score is 100 % rendered.

### 3. 3D Fall

* Falling notes over a 3D keyboard. Drag to rotate, right-drag to pan, wheel to zoom.
* Extended keyboard view (*view extend keyboard*), per-channel or RGB block colors, display time (lookahead up to 15 seconds), and an on-screen text overlay with configurable font, size, direction and position.
* No score is prepared until you switch to Sheet. Prepared score pages are reused when switching back and forth.

### 4. Huge image loading

HMP opens very large TIFF/BigTIFF, PSD and PSB images with bounded-memory tiled rendering. The image viewer shows file metadata immediately, keeps the UI responsive while refining the visible region, and replaces the temporary preview with full-resolution tiles in the background.

![Huge TIFF image loaded and refined in HMP Web](image-load.png)

### 5. Audio/media player

* Any audio/video format your browser can decode, with a single-thread FFmpeg.wasm fallback for codecs the browser cannot decode. Open files with drag-and-drop or the Open dialog.
* **Playlist**: drag to reorder, double-click to play, with **Normal / Shuffle / Loop / Repeat one** modes. Remove files with the X button on each entry.
* Bookmarks (stored locally per file), recent files, and File Information with embedded tags and album art. The album picture can be dragged on screen or hidden.
* **Subtitles**: external LRC, SMI, SRT, VTT, ASS and SSA files are matched by filename. Drag the subtitle text on the stage to move it, and use the subtitle offset setting to adjust timing.
* Speed, independent pitch (a streaming FFT phase vocoder for video, which may add small latency or artifacts), volume, and sound balance from −100 (left) to +100 (right).
* **Effects**: chorus, convolution reverb, and compressor (threshold in dB, ratio). Chorus and reverb apply to audio and video.
* **Spectrogram**: live view with an adjustable STFT window (256–32768 samples) and overlap.
  * **Peak detection** marks the strongest peaks, labelled by frequency (for example 440 Hz, 1.2k) or by key name (for example A4, C#5).
  * Frequency axis is switchable between **log** and **linear**.
* **FFT Equalizer**: drag-point equalizer on a logarithmic axis from 20 Hz to 20 kHz, gain ±24 dB.
* **Noise reduction**: WASM FFT for audio files and internal MIDI playback (not for external MIDI devices). The equalizer and noise reduction share one forward and inverse FFT per channel.
* **Video color**: brightness, contrast, saturation, gamma and hue, with a reset button.
* Custom background image (`I` key), and full-screen mode (□ button in the title bar).
* **MR making (vocal removal)**: **File → Make MR (remove vocals)…** separates vocals with HT-Demucs (`htdemucs`, MIT) and offers the result as a download. It runs on WebGPU and the audio never leaves your device. The output is 44.1 kHz 16-bit stereo WAV. *Detect vocals* downloads the 126 MB model once.
* **Experimental singing voice** (Settings → Singing voice, DiffSinger basic): HMP can sing MIDI lyrics in Korean, Chinese, Japanese or English using the bundled CHiAKi voicebank.

![Audio spectrogram, effects and playlist](audio-effects.png)

<details>
<summary>More screenshots</summary>

![Sheet mode and playlist](sheet-playlist.png)

![Video player and color controls](video-player.png)

Some screenshots are from earlier builds (v62), so the current interface may differ slightly.

</details>

### 6. Audio → MIDI transcription

**File → Transcribe Audio to MIDI…** estimates notes, instruments (up to 15 melodic) and channel-10 drums from a recording. The new MIDI is added to the playlist, played and offered as a download.

* It runs Dettato-derived ONNX models (`transcriber-taps`, `grouper`, `drums`) through ONNX Runtime Web, all locally; your audio never leaves the browser.
* Speed and accuracy depend on the recording and the hardware.
* **Transcription backend** (Settings → Settings): *WebGPU JSEP* (default) and *WebGPU native* both require WebGPU and stop on GPU failure rather than switching the whole model to CPU. *WASM CPU* runs everything on the CPU. Some individual operators may still run on the CPU in WebGPU mode.
* **Lyrics (optional)**: tick **Transcribe lyrics (vocals)** in the transcription dialog. Speech recognition uses Whisper large-v3-turbo (ONNX, 4-bit) with voice-activity detection, language detection (*Lyrics language*: Automatic or a chosen language) and line timing. It runs in the browser on CPU/WASM in a Web Worker, and the audio never leaves your computer. Recognized lyrics can be saved as an LRC file with **File → Save lyrics (.lrc)…**.

## Supported formats

| Type | Formats |
|-|-|
| MIDI | Standard MIDI files, including huge/Black MIDI files with over 100 million notes |
| Audio | MP3, WAV, OGG, Opus, FLAC, M4A, AAC, AIFF, WMA, and any other non-MIDI audio your browser decodes (any non-MIDI audio is treated as "mp3" in this project's terms) |
| Video | Anything the browser decodes; FFmpeg.wasm fallback for other codecs |
| Subtitles | LRC, SMI, SRT, VTT, ASS, SSA (matched by filename) |
| Lyrics | Embedded MIDI lyrics (FF 05), legacy text / Soft Karaoke (FF 01), LRC files |
| SoundFont | SF2 (File → Settings → *Browse*), or the embedded GM bank |
| Background | Any image file |
| Output | WAV (Export WAV, PCM Play), score PDF (A4), transcribed MIDI, LRC lyrics, MR WAV |

## Getting started

### Use online

1. Open [hyon3000.github.io/hmpweb](https://hyon3000.github.io/hmpweb/) in a recent desktop Chrome or Edge, or in Firefox.
2. Choose **File → Open… (Ctrl+O)**, or drop MIDI/audio/video files onto the window.
3. Press **G** (Settings → Graphic…) to switch between Sheet and 3D Fall.
4. If a very dense MIDI stutters, choose **Wave Based Internal** under *MIDI output device* in Settings → Settings….

Decoding, Web MIDI, WebGPU and download behavior vary by browser. Nothing has to be installed, and no server is needed.

### Browser requirements

* **Desktop Chrome or Edge** (recommended), or a recent Firefox. Playback needs only a browser that can run WebAssembly and Web Audio.
* **WebGPU** is used by the transcription default (*WebGPU JSEP*) and by HT-Demucs for MR making. Browsers without WebGPU can choose **WASM CPU** as the transcription backend in Settings → Settings. Lyrics recognition already runs on CPU/WASM.
* **Web MIDI** is only needed for an external MIDI device. Internal modes need no MIDI permission.
* **Downloads on first use**: the HT-Demucs model (126 MB) when *Detect vocals* is used, and the Whisper lyrics model (about 760 MB) once for lyrics. The browser keeps both in its cache. Transcription and lyrics need internet access on first use.
* **Hosting**: HMP is static files only, so it runs from GitHub Pages or any static HTTPS host. No Python, Node or other build step is needed to use it.

### Run locally or self-host

`index.html` is self-contained (WASM engine and default SoundFont are embedded; ONNX Runtime is loaded from `ort/` when needed). The other files are loaded only when their feature is used:

```text
hmpweb/
├── index.html                  app (WASM engine, default SoundFont embedded)
├── hmp-coi-sw.js               service worker for cross-origin isolation on static hosts
├── transcriber-taps.onnx       transcription model
├── transcriber-taps-gpu.onnx   WebGPU variant of transcriber-taps
├── grouper.onnx                transcription model
├── drums.onnx                  transcription model (channel 10)
├── ort/                        ONNX Runtime Web files for transcription
├── ffmpeg/                     FFmpeg.wasm codec fallback
└── assets/
    ├── demucs/                 HT-Demucs parts for MR making
    ├── lyrics/                 lyrics recognition (Transformers.js, ONNX Runtime Web)
    └── chiaki/                 CHiAKi singing voicebank parts
```

Open the HTML file directly, or serve the folder from any static HTTPS host (GitHub Pages works). HMP looks for the models in the same folder and checks their SHA-256 hashes. If the browser blocks `file://` requests, HMP asks you to pick the files.

For redistribution, include the license and notice files and read [THIRD\_PARTY\_NOTICES.md](THIRD_PARTY_NOTICES.md) first.

## MIDI output modes

| Output option | Purpose |
|-|-|
| **MIDI Event Based Internal** | Compresses the entire MIDI to MEV, then synthesizes PCM. Playback starts once the remaining synthesis estimate is under 25 % of the duration. Pitch/speed changes reuse the MEV data. |
| **Wave Based Internal** | Direct MIDI → WAV, with no MEV pass. Starts at a 50 % threshold. Recommended when event-based playback stutters. |
| External MIDI device | Sends MIDI to a Web MIDI device. Press **Browse** to discover devices. |

The status bar shows preparation progress and offers **PCM Play**, **Export WAV** and **Cancel conversion**. Very dense files can take longer to prepare than the song lasts. If you switch to Sheet before its score is ready, playback pauses until the score is ready.

## Usage tips

* **Dense MIDI stutters?** Switch to *Wave Based Internal* in Settings → Settings, then reload the file.
* **Long preparation?** Watch the status bar. *PCM Play* can start before the whole file is rendered, and *Export WAV* saves the result.
* **Sheet for huge files**: raise the *Skip Notation Details Threshold* if the score is slow, or use 3D Fall, which does not prepare a score until you switch to Sheet.
* **Subtitles**: put the subtitle file next to the media file with the same name. Drag the subtitle text on the stage to place it, and use the subtitle offset if it is early or late.
* **Transcription**: start with a clean recording (a single instrument or a mix without heavy effects) and try the lyrics option only when the song has clear vocals. The first run downloads models, so it needs internet.
* **Vocal removal**: *Make MR* works on the file you have open. Keep *Detect vocals* ticked so that a file without vocals is not processed needlessly.
* **Changing pitch or speed** on a loaded MIDI does not re-parse the file, so it is quick once the MEV data is ready.

## Keyboard shortcuts

| Key | Action |
|-|-|
| Ctrl+O | Open files |
| Space | Play / pause |
| P or 1 / A or 2 / S or 3 / R or 4 | Play / Pause / Stop / Replay |
| Esc | Stop |
| ← / → or 8 / 7 | Skip back / forward |
| ↑ / ↓ or 5 / 6 | Volume up / down |
| 9 / 0 | Pitch up / down |
| − / = | Speed up / down |
| G | Graphic settings |
| Tab | Play settings |
| I | Load background image |

## Related projects

* [**hyon3000.github.io**](https://hyon3000.github.io/): Minesweeper and other browser games by the same author.
* [**HMP / HFBMP**](https://github.com/hyon3000/hmp): the original desktop player.

## Third-party credits

Developed by **hyon3000**. HMP's own code is licensed under your choice of the **MIT License** or **THE BEER-WARE LICENSE (Revision 42)** (`MIT OR Beerware`, see [license](license)). Third-party code, models and sound assets keep their own terms, which neither license covers. The full notices are in [THIRD\_PARTY\_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Component | Used for | License / terms |
|-|-|-|
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.23.2 (Microsoft) | Transcription (WebGPU and WASM) | MIT |
| ONNX Runtime Web 1.31 (Microsoft) | Lyrics recognition | MIT |
| [Dettato](https://github.com/kobimusic/dettato) by Nathan Mills / KobiMusic, and [ONNX exports by fpp-ableton](https://huggingface.co/fpp-ableton/dettato-onnx) | Transcription models | Apache-2.0 |
| [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2 (Hugging Face) | Lyrics pipeline | Apache-2.0 |
| [Whisper large-v3-turbo](https://github.com/openai/whisper) (OpenAI), ONNX conversion by onnx-community | Lyrics recognition (downloaded at run time) | MIT |
| [HT-Demucs](https://github.com/facebookresearch/demucs) (Meta), [ONNX export](https://huggingface.co/monteslu/htdemucs-web-onnx), pre/post-processing adapted from [demucs-web](https://github.com/timcsy/demucs-web) | MR making (vocal removal) | MIT |
| [FFmpeg.wasm core](https://github.com/ffmpegwasm/ffmpeg.wasm) 0.12.10 (`@ffmpeg/core`) | Codec fallback | GPL v2 or later (wrapper: MIT) |
| [js-yaml](https://github.com/nodeca/js-yaml) 4.1.0 | Singing workflow | MIT |
| CHiAKi DiffSinger voicebank v1.8 (voice by Suzukaze Chiaki; character design by Suzukaze Chiaki and ArmeCyan; illustration by shONe) | Singing voice | CHiAKi terms ([assets/chiaki/legal/terms.txt](assets/chiaki/legal/terms.txt)); bundled vocoder under Apache-2.0 |
| Embedded General MIDI SoundFont (`gm.sf2`), inherited from the original HMP | Default sound | Redistribution rights not yet established; see THIRD_PARTY_NOTICES.md |

The embedded SoundFont's sample provenance and redistribution permission are unresolved. Confirm those rights, or replace the bank with a verified redistributable SoundFont, before distributing HMP Web publicly.

**Contact:** [fwe9849@naver.com](mailto:fwe9849@naver.com) · [GitHub Issues](https://github.com/hyon3000/hmpweb/issues)
