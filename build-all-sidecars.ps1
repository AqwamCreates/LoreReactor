Write-Host "Creating Tauri binaries directory if missing..." -ForegroundColor Cyan
if (!(Test-Path src-tauri/binaries)) { 
    New-Item -ItemType Directory src-tauri/binaries | Out-Null
}

Write-Host "Building sidecar for Windows (x64)..." -ForegroundColor Yellow
node scripts/build-sidecar.mjs x86_64-pc-windows-msvc

Write-Host "Building sidecar for Linux (x64)..." -ForegroundColor Yellow
node scripts/build-sidecar.mjs x86_64-unknown-linux-gnu

Write-Host "Building sidecar for macOS (Apple Silicon)..." -ForegroundColor Yellow
node scripts/build-sidecar.mjs aarch64-apple-darwin

Write-Host "Building sidecar for macOS (Intel)..." -ForegroundColor Yellow
node scripts/build-sidecar.mjs x86_64-apple-darwin

Write-Host "All cross-platform sidecar binaries successfully compiled!" -ForegroundColor Green