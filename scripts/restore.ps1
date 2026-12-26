# 从 .sql.gz 备份恢复（会覆盖同名库，务必确认）
param(
    [Parameter(Mandatory = $true)][string]$File,
    [string]$Container = "pfb-postgres",
    [string]$Database = "pfb",
    [string]$User = "pfb",
    [switch]$Force
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path $File)) { throw "找不到备份文件：$File" }

if (-not $Force) {
    $confirm = Read-Host "这会覆盖 $Database 库，输入 yes 继续"
    if ($confirm -ne "yes") { Write-Host "已取消"; exit 1 }
}

$remote = "/tmp/restore.sql.gz"
docker cp $File "${Container}:$remote"
docker exec $Container sh -c "gunzip -c $remote | psql -U $User -d $Database"
if ($LASTEXITCODE -ne 0) { throw "恢复失败" }
docker exec $Container rm -f $remote | Out-Null
Write-Host "restore done"
