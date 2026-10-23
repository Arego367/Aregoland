# Install the Windows installer of a seat's build check on the laptop (cover
# sheet 3381). The laptop downloads it itself from the run's pre-release:
#
#   kz-build-fetch --jobs                       (a small folder: devices\ only)
#   kz-device laptop start <folder> install-windows <run>
#
# Without <run>, the installer in the sent folder's artifacts\ is taken.
#
# The NSIS setup runs silently (/S) over the installed Aregoland, as an update
# would; the app's data stays. Built without updater signatures, so the app's
# own update check may offer the published version again - that is expected.
$ErrorActionPreference = 'Continue'
if ($args.Count -ge 1 -and $args[0] -match '^[0-9]+$') {
	. (Join-Path $PSScriptRoot 'seat-build-download.ps1')
	if (-not (Get-SeatBuild $args[0] '*-setup.exe')) { exit 2 }
}
# 3653d: `install-windows <run> test` takes the TEST APP's installer (the seat
# build's kind windows-test, aregoland-test-windows-*), installed beside the real app.
$test = ($args.Count -ge 2 -and $args[1] -eq 'test')
$setups = @(Get-ChildItem -Path (Join-Path $env:KZ_SRC 'artifacts') -Filter '*-setup.exe' -ErrorAction SilentlyContinue |
	Where-Object { $_.Name.StartsWith('aregoland-test-') -eq $test })
if ($setups.Count -eq 0) { 'no installer: give the run number, or send a folder with artifacts\*-setup.exe'; exit 2 }
$setup = $setups[0]
# Only the app being replaced is stopped: both carry the same exe name, the test app lives under "Aregoland Test".
Get-Process -Name 'aregoland*' -ErrorAction SilentlyContinue | Where-Object { ($_.Path -like '*Aregoland Test*') -eq $test } |
	ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
"installing $($setup.Name)"
$p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
"setup exit $($p.ExitCode)"
$schluessel = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
Get-ItemProperty $schluessel -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Aregoland*' } |
	ForEach-Object { "installed: $($_.DisplayName) $($_.DisplayVersion) in $($_.InstallLocation)" }
exit $p.ExitCode
