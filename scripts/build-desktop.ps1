# Build the Windows installer (NSIS EXE).
#
# Single entry point for Windows - PowerShell twin of scripts/build-desktop.sh.
# Calls the other scripts:
#   sync-desktop-version -> fetch-peers (local first, then git) -> peers-check ->
#   stage-desktop-bundle -> tauri build (NSIS) -> release/
#
# Run this on Windows, from the EnvoyHome checkout:
#   .\scripts\build-desktop.ps1
#
# Needs: git, Node.js >= 22, pnpm, Rust, Visual Studio C++ build tools.
# Prefer sibling ../EnvoyMesh + ../envoy-harness beside EnvoyHome (this script
# fetches missing peers). Override harness: ENVOY_HARNESS_DIR / ENVOY_HARNESS_COMMIT.
# Optional: ENVOYHOME_PEERS_GIT_BASE (else https://github.com/allenpeng0705).
# macOS/Linux: ./scripts/build-desktop.sh
#
# Default ENVOYHOME_HARNESS_UPDATE=latest refreshes envoy-harness main; Oasis versions
# come from that harness commit. Set ENVOYHOME_HARNESS_UPDATE=0 for the committed pin only.
# Push: stages push-config.json + AuthKey_*.p8 + serviceAccountKey.json into
# resources\push\ (REQUIRE_PUSH_CREDENTIALS=1 by default). Set
# $env:REQUIRE_PUSH_CREDENTIALS="0" to package without push.
#
# Final installer is copied to the **repo-root** release folder:
#   <EnvoyHome>\release\envoyhome-desktop-{version}-windows-{arch}-setup.exe
#   <EnvoyHome>\release\envoyhome-desktop.exe   (stable mirror - EnvoyMesh / EnvoyDev)
# Override with $env:OUT_DIR (relative -> under repo root; absolute path allowed).

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
if ($env:OUT_DIR -and $env:OUT_DIR.Trim().Length -gt 0) {
  if ([System.IO.Path]::IsPathRooted($env:OUT_DIR)) {
    $Out = $env:OUT_DIR
  } else {
    $Out = Join-Path $Root $env:OUT_DIR
  }
} else {
  $Out = Join-Path $Root "release"
}
$BundleConf = "src-tauri/tauri.conf.bundle.json"

# Desktop product version: one-line root VERSION (EnvoyCoder / EnvoyMesh pattern).
Write-Host "Syncing desktop version from VERSION..."
node (Join-Path $Root "scripts\sync-desktop-version.mjs")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$Version = "0.0.0"
$versionFile = Join-Path $Root "VERSION"
if (Test-Path $versionFile) {
  $Version = (Get-Content -Raw $versionFile).Trim()
} else {
  try {
    Push-Location $Root
    $Version = (node -p "require('./package.json').version" 2>$null)
    if (-not $Version) { $Version = "0.0.0" }
  } catch {
    $Version = "0.0.0"
  } finally {
    Pop-Location
  }
}

function Get-DesktopArch([string]$InstallerName) {
  # Tauri names the installer <Product>_<version>_<arch>-setup.exe.
  if ($InstallerName -match '_(x64|arm64)-setup\.exe$') { return $Matches[1].ToLower() }
  switch ((node -p "process.arch" | Out-String).Trim()) {
    "arm64" { return "arm64" }
    "x64" { return "x64" }
  }
  foreach ($candidate in @($env:PROCESSOR_ARCHITEW6432, $env:PROCESSOR_ARCHITECTURE)) {
    switch ($candidate) {
      "ARM64" { return "arm64" }
      "AMD64" { return "x64" }
    }
  }
  return "unknown"
}

if ($env:OS -ne "Windows_NT") {
  Write-Error "This script builds a Windows EXE. Run it on Windows.`nMac/Linux: scripts/build-desktop.sh"
  exit 1
}

Write-Host "============================================"
Write-Host "  EnvoyHome Desktop Builder (Tauri / Windows)"
Write-Host "  Version: $Version"
Write-Host "============================================"
Write-Host ""

