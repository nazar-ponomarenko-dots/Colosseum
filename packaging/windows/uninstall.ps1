param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Programs\Colosseum"),
  [switch]$PurgeData
)

$ErrorActionPreference = "Stop"
$BinDir = Join-Path $InstallDir "bin"

$curPath = [Environment]::GetEnvironmentVariable("Path", "User")
if ($curPath) {
  $parts = $curPath -split ";" | Where-Object { $_ -and $_.TrimEnd("\") -ine $BinDir.TrimEnd("\") }
  [Environment]::SetEnvironmentVariable("Path", ($parts -join ";"), "User")
  Write-Host "Removed $BinDir from user PATH."
}

$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Colosseum"
if (Test-Path $startMenu) {
  Remove-Item -Recurse -Force $startMenu
  Write-Host "Removed Start Menu shortcuts."
}

if (Test-Path $InstallDir) {
  Remove-Item -Recurse -Force $InstallDir
  Write-Host "Removed $InstallDir."
}

if ($PurgeData) {
  foreach ($d in @((Join-Path $env:LOCALAPPDATA "colosseum"), (Join-Path $env:APPDATA "colosseum"))) {
    if (Test-Path $d) {
      Remove-Item -Recurse -Force $d
      Write-Host "Purged data directory $d."
    }
  }
}

Write-Host "Colosseum uninstalled."
