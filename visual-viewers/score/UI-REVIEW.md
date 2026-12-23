# Score editor UI review (found issue -> fix, or left as is because ...)

Method: read score-panel*.mjs, score-dialogs.mjs, score-staves-ui.mjs; drove the editor in headless Firefox and looked at screenshots.

## Fixed
- Two buttons both called "Properties" (side panel toggle and the new object settings) -> toggle is now "Details panel", the new one "Object settings…".
- Long dialogs with a live preview (key signature, tempo, volta) pushed OK/Cancel off the screen -> dialogs are a flex column, only the form scrolls (CSS in hmp-score-edit.js).
- "Show this staff" select in the staff dialog -> "Visible" (same word as every other object).
- Every control dialog (tempo, time, key, bend, bar, volta, navigation, hairpin) now has the same "Visible" checkbox when you change an existing object.
- Hide / Hide + mute / Unhide tooltips and the "Show hidden" status now mention the shortcut (H, Shift+H) and the Visible checkbox.
- Help line was missing the new shortcuts -> added right-click, Menu key, Shift+F10, Enter, long-press, H / Shift+H, Esc.
- Right-click on an object had no function outside the arm-to-delete tool -> context menu (Properties, Cut, Copy, Paste, Delete, Hide, Select similar), chooser list where objects overlap.
- Hidden bar lines were dropped in the view (changed accidental reset) -> drawn invisible instead.

## Second pass (fixed)
- Hidden key / time / tempo: with "Show hidden" on (edit mode) they are drawn grey (view copy carries `ghv`, engraver `ghosted()`); in view mode they are absent. The ghost only shows on the bar that owns the hidden mark (a hidden key that is only carried on a later system start stays hidden there).
- Quarter-tone hint: the teal fill (close to the blue selection colour) is replaced by three small grey dots under the other heads of a quarter-tone chord. Prints and page exports never draw it (`mtHint = false`). Changes existing output only for chords that mix quarter tones with plain heads (render version +1).
- Drag consistency: Esc now cancels a drag of notes, of a box selection and of a placed control object (it was swallowed before: Esc cleared the selection instead). Shift while dragging notes moves by semitones instead of scale steps. Status texts name both keys.
- Esc with the object menu open used to clear the selection and leave the menu open; the menu now closes first, focus returns to the score. Esc also stops an armed control tool (it did not reach it before).
- Narrow screens (360x640 checked in Firefox): toolbar rows scroll sideways instead of wrapping into six lines that hid the score; the details panel sits under the score; the tool palette wraps and scrolls; the scroll slider is horizontal; the long keyboard help is hidden (it is for keyboards); popups are 96vw wide with one-column forms.
- Long-press (touch events, 900 ms hold) opens the object menu and the menu stays open after the finger lifts.
- Keyboard: Menu key and Shift+F10 on a selection open the object menu (checked); Esc closes it; Ctrl+Alt+M opens the measure dialog and Esc returns focus to the score. The help line now lists Ctrl+Alt+2..9, Ctrl+Alt+M, Ctrl+R and the Shift-drag.
- Accessibility: sharp / flat / natural buttons got aria-labels (no other button lacks text, label or title); focus returns to the score after any popup closes; visible focus ring on buttons, selects, inputs and the score.
- Measure numbering: `nocnt` / `mno` / `mst` / `mmb` are honoured by the engraver (see FORMAT.md); `sb` / `pb` were already honoured (line break in scroll view, page break in page view and exports).

## Left as is
- Hidden parts of a note (`hx`) are not ghosted in edit mode (they are properties inside the note, not separate marks).
- Alt = copy-drag: notes do not have a copy-drag, so control objects do not either. Shift = free placement is not possible for control objects: they live between events, so they always snap to a note boundary (the status line says so).
- Numbering after edits in a HUGE (streamed) score: `nadj` in later keyframes is refreshed by normalisation (save and reopen); in memory scores it is refreshed at once. Inserting or deleting bars does not refresh it until then.
- Themes: the editor has one dark skin and the score paper is white (the "inverted" view option is the only alternative); nothing to switch.
- Ctrl+Alt+digit is AltGr+digit on some keyboards; it only acts while the score canvas has focus, so typing in text boxes is not affected.

