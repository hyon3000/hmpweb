# Splitting index_dev.html: map and plan

Goal: most tasks should never touch `index_dev.html`. No behaviour change. Measured on `7ecc54b`
(13,775 lines, 1.74 MB).

## 1. What is in the file

| Lines | Kind | Size | Role |
|---|---|---|---|
| 2 | `<style>` + `<script>` | 0.3 KB | `hmp-app` class for installed-app mode (must run before first paint) |
| 2-15 | `<script>` | 2 KB | cross-origin-isolation service worker gate (`hmp-coi-sw.js`), reload once |
| 15-44 | `<style>` | 15 KB | main CSS |
| 44-80 | `<script>` | 6.8 KB | `HMP_STORAGE_BASE`, `HMP_STORAGE_PREFIXES` and the fetch/asset helpers (globals used by later scripts) |
| 80-84, 153-172 | `<script src>` | - | shared modules (`hmp-*.js`, `visual-viewers/*`), order matters, `defer`-less |
| 85-148 | `<script>` | 9.8 KB | PSD composite viewer (self-contained IIFE, registers into `hmpVisualViewers`) |
| 149-152 | `<script>` | 0.2 KB | PSB alias (needs the PSD block above) |
| 170-172 | `<script>` | 0.7 KB | `hmpSegSw`, `hmpViewerState`, PDF module loader |
| 173-208, 422-433 | `<style>` | 3.7 KB | recorder / subtitle / guide CSS |
| 209-538 | HTML | - | menus, dialogs, stage (`getElementById` targets of the main script) |
| 539-598 | `<script>` | 6 KB | menu / dialog helpers (IIFE, uses only the DOM) |
| 598-13775 | `<script>` | **1.62 MB** | the app: ONE IIFE, see below |
| 13775 | `<script src>` x ~60 | - | recorder, editor, convert modules (after the main IIFE) |

### The big IIFE (lines 598-13775)
1. `embeddedAssets` (14 KB, base64 `wasm/core.wasm`) and `embeddedFetch`.
2. **`workerSources`** - 11 worker programs as JS string literals, **612 KB on one line (599)**:
   render, mev, realtime, pcm-progress, large-midi, midi-load, mix, stft, reverse, sheet, singing workers.
   Each is a bundle `(()=>{const modules={...};...})()`, produced from the TypeScript sources and pasted in.
3. Main code (about 860-13775): page glue, `hmpRoute`, players, then a CommonJS-style bundle
   `const modules={"./app.js":function(module,exports,require){...},"./singing.js":...}` with 55 modules
   (app.js is 5.2k lines; score-pages 1.5k; media-view 0.8k; synth, player, ...), followed by `require("./app.js")`.

### Who creates workers
All through one function, `makeWorker(name)` (line 814). It builds a Blob URL from
`'globalThis.__hmpMidiCacheBytes=<N>;\n' + (sheet-worker only: 'globalThis.__hmpScoreFontURL=<url>;\n') + workerSources[name]`
and calls `new Worker(url)`. Callers: MevClient, large-midi (6 places), sheet (4), singing (2), stft (2),
pcm-progress, reverse, render, mev. Two more consumers need the source text:
`pageWorkerSource: workerSources['sheet-worker.js']` and `hmpScoreWorkerSource()` - the sheet worker
starts its own render sub-workers as Blobs built from that string (same `__hmpScoreFontURL` prefix).
Workers import nothing from the page: each file is self-contained. Two tests
(`test-midi-seek-index.cjs`, `test-dense-stems.cjs`) read the strings out of the page.
Line 602 is a stale-merge guard (`'HMP rhythm v4'` in reverse-worker).

### Offline / deploy
- `hmp-offline-assets.js` has a MANIFEST of **large companion assets only** (SoundFont, ONNX, FFmpeg, demucs ...:
  path, bytes, sha256, source). No code file (`hmp-*.js`, `visual-viewers/*.js`) is listed; code is always
  served from the folder next to the page (hosted, or a local copy under `file://`). New code files therefore
  go next to the page like every other `hmp-*.js` and are **not** added to the manifest (a row would make the
  offline layer try to download and hash code).
- There is no service-worker cache; `hmp-coi-sw.js` only adds isolation headers. PWA install is `hmp-pwa.js`.
- `index.html` is a byte copy of `index_dev.html` made at deploy. All paths are page-relative
  (`./x.js?v=N`, `workers/x.js?v=N`), so one set of files serves both pages. Workers started from a Blob must
  use an absolute URL (Blob workers cannot resolve relative ones); precedent: `HMP_ANALYSIS_WORKER`
  (`importScripts(base + "hmp-chord-worker.js?v=221")`).

## 2. Plan and order

**Stage 1 - workers (isolated, no shared closure).** Write every `workerSources` entry to `workers/<name>`.
`makeWorker` keeps creating a tiny Blob that sets the two globals and runs `importScripts(<absolute worker URL>)`:
worker code stays byte-identical (it still sees `globalThis.__hmpMidiCacheBytes` / `__hmpScoreFontURL`),
the Blob is 150 bytes instead of 140 KB, and the same-origin file is cached by the browser.
`pageWorkerSource` becomes the same one-line `importScripts` stub, so the sheet worker's sub-workers also load
the shared file. Move the line-602 guard into a test. No Blob fallback is kept: the file sits next to the page
exactly like the 60 `hmp-*.js` files that already load workers by URL, and a fallback would require keeping
the 612 KB string, which defeats the split. Removes 612 KB / 1 line from the page.

