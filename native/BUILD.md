# HMP native shell: build and run

The shell is source only (`main.js`, `preload.js`, `shim.js`, `package.json`). The Electron runtime is a build result (~270 MB) and is **not in git**
(`native/.gitignore` skips `runtime/`, `node_modules/`, `dist/`).

## Needs
- Node.js 20 or newer (npm included).
- The HMP folder (the web app) one level above `native/`, with the large companion files from `hmpweb_storage` merged in
  (see "Companion files"). The shell serves that folder; it never edits it.

## Run from source (Windows, Linux, macOS)
```
cd native
npm install
npm start                     # HMP_ROOT=<folder> to use another HMP folder; HMP_PAGE=index_dev.html for another page
npm start -- path/to/file.mid # open a file
```

## Companion files (hmpweb_storage)
```
git clone https://github.com/hyon3000/hmpweb_storage.git     # large files use Git LFS: run `git lfs install` once first
```
Copy its contents into the HMP folder **without overwriting** `index.html`, `license`, `readme.md`
(Windows: `robocopy hmpweb_storage hmpweb /E /XO /XD .git /XF index.html license readme.md`;
Linux: `rsync -a --exclude .git --exclude index.html --exclude license --exclude readme.md hmpweb_storage/ hmpweb/`).

## Windows package (what HMP.exe uses)
Layout next to `index.html`:
```
HMP.exe                          tiny stub (windows/HMP-native.c) that starts native\runtime\HMP-app.exe with the same arguments
native\runtime\HMP-app.exe       Electron, renamed; native\runtime\resources\app\ = main.js preload.js shim.js package.json
```
1. `cd native && npm install`. If `native\node_modules\electron\dist\electron.exe` is missing afterwards (extraction failed),
   unzip the cached `electron-v<ver>-win32-x64.zip` from `%LOCALAPPDATA%\electron\Cache` into `node_modules\electron\dist`
   and write `electron.exe` into `node_modules\electron\path.txt`.
2. `copy` `node_modules\electron\dist` to `native\runtime`, rename `electron.exe` to `HMP-app.exe`, delete `resources\default_app.asar`,
   create `resources\app\` with the four source files (package.json without `devDependencies`, `build`, `scripts`).
3. Build the stub: `gcc -Os -DUNICODE -D_UNICODE -mwindows -o HMP.exe HMP-native.c HMP-res.o -luser32`
   (an old MinGW without `-municode` also needs the small `WinMain` shim that calls `wWinMain`; MSVC: `cl /DUNICODE /D_UNICODE HMP-native.c /link /SUBSYSTEM:WINDOWS user32.lib`).
   The icon resource comes from `windows\HMP.rc` (`windres HMP.rc -O coff -o HMP-res.o`).
4. Put `HMP.exe` in the HMP folder root. Checks: `HMP.exe file.png` opens the file; no file chooser appears; `crossOriginIsolated` is true.

Alternative with electron-builder: `npm run dist:win` (directory build in `native/dist`); then keep `index.html` and the HMP files beside the built exe.

## Linux package
Build on Linux (electron-builder cannot cross-build deb/AppImage reliably from Windows):
```
cd native && npm install && npm run dist:linux     # AppImage + deb in native/dist
```
Output: `dist/HMP-1.0.0.AppImage` (~108 MB) and `dist/hmp-native_1.0.0_amd64.deb` (~75 MB, installs to `/opt/HMP`, command `hmp`).
The HMP folder (with companion files) is looked up in this order: `HMP_ROOT`; next to the `.AppImage` file (the real file, via `$APPIMAGE`);
up to 4 folders above the executable; `/opt/HMP`, `/usr/share/hmp`, `~/HMP`, `~/hmpweb`. Set `HMP_ROOT=/path/to/hmpweb` to be explicit.
Verified on Ubuntu 20.04 (Node 24, Electron 33.4, electron-builder 25.1.8): run from source, AppImage (`--appimage-extract-and-run` also works without FUSE)
and the checks below all pass. The AppImage adds `--no-sandbox` itself (no setuid helper inside an image; needed on Ubuntu 24.04+ where unprivileged user
namespaces are restricted); the deb installs `chrome-sandbox` setuid. Not tested: a real desktop session (Wayland/X11 window docking by hand).
Headless test (no display): add `--ozone-platform=headless --disable-gpu --remote-debugging-port=9333`.
The `.deb` needs `homepage` and `maintainer` in `package.json` (set; the maintainer text points to issues and pull requests, no email address is stored); the deb is not installed by any step here.

## What the shell is allowed to do (keep it this small)
Serve the folder with isolation headers and byte ranges; read local files by path; dock/undock dialogs as OS windows;
grant camera/mic/screen/MIDI without prompts. New features belong in the web app, not here. Web-side contract: `globalThis.hmpNative`
(`readLocalFile`, `openFolder`, `pathOf`; exists only inside this shell).

## Quick checks (any platform)
`npm start -- --remote-debugging-port=9333`, then in the page: `crossOriginIsolated === true`, `typeof hmpNative === 'object'`,
`typeof showOpenFilePicker === 'undefined'`. Opening Settings and dragging its caption out of the window creates a second window; moving that
window back over the main window and stopping merges it again.
