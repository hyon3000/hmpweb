# Audio editor UI review

Scope: the audio editor (`hmp-audio-edit.js`), the long audio editor (`hmp-audio-long.js`), the effect registry panel
(`hmp-audio-dsp.js`), the corner spectrogram (`hmp-audio-specpanel.js`), the Equalizer and curve editors
(`hmp-eq-editor.js`, `hmp-curve-editor.js`), the Applied effects panel (`hmp-audio-oplog.js`) and the markup/CSS they inject.
Method: driven in headless Firefox with a generated 8 s stereo WAV and a 3-minute WAV (long editor), screenshots at
1280x800 (and 1280x1000) and at 360x640 (Firefox clamps the window to about 450 px wide), before and after the fixes.
The recording dialogs were only read, not driven (no microphone in headless Firefox).

## What works well

- One clear dark panel; every control has a plain-English label and units where it matters (dB, Hz, s).
- The waveform has a real amplitude scale, per-pixel peaks, sample-level zoom, snap-to-quiet-points, and wheel zoom on three zones (picture, scale, ruler).
- Effects have a one-line description, Preview and Hear original, and every edit says "Undo is available".
- Applied effects panel: removing or switching off a step re-applies later steps, shows a toast with Undo, and keeps the old state if a step fails. Trash and eye buttons have tooltips and aria-labels.
- Equalizer and curve editors have edit boxes, +/- buttons, Reset, and friendly parse messages ("Please type a frequency such as 440, 1200 or 1.2k.").
- Bad files give a friendly status line (no raw errors); unsaved work asks before closing; Esc leaves a field first, then closes.

## Problems

Severity: H = hurts everyday use, M = confusing or ugly, L = polish. Status: fixed / left.

### Layout and visual hierarchy
1. H - At 1280x800 the scrolling work area was only about 250 px high: three toolbar rows, a 170 px spectrogram row and the transport bar eat the rest, so the effects are far below the waveform and the waveform scrolls out of view while you adjust a setting. **Partly fixed**: waveform height now follows the window (`clamp(150px,30vh,260px)`), the spectrogram starts folded on windows shorter than 760 px and its default height is 140 px (work area 248 -> 406 px). **Left**: a real fix is to dock the effect settings beside or under a pinned waveform (a layout change, not polish).
2. M - Big empty dark block to the left of the spectrogram (the panel was 38 % wide and right-aligned). **Fixed**: it is full width by default, so its time axis lines up with the waveform. A size the user dragged is still remembered.
3. M - White strips at the right and bottom of the work area: light scrollbar tracks on the dark panel, and a 2 px sideways overflow (default margin on the scroll slider) that created a horizontal scrollbar. **Fixed**: `color-scheme:dark` + `scrollbar-color`, slider margin set to 0.
4. M - An empty black 240x30 box in the toolbar with no label (the live spectrum meter). **Fixed**: hidden until something plays (space kept, so nothing jumps).
5. L - Equalizer and curve editors are bright white boxes in a dark panel. **Left** (shared with Play Settings, which is light).
6. L - The key help is a 4-line wall of text above the effects and was incomplete (no Home/End, Ctrl+Shift+V, wrong "Ctrl+X/C/V/Z/Y/A"). **Fixed**: rewritten in two short paragraphs with the correct list.
7. L - Spectrogram axis labels "10k" and "5k" overlap at the top. **Left**.
8. M - At 450 px wide the page's welcome text (760 MB Hugging Face note) shows through under the transport bar while an editor is open. Not the editor's markup; **left** (page level).

### Labels, wording, consistency
9. M - "Apply to selection" was wrong when nothing is selected (it applies to the whole sound) and for whole-file effects. **Fixed**: the button reads "Apply to whole sound" in those cases.
10. L - Short vs long editor wording differed: "Open audio file…" / "Open sound file…", "Region from selection" / "Make region from selection", "Loop from selection" / "Set loop from selection", "Remove all markers" / "Remove all". **Fixed** (long editor now matches; "Remove all markers and regions").
11. L - Applied effects ranges used "00:04.8 - 00:06.9" (hyphen) while the rest uses an en dash. **Fixed** (en dash). **Left**: that panel still writes times as `00:04.8` while the rest writes `0:04.829` (seconds vs mm:ss formats differ; a shared formatter is a small refactor).
12. L - Equalizer boxes showed "-" as a placeholder. **Fixed**: "pick a point".
13. L - The error for a file that cannot be decoded suggests "File > Save As", which does not help for a damaged file. **Left** (wording is acceptable; a better hint needs format detection).

