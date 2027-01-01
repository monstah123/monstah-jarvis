$ErrorActionPreference = 'SilentlyContinue'

$RootDir = 'C:\Users\PC\Downloads\Developer\Monstah Jarvis'
$LauncherDir = Join-Path $RootDir 'scripts\launcher'
$PidFile = Join-Path $LauncherDir 'pids.json'
$Ports = @(8000, 5174)

$killedAny = $false

function Stop-ProcessTree {
    param([int]$ProcessId)
    if ($ProcessId -le 0) { return }
    try {
        $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
        if ($proc) {
            Start-Process -FilePath 'taskkill.exe' `
                -ArgumentList '/F', '/T', '/PID', "$ProcessId" `
                -WindowStyle Hidden -Wait | Out-Null
            $script:killedAny = $true
        }
    } catch {}
}

# 1. Stop saved launcher process trees (backend, frontend, and standalone app window)
if (Test-Path $PidFile) {
    try {
        $saved = Get-Content $PidFile -Raw | ConvertFrom-Json
        if ($saved.app) { Stop-ProcessTree -ProcessId ([int]$saved.app) }
        if ($saved.backend) { Stop-ProcessTree -ProcessId ([int]$saved.backend) }
        if ($saved.frontend) { Stop-ProcessTree -ProcessId ([int]$saved.frontend) }
    } catch {}
    Remove-Item -Path $PidFile -Force -ErrorAction SilentlyContinue
}

# 2. Ensure nothing is still holding ports 8000 or 5174
foreach ($port in $Ports) {
    try {
        $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        foreach ($conn in $conns) {
            if ($conn.OwningProcess -gt 0) {
                Stop-ProcessTree -ProcessId ([int]$conn.OwningProcess)
            }
        }
    } catch {}
}

# 3. Also close any leftover standalone app-profile window, backend, or frontend
try {
    $allProcs = Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -and (
            $_.CommandLine -like '*scripts\launcher\app-profile*' -or
            $_.CommandLine -like '*openjarvis.cli serve*' -or
            $_.CommandLine -like '*openjarvis*serve*' -or
            $_.CommandLine -like '*--port 5174*'
        )
    }
    foreach ($p in $allProcs) {
        try {
            Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction SilentlyContinue
            $script:killedAny = $true
        } catch {}
    }
} catch {}

# 4. Show a brief auto-closing confirmation popup (2 seconds)
$wshell = New-Object -ComObject WScript.Shell
if ($killedAny) {
    $wshell.Popup('MONSTAH!!! has been shut down cleanly (app window + ports 8000 & 5174 stopped).', 2, 'MONSTAH!!! Closed', 64) | Out-Null
} else {
    $wshell.Popup('MONSTAH!!! was not running.', 2, 'MONSTAH!!!', 64) | Out-Null
}
