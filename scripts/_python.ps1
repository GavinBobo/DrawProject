# Resolve the backend Python interpreter, bootstrapping .venv on first run.
# ASCII-only on purpose: Windows PowerShell 5.x decodes BOM-less scripts as GBK.
function Get-PfbPython {
    param([string]$Root = (Split-Path -Parent $PSScriptRoot))

    $venv = Join-Path $Root ".venv"
    $py = Join-Path $venv "Scripts\python.exe"
    $req = Join-Path $Root "backend\requirements.txt"

    if (-not (Test-Path $py)) {
        Write-Host "  creating venv -> $venv"
        python -m venv $venv
        if (-not (Test-Path $py)) { throw "python -m venv failed; install Python 3.12+ first" }
    }

    # A venv can exist yet carry no packages (interrupted setup); verify imports.
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $py -c "import fastapi, alembic, uvicorn, asyncpg" 2>$null
    $missing = $LASTEXITCODE -ne 0
    $ErrorActionPreference = $prev

    if ($missing) {
        Write-Host "  installing backend requirements (first run, ~1 min)"
        # Default index first; fall back to a domestic mirror when TLS is blocked.
        # Override with PFB_PIP_INDEX to pin your own registry.
        $indexes = @($env:PFB_PIP_INDEX, "", "https://pypi.tuna.tsinghua.edu.cn/simple")
        $ok = $false
        foreach ($idx in ($indexes | Where-Object { $_ -ne $null } | Select-Object -Unique)) {
            if ($idx) { Write-Host "  trying index: $idx" }
            if ($idx) {
                & $py -m pip install --disable-pip-version-check --retries 1 --timeout 20 -q -i $idx -r $req
            } else {
                & $py -m pip install --disable-pip-version-check --retries 1 --timeout 20 -q -r $req
            }
            if ($LASTEXITCODE -eq 0) { $ok = $true; break }
        }
        if (-not $ok) {
            throw "pip install failed: $req (set PFB_PIP_INDEX to a reachable mirror, e.g. https://pypi.tuna.tsinghua.edu.cn/simple)"
        }
    }

    return $py
}