Write-Host "[1/4] Peers (local siblings first, then git)..."
$PrevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& node (Join-Path $Root "scripts\fetch-peers.mjs") 2>&1 | ForEach-Object { Write-Host $_ }
$FetchPeersExit = $LASTEXITCODE
$ErrorActionPreference = $PrevEap
if ($FetchPeersExit -ne 0) {
  Write-Host ""
  Write-Host "Peer diagnostic (paths this build expects):" -ForegroundColor Yellow
  $ErrorActionPreference = "Continue"
  & node (Join-Path $Root "scripts\diagnose-peers.mjs") 2>&1 | ForEach-Object { Write-Host $_ }
  $ErrorActionPreference = $PrevEap
  Write-Host ""
  Write-Host "If only envoy-harness is broken, run:  .\scripts\repair-harness-sibling.ps1" -ForegroundColor Yellow
  Write-Error "fetch-peers failed. See paths above; fix siblings or run: node .\scripts\diagnose-peers.mjs"
  exit $FetchPeersExit
}
node (Join-Path $Root "scripts\peers-check.mjs")
if ($LASTEXITCODE -ne 0) {
  Write-Host "  peers:check failed - re-fetching peers once and retrying..."
  node (Join-Path $Root "scripts\fetch-peers.mjs")
  if ($LASTEXITCODE -ne 0) {
    Write-Error "fetch-peers failed on retry."
    exit $LASTEXITCODE
  }
  node (Join-Path $Root "scripts\peers-check.mjs")
  if ($LASTEXITCODE -ne 0) {
    Write-Error "peers:check failed (wrong branch or incomplete sibling). See messages above."
    exit $LASTEXITCODE
  }
}

Write-Host "[2/4] Staging Node runtime + packaged daemon..."
# Tool contracts (and other new package.json deps) need a fresh link after pull.
# A Mac→Windows copy of node_modules often misses those links (e.g. zod on harness-host).
Write-Host "  pnpm install (workspace links)..."
Push-Location $Root
try {
  pnpm install
  if ($LASTEXITCODE -ne 0) {
    Write-Error "pnpm install failed. From the EnvoyHome root fix the error above, then re-run .\scripts\build-desktop.ps1"
    exit $LASTEXITCODE
  }
} finally {
  Pop-Location
}
if ($env:ENVOYHOME_OASIS_UPDATE -and $env:ENVOYHOME_OASIS_UPDATE.Trim().Length -gt 0) {
  Write-Error "ENVOYHOME_OASIS_UPDATE is deprecated. Use ENVOYHOME_HARNESS_UPDATE=latest (Oasis comes from envoy-harness)."
  exit 1
}
$harnessUpdate = if ($env:ENVOYHOME_HARNESS_UPDATE) { $env:ENVOYHOME_HARNESS_UPDATE.Trim() } else { "latest" }
if ($harnessUpdate -ne "0") {
  Write-Host "  Resolving envoy-harness for packaging ($harnessUpdate)..."
  $harnessArgs = @("--no-test")
  if ($harnessUpdate -eq "latest" -or $harnessUpdate -eq "1") { $harnessArgs += "--latest" } else { $harnessArgs += $harnessUpdate }
  node (Join-Path $Root "scripts\update-harness-pin.mjs") @harnessArgs
  if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "GitHub unreachable? Offline build:" -ForegroundColor Yellow
    Write-Host '  $env:ENVOYHOME_HARNESS_UPDATE = "0"'
    Write-Host "  Ensure ..\envoy-harness matches scripts\envoy-harness.pin (git rev-parse HEAD)."
    Write-Host "  Then re-run .\scripts\build-desktop.ps1"
    Write-Error "harness pin update failed (see messages above)."
    exit $LASTEXITCODE
  }
} else {
  Write-Host "  ENVOYHOME_HARNESS_UPDATE=0 - using scripts/envoy-harness.pin as-is."
}
Write-Host "  Ensuring envoy-harness install + types for daemon build…"
node (Join-Path $Root "scripts\ensure-harness-deps.mjs")
if ($LASTEXITCODE -ne 0) {
  Write-Error "envoy-harness dependencies are not ready (Oasis SDK / harness dist)."
  exit $LASTEXITCODE
}
node (Join-Path $Root "scripts\stage-desktop-bundle.mjs")
if ($LASTEXITCODE -ne 0) {
  Write-Error @"
stage-desktop-bundle.mjs failed (see messages above).
  If harness-host cannot find 'zod': pnpm install
"@
  exit $LASTEXITCODE
}

$daemonMain = Join-Path $Root "apps\desktop\src-tauri\resources\daemon\main.mjs"
$daemonNm = Join-Path $Root "apps\desktop\src-tauri\resources\daemon\node_modules"
$nodeExe = Join-Path $Root "apps\desktop\src-tauri\resources\node-runtime\node.exe"
$pushDir = Join-Path $Root "apps\desktop\src-tauri\resources\push"
if (-not (Test-Path $daemonMain)) {
  Write-Error "Staging did not produce resources\daemon\main.mjs"
  exit 1
}
if (-not (Test-Path $daemonNm)) {
  Write-Error "Staging did not produce resources\daemon\node_modules"
  exit 1
}
if (-not (Test-Path $nodeExe)) {
  Write-Error "Staging did not produce resources\node-runtime\node.exe"
  exit 1
}
if (-not (Test-Path $pushDir)) {
  Write-Error "Staging did not produce resources\push\ (push-config or .keep)"
  exit 1
}
Write-Host "[3/4] Building the app and the EXE..."
$TauriCandidates = @(
  (Join-Path $Root "apps\desktop\node_modules\.bin\tauri.cmd"),
  (Join-Path $Root "node_modules\.bin\tauri.cmd")
)
$Tauri = $TauriCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Tauri) {
  Write-Error "The Tauri CLI is not installed. From the repo root run: pnpm install"
  exit 1
}

