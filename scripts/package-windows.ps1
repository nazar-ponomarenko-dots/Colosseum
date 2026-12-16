param(
  [string]$Version = "1.5.1",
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

# Build Native Vesper-Themed Windows Setup Installer (.exe)
$SetupPath = Join-Path $DistRoot "$StageName-setup.exe"
if (-not $NoInstaller) {
  Write-Host "Building native Vesper-themed Windows Setup Installer..."
  $InstBuildDir = Join-Path $BuildPath "installer"
  New-Item -ItemType Directory -Force -Path $InstBuildDir | Out-Null
  $InstRes = Join-Path $InstBuildDir "installer.res"
  $InstStub = Join-Path $InstBuildDir "colosseum-installer-stub.exe"
  $InstRc = Join-Path $RepoRoot "packaging\windows\installer\installer.rc"
  $InstSrc = Join-Path $RepoRoot "packaging\windows\installer\installer.c"

  & "$MsysPrefix\bin\windres.exe" $InstRc -O coff -o $InstRes
  if ($LASTEXITCODE -ne 0) { throw "windres failed for installer.rc" }

  $CcBin = if (Test-Path "$MsysPrefix\bin\cc.exe") { "$MsysPrefix\bin\cc.exe" } else { "$MsysPrefix\bin\gcc.exe" }
  & $CcBin -O2 -Wall -Wextra -municode -mwindows "-DAPP_VERSION_RAW=$Version" `
    $InstSrc $InstRes -o $InstStub `
    "-Wl,-Bstatic" -lz "-Wl,-Bdynamic" `
    -lgdiplus -ldwmapi -lcomctl32 -lole32 -lshell32 -luuid -ladvapi32 -lgdi32 -luser32
  if ($LASTEXITCODE -ne 0) { throw "Installer stub compilation failed" }

  # Assemble self-extracting setup.exe = [stub] + [portable zip] + [24-byte COLOSFX1 footer]
  Remove-Item -Force -ErrorAction SilentlyContinue $SetupPath
  $packProc = Start-Process -FilePath $InstStub -ArgumentList @("--pack-sfx", $ZipPath, $SetupPath) -Wait -PassThru
  if ($packProc.ExitCode -ne 0 -or -not (Test-Path $SetupPath)) {
    throw "Installer SFX packing failed (exit $($packProc.ExitCode))"
  }
  Write-Host "Created Vesper-themed native Windows Setup installer: $SetupPath ($([math]::Round((Get-Item $SetupPath).Length / 1MB, 2)) MB)"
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
