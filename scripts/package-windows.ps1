param(
  [string]$Version = "1.3.0",
  [string]$Tag = "",
  [string]$BuildDir = "build-release",
  [switch]$SkipTests,
  [switch]$NoInstaller
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $Tag) { $Tag = "v$Version" }

# Auto-detect MSYS2 prefix (clang64 or ucrt64)
$MsysPrefix = $null
$MsysPrefixPosix = $null
foreach ($cand in @("clang64", "ucrt64")) {
  if (Test-Path "C:\msys64\$cand\bin\cmake.exe") {
    $MsysPrefix = "C:\msys64\$cand"
    $MsysPrefixPosix = "/$cand"
    break
  }
}
if (-not $MsysPrefix) {
  throw "Could not find MSYS2 clang64 or ucrt64 toolchain under C:\msys64"
}
Write-Host "Using MSYS2 toolchain: $MsysPrefix"

$env:PATH = "$MsysPrefix\bin;C:\msys64\usr\bin;$env:PATH"
$BuildPath = Join-Path $RepoRoot $BuildDir

# Configure & build Release
& "$MsysPrefix\bin\cmake.exe" -S $RepoRoot -B $BuildPath -G Ninja -DCMAKE_BUILD_TYPE=Release
if ($LASTEXITCODE -ne 0) { throw "CMake configure failed" }
& "$MsysPrefix\bin\cmake.exe" --build $BuildPath --parallel
if ($LASTEXITCODE -ne 0) { throw "CMake build failed" }

if (-not $SkipTests) {
  & "$MsysPrefix\bin\ctest.exe" --test-dir $BuildPath --output-on-failure
  if ($LASTEXITCODE -ne 0) { throw "CTest failed" }
}

$DistRoot = Join-Path $RepoRoot "dist"
$StageName = "colosseum-$Tag-windows-x64"
$StageDir = Join-Path $DistRoot $StageName
$BinDir = Join-Path $StageDir "bin"
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $StageDir
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

# Install colo.exe + opentui.dll into bin/
& "$MsysPrefix\bin\cmake.exe" --install $BuildPath --prefix $BinDir
if ($LASTEXITCODE -ne 0) { throw "CMake install failed" }

# Copy all required MSYS2 runtime DLLs using ldd
$ColoPosix = (& "C:\msys64\usr\bin\cygpath.exe" -u (Join-Path $BinDir "colo.exe")).Trim()
$OtPosix = (& "C:\msys64\usr\bin\cygpath.exe" -u (Join-Path $BinDir "opentui.dll")).Trim()
$lddOut = & "C:\msys64\usr\bin\bash.exe" -c "PATH='$MsysPrefixPosix/bin:/usr/bin' ldd '$ColoPosix' '$OtPosix'"
$dllPaths = $lddOut | ForEach-Object {
  if ($_ -match "=>\s+($MsysPrefixPosix/[^\s]+)\s") { $matches[1] }
} | Sort-Object -Unique

foreach ($dp in $dllPaths) {
  $winSrc = "C:\msys64" + ($dp -replace '/', '\')
  if (Test-Path $winSrc) {
    Copy-Item -Force $winSrc $BinDir
  }
}

# Copy GLib spawn helpers & OpenSSL CA certificate bundle fallback
foreach ($helper in @("gspawn-win64-helper.exe", "gspawn-win64-helper-console.exe")) {
  $hp = Join-Path "$MsysPrefix\bin" $helper
  if (Test-Path $hp) { Copy-Item -Force $hp $BinDir }
}
foreach ($ca in @("$MsysPrefix\etc\ssl\certs\ca-bundle.crt", "C:\msys64\usr\ssl\certs\ca-bundle.crt")) {
  if (Test-Path $ca) {
    Copy-Item -Force $ca (Join-Path $BinDir "ca-bundle.crt")
    break
  }
}

# Copy launchers, install/uninstall scripts, and docs
foreach ($f in @("colo.cmd", "colo-web.cmd", "install.ps1", "uninstall.ps1")) {
  Copy-Item -Force (Join-Path $RepoRoot "packaging\windows\$f") $StageDir
}
Copy-Item -Force (Join-Path $RepoRoot "README.md") $StageDir
Copy-Item -Force (Join-Path $RepoRoot "LICENSE") $StageDir

# Verify standalone execution with CLEAN PATH (no MSYS2!)
Write-Host "Verifying standalone colo.exe without MSYS2 on PATH..."
$pinfo = New-Object System.Diagnostics.ProcessStartInfo
$pinfo.FileName = Join-Path $BinDir "colo.exe"
$pinfo.Arguments = "--version"
$pinfo.UseShellExecute = $false
$pinfo.RedirectStandardOutput = $true
$pinfo.RedirectStandardError = $true
$pinfo.EnvironmentVariables["PATH"] = "C:\Windows\System32;C:\Windows"
$proc = [System.Diagnostics.Process]::Start($pinfo)
$vOut = $proc.StandardOutput.ReadToEnd().Trim()
$vErr = $proc.StandardError.ReadToEnd().Trim()
$proc.WaitForExit()
if ($proc.ExitCode -ne 0) {
  throw "Standalone verification FAILED (exit $($proc.ExitCode)): $vErr"
}
Write-Host "Standalone verified: $vOut"

# Create portable ZIP
$ZipPath = Join-Path $DistRoot "$StageName.zip"
Remove-Item -Force -ErrorAction SilentlyContinue $ZipPath
Compress-Archive -Path $StageDir -DestinationPath $ZipPath -CompressionLevel Optimal
Write-Host "Created portable archive: $ZipPath"

# Build NSIS Setup Installer if makensis is available
$SetupPath = Join-Path $DistRoot "$StageName-setup.exe"
$Makensis = Get-Command makensis -ErrorAction SilentlyContinue
if (-not $NoInstaller -and $Makensis) {
  Remove-Item -Force -ErrorAction SilentlyContinue $SetupPath
  & $Makensis.Source `
    "-DVERSION=$Version" `
    "-DSTAGE_DIR=$StageDir" `
    "-DOUT_FILE=$SetupPath" `
    (Join-Path $RepoRoot "packaging\windows\colosseum.nsi")
  if ($LASTEXITCODE -ne 0) { throw "makensis failed" }
  Write-Host "Created Windows Setup installer: $SetupPath"
} elseif (-not $NoInstaller) {
  Write-Warning "makensis not found. Install via MSYS2 pacman (-S mingw-w64-clang-x86_64-nsis) to build the .exe installer."
}

# Generate SHA256SUMS.txt
$sums = @()
foreach ($art in @($ZipPath, $SetupPath)) {
  if (Test-Path $art) {
    $h = (Get-FileHash -Path $art -Algorithm SHA256).Hash.ToLower()
    $sums += "$h  $(Split-Path -Leaf $art)"
  }
}
Set-Content -Path (Join-Path $DistRoot "SHA256SUMS.txt") -Value ($sums -join "`n") -Encoding ASCII
Write-Host "Artifacts ready in $DistRoot"
