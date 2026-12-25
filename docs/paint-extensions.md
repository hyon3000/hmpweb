# Paint extensions: adding a feature without touching Paint's core

Paint (File > Tools > Paint, `visual-viewers/paint/`) grows by features. A feature is one or more files of its own that
add tools, menu items, panels, filters, file formats and commands through one registry. Several people or agents can
build features at the same time: each owns its files, and the only shared file they touch is the list of features, where
each adds one line.

- Registry and feature API: `visual-viewers/paint/ext/index.mjs`
- The list of features: `visual-viewers/paint/ext/features.mjs`
- Two real features to copy from: `ext/tools/magnifier.mjs` (a tool with options), `ext/tools/picker.mjs` (a tool that
  uses Paint's own options)
- Shared worker queue: `visual-viewers/paint/paint-jobs.mjs`
- Test of the extension points (a fake feature): `test-paint-ext.mjs` (`node test-paint-ext.mjs`)
- Checklist of Paint features by number: `docs/paint-checklist.md`

## 1. Rules

1. **Own files.** Put a feature in `ext/<group>/<name>.mjs` (more files, workers and CSS next to it are fine). Register it
   with one line in `ext/features.mjs`, under your group's comment. Do not reorder or reformat other lines.
2. **Core files are not yours.** Do not edit `paint.mjs`, `paint-shell.mjs`, `paint-tools.mjs`, `paint-view.mjs`,
   `paint-doc.mjs`, `paint-effects.mjs`, `paint-files.mjs`, `paint-layers.mjs`, `ext/index.mjs` unless your task brief
   gives you that file or region. When the API lacks something, write it down for the coordinator (or, if your brief
   allows, add it to `ext/index.mjs` as a small, documented method and say so in your report). `paint.app` reaches the
   App for reading what the API does not offer yet; never change core state through it.
3. **One implementation per job.** Before writing a helper, look in `paint-doc.mjs` (layers, regions, history),
   `paint-mask.mjs` (masks, flood fill, feather, grow), `paint-geom.mjs` (matrices, resampling, rotate, resize),
   `paint-fill.mjs` (gradients, patterns), `paint-brush.mjs` (strokes), `paint-shapes.mjs`, `paint-adjust.mjs` (HMP's
   colour code), `fx/` (139 filters and their worker), `layers/` (separate and combine), `io/` (file formats),
   `rebuild/pdf/` (PDF writer) and `vendor/` (pdf.js and others). Reuse; do not copy.
4. **`?v=0`** on every new import, `new Worker(new URL(...))`, `new URL(...)` and CSS link you add. Use one spelling per
   file (the module-query test fails on two). Never run `tools/version-assets.mjs --write`.
5. **No DOM work and no top-level `await` at import time.** Node tests import every feature file, and a feature that
   takes more than 15 s to load is left out. Build elements inside `setup`'s callbacks, not at the top of the module.
6. **`setup(paint)` finishes at once** (no `async`, no `await`). Load heavy parts later, the first time they are used:
   `const m = await import('./heavy.mjs?v=0')`. What `setup` registers is kept only when it finishes without an error.
7. **People are not technical.** Messages are one plain sentence that says what happened and what to do
   (`paint.toast`, `paint.fail(err, 'plain fallback text')`, `paint.friendly('...')` for errors you throw). Never show
   a raw error. When something cannot work in this browser, fall back to a way that does (a worker that cannot start
   falls back to the page; a missing browser feature gets a simpler path) and say so in one line.
8. **Every change is one undo step** (`paint.step`, or `beginStep`/`endStep` around a drag). Cancel takes everything back.
9. **Long work** shows progress with Cancel (`paint.job`) and runs in a worker when it takes more than a moment
   (`paint.runInWorker`, with a page fallback). Big pictures must not freeze the page.
10. **Licences.** New third-party code or models: permissive licences only (MIT, BSD, Apache-2.0, zlib, ...), vendored
    under `visual-viewers/vendor/` or `assets/` with the licence file, and listed for `THIRD_PARTY_NOTICES.md` in your
    report. No downloads at run time from other sites.
11. **Tests.** Each feature comes with a node test (`ext/<group>/<name>.test.mjs`, pure functions and the headless App
    pattern of `test-paint-ext.mjs`) and, when it has UI, a part in a browser test of your group. Add tests to
    `tools/ci/tests.json`. Report the checklist item numbers you finished (`docs/paint-checklist.md`); the coordinator
    updates the checklist.

## 2. A feature file

```js
// ext/retouch/red-eye.mjs
export default {
  id: 'retouch.red-eye',          // unique: '<group>.<name>'
  name: 'Red-eye removal',        // for people and console notes
  setup(paint) {                  // runs once per Paint window
    paint.addFilter({ /* ... */ });
    paint.addMenuItem({ /* ... */ });
  },
};
```

and in `ext/features.mjs`:

```js
  // A retouch and brushes
  () => import('./retouch/red-eye.mjs?v=0'),
```

All listed features load in parallel when Paint opens. One that fails to load or to start is left out with a console
note (`[paint] feature ... could not start`), and Paint starts without it. Ids of tools, filters, panels, formats and
commands must be unique; a taken id is refused with a console note. Use your group prefix (`retouch.patch`,
`files.pdf-export`) for filter, format and command ids.

## 3. The feature API (`paint`)

`setup(paint)` gets the API object of the feature; every callback (`run`, `create`, `apply`, `open`, ...) gets the same
object. Pixel images are `{ width, height, data: Uint8ClampedArray RGBA }`. Rectangles are `{ x, y, w, h }` in picture
pixels. Colours are `[r, g, b, a]` (0..255).

### 3.1 Registering (inside `setup` only)

| Call | What it adds |
| --- | --- |
| `addTool({ id, name, icon, key?, cursor?, after?/before?, group?, create(paint), options?(ui, paint) })` | A tool in the toolbox (after/before a tool id; otherwise at the end), its key, its CSS cursor over the picture and its controls in the options bar. `create` returns the tool object (4). `group`: the toolbox group the tool joins (see below); without one it gets a slot of its own. |
| `addToolOptions(ids, build(ui, paint))` | Controls in the options bar of other tools (built-in or a feature's), e.g. brush dynamics for `['brush', 'eraser']`. The bar is one row of fixed height: controls that do not fit go behind "» More" (a box over the picture; the same elements, so they keep working), and a `ui.button({ primary: true })` (or any element with class `pt-primary` or `pt-pin`) stays at the right end, always visible. Give rarely used settings a button that opens a window (`Character…`). |
| `addMenuItem({ menu, label, run(paint), after?/before?, separator?, key?, enabled?(paint), checked?(paint), sub? })` | A menu item. `menu`: a menu name (`'Image'`), a path (`'Edit/Transform'`, submenus made when missing) or a new menu (placed before Help). `after`/`before`: the label of an item there (a trailing `…` may be left out). `separator`: `true`/`'before'` or `'after'`. `sub`: a list of items (or `async paint => list`) instead of `run`. |
| `addShortcut(key, run(paint), { label, enabled?, override? })` | A keyboard shortcut (`'Ctrl+Shift+K'`, `'Alt+F'`, `'F7'`). Paint's own keys come first; `override: true` puts it before them (only for the custom-shortcuts feature). |
| `addPanel({ id, name, render(paint), after? })` | A tab in the Advanced panels (after a tab id). `render` returns an element and runs again when the panels refresh (after each change). |
| `addFilter({ id, name, group, params, apply(img, params, { signal, onProgress, paint }), preview?, sizeChange?, margin?(params) })` | A filter in the Effects menu (`group` is its submenu), the gallery, search, recent effects, Repeat (Ctrl+F) and Fade, with Paint's settings window and live preview. `apply` returns a new image (same size unless `sizeChange`), may be async, should check `signal.aborted` in long loops and call `onProgress(0..1)`. Paint mixes the result into the selection (soft edges) itself. `preview: false` for slow ones. `margin(params)`: room it needs around the layer (pixels, or `{ left, right, top, bottom }`). |
| `addAdjustment(spec)` | The same in Adjustments. |
| `addFormat({ id, name, ext, mime, open?(file, paint), save?(paint, { quality, canvas }), layered?, quality? })` | A file type for Open, drag and drop, Paste from file and Save as. `ext`: `'tga'` or `['tif', 'tiff']`. A format with a built-in type's extension (e.g. `jpg`) replaces it (for EXIF keeping, say). (5) When two features claim one type, the first one listed in `features.mjs` wins for opening, saving and the Save as row alike (Paint warns in the console). To change what goes into layered files, do not add a second format: use `addSaveTransform`. |
| `addCommand({ id, name, run(paint, args), key?, enabled?(paint) })` | A command that menus, shortcuts, actions and scripts call by id (`paint.runCommand(id, args)`). |
| `addLayerType({ type, draw(ctx, layer, matrix, scratch, view, force), pixels?, note?, mark?, thumb?(canvas, layer, paint), edit?(layer, paint), rows?(layer, paint), effect?(layer, effect, params, paint), transform?(layer, paint) })` | Layers with `layer.ext.type === type` are drawn by `draw` on screen and in flattened pictures (adjustment layers, smart objects); layered files get them through a save transform (`addSaveTransform`). `ctx` already holds the layers below; `matrix` maps picture to target pixels; `scratch` has spare canvases (`tmp`, `matte`, `grp`) of the target size; `force` is `{}` or, inside a clipping group, `{ op, opacity }` to draw with instead of the layer's own blend and opacity. `pixels: false`: painting and filters say `note` instead (its mask can still be painted). `mark`: a short sign after the layer name; `thumb`: draws the Layers panel thumbnail; `edit`: runs on a double-click on it; `rows`: extra rows under the layer in the Layers panel (its live filters, say); `effect`: Effects and Adjustments on such a layer call this instead of changing pixels (return true when done); `transform`: Ctrl+T / Free transform on such a layer calls this instead. |
| `addSaveTransform(fn(doc, { ext, layered, source(copy), note(text) }))` | Changes the copy of the picture that every layered writer gets (`paint.docForSaving`: Paint's PSD and ORA, the PSD with CMYK and profiles, XCF, SVG, ...), e.g. turns adjustment layers into the pixels they show. Keep one copy per layer, in order (writers pair copies with layers by index): replace `doc.layers[i]` or change it, never the picture's own layers. `source(copy)`: the layer it was copied from; a copy whose `ext.type` is still set is one no transform turned into pixels. `note(text)`: one plain sentence shown with "Saved". May be async. A transform that fails or changes the number of layers is left out. |
| `addFlattenHook(fn(doc, rect, { layers, background }))` | Returns `{ width, height, data }` for the flattened picture where Paint's own flatten cannot draw the feature's layers (the colour picker and bucket with All layers, the magic wand, Trim, Channel to selection), or null to let Paint flatten as usual. Taken away when Paint closes. |
| `on(event, fn)` | `'doc'` (another picture or document), `'history'` (any change, undo, redo), `'view'` (zoom, scroll), `'tool'` (id), `'selection'`, `'command'` (`{ path, label }` of a menu item, or `{ id, args }` of a command), `'effect'` (`{ id, name, params }` after an effect or adjustment was applied), `'save'` (`{ name, ext, where }` after the picture was saved to a file), `'pixels'` (`{ version }`: pixels or layers may have changed, see `pixelsVersion`), `'picture-transform'` (see 3.10), `'close'`. |
| `addPictureData({ id, get(doc), set(doc, value) })` | Data the feature keeps for a picture outside the picture (in a WeakMap, say), so copies that keep everything, such as the crash-recovery copy, carry it too. `get` returns a value `structuredClone` can copy, or undefined. |
| `addStyle(url)` | A style sheet (`new URL('./x.css?v=0', import.meta.url)`); rules start with `#dlg-paint`. |

**Toolbox groups.** The Advanced toolbox has one slot per group, as in Photoshop: the slot shows the group's tool chosen
last and a small corner mark; a long press, a right-click or a click on the mark opens a flyout with the group's tools,
their names and keys. A tool's own key still chooses it; Shift + that key goes round the tools of its group. The window
grows the toolbox by a column when it is short, so every tool, both colours, the swap button and quick mask stay visible.
Group ids (use exactly these; in brackets the tools in them now): `move`; `marquee` (rectangle and ellipse select);
`lasso` (free and polygon select, magnetic lasso); `quick-select` (quick selection, magic wand); `crop`; `eyedropper`
(colour picker, measure); `healing` (heal); `brush` (brush, pencil); `clone`; `history` (for a history brush); `eraser`;
`fill` (bucket, gradient); `blur` (blur, sharpen, smudge); `dodge` (dodge, burn, sponge); `pen`; `type` (text);
`path-select` (direct selection); `shape` (line, curve, shapes); `hand`; `zoom` (magnifier). Paint's own tools and the
tools above have their group already. A group's slot stands where its first tool is in the toolbox order (`after` /
`before` place a tool); a tool without a group gets a slot of its own. Groups are for the Advanced toolbox: the simple
view keeps its Windows Paint ribbon.

### 3.2 Document and layers

| Member | |
| --- | --- |
| `doc`, `layers`, `layer`, `activeIndex`, `setActive(i)` | The picture (`{ width, height, resolution, layers }`), its layers (bottom first) and the active one. A layer: `{ name, x, y, width, height, data, opacity (0..1), visible, blend, locked, mask, ext, ... }`. |
| `createLayer(w, h, { name, x, y, fill, data })` | A new layer object (not yet in the picture). |
| `read(layer, r)` | A copy of rectangle `r` of a layer (transparent outside it). |
| `composite(r, { layers, background })` | The visible layers mixed from their pixels; fast, works in Node; leaves out layer styles and feature layer types. |
| `renderCanvas(r, { scale, background, layers })`, `renderImage(r, opts)` | The picture exactly as shown and saved (blend modes, masks, styles, layer types); page only. |
| `contentBounds(layer)` | The box of its non-transparent pixels, or null. |
| `write(layer, img, x, y)` | Writes pixels (inside a step): the layer grows when needed, the old pixels go into the undo step, locked transparency is kept, a locked layer gives a plain error. |
| `setPixels(layer, img, x, y)` | Replaces a layer's whole picture (other size allowed), inside a step. |
| `limitToSelection(r, before, after)` | `after` mixed into `before` where the selection is (soft edges); `after` unchanged without a selection. |
| `addLayer(layer, { name })`, `removeLayer(layer)`, `setLayer(layer, props, stepName)` | Structure changes; each its own undo step, or part of the open one. |
| `layerData(layer, key)`, `setLayerData(layer, key, value, stepName)` | A feature's data on a layer (`layer.ext[key]`), kept by undo and by layer copies. Always give a new value object. |
| `docData(key)`, `setDocData(key, value, stepName)` | A feature's data on the document (`doc.ext[key]`), kept by undo. Files keep it only if a format writes it. |
| `mask(layer)`, `maskIn(layer, r, { evenIfOff })`, `setMask(layer, mask, stepName)`, `writeMask(mask, bytes, r)` | Layer masks `{ x, y, width, height, data: Uint8Array, background, enabled }`. `maskIn` cuts the mask to `r` (its `background` outside its box); null when the layer has none or it is switched off (`enabled: false`: it does not apply then, on screen or in files). `evenIfOff: true` gives a switched-off mask's bytes too, for work that moves, resizes or transforms the mask with its layer. `writeMask` writes one byte per pixel of `r`, inside a step. |
| `target()` | Where painting goes now: `{ kind: 'layer' \| 'mask' \| 'selection', target }` (the mask when "Paint on the mask" is on, a copy of the selection in quick-mask mode), or null with a note to the person (locked or hidden layer). Call it before `beginStep(name, { selection: true })` or inside a step. |
| `coverDoc(layer)`, `fitCanvasTo(r)`, `canvasSize(w, h, anchor, background)` | Grow a layer to the canvas, grow the canvas to a rectangle (inside a step), change the canvas size (its own step). |

### 3.3 Selection

`selection` is `null` or a soft mask `{ width, height, data: Uint8Array }` the size of the picture (0 = out, 255 = in).
`selectionBounds()`, `selectionIn(r)` (the selection cut to `r`, 0 outside the picture; all 255 without a selection, since
nothing selected means everything, as for effects: check `paint.selection` first when that matters), `makeMask(w, h, fill)`,
`maskBounds(mask)`, `setSelection(mask | null, stepName)` (replace; one undo step), `applySelection(mask, op)` (op
`'new' | 'add' | 'subtract' | 'intersect'`, with the Feather option, like the selection tools). Give a new mask object
for each change; never change `selection.data` in place.

### 3.4 Undo

- `await paint.step(name, async () => { ... })`: one undo step. Unfinished text, shapes and floating pictures are put
  down first. If the function throws (or the person cancels), everything it changed is taken back and the error goes on
  to you. `{ selection: true }` for steps that change the selection.
- For tools: `beginStep(name)` on pointer down, `write(...)` while dragging, `endStep()` on pointer up, `cancelStep()`
  when the drag is cancelled.
- Code that writes into `layer.data` itself calls `touch(layer, r)` first (`write` does it for you); code that changes
  the layer list or layer settings itself calls `saveStructure()` first.
- `undo()`, `redo()`, `historyNames`, `historyIndex`.
- `historyStep(i = historyIndex - 1)`: what a step changed, `{ name, layers: [{ layer, mask, rect }], structure,
  selection }` or null. `layers`: whose pixels it changed (`mask: true`: the layer mask), `rect` in the layer's own
  pixels; `structure`: layers added, removed or set otherwise, the picture size or the features' data; `selection`: the
  selection changed.
- `pixelsVersion`: a number that changes whenever pixels or layers may have changed (a step done, undone, redone or
  cancelled, another picture), but not for a new selection or a path. Use it as a cache key; the `'pixels'` event says
  the same.

### 3.5 Long work, workers, Cancel

- `await paint.job('Healing…', async ({ signal, progress }) => { ... })`: a progress bar with Cancel. Cancel aborts
  `signal`; throw `paint.abortError()` (or let a worker job reject) and Paint says "Stopped." with nothing changed.
- `await paint.runInWorker(url, message, { transfer, signal, progress, fallback, keepErrors })`: runs `message` in the
  worker at `url` (`new URL('./x-worker.mjs?v=0', import.meta.url)`). Jobs for one worker run one after another;
  cancelling one never ends the others. `fallback()` runs on the page when no worker can start. Worker side: answer
  `{ n, progress }` any number of times, then one `{ n, ...result }`; post `{ ready: true }` once loaded (see
  `paint-jobs.mjs`). A worker that cannot do the job answers `{ n, error: 'a plain sentence for the person', detail }`
  (`detail`: the technical message, for the console): `runInWorker` then throws a friendly error with that sentence.
  `keepErrors: true` returns such answers instead, for code that reads them (a reason to show, another way to try).
  `paint.worker(url)` gives the queue itself.

### 3.6 Dialogs and previews

- `paint.dialog(title, { body, buttons, wide, onButton, onOpen, modal })` returns `{ dlg, result, close }`; `result`
  resolves with the button's value (`'cancel'` for Esc or ×). `buttons`: `[['OK', 'ok', { primary: true }], ['Cancel', 'cancel']]`.
- `paint.filterDialog(spec, initial)`: Paint's effect window (settings from `spec.params`, live preview, OK applies as one
  undo step) for a filter that is not in the menus. `paint.openFilter(id, initial)` opens any effect by id.
- `paint.preview(layer)` returns `{ show(img, r), hide(), stop() }`: draws `img` over the layer at `r` until `stop()`, for
  previews of your own work (e.g. a liquify drag). The preview covers the layer's pixels under `r` with no light seam at
  its edges, at any zoom or turn, and is smoothed when the view smooths the layers (below 100%, or a turned picture) or its
  pixels come out smaller than screen pixels.
- `paint.addOverlay(fn(ctx, view))` returns a remove function: draws over the picture in device pixels (use `view.sx`,
  `view.sy`, `view.zoom * view.dpr`).
- `paint.drawOnLayer(layer, fn(ctx, info))` returns a remove function: `fn` draws the layer's picture on the screen, in
  picture pixels (`ctx` is already zoomed and scrolled: draw at the layer's place, e.g. `ctx.fillRect(layer.x, layer.y, ...)`).
  It runs after the layer's pixels and before its mask, opacity and blend mode, so what it draws is masked and blended like
  the layer; clear a part first to draw something in its place (shape layers are drawn from their shape this way, sharp at
  any zoom). `info`: `{ zoom, dpr, layer, editing, styled }` (`editing`: a tool shows the layer itself while it is being
  edited; `styled`: the layer has layer styles). Only the screen uses it: files, copies, effects and thumbnails use the
  pixels. It stays with the layer object, also when undo takes the layer away and brings it back; the same `fn` is kept once.
- `paint.ui` makes controls bound to a feature setting (`key`) or to one of Paint's options (`opt`):
  `number({ label, key|opt, default, min, max, step, unit, slider })`, `choice({ label, key|opt, choices: [[value, name]] })`,
  `check({ label, key|opt })`, `button({ label, run(paint), primary })`, `hint(text)`, `h(tag, props, ...children)`,
  `numberField(o)`, `paramControls(params, values, onChange)`. `onChange(v)` is called after a change.
- Parameter descriptions (filters, `paramControls`): `{ key, label, type, default, ... }` with type `number` (`min`,
  `max`, `step`, `unit`), `int`, `angle`, `seed`, `bool`, `choice` (`choices: ['a', 'b']` or `[['id', 'Name']]`), `color`,
  `point`, `text`, `levels`, `curve`. Values are checked and filled with defaults before `apply`.

### 3.7 The view

`paint.view`: `zoom` (screen px per picture px), `dpr`, `width`/`height` (picture area, CSS px), `pan`, `cursor` (the
picture point under the pointer, or null), `stage` (the element); `toDoc(clientX, clientY)` (a pointer event's page
position to a picture point), `toScreen(x, y)` (picture point to CSS px in the picture area), `sx(x)`/`sy(y)` (picture
to device px on the overlay), `zoomTo(z, cx, cy)`, `zoomStep(±1, cx, cy)`, `panBy(dx, dy)`, `fit()`, `fitRect(r)`,
`actual()`, `invalidate(layer, r)` (after changing pixels outside `write`), `redraw()`, `redrawOverlay()`,
`thumbnail(maxSide)`. `paint.setCursor(css)` changes the pointer's look for now (null: the tool's own).
`paint.guides` (`[{ axis: 'x' | 'y', pos }]` in picture pixels; `'x'` is an upright line) and `setGuides(list)`.
`paint.viewOptions()` / `setViewOptions({ gridColor, checkerSize })`: the grid's CSS colour (`''`: Paint's own) and the
size of a square of the see-through checkerboard (CSS px, 4..64).

