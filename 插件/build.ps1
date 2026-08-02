# Build the installable plugin zip.
#
# The archive must have manifest.json at its root, so we pack the *contents*
# of src/ rather than the folder itself.
#
#   pwsh ./build.ps1              -> comfyui-connector-<version>.zip
#   pwsh ./build.ps1 -Out foo.zip -> foo.zip

param(
  [string]$Out = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $root "src"

if (-not (Test-Path (Join-Path $src "manifest.json"))) {
  throw "src/manifest.json not found"
}

$manifest = Get-Content (Join-Path $src "manifest.json") -Raw | ConvertFrom-Json
if (-not $Out) { $Out = Join-Path $root ("comfyui-connector-" + $manifest.version + ".zip") }

# Refuse to ship a private bridge address.
$leak = Select-String -Path (Join-Path $src "manifest.json"), (Join-Path $src "ui\panel.html") `
  -Pattern "192\.168\.|10\.\d+\.\d+\.\d+|\.fun/|\.com/api/tavo" -ErrorAction SilentlyContinue
if ($leak) {
  $leak | ForEach-Object { Write-Warning "possible private address: $($_.Filename):$($_.LineNumber)" }
  throw "aborting: private address found in src/"
}

if (Test-Path $Out) { Remove-Item $Out -Force }
Compress-Archive -Path (Join-Path $src "*") -DestinationPath $Out -CompressionLevel Optimal

$zip = Get-Item $Out
Write-Host ("built {0} ({1} bytes) version {2}" -f $zip.Name, $zip.Length, $manifest.version)
