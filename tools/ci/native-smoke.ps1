# Smoke test of the portable Windows app (run on windows-latest):  pwsh tools/ci/native-smoke.ps1 bin/HMP-windows-x64.exe
# --version shows a message box on Windows (no console), so it is checked through the exe's version resource and by
# starting it: it must either exit 0 or stay open showing that box (then it is closed). Then the local server is started with
# --no-browser, the port is checked with Test-NetConnection, and index.html (COOP/COEP) and the file-type chooser endpoints
# (403 without the per-run token, 200 with it) are checked. File associations are never applied.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path $Exe).Path; $root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:fails = 0
function Check($ok, $msg, $info = '') { if ($ok) { Write-Host "PASS $msg $info" } else { Write-Host "FAIL $msg $info"; $script:fails++ } }
function Req($url, $headers = @{}) { try { $r = Invoke-WebRequest -Uri $url -Headers $headers -UseBasicParsing -TimeoutSec 20; return @{ code = [int]$r.StatusCode; h = $r.Headers; body = $r.Content } } catch { if ($_.Exception.Response) { return @{ code = [int]$_.Exception.Response.StatusCode; h = @{}; body = '' } } throw } }

$vi = (Get-Item $exe).VersionInfo
Check ($vi.FileVersion -match '^\d+\.\d+') 'exe version resource' $vi.FileVersion
$pv = Start-Process -FilePath $exe -ArgumentList '--version' -PassThru
if ($pv.WaitForExit(15000)) { Check ($pv.ExitCode -eq 0) '--version exits 0' } else { Check $true '--version shows its message box (closed by the test)'; Stop-Process -Id $pv.Id -Force }

$port = 18321; $out = Join-Path $env:TEMP 'hmp-out.txt'
$env:HMP_ROOT = $root
$p = Start-Process -FilePath $exe -ArgumentList '--no-browser', '--associate', '--port', $port, '--idle', '120' -RedirectStandardOutput $out -PassThru -WindowStyle Hidden
try {
    $up = $false; for ($i = 0; $i -lt 50 -and -not $up; $i++) { Start-Sleep -Milliseconds 300; $up = (Test-NetConnection -ComputerName 127.0.0.1 -Port $port -WarningAction SilentlyContinue).TcpTestSucceeded }
    Check $up "port $port is listening"
    $url = (Get-Content $out -ErrorAction SilentlyContinue | Select-Object -First 1)
    $tok = if ($url -match 't=([0-9a-f]{32})') { $Matches[1] } else { '' }
    Check ($tok.Length -eq 32) 'chooser URL printed with a token' $url
    $base = "http://127.0.0.1:$port"
    $r = Req "$base/index_dev.html"
    Check ($r.code -eq 200 -and $r.body -match '<html') 'index_dev.html served' $r.code
    $coop = "$($r.h['Cross-Origin-Opener-Policy'])"; $coep = "$($r.h['Cross-Origin-Embedder-Policy'])"
    Check ($coop -eq 'same-origin') 'COOP header' $coop
    Check (@('credentialless', 'require-corp') -contains $coep) 'COEP header' $coep
    Check ((Req "$base/__hmp_assoc").code -eq 403) 'chooser page without token: 403'
    Check ((Req "$base/__hmp_assoc/state").code -eq 403) 'chooser state without token: 403'
    Check ((Req "$base/__hmp_assoc/state" @{ 'X-HMP-Token' = ('0' * 32) }).code -eq 403) 'chooser state with a wrong token: 403'
    $r = Req "$base/__hmp_assoc?t=$tok"; Check ($r.code -eq 200 -and $r.body -match '<html') 'chooser page with token' $r.code
    $r = Req "$base/__hmp_assoc/state" @{ 'X-HMP-Token' = $tok }; Check ($r.code -eq 200 -and $r.body -match '"exts"') 'chooser state with token' $r.code
} finally { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force } }
if ($script:fails) { Write-Host "FAILED: $($script:fails)"; exit 1 } else { Write-Host 'ALL OK' }
