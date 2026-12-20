param(
    [switch]$ForceRebuild,
    [int]$Port = 8085
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

$LogsDir = Join-Path $RepoRoot "logs"
$LogFile = Join-Path $LogsDir "lan-streamer.log"
$StateFile = Join-Path $RepoRoot ".lan-streamer-launcher-state.json"

if (-not (Test-Path $LogsDir)) {
    New-Item -ItemType Directory -Path $LogsDir | Out-Null
}

function Write-LauncherLog {
    param([string]$Message)
    $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$stamp] [LAUNCHER] $Message"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line
}

function Get-TreeHash {
    param([string[]]$Paths)
    $files = foreach ($p in $Paths) {
        if (Test-Path $p) {
            if ((Get-Item $p).PSIsContainer) {
                Get-ChildItem -Path $p -Recurse -File |
                    Where-Object { $_.FullName -notmatch "\\node_modules\\|\\target\\|\\src\\main\\resources\\static\\" }
            } else {
                Get-Item $p
            }
        }
    }
    $sorted = $files | Sort-Object FullName -Unique
    $lines = foreach ($f in $sorted) {
        $h = (Get-FileHash -Path $f.FullName -Algorithm SHA256).Hash
        "$($f.FullName.Substring($RepoRoot.Length))|$h"
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($lines -join "`n"))
    $sha = [System.Security.Cryptography.SHA256]::Create()
    return [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace("-", "").ToLowerInvariant()
}

function Get-LatestJar {
    $targetDir = Join-Path $RepoRoot "target"
    if (-not (Test-Path $targetDir)) { return $null }
    return Get-ChildItem -Path $targetDir -Filter "lan-streamer-*.jar" -File |
        Where-Object { $_.Name -notmatch "\.original\.jar$" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
}

function Test-PortInUse {
    param([int]$TargetPort)
    $conn = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
    return ($null -ne $conn)
}

Write-LauncherLog "STATE:CHECKING"

$prevState = @{}
if (Test-Path $StateFile) {
    try {
        $loaded = Get-Content $StateFile -Raw | ConvertFrom-Json
        $prevState = @{
            frontendHash = $loaded.frontendHash
            backendHash  = $loaded.backendHash
        }
    } catch {
        $prevState = @{}
    }
}

$frontendPaths = @(
    (Join-Path $RepoRoot "frontend\src"),
    (Join-Path $RepoRoot "frontend\index.html"),
    (Join-Path $RepoRoot "frontend\package.json"),
    (Join-Path $RepoRoot "frontend\package-lock.json"),
    (Join-Path $RepoRoot "frontend\vite.config.js"),
    (Join-Path $RepoRoot "frontend\scripts\build-if-needed.mjs")
)

$backendPaths = @(
    (Join-Path $RepoRoot "pom.xml"),
    (Join-Path $RepoRoot "src\main\java"),
    (Join-Path $RepoRoot "src\main\resources\application.properties"),
    (Join-Path $RepoRoot "src\main\resources\application-local.properties")
)

$currentFrontendHash = Get-TreeHash -Paths $frontendPaths
$currentBackendHash  = Get-TreeHash -Paths $backendPaths
$latestJar           = Get-LatestJar

$frontendChanged = $ForceRebuild -or ($prevState.frontendHash -ne $currentFrontendHash)
$backendChanged  = $ForceRebuild -or ($prevState.backendHash -ne $currentBackendHash) -or ($null -eq $latestJar)

if ($frontendChanged -or $backendChanged) {
    Write-LauncherLog "STATE:BUILDING"
    if ($frontendChanged) { Write-LauncherLog "Frontend changes detected (Maven generate-resources will run build-if-needed.mjs)." }
    if ($backendChanged)  { Write-LauncherLog "Backend changes detected or JAR missing. Running .\mvnw.cmd package -DskipTests ..." }

    & .\mvnw.cmd package -DskipTests 2>&1 | Tee-Object -FilePath $LogFile -Append
    if ($LASTEXITCODE -ne 0) {
        Write-LauncherLog "STATE:ERROR"
        Write-LauncherLog "Build failed with exit code $LASTEXITCODE."
        exit $LASTEXITCODE
    }

    @{
        frontendHash = $currentFrontendHash
        backendHash  = $currentBackendHash
        updatedAt    = (Get-Date).ToString("o")
    } | ConvertTo-Json | Set-Content -Path $StateFile -Encoding UTF8

    $latestJar = Get-LatestJar
} else {
    Write-LauncherLog "Frontend up to date (skipped rebuild)."
    Write-LauncherLog "Backend JAR up to date (skipped mvnw package)."
}

if ($null -eq $latestJar) {
    Write-LauncherLog "STATE:ERROR"
    Write-LauncherLog "No runnable JAR found under target\lan-streamer-*.jar."
    exit 1
}

if (Test-PortInUse -TargetPort $Port) {
    Write-LauncherLog "STATE:ERROR"
    Write-LauncherLog "Port $Port is already in use. Stop the existing process first."
    exit 1
}

Write-LauncherLog "JAR:$($latestJar.Name)"
Write-LauncherLog "STATE:RUNNING"
Write-LauncherLog "Starting $($latestJar.Name) on port $Port ..."

& java -jar $latestJar.FullName 2>&1 | Tee-Object -FilePath $LogFile -Append
$exitCode = $LASTEXITCODE

Write-LauncherLog "STATE:STOPPED"
Write-LauncherLog "LAN Streamer exited with code $exitCode."
exit $exitCode
