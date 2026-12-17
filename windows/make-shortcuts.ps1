# Creates "HMP" shortcuts (Desktop and Start menu) that start HMP with the HMP icon. Run in PowerShell:
#   powershell -ExecutionPolicy Bypass -File windows\make-shortcuts.ps1
# Uses HMP-new.exe / HMP.exe next to hmp-launcher.py when present, otherwise pythonw.exe + hmp-launcher.py.
$root = Split-Path -Parent $PSScriptRoot
$icon = Join-Path $root 'assets\icons\HMP.ico'
$exe = @('HMP-new.exe','HMP.exe') | ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
    $link = $shell.CreateShortcut((Join-Path $folder 'HMP.lnk'))
    if ($exe -and $exe -like '*HMP-new.exe') { $link.TargetPath = $exe }
    else {
        $py = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
        if (-not $py) { Write-Host 'Python 3.8+ (pythonw.exe) is needed. Install it from python.org and run this again.'; exit 1 }
        $link.TargetPath = $py
        $link.Arguments = '-I "' + (Join-Path $root 'hmp-launcher.py') + '"'
    }
    $link.WorkingDirectory = $root
    $link.IconLocation = $icon
    $link.Description = 'HMP - viewer for huge files'
    $link.Save()
    Write-Host ('Created ' + (Join-Path $folder 'HMP.lnk'))
}
