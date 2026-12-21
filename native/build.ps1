$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root "dist"
$source = Join-Path $PSScriptRoot "vc_narrator_speech.cpp"
$dll = Join-Path $dist "vc-narrator-speech.dll"
New-Item -ItemType Directory -Force $dist | Out-Null

# Run from an x64 Native Tools Command Prompt for Visual Studio.
cl.exe /nologo /std:c++17 /O2 /EHsc /MT /LD /DUNICODE /D_UNICODE `
   $source /Fe:$dll /link sapi.lib ole32.lib uuid.lib
if ($LASTEXITCODE -ne 0) { throw "cl.exe failed with exit code $LASTEXITCODE" }

$hash = (Get-FileHash -Algorithm SHA256 $dll).Hash.ToLowerInvariant()
Set-Content -NoNewline -Path (Join-Path $dist "vc-narrator-speech.sha256") -Value $hash
Write-Host "Built $dll"
Write-Host "SHA-256: $hash"
