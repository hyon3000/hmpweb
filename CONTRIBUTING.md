# Contributing to HMP Web

HMP Web is a viewer for huge files and a media editor that runs entirely in the browser.
The most important promise of this project is this: **a file larger than the computer's
hardware capacity (for example larger than its RAM) must always open.**
Everything below serves that promise.

Extra features that work only on small or medium files are welcome (for example the MIDI
tools or the audio editor's RAM mode). They are allowed as long as they never stop a huge
file from opening: a big file must either take the scalable path, or the feature must step
aside quietly and leave the plain viewer working. Heavy features must also be loaded only
when they are used, so they cost nothing for users who do not need them.

## 1. Opening a file must use close to O(1) memory — and you must verify it

The path that opens and shows a file must not let memory grow with the size of the file. If it grows at all, the slope must be
very small (a few percent of the file size at most), and the bulk of the data must live on
disk (OPFS / segment files), not in RAM.

- Process a file in windows, tiles, segments or streams. Never read a whole large file into
  an `ArrayBuffer`, a `Blob` copy, a string or a big JS array.
- Index structures must be tiny per item (bytes per note / shape / frame, not objects).
- Release what you allocate: object URLs, workers, `AudioContext`s, canvases, textures,
  OPFS handles. Opening and closing a viewer 20 times must leave memory and DOM flat.

Optional features for small files may use more memory, but only up to a stated limit; above
that limit they must refuse politely or fall back (see rule 2).

**Verification is mandatory, not optional.** For every change that touches how a file is opened or read:

1. Generate test files at several sizes (for example 10 MB, 100 MB, 1 GB, and a sparse file
   larger than that), not just one.
2. Measure peak and steady memory of the browser process (RSS or `VmHWM`) at each size.
3. Check that the memory difference between sizes is flat, or report the slope in MB per MB.
4. Put the numbers in your pull request. "It feels fine" does not count.

## 2. Very large files must always open

Every supported file type must open its huge files, in any supported browser, without the
user doing anything special:

- Big media opens segmented (windowed decode), long audio edits run from disk, large images
  decode tile by tile, big documents and CAD/SVG files are paged.
- The first picture or sound must appear quickly. Speed is the reason this project exists.
- If a path cannot handle a huge file, it must fall back to one that can. It must never fail
  with a raw error. Users are not technical: show a short, friendly English message.
- When you add a file type, add its huge-file path at the same time and test it.
- When you add a feature that cannot scale (it needs the whole file in memory), give it a
  size limit, check the limit before starting, and tell the user in a friendly sentence that
  the feature is available for smaller files. The file itself must still open and play or show.

## 3. Build it as a static app

HMP Web is served as plain static files (GitHub Pages).

- No server code, no database, no build step that the user has to run. Multi-file is fine.
- Everything runs in the browser: JavaScript, WebAssembly, workers, OPFS.
- Do not add a runtime dependency on a service you do not control. Large assets that must
  be fetched are listed in `THIRD_PARTY_NOTICES.md` with their licences.
- Features must degrade quietly when a browser capability is missing (no `SharedArrayBuffer`,
  no OPFS, no WebGL): use a slower path, not an error.

## 4. Parallel, fast and light: WebAssembly, SIMD, workers, WebGPU

Heavy loops belong in WebAssembly (use SIMD128 where it helps), run in workers, and use
several cores where the data can be split. Use WebGPU (or WebGL2) for work that is truly
data-parallel and stays on the GPU. Always choose the lightest algorithm that gives the
right result: fewer passes, fewer copies, smaller data structures.

- **Prefer fast languages where it matters.** Write hot loops (decoding, parsing, scanning,
  DSP, geometry) in a fast compiled language such as C, C++, Rust or Zig and compile them to
  WebAssembly (with SIMD), not in plain JavaScript. Use JavaScript for glue, UI and anything
  that is not performance-critical. Commit the built `.wasm` next to its source and a build
  script, so the site stays static and nobody has to build anything to run it. Check that the
  compiler and runtime libraries you use do not pull GPL code into the output (see rule 5).
- **Measure before you move code.** Compare wall time and CPU time per megabyte against the
  current path. Keep the new path only if it is not slower and the gain is worth the extra
  code. Uploading and reading back every tile can cost more CPU than a simple loop, so a GPU
  path that only moves data back and forth is not an improvement.
- Results must be identical to the plain JavaScript path (or the difference must be
  documented and tiny). Compare full-render hashes on real and damaged files.
- Every fast path needs a silent fallback to a slower one (no WebAssembly, no SIMD, no
  `SharedArrayBuffer`, no WebGPU, context lost). Keep a switch to turn each path off for tests.
- Do not use SIMD, threads or the GPU in a way that makes memory grow with file size (see rule 1).

## 5. Keep the code MIT: GPL only as a separate, replaceable module

HMP's own code is MIT (OR Beerware, see [license](license)). It must stay that way. The danger
is not that a GPL component exists; it is that HMP's own code becomes so tied to it that the
whole program would have to be GPL. Design so that can never happen.

If you need a GPL (or LGPL/AGPL) component, use it as a **module**:

- Keep it in its own folder and its own files, with its licence text and a source offer,
  and record it in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Load it at run time only when its feature is used, in its own worker or iframe.
  Never bundle it into `index*.html` or into an HMP MIT file.
- Talk to it through a small, narrow interface (messages or a few function calls), so it can be
  removed or replaced without touching the rest of HMP. The app must still start and every
  other feature must still work when the module is missing: the feature that needs it
  steps aside with a friendly message.
- Keep it **separable**: no MIT file may depend on the module's internal structures,
  copy its code, or be written as a modification of it. Do not put new HMP code inside a
  GPL file. Glue code that has to live next to the module stays in the module's folder under
  the module's licence and is as thin as possible.
- Do not copy, translate, port or "rewrite from reading" GPL code into HMP's own files.

Everything else you add must be permissive (MIT, BSD, Apache-2.0, ISC, MPL-2.0 for separate
files, OFL for fonts). Check the licence before you add anything, record it in
THIRD_PARTY_NOTICES.md, and keep the licence text next to the files. If you are unsure about a
licence, ask before you add the code.

The existing GPL modules are the FFmpeg core and its glue module, LibreDWG, and the TimGM6mb
SoundFont (a data asset). Follow the same pattern for any new one.

### Beerware: adding your name

HMP's own code is offered under MIT **or** Beerware (see [license](license)). If you want to
be in line for the beer that users may offer under the Beerware option, add your name to the
Beerware notice in the `license` file in the same pull request as your contribution.

Add your name only for a real contribution (code, fixes, tests, documentation that is
merged). A name added without a contribution will be removed.

## Other conventions

- All visible UI text is English and friendly. Never show raw error text to the user.
- Target the latest Chrome, Edge and Firefox.
- Keep edits small and focused. Check each changed script with `node --check` before you
  push, and load the page to confirm it reaches Ready with no console errors.
- Develop in the page files, not only in `index_dev.html`: the HTML and the few early inline scripts are in
  `index_dev.html`; the main script is `hmp-page-main.js`; app modules are `modules/*.js`; workers are `workers/*.js`;
  the CSS is `hmp-main.css` and `hmp-page.css`; the PSD viewer and the menu helper are `hmp-psd-viewer.js` and
  `hmp-menus.js` (map: docs/index-split-plan.md). Most changes need no edit in `index_dev.html`. `index.html` is the public
  page and is updated only when a release is deployed (the deploy copies `index_dev.html` over it; the split files are
  shared by both pages, referenced as `./x?v=...`). The four `HMP Web vNN` labels stay in `index_dev.html`.
- Code files are plain classic scripts (no `fetch` of code), so a local copy under `file://` works. They are not listed in
  the offline MANIFEST (`hmp-offline-assets.js` lists large companion assets only). A new `<script src>` / `<link>` is
  written with `?v=0`; the release run rewrites it.
- Bump the version label (`vNN`) on every push. Cache-busting `?v=` suffixes on module, worker and
  stylesheet URLs are content hashes: do not edit them by hand. Run `node tools/version-assets.mjs --write`
  at release time (`--check` verifies; see docs/parallel-work.md section 3).
- Do not commit secrets, tokens or generated test data.

## Native apps
The portable Windows/Linux apps are one C file in `native_glue/` (see its README); prebuilt files are in `bin/`. They open the hosted site or a local folder and need no rebuild when the web changes. `make help` lists the build targets; outputs go to `native_glue/build/` (ignored).

## Continuous integration
`.github/workflows/ci.yml` runs on every push and pull request to `main`: **node** (every test that needs no browser), **browsers** (the selenium tests in headless Firefox), **browsers-playwright** (`tools/ci/smoke.mjs`: opens WAV, MIDI, PDF, DOCX and TXT and the media / audio / score editors in Chromium, Firefox and WebKit, and fails on page or console errors), **windows** (`bin/HMP-windows-x64.exe`: version, local server, COOP/COEP, file-type chooser token) and **linux-bin** (same for `bin/hmp-web-linux-x64`). `tools/ci/tests.json` lists every test file with how it runs; a new `test-*.cjs|mjs|py` or `*.test.mjs` must be added there (the job fails otherwise), and a test that cannot run in CI gets a `skip` with the reason. Locally: `node tools/ci/run-tests.mjs check|node|selenium`. The CI helpers need no change to the web app, which stays build-free.
