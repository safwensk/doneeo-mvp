param([switch] $ReloadLearning)

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path $PSScriptRoot -Parent
$logsDirectory = Join-Path $projectDirectory '.local-run'
New-Item -ItemType Directory -Path $logsDirectory -Force | Out-Null

function Read-LocalHealth([string] $Url) {
    try { return Invoke-RestMethod -Uri $Url -TimeoutSec 3 } catch { return $null }
}

function Stop-DoneeoLearningServices {
    & node.exe (Join-Path $PSScriptRoot 'Resolve-Planner.mjs') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not locate the canonical planner.' }
    $backendDirectory = Join-Path $projectDirectory 'backend'
    try {
        $listeners = @(Get-NetTCPConnection -State Listen | Where-Object {
            $_.LocalPort -in 8080, 5174 -and $_.LocalAddress -in '127.0.0.1', '::ffff:127.0.0.1', '0.0.0.0', '::'
        })
    } catch {
        throw 'This Windows session could not look up the running Doneeo services. Run Reload-Doneeo-Learning.cmd from File Explorer.'
    }
    $healthUrls = @{
        8080 = 'http://127.0.0.1:8080/api/health'
        5174 = 'http://127.0.0.1:5174/api/architecture'
    }
    $verified = @{}
    foreach ($port in $healthUrls.Keys) {
        $health = Read-LocalHealth $healthUrls[$port]
        $owners = @($listeners | Where-Object LocalPort -eq $port | Select-Object -ExpandProperty OwningProcess -Unique)
        if ($owners.Count -eq 0) {
            if ($health) { throw "A service responds on port $port, but Windows did not report its process." }
            continue
        }
        if ($owners.Count -gt 1) { throw "Multiple services are listening on port $port. Close the older Doneeo service before retrying." }
        $ownerId = $owners[0]
        $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId"
        if (!$process -or !$process.CreationDate) { throw "Windows could not verify process $ownerId on port $port." }
        $location = "$($process.ExecutablePath) $($process.CommandLine)".Replace('/', '\')
        if ($port -eq 8080) {
            # Maven on Windows may put the checkout path in a temporary Java classpath file.
            $doneeoMain = $location -match '(?:^|[\s"])com\.doneeo\.api\.DoneeoApplication(?=[\s"]|$)'
            $doneeoJar = $location -match '[\\]doneeo-api-[^\\"]+\.jar(?=[\s"]|$)' -and
                $location.IndexOf("$backendDirectory\", [StringComparison]::OrdinalIgnoreCase) -ge 0
            $expected = $process.Name -in 'java.exe', 'javaw.exe' -and ($doneeoMain -or $doneeoJar) -and
                $health.status -eq 'ok' -and $health.mode -eq 'github-planner' -and
                $health.plannerCommit -match '^[0-9a-f]{40}$'
        } else {
            # Node can start Vite with relative paths. Verify the response from its listener instead.
            $domainIds = @($health.domainLayers | ForEach-Object { $_.id })
            $expected = $process.Name -in 'node.exe', 'workerd.exe' -and
                $health.version -match '^\d+\.\d+\.\d+$' -and
                $health.principle -match '^One WorkCase\b.*\bone JobOrder\b.*\bversioned artifacts\b.*\bguarded progression$' -and
                'L01' -in $domainIds -and 'L13' -in $domainIds
        }
        if (!$expected) {
            throw "Could not verify $($process.Name) (PID $ownerId) on port $port as Doneeo. No services were stopped."
        }
        $verified[$ownerId] = $process.CreationDate
    }
    foreach ($ownerId in $verified.Keys) {
        $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId"
        if (!$process) { continue }
        if ($process.CreationDate -ne $verified[$ownerId]) { throw 'A local service changed during the check. Run the reload again.' }
        Stop-Process -Id $ownerId -ErrorAction Stop
    }
    foreach ($ownerId in $verified.Keys) {
        Wait-Process -Id $ownerId -Timeout 15 -ErrorAction SilentlyContinue
    }
}

function Start-DoneeoService([string] $Launcher, [string] $Name, [string] $HealthUrl) {
    if (Read-LocalHealth $HealthUrl) {
        Write-Host "$Name is already running."
        return
    }
    Write-Host "Starting $Name..."
    # Keep the current PowerShell host for the two script services. The batch
    # wrappers otherwise switch PowerShell 7 callers back to Windows PowerShell.
    $scriptName = switch ($Launcher) {
        'START_PLANNER_WINDOWS.bat' { 'scripts\Start-Planner.ps1' }
        'START_JAVA_WINDOWS.bat' { 'scripts\Start-Java.ps1' }
    }
    if ($scriptName) {
        $shellName = if ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' }
        $program = Join-Path $PSHOME $shellName
        $arguments = @('-NoProfile', '-File', $scriptName)
    } else {
        $program = "$env:SystemRoot\System32\cmd.exe"
        $arguments = @('/d', '/c', $Launcher)
    }
    $process = Start-Process -FilePath $program -ArgumentList $arguments -WorkingDirectory $projectDirectory -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logsDirectory "$Name.log") -RedirectStandardError (Join-Path $logsDirectory "$Name-error.log")
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if (Read-LocalHealth $HealthUrl) { return }
        if ($process.HasExited) { throw "$Name stopped. Check the logs in $logsDirectory." }
        Start-Sleep -Seconds 1
    }
    throw "$Name is still starting. Check the logs in $logsDirectory."
}

if ($ReloadLearning) {
    $localMaven = $env:DONEEO_MAVEN_HOME -and (Test-Path -LiteralPath (Join-Path $env:DONEEO_MAVEN_HOME 'bin/mvn.cmd'))
    if (!$localMaven -and !(Get-Command mvn.cmd -ErrorAction SilentlyContinue)) {
        throw 'Set DONEEO_MAVEN_HOME to your Maven installation before reloading Doneeo.'
    }
    . (Join-Path $PSScriptRoot 'Initialize-PlannerToken.ps1')
    Stop-DoneeoLearningServices
}

Start-DoneeoService 'START_PLANNER_WINDOWS.bat' 'planner' 'http://127.0.0.1:5174/api/architecture'
Start-DoneeoService 'START_JAVA_WINDOWS.bat' 'backend' 'http://127.0.0.1:8080/api/health'
if (!(Read-LocalHealth 'http://127.0.0.1:5173/')) {
    Start-DoneeoService 'START_REACT_WINDOWS.bat' 'website' 'http://localhost:5173/'
}
$backend = Read-LocalHealth 'http://127.0.0.1:8080/api/health'
if ($backend.mode -ne 'github-planner') {
    throw 'An older API is using port 8080. Close its window and start Doneeo again.'
}
if ($ReloadLearning) {
    if ($backend.learningApi -ne 'available') {
        throw 'The Java service on port 8080 still does not support Learning. Close the older Doneeo Java service before reloading.'
    }
    $checkLearning = @{
        Uri = 'http://127.0.0.1:5174/api/internal/learning'
        Method = 'Post'
        ContentType = 'application/json'
        Headers = @{ 'X-Doneeo-Planner-Token' = $env:DONEEO_PLANNER_INTERNAL_TOKEN }
        Body = '{"action":"list"}'
        TimeoutSec = 10
    }
    $queue = Invoke-RestMethod @checkLearning
    Write-Host "Learning is ready. $($queue.counts.pending) cases are waiting for review."
}
Write-Host ''
Write-Host 'Doneeo is running at http://localhost:5173/'
Write-Host 'Describe a request, create an account or log in, and continue your saved plan.'