# pnpm optional platform packages are missing after a Mac->Windows copy of node_modules.
function Find-TauriNative {
  @(
    (Join-Path $Root "node_modules\@tauri-apps\cli-win32-x64-msvc"),
    (Join-Path $Root "node_modules\@tauri-apps\cli-win32-arm64-msvc"),
    (Join-Path $Root "apps\desktop\node_modules\@tauri-apps\cli-win32-x64-msvc"),
    (Join-Path $Root "apps\desktop\node_modules\@tauri-apps\cli-win32-arm64-msvc")
  ) | Where-Object { Test-Path $_ }
}
$tauriNative = Find-TauriNative
if (-not $tauriNative) {
  $arch = Get-DesktopArch
  $nativePkg = if ($arch -eq "arm64") {
    "@tauri-apps/cli-win32-arm64-msvc"
  } else {
    "@tauri-apps/cli-win32-x64-msvc"
  }
  Write-Host "  Tauri Windows native binding missing - installing $nativePkg..."
  Push-Location $Root
  try {
    # Prefer a fresh platform install over wiping the whole tree.
    pnpm add -D $nativePkg --filter @envoyhome/desktop
    if ($LASTEXITCODE -ne 0) {
      Write-Host "  pnpm add failed - trying pnpm install --force..."
      pnpm install --force
    }
  } finally {
    Pop-Location
  }
  $tauriNative = Find-TauriNative
}
if (-not $tauriNative) {
  Write-Error @"
The Tauri CLI native binding for Windows is still missing (@tauri-apps/cli-win32-*-msvc).

node_modules was probably installed on macOS and copied here. From the EnvoyHome root:
  Remove-Item -Recurse -Force node_modules, apps\desktop\node_modules -ErrorAction SilentlyContinue
  pnpm install
  .\scripts\build-desktop.ps1
"@
  exit 1
}

$tauriRetries = 2
if ($env:TAURI_BUILD_RETRIES -match '^\d+$') {
  $tauriRetries = [int]$env:TAURI_BUILD_RETRIES
}
if ($tauriRetries -lt 1) { $tauriRetries = 1 }

Push-Location (Join-Path $Root "apps\desktop")
try {
  $built = $false
  for ($attempt = 1; $attempt -le $tauriRetries; $attempt++) {
    Write-Host "  Tauri build (attempt $attempt/$tauriRetries)..."
    & $Tauri build --config $BundleConf --bundles nsis
    if ($LASTEXITCODE -eq 0) {
      $built = $true
      break
    }
    if ($attempt -lt $tauriRetries) {
      Write-Warning "Tauri build failed (exit $LASTEXITCODE). Running pnpm install --force once, then retrying..."
      Push-Location $Root
      try {
        pnpm install --force
      } finally {
        Pop-Location
      }
      Start-Sleep -Seconds 15
    }
  }
  if (-not $built) {
    Write-Error "Tauri build failed after $tauriRetries attempt(s)."
    exit $LASTEXITCODE
  }
} finally {
  Pop-Location
}

Write-Host "[4/4] Publishing the EXE to repo-root release folder..."
Write-Host "  -> $Out"
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$found = Get-ChildItem -Path (Join-Path $Root "apps\desktop\src-tauri\target") -Recurse -Filter "*-setup.exe" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending
if (-not $found) {
  Write-Error "The build finished, but no setup EXE was found under apps\desktop\src-tauri\target.`nExpected a copy into: $Out"
  exit 1
}
# Prefer the newest setup.exe (stale triples can linger under target/).
$newest = $found | Select-Object -First 1
$arch = Get-DesktopArch $newest.Name
if ($arch -eq "unknown") {
  Write-Error "Could not tell whether $($newest.Name) is x64 or arm64."
  exit 1
}
$versioned = "envoyhome-desktop-$Version-windows-$arch-setup.exe"
# Drop in-app update files left from an earlier build of this version.
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Out "latest.json")
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Out "$versioned.sig")
$dest = Join-Path $Out $versioned
Copy-Item -Force $newest.FullName $dest
Write-Host "  $versioned  <-  $($newest.FullName)"
# Stable mirror filename (EnvoyMesh / EnvoyDev convention).
$stable = Join-Path $Out "envoyhome-desktop.exe"
Copy-Item -Force $newest.FullName $stable
Write-Host "  envoyhome-desktop.exe  (stable mirror)"
Write-Host "Done. Release package is in:"
Write-Host "  $dest"
Write-Host "  $stable"
Write-Host "Copy $versioned to the release folder on your Mac and run scripts/release.sh."
