param(
  [string] $InstallDirectory,
  [string] $PreviousUserDirectory,
  [string] $PreviousMachineDirectory,
  [string] $AppExecutable,
  [int] $InstallerProcessId,
  [ValidateSet('check', 'close')] [string] $Mode = 'check'
)

$ErrorActionPreference = 'Stop'

function Select-PitchcrewProcesses($Processes, [string[]] $Directories, [string] $Executable, [int] $InstallerId) {
  $browserExecutables = @('chrome.exe', 'chrome-headless-shell.exe', 'headless_shell.exe', 'chrome_crashpad_handler.exe', 'crashpad_handler.exe', 'ffmpeg-win64.exe')
  $roots = foreach ($directory in $Directories) {
    if (!$directory) { continue }
    # Setup and process paths can use different 8.3 aliases. Compare their expanded paths.
    $existing = Get-Item -LiteralPath $directory -Force -ErrorAction SilentlyContinue
    $fullPath = if ($existing) { $existing.FullName } else { [IO.Path]::GetFullPath($directory) }
    $fullPath.TrimEnd('\') + '\'
  }
  foreach ($entry in $Processes) {
    if (!$entry.ExecutablePath -or $entry.ProcessId -eq $InstallerId) { continue }
    $name = [IO.Path]::GetFileName($entry.ExecutablePath)
    if ($name -ne $Executable -and $name -ne 'node.exe' -and $name -ne 'bun.exe' -and $name -notin $browserExecutables) { continue }
    $existing = Get-Item -LiteralPath $entry.ExecutablePath -Force -ErrorAction SilentlyContinue
    $path = if ($existing) { $existing.FullName } else { $entry.ExecutablePath }
    foreach ($root in $roots) {
      # Match only shipped executables. A download, uninstaller or sibling directory is not the app.
      $app = $path.Equals($root + $Executable, [StringComparison]::OrdinalIgnoreCase)
      $relative = if ($path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { $path.Substring($root.Length) } else { '' }
      # Versioned installations keep Node in each version's runtime and share one Chromium folder.
      $node = $relative -eq 'resources\runtime\node\node.exe' -or
        $relative -match '^resources\\versions\\[^\\]+\\runtime\\node\\node\.exe$'
      $bun = $relative -eq 'resources\runtime\bun\bun.exe'
      $browser = ($relative.StartsWith('resources\runtime\browsers\', [StringComparison]::OrdinalIgnoreCase) -or
        $relative.StartsWith('resources\browsers\', [StringComparison]::OrdinalIgnoreCase)) -and
        $name -in $browserExecutables
      if ($app -or $node -or $bun -or $browser) { $entry; break }
    }
  }
}

# Dot sourcing exposes the same selector to regression tests without querying or stopping processes.
if ($MyInvocation.InvocationName -eq '.') { return }

try {
  if (!$InstallDirectory -or !$AppExecutable -or [IO.Path]::GetFileName($AppExecutable) -ne $AppExecutable) {
    throw 'Invalid installation path or executable.'
  }
  $directories = @($InstallDirectory, $PreviousUserDirectory, $PreviousMachineDirectory)
  function Find-PitchcrewProcesses {
    Select-PitchcrewProcesses (Get-CimInstance Win32_Process) $directories $AppExecutable $InstallerProcessId
  }
  $running = @(Find-PitchcrewProcesses)
  if ($Mode -eq 'check') {
    if ($running.Count) { exit 10 }
    exit 0
  }

  # Give Electron time to shut down its owned daemon before stopping any remaining bundled processes.
  foreach ($entry in $running) {
    $process = Get-Process -Id $entry.ProcessId -ErrorAction SilentlyContinue
    if ($process) { [void] $process.CloseMainWindow() }
  }
  for ($attempt = 0; $attempt -lt 12; $attempt++) {
    if (!(Find-PitchcrewProcesses)) { exit 0 }
    Start-Sleep -Milliseconds 250
  }
  foreach ($entry in @(Find-PitchcrewProcesses)) {
    # Recheck the executable path immediately before stopping a PID that might have been reused.
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($entry.ProcessId)"
    if (Select-PitchcrewProcesses @($current) $directories $AppExecutable $InstallerProcessId) {
      Stop-Process -Id $entry.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
  for ($attempt = 0; $attempt -lt 12; $attempt++) {
    if (!(Find-PitchcrewProcesses)) { exit 0 }
    Start-Sleep -Milliseconds 250
  }
  exit 10
} catch {
  Write-Error $_ -ErrorAction Continue
  exit 20
}
