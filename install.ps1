# install.ps1: installs my-creative-studio from this clone for the current user, on Windows.
#
# It checks Node 22.12 or later, ffmpeg and ffprobe, then runs `npm ci` and `npm run build` only
# when the dependencies or dist\ are missing or out of date (the same rules as the skill launcher
# skills\my-creative-studio\scripts\mycs, which needs bash). It writes a `mycs.cmd` that runs
# bin\mycs.cmd into a user bin folder (default %USERPROFILE%\.local\bin; no admin rights) and puts
# that folder on the user PATH. Only with -SkillsDir it links the skill folder into that skills
# folder (a directory junction, which needs no admin rights). It ends with `mycs doctor` and exits
# with its exit code. A second run changes nothing. It refuses to replace a file or a link that is
# not its own and to use a folder it cannot write to, and it checks for both before it changes
# anything.
#
# Run it with: powershell -ExecutionPolicy Bypass -File install.ps1 [-BinDir <dir>] [-SkillsDir <dir>]
[CmdletBinding()]
param(
  # Where to write mycs.cmd (default: %USERPROFILE%\.local\bin).
  [string]$BinDir = '',
  # Also link the skill into this skills folder, such as %USERPROFILE%\.claude\skills.
  [string]$SkillsDir = '',
  # Do not add the bin folder to the user PATH; print the line to add instead.
  [switch]$NoModifyPath
)

$ErrorActionPreference = 'Stop'

function Say([string]$text) { [Console]::Out.WriteLine("my-creative-studio: $text") }
function Fail([string]$text) {
  [Console]::Error.WriteLine("my-creative-studio: $text")
  exit 1
}

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  Fail 'install.ps1 runs on Windows only; on macOS and Linux run install.sh'
}

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Skill = Join-Path $Root 'skills\my-creative-studio'
$SkillLauncher = Join-Path $Skill 'scripts\mycs'
$Launcher = Join-Path $Root 'bin\mycs.cmd'
if (-not (Test-Path -LiteralPath $Launcher -PathType Leaf) -or -not (Test-Path -LiteralPath $SkillLauncher -PathType Leaf)) {
  Fail "no launcher at $Launcher`: run install.ps1 from a my-creative-studio clone"
}
if ($BinDir -eq '') { $BinDir = Join-Path $env:USERPROFILE '.local\bin' }
$BinDir = [IO.Path]::GetFullPath($BinDir)
$Shim = Join-Path $BinDir 'mycs.cmd'
$SkillLink = ''
if ($SkillsDir -ne '') { $SkillLink = Join-Path ([IO.Path]::GetFullPath($SkillsDir)) 'my-creative-studio' }

