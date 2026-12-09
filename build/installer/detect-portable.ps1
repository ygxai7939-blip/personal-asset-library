param(
  [Parameter(Mandatory = $true)][string]$ShortcutPath,
  [Parameter(Mandatory = $true)][string]$ExecutableName,
  [Parameter(Mandatory = $true)][string]$ProductName,
  [Parameter(Mandatory = $true)][string]$OutputPath
)
$ErrorActionPreference = 'Stop'
try {
  if (-not (Test-Path -LiteralPath $ShortcutPath -PathType Leaf)) { exit 0 }
  $shortcutShell = New-Object -ComObject WScript.Shell
  $shortcut = $shortcutShell.CreateShortcut($ShortcutPath)
  $target = [IO.Path]::GetFullPath($shortcut.TargetPath)
  if ([IO.Path]::GetFileName($target) -ne $ExecutableName) { exit 0 }
  if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { exit 0 }
  $directory = [IO.Path]::GetDirectoryName($target)
  if (-not (Test-Path -LiteralPath (Join-Path $directory 'resources/app.asar') -PathType Leaf)) { exit 0 }
  $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($target)
  if ($version.ProductName -ne $ProductName) { exit 0 }
  $content = "[Portable]`r`nPath=$directory`r`nVersion=$($version.ProductVersion)`r`n"
  [IO.File]::WriteAllText($OutputPath, $content, [Text.Encoding]::Unicode)
} catch {
  # A broken shortcut or unavailable metadata leaves the normal folder picker available.
  exit 0
}
