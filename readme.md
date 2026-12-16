# HMP Web — huge media player

*An O(1) media processor for every ultra-huge media and document file*

**Huge music, audio, video, MIDI, images, documents and drawings — in your browser, with no installation.**

[**▶ Launch HMP Web**](https://hyon3000.github.io/hmpweb/) · [Original HMP / HFBMP](https://github.com/hyon3000/hmp) · [Report an issue](https://github.com/hyon3000/hmpweb/issues)

![License: MIT OR Beer-Ware](https://img.shields.io/badge/license-MIT%20OR%20Beer--Ware-blue) ![Platform: Web](https://img.shields.io/badge/platform-Web-2563eb) ![WebAssembly](https://img.shields.io/badge/engine-WebAssembly-654ff0)

## What it is

HMP (huge media player) Web is one static web page for opening the files people keep: huge audio and video, MIDI, images, documents, CAD drawings and KiCad boards. Audio, video and MIDI get the deep tools: playback with a spectrogram, waveform, FFT equalizer and effects; chord, key and BPM analysis; a MIDI synthesizer with a sheet view and a 3D falling-note view; audio-to-MIDI transcription; vocal removal; and capture tools for recording audio and video and taking photos. Documents, images and drawings are viewers only: you can open and scroll them, but nothing is edited. Everything runs in your browser, and nothing is uploaded.

## Why it is different

- **Huge files, bounded memory.** Large files are read in pieces instead of being loaded whole: segmented decoding for audio and video over 64 MiB, a streaming MIDI parser, tiled rendering for TIFF/BigTIFF and PSD/PSB, and range-based reading for CAD and office files. A few features have stated limits; see [Known limits](#known-limits).
- **Local only.** Your files are read by your browser. The app has no upload code and no analytics. Recordings are written to a file on your own computer.
- **Static.** The site is an HTML page plus folders of scripts, WebAssembly and model files. GitHub Pages can host it. Visitors need no server, no installer and no build step.
- **Local engines.** Decoding, synthesis, analysis and rendering run in the browser with WebAssembly and Web Workers. Optional models are downloaded once and kept in the browser cache. The page itself is not yet a full offline app; see [Known limits](#known-limits).

## What opens

Files are recognized by extension. Other extensions in the same families may also open, depending on the browser and the FFmpeg build.

| Type | Extensions (examples) | How it opens | Depth |
|-|-|-|-|
| Audio | mp3, wav, ogg, oga, opus, flac, m4a, aac, aif/aiff, wma, ac3, ape, wv, mka, amr, au, caf, mp2, dts, mpc, tta | Browser decoder first; FFmpeg.wasm fallback | Deep |
| Video | mp4, m4v, mkv, webm, mov, avi, wmv, flv, mpg/mpeg, ts/m2ts/mts, 3gp, ogv, vob, asf, f4v, rm/rmvb | Browser decoder first; FFmpeg.wasm fallback | Deep |
| MIDI | .mid, .midi (including Black MIDI) | HMP MIDI engine: WebAssembly synthesis to PCM | Deep |
| Subtitles and lyrics | lrc, smi/sami, srt, vtt, ass, ssa | Parsed in the page; shown over the picture or as lyrics | Playback |
| SoundFont | sf2 | Loaded into the MIDI synthesizer; the development page's default is `assets/gm.sf2` (TimGM6mb) | Playback |
| Images | jpg/jpeg, png, gif, webp, bmp, tif/tiff (incl. BigTIFF), psd, psb | Browser image decoding; tiled, bounded rendering for TIFF and PSD/PSB | Viewer |
| PDF | pdf | PDF.js 6.5 viewer (bundled) | Viewer |
| Word | docx, docm, dotx; doc, dot (legacy) | HMP page renderer; legacy files via a preview worker | Viewer, partial layout |
| Spreadsheets | xlsx, xlsm, xltx; xls, xlt (legacy); ods, ots, fods | HMP sheet renderer | Viewer, partial |
| Slides | pptx, pptm, ppsx; ppt, pps (legacy); odp, otp, fodp | HMP slide renderer | Viewer, partial |
| OpenDocument text | odt, ott, fodt | HMP page renderer | Viewer, partial |
| Hangul | hwp, hwpx | rHWP renderer (WebAssembly); HWPX window for large files | Viewer, not original layout |
| CAD, 2D | dxf, dwg | DXF: CADView viewer. DWG: converted by a LibreDWG worker, or read directly when very large | Viewer |
| 3D | stl | HMP 3D viewer; drag to rotate | Viewer |
| Vector | svg | HMP 2D viewer | Viewer |
| KiCad and Gerber | kicad_sch, sch, kicad_pcb, kicad_sym, lib, gbr, ger, gtl, gbl, gts, gbs, gto, gbo, gm1, g2, g3, drl, xln | In-browser KiCad parser and viewer; symbol libraries load with a schematic | Viewer |
| Recognized, not rendered yet | txt, csv, tsv, rtf, otg, fodg | The file picker accepts them, but the current build has no renderer for them | None yet |

## Features by area

### Playback and analysis (audio and video)

- **Controls:** speed 10–500 %, pitch, volume, balance from −100 (left) to +100 (right), and a playlist with Normal, Shuffle, Loop and Repeat one.
- **File information:** embedded tags and album art, bookmarks per file, and recent files.
- **Spectrogram and waveform:** STFT window from 256 to 32768 samples with overlap; peak labels in Hz or note names (for example A4, C#5); log or linear frequency axis; a waveform (amplitude) view.
- **Analysis:** chords, key and BPM detected from the FFT (the *Show chords, key and BPM* option).
- **Equalizer and effects:** an FFT equalizer with drag points on a 20 Hz–20 kHz logarithmic axis (gain ±24 dB); noise reduction; chorus, stereo reverb and a compressor (threshold in dB, ratio); video color (brightness, contrast, saturation, gamma, hue).
- **Subtitles:** LRC, SMI, SRT, VTT, ASS and SSA, with a timing offset. Where the browser allows, the fix is written back to the subtitle file; otherwise a corrected copy is downloaded.
- **Media editor (Tools → Media editor…):** a timeline with video, audio and still-image clips, trimming, time stretch, pitch and volume, keyframes, titles and subtitles. Export WAV, or WebM (WebM needs WebCodecs and Opus encoding in the browser).
- **Vocal removal (File → Make MR (remove vocals)…):** HT-Demucs (`htdemucs`, MIT) on WebGPU, which needs shader-f16 support. The audio never leaves your device. Output is 44.1 kHz, 16-bit stereo WAV. The 126 MB model is downloaded once.
- **Audio to MIDI (Tools → Transcribe Audio to MIDI…):** estimates notes, up to 15 melodic instruments and channel-10 drums, using Dettato-derived ONNX models run through ONNX Runtime Web. The models are part of the site. Backends: WebGPU JSEP (default), WebGPU native, or WASM CPU. One run is limited to 30 minutes of audio.
- **Lyrics (optional):** tick *Transcribe lyrics (vocals)*. Whisper large-v3-turbo runs on CPU/WASM in a worker. Its speech model (about 760 MB) is downloaded once from Hugging Face and kept in the browser cache. Save the result as an LRC file with Tools → Save lyrics (.lrc)….
- **Singing voice (experimental; in the Settings dialog, *Singing voice (DiffSinger basic)*):** DiffSinger basic with the CHiAKi v1.8 voicebank, for MIDI lyrics in Korean, Chinese, Japanese or English.

### MIDI

- **Output modes:** *MIDI Event Based Internal* (MIDI → event data → PCM; playback starts when the remaining synthesis is under 25 % of the duration) and *Wave Based Internal* (direct MIDI → WAV; starts at a 50 % threshold, recommended when event-based playback stutters). External MIDI devices use Web MIDI. The internal modes need no MIDI permission.
- **Dense files:** streaming track parsing, compressed event data and parallel synthesis in workers. *Skip Notation Details Threshold* keeps very dense scores fast (minimum 50,000 notes per measure).
- **Cache:** a MIDI file cache from 500 MiB to 16 GiB, or a custom size from 16 MiB to 64 GiB. It is allocated only as needed.
- **Sound:** the built-in General MIDI bank, or your own SF2 file. Tuning: equal, Pythagorean or just intonation, with a reference frequency in Hz and optional auto modulation. Sampling rates 22050, 44100, 48000 and 96000 Hz.
- **Bundled SoundFont notice:** `assets/gm.sf2` is TimGM6mb by Tim Brechbill and is distributed under GPL-2.0 according to the cited MuseScore/TimGM6mb notices. See [`assets/TimGM6mb-LICENSE.txt`](assets/TimGM6mb-LICENSE.txt). The binary is a separate third-party asset from HMP Web's source code. The development page (`index_dev.html`) loads it; the production page (`index.html`) still embeds an earlier bank whose provenance is unresolved until the dev build is promoted.
- **Sheet (default view):** five-line staves with automatic clefs, staff groups by channel, key and time signatures, optional chord symbols, repeat folding (including D.C./D.S. and coda) and stem lanes for overlapping voices. The score is inferred from the MIDI and is not a reconstruction of the composer's notation; complex rhythms and enharmonic spelling are approximate.
- **Score PDF:** *Save Score PDF…* exports the prepared score on A4 portrait pages with 15 mm margins.
- **3D Fall:** falling notes over a 3D keyboard. Drag to rotate, right-drag to pan, wheel to zoom. Display time can be raised up to 15 seconds.
- **Lyrics:** embedded MIDI lyrics (FF 05) and legacy text / Soft Karaoke (FF 01), shown at their MIDI times.

### Capture tools (Tools menu)

- **Record audio:** source is the microphone or *Computer sound (loopback)*, where the browser allows it. Finished recordings can be added to the playlist.
- **Record video:** camera or screen capture. F2 starts and stops recording while the dialog is open.
- **Take photo:** camera or screen capture. Save the picture, or open it in the player.
- **Saving:** recordings are written to a local file as they are made, using the File System Access API when available, otherwise OPFS, otherwise an in-memory file with a warning above 200 MB.
- **Status:** experimental.

### Viewers (documents, images and drawings)

- **Viewers only:** pages and sheets scroll; PDF and HWP also zoom. Nothing is edited.
- **PDF:** PDF.js with scripting disabled. *Save original* keeps the file as it is.
- **Office files:** rendered by HMP's own page, sheet and slide renderers. They are not Word, Excel, PowerPoint or LibreOffice, and the layout is approximate.
- **Hangul (HWP, HWPX):** rHWP renders small files where possible. Layout is not original fidelity.
- **Large images:** TIFF/BigTIFF and PSD/PSB are drawn in tiles, so memory stays bounded. PSD and PSB show the saved composite; layers are not composed.
- **CAD and 3D:** DXF and DWG open as 2D drawings, with 3D solids where the file has them. Very large or complex drawings may show a partial geometry preview. STL opens in the 3D viewer, and SVG is drawn in 2D.
- **KiCad and Gerber:** schematics, boards and Gerber/drill layers. Symbol libraries (.lib, .kicad_sym) can be selected together with a schematic.

## Quick start

1. Open the site in a recent Chrome, Edge or Firefox.
2. Drop files onto the window, or choose **File → Open… (Ctrl+O)**. **File → Open Folder…** opens a folder.
3. **File → Tools ▸** holds Transcribe Audio to MIDI…, Recording… and Media editor….
4. Press **G** for Graphic settings, where the MIDI view switches between Sheet and 3D Fall. Open **Play menu > Play Settings…** for play settings.
5. **Help → View User Guide** opens the in-app guide.

### Keyboard shortcuts

Shortcuts work when no dialog is open and focus is not in a text field.

| Key | Action |
|-|-|
| Ctrl+O | Open files |
| Space | Play / pause |
| P or 1 / A or 2 / S or 3 / R or 4 | Play / Pause / Stop / Replay |
| Esc | Stop |
| ← / → or 8 / 7 | Skip back / forward |
| ↑ / ↓ or 5 / 6 | Volume up / down |
| 9 / 0 | Pitch up / down |
| − / = | Speed up / down (steps of 10) |
| G | Graphic settings |
| I | Background image |
| F2 | Start / stop video recording (Record video dialog open) |

## Browser support and known limits

### Browser support

| Browser | Status |
|-|-|
| Chrome, Edge (recent, desktop) | Recommended. All features, including computer-sound recording and the File System Access features |
| Firefox (recent, desktop) | Playback, viewers, MIDI and most tools. Computer-sound recording is usually unavailable |
| Other browsers | Not a target; not tested |

Requirements:

- WebAssembly, Web Workers and Web Audio are needed for playback.
- WebGPU is needed for the default transcription backend and for vocal removal. Without WebGPU, choose *WASM CPU* for transcription. Lyrics always run on CPU/WASM.
- Camera, microphone and screen capture need a secure page (https or localhost).
- Serve the folder over HTTP(S). Browsers block file requests, so opening `index.html` from disk works for basic use, but the FFmpeg fallback and the singing voice need a web server, and some model files must be picked by hand.

### Known limits

- **Offline:** the page is not yet an offline app. Its service worker only adds the isolation headers and does not cache files, so the normal browser cache applies after the first load. Downloaded models stay in the browser cache.
- **Memory:** the FFmpeg.wasm fallback is limited to 512 MiB. In-browser transcription is limited to 30 minutes of audio per run. Features that need decoded audio keep it in memory.
- **Document fidelity:** layouts are approximate. Word, Excel, PowerPoint, OpenDocument and HWP files are shown with HMP's own renderers, not the original applications.
- **Not rendered yet:** TXT, CSV/TSV, RTF, HTML, WPS/WPD, XLSB, ODG/OTG/FODG, VSD/VSDX and PUB are accepted by the file picker, but the current build has no renderer for them.
- **LibreOffice engine:** the WebAssembly LibreOffice engine in `visual-viewers/vendor/office-wasm/` is not used by the current build. When it is enabled, it needs JSPI: Chrome or Edge 137+, or Firefox 153+.
- **PSD and PSB:** saved composite only; layers are not composed.
- **DWG:** conversion runs LibreDWG in a worker, which can be slow on big drawings.
- **Experimental:** capture tools, singing voice and lyrics. The MIDI synthesizer supports GM/GS/XG reset and bank compatibility, but not every vendor SysEx message or SoundFont feature.
- **Estimates:** transcription, chords, key, BPM and the MIDI score are estimates, not exact analysis.

## Privacy

- Your files stay on your device. The app has no upload code, no analytics and no tracking calls.
- The site loads its own files. The only third-party download is the optional lyrics speech model from Hugging Face, fetched on first use of lyrics. Links to other sites open only when you click them.
- Recordings are written to a local file and are never uploaded.
- Bookmarks, recent files, settings and subtitle file handles are kept in your browser's storage (localStorage and IndexedDB).

## Building and hosting

There is no build step. The repository is the website: serve the folder as static files. GitHub Pages works as it is.

- `hmp-coi-sw.js` adds the cross-origin isolation headers on static hosts, so multi-threaded WebAssembly works on GitHub Pages.
- Models and engines are loaded only when their feature is used.

Repository layout:

```text
hmpweb/
├── index.html               the app: a single page with the MIDI engine; it still embeds an earlier SoundFont (see below)
├── hmp-*.js                 app modules: workers, recorders, media editor, segmented media, MIDI
├── hmp-coi-sw.js            service worker that adds isolation headers on static hosts
├── visual-viewers/          document, image, CAD and KiCad viewers; vendor/ holds PDF.js, rHWP, LibreOffice files
├── ffmpeg/                  FFmpeg.wasm core (GPL-2.0-or-later) and HMP's glue module
├── ort/                     ONNX Runtime Web for transcription
├── assets/                  demucs (vocal removal), lyrics (Transformers.js), chiaki (singing), fonts (Bravura)
├── *.onnx                   transcription models (about 246 MB in total)
├── licenses/                GPL-2.0, Apache-2.0 and ONNX Runtime license texts
├── license                  MIT OR Beerware
└── THIRD_PARTY_NOTICES.md   third-party notices (and visual-viewers/THIRD_PARTY_NOTICES.md)
```

## Third-party notices and license

HMP's own code is licensed under your choice of the **MIT License** or the **Beer-Ware License (Revision 42)** (`MIT OR Beerware`, see [license](license)). Third-party code, models, fonts and sound assets keep their own terms, which neither license covers.

**GPL modules** are kept in their own folders, are loaded only when their feature is used, and run in their own Web Workers:

- `ffmpeg/`: FFmpeg.wasm core 0.12.10, built with GPL components, is **GPL-2.0-or-later**. The glue module `ffmpeg/hmp-ffmpeg-module.js` is also GPL-2.0-or-later. The worker stub `hmp-ffmpeg-worker.js` is MIT OR Beerware.
- `visual-viewers/cad-assets/libredwg/`: LibreDWG via `@mlightcad/libredwg-web` is **GPL-3.0**.

Keep the GPL texts with any copy of HMP, and provide the corresponding source or a written offer. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the GPL section and its open questions.

| Component | Used for | License |
|-|-|-|
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.23.2 (Microsoft) | Transcription | MIT |
| ONNX Runtime Web 1.31 dev (Microsoft) | Lyrics | MIT |
| [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2 (Hugging Face) | Lyrics pipeline | Apache-2.0 |
| [Dettato](https://github.com/kobimusic/dettato) (KobiMusic) and [ONNX export](https://huggingface.co/fpp-ableton/dettato-onnx) (fpp-ableton) | Transcription models | Apache-2.0 |
| [Whisper large-v3-turbo](https://github.com/openai/whisper) (OpenAI), ONNX by onnx-community | Lyrics (downloaded at run time) | MIT (code); see notices for the weights |
| [HT-Demucs](https://github.com/facebookresearch/demucs) (Meta), [ONNX export](https://huggingface.co/monteslu/htdemucs-web-onnx) | Vocal removal (modified re-export) | MIT |
| CHiAKi DiffSinger voicebank v1.8 (Suzukaze Chiaki and others) | Singing voice | CHiAKi terms ([assets/chiaki/legal/terms.txt](assets/chiaki/legal/terms.txt)); vocoder Apache-2.0 |
| [PDF.js](https://github.com/mozilla/pdf.js) 6.5.438 (Mozilla) | PDF viewer (modified) | Apache-2.0 |
| LibreOffice WASM v0.2.0 ([libreoffice-wasm](https://github.com/eze-paz/libreoffice-wasm)) | Office engine, not used by the current build | MPL-2.0 (binaries); MIT (glue) |
| [rHWP](https://github.com/edwardkim/rhwp) 0.8.7 (Edward Kim) | HWP and HWPX renderer | MIT |
| [CADView](https://github.com/wiscaksono/cadview) 0.5.0 | DXF and DWG 2D viewer | MIT |
| [UTIF.js](https://github.com/photopea/UTIF.js) 3.1.0 (Photopea) | TIFF decoding | MIT |
| [pako](https://github.com/nodeca/pako) 1.0.11 | Decompression | MIT and zlib |
| Bravura (Steinberg), `assets/fonts/` | Score music font | SIL OFL 1.1 |
| Liberation Sans (PDF.js standard fonts) | PDF fallback font | GPL-2.0 with font exception |
| General MIDI SoundFont `assets/gm.sf2` (TimGM6mb, Tim Brechbill) | Default sound in `index_dev.html` | GPL-2.0 ([assets/TimGM6mb-LICENSE.txt](assets/TimGM6mb-LICENSE.txt)) |

**SoundFont:** the development page (`index_dev.html`) uses TimGM6mb (GPL-2.0, `assets/gm.sf2`), a separate data asset that keeps its own license; keep its license file with any copy. The production page (`index.html`) still embeds the earlier bank, whose provenance is unresolved until the dev build is promoted.

**Developed by hyon3000.** Issues and questions: [GitHub Issues](https://github.com/hyon3000/hmpweb/issues).
