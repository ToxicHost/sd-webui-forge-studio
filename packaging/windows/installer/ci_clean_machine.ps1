<#
Forge-Studio-Setup.exe on a fresh Windows machine, the way a new tester meets it.

    pwsh packaging\windows\installer\ci_clean_machine.ps1 -Setup <path to Forge-Studio-Setup.exe> -Branch <branch>

For GitHub Actions only: it deletes Python's registry entries and hides the
runner's own Python and Git before running Setup. Never run it on your own PC.

What it checks, in order:
  1. Setup runs silently with no admin rights and exits 0.
  2. Python 3.13 was installed for the user (none was available), Studio's own
     Git is in .installer\git, and Studio is the branch's head, tracking it.
  3. Setup also built Studio's Python environment (Torch included) and put the
     helper models in place, and Start-Studio.bat --check passes from a clean
     environment, as a shortcut would run it.
  4. Studio's server starts (mock mode: the runner has no NVIDIA GPU) and
     answers /api/version.
  5. Studio's updater finds Studio's own Git and checks for updates.
  6. The uninstaller removes the shortcuts and Git, and keeps Studio's folders.
#>
param(
    [Parameter(Mandatory = $true)][string]$Setup,
    [Parameter(Mandatory = $true)][string]$Branch
)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'This script changes the machine. It runs only on GitHub Actions.' }

$clock = [Diagnostics.Stopwatch]::StartNew()
$timings = [System.Collections.Generic.List[string]]::new()
$passed = [System.Collections.Generic.List[string]]::new()
function Step($text) {
    $script:timings.Add(('{0:n0}s' -f $script:clock.Elapsed.TotalSeconds) + " $text")
    Write-Host "`n=== $text" -ForegroundColor Cyan
}
function Check($ok, $text) {
    if ($ok) { Write-Host "  OK    $text" -ForegroundColor Green; $script:passed.Add($text) }
    else {
        Write-Host "  FAIL  $text" -ForegroundColor Red
        # An annotation: readable on the run's page without opening the log.
        Write-Host "::error title=Installer check failed::$text"
        $script:failed++
    }
}
$failed = 0
$Setup = (Resolve-Path $Setup).Path
$Root = Join-Path $env:RUNNER_TEMP 'fs'
$App = Join-Path $Root 'Forge-Studio'
$Data = "$App-data"
New-Item -ItemType Directory -Force $Root | Out-Null

Step 'Make the machine look like a new PC: no Python, no Git'
foreach ($key in 'HKLM:\SOFTWARE\Python', 'HKLM:\SOFTWARE\WOW6432Node\Python', 'HKCU:\Software\Python') {
    if (Test-Path $key) { Remove-Item $key -Recurse -Force; Write-Host "  removed $key" }
}
foreach ($exe in "$env:WINDIR\py.exe", "$env:WINDIR\pyw.exe") {
    if (Test-Path $exe) { Rename-Item $exe "$exe.hidden" -Force; Write-Host "  hid $exe" }
}
$hidden = 'python', 'hostedtoolcache', '\git\', 'mingw', 'msys', 'pipx', 'miniconda', 'strawberry', 'cygwin'
$clean = ($env:PATH -split ';' | Where-Object {
        $entry = $_.ToLower()
        $entry -and -not ($hidden | Where-Object { $entry.Contains($_) })
    }) -join ';'
$env:PATH = $clean
Remove-Item Env:PYTHON -ErrorAction SilentlyContinue
Check (-not (Get-Command git -ErrorAction SilentlyContinue)) 'no git on PATH'
Check (-not (Get-Command py -ErrorAction SilentlyContinue)) 'no py launcher on PATH'
$userPython = Join-Path $env:LOCALAPPDATA 'Programs\Python'
Check (-not (Test-Path $userPython)) 'no per-user Python yet'

