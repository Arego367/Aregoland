# Install the Windows installer of a seat's build check on the laptop (cover
# sheet 3381). The folder comes from `kz-build-fetch <run>`: devices\ and the
# built files in artifacts\.
#
#   kz-device laptop start <folder> install-windows
#
# The NSIS setup runs silently (/S) over the installed Aregoland, as an update
# would; the app's data stays. Built without updater signatures, so the app's
# own update check may offer the published version again - that is expected.
$ErrorActionPreference = 'Continue'
$setups = @(Get-ChildItem -Path (Join-Path $env:KZ_SRC 'artifacts') -Filter '*-setup.exe' -ErrorAction SilentlyContinue)
if ($setups.Count -eq 0) { 'no artifacts\*-setup.exe in the sent folder - fetch the run with kz-build-fetch first'; exit 2 }
$setup = $setups[0]
Get-Process -Name 'aregoland*' -ErrorAction SilentlyContinue | ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
"installing $($setup.Name)"
$p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
"setup exit $($p.ExitCode)"
$schluessel = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
Get-ItemProperty $schluessel -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Aregoland*' } |
	ForEach-Object { "installed: $($_.DisplayName) $($_.DisplayVersion) in $($_.InstallLocation)" }
exit $p.ExitCode
