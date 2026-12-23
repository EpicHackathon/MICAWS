$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$site = 'http://127.0.0.1:5173/?dev'
$logs = Join-Path $root '.cache\launcher'

function Test-LocalListener([int]$Port) {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    foreach ($endpoint in $listeners) {
        if ($endpoint.Port -eq $Port -and $endpoint.Address.ToString() -in '127.0.0.1', '0.0.0.0', '::') {
            return $true
        }
    }
    return $false
}

function Test-ServiceReady($Service) {
    try {
        $response = Invoke-WebRequest -Uri $Service.Url -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0
        switch ($Service.Name) {
            'Ollama' { return [bool](($response.Content | ConvertFrom-Json).version) }
            'Transcription' { return ($response.Content | ConvertFrom-Json).status -eq 'ready' }
            'Website' { return $response.Content -match '<title>MICAWS' -and $response.Content -match '/@vite/client' }
        }
    } catch {
        return $false
    }
}

function Start-LocalService($Service) {
    if (Test-LocalListener $Service.Port) {
        Write-Host "Checking $($Service.Name) on port $($Service.Port)..."
        return
    }
    Write-Host "Starting $($Service.Name)..."
    if ($Service.Name -eq 'Website' -and !(Test-Path 'node_modules\vite\bin\vite.js')) {
        throw 'Vite is missing. Run npm ci in the MICAWS folder first.'
    }
    $log = Join-Path $logs $Service.Name
    $Service.Process = Start-Process -FilePath $Service.Program -ArgumentList $Service.Arguments -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput "$log.log" -RedirectStandardError "$log.err.log"
}

function Start-Micaws {
    $services = @(
        @{ Name='Ollama'; Port=11434; Url='http://127.0.0.1:11434/api/version'
           Program='ollama.exe'; Arguments=@('serve') }
        @{ Name='Transcription'; Port=8000; Url='http://127.0.0.1:8000/api/transcribe/health'
           Program='powershell.exe'; Arguments=@('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts\start-transcription.ps1') }
        @{ Name='Website'; Port=5173; Url=$site
           Program='node.exe'; Arguments=@('node_modules\vite\bin\vite.js','--host','127.0.0.1','--port','5173','--strictPort') }
    )
    New-Item -ItemType Directory -Force -Path $logs | Out-Null
    foreach ($service in $services) { Start-LocalService $service }
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    while ($services.Count) {
        foreach ($service in $services) {
            if (Test-ServiceReady $service) {
                Write-Host "$($service.Name) is ready."
                $service.Ready = $true
            } elseif ($service.Process -and $service.Process.HasExited) {
                throw "$($service.Name) stopped during startup. Check $logs\$($service.Name).err.log"
            } elseif ([DateTime]::UtcNow -ge $deadline) {
                throw "$($service.Name) did not respond as expected on port $($service.Port). Check for a port conflict or a model still loading."
            }
        }
        $services = @($services | Where-Object { !$_.Ready })
        if ($services.Count) { Start-Sleep -Seconds 2 }
    }
    Write-Host "Opening $site"
    Start-Process -FilePath $site
}

# Allow the offline regression check to load the functions without launching.
if ($MyInvocation.InvocationName -eq '.') { return }

# Ignore another click while this launcher is waiting for the services.
$mutex = [Threading.Mutex]::new($false, 'Local\MICAWS-Developer-Startup')
try {
    try { $owner = $mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $owner = $true }
    if ($owner) { Start-Micaws }
} catch {
    Write-Host "MICAWS could not start. $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    if ($owner) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
