/* HMP.exe: tiny GUI-subsystem stub. Starts "pythonw.exe hmp-launcher.py <args>" with no console window, then exits.
 * Build: see WINDOWS-BUILD.md. Not compiled or tested yet (written on Linux). */
#include <windows.h>
#include <shellapi.h>
#include <wchar.h>
#include <stdarg.h>

static void say(const wchar_t *text) { MessageBoxW(NULL, text, L"HMP", MB_OK | MB_ICONINFORMATION); }

/* Formats into buf; returns 0 (and leaves an empty string) when the result would not fit. */
static int fit(wchar_t *buf, size_t size, const wchar_t *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int r = _vsnwprintf(buf, size, fmt, ap);
    va_end(ap);
    buf[size - 1] = 0;
    if (r < 0 || (size_t)r >= size) { buf[0] = 0; return 0; }
    return 1;
}

#define LINE_CHARS 32768   /* CreateProcessW accepts at most 32767 characters */
static wchar_t line[LINE_CHARS];

static int exists(const wchar_t *path) { DWORD a = GetFileAttributesW(path); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR cmd, int show) {
    SetCurrentProcessExplicitAppUserModelID(L"HMP.App");
    wchar_t self[MAX_PATH * 2], dir[MAX_PATH * 2], launcher[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(NULL, self, MAX_PATH * 2);
    if (!n || n >= MAX_PATH * 2) { say(L"HMP could not find its own folder. Please move HMP to a folder with a shorter path."); return 1; }
    self[MAX_PATH * 2 - 1] = 0;
    wcscpy(dir, self);
    wchar_t *slash = wcsrchr(dir, L'\\');
    if (slash) *slash = 0;
    if (!fit(launcher, MAX_PATH * 2, L"%ls\\hmp-launcher.py", dir)) { say(L"HMP could not find its own folder. Please move HMP to a folder with a shorter path."); return 1; }
    if (!exists(launcher)) { say(L"HMP needs hmp-launcher.py next to HMP.exe."); return 1; }

    /* Python: pythonw.exe from PATH (the python.org installer can add it), else the "py" launcher's windowed twin. */
    wchar_t python[MAX_PATH * 2];
    DWORD pn = SearchPathW(NULL, L"pythonw.exe", NULL, MAX_PATH * 2, python, NULL);   /* too long a path returns the needed size instead */
    if (!pn || pn >= MAX_PATH * 2) {
        say(L"HMP needs Python 3.8 or newer (python.org, tick \"Add python.exe to PATH\"). Install it and start HMP again.");
        ShellExecuteW(NULL, L"open", L"https://www.python.org/downloads/windows/", NULL, NULL, SW_SHOWNORMAL);
        return 1;
    }
    /* Command line: "pythonw" -I "launcher" <the arguments HMP.exe received, unchanged> */
    if (!fit(line, LINE_CHARS, L"\"%ls\" -I \"%ls\" %ls", python, launcher, cmd ? cmd : L"")) {
        say(L"Too many files were given to HMP at once. Please open fewer files at a time.");
        return 1;
    }
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(python, line, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, dir, &si, &pi)) {
        say(L"HMP could not start Python. Reinstall Python 3.8 or newer and try again.");
        return 1;
    }
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    return 0;
}