### 3.8 Tools, colours, messages, paths

`tool`, `previousTool`, `setTool(id)`, `activeTool` (the chosen tool's object: a feature tool's object, or one of Paint's
tools, e.g. the Text tool with `box`, the text being typed, and `setStyle(patch)`; Paint's tools are internal, so check a
method before calling it: `paint.activeTool?.setStyle?.({ font })`), `option(key, fallback)` / `setOption(key, value)`
(Paint's tool options, the values the options bar shows: `'font'`, `'textSize'`, `'shapeSize'`, `'brush'`, ...; kept between
visits), `refreshOptions()` (builds the options bar again after something it shows changed), `fonts` (the names in the
Font list) and `addFont(name)` (adds one, e.g. a font of this computer or one loaded with the FontFace API; true when it
was new; then `refreshOptions()`), `advanced` (the Advanced view is on), `color('fg' | 'bg')`, `setColor(which, rgba)`,
`sampleColor(p)` (honours the picker's Sample and All layers options), `pickColor(p, which)`, `toast(text, kind)` (status
bar; `'error'` shows red), `fail(err, fallbackText)`, `friendly(message)` (an Error whose message people may see),
`settings.get(key, fallback)` / `settings.set(key, value)` / `settings.all()` (kept between visits, per feature),
`status(text, kind)` (the same as `toast`), `lockedNote()` (the message that the layer is locked), `selectedLayers()`
(the layers chosen together in the Layers panel with Ctrl+click, bottom to top).