# The text of the mycs.cmd this script writes; a file with other text is not its own.
$ShimText = "@echo off`r`nrem Written by my-creative-studio install.ps1: runs mycs from $Root.`r`ncall `"$Launcher`" %*`r`nexit /b %ERRORLEVEL%`r`n"

# True when `node` on PATH is version 22.12 or later.
function Test-Node {
  $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue
  if ($null -eq $node) { return $false }
  $version = (& node --version) -replace '^v', ''
  if ($version -notmatch '^(\d+)\.(\d+)') { return $false }
  $major = [int]$Matches[1]
  $minor = [int]$Matches[2]
  return ($major -gt 22) -or ($major -eq 22 -and $minor -ge 12)
}

# True when `path` is a junction or symbolic link to the folder `target`.
function Test-Link([string]$path, [string]$target) {
  $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  if ($null -eq $item -or $item.LinkType -notin @('Junction', 'SymbolicLink')) { return $false }
  $to = @($item.Target)[0]
  return $null -ne $to -and $to.TrimEnd('\') -ieq $target.TrimEnd('\')
}

# True when the file at `path` is the mycs.cmd this script writes.
function Test-Shim([string]$path) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $false }
  return [IO.File]::ReadAllText($path) -ceq $ShimText
}

# Adds a problem when `path` cannot be made: its folder (or, when the folder is missing, the
# nearest folder above it, where New-Item starts) is not a folder this user can write to. A probe
# file shows it, and is removed at once.
function Test-Writable([string]$path, [string]$option) {
  $dir = Split-Path -Parent $path
  while (-not (Test-Path -LiteralPath $dir)) {
    $up = Split-Path -Parent $dir
    if ($up -eq '' -or $up -eq $dir) { break }
    $dir = $up
  }
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) {
    $script:problems += "$dir is not a folder, so $path cannot be made; pass $option with a folder you own"
    return
  }
  $probe = Join-Path $dir ".mycs-install-$([Guid]::NewGuid().ToString('N'))"
  try {
    [IO.File]::WriteAllText($probe, '')
    Remove-Item -LiteralPath $probe -Force
  } catch {
    $script:problems += "cannot write to $dir, so $path cannot be made; pass $option with a folder you own (no admin rights needed)"
  }
}

# The newest write time of the files under the build inputs that the skill launcher lists in
# BUILD_INPUTS (one list for both installs), outside node_modules.
function Get-NewestInput {
  $line = Select-String -LiteralPath $SkillLauncher -Pattern '^BUILD_INPUTS=\((.*)\)$' | Select-Object -First 1
  if ($null -eq $line) { Fail "no BUILD_INPUTS line in $SkillLauncher" }
  $newest = [DateTime]::MinValue
  foreach ($name in ($line.Matches[0].Groups[1].Value -split '\s+' | Where-Object { $_ -ne '' })) {
    $buildInput = Join-Path $Root $name
    if (-not (Test-Path -LiteralPath $buildInput)) { continue }
    $files = @(Get-Item -LiteralPath $buildInput -Force)
    if ($files[0].PSIsContainer) {
      $files = Get-ChildItem -LiteralPath $buildInput -Recurse -File -Force |
        Where-Object { $_.FullName -notmatch '\\node_modules\\' }
    }
    foreach ($file in $files) {
      if ($file.LastWriteTimeUtc -gt $newest) { $newest = $file.LastWriteTimeUtc }
    }
  }
  return $newest
}

# True when the dependencies are missing, or package-lock.json is newer than them.
function Test-NeedsInstall {
  $installed = Join-Path $Root 'node_modules\.package-lock.json'
  if (-not (Test-Path -LiteralPath $installed)) { return $true }
  return (Get-Item -LiteralPath (Join-Path $Root 'package-lock.json')).LastWriteTimeUtc -gt (Get-Item -LiteralPath $installed).LastWriteTimeUtc
}

# True when the bundle or the page is missing, or a build input is newer than the bundle.
function Test-NeedsBuild {
  $bundle = Join-Path $Root 'dist\mycs.mjs'
  if (-not (Test-Path -LiteralPath $bundle) -or -not (Test-Path -LiteralPath (Join-Path $Root 'dist\viewer\index.html'))) {
    return $true
  }
  return (Get-NewestInput) -gt (Get-Item -LiteralPath $bundle).LastWriteTimeUtc
}

# Runs npm with these arguments in the repo; fails with its exit code.
function Invoke-Npm([string[]]$arguments) {
  Push-Location -LiteralPath $Root
  try {
    & npm.cmd @arguments
    if ($LASTEXITCODE -ne 0) { Fail "npm $($arguments -join ' ') failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

# True when `dir` is one of the folders of this PATH value.
function Test-OnPath([string]$value, [string]$dir) {
  if ($null -eq $value) { return $false }
  foreach ($entry in $value -split ';') {
    if ($entry.TrimEnd('\') -ieq $dir.TrimEnd('\')) { return $true }
  }
  return $false
}

$problems = @()
if (-not (Test-Node)) { $problems += 'needs Node 22.12 or later on PATH: https://nodejs.org, or winget install OpenJS.NodeJS.LTS' }
foreach ($program in 'ffmpeg', 'ffprobe') {
  if ($null -eq (Get-Command $program -CommandType Application -ErrorAction SilentlyContinue)) {
    $problems += "needs $program on PATH: winget install Gyan.FFmpeg"
  }
}
if (-not (Test-Shim $Shim)) {
  if (Test-Path -LiteralPath $Shim) {
    $problems += "$Shim already exists and is not the one install.ps1 writes; move it away, or pick another folder"
  } else {
    Test-Writable $Shim '-BinDir'
  }
}
if ($SkillLink -ne '' -and -not (Test-Link $SkillLink $Skill)) {
  if (Test-Path -LiteralPath $SkillLink) {
    $problems += "$SkillLink already exists and is not a link to $Skill; move it away, or pick another folder"
  } else {
    Test-Writable $SkillLink '-SkillsDir'
  }
}
if ($problems.Count -gt 0) {
  foreach ($problem in $problems) { [Console]::Error.WriteLine("my-creative-studio: $problem") }
  Fail 'nothing was changed'
}

if (Test-NeedsInstall) {
  Say "installing dependencies in $Root (npm ci)"
  Invoke-Npm @('ci', '--no-audit', '--no-fund', '--loglevel=error')
}
if (Test-NeedsBuild) {
  Say "building the CLI in $Root (npm run build)"
  Invoke-Npm @('run', 'build')
}

if (Test-Shim $Shim) {
  Say "$Shim already runs $Launcher"
} else {
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  [IO.File]::WriteAllText($Shim, $ShimText)
  Say "wrote $Shim, which runs $Launcher"
}
if ($SkillLink -ne '') {
  if (Test-Link $SkillLink $Skill) {
    Say "$SkillLink already links to $Skill"
  } else {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $SkillLink) | Out-Null
    New-Item -ItemType Junction -Path $SkillLink -Target $Skill | Out-Null
    Say "linked $SkillLink -> $Skill"
  }
}

$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (-not (Test-OnPath $env:Path $BinDir) -and -not (Test-OnPath $userPath $BinDir)) {
  if ($NoModifyPath) {
    Say "$BinDir is not on your PATH; add it to your user PATH in the Environment Variables settings"
  } else {
    $newPath = if ([string]::IsNullOrEmpty($userPath)) { $BinDir } else { "$($userPath.TrimEnd(';'));$BinDir" }
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    Say "added $BinDir to your user PATH; open a new terminal to use mycs"
  }
}

Say 'checking this machine (mycs doctor)'
& $Shim doctor
exit $LASTEXITCODE