Step 'Run Forge-Studio-Setup.exe silently'
$log = Join-Path $Root 'setup.log'
$run = Start-Process $Setup -PassThru -Wait -ArgumentList @(
    '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DIR=$App", "/LOG=$log", '/TASKS=desktopicon')
Check ($run.ExitCode -eq 0) "Setup exit code 0 (was $($run.ExitCode))"
if ($run.ExitCode -ne 0) {
    Get-Content $log -Tail 60
    Get-Content $log -Tail 6 | ForEach-Object { Write-Host "::error title=setup.log::$_" }
    if (Test-Path "$App\.installer\install.log") {
        Get-Content "$App\.installer\install.log" -Tail 60
        Get-Content "$App\.installer\install.log" -Tail 3 | ForEach-Object { Write-Host "::error title=install.log::$_" }
    }
    exit 1
}

Step 'What Setup left behind'
$python = Join-Path $userPython 'Python313\python.exe'
Check (Test-Path $python) "Python 3.13 installed for the user at $python"
$git = Join-Path $App '.installer\git\cmd\git.exe'
Check (Test-Path $git) "Studio's own Git at $git"
$head = (& $git -C $App rev-parse HEAD).Trim()
$remote = ((& $git ls-remote https://github.com/ToxicHost/sd-webui-forge-studio.git "refs/heads/$Branch") -split "\s+")[0]
Check ($head -eq $remote) "Studio is the head of $Branch ($head)"
$upstream = (& $git -C $App rev-parse --abbrev-ref '@{u}').Trim()
Check ($upstream -eq "origin/$Branch") "tracks origin/$Branch (was $upstream)"
$dirty = & $git -C $App status --porcelain
Check (-not $dirty) "git status is clean$(if ($dirty) { ": $dirty" })"
$autocrlf = (& $git -C $App config core.autocrlf).Trim()
Check ($autocrlf -eq 'true') 'core.autocrlf true'
$bat = [IO.File]::ReadAllBytes((Join-Path $App 'Start-Studio.bat'))
Check ([Text.Encoding]::ASCII.GetString($bat).Contains("`r`n")) 'Start-Studio.bat has Windows line endings'
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Forge Studio.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Forge Studio.lnk'
Check (Test-Path $startMenu) 'Start-menu shortcut'
Check (Test-Path $desktop) 'desktop shortcut'
Check (Test-Path (Join-Path $App 'venv\Scripts\python.exe')) 'Setup built Studio''s Python environment'
$assets = (Get-Content (Join-Path $App 'packaging\assets.json') -Raw | ConvertFrom-Json).assets
$missing = @($assets | Where-Object { -not (Test-Path (Join-Path $App $_.path)) } | ForEach-Object { $_.path })
Check ($missing.Count -eq 0) "Setup put all $($assets.Count) helper models in place$(if ($missing) { "; missing: $($missing -join ', ')" })"
Check (-not (Select-String -Path (Join-Path $App '.installer\install.log') -Pattern 'failed, exit' -Quiet)) 'no failed step in install.log'

Step 'Start: Start-Studio.bat --check, as a shortcut would run it'
# A shortcut started from Explorer: no PYTHON, and PATH as Windows had it before
# Setup (the runner's environment is not refreshed). Start-Studio.bat must find
# the per-user Python on its own.
Push-Location $App
cmd /c 'Start-Studio.bat --check < NUL'
$code = $LASTEXITCODE
Pop-Location
Check ($code -eq 0) "Start-Studio.bat --check exit 0 (was $code)"
Check (Test-Path (Join-Path $App 'venv\Scripts\python.exe')) 'Studio''s Python environment exists'
Check (Test-Path $Data) "Studio's data folder beside it ($Data)"
if ($code -ne 0) { exit 1 }

Step 'Studio''s server starts and answers'
$venvPython = Join-Path $App 'venv\Scripts\python.exe'
$server = Start-Process $venvPython -PassThru -WorkingDirectory $App -ArgumentList 'launch_studio.py', '--mock', '--port', '7899' `
    -RedirectStandardOutput (Join-Path $Root 'server.out') -RedirectStandardError (Join-Path $Root 'server.err')
$version = $null
for ($i = 0; $i -lt 120 -and -not $version; $i++) {
    Start-Sleep -Seconds 1
    try { $version = (Invoke-RestMethod -Uri 'http://127.0.0.1:7899/api/version' -TimeoutSec 5).version } catch { }
}
Check ([bool]$version) "/api/version answered $version"
Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
if (-not $version) { Get-Content (Join-Path $Root 'server.out'), (Join-Path $Root 'server.err') -Tail 40 }

Step 'Studio''s updater finds Studio''s own Git'
# The PATH Start-Studio.bat gives the server.
$env:PATH = "$(Join-Path $App '.installer\git\cmd');$clean"
$probe = 'import json,shutil; from forge_studio.updater import UpdateService; ' +
'print(json.dumps({"git": shutil.which("git"), "check": UpdateService(".").check()}))'
Push-Location $App
$reply = & $venvPython -c $probe | Select-Object -Last 1
Pop-Location
Write-Host "  $reply"
$answer = $reply | ConvertFrom-Json
Check ($answer.git -like "$App\.installer\git\*") "updater uses $($answer.git)"
Check ($answer.check.PSObject.Properties.Name -contains 'update_available' -and -not $answer.check.error) 'check for updates answers without an error'
$env:PATH = $clean

Step 'Uninstall'
$uninstaller = Get-ChildItem (Join-Path $App '.installer\uninstall') -Filter 'unins*.exe' | Select-Object -First 1
$un = Start-Process $uninstaller.FullName -PassThru -Wait -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'
Check ($un.ExitCode -eq 0) "uninstaller exit 0 (was $($un.ExitCode))"
Start-Sleep -Seconds 3   # the uninstaller finishes in a copy of itself
Check (-not (Test-Path $startMenu)) 'Start-menu shortcut removed'
Check (-not (Test-Path $desktop)) 'desktop shortcut removed'
Check (-not (Test-Path (Join-Path $App '.installer\git'))) 'Studio''s Git removed'
Check (Test-Path (Join-Path $App 'Start-Studio.bat')) 'Studio''s folder kept'
Check (Test-Path $Data) 'Studio''s data folder kept'

Write-Host ''
if ($failed) { Write-Host "$failed check(s) failed." -ForegroundColor Red; exit 1 }
Write-Host 'All checks passed.' -ForegroundColor Green
# One note on the run's page, readable without opening the log: what passed and when.
$summary = "All $($passed.Count) checks passed in $('{0:n0}' -f $clock.Elapsed.TotalSeconds)s. " +
    "Steps: $($timings -join ' | '). Checks: $($passed -join ' | ')"
Write-Host "::notice title=Installer test passed::$($summary -replace '%', '%25' -replace "`r", '' -replace "`n", ' ')"