**Stage 2 - large self-contained code, one per commit.** The bundle's modules are `function(module,exports,require)`
and can move to `modules/<name>.js` files that register themselves (classic script, global registry) and are loaded
before the main IIFE, but only modules that do not close over main-IIFE variables (`$`, `embeddedFetch`,
`makeWorker`, `hmpRoute`...). Candidates are chosen by a free-variable check. Never moved: the score editor and
anything playback-sheet (`sheet-view`, `score-*`) because another task edits that area.
Also the small self-contained inline blocks (PSD viewer, menu helper) become plain `<script src>` files.

**Stage 3 - CSS (done, see 4).** 15 KB main CSS + 4 KB small blocks into `hmp-main.css` (a `<link>`).
Loaded render-blocking, same as inline, so no flash. Low value, low risk.

**Stays inline on purpose**
- line 2 `hmp-app` class and the COI service-worker gate: must run before anything else, a network round trip would
  delay first paint / reload decision.
- `HMP_STORAGE_*` constants block: 6 lines of globals other early scripts read (could move later).
- The HTML itself and the thin main IIFE glue that references DOM ids.

## 3. Checks after each stage
inline-script `node --check`, worker `node --check`, `test-module-query.cjs`, `test-extension-count.cjs`,
`tools/ci/run-tests.mjs check` + `node`, browser tests (prod-compat, shared-modules, editor-ui, doc-find, ebook epub,
notepad), `test-dense-stems.cjs`, `test-midi-seek-index.cjs`, MIDI playback smoke with the sheet view,
page-load time and sheet-worker prepare time before/after.

## 4. Done so far (branch worktree-agent-abf3f65d7a5989277)
- Stage 1: `workers/*.js` (11 files, byte-identical to the former strings, verified against the old commit); `makeWorker()`
  and `pageWorkerSource` use `hmpWorkerSource(name)` = `importScripts(<absolute workers/x.js?v=N URL>)`. Version numbers live in
  `HMP_WORKER_VERSION` (one per file; bump the number when a worker file changes). `test-worker-files.cjs` checks files, versions, syntax
  and the rhythm-revision guard. `midi-load-worker.js` has no caller (kept as it was).
- Stage 2: modules without closure variables moved to `modules/*.js` (`singing`, `player`, `synth`, `render-core`, `hmp-rules`, `metadata`);
  the bundle keeps `"./x.js":globalThis.__hmpModules["./x.js"]`; `test-app-modules.cjs` checks them. To move another module, run the
  free-variable check (a module may only use its own names and page globals; `embeddedFetch`, `makeWorker`, `hmpPrepared`, `hmp*` helpers of the closure
  block a move until they become shared modules). Not moved on purpose: `sheet-view`, `score-*`, `sheet-zoom` (score area owned by another task).
- index_dev.html: 13,775 -> 11,941 lines, 1.74 MB -> 1.02 MB.
- Round 2 (branch task-split), all verbatim and at the same position in the page (same execution and cascade order):
  - CSS: the main `<style>` (15 KB) is `hmp-main.css`; the recorder, subtitle-editor and user-guide `<style>` blocks are one file `hmp-page.css`
    (linked where the first of them was, after the three other stylesheets). Both are `<link rel="stylesheet">`: render-blocking like inline CSS, no flash.
  - `hmp-psd-viewer.js` (PSD viewer + the PSB alias after it) and `hmp-menus.js` (menu / dialog helper) are plain `<script src>`.
  - `hmp-page-main.js`: the former main inline script (embeddedAssets, page glue, the bundle with app.js and the rest), one closure, one classic script
    at the same position, so closure and execution order are unchanged. Nothing reads `document.currentScript`.
  - 20 more bundle modules passed the free-variable check and moved to `modules/*.js` (midi-cursor, score-pdf, score-pages, score-repeats, score-notation,
    sheet-zoom, visual-timeline, subtitles, mev-cursor, pcm-cache, stft, web-midi, extras, tuning, sf2, midi, video-pitch, media-effects, media-stretch, view);
    the score / sheet modules are no longer reserved. Modules under about 2.5 KB (wasm-engine, eq-editor, media-eq, packed-mev, wav-export, recent, media-balance,
    midi-devices, ort-worker-local) stay in the bundle: a file per 300 bytes costs a request each. Closure-bound and still in the bundle: `app.js`, `media-view`,
    `sheet-view`, `reverse-recording`, `large-pcm`, `pcm-progress`, `mev-cache`, `mev-client`, `playlist`, `media-noise`, `external-stream`, `realtime`, `audio-render`,
    `audio-fallback`, `ort-local`.
  - Still inline on purpose: the `hmp-app` class (line 2), the COI service-worker gate, the `HMP_STORAGE_*` / fetch-helper block (globals the next scripts use),
    the tiny `hmpSegSw` / `hmpViewerState` scripts and the four `HMP Web vNN` version labels (the release bumps them in `index_dev.html`).
  - Tests that matched page text read it through `tools/page-source.cjs` (`pageSource()` puts the split files back inline, in place); `tools/count-extensions.mjs` too.
    `test-app-modules.cjs` syntax-checks every inline script and every split file, and checks references and the module registry.
  - `tools/version-assets.mjs` needed no change: it already follows `<link href>` and `<script src>`; the new references carry `?v=0` and `--check` reports exactly those placeholders until the release `--write`.
  - Free-variable check: parse `hmp-page-main.js` with the TypeScript parser (no lib), and for every identifier in a module function ask the type checker for its symbol;
    a symbol declared outside the function (in the page closure) blocks the move. A throw-away script was used; the recipe above is enough to redo it.
- index_dev.html: 1.02 MB -> about 88 KB (hmp-page-main.js is about 0.69 MB, the 20 modules about 0.24 MB).
- Not done: `app.js` (436 KB), `media-view`, `sheet-view` and the other closure-bound modules still live in `hmp-page-main.js` until `makeWorker`, `embeddedFetch` and the `hmp*` helpers become shared modules.
