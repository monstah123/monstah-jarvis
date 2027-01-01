$ErrorActionPreference = 'SilentlyContinue'

$RootDir = 'C:\Users\PC\Downloads\Developer\Monstah Jarvis'
$FrontendDir = Join-Path $RootDir 'frontend'
$LauncherDir = Join-Path $RootDir 'scripts\launcher'
$LogDir = Join-Path $LauncherDir 'logs'
$ProfileDir = Join-Path $LauncherDir 'app-profile'
$PidFile = Join-Path $LauncherDir 'pids.json'
$BackendPort = 8000
$FrontendPort = 5174
$AppUrl = "http://127.0.0.1:$FrontendPort"

New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
New-Item -ItemType Directory -Path $ProfileDir -Force | Out-Null

function Test-PortOpen {
    param([int]$Port)
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $async = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        $connected = $async.AsyncWaitHandle.WaitOne(350, $false)
        if ($connected -and $client.Connected) {
            $client.EndConnect($async)
            $client.Close()
            return $true
        }
        $client.Close()
        return $false
    } catch {
        return $false
    }
}

function Find-AppHost {
    $candidates = @(
        "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
    )
    foreach ($path in $candidates) {
        if ($path -and (Test-Path $path)) {
            return $path
        }
    }
    return $null
}

$pids = @{
    backend = $null
    frontend = $null
    app = $null
    started_at = (Get-Date).ToString('o')
}

# Preserve existing PIDs if already running
if (Test-Path $PidFile) {
    try {
        $existing = Get-Content $PidFile -Raw | ConvertFrom-Json
        if ($existing.backend) { $pids.backend = [int]$existing.backend }
        if ($existing.frontend) { $pids.frontend = [int]$existing.frontend }
        if ($existing.app) { $pids.app = [int]$existing.app }
    } catch {}
}

# 1. Start Backend (Terminal 1) if port 8000 is not already listening
if (-not (Test-PortOpen -Port $BackendPort)) {
    $backendOut = Join-Path $LogDir 'backend.log'
    $backendErr = Join-Path $LogDir 'backend.err.log'
    $backendProc = Start-Process -FilePath 'cmd.exe' `
        -ArgumentList '/c', 'uv run python -m openjarvis.cli serve --port 8000' `
        -WorkingDirectory $RootDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $backendOut `
        -RedirectStandardError $backendErr `
        -PassThru
    $pids.backend = $backendProc.Id
}

# 2. Start Frontend (Terminal 2) if port 5174 is not already listening
if (-not (Test-PortOpen -Port $FrontendPort)) {
    $frontendOut = Join-Path $LogDir 'frontend.log'
    $frontendErr = Join-Path $LogDir 'frontend.err.log'
    $frontendProc = Start-Process -FilePath 'cmd.exe' `
        -ArgumentList '/c', 'npm run dev -- --host 127.0.0.1 --port 5174' `
        -WorkingDirectory $FrontendDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $frontendOut `
        -RedirectStandardError $frontendErr `
        -PassThru
    $pids.frontend = $frontendProc.Id
}

# 3. Wait up to 35 seconds for the frontend server to respond
$deadline = (Get-Date).AddSeconds(35)
while ((Get-Date) -lt $deadline) {
    if (Test-PortOpen -Port $FrontendPort) {
        break
    }
    Start-Sleep -Milliseconds 400
}

# 4. Open MONSTAH!!! as a standalone desktop app window (no tabs or URL bar)
$appHost = Find-AppHost
if ($appHost) {
    $appProc = Start-Process -FilePath $appHost `
        -ArgumentList @(
            "--app=$AppUrl",
            "--user-data-dir=`"$ProfileDir`"",
            "--window-size=1440,920",
            "--no-first-run",
            "--no-default-browser-check",
            "--autoplay-policy=no-user-gesture-required",
            "--disable-features=Translate"
        ) `
        -PassThru
    $pids.app = $appProc.Id
} else {
    Start-Process $AppUrl
}

$pids | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8
