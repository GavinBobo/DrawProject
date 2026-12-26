# 每日备份 PostgreSQL，默认保留最近 7 份。可挂到「任务计划程序」里。
# 走容器内的 pg_dump | gzip，再 docker cp 出来，避免 Windows 侧编码/换行问题。
param(
    [string]$Container = "pfb-postgres",
    [string]$Database = "pfb",
    [string]$User = "pfb",
    [string]$OutDir = "$PSScriptRoot\..\backups",
    [int]$Keep = 7
)
$ErrorActionPreference = "Stop"

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$name = "pfb-$stamp.sql.gz"
$target = Join-Path $OutDir $name
$remote = "/tmp/$name"

$dump = "pg_dump -U $User -d $Database --clean --if-exists | gzip -9 > $remote"
docker exec $Container sh -c $dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump 失败（容器 $Container）" }

docker cp "${Container}:$remote" $target
docker exec $Container rm -f $remote | Out-Null

$size = (Get-Item $target).Length
if ($size -lt 1024) { throw "备份文件异常（$size 字节）：$target" }
Write-Host ("backup ok -> {0} ({1} KB)" -f $target, [math]::Round($size / 1KB))

Get-ChildItem $OutDir -Filter "pfb-*.sql.gz" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip $Keep |
    ForEach-Object {
        Write-Host "prune $($_.Name)"
        Remove-Item -LiteralPath $_.FullName -Force
    }
