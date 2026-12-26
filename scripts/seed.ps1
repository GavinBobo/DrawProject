# Create demo account (demo@pfb.local / demo1234) and a demo project.
param([string]$Api = "http://127.0.0.1:8000/api/v1")
$ErrorActionPreference = "Stop"
$env:PFB_API = $Api
. (Join-Path $PSScriptRoot "_python.ps1")
$py = Get-PfbPython
Push-Location (Join-Path (Split-Path -Parent $PSScriptRoot) "backend")
& $py scripts/seed.py
Pop-Location
