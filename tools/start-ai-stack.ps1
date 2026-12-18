# 一键启动友友校园 AI 店长全栈：本地模型（61438）→ Dify（8080）→ 网关（9100）→ 后端/页面（8787）
# 用法：powershell -ExecutionPolicy Bypass -File tools\start-ai-stack.ps1
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'server\data\logs'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Test-Port([int]$port) {
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $client.Connect('127.0.0.1', $port)
        $client.Close()
        return $true
    } catch { return $false }
}

function Wait-Port([int]$port, [int]$seconds, [string]$label) {
    $deadline = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Port $port) { return $true }
        Start-Sleep -Seconds 2
    }
    Write-Host ("等待超时：" + $label + "（端口 " + $port + " 未监听）")
    return $false
}

# 1) 每次启动前重建 server/public，避免后台/跑腿页源码与当前页面不一致
& node (Join-Path $root 'tools\build-public.js') | Out-Host
if ($LASTEXITCODE -ne 0) { Write-Host '构建 server/public 失败，已中止'; exit 1 }

# 2) 本地模型 9B（61438）：没起就调本机模型面板启动
if (-not (Test-Port 61438)) {
    if (Test-Port 7777) {
        try {
            $null = Invoke-WebRequest -Uri 'http://127.0.0.1:7777/start9b' -UseBasicParsing -TimeoutSec 8
            Write-Host '已请求启动本地模型 9B，等待加载（首次可能需要 20–40 秒）…'
            $null = Wait-Port 61438 60 '本地模型 9B'
        } catch {
            Write-Host ('本地模型面板启动失败：' + $_.Exception.Message)
        }
    } else {
        Write-Host '提醒：本地模型面板 7777 未运行，无法自动拉起 9B；请先运行 E:\LocalModels\_panel\controller.py'
    }
} else {
    Write-Host '本地模型已在运行（61438）'
}

# 3) Dify（8080）：没起就通过 WSL 拉起 docker compose，并保持 WSL 常驻避免自动休眠
if (-not (Test-Port 8080)) {
    Write-Host 'Dify 未运行，正在通过 WSL 启动（/opt/dify/docker）…'
    Start-Process -FilePath 'wsl.exe' -ArgumentList '-d Ubuntu -- bash -lc "cd /opt/dify/docker && docker compose up -d && while true; do sleep 3600; done"' -WindowStyle Hidden
    $null = Wait-Port 8080 90 'Dify'
} else {
    Write-Host 'Dify 已在运行（8080）'
}

# 4) 模型网关（9100）
if (-not (Test-Port 9100)) {
    Start-Process -FilePath 'node' -ArgumentList 'tools/model-gateway.js' -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'gateway.out.log') -RedirectStandardError (Join-Path $logDir 'gateway.err.log')
    $null = Wait-Port 9100 15 '模型网关'
    Write-Host '已启动模型网关（9100）'
} else {
    Write-Host '模型网关已在运行（9100）'
}

# 5) UU优选后端 / 运营后台（8787）
if (-not (Test-Port 8787)) {
    Start-Process -FilePath 'node' -ArgumentList 'server/index.js' -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logDir 'server.out.log') -RedirectStandardError (Join-Path $logDir 'server.err.log')
    $null = Wait-Port 8787 20 'UU优选后端'
    Write-Host '已启动 UU优选后端（8787）'
} else {
    Write-Host 'UU优选后端已在运行（8787）'
}

Start-Sleep -Seconds 2
$allOk = $true
try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:9100/healthz' -TimeoutSec 5
    Write-Host ('模型网关：route=' + $health.route + ' 云端已配置=' + $health.cloud.configured + ' 本地模型=' + $health.local.model)
    if (-not $health.local.configured) { $allOk = $false }
} catch {
    Write-Host '模型网关健康检查失败：请查看 server\data\logs\gateway.err.log'
    $allOk = $false
}

try {
    $meta = Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/ai/meta' -TimeoutSec 5
    Write-Host ('AI 店长：' + $meta.count + '/' + $meta.businesses.Count + ' 已配置；运营后台 http://localhost:8787/admin/')
    if ($meta.count -lt 1) { $allOk = $false }
} catch {
    Write-Host '后端健康检查失败：请查看 server\data\logs\server.err.log'
    $allOk = $false
}

if (-not (Test-Port 61438)) { Write-Host '注意：本地模型 61438 未监听，问答会失败；请先用本机模型面板启动 9B，或在 server\gateway.env 配云端 Key。'; $allOk = $false }
if (-not (Test-Port 8080)) { Write-Host '注意：Dify 8080 未监听，AI 问答会失败。'; $allOk = $false }

if ($allOk) { Write-Host '全栈检查通过：模型 / Dify / 网关 / 后端均在线。' } else { Write-Host '全栈检查未通过：请按上面提示处理。'; exit 1 }