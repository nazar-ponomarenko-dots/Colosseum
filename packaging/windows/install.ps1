param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Programs\Colosseum"),
  [switch]$NoPath,
  [switch]$NoShortcuts
)

$ErrorActionPreference = "Stop"
$SourceDir = $PSScriptRoot
$BinSrc = Join-Path $SourceDir "bin"
if (-not (Test-Path (Join-Path $BinSrc "colo.exe"))) {
  throw "Could not find bin\colo.exe next to install.ps1"
}

Write-Host "Installing Colosseum to $InstallDir ..."
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item -Recurse -Force $BinSrc (Join-Path $InstallDir "bin")
foreach ($f in @("colo.cmd", "colo-web.cmd", "uninstall.ps1", "README.md", "LICENSE")) {
  $p = Join-Path $SourceDir $f
  if (Test-Path $p) { Copy-Item -Force $p (Join-Path $InstallDir $f) }
}

$BinDir = Join-Path $InstallDir "bin"
if (-not $NoPath) {
  $curPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = @()
  if ($curPath) { $parts = $curPath -split ";" | Where-Object { $_ -and $_.Trim() -ne "" } }
  $exists = $parts | Where-Object { $_.TrimEnd("\") -ieq $BinDir.TrimEnd("\") }
  if (-not $exists) {
    $newPath = ($parts + $BinDir) -join ";"
    [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    Write-Host "Added $BinDir to user PATH."
  }
}

if (-not $NoShortcuts) {
  $startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Colosseum"
  New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
  $ws = New-Object -ComObject WScript.Shell
  $coloExe = Join-Path $BinDir "colo.exe"

  $scTui = $ws.CreateShortcut((Join-Path $startMenu "Colosseum.lnk"))
  $scTui.TargetPath = $coloExe
  $scTui.WorkingDirectory = $env:USERPROFILE
  $scTui.IconLocation = "$coloExe,0"
  $scTui.Description = "Colosseum AI Coding Agent (Terminal)"
  $scTui.Save()

  $scWeb = $ws.CreateShortcut((Join-Path $startMenu "Colosseum Web UI.lnk"))
  $scWeb.TargetPath = $coloExe
  $scWeb.Arguments = "serve --open"
  $scWeb.WorkingDirectory = $env:USERPROFILE
  $scWeb.IconLocation = "$coloExe,0"
  $scWeb.Description = "Colosseum Local Web Workspace"
  $scWeb.Save()
  Write-Host "Created Start Menu shortcuts in $startMenu."
}

Write-Host ""
Write-Host "Colosseum installed successfully!"
Write-Host "Open a new terminal and run:"
Write-Host "  colo            # Terminal TUI"
Write-Host "  colo web        # Local Web UI (http://127.0.0.1:4096)"
Write-Host "  colo serve --api-only  # Headless Backend API"