Paths: `paths` (`[{ name, points, closed, op?, subs? }]`; an anchor is `{ x, y, hx, hy, ix?, iy? }`: `hx, hy` the
outgoing handle as an offset from the anchor, `ix, iy` the incoming one when it is not the mirror of the outgoing one;
`subs`: more sub-paths `{ points, closed, op }` with `op` 'add', 'subtract', 'intersect' or 'exclude'), `currentPath`,
`selectPath(path)`, `pathStep(name, fn)` (fn changes `paths` / the current path; one undo step, returns what fn returns)
and `pathStep(name)` for a drag (`{ end(), cancel() }`), `pathsChanged()` (after changing them outside a step: redraws),
`pathMask(path, width?, height?)` (its inside as a selection mask, the picture's size by default), `subpathsOf(path)`,
`pathPolygons(path, tolerance?)` (outlines as `[[[x, y], ...], ...]`), `drawPaths(ctx, { current, handles, selected,
only, anchors })` (draws them as the path tools do, in a tool's or `addOverlay`'s overlay). Paths move with the picture
on whole-picture changes (turns, flips, resize, skew, canvas size, crop), and undo brings back the paths of before.

### 3.9 Files, documents, window

- `paint.files.pick(accept, multiple = false)` (the browser's file window: one `File`, or null when cancelled; with
  `multiple: true` an array, empty when cancelled), `decode(file, { builtin })` (`{ doc }`, `{ img }` or null when cancelled;
  `builtin: true` skips feature formats, so a format can hand a file to Paint's own readers), `encode(ext, { quality,
  canvas, builtin })` (`{ blob, notes, ext? }`), `save(blob, name, ext)` (the browser's save window or a download),
  `maxPixels()`, `offerSmaller(W, H)`.
- `docForSaving({ ext })`: the copy of the picture for a layered file (layer styles drawn into the pixels, masks covering
  their layer, then the features' save transforms: `{ width, height, resolution, layers, notes }`, one copy per layer, in
  order). Every layered writer uses it, so add a save transform rather than a second format for a type.
- `setSaveHandler(doc, fn)`: the feature saves that document its own way (a smart object's contents go back into their
  layer): File > Save, Ctrl+S and Save in a close question call `fn()`, which returns true when it saved; Save as still
  writes a file. `setSaveHandler(doc, null)` gives Save back. `on('save', ...)` hears every save to a file.
- `paint.files.sniffSize(bytes)` / `sniffFile(file)`: a picture's size from its first bytes (PNG, JPEG, GIF, BMP, WebP,
  PSD) without decoding, `{ w, h }` or null.
- `paint.documents`: the open pictures, more than one with the tabs feature. `list()` (`[{ id, name, active, dirty, width,
  height, layers }]`), `active` (its id), `tabs` (true: pictures open side by side), `get(id)`, `switch(id)`, `close(id,
  { discard })` (asks about unsaved changes unless `discard`; false when cancelled), `open(file?)` (as File > Open),
  `onChange(fn)` (returns a function that stops it). `addDocument(doc, name, { newTab, changed })` opens a document as
  Open does (a new tab with tabs, else in place of the open picture); `newTab: true` always gives it a tab of its own
  (null without tabs: then keep the open picture with `documentState()`); `changed: true` makes it count as unsaved.
  Returns its id. `provideDocuments(impl)` is for the one feature that keeps several pictures (tabs).
- `pictureData(doc?)` / `restorePictureData(data, doc?)`: every feature's `addPictureData` values for a picture as one
  plain object, and back (for features that keep whole pictures elsewhere, such as the crash-recovery copy).
- `fileName`, `openDocument(doc, name)` (replaces the open picture without asking about unsaved changes: keep it first with
  `documentState()`), `documentState()` and `switchDocument(state)` (for several documents: everything that belongs to the
  open picture, including its history, selection, file name and view).
- `root` (Paint's window element), `slot('top' | 'status')` (empty places for a feature's own bar: above the picture, in
  the status bar), `runCommand(id, args)`, `commands()`, `menuItems()` (every menu command as `{ path, label, key, run,
  enabled() }`, for shortcuts, actions and scripts).

### 3.10 Effects, floating pictures, whole-picture changes

- `effectList()` (every effect and adjustment, Paint's own and the features': `[{ id, name, group, params, source }]`),
  `applyEffect(id, params)` (on the selection or the active layer as one undo step, without its window; true when done,
  false for an unknown id), `runEffect(id, img, params, { mask, signal, onProgress })` (on an image, not on the picture:
  a new image, or null for an unknown id; library effects may run in a worker), `effectRunner(id, onReady)` (the same at
  once, for drawing on screen: `(img, params) => image`, or null while the list or the effect's code still loads (then
  `onReady` runs) and for effects that only run asynchronously).
- `rotate(deg, { grow, background, filter })`: turns the whole picture clockwise as one undo step: quarter turns exactly,
  other angles resampled with `filter` on a canvas that grows to hold the turned picture (`grow: false` keeps its size).
  `commitPending()` puts down what is still floating or being typed.
- `float(img, { x, y, name, layer, newLayer, mask })`: a floating picture with handles in its own undo step, as after
  Paste (call `commitPending()` first). Enter or a click outside puts it down on `layer`, or with `newLayer` (true or a
  name) on a new layer above the active one made in the same step, `mask` being that layer's mask; Esc or Undo take it
  all back. Returns `{ layer, active, commit(), cancel() }`.
- `await transformImage(img, { x, y, matrix, quad, layer, hide, name })`: free-transform handles round a picture that is
  not drawn into the layer. Resolves with `{ matrix, quad }` when the person puts it down (`matrix` maps the picture's
  pixels to the document; `quad` its four corners after a perspective drag, else null), or null when cancelled. It
  starts at `x, y` or at `matrix` / `quad`; `hide` is a layer shown empty meanwhile. Nothing is changed: make your own
  step with the result (a smart object keeps the matrix and draws itself from its original).
- `on('picture-transform', ({ name, matrix, width, height, oldWidth, oldHeight }) => ...)`: a whole-picture change
  (turn, any-angle turn, flip, resize, skew, canvas size, crop, the canvas growing for an effect). `matrix`
  (`[a, b, c, d, e, f]`, a point goes to `[a x + c y + e, b x + d y + f]`) maps old picture pixels to new ones. It runs
  inside the change's open undo step, after the pixels moved: move your own data on layers or the document there, by
  replacing `layer.ext` / `doc.ext` values (`setLayerData`, `setDocData`), never by changing them in place, so undo can
  bring back the old ones. Paint moves the paths itself. Text and shape layers still become pixels on such changes.

## 4. Tool objects

`create(paint)` returns an object (a class instance is fine) with any of these methods; Paint calls them while the tool is
chosen. Async methods are fine: a rejected promise becomes a plain message.

| Method | When |
| --- | --- |
| `down(p)`, `move(p)`, `up(p)` | A drag on the picture (mouse, pen or one finger). `p = { x, y, pressure, button, right, shift, alt, ctrl, type, clientX, clientY }`; `x, y` are picture pixels (fractions included); `pressure` 0..1 (1 without a pen). |
| `hover(p)` | The pointer moves without a button. |
| `cancelDrag()` | A drag ends without `up` (a second finger for pinch zoom, the pointer lost): call `paint.cancelStep()`. |
| `dblclick(p)` | Double click. |
| `key(e)` | A key press while the tool is chosen; return `true` when you used it (Enter, Esc, arrows...). |
| `overlay(ctx, view)` | Draw the tool's marks (outline, handles, box being dragged) in device pixels. Called on every overlay redraw; ask for one with `paint.view.redrawOverlay()`. |
| `activate()`, `deactivate()` | The tool is chosen / another one is chosen. |
| `editing`, `commit()`, `cancel()` | While `editing` is true (unfinished work such as a cage being placed), Paint calls `commit()` before any other command, and Undo calls `cancel()`. |
| `wantsAll` | `true` to get every pointer position (coalesced events) for smooth strokes. |

Keys Paint already uses (so a tool needs another): B N E V M L W C T G U P H S J O R K I Z (with or without Shift),
X D Q, `[` `]`, 0–9, + − =, Space, Enter, Esc, Delete, F11, and with Ctrl: Z Y A D C X V S O N T J E G F R ' 0 1 = + −
W P, Shift+I, PageUp, PageDown, plus the Ctrl+Alt keys written in the menus. Free: A, F, Y, Alt+letter, Ctrl+B H I K
L M U, F-keys other than F11 (avoid F5 and F12, the browser's).

## 5. File formats

- `open(file, paint)` returns `{ img }` (one picture) or `{ doc }` (layers, made with `createLayer`; `doc = { width,
  height, resolution, layers }`), or null when the person cancelled (e.g. a page chooser). Throw `paint.friendly('...')`
  when the file cannot be read. Huge files must open in parts or as a smaller copy (`paint.files.offerSmaller`).
- `save(paint, { quality, canvas })` returns `{ blob, notes: [] }` (notes: one-line messages such as "Layers were
  merged."), or null when the person cancelled the format's own options window. `canvas` is given when only a part is
  saved (Copy the selection to a file); otherwise save the whole picture (`paint.renderCanvas()` for a flat picture,
  `paint.docForSaving({ ext })` for layered formats, so styles, masks and the features' layers come out as on screen).
  `layered: true` marks types that keep layers; `quality: true` shows the quality slider in Save as.
- Two features for one type: the first one listed in `features.mjs` wins for opening, saving and the Save as row (Paint
  warns in the console). A feature that only changes what goes into layered files adds a save transform instead.

## 6. Examples

### A minimal tool

```js
// ext/example/dots.mjs: click or drag to stamp 4 x 4 dots in colour 1 (right button: colour 2)
export default {
  id: 'example.dots',
  name: 'Dots',
  setup(paint) {
    paint.addTool({
      id: 'dots', name: 'Dots', icon: '⁘', key: 'Y', cursor: 'cell', after: 'brush',
      create: paint => ({
        down(p) { paint.beginStep('Dots'); this.c = paint.color(p.right ? 'bg' : 'fg'); this.dot(p); },
        move(p) { if (this.c) this.dot(p); },
        up() { if (this.c) { this.c = null; paint.endStep(); } },
        cancelDrag() { this.c = null; paint.cancelStep(); },
        dot(p) {
          const n = paint.settings.get('size', 4), l = paint.layer, x = Math.floor(p.x - n / 2), y = Math.floor(p.y - n / 2);
          const r = { x, y, w: n, h: n }, before = paint.read(l, r), after = paint.read(l, r);
          for (let k = 0; k < after.data.length; k += 4) after.data.set(this.c, k);
          paint.write(l, paint.limitToSelection(r, before, after), x, y);
        },
        overlay(ctx, view) {
          const c = view.cursor; if (!c) return;
          const n = paint.settings.get('size', 4) * view.zoom * view.dpr;
          ctx.strokeStyle = '#1a73e8'; ctx.strokeRect(view.sx(c.x) - n / 2, view.sy(c.y) - n / 2, n, n);
        },
        hover() { paint.view.redrawOverlay(); },
      }),
      options: ui => [ui.number({ label: 'Size', key: 'size', default: 4, min: 1, max: 64, unit: 'px' })],
    });
  },
};
```

### A minimal file format

```js
// ext/example/netpbm.mjs: opens and saves .ppm pictures (binary P6)
export default {
  id: 'example.ppm',
  name: 'PPM pictures',
  setup(paint) {
    paint.addFormat({
      id: 'example.ppm', name: 'PPM picture', ext: ['ppm'], mime: 'image/x-portable-pixmap',
      async open(file) {
        const b = new Uint8Array(await file.arrayBuffer());
        const head = new TextDecoder().decode(b.subarray(0, 64)).match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
        if (!head) throw paint.friendly('This PPM file cannot be read. Only 8-bit colour PPM files (P6) open here.');
        const w = +head[1], h = +head[2], at = head[0].length, data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < w * h; i++) { data[i * 4] = b[at + i * 3]; data[i * 4 + 1] = b[at + i * 3 + 1]; data[i * 4 + 2] = b[at + i * 3 + 2]; data[i * 4 + 3] = 255; }
        return { img: { width: w, height: h, data } };
      },
      async save(paint, { canvas }) {
        const c = canvas || paint.renderCanvas(undefined, { background: [255, 255, 255, 255] });
        const { width: w, height: h, data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
        const head = new TextEncoder().encode(`P6\n${w} ${h}\n255\n`), out = new Uint8Array(head.length + w * h * 3);
        out.set(head);
        for (let i = 0; i < w * h; i++) out.set(data.subarray(i * 4, i * 4 + 3), head.length + i * 3);
        return { blob: new Blob([out], { type: 'image/x-portable-pixmap' }), notes: paint.layers.length > 1 ? ['PPM keeps one flat picture of all visible layers.'] : [] };
      },
    });
  },
};
```

### A filter and a command

```js
paint.addFilter({
  id: 'colour.to-alpha', name: 'Colour to transparency', group: 'Colour',
  params: [{ key: 'color', label: 'Colour', type: 'color', default: '#ffffff' }],
  apply(img, { color }, { signal, onProgress }) { /* return a new image; check signal.aborted now and then */ },
});
paint.addCommand({ id: 'app.autosave-now', name: 'Save a recovery copy now', run: paint => saveRecovery(paint) });
paint.addMenuItem({ menu: 'File', label: 'Save a recovery copy now', after: 'Save as…', run: paint => paint.runCommand('app.autosave-now') });
```

## 7. Testing a feature

- Node: import your module's pure functions and test pixels directly. For anything that uses the API, build the headless
  App of `test-paint-ext.mjs` (`headlessApp([yourFeature])`), drive the tool (`app.setTool(id); app.tool.down(p) ...`),
  apply filters (`applyEffect(app, entry, params)`), and check pixels, `app.history.index`, undo and redo.
- Browser: a part in your group's browser test (copy the start of `test-paint.py`: headless Firefox with a fresh profile,
  `hmpPaint.open()`, the `__T` helpers). One Firefox at a time.
- Run before reporting: your tests, `node test-paint-ext.mjs`, `node test-module-query.cjs` (no new MIXED entries),
  `node test-app-modules.cjs`, and `python3.12 test-paint.py` when you changed anything visible.

## 8. Script API (File > Scripts…)

A person's own JavaScript runs in a separate Web Worker (`ext/app/script-sandbox.mjs`), never in the page. The worker is made
from a `data:` URL, so it has an opaque origin and cannot reach HMP's storage or pages; `fetch`, `XMLHttpRequest`,
`WebSocket`, `indexedDB`, `importScripts`, `Worker` and the like are removed from its global scope. It talks to Paint only by
messages, and each message is checked by `makeApi(paint)` before anything happens (layer numbers, rectangles and sizes are
validated; File commands and the script, batch and action windows cannot be called). A script that does not end is stopped
after the time set in Preferences (60 s by default); Stop ends it at once. Every change a script makes is its own undo step.

The script body is the body of an `async` function with two names: `paint` and `console` (`console.log` writes to the
Script window). Layers are numbered from the bottom (0). Pixel data is `Uint8ClampedArray` RGBA.

| Call | Result |
| --- | --- |
| `await paint.doc()` | `{ width, height, resolution, layerCount, activeLayer, fileName }` |
| `await paint.layers()` | `[{ index, name, x, y, width, height, visible, opacity, blend, locked }]` |
| `await paint.selection()` | `{ x, y, w, h }` (the selection's box) or `null` |
| `await paint.getPixels(layer, rect?)` | `{ x, y, width, height, data }`; `rect` is `{ x, y, w, h }` in picture pixels, default the whole layer |
| `await paint.setPixels(layer, img, x, y)` | writes `img` (`{ width, height, data }`) into the layer at `x, y`; one undo step |
| `await paint.addLayer({ name, width, height, x, y, fill: [r,g,b,a], data })` | the new layer's number; `data` or `fill` is optional |
| `await paint.setActive(layer)` | makes that layer the active one |
| `await paint.effects()` | `[{ id, name, group, params }]`: every effect and adjustment |
| `await paint.applyEffect(id, params)` | applies it to the active layer (selection respected); `true` when applied |
| `await paint.commands()` | menu command names such as `'Image > Flip horizontal'` |
| `await paint.runCommand(name)` | runs one of them |
| `paint.log(...)`, `console.log(...)`, `await paint.sleep(ms)` | output and a pause (up to 10 s) |

Limits: one picture or area of at most 50 million pixels per call; a wrong call (a layer that does not exist, data of the wrong
length, a command that is not offered) rejects with a plain message that the script may catch. Scripts are saved in Paint's
settings (`hmp-paint-app`, key `scripts`) and can be opened again from the Script window, which also has examples.

From feature code the same engine is `runScript(paint, code, { onLog, timeoutMs, signal })` in `ext/app/script-sandbox.mjs`;
`paint.runCommand('app.script-run', { code })` runs a script without the window.
