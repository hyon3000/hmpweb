/* HMP.exe: GUI stub. Starts native\runtime\HMP-app.exe (the Electron shell) with the same arguments, then exits. */
#include <windows.h>
#include <wchar.h>
#include <stdarg.h>
#define PATH_CHARS 1024
#define LINE_CHARS 32768   /* CreateProcessW accepts at most 32767 characters */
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
static wchar_t line[LINE_CHARS];
int WINAPI wWinMain(HINSTANCE i, HINSTANCE p, PWSTR cmd, int s) {
    wchar_t self[PATH_CHARS], dir[PATH_CHARS], exe[PATH_CHARS + 64];
    DWORD n = GetModuleFileNameW(NULL, self, PATH_CHARS);
    if (n == 0 || n >= PATH_CHARS) { say(L"HMP could not find its own folder. Please move HMP to a folder with a shorter path."); return 1; }
    self[PATH_CHARS - 1] = 0;
    wcscpy(dir, self); wchar_t *sl = wcsrchr(dir, L'\\'); if (sl) *sl = 0;
    if (!fit(exe, PATH_CHARS + 64, L"%ls\\native\\runtime\\HMP-app.exe", dir)) { say(L"HMP could not find its own folder. Please move HMP to a folder with a shorter path."); return 1; }
    if (GetFileAttributesW(exe) == INVALID_FILE_ATTRIBUTES) { say(L"HMP needs native\\runtime\\HMP-app.exe next to HMP.exe."); return 1; }
    if (!fit(line, LINE_CHARS, L"\"%ls\" %ls", exe, cmd ? cmd : L"")) { say(L"Too many files were given to HMP at once. Please open fewer files at a time."); return 1; }
    STARTUPINFOW si = { sizeof si }; PROCESS_INFORMATION pi;
    if (!CreateProcessW(exe, line, NULL, NULL, FALSE, 0, NULL, dir, &si, &pi)) { say(L"HMP could not start. Please reinstall HMP and try again."); return 2; }
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess); return 0;
}
