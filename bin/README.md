# Portable apps (no installation)

**These programs are only glue.** They contain none of HMP's code. Each one is a tiny launcher (about 0.1 MB) that starts HMP Web, the same web app you get at https://hyon3000.github.io/hmpweb/, in its own app window. HMP Web does all the work: it is the same code and the same performance as using the website directly, because it *is* the website. They do not bundle, copy, translate or slow it down. When HMP Web is updated, these programs need no update.

- **Windows:** double-click `HMP-windows-x64.exe`. It opens HMP in its own window (Microsoft Edge in app mode, no tabs or address bar). Windows may show a SmartScreen warning because the file is not code-signed: choose "More info" then "Run anyway".
- **Ubuntu / Linux:** HMP opens in its own window if Chrome, Chromium, Edge or Brave is installed; otherwise it asks once to download a small browser component (about 200 MB, kept in `~/.local/share/hmp-web`, removable with `--remove-browser`). Double-click `hmp-web-linux-x64` (if Files asks, choose Run), or run `./hmp-web-linux-x64`. If it does not start, right-click, Properties, Permissions, "Allow executing as program".
- Nothing is installed. Put the file next to an HMP folder (with `index.html`) to use that copy offline; otherwise the hosted site opens.
- First start opens a page where you tick the file types HMP should open (all ticked; untick any you prefer another app for; Apply or Skip). Open it again with `--associate`; remove everything with `--unassociate`.
- `SHA256SUMS` lists checksums. Built with `make all install-bin` (see `native_glue/README.md`).
- Executables and scripts are never registered as HMP file types.
