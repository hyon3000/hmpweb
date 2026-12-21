# Video editor UI review (v219 -> v220)

## What counts as "the video editor" today

There is no single "video editor" window. Three layers exist, and this review covers all three:

1. **Media editor** (File > Tools > Media editor...; `hmp-media-editor.js/.css`, `hmp-editor-*.js`). This is the real timeline editor: video/audio/photo clips, several tracks, trim/split/ripple/roll/slip, speed/pitch/volume, keyframes, 16 filter presets + colour tools, transitions, titles and subtitles (SRT/VTT), aspect presets, J/K/L shuttle, range selection, export to WebM / WAV / PNG.
2. **Video player and its dialogs** (main window). Controls bar (Open/Play/Stop/Replay/<</>>/Next/Playlist/Bookmarks, seek bar), Play > menu (speed, pitch, volume shortcuts), **Play Settings** (speed %, pitch, volume, balance, chorus, reverb), **Settings > Graphic** (video colour: brightness/contrast/saturation/gamma/hue; video transform: rotation, horizontal/vertical size; each with a "..." time-graph button), A/V sync (`hmp-video-sync*.js`, automatic, no UI), reverse/negative speed through the FFmpeg decoder, Save As / Export WAV.
3. **Recording tools** (File > Tools > Recording...): Record video (camera or screen, region crop, F2), Take photo, Record audio. After Apply, recording runs in the main player.

Not present: a standalone crop/trim/convert tool outside the Media editor (convert is Save As), no caption overlay controls other than Settings > subtitles and the editor's Add title / Add subtitle.

Method: headless Firefox (selenium), synthetic WebM (VP8+Opus, 8 s), H.264 MP4, a truncated WebM, a text file, a 30 min low-bitrate WebM; screenshots at 1280x800 and at the minimum Firefox window (450 css px wide; 360 is not reachable in headless Firefox, layouts use the same breakpoints). Player frame pacing while playing: median 17.1 ms, p95 17.2 ms, max 17.5 ms (60 fps, no jank). Editor and player both ran without console errors in these flows.

## What works well

- Player is smooth (60 fps pacing), the controls bar wraps cleanly to two rows on a narrow screen, menus show shortcuts next to each item.
- Friendly states: Play/Pause label toggles, "Loading FFmpeg decoder (32 MB, first use only)..." when reverse needs the decoder, "No camera and microphone was found. Connect one and try again." in the recorders, text file in the editor: "Choose an audio, video or image file."
- Media editor: clear panel structure (bin / preview / inspector / timeline / export), many tooltips with the key shown ("Jump to the start (Home)"), status line with aria-live, cancel button during export, estimated size and time before export, Undo/Redo, workspace save.
- Esc closes the Media editor, Recording and Graphic dialogs.
- Colour and filters are live in the preview and the same code draws the export ("shared by preview and export").

## Problems found

Severity: H = clearly broken, M = confusing, L = polish. Status: **fixed** or left (reason).

