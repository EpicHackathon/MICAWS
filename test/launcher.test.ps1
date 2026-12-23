# Offline Windows PowerShell check. Never starts a real server or browser.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\scripts\start-micaws.ps1')

function Test-LocalListener([int]$Port) { return $Port -in $script:running }
function Start-Sleep { param($Seconds) }
function Start-Process {
    param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, [switch]$PassThru,
          $RedirectStandardOutput, $RedirectStandardError)
    $script:starts += $FilePath
    if ($FilePath -eq $site) {
        if ($script:attempts -lt 2) { throw 'Browser opened before transcription was ready' }
        return
    }
    if ($WorkingDirectory -ne $root -or $WindowStyle -ne 'Hidden') { throw 'Wrong launch context' }
    return @{ HasExited = $script:failed }
}
function Invoke-WebRequest {
    param($Uri, [switch]$UseBasicParsing, $TimeoutSec, $MaximumRedirection)
    switch ($Uri) {
        'http://127.0.0.1:11434/api/version' { return @{ Content='{"version":"1"}' } }
        'http://127.0.0.1:8000/api/transcribe/health' {
            $script:attempts++
            if ($script:attempts -eq 1) { throw 'Loading' }
            return @{ Content='{"status":"ready"}' }
        }
        'http://127.0.0.1:5173/?dev' { return @{ Content='<title>MICAWS</title><script src="/@vite/client">' } }
        default { throw "Unexpected request $Uri" }
    }
}

function Test-StartupCase($Ports, $Expected, $ExitEarly = $false) {
    $script:starts = @()
    $script:running = $Ports
    $script:attempts = 0
    $script:failed = $ExitEarly
    try {
        Start-Micaws
        if ($ExitEarly) { throw 'Expected an error on early exit' }
    } catch {
        if (!$ExitEarly -or $_.Exception.Message -notlike 'Transcription stopped*') { throw }
    }
    if (($script:starts -join ',') -ne ($Expected -join ',')) {
        throw "Unexpected launches: $script:starts"
    }
}

Test-StartupCase @() @('ollama.exe','powershell.exe','node.exe',$site)
Test-StartupCase @(11434,5173) @('powershell.exe',$site)
Test-StartupCase @(11434,8000,5173) @($site)
Test-StartupCase @(11434,5173) @('powershell.exe') $true
Write-Host 'All four launcher checks passed.'
