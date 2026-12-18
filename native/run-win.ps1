$env:Path += ";$env:USERPROFILE\scoop\apps\nodejs-lts\current"
Set-Location $PSScriptRoot
& .\node_modules\.bin\electron.cmd . @args
