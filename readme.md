# HMP Web — hyon's Media Player (Black) midi/media player

**Black MIDI on real musical staves — 100+ million notes, in your browser, no installation.**

[**▶ Launch HMP Web**](https://hyon3000.github.io/hmpweb/) · [Original HMP / HFBMP](https://github.com/hyon3000/hmp) · [Report an issue](https://github.com/hyon3000/hmpweb/issues)

![Project license: Beer-Ware](https://img.shields.io/badge/project%20code-Beer--Ware%20Rev.%2042-blue) ![Platform: Web](https://img.shields.io/badge/platform-Web-2563eb) ![WebAssembly](https://img.shields.io/badge/engine-WebAssembly-654ff0) ![Version](https://img.shields.io/badge/version-v82-informational)

HMP Web is the browser-based successor to HFBMP (later HMP). It is one application with four parts: a high-density MIDI player, an automatically generated musical score, a 3D falling-note view, and a general audio/video player.

HMP doesn't try to synthesize every MIDI event in real time. It renders PCM audio ahead of playback, which lets it play Black MIDI files too dense for any real-time synthesizer.

## Black MIDI — as sheet music

![113 million-note Black MIDI rendered as sheet music](black-midi-sheet.png)

*Last Brutal Sister Flandre S — 113,547,979 notes, 515 tracks, played and engraved in the browser.*

HMP reads MIDI files containing over a hundred million notes, with no hard-coded note limit. The score renderer draws dense passages on ordinary five-line staves instead of only a piano roll. The score is an inferred, quantized picture of the MIDI, not a reconstruction of the composer's notation.

![3D falling-note visualization of the same file](3d-fall.png)

## Features

### MIDI and Black MIDI

* Streaming WebAssembly track parsing, fixed-size MEV event compression, and parallel PCM synthesis across CPU workers.
* Two internal output paths: **MIDI Event Based Internal** (MIDI → MEV → WAV) and **Wave Based Internal** (direct MIDI → WAV). See [MIDI output modes](#midi-output-modes).
* MIDI file cache of 500 MiB to 16 GiB, or a custom size from 16 MiB to 64 GiB. It is allocated only as needed and shared with direct-WAV workers.
* Seek, speed (10–500 %), transposition, per-channel controls, WAV export and **PCM Play**.
* Tuning: equal temperament, Pythagorean tuning or just intonation, with optional auto modulation and a custom reference frequency (Hz).
* Sampling rate 22050 / 44100 / 48000 / 96000 Hz. WAV channels can be mono or 2-channel (dual mono), with mirror and reverse options.
* Load your own SF2 SoundFont, or use the embedded default GM bank.
* Optional external MIDI output through Web MIDI. The internal modes need no MIDI permission.
* Changing pitch or speed reuses the prepared MEV data. Only the PCM is regenerated, starting from the current playback position.

### Sheet music

* Sheet is the default MIDI view. Zoom with the mouse wheel; a cursor follows playback.
* Clef is chosen automatically for each track/channel subtrack to minimize ledger lines.
* **Staff groups** (Settings → Graphic): assign channels 1–16 to groups. Melodic channels share a group by default, and CH 10 is a separate percussion staff.
* Key and time signatures, accidentals, quarter-beat triplets, stem lanes for overlapping voices, staccato with metrical beams, and dynamics/articulation/ornament inference.
* Optional chord symbols (Settings → Settings). Uncertain chords are shown as `?`.
* Repeat detection with 128-bit measure hashes folds adjacent repeats and D.C./D.S. returns, including a coda, without changing the playback timeline.
* **Skip Notation Details Threshold**: at or above this many notes per measure (minimum 50,000), ornament/articulation inference, ties and detailed notation are skipped so huge files stay fast.
* **Save Score PDF…**: exports every prepared page, up to four measures per page, without the playback cursor.

### 3D Fall

* Falling notes over a 3D keyboard. Drag to rotate, right-drag to pan, wheel to zoom.
* Extended keyboard view, per-channel or RGB block colors, display time, and an on-screen text overlay with configurable font, size, direction and position.
* No score is prepared until you switch to Sheet. Prepared score pages are reused when switching back and forth.

### Audio transcription (Audio → MIDI)

**File → Transcribe Audio to MIDI…** estimates notes, instruments (up to 15 melodic) and channel-10 drums from a recording. The new MIDI is added to the playlist, played and offered as a download.

It runs Dettato-derived ONNX models through ONNX Runtime Web, all locally; your audio never leaves the browser. WebGPU is used when available, with CPU/WASM as the fallback. Speed and accuracy depend on the recording and the hardware.

### General media player

* Any audio/video format your browser can decode. Open files with drag-and-drop or the Open dialog.
* Playlist: drag to reorder, double-click to play, with **Normal / Shuffle / Loop / Repeat one** modes.
* Bookmarks (stored locally per file), recent files, and File Information with embedded tags and album art.
* Embedded MIDI lyrics (FF 05) and Soft Karaoke text (FF 01). External LRC, SMI, SRT, VTT, ASS and SSA subtitles are matched by filename.
* Speed, independent pitch (a streaming phase vocoder for video), volume, and stereo balance from −100 to +100.
* Chorus, convolution reverb, compressor (threshold/ratio), and for audio files a WASM FFT **noise reduction** and a drag-point **FFT equalizer** (20 Hz–20 kHz, ±24 dB).
* Live spectrogram with adjustable STFT window (256–32768 samples) and overlap.
* Video color: brightness, contrast, saturation, gamma and hue.
* Custom background image, and full-screen mode (□ button in the title bar).
* Experimental singing voice: import a compatible DiffSinger voicebank (for example CHiAKi) and HMP sings MIDI lyrics in Korean, Chinese, Japanese or English.

![Audio spectrogram, effects and playlist](audio-effects.png)

<details>
<summary>More screenshots</summary>

![Sheet mode and playlist](sheet-playlist.png)

![Video player and color controls](video-player.png)

Some screenshots are from earlier builds (v62), so the current interface may differ slightly.

</details>

## Getting started

### Use online

1. Open [hyon3000.github.io/hmpweb](https://hyon3000.github.io/hmpweb/) in a recent desktop Chrome or Edge, or in Firefox.
2. Choose **File → Open… (Ctrl+O)**, or drop MIDI/audio/video files onto the window.
3. Press **G** (Settings → Graphic…) to switch between Sheet and 3D Fall.
4. If a very dense MIDI stutters, choose **Wave Based Internal** under *MIDI output device* in Settings → Settings….

Decoding, Web MIDI, WebGPU and download behavior vary by browser. Nothing has to be installed, and no server is needed.

### Run locally or self-host

`index.html` is self-contained (WASM engine, ONNX Runtime and default SoundFont are embedded). The three ONNX files are only needed for audio transcription:

```text
hmpweb/
├── index.html
├── transcriber-taps.onnx
├── grouper.onnx
└── drums.onnx
```

Open the HTML file directly, or serve the folder from any static HTTPS host (GitHub Pages works). HMP looks for the models in the same folder and checks their SHA-256 hashes. If the browser blocks `file://` requests, HMP asks you to pick the files. The experimental singing feature downloads js-yaml from jsDelivr on first use and needs a voicebank you provide.

For redistribution, include the license and notice files and read [THIRD\_PARTY\_NOTICES.md](THIRD_PARTY_NOTICES.md) first.

## MIDI output modes

| Output option | Purpose |
|-|-|
| **MIDI Event Based Internal** | Compresses the entire MIDI to MEV, then synthesizes PCM. Playback starts once the remaining synthesis estimate is under 25 % of the duration. Pitch/speed changes reuse the MEV data. |
| **Wave Based Internal** | Direct MIDI → WAV, with no MEV pass. Starts at a 50 % threshold. Recommended when event-based playback stutters. |
| External MIDI device | Sends MIDI to a Web MIDI device. Press **Browse** to discover devices. |

The status bar shows preparation progress and offers **PCM Play**, **Export WAV** and **Cancel conversion**. Very dense files can take longer to prepare than the song lasts. If you switch to Sheet before its score is ready, playback pauses until the score is ready.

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

## Credits and license

Developed by **hyon3000**. HMP's own code is under [THE BEER-WARE LICENSE (Revision 42)](license). Third-party code, models and sound assets keep their own terms, which Beer-Ware does not cover. See [THIRD\_PARTY\_NOTICES.md](THIRD_PARTY_NOTICES.md).

Audio transcription is based on [Dettato](https://github.com/kobimusic/dettato) by Nathan Mills / KobiMusic, the [ONNX exports by fpp-ableton](https://huggingface.co/fpp-ableton/dettato-onnx) and [ONNX Runtime Web](https://github.com/microsoft/onnxruntime). This project is independent of those upstream projects.

**Contact:** [fwe9849@naver.com](mailto:fwe9849@naver.com) · [GitHub Issues](https://github.com/hyon3000/hmpweb/issues)
