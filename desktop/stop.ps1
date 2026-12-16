$ErrorActionPreference = 'Stop'
$config = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'config.json') | ConvertFrom-Json
$port = $config.port
if ($env:FULLMAP_PORT) { $port = [int]$env:FULLMAP_PORT }
$tokenPath = Join-Path $PSScriptRoot '.runtime\control-token'
if (-not (Test-Path -LiteralPath $tokenPath)) { Write-Host 'No running map service was recorded.'; exit 0 }
$controlToken = (Get-Content -Raw -LiteralPath $tokenPath).Trim()
try {
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/stop" -Headers @{'X-Fullmap-Control' = $controlToken} -TimeoutSec 5 | Out-Null
    Write-Host 'Map service stopped.'
} catch { throw 'Unable to stop the map service. Check that it was started from this project.' }
