# HMP native shell (glue only)

A sealed, thin Electron wrapper around the web app in the parent folder. Web development continues in the web files only;
this folder should rarely change. It does exactly four things:

1. Serves the HMP folder on 127.0.0.1 with the isolation headers + byte ranges (`main.js`), opens it in a normal window.
2. Reads local files by path (command line, second start, shortcut targets). No file-picker prompts (`preload.js`, `shim.js`).
   Web-side contract: `globalThis.hmpNative` (only in this shell) with `readLocalFile(path)`, `openFolder(path)`, `pathOf(file)`.
3. Docking: drag a dialog's caption out of the window -> own OS window; move that window back over the main window -> merged again.
4. Allows camera/mic/screen/MIDI without prompts.

Run: `npm install` then `npm start` (set `HMP_ROOT` to use another HMP folder). Build: `npm run dist:win` / `npm run dist:linux`.
The HMP folder (with companion files from hmpweb_storage) sits next to the built executable.
