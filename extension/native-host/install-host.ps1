# install-host.ps1 - register the Wake on LAN native messaging host
# with Chrome for the current Windows user.
#
# Run from this folder:
#   powershell -ExecutionPolicy Bypass -File .\install-host.ps1
#
# What it does:
#   1. Writes com.swishgame.wakeonlan.json next to wol_host.bat, with
#      the absolute path to the launcher and this extension's ID as
#      the only allowed origin.
#   2. Points HKCU\Software\Google\Chrome\NativeMessagingHosts\
#      com.swishgame.wakeonlan at that JSON file.
# No admin rights needed (HKCU only). No files leave this folder.

$ErrorActionPreference = 'Stop'

$HostName = 'com.swishgame.wakeonlan'
$ExtensionId = 'ikgophcpcbckhccdbjempjahdlnegkoo'
$HostDir = $PSScriptRoot
$Launcher = Join-Path $HostDir 'wol_host.bat'
$ManifestPath = Join-Path $HostDir "$HostName.json"

if (-not (Test-Path $Launcher)) {
    throw "wol_host.bat not found in $HostDir - run this script from the native-host folder."
}

$ManifestObject = [ordered]@{
    name            = $HostName
    description     = 'Wake on LAN native messaging host - sends magic packets for the Wake on LAN Chrome extension.'
    path            = $Launcher
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$Manifest = $ManifestObject | ConvertTo-Json -Depth 3

Set-Content -Path $ManifestPath -Value $Manifest -Encoding ASCII
Write-Host "Wrote host manifest: $ManifestPath"

$RegKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
New-Item -Path $RegKey -Force | Out-Null
Set-ItemProperty -Path $RegKey -Name '(Default)' -Value $ManifestPath
Write-Host "Registered: $RegKey"
Write-Host "  -> $ManifestPath"
Write-Host ""
Write-Host "Done. The Wake on LAN extension (ID $ExtensionId) can now reach the helper."
Write-Host "Next: load the extension in Chrome (see ..\INSTALL.md), click its"
Write-Host "toolbar icon - the banner should say 'Helper connected'."