### Button grouping, ordering, discoverability
14. M - Most buttons had no tooltip; Zoom in/out tooltips were just "+" and "-". **Fixed**: tooltips with shortcut keys for Open, Undo, Redo, Save, Close, Play, Stop, Cut/Copy/Paste/Delete, Keep only selection, Duplicate, Make silent, Insert silence, Select all, zoom buttons, Preview, Hear original, Apply, Add to chain, Cancel.
15. M - Save options (bit depth, dithering) sit in a collapsed section far below the Save button; Analyze, Markers, Generate, Batch are all collapsed. **Fixed** only the signpost (Save tooltip says where). **Left**: the folding itself (keeps the first screen calm).
16. L - Short editor picks effects from a dropdown, the long editor shows a button grid; Expression is both a dropdown entry and a separate panel. **Left** (different, deliberate layouts).
17. L - Generate: "End frequency" stays enabled while "Sweep" is off. **Left**.

### Keyboard, mouse, touch
Shortcuts (waveform focused): Space play/stop, arrows move, Shift+arrows select, Ctrl+arrows move by 10x more, +/- zoom, Home/End, Delete/Backspace delete, M marker, Ctrl+X/C/V, Ctrl+Shift+V mix paste, Ctrl+A, Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z. Mouse: drag selects, Shift+click extends, wheel zooms (picture/scale/ruler zones), Shift+wheel scrolls, double-click on the left scale resets height, drag on the scale pans height.
18. M - Ctrl+Z / Ctrl+Y only worked when the waveform had focus (after pressing a button they did nothing). **Fixed**: they work anywhere in the editor except while typing in a field.
19. M - In the Equalizer, clicking a point deletes it (so you cannot just select a point to type exact values; you must drag). **Left**: same editor as Play Settings; a safer click-selects / Delete-removes model should be done for both together.
20. L - No right-click menu and no double-click action on the waveform (select all / select a region would be natural); long press on touch is not used. **Left** (new features).
21. L - Ctrl+Y after "Undo" of a removed step does nothing (that undo has no redo). **Left**.

### Feedback, busy states, validation
22. M - Disabled buttons never said why. **Fixed**: tooltip adds the reason ("Select a part of the sound first.", "Copy or cut something first.", "Nothing to undo.", "Open a sound first.", "Please wait for the current job to finish.").
23. M - Long editor: "Make silent" was enabled with no selection and did nothing, unlike the short editor. **Fixed**.
24. L - Load/Delete preset with nothing chosen did nothing, and Delete wrote an empty key. **Fixed**: "Choose a preset from the list first.", plus "Deleted the preset ..." feedback.
25. L - Preset naming and "Split at silences" use the browser `prompt()`. **Left** (needs a small in-page dialog; works everywhere, no dead ends).
26. L - Preview plays only the first 8 s of the range (the status line says so). **Left**.
Progress bar + Cancel appear while an effect runs, and cancelling says "Nothing was changed."

### Defaults and reset
27. M - No way to put an effect's settings back to the start except the Equalizer's own Reset. **Fixed**: "Reset settings" button next to Presets (also flattens the Equalizer).

### Accessibility
28. M - Slider + number pairs in effect settings had one label for two inputs, so the number box had no name. **Fixed**: slider "<name> (slider)", number "<name>".
29. L - Progress bar, spectrum canvas, file chooser for Batch and the generator list had no accessible name; the meter was announced. **Fixed**.
30. L - Keyboard focus ring was the browser default (hard to see on the dark panel). **Fixed**: 2 px light-blue outline on buttons, summaries, selects, inputs.
31. L - Contrast: dim text `#9aa` on `#1b1d22` is about 6:1 (fine); disabled buttons at 45 % opacity are intentionally weak. **Left**.

### Responsiveness, performance, z-order
32. M - On 450 px wide screens the three toolbars take almost the whole first screen, the waveform needs a scroll. Layout does not break (no overflow, panel stacks under the waveform). **Left**.
33. L - Performance: wheel zoom and playback redraw the canvas on every event; peaks are cached for zoomed-out views, so redraws stayed well below a frame on the test files. Not measured on very long or weak devices. **Left**.
34. L - The editor is a docked panel (not modal), so z-order is clean: the long editor and the media editor close it first. No overlapping dialogs were found.
35. L - The effect settings are inline, so there is no OK/Cancel pair to compare with the score editor's dialogs; Esc leaves a field, then closes the editor (asking first if there are unsaved edits). **Left** (consistent inside the editor).

## Summary

Fixed: 23 items (2, 3, 4, 6, 9, 10, 11 (part), 12, 14, 15 (part), 18, 22, 23, 24, 27, 28, 29, 30, 1 (part), plus the small items listed in 10 and 14).
Left: 14 items, each with its reason above.

Files changed: `hmp-audio-edit.js`, `hmp-audio-long.js`, `hmp-audio-specpanel.js`, `hmp-audio-oplog.js`, `hmp-eq-editor.js`. Audio processing code (`hmp-audio-dsp.js`, workers) was not touched.
