/* HMP.exe: tiny GUI-subsystem stub. Starts "pythonw.exe hmp-launcher.py <args>" with no console window, then exits.
 * Build: see WINDOWS-BUILD.md. Not compiled or tested yet (written on Linux). */
#include <windows.h>
#include <shellapi.h>
#include <wchar.h>

static void say(const wchar_t *text) { MessageBoxW(NULL, text, L"HMP", MB_OK | MB_ICONINFORMATION); }

static int exists(const wchar_t *path) { DWORD a = GetFileAttributesW(path); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR cmd, int show) {
    SetCurrentProcessExplicitAppUserModelID(L"HMP.App");
    wchar_t self[MAX_PATH * 2], dir[MAX_PATH * 2], launcher[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(NULL, self, MAX_PATH * 2);
    if (!n || n >= MAX_PATH * 2) { say(L"HMP could not find its own folder."); return 1; }
    wcscpy(dir, self);
    wchar_t *slash = wcsrchr(dir, L'\\');
    if (slash) *slash = 0;
    swprintf(launcher, MAX_PATH * 2, L"%ls\\hmp-launcher.py", dir);
    if (!exists(launcher)) { say(L"HMP needs hmp-launcher.py next to HMP.exe."); return 1; }

    /* Python: pythonw.exe from PATH (the python.org installer can add it), else the "py" launcher's windowed twin. */
    wchar_t python[MAX_PATH * 2];
    if (!SearchPathW(NULL, L"pythonw.exe", NULL, MAX_PATH * 2, python, NULL)) {
        say(L"HMP needs Python 3.8 or newer (python.org, tick \"Add python.exe to PATH\"). Install it and start HMP again.");
        ShellExecuteW(NULL, L"open", L"https://www.python.org/downloads/windows/", NULL, NULL, SW_SHOWNORMAL);
        return 1;
    }
    /* Command line: "pythonw" -I "launcher" <the arguments HMP.exe received, unchanged> */
    wchar_t line[8192];
    swprintf(line, 8192, L"\"%ls\" -I \"%ls\" %ls", python, launcher, cmd ? cmd : L"");
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(python, line, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, dir, &si, &pi)) {
        say(L"HMP could not start Python. Reinstall Python 3.8 or newer and try again.");
        return 1;
    }
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    return 0;
}
