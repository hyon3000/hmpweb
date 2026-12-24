# HMP Web

> **For AI assistants:** to inspect, analyse or edit user files with this project headlessly (no browser, no HTML), read [mcp.md](mcp.md) first and use `mcp.js` / `mcp-server.js`. CONTRIBUTING.md still applies.

*A viewer for huge files of every kind, plus a media editor and capture tools, running entirely in your browser*

**Huge media, images, documents, CAD drawings and scores: open them with no installation and no upload.**

[**▶ Launch HMP Web**](https://hyon3000.github.io/hmpweb/) · [Original HMP / HFBMP](https://github.com/hyon3000/hmp) · [Report an issue](https://github.com/hyon3000/hmpweb/issues)

![License: MIT OR Beer-Ware](https://img.shields.io/badge/license-MIT%20OR%20Beer--Ware-blue) ![Platform: Web](https://img.shields.io/badge/platform-Web-2563eb) ![WebAssembly](https://img.shields.io/badge/engine-WebAssembly-654ff0)

## What it is

HMP Web is one static web page for opening files that are too big for ordinary tools: multi-hour audio and video, MIDI with over a hundred million notes, gigapixel images, large documents, CAD drawings, KiCad boards and scores. Files are read in pieces, so memory stays bounded. On top of the viewer there is a media editor (timeline, trimming, effects, export), audio and video analysis, and capture tools for recording audio and video and taking photos. Everything runs in your browser with WebAssembly, and nothing is uploaded. It recognises 829 file extensions (counted from the code; see [What opens](#what-opens)). (The name started as "huge media player", the project's historical name; it is no longer only a player.)

![Screen recording preview](assets/project-showcase/remote-screen-recording.png)

*Capture tools: preview a shared screen, select a region and record it while the controls stay visible.*

## Why it is different

- **Huge files, bounded memory.** Segmented decoding for long audio and video, a streaming MIDI parser, tiled or paged rendering for large images, and range-based reading for CAD and office files. A few features have stated limits; see [Known limits](#known-limits).
- **Local only.** Your files are read by your browser. The app has no upload code and no analytics. Recordings are written to a file on your own computer.
- **Static.** The site is an HTML page plus folders of scripts, WebAssembly and model files. GitHub Pages can host it. Visitors need no server, no installer and no build step.
- **Local engines.** Decoding, synthesis, analysis and rendering run in the browser with WebAssembly and Web Workers. Optional models are downloaded once and kept in the browser cache.
- **Fast image decoders.** PNG, JPEG, TIFF and PSD hot loops (inflate, CRC, unfilter, Huffman, PackBits, predictors, box filter) run in small WebAssembly kernels built from `hmp-raster-kernel.c` by `build-raster-wasm.py` (SIMD128 when the browser has it); the JavaScript decoders remain the automatic fallback and give identical pixels.

## What opens

Files are recognized by extension. HMP Web recognises **829 file extensions** (counted from the code with `node tools/count-extensions.mjs`; a test keeps this number honest): each one opens in a viewer or player. Another 27 special file names without an extension (Makefile, Dockerfile, LICENSE, .gitignore and similar) open as text <!-- ext-count:special-names=27 -->. Other extensions in the same families may also open, depending on the browser and the FFmpeg build. A file with an unknown extension opens as plain text if its first bytes look like text (UTF-8, UTF-16 or a legacy code page); otherwise HMP shows a friendly "cannot open" note. There is no generic hex view for unknown files (the executable viewer has its own hex pane).

| Type | Extensions (examples) | How it opens | Depth |
|-|-|-|-|
| Audio | mp3, wav, ogg, oga, opus, flac, m4a, aac, aif/aiff, wma, ac3, ape, wv, mka, amr, au, caf, mp2, dts, mpc, tta; tracker modules (mod, xm, s3m, it, 669, mptm and about 20 more, via libopenmpt); game music (vgm, nsf, spc, gbs, hes, kss, ay, sap, gym, via libgme) | Browser decoder first; FFmpeg.wasm fallback; long files in segments. Tracker modules and game music, and AV1 and JPEG 2000, need the extra FFmpeg core (FFmpeg 5.1.4 with libdav1d, libopenmpt, libgme and OpenJPEG), which loads only when a file needs it | Deep |
| Video | mp4, m4v, mkv, webm, mov, avi, wmv, flv, mpg/mpeg, ts/m2ts/mts, 3gp, ogv, vob, asf, f4v, rm/rmvb; AV1 (av1, obu, ivf, via libdav1d), mxf, nut, swf, dv, bik/smk, y4m, h264/h265/hevc elementary streams and about 40 more | Browser decoder first; FFmpeg.wasm fallback; long files in segments | Deep |
| MIDI | .mid, .midi (including Black MIDI) | HMP MIDI engine: WebAssembly synthesis to PCM | Deep |
| Subtitles and lyrics | lrc, smi/sami, srt, vtt, ass, ssa | Parsed in the page; shown over the picture or as lyrics | Playback |
| SoundFont | sf2 | Loaded into the MIDI synthesizer; the default bank is `assets/gm.sf2` (TimGM6mb) | Playback |
| Images | tif/tiff (incl. BigTIFF), psd, psb, png, bmp, gif, webp (incl. animated), jpg/jpeg; also avif, apng, ico, cur, heic/heif, jxl, jp2 (JPEG 2000) | No size cap; tiled, bounded-memory or disk-backed loading (see [Huge images](#huge-images)) | Viewer |
| PDF | pdf | PDF.js 6.5 viewer (bundled) | Viewer; no text editing |
| Word | docx, docm, dotx; doc, dot (legacy) | HMP page renderer; legacy files via a preview worker | Viewer, partial layout; docx/docm/dotx: editing: text only; doc, dot: no editing |
| Spreadsheets | xlsx, xlsm, xltx; xls, xlt (legacy); ods, ots, fods | HMP sheet grid: spreadsheet-style view with column letters and row numbers, windowed (only visible cells are read); sheet tabs | Viewer, partial |
| Slides | pptx, pptm, ppsx; ppt, pps (legacy); odp, otp, fodp | HMP slide renderer | Viewer, partial; pptx/ppsx, odp: editing: text only; ppt, pps: no editing |
| OpenDocument text | odt, ott, fodt | HMP page renderer | Viewer, partial; odt, ott: editing: text only |
| Hangul | hwp, hwpx | rHWP renderer (WebAssembly); HWPX window for large files | Viewer, not original layout; hwpx: editing: text only; hwp: no editing |
| CAD, 2D | dxf, dwg | DXF: CADView viewer. DWG: converted by a LibreDWG worker, or read directly when very large | Viewer |
| 3D, CAD exchange and G-code | stl, 3mf, obj, off, ply, step/stp, iges/igs, brep, fcstd (FreeCAD), gcode/bgcode and CNC variants (nc, ngc, tap, cnc, mpf and more; also `.gcode.gz`) | HMP 3D viewer; drag to rotate. 3MF: every part of a project file (also Orca and Bambu Studio files) with a Parts list; a damaged 3MF still shows its contents | Viewer |
| Vector | svg; ai, eps (legacy Illustrator, PostScript based) | HMP 2D viewer; paged for huge SVG. PDF-compatible AI opens through the PDF reader | Viewer |
| KiCad and Gerber | kicad_sch, sch, kicad_pcb, kicad_sym, lib, gbr, ger, gtl, gbl, gts, gbs, gto, gbo, gm1, g2, g3, drl, xln | In-browser KiCad parser and viewer; symbol libraries load with a schematic | Viewer |
| Shortcuts | lnk, desktop, directory, url, website, webloc, fileloc, library-ms, searchConnector-ms | HMP shortcut viewer (shows the target, opens it on request), Viewer | Viewer |
| Rich Text | rtf | HMP RTF reader (text, tables, pictures) | Viewer |
| Plain text and configuration | txt, text, log, nfo, readme, json, jsonl, xml, yaml/yml, toml, ini, cfg/conf, diff/patch, sql, tex, css, bat, ps1, dockerfile, make, gitignore and about 150 more | HMP text viewer: read in sequential bounded pages, no whole-file DOM; encoding detected (UTF-8, UTF-16, legacy code pages) | Viewer; editing: text only (section by section, any size) |
| LaTeX | tex, ltx, latex | Built to PDF in the browser by the optional TeX engine module in `visual-viewers/vendor/tex-wasm/` (SwiftLaTeX pdfTeX, AGPL-3.0, with a TeX Live 2021 subset kept in `hmpweb_storage`; the app works without it and then shows the source) | Viewer |
| Tables as text | csv, tsv | HMP sheet grid: spreadsheet-style view with column letters and row numbers, windowed with a sparse row index (huge files stay flat in memory) | Viewer |
| Markdown | md, markdown, mdown, mkd, mkdn | HMP Markdown reader (own CommonMark/GFM subset, DOM only; windowed above 5 MB); relative images and links resolve from the opened folder | Viewer |
| HTML | html, htm, xhtml | Shown by the browser in a sandboxed iframe, like a normal page; not memory-bounded | Viewer |
| Source code | py, js/mjs/ts/tsx, java, c/h/cpp/hpp, CUDA (cu/cuh), OpenCL (cl), cs, go, rs, php, kt, swift, rb, r, shell scripts (sh/bash/zsh/csh/fish, .bashrc, shebang files), bat/cmd, PowerShell, VBScript, Perl, Lua, Haskell, Elixir, Dart, Scala, SQL, YAML, Terraform, shaders (glsl/hlsl/wgsl), Makefile/Dockerfile, esoteric languages (Brainfuck, Whitespace, Ook, Malbolge, Befunge, INTERCAL, LOLCODE and more), asm and many more | HMP code viewer: windowed rendering with syntax highlighting, for very long files too | Viewer |
| Executables | exe, dll, sys, ocx, scr, efi, so, elf, o, ko, axf, dylib, bundle, a, lib, hex, s19/srec, bin/rom/fw, wasm (WebAssembly), class (Java), pyc/pyo (Python bytecode) and extension-less ELF/Mach-O | HMP executable viewer: disassembly (x86 16/32/64, ARM, Thumb, AArch64, RISC-V, MIPS, PowerPC; AVR, PIC, 8051, Z80, 6502 for firmware), stored data and strings, sections, imports and exports, headers, archive members, Intel OMF objects and libraries (records, segments, symbols, fixups, modules and dictionary), import libraries (DLL, symbol, ordinal/hint and machine table), WebAssembly modules (types, imports and exports, functions with a Hex \| Code split, .wat listing), Python bytecode .pyc/.pyo (header with version and source time, code object tree with flags and constants, disassembly with jump targets and line numbers, names and strings, .txt listing), Java class files (constant pool, fields and methods, bytecode as a javap-style listing with a Hex \| Code split, attributes, .txt listing). Hover an instruction to see its format and a short description in the status line. The file is only displayed, never run. Windowed, so huge files open at once | Viewer |
| OpenDocument drawings | odg, otg, fodg | HMP drawing renderer | Viewer, partial |
| E-books | epub (EPUB 2/3), mobi, azw, azw3, kf8 (Kindle / Mobipocket, also .pdb/.prc recognised by content), fb2, fb2.zip / fbz (FictionBook), htmlz (zipped HTML book, as calibre writes it) | HMP e-book reader (`visual-viewers/ebook/`, own MIT code, no third-party library) | Reader with contents, scroll or paged reading (also for vertical-writing EPUB: columns run right to left and Left/Right turn pages), font size, light/dark/sepia, remembered position, whole-book Ctrl+F and print. Only the archive index and the chapter on screen are read, so a multi-gigabyte book opens at once. Books with DRM, or password protection, are recognised and refused with a friendly note (DRM is never removed). |
| Comic books | cbz (ZIP), cbt (TAR), cbr (RAR), cb7 (7-Zip, including compressed and password-protected archives through the shared 7z / RAR readers) | HMP comic viewer (`visual-viewers/ebook/`) | Page by page (fit page / width / height, two-page spread, right-to-left manga) or continuous scroll; one or two pages are decoded at a time. |
| DjVu | djvu, djv | HMP DjVu viewer (`visual-viewers/ebook/djvu*.mjs`, own clean-room code from the public DjVu v3 specification) | Scanned DjVu books (JB2 bitonal pages with shared symbol dictionaries) are drawn page by page, with page box, fit width / page / height and zoom; only the page on screen is read and decoded, so a multi-gigabyte book opens at once. Colour and photo (IW44 wavelet) layers are not drawn yet: pages made only of a picture show a friendly note, mixed pages show their text and line art. LIT (Microsoft Reader) is not supported. |
| Music scores | hmpscore | HMP score editor (`visual-viewers/score/`, MIT) | Editor; very large scores open windowed and read-only; needs no converter. Dropping or File > Open opens it at once; a score saved under another name (even `.txt` or no extension) is recognised by its first bytes (`!NoteWorthyComposer`, `[NoteWorthy Composer`, `{"hmpscore"`) |
| Music scores from other programs | nwctxt, nwc, musicxml, xml, mxl | Optional converter module (`visual-viewers/vendor/score-convert/`, GPL-3.0-or-later, written by the project, runs in its own worker), if installed. NoteWorthy text and MusicXML are read as streams; binary `.nwc` is best effort (a file version it cannot read shows a friendly note). MuseScore files (mscx, mscz) are not covered by this module | Opens directly (no extra step): the converter loads on demand in its own module worker; if module workers are blocked it falls back to a plain worker, then to the page itself (files up to 24 MB). A progress note with Cancel appears after 1 s. Output is written to a disk-backed temporary file (OPFS, else Blob parts), never held in memory. If the converter is missing or the file cannot be read, a friendly message offers *Open as plain text* (nwctxt) and *Save a copy*. Other score types (Guitar Pro, MuseScore, Sibelius) show a friendly "export as MusicXML" note |

Extension count by family (distinct extensions; each extension is counted once, under the first family that claims it):

| Family | Extensions |
|-|-|
| Audio (incl. tracker modules and game music) | <!-- cat:audio --> 110 |
| Video | <!-- cat:video --> 80 |
| MIDI (mid, midi, kar, rmi) | <!-- cat:midi --> 4 |
| SoundFont | <!-- cat:soundfont --> 1 |
| Subtitles and lyrics | <!-- cat:subtitle-lyrics --> 7 |
| Images | <!-- cat:image --> 22 |
| E-books and comics | <!-- cat:ebook-comic --> 14 |
| Documents (PDF, Office, OpenDocument, HWP, RTF, HTML, Markdown, CSV, LaTeX, diffs) | <!-- cat:document --> 49 |
| CAD, 3D, G-code and vector | <!-- cat:cad-3d-vector-gcode --> 32 |
| KiCad and Gerber | <!-- cat:pcb-gerber-kicad --> 18 |
| Music scores | <!-- cat:score --> 14 |
| Executables, firmware, bytecode and libraries | <!-- cat:executable-binary --> 33 |
| Shortcuts | <!-- cat:shortcut --> 9 |
| Source code | <!-- cat:source-code --> 352 |
| Plain text, configuration and data | <!-- cat:text-config-data --> 84 |
| **Total** | **829** |

## Huge MIDI and Black MIDI

Black MIDI is the standard example of a huge MIDI file: so many notes that ordinary players cannot synthesize or draw them. HMP has no hard-coded note limit. It renders PCM ahead of playback, so it handles ordinary files and Black MIDI files too dense for real-time synthesis.

![113-million-note Black MIDI rendered as sheet music](black-midi-sheet.png)

*Last Brutal Sister Flandre S, a Black MIDI with 113,547,979 notes in 515 tracks, played and engraved as sheet music in the browser.*

![3D falling-note view of the same Black MIDI file](3d-fall.png)

*The 3D Fall view of the same file: falling notes over a 3D keyboard.*

- **Sheet (default view):** five-line staves with automatic clefs, staff groups by channel, key and time signatures, optional chord symbols, repeat folding (including D.C./D.S. and coda) and stem lanes for overlapping voices. The score is inferred from the MIDI and is not a reconstruction of the composer's notation; complex rhythms and enharmonic spelling are approximate.
- **Score PDF:** *Save Score PDF…* exports the prepared score on A4 portrait pages with 15 mm margins.
- **3D Fall:** drag to rotate, right-drag to pan, wheel to zoom. Display time can be raised up to 15 seconds.
- **Output modes:** *MIDI Event Based Internal* (MIDI to event data to PCM; playback starts when the remaining synthesis is under 25 % of the duration) and *Wave Based Internal* (direct MIDI to WAV; starts at a 50 % threshold, recommended when event-based playback stutters). External MIDI devices use Web MIDI. The internal modes need no MIDI permission.
- **Dense files:** streaming track parsing, compressed event data and parallel synthesis in workers. *Skip Notation Details Threshold* keeps very dense scores fast: in a measure at or above it (minimum 50,000 notes) only the extra symbol analysis (staccato, accents, ornaments, fermatas, dynamics and pedal marks, slurs) is skipped; notes, rhythm, stems, flags and beams are engraved as in any other bar.
- **Cache:** a MIDI file cache from 500 MiB to 16 GiB, or a custom size from 16 MiB to 64 GiB. It is allocated only as needed.
- **Sound:** the built-in General MIDI bank, or your own SF2 file. Tuning: equal, Pythagorean or just intonation, with a reference frequency in Hz and optional auto modulation. Sampling rates 22050, 44100, 48000 and 96000 Hz.
- **Bundled SoundFont notice:** `assets/gm.sf2` is TimGM6mb by Tim Brechbill, distributed under GPL-2.0 according to the cited MuseScore/TimGM6mb notices. See [`assets/TimGM6mb-LICENSE.txt`](assets/TimGM6mb-LICENSE.txt). It is the default bank in both the production and development pages, and a separate third-party asset from HMP Web's source code.
- **Lyrics:** embedded MIDI lyrics (FF 05) and legacy text / Soft Karaoke (FF 01), shown at their MIDI times.

## Huge images

Huge-image formats open without a size cap. Metadata appears first, the interface stays responsive, and a temporary preview is replaced by full-resolution data as you look around.

![Huge TIFF image loaded and refined in HMP Web](image-load.png)

*A huge TIFF opened in tiles: the preview is refined in the background.*

- **TIFF, BigTIFF, PSD, PSB:** drawn in tiles with bounded memory. PSD and PSB show the saved composite; layers are not composed.
- **PNG, BMP:** a bounded-memory tile store.
- **GIF and animated WebP:** play, pause and a position slider.
- **JPEG:** tile decoding through an MCU-row index; progressive JPEG is spilled to OPFS (browser disk storage).
- **WebP:** lossless and lossy files (with or without transparency) use bounded memory with disk-backed rows; only animated WebP larger than the browser can play shows its first frame.
- **SVG:** paged, with a grid index. Memory is about 0.4 MB per MB of file, so very large SVGs still grow with file size.
- **Legacy Illustrator and EPS:** PostScript-based AI5-style files and EPS open in the 2D viewer. PDF-compatible AI files go through the PDF reader.

## Features by area

### Playback and analysis (audio and video)

Long and huge audio and video are read in segments. Half-gigabyte, three-hour MKV, TS, FLV, MOV, 3GP, MP4 and WebM containers have been tested.

![Audio spectrogram, effects and playlist](audio-effects.png)

*Spectrogram, effects and playlist.*

![Multichannel waveform view](assets/project-showcase/multichannel-waveform.png)

*Multichannel audio: channel-aware waveform view.*

![Video player with color controls](video-player.png)

*Video playback with color controls.*

- **Controls:** speed 10–500 %, pitch, volume, balance from −100 (left) to +100 (right), and a playlist with Normal, Shuffle, Loop and Repeat one.
- **File information:** embedded tags and album art, bookmarks per file, and recent files.
- **Spectrogram and waveform:** STFT window from 256 to 32768 samples with overlap; peak labels in Hz or note names (for example A4, C#5); log or linear frequency axis; a waveform (amplitude) view.
- **Analysis:** chords, key and BPM detected from the FFT (the *Show chords, key and BPM* option).
- **Equalizer and effects:** an FFT equalizer with drag points on a 20 Hz–20 kHz logarithmic axis (gain ±24 dB); noise reduction; chorus, stereo reverb and a compressor (threshold in dB, ratio); video color (brightness, contrast, saturation, gamma, hue).
- **Subtitles:** LRC, SMI, SRT, VTT, ASS and SSA, with a timing offset. Where the browser allows, the fix is written back to the subtitle file; otherwise a corrected copy is downloaded.
- **Vocal removal (File → Make MR (remove vocals)…):** HT-Demucs (`htdemucs`, MIT) on WebGPU, which needs shader-f16 support. The audio never leaves your device. Output is 44.1 kHz, 16-bit stereo WAV. The 126 MB model is downloaded once.
- **Audio to MIDI (Tools → Transcribe Audio to MIDI…):** estimates notes, up to 15 melodic instruments and channel-10 drums, using Dettato-derived ONNX models run through ONNX Runtime Web. The models are part of the site. Backends: WebGPU JSEP (default), WebGPU native, or WASM CPU. One run is limited to 30 minutes of audio.
- **Lyrics (optional):** tick *Transcribe lyrics (vocals)*. Whisper large-v3-turbo runs on CPU/WASM in a worker. Its speech model (about 760 MB) is downloaded once from Hugging Face and kept in the browser cache. Save the result as an LRC file with Tools → Save lyrics (.lrc)….
- **Singing voice (experimental; in Settings, *Singing voice (DiffSinger basic)*):** DiffSinger basic with the CHiAKi v1.8 voicebank, for MIDI lyrics in Korean, Chinese, Japanese or English.

### Media editor and Save As

![Media editor with timeline](assets/project-showcase/media-editor.png)

*The media editor: video, audio and still-image clips on a timeline.*

- **Media editor (Tools → Media editor…):** video, audio and still-image clips, trimming, time stretch, pitch and volume, keyframes (opacity, position, scale, rotation, volume; straight, hold or smooth), several video and audio tracks (add, rename, reorder, mute, solo, lock, hide), clip split/duplicate/link/freeze-frame/repeat, ripple/roll/slip trimming, fade handles and equal-power crossfades, titles and subtitles with fonts, outline, shadow and box, SRT/VTT import and export. Export WAV, or WebM (WebM needs WebCodecs and Opus encoding in the browser).
- **Editor wave 3:** colour tools and 16 filter presets (keyframable, per clip or adjustment layer, shared by preview and export), 20 transitions with duration and easing, SRT/VTT import up to 200,000 cues, aspect presets with background fill and fit/fill/stretch, export presets (resolution, fps, quality, estimated size/ETA, remembered), J/K/L shuttle with frame step, loop and I/O keys, media bin with OPFS-cached thumbnails, search, drag and drop and safe delete, waveforms, per-track dB faders, track normalize, and master/track level meters.
- **Editor range selection and zoom:** select a time range on the ruler or by typing mm:ss.mmm; cut, copy, paste, delete, ripple delete, split, loop and export-only-selection honour it. Timeline zoom by buttons, slider, Ctrl+wheel and +/- keys, fit all, zoom to selection; virtualised for thousands of clips.
- **Editor reverse, dB gain and normalize:** reverse a clip or range (sound and picture), gain in dB (-60..+24, -inf = silence), peak normalize and BS.1770-style integrated loudness normalize (K-weighted, gated, two-pass streaming).
- **Score editor (Tools → Score editor…):** a non-modal panel for writing music notation (staves, two or more voices, chords, rests, ties, slurs, beams, dynamics, lyrics, repeats and endings). Own file format `.hmpscore` (see `visual-viewers/score/FORMAT.md`), step entry by keyboard or mouse with an instant note preview, undo/redo, copy/paste, whole-score playback through the normal MIDI player, MIDI import and export, MusicXML 3.1 export, PNG/SVG of the page. Scores of any size open and can be edited (only the measures around the cursor are read; edits are kept as a small overlay and Save streams a new file in one pass, so the original is never touched and memory stays flat). Properties panel for every object, palettes for marks, loudness, tempo, words, lines (ottava, hairpins, pedal, trills), measures and staves, staff / page / mixer dialogs, box selection, drag to change pitch, overwrite mode, voices 1-8, and note entry from an on-screen piano, a MIDI keyboard (step or timed recording), typed note names, drum pads and guitar frets. Notation uses the Bravura font (OFL).
- **Expression generator and effects (Tools → Audio editor… → Expression):** GoldWave-style formulas. Make a waveform from an equation (`sin(2*pi*440*t)`) or change a sound with one (`x + 0.02*noise()`), with 46 templates (sine, triangle, sawtooth, square, pulse, white/pink/brown noise, sweeps, FM, DTMF, hiss, hum, tremolo, ring modulation, bit crusher, echo, flanger, filters, noise gate, stereo tools). The formula engine (`hmp-equation.js`) is a JavaScript port of the author's own [equationparser](https://github.com/hyon3000/equationparser) (Beerware), compiled to JavaScript and run in a worker chunk by chunk, so it works on very long files with progress and Cancel. The audio editor is a normal panel (not a pop-up), like the media editor.
- **Save As is a file converter:** it writes audio, video, image, CAD and document outputs from what you have opened.

### Capture tools (Tools menu)

- **Record audio:** source is the microphone or *Computer sound (loopback)*, where the browser allows it. Finished recordings can be added to the playlist.
- **Record video:** camera or screen capture. F2 starts and stops recording while the dialog is open.
- **Take photo:** camera or screen capture. Save the picture, or open it in the viewer.
- **Saving:** recordings are written to a local file as they are made, using the File System Access API when available, otherwise OPFS, otherwise an in-memory file with a warning above 200 MB.
- **Status:** experimental.

### Documents, CAD and 3D

![HWP document viewer](assets/project-showcase/hwp-layout.png)

*A Hangul (HWP) document as scrollable pages with bounded nearby-page rendering.*

![STL 3D viewer with playlist](assets/project-showcase/stl-3d-playlist.png)

*STL files open in the interactive 3D viewer from the same playlist as media.*

- **Viewers:** pages and sheets scroll; PDF and HWP also zoom. Drawings are not edited. Documents are edited **in place** (existing wording only, no layout or formatting tools, no separate editor window): plain text, source code, HTML and Markdown (any size; only the 400-line section you are typing in is loaded, and neighbouring sections follow as you scroll), and DOCX/DOCM/DOTX, PPTX/PPSX/POTX, ODT/ODP and HWPX (a click goes to the nearest paragraph on the page; Save As rewrites only the changed XML parts and copies the rest of the file unchanged; limit 24 MB of XML per part). **Click to edit:** click in the text and type (or select some text and type); Backspace, Delete, paste and Ctrl+Z / Ctrl+Y work at once, and a small "Edited — Save as…" note appears (Ctrl+S opens Save As). Closing or opening another file with unsaved edits asks once. Typing never touches the original file: edits are a small in-memory list laid over the untouched file, and Save As streams the original through that list once, so every byte outside your edits (encoding, BOM, line endings) stays identical. Files too large for this (for example DOCX parts over 24 MB) stay read-only with a one-line note. Edits are kept in memory with Undo/Redo/Revert all and are saved with Save As to a new file; the original is never changed. **Rebuild-on-save formats:** RTF, HWP, DOC, PPT and PDF can be edited the same way (click and type right on the page, Ctrl+Z / Ctrl+Y; one line at a time, no new lines yet). Save As does not patch the file, it writes a NEW one from scratch and says so first: RTF -> RTF, HWP -> HWPX, DOC -> DOCX, PPT -> PPTX, PDF -> PDF (some advanced formatting may be simplified; for PDF, Korean/Chinese letters need a font file you pick once, otherwise they become "?"). Limits: RTF 8 MB, HWP 6 MB, DOC 24 MB, PPT 48 MB, PDF 25 MB / 100 pages; above them the file stays read-only with a one-line note. WPS stays read-only. RTF files open in a formatted reader; Save As can also write them as plain text (TXT).
- **Notepad (plain text and source code):** the text editor works like Windows Notepad. Menus **File / Edit / View / Help**, a status bar (line, column, zoom, line ending, encoding), Find / Replace / Go to, Time/Date (F5), zoom, font and word wrap. **Tabs:** several documents open at once, each with its own unsaved edits, Undo history, cursor, scroll position, encoding and line ending (Ctrl+N or Ctrl+T new tab, Ctrl+O open in new tabs, Ctrl+PageDown / Ctrl+PageUp or Ctrl+Tab to switch, Ctrl+1 to Ctrl+9, Ctrl+F4 or the × on the tab to close; a dot on the tab means unsaved edits, and closing such a tab asks Save / Don't save / Cancel; some browsers keep Ctrl+W, Ctrl+T and Ctrl+Tab for themselves, then use the × and the File menu). Each tab holds only the 400-line section of its file that is on screen, so two or more huge files in tabs cost almost no extra memory. Unsaved edits of every tab are backed up in this browser and offered again the next time you open that file. **File > Reopen with encoding…** reads the file again decoded as UTF-8, UTF-16, Korean (CP949), Western (Windows-1252), Japanese (Shift_JIS), Chinese (GBK / Big5) or auto-detected (it asks first when the tab has unsaved edits). **Tab** inserts a tab (with several lines selected it indents them); **Shift+Tab** outdents the selected lines or removes one tab before the caret; Esc then Tab leaves the text box. Regular-expression searches that run over the end of a 400-line section into the next one (for example `\n` or `\s+`, up to 64 K characters) are found, and Replace / Replace all join the two lines. All keys are listed under **Help > Keyboard shortcuts** (or press `?` outside the text).
- **PDF:** PDF.js with scripting disabled. *Save original* keeps the file as it is.
- **Office files:** rendered by HMP's own page, sheet and slide renderers. They are not Word, Excel, PowerPoint or LibreOffice, and the layout is approximate.
- **Hangul (HWP, HWPX):** rHWP renders small files where possible. Layout is not original fidelity.
- **CAD and 3D:** DXF and DWG open as 2D drawings, with 3D solids where the file has them. Very large or complex drawings may show a partial geometry preview. STL opens in the 3D viewer.
- **KiCad and Gerber:** schematics, boards and Gerber/drill layers. Symbol libraries (.lib, .kicad_sym) can be selected together with a schematic.
- **Save As, PCB and picture conversions (own MIT code, loaded only when used):**

  | Open file | Save As also offers | What is kept / lost |
  |---|---|---|
  | KiCad board (.kicad_pcb) | **Gerber (zip)**: RS-274X/X2 layers (copper, mask, silkscreen, paste, outline) plus Excellon drill files, with CRC-32 ZIP | Tracks, pads, vias, zones, graphics and text (simple stroke font); net names go in as X2 attributes. No netlist file, no 3D models, custom-shaped pads become plain rectangles |
  | Gerber/drill layers (single file or the open set) | **KiCad PCB (.kicad_pcb)**: tracks, vias, pads in footprints, zones, holes, mask/paste/silk/outline graphics | Connections are rebuilt from touching copper and plated holes; X2 net/part attributes give real names, otherwise nets are Net-1, Net-2... Part values, footprint libraries and the schematic cannot be recovered; clear-polarity (LC) copper is read as drawn |
  | Raster picture (PNG, JPG, WebP, GIF, BMP, TIFF) | **Gerber artwork (.gbr)** and **SVG** (black and white trace, colour trace, or SVG with the picture embedded up to 20 MB) | Traced shapes are an approximation; pictures are reduced to 4000 px (Gerber) or 3000 px (SVG) before tracing, read in strips so memory stays small |
  | SVG / SVGZ | **PNG, JPG, WebP, BMP** at original size, a chosen width or a DPI (72 to 600), with transparent, white or custom background | PNG and BMP above 64 megapixels are written in strips (limit 400 megapixels); JPG and WebP are limited to 64 megapixels |

![Sheet mode and playlist](sheet-playlist.png)

*Sheet view of a MIDI file next to the playlist.*

- Password-protected files (Office including old .ppt, PDF, ZIP, OpenDocument…) open after you type the password; the password stays in memory only; password-protected RAR and 7z archives (up to 512 MB unpacked) open the same way and show a file list with a preview. Saving an edited Word, Excel, PowerPoint, OpenDocument or PDF file lets you set a new password (AES-256; leave it empty for none).

## Quick start

1. Open the site in a recent desktop browser (see [Browser support](#browser-support)).
2. Drop files onto the window, or choose **File → Open… (Ctrl+O)**. **File → Open Folder…** opens a folder.
3. **File → Tools ▸** holds Transcribe Audio to MIDI…, Recording… and Media editor….
4. Press **G** for Graphic settings, where the MIDI view switches between Sheet and 3D Fall. Open **Play menu > Play Settings…** for play settings.
5. **Help → View User Guide** opens the in-app guide.

On the first run the page can download its assets for offline use. If you open `index.html` straight from disk (file://), where browsers block file requests, a file-picker fallback lets you choose the needed files by hand.

### Keyboard shortcuts

Shortcuts work when no dialog is open and focus is not in a text field.

| Key | Action |
|-|-|
| Ctrl+O | Open files |
| Ctrl+P | Print the open document, picture or drawing (**File → Print…**); only the pages you choose are prepared |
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
| Firefox (recent, desktop) | Only headless Firefox has been tested so far |
| Chrome, Edge (recent, desktop) | Expected to work; not tested yet. Computer-sound recording and the File System Access features need them |
| Phones and tablets | Not tested |

Requirements:

- WebAssembly, Web Workers and Web Audio are needed for playback.
- WebGPU is needed for the default transcription backend and for vocal removal. Without WebGPU, choose *WASM CPU* for transcription. Lyrics always run on CPU/WASM.
- Camera, microphone and screen capture need a secure page (https or localhost).
- Opening from disk (file://) works for basic use through the file-picker fallback. The FFmpeg fallback and the singing voice need a web server.

### Known limits

- **Testing:** only headless Firefox has been tested. Chrome, Edge and mobile browsers are untested.
- **SVG:** memory grows with file size, about 0.4 MB per MB of file.
- **Illustrator:** legacy AI/EPS support has not been tested with real Illustrator files.
- **Offline:** the first-run asset download makes offline use possible, but the page is not a fully verified offline app. Downloaded models stay in the browser cache.
- **Memory:** the FFmpeg.wasm fallback is limited to 512 MiB. In-browser transcription is limited to 30 minutes of audio per run. Features that need decoded audio keep it in memory.
- **Document fidelity:** layouts are approximate. Word, Excel, PowerPoint, OpenDocument and HWP files are shown with HMP's own renderers, not the original applications.
- **Not rendered yet:** WPS/WPD, XLSB, VSD/VSDX and PUB are accepted by the file picker, but the current build has no renderer for them. Plain text, RTF, CSV/TSV, Markdown, HTML and source code files do open.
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
├── index.html               the app page (a copy of index_dev.html made at release): HTML plus a few early inline scripts
├── hmp-page-main.js         the main script of the page (one closure); hmp-main.css, hmp-page.css: the page's CSS
├── modules/                 app modules the page loads before the main script (singing, player, score, midi, ...)
├── workers/                 worker programs started by the page
├── hmp-*.js                 app modules: workers, recorders, media editor, segmented media, MIDI
├── hmp-coi-sw.js            service worker that adds isolation headers on static hosts
├── visual-viewers/          document, image, CAD and KiCad viewers; vendor/ holds PDF.js, rHWP, LibreOffice files
├── ffmpeg/                  FFmpeg.wasm core (GPL-2.0-or-later) and HMP's glue module
├── ort/                     ONNX Runtime Web for transcription
├── assets/                  demucs (vocal removal), lyrics (Transformers.js), chiaki (singing), fonts (Bravura)
├── *.onnx                   transcription models (about 246 MB in total)
├── licenses/                GPL-2.0, Apache-2.0 and ONNX Runtime license texts
├── license                  MIT OR Beerware
├── CONTRIBUTING.md          rules for contributors (read this first)
└── THIRD_PARTY_NOTICES.md   third-party notices (and visual-viewers/THIRD_PARTY_NOTICES.md)
```

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before you change anything. In short: a file larger than the computer's hardware capacity must always open; opening a file must use close to constant memory, and you must measure it; the app stays a static site; heavy loops go to WebAssembly, SIMD, workers and WebGPU when that is measurably better; and HMP's own code stays MIT, so GPL code is never mixed into it. Extra features for small files are welcome as long as they never stop a huge file from opening.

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
| fast-formula-parser (spreadsheet formulas) | Formula results in the spreadsheet grid | MIT; bundled Apache-2.0 and MIT parts ([MIT](licenses/fast-formula-parser-bundle-MIT.txt), [Apache-2.0](licenses/fast-formula-parser-bundle-Apache-2.0.txt)) |
| General MIDI SoundFont `assets/gm.sf2` (TimGM6mb, Tim Brechbill) | Default sound | GPL-2.0 ([assets/TimGM6mb-LICENSE.txt](assets/TimGM6mb-LICENSE.txt)) |

**SoundFont:** the default bank, in the production page as well as the development page, is TimGM6mb (GPL-2.0, `assets/gm.sf2`), a separate data asset that keeps its own license; keep its license file with any copy.

**Developed by hyon3000.** Issues and questions: [GitHub Issues](https://github.com/hyon3000/hmpweb/issues).

Portable Windows/Linux apps (double-click, no install): `bin/`; source in `native_glue/`.