## Left as is (first pass)
- Dynamics… exists in the toolbar, the Loudness tab and the Controls tab: intentional shortcuts to the same dialog, same label and tooltip.
- Clef cannot be hidden (not requested; it defines where notes sit).
- Accidental palette buttons show empty boxes in the test page because the Bravura font is only loaded by the full app page; not a bug in the app.
- Keyboard conflicts: + - = * / stay accidentals, 1-7 lengths, letters A-G notes; no new single-letter shortcuts were added. Delete and Backspace both delete everywhere.
- score-panel.mjs vs score-panel-ctl / -acc: naming is already split by feature; no dead code found that is safe to remove.
- No Korean or mixed-language text found in score modules.

## Critique 2026-12-21
Method: all tabs, toolbar, details panel, dialogs (Dynamics, Mixer, Export, Page, Info), empty / new / loaded states driven in headless Firefox at 1280x800 and 360x640 with tests/all-features.hmpscore; code read of score-panel*.mjs. Fixes made at the end are marked **fixed**.

**What works well:** plain-English labels and "…" on every dialog opener; every dialog has OK / Reset / Cancel in one footer row; friendly say() messages with no raw errors; armed note length shows a yellow hint line and a highlighted button; hidden objects ghost; the chord strip is collapsible and remembers its state; Esc, focus return and the object menu are consistent.

### Problems (severity H/M/L)
1. H, layout: opening a tall palette (Edit tools, Controls) left the score canvas at its old size, so it painted over the details panel, scroll slider and chord strip. **fixed** (`.se-wrap{overflow:hidden}`).
2. H, narrow layout: with a tall palette the toolbar rows were squeezed to about 18 px and their text clipped. **fixed** (`.se-bar{flex-shrink:0}`; Edit tools palette max height 34vh -> 26vh so the score keeps room).
3. H, mode: nothing always-visible said what a click does (select, add notes, grace entry, overwrite, voice). **fixed**: a blue chip left of the status line ("Select / type", "Adding eighth notes", plus Overwrite / Grace entry / Voice n); updates with every toolbar change.
4. M, help: the Help line was a 12-line wall of text that took a third of a laptop screen and read "R tremolo strokes ... A arpeggio" as plain keys (R is rest, A is a note). **fixed**: collapsed "Keyboard and mouse help" with groups (Enter notes, Move and select, Change, Ornaments with "Alt+Shift+letter", Grace notes, Edit tools, Object settings). It now also lists the previously undocumented Alt+R, Alt+1..8, Tab / Shift+Tab, Ctrl+A, Ctrl+S, Ctrl+Up/Down, PageUp/PageDown, wheel zoom, Ctrl+Shift+Z.
5. M, wording: Edit tools tab showed duplicate labels ("Transpose By interval", "Length Force length", "Select Select similar"). **fixed** (groups renamed Pitch / Rhythm / Selection).
6. M, naming: tabs "Edit" and "Edit tools" were indistinguishable; Edit tab had "Size" (it is a zoom). **fixed**: tab text "Quick edit" (id `edit` unchanged), "Size" -> "Zoom" with tooltip; "Loudness and tempo" -> "Loudness, tempo" so the tab row stays on one line at 1280. Grace tab: entry buttons and convert buttons shared names (Appoggiatura, After-grace) -> "Type new notes as: ..." versus "Set to appoggiatura / slashed / after-grace". "Sharp <-> flat spelling" -> "Swap sharp / flat spelling".
7. M, first run: the empty "New" status was terse and mentioned bar lines before notes. **fixed**: "Click a note length (Quarter, Eighth ...), then click the staff ... or click the staff and type A to G." Start status now says what New / Open / Import do.
8. M, accessibility: tabs had role=tab but no aria-selected / aria-controls; the details panel was labelled "Properties" (the button says "Details panel"). **fixed**.
9. L, Export dialog: staff tick-boxes wrapped away from their names ("Guitar [x] / Slash"). **fixed** (nowrap labels). "Click adds notes" gained a tooltip.
10. M, keyboard: Tab / Shift+Tab inside the score switched voice, so keyboard users could not Tab out of the canvas. **fixed**: Tab and Shift+Tab are no longer captured (the browser moves the focus; the score is a Tab stop with a visible focus ring). Bar navigation is Ctrl+Left / Ctrl+Right (and the ◀ Bar / Bar ▶ buttons); voices stay on Alt+1..8.
11. M, tab bloat: 11 tabs; Marks / Ornaments / Grace overlap; Controls vs Loudness vs Measure all place objects. **fixed**: six tabs — Notes and marks (articulation + ornaments + grace, three titled sections), Dynamics and tempo, Text and lines (words + every line, hairpins moved to Dynamics), Bars and repeats (Measure + Controls), Staff and voices, Edit (Quick edit + Edit tools). Old tab ids (grace, orn, lines, controls, tools) still open the right tab (`TAB_ALIAS`). Breath / caesura / fermata objects of the Words tab are gone because the Ornaments section does the same on the selected notes; the Controls “Tempo…” is now “Tempo ramp (click to place)…” (it is a different dialog from the Tempo… of Dynamics and tempo).
12. M, duplicates: **fixed**. Dynamics… is only in the toolbar (the Loudness and Controls copies are gone; the tab says where it is); Hairpin levels… only in Dynamics and tempo; Quick edit lost Cut / Copy / Paste / Delete (keys, toolbar Delete, right-click menu) and “Transpose by…” (Edit tools → Pitch has the exact-interval one); Ornaments lines moved into Text and lines (merged, no repeats); the Marks tab no longer repeats what Ornaments offers or the Grace note select. The Controls “Bar lines: Automatic / Manual” button is now “Place bar lines by hand: Off / On” so it is not confused with the new Bar lines switch (Typed / Automatic).
13. M, vertical space: toolbar (4 rows) + tabs + palette + chord strip + status leaves about 200 px of score on a 720 px window. **left**: proposed collapse the staves row into the Staff tab and make the chord strip collapsed by default.
14. L, consistency: **fixed**: every palette button has one size (13 px text, 28 px high; 40 px on narrow screens) and sections are titled.
15. L, dialogs: Export footer says Export / Close while Dynamics, Page, Info use OK / Cancel and Mixer uses Done; Dynamics table lacks sffz, sfp, fz although the Loudness tab offers them. **left**: Export is an action dialog (no changes to cancel); the dynamics table is part of the file format.
16. L, no live preview in the Dynamics dialog except per-row Play; Reset exists. **left**.
17. L, narrow (360x640): rows scroll sideways and the details panel sits under the score; the toolbar still needs about three swipes to reach Close. **left**: proposed move Close into a fixed corner. Help is hidden on narrow screens by design.
18. L, scroll feel: render is rAF-coalesced; not measured with a very long score in this pass. **left**.
19. L, code: score-panel*.mjs mix module names (panel-ctl, panel-acc, panel-orn, panel-grace use `X` context objects; panel-tools and panel-export use `{dlg,getEd,run}`); `Edit` tab palette is still inline in score-panel.mjs. **left**: report only; refactor is not low-risk.
20. L, Mixer: all staves show the same default sound for a fresh import; unrelated to layout. **left**.

