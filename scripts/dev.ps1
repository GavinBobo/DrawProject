# Start a local dev stack: Postgres container (if needed) + FastAPI (serves built frontend).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root "backend"
$frontend = Join-Path $root "frontend"

Write-Host "[0/4] ensure python venv + backend requirements"
. (Join-Path $PSScriptRoot "_python.ps1")
$py = Get-PfbPython -Root $root

Write-Host "[1/4] ensure postgres container"
$existing = docker ps -a --filter "name=pfb-postgres" --format "{{.Names}}"
if (-not $existing) {
    docker run -d --name pfb-postgres `
        -e POSTGRES_USER=pfb -e POSTGRES_PASSWORD=pfb -e POSTGRES_DB=pfb `
        -p 55432:5432 postgres:17-alpine | Out-Null
} else {
    docker start pfb-postgres | Out-Null
}
Start-Sleep -Seconds 3

Write-Host "[2/4] migrate"
Push-Location $backend
& $py -m alembic upgrade head

Write-Host "[3/4] build frontend"
Push-Location $frontend
if (-not (Test-Path "node_modules")) { npm install --no-audit --no-fund }
npm run build
Pop-Location

Write-Host "[4/4] start api -> http://127.0.0.1:8000"
& $py -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
Pop-Location
