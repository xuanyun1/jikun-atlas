param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$projectPath = $PSScriptRoot
Set-Location -LiteralPath $projectPath
$config = Get-Content -Raw -LiteralPath (Join-Path $projectPath 'config.json') | ConvertFrom-Json
$port = $config.port
if ($env:FULLMAP_PORT) { $port = [int]$env:FULLMAP_PORT }
$url = "http://127.0.0.1:$port"
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) { $nodePath = $nodeCommand.Source }
else { throw '需要 Node.js 22 或更新版本。安装后重新双击启动地图.bat。' }
$ready = $false
try {
    $existing = Invoke-RestMethod -Uri "$url/api/status" -TimeoutSec 10
    $ready = $existing.app -eq 'fullmapvision'
} catch {}
if (-not $ready) {
    $runtimePath = Join-Path $projectPath '.runtime'
    New-Item -ItemType Directory -Force -Path $runtimePath | Out-Null
    $serverPath = Join-Path $projectPath 'server.cjs'
    $serverProcess = Start-Process -FilePath $nodePath -ArgumentList @('"' + $serverPath + '"') -WorkingDirectory $projectPath -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtimePath 'server.log') -RedirectStandardError (Join-Path $runtimePath 'server-error.log')
    $serverProcess.Id | Set-Content -LiteralPath (Join-Path $runtimePath 'server.pid')
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Milliseconds 250
        try { $status = Invoke-RestMethod -Uri "$url/api/status" -TimeoutSec 10; if ($status.app -eq 'fullmapvision') { $ready = $true; break } } catch {}
        if ($serverProcess.HasExited) { break }
    }
    if (-not $ready) { throw "启动未完成，请查看 $runtimePath\server-error.log；端口 $port 可能已被占用。" }
}
if (-not $NoBrowser) { Start-Process $url }
Write-Host "地图界面：$url"