### Shortcut map (score canvas focused)
Notes: A-G, Shift+letter (chord), 1-7, ., R/0, + - = * /, T, S, Insert, Alt+R, Alt+1..8, | (end the bar). Tab / Shift+Tab leave the score. Move: arrows, Ctrl+Left / Right (bar), Ctrl+Up/Down, Enter, PageUp/Down, Home/End not used. Edit: Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z, Ctrl+X/C/V, Ctrl+A, Ctrl+S, Delete / Backspace, H / Shift+H, Space, Esc. Ornaments Alt+Shift+T M P N I R A F B C. Grace Alt+G, Alt+Shift+G, Ctrl+Shift+G, Ctrl+G. Edit tools Ctrl+Alt+2..9 (+Shift), Ctrl+Alt+M, Ctrl+R. Menu: Enter, Menu key, Shift+F10. Conflicts found: none functional (Alt+digit voice vs Ctrl+Alt+digit interval are separated by Ctrl); Ctrl+S / Ctrl+R / Ctrl+A can also be browser shortcuts, they are intercepted only while the canvas has focus; Ctrl+Alt+digit is AltGr+digit on some layouts (already noted).

## Typed bar lines (this change)
- Default entry is now NoteWorthy-style: no automatic bars, `|` ends a bar, Backspace at a bar start joins bars, Edit tools → Fix bar lines re-bars by the time signature. Switch “Bar lines: Typed / Automatic” next to the Bar buttons (remembered in localStorage `hmp.score.barmode`). Bars that do not match the time signature show their length in orange and a thin orange line while editing (never printed or exported).
- Whole-note Length button now uses the same icon scale as the other notes.
