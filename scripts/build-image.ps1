# 构建并（可选）启动生产镜像。单阶段构建，依赖本机已有的 python:3.12-slim。
param(
    [string]$Tag = "pfb-api:local",
    [switch]$Run,
    [int]$Port = 8001,
    [string]$DbContainer = "pfb-postgres",
    [string]$Network = "pfb-deploy"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "[1/3] 构建前端产物"
Push-Location (Join-Path $root "frontend")
if (-not (Test-Path "node_modules")) { npm install --no-audit --no-fund }
npm run build
Pop-Location

Write-Host "[2/3] 构建镜像 $Tag"
docker build -t $Tag $root
if ($LASTEXITCODE -ne 0) { throw "docker build 失败" }

if (-not $Run) {
    Write-Host "已构建 $Tag。加 -Run 可直接起容器验证。"
    exit 0
}

Write-Host "[3/3] 启动容器并验证"
$existing = docker network ls --filter "name=$Network" --format "{{.Names}}"
if (-not $existing) { docker network create $Network | Out-Null }
docker network connect $Network $DbContainer 2>$null

docker rm -f pfb-api-test 2>$null | Out-Null
docker run -d --name pfb-api-test --network $Network -p "${Port}:8000" `
    -e "PFB_DATABASE_URL=postgresql+asyncpg://pfb:pfb@${DbContainer}:5432/pfb" `
    -e "PFB_JWT_SECRET=local-test-secret" `
    $Tag | Out-Null

Start-Sleep -Seconds 8
$health = (Invoke-WebRequest -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing).Content
$index = (Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing).Content
Write-Host "health: $health"
Write-Host ("spa: {0} bytes, 标题存在: {1}" -f $index.Length, ($index -match "项目看板"))
Write-Host "地址 http://127.0.0.1:$Port ，停止用 docker rm -f pfb-api-test"
