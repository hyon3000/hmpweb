# native_glue: portable HMP apps (finish-and-forget)

One small C file, `app/hmp-app.c`, builds both apps. They are portable: no installer, no admin rights, no Python/Node/Electron.
Prebuilt files are in `../bin/` (see `bin/README.md`). The web app is NOT bundled, so web changes never need a rebuild.

**Double-click does this:** if an HMP folder (a folder with `index.html`) sits next to the program, in its parent folder, or (Linux) in `/opt/hmp-web`,
the program serves it on 127.0.0.1 (random port, same isolation headers as the site, byte ranges, `Open with` files); otherwise it uses the hosted site https://hyon3000.github.io/hmpweb/.
Either way HMP opens in its OWN window (no tabs, no address bar, own taskbar entry; the title and icon come from the page): a Chromium-based browser started in `--app` mode with a separate HMP profile folder, so it is a separate process and window and the page keeps cross-origin isolation, WebAssembly threads, WebGPU and OPFS. The window IS the web app (same code, same speed).
- **Windows:** Microsoft Edge (found through the App Paths registry key or Program Files), else Chrome or Brave; profile in `%LOCALAPPDATA%\HMP\Browser`. None found: the default browser (a normal tab).
- **Linux:** google-chrome, chromium, microsoft-edge or brave-browser if installed; else a browser component HMP downloaded earlier (see below); else, once, a page asks whether to download it; "Not now" opens a normal tab in the default browser and never asks again (`--get-browser` shows the question again). Profile in `~/.config/hmp-web/profile`.
- **Linux component (opt-in, only if no Chromium-family browser exists):** the pinned official Chrome for Testing build from Google's storage (`shared/browser-pin.json`: version, URL, sha256), about 200 MB download, 414 MB on disk in `~/.local/share/hmp-web/browser`. The checksum is verified BEFORE extraction (a mismatch deletes the file and nothing is installed), disk space is checked, the page shows progress. It needs `curl` or `wget`, `sha256sum` and `unzip` or `python3` (all normal on Ubuntu). The sandbox stays on; only if the copy dies at once (no user namespaces) it is retried with `--no-sandbox` in the isolated profile. Remove it with `--remove-browser`.
- WebView2 / WebKitGTK embedding is not implemented (Edge/Chromium `--app` needs no extra code or libraries).
It stops by itself when the app window is closed (or 5 minutes without the page); a second start opens another window on the running copy.
On the first start (and with `--associate`) it also opens a file-types page (`app/file-types.html`, served by the same tiny server at `/__hmp_assoc?t=<per-run token>`): groups Music, Scores (incl. MIDI), Video, Images, Documents, Spreadsheets, Presentations, Drawings, Other, every box checked, Apply or Skip. Apply registers EXACTLY the checked set (and removes what was unchecked); nothing is registered before that. Skip/Apply remember that it was asked.
Executables and scripts (exe, bat, msi, dll, js, vbs, sh, deb ... see `neverRegister` in `shared/file-types.json`) are never registered, even if a request asks for them. Undo: `--unassociate`. Options: `--help --version --no-browser --port N --idle S --page NAME --associate --unassociate --get-browser --remove-browser`; env `HMP_ROOT=<folder>`.

| File | Purpose |
|---|---|
| `app/hmp-app.c` | the whole program (portable core + small Windows/POSIX parts, commented) |
| `app/hmp-open.js` | script the local server adds to the page: keep-alive, window title, hands over the opened file |
| `app/get-browser.html` | the one-time "download the browser component?" page (Linux; embedded like the chooser) |
| `shared/browser-pin.json` | pinned Chrome for Testing download for Linux |
| `app/HMP.rc` | Windows icon + version resource |
| `app/file-types.html` | the chooser page (self-contained; the build embeds it into the program). Its list is filled in by `make filetypes`. |
| `shared/file-types.json` | one-time snapshot: 398 extensions with a viewer/player/editor, each with its `group` (no generic text, executables or shortcuts). Regenerated only by `make filetypes`; nothing checks it against the web app. |
| `scripts/test-chooser.mjs` | optional node check of the page logic (listed once, all checked, apply = checked set) |
| `scripts/*.sh` | what each `make` target runs |

Windows registers per user in HKCU only (Open with + Default apps; Windows keeps its own protected default). Linux writes `~/.local/share/applications/hmp-web.desktop`
(MIME types looked up in `/usr/share/mime/globs2`) and runs `xdg-mime default` for the chosen types only; no zenity needed.

## Build (`make help`)
Needs `sh`, `make`, and a compiler: `zig` on PATH, or it is downloaded once into `native_glue/build/tools` (zig 0.17.1 from ziglang.org, sha256 checked; build tool only, never committed).
`make all install-bin` writes `bin/` and `bin/SHA256SUMS`; `make bin-check` verifies them. Everything else is in `native_glue/build/` (git-ignored).
Verified here: the page renders (headless Firefox), the endpoints work on Linux in a temp HOME (apply subset, switch, unapply) and under Wine (registry shows only the chosen types); both files link, the ELF serves and exits on SIGTERM, the exe runs under Wine and its registry writes work. Not tested: a real Windows desktop (browser launch, message box).
