# 启动 UUCAMPUS AI 栈：模型网关（9100） + UU优选后端/页面（8787）
# 用法：powershell -ExecutionPolicy Bypass -File tools\start-ai-stack.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'server\data\logs'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

# 每次启动前重建 server/public，避免后台/跑腿页改了源码但当前端是旧版本
& node (Join-Path $root 'tools\build-public.js') | Out-Host
if ($LASTEXITCODE -ne 0) { Write-Host '构建 server/public 失败，已中止'; exit 1 }

function Test-Port([int]$port) {
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $client.Connect('127.0.0.1', $port)
        $client.Close()
        return $true
    } catch { return $false }
}

if (-not (Test-Port 9100)) {
    Start-Process -FilePath 'node' -ArgumentList 'tools/model-gateway.js' -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'gateway.out.log') -RedirectStandardError (Join-Path $logDir 'gateway.err.log')
    Write-Host '已启动模型网关（9100）'
} else {
    Write-Host '模型网关已在运行（9100）'
}

if (-not (Test-Port 8787)) {
    Start-Process -FilePath 'node' -ArgumentList 'server/index.js' -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'server.out.log') -RedirectStandardError (Join-Path $logDir 'server.err.log')
    Write-Host '已启动 UU优选后端（8787）'
} else {
    Write-Host 'UU优选后端已在运行（8787）'
}

Start-Sleep -Seconds 2
try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:9100/healthz' -TimeoutSec 5
    Write-Host ('模型网关：route=' + $health.route + ' 云端已配置=' + $health.cloud.configured + ' 本地模型=' + $health.local.model)
} catch { Write-Host '模型网关健康检查失败：请查看 server\data\logs\gateway.err.log' }

try {
    $meta = Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/ai/meta' -TimeoutSec 5
    Write-Host ('AI 店长：' + $meta.count + '/' + $meta.businesses.Count + ' 已配置；运营后台 http://localhost:8787/admin/#ai')
} catch { Write-Host '后端健康检查失败：请查看 server\data\logs\server.err.log' }

if (-not (Test-Port 61438)) {
    Write-Host '提醒：本地模型端口 61438 未监听，请先用 E:\LocalModels\_panel\controller.py 启动本地模型；或在 server\gateway.env 配好云端 Key。'
}