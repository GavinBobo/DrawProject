# Run every quality gate in one shot and print a pass/fail table.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 [-SkipAcceptance]
# ASCII-only on purpose: Windows PowerShell 5.x decodes BOM-less scripts as GBK.
param(
    [switch]$SkipAcceptance,
    [string]$Api = "http://127.0.0.1:8000"
)
$ErrorActionPreference = "Stop"

. (Join-Path $PSScriptRoot "_python.ps1")
$root = Split-Path -Parent $PSScriptRoot
$py = Get-PfbPython -Root $root

$results = [System.Collections.ArrayList]::new()

function Add-Result {
    param([string]$Name, [bool]$Ok, [string]$Detail, [string]$Status = "")
    if (-not $Status) { $Status = if ($Ok) { "PASS" } else { "FAIL" } }
    [void]$results.Add([pscustomobject]@{ Gate = $Name; Ok = $Ok; Status = $Status; Detail = $Detail })
    Write-Host ("[{0}] {1}  --  {2}" -f $Status, $Name, $Detail)
}

function Invoke-Gate {
    param([string]$Name, [string]$WorkDir, [scriptblock]$Body)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    Push-Location $WorkDir
    try {
        $out = & $Body 2>&1
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
        $ErrorActionPreference = $prev
    }
    # Prefer the line that actually carries the verdict (test counts, build time, N/N passed).
    $tail = ($out | Where-Object { "$_".Trim() -match '(?i)\d+\s+passed|built in|\d+\s*/\s*\d+|项通过' } | Select-Object -Last 1)
    if (-not $tail) { $tail = ($out | Where-Object { "$_".Trim() -ne "" } | Select-Object -Last 1) }
    if (-not $tail) { $tail = "(no output)" }
    $tail = "$tail".Trim()
    Add-Result -Name $Name -Ok ($code -eq 0) -Detail "$tail"
}

Write-Host "== Project Flow Board / verify =="
Write-Host ""

# 1) Backend unit tests
Invoke-Gate -Name "backend pytest" -WorkDir (Join-Path $root "backend") -Body { & $py -m pytest -q }

# 2) Frontend unit tests
Invoke-Gate -Name "frontend vitest" -WorkDir (Join-Path $root "frontend") -Body { npx vitest run --reporter=dot }

# 3) Type check + production build
Invoke-Gate -Name "frontend build" -WorkDir (Join-Path $root "frontend") -Body { npm run build }

# 4) Live API: health + per-requirement acceptance
if ($SkipAcceptance) {
    Add-Result -Name "acceptance (live API)" -Ok $true -Status "SKIP" -Detail "-SkipAcceptance"
} else {
    $alive = $false
    try {
        $h = Invoke-WebRequest -Uri "$Api/healthz" -UseBasicParsing -TimeoutSec 5
        $alive = ($h.StatusCode -eq 200)
    } catch { $alive = $false }

    if (-not $alive) {
        Add-Result -Name "acceptance (live API)" -Ok $true -Status "SKIP" -Detail "API not reachable at $Api - run scripts\dev.ps1 first"
    } else {
        Invoke-Gate -Name "acceptance (live API)" -WorkDir (Join-Path $root "backend") -Body { & $py scripts/acceptance.py }
    }
}

Write-Host ""
$failed = @($results | Where-Object { $_.Status -eq "FAIL" })
$skipped = @($results | Where-Object { $_.Status -eq "SKIP" })
$ran = $results.Count - $skipped.Count
if ($failed.Count -eq 0) {
    $suffix = if ($skipped.Count) { " ({0} skipped)" -f $skipped.Count } else { "" }
    Write-Host ("ALL GATES PASS ({0}/{0}){1}" -f $ran, $suffix)
    exit 0
}

Write-Host ("{0} of {1} gates failed:" -f $failed.Count, $ran)
foreach ($f in $failed) { Write-Host ("  - {0}: {1}" -f $f.Gate, $f.Detail) }
exit 1
