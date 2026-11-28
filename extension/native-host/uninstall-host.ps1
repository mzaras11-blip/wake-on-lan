# uninstall-host.ps1 - remove the Wake on LAN native messaging host
# registration for the current Windows user.
#
# Run from this folder:
#   powershell -ExecutionPolicy Bypass -File .\uninstall-host.ps1
#
# Removes the HKCU registry key and the generated host manifest JSON.
# The extension itself is removed separately in chrome://extensions.

$ErrorActionPreference = 'Stop'

$HostName = 'com.swishgame.wakeonlan'
$RegKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
$ManifestPath = Join-Path $PSScriptRoot "$HostName.json"

if (Test-Path $RegKey) {
    Remove-Item -Path $RegKey -Recurse -Force
    Write-Host "Removed registry key: $RegKey"
} else {
    Write-Host "Registry key not present (already removed): $RegKey"
}

if (Test-Path $ManifestPath) {
    Remove-Item -Path $ManifestPath -Force
    Write-Host "Removed host manifest: $ManifestPath"
}

Write-Host "Done. The Wake on LAN helper is unregistered."
