/* HMP.exe: GUI stub. Starts native\runtime\HMP-app.exe (the Electron shell) with the same arguments, then exits. */
#include <windows.h>
#include <wchar.h>
int WINAPI wWinMain(HINSTANCE i, HINSTANCE p, PWSTR cmd, int s) {
    wchar_t self[1024], dir[1024], exe[1100], line[9000];
    GetModuleFileNameW(NULL, self, 1024);
    wcscpy(dir, self); wchar_t *sl = wcsrchr(dir, L'\\'); if (sl) *sl = 0;
    _snwprintf(exe, 1100, L"%ls\\native\\runtime\\HMP-app.exe", dir);
    if (GetFileAttributesW(exe) == INVALID_FILE_ATTRIBUTES) { MessageBoxW(NULL, L"HMP needs native\\runtime\\HMP-app.exe next to HMP.exe.", L"HMP", MB_OK); return 1; }
    _snwprintf(line, 9000, L"\"%ls\" %ls", exe, cmd ? cmd : L"");
    STARTUPINFOW si = { sizeof si }; PROCESS_INFORMATION pi;
    if (!CreateProcessW(exe, line, NULL, NULL, FALSE, 0, NULL, dir, &si, &pi)) return 2;
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess); return 0;
}
