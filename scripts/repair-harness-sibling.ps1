# Replace or fix D:\parent\envoy-harness when packages\envoy-harness is missing.
# Run from EnvoyHome:  .\scripts\repair-harness-sibling.ps1
#
# Optional:
#   $env:ENVOYHOME_PEERS_GIT_BASE = "https://github.com/YOUR_ORG"
#   $env:ENVOYHOME_PEER_BRANCH = "main"

$ErrorActionPreference = "Stop"
$EnvoyHome = Split-Path -Parent $PSScriptRoot
$Parent = Split-Path -Parent $EnvoyHome
$Harness = Join-Path $Parent "envoy-harness"
$Marker = Join-Path $Harness "packages\envoy-harness\package.json"
$Branch = if ($env:ENVOYHOME_PEER_BRANCH) { $env:ENVOYHOME_PEER_BRANCH.Trim() } else { "main" }
$Base = if ($env:ENVOYHOME_PEERS_GIT_BASE) {
  $env:ENVOYHOME_PEERS_GIT_BASE.Trim().TrimEnd("/")
} else {
  "https://github.com/allenpeng0705"
}
$Url = "$Base/envoy-harness.git"

Write-Host "EnvoyHome:  $EnvoyHome"
Write-Host "Peer parent: $Parent"
Write-Host "Harness:    $Harness"
Write-Host ""

if (Test-Path $Marker) {
  Write-Host "OK — $Marker exists. Nothing to repair."
  git -C $Harness rev-parse HEAD
  exit 0
}

if (Test-Path $Harness) {
  Write-Host "Removing broken checkout (missing packages\envoy-harness)..."
  Remove-Item -Recurse -Force $Harness
}

Write-Host "Cloning $Url (branch $Branch)..."
& git clone --branch $Branch --depth 1 $Url $Harness
if ($LASTEXITCODE -ne 0) {
  Write-Error "git clone failed. Set ENVOYHOME_PEERS_GIT_BASE or fix network/auth."
  exit $LASTEXITCODE
}

if (-not (Test-Path $Marker)) {
  Write-Error "Clone finished but $Marker is still missing. Wrong branch or repo?"
  exit 1
}

Write-Host "OK — harness monorepo ready."
git -C $Harness rev-parse HEAD
Write-Host ""
Write-Host "Next: cd $EnvoyHome; node .\scripts\fetch-peers.mjs; .\scripts\build-desktop.ps1"