@echo off
rem Builds HMP.exe from HMP-stub.c on Windows. Run from this folder. Needs ONE of: MSVC (Developer Command Prompt), or mingw-w64 (gcc, windres), or zig.
rem The result is written to ..\HMP-new.exe (the existing ..\HMP.exe is NOT replaced; rename it yourself after testing).
setlocal
where cl >nul 2>nul && goto msvc
where gcc >nul 2>nul && goto mingw
where zig >nul 2>nul && goto zig
echo No compiler found. Install Visual Studio Build Tools, or mingw-w64, or zig. See WINDOWS-BUILD.md.
exit /b 1
:msvc
rc /nologo HMP.rc || exit /b 1
cl /nologo /O1 /W3 /DUNICODE /D_UNICODE HMP-stub.c HMP.res /Fe:..\HMP-new.exe /link /SUBSYSTEM:WINDOWS user32.lib shell32.lib || exit /b 1
goto done
:mingw
windres HMP.rc -O coff -o HMP-res.o || exit /b 1
gcc -Os -municode -mwindows -o ..\HMP-new.exe HMP-stub.c HMP-res.o -lshell32 -luser32 || exit /b 1
goto done
:zig
zig rc /nologo HMP.rc 2>nul
zig cc -Os -municode -mwindows -target native-windows-gnu -o ..\HMP-new.exe HMP-stub.c -lshell32 -luser32 || exit /b 1
echo (zig build has no icon/version resource unless "zig rc" worked)
:done
echo Built ..\HMP-new.exe
endlocal
