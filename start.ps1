param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$desktopScript = Join-Path $PSScriptRoot 'desktop\start.ps1'
& $desktopScript -NoBrowser:$NoBrowser