| # | Sev | Area | Problem | Status |
|---|-----|------|---------|--------|
| 1 | H | Layout | Settings > Graphic, Video color and Video transform: the value readout (`100`, `1`, `0`, `0 deg`) was an orphan line below or beside the wrong row (Gamma's "1" appeared next to Hue; "0" next to Reset color). Rows were ragged. | **fixed**: rows are a 4-column grid (label, slider, number, "..."); the duplicate readout is hidden because the number box already shows the value |
| 2 | M | Units | Video colour labels had no units (Brightness, Contrast, Saturation, Hue, Rotation) while size had "(%)". | **fixed**: Brightness (%), Contrast (%), Saturation (%), Hue (deg), Rotation (deg) |
| 3 | M | Tooltips | The "..." buttons next to every slider (change over time) had only an aria-label, no tooltip; a plain "..." means nothing to a new user. | **fixed**: tooltip "Change brightness over time (opens a graph)" etc. (Play Settings and Graphic) |
| 4 | H | Editor layout | White scroll tracks on the dark editor and a white strip at the bottom/right of the "Selected clip" panel (light native scrollbars, plus a horizontal scrollbar). | **fixed**: `color-scheme: dark` + `scrollbar-color`, inspector no longer scrolls sideways |
| 5 | M | Editor layout | "Picture fade" and other selects in the inspector were wider than their cell and were cut off ("Fade out to the track belo..."); "Background" select poked out of the panel at narrow width. | **fixed**: selects are `width:100%; min-width:0` |
| 6 | M | Editor layout | "Re-fit clips when the shape changes": the checkbox sat on its own line below the text (grid label). | **fixed**: checkbox and text on one line |
| 7 | L | Editor feedback | Transport row read "Speed:" with an empty value and the real value ("Paused") on the next line. | **fixed**: label and value stay together |
| 8 | M | Accessibility | Editor colour and look sliders (about 18) had no accessible name: the `<label>` wraps an `<output>` first, so the label belongs to the output, not the slider. | **fixed**: `aria-label` on each slider |
| 9 | M | Focus | After Esc or Close in the Media editor / Recording dialog, focus fell to the page body (keyboard users lost their place). | **fixed**: focus goes to the File menu title |
| 10 | M | Wording | Record video messages said "Press Start recording" but the button is called **Record**. | **fixed**: messages now say "Press Record" |
| 11 | M | Layout | Record video dialog: the camera preview was up to 55 % of the window height, pushing Apply and Close below the fold on a 714 px high window. | **fixed**: preview capped at 300 px inside the dialog (unchanged in the player recording mode) |
| 12 | M | Help | No keyboard shortcuts for the Media editor were listed in Help (J/K/L, comma/period, I/O, S, M, X, Delete). | **fixed**: one sentence added to the Media editor entry in Help |
| 13 | M | Errors | A damaged or truncated video (broken.webm) is accepted by the editor ("1 clip(s) added.") and by the player ("Loaded: broken.webm - Video", 0:08) but shows only black. No friendly "this file looks damaged" message and no automatic fallback offer. | left: needs a decode probe at load time (behaviour change; risk to huge-file path). Proposed: after the first frame fails to decode within ~3 s, show "This video could not be shown. It may be damaged; trying another decoder..." and try the WASM fallback |
| 14 | M | Preview vs apply | The player's Graphic colour/transform is applied to the preview and to Save As "Apply supported effects"; Play Settings says "Changes apply immediately." but Graphic does not say whether exports include it. | left: wording across dialogs; proposed: one line under Video color: "Shown while playing; included when you Save As with effects." |
| 15 | M | Discoverability | Video colour lives under **Settings > Graphic** (also "CAD / 3D graphics", "Sheet staff groups" in the same dialog, hidden by media type); speed/pitch are under **Play > Play Settings**. A video user would look in neither. | left: moving controls is a redesign. Proposed: add "Video color..." as a Play menu entry that opens Graphic |
| 16 | M | Shortcuts | `-` is speed UP and `=` is speed DOWN (Help and Play menu agree, but both are the opposite of the usual meaning). `9`/`0` pitch up/down; Esc = Stop (also when closing a menu with playback running) . | left: existing behaviour that users may rely on; Help text is accurate |
| 17 | M | Gestures | The player's picture ignores mouse input: no click to pause, no double-click for fullscreen (a click on the picture did toggle Play in one test, double-click did not enter fullscreen; fullscreen is only the small square button). No wheel seek/volume. | left: new gestures are a feature. Proposed: double-click picture = fullscreen |
| 18 | L | Layout | The file-name/status overlay (top-left) draws white text over bright video with no backing; the time is shown twice (overlay and controls bar). | left: overlay is shared with audio/MIDI views; proposed: soft text shadow |
| 19 | L | Layout | Recording dialog shows two title bars with two close buttons (host "Recording x" and tool "Record video x"). | left: structure is shared by the audio/photo recorders |
| 20 | L | Wording | "Apply" in Record video really means "Start using these settings in the player"; Play Settings labels are lowercase and inconsistent ("speed (-500~500)", "pitch (semitones)", "Sound balance 0"). | left: tests and docs refer to these ids/texts; proposed: "Use in player", "Speed (%)", "Pitch (semitones)" |
| 21 | L | Editor | Timeline track heads: with several tracks the bottom audio track head (name + fader) is clipped by the 360 px timeline scroll box; it scrolls but looks cut. | left: lane geometry is computed in JS |
| 22 | L | Editor | Nested scrolling: the whole dialog scrolls and the inspector scrolls inside it (max 500 px). On a short window the Selected clip panel shows only about 5 fields at once. | left: redesign |
| 23 | L | Editor | Two buttons for similar things: "Delete" / "Ripple delete" (clip) and "Delete (leave gap)" / "Delete and close gap" (range); "Forward"/"Backward" (z-order) vs "Forward (L)" (playback). | left: wording change across tooltips; proposed: "Bring forward"/"Send backward" |
| 24 | L | Player | Seek bar has `aria-label` "Position" but no current-time text for screen readers; Play/Stop etc. have no tooltips (text is visible, fine). | left |
| 25 | L | Long video | A 30 min 320x180 WebM opens as a normal player and plays; no special long-file UI needed. No problem seen. | ok |

Not found (checked): overlapping buttons in the player bar, z-order problems between the editor and the main bar (the main bar stays reachable under the editor, intended), fullscreen overlay breakage, Enter/Esc inconsistencies in dialogs (Esc closes all of them; Enter has no default action in the editor panels).

## Keyboard shortcuts (all found)

Player: Space play/pause; P or 1 play; A or 2 pause; S or 3 stop; R or 4 replay; Right or 7 skip 10 s; Left or 8 back 10 s; Up/5 volume up; Down/6 volume down; `-` speed +10 %; `=` speed -10 %; 9 / 0 pitch +1 / -1 semitone; G Graphic; I background picture (MIDI); Esc stop / close menu; Ctrl+O open; Ctrl+P print; F2 record video start/stop.
Media editor: J reverse (press again faster), K pause, L forward, P play in-to-out, comma / period one frame back / forward, Up/Down previous/next cut, [ and ] previous/next marker, Home/End, I / O set in/out, Ctrl+I / Ctrl+O clear in/out, S split, Ctrl+D duplicate, M marker, Z zoom to selection, + / - zoom, 0 fit, Ctrl+A/C/X/V, Delete (range), Shift+Delete (ripple), X remove clip, Esc clear selection / close, Ctrl+Z / Ctrl+Y undo/redo.
Conflict notes: digits 1 to 6 are remapped to player keys everywhere outside text boxes; Up/Down mean volume in the player but "previous/next cut" in the editor (separate contexts, no clash).

## Files changed

- `index_dev.html` (tiny anchored edits): Video colour CSS and labels, "..." tooltip, focus return in `hmpTools.close`, Help sentence.
- `hmp-media-editor.css` (appended block "v220 video-editor polish").
- `hmp-media-editor.js`: transport "Speed:" grouping, aria-label on colour/look sliders.
- `hmp-rec-video-dev2.js`: "Press Record" wording, preview height cap.

Cache-busting: these three files are loaded in `index_dev.html` without `?v`; add `?v=220` to `hmp-media-editor.css`, `hmp-media-editor.js`, `hmp-rec-video-dev2.js` and set the title to v220.

## Tests re-run

`test-audio-curves.cjs` passes. `test-playback-graph-ui.cjs` fails before and after (it extracts code from `index_dev2.html` and hits `ReferenceError: player is not defined`; unrelated to these edits). `test-playlist-autoadvance.py` could not run here (Marionette "failed to decode response" / test files missing under heavy shared load). The player, Graphic dialog, Recording dialog, Media editor (import, select, export start, Esc/focus) were re-driven by hand in headless Firefox after the fixes; screenshots checked at 1280 wide and 450 wide.
