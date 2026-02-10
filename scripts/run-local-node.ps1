# Check if docker is installed
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Error: Docker is not installed or not in PATH." -ForegroundColor Red
    exit 1
}

# Check if docker daemon is running
docker info > $null 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "Error: Docker Desktop is not running. Please start it." -ForegroundColor Red
    exit 1
}

Write-Host "Starting Waku Local Node..." -ForegroundColor Green
# Ensure we are in root directory
$ScriptDir = Split-Path $MyInvocation.MyCommand.Path
Set-Location $ScriptDir/..

docker-compose up -d

Write-Host "Waiting for node to be ready..." -ForegroundColor Yellow
Start-Sleep -Seconds 5

Write-Host "Waku Node Status:" -ForegroundColor Green
docker ps | Select-String "nwaku"

Write-Host "`nLocal Node is running at ws://localhost:8000" -ForegroundColor Cyan
Write-Host "You can now run the app with: npm run dev" -ForegroundColor Cyan
