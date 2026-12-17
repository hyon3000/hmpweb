# HMP on Windows: build and check

Nothing here was built or run on Windows (it was prepared on Linux). The existing `HMP.exe` in the repo root is a separate,
old .NET program (own web server, MIDI only) and is NOT touched. The new build is written to `HMP-new.exe`; after the
checks below, rename it to `HMP.exe` yourself.

## What the new HMP.exe does
`windows\HMP-stub.c` is a 60-line GUI program: it runs `pythonw.exe -I hmp-launcher.py <files>` hidden (no console flash) and exits.
The launcher (`hmp-launcher.py`) then serves the page on 127.0.0.1 and opens Edge or Chrome as an app window
(`--app`, own profile in `%LOCALAPPDATA%\HMP\Browser`, window title "HMP - file name", HMP icon). A second start while HMP runs
hands the file to the running launcher and opens one more app window. The launcher quits a few minutes after the last window closes.

## Needs
Python 3.8 or newer (python.org, "Add python.exe to PATH"), Edge or Chrome, and ONE compiler: Visual Studio Build Tools (cl, rc),
or mingw-w64 (gcc, windres), or zig.

## Build
```
cd windows
build-windows.cmd
```
Result: `HMP-new.exe` in the repo root (icon `assets\icons\HMP.ico`, version resource, AppUserModelID `HMP.App`).

## Shortcuts
```
powershell -ExecutionPolicy Bypass -File windows\make-shortcuts.ps1
```
Creates `HMP.lnk` on the Desktop and in the Start menu with the HMP icon.

## Checklist (please verify on Windows)
1. `python hmp-launcher.py --no-browser` prints `http://127.0.0.1:PORT/index.html` and the page opens in a normal browser (COOP/COEP: `crossOriginIsolated` is true in the console).
2. `HMP-new.exe` starts with no black console window; an Edge/Chrome app window opens with no tabs/address bar, title "HMP", HMP icon.
3. `HMP-new.exe "C:\path with spaces\file.mid"`, a `.mp4`, `.pdf`, `.docx`, `.png`, a UNC path `\\server\share\x.wav` and a file with Korean/accented letters: each opens in the right viewer.
4. `python hmp-launcher.py file:///C:/Users/me/x.png` opens the file.
5. Start `HMP-new.exe a.png`, then `HMP-new.exe b.mid` while it runs: Task Manager shows one Python process; a second window opens.
6. Close all HMP windows: within about 2.5 minutes `pythonw.exe` disappears from Task Manager (it should not stay).
7. Task Manager shows `HMP.exe` only briefly (the stub exits); the long-running process is pythonw.exe and msedge/chrome. If you want the long-running process itself named HMP, see "Not covered" below.
8. `python hmp-launcher.py --capture-dev2`: global F2 toggles recording while another application has focus; closing the window releases F2 (no "unavailable" after restart).
9. Edge/Chrome menu "Install HMP" (PWA, from the hosted site): installs; right-click a `.mid`/`.png` > Open with > HMP opens it.
10. Without Python installed: HMP-new.exe shows a friendly message and opens python.org.

## Not covered
- Task Manager's Name column shows the real programs (pythonw.exe, msedge.exe). Renaming a copy of the browser or of Python breaks updates, signatures or DLL lookup, so it is not done.
  The taskbar group/title/icon do say HMP (separate profile + title + icon).
- A PyInstaller one-file build (`pyinstaller --noconsole --icon assets\icons\HMP.ico hmp-launcher.py`) would make the long-running process
  itself `hmp-launcher.exe`; the page files must then stay next to it. Untested.
