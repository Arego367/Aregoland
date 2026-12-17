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
# 4357: `install-windows windows-v0.0.<n>` takes that RELEASE's installer
# (Aregoland-Windows-v0.0.<n>.exe) - the store gate's check before the updater
# offers it (devices/store-check-windows.ps1 then starts it).
$release = ($args.Count -ge 1 -and $args[0] -match '^windows-v[0-9.]+$')
if ($args.Count -ge 1 -and ($args[0] -match '^[0-9]+$' -or $release)) {
	. (Join-Path $PSScriptRoot 'seat-build-download.ps1')
	if (-not (Get-SeatBuild $args[0] $(if ($release) { 'Aregoland-Windows-v*.exe' } else { '*-setup.exe' }))) { exit 2 }
}
# 3653d: `install-windows <run> test` takes the TEST APP's installer (the seat
# build's kind windows-test, aregoland-test-windows-*), installed beside the real app.
$test = ($args.Count -ge 2 -and $args[1] -eq 'test')
$setups = @(Get-ChildItem -Path (Join-Path $env:KZ_SRC 'artifacts') -Filter $(if ($release) { 'Aregoland-Windows-v*.exe' } else { '*-setup.exe' }) -ErrorAction SilentlyContinue |
	Where-Object { $_.Name.StartsWith('aregoland-test-') -eq $test })
if ($setups.Count -eq 0) { 'no installer: give the run number, or send a folder with artifacts\*-setup.exe'; exit 2 }
$setup = $setups[0]
# 4298: the NSIS setup /S ends EVERY aregoland-desktop.exe - the real app's and
# the test app's carry the same name - so an install of the real app silenced
# role freund for hours (4201, 4298). Each app that runs now is noted and, if
# the setup left it ended, started again afterwards (plain exe: the role stays
# remembered; a fresh role set-up stays start-test-app <role>).
$ran = @(Get-Process -Name 'aregoland*' -ErrorAction SilentlyContinue | Where-Object { $_.Path } |
	ForEach-Object { $_.Path } | Sort-Object -Unique)
# Only the app being replaced is stopped: both carry the same exe name, the test app lives under "Aregoland Test".
Get-Process -Name 'aregoland*' -ErrorAction SilentlyContinue | Where-Object { ($_.Path -like '*Aregoland Test*') -eq $test } |
	ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
"installing $($setup.Name)"
$p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
"setup exit $($p.ExitCode)"
$schluessel = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
Get-ItemProperty $schluessel -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Aregoland*' } |
	ForEach-Object { "installed: $($_.DisplayName) $($_.DisplayVersion) in $($_.InstallLocation)" }
Start-Sleep -Seconds 3
foreach ($exe in $ran) {
	if (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) { "still running: $exe"; continue }
	if (-not (Test-Path -LiteralPath $exe)) { "gone after the setup, not started: $exe"; continue }
	# Detached from this run (as start-test-app.ps1 does): a WMI-created process is no child of the runner.
	$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$exe`"" }
	"started again: $exe (pid $($r.ProcessId), return $($r.ReturnValue))"
}
# 6578: a seat build in the REAL slot is a check build - it serves its own
# embedded page and never takes live's web part (ota_assets CHECK_BUILD). The
# laptop's real app stood that way from 08.12 to 17.12 on a 08.12 page.
if (-not $test -and -not $release) {
	'NOTE: the REAL app is now a seat check build: it takes NO web part update from live.'
	'      When the check is done, put the release back:'
	'      kz-device laptop start <jobs> store-check-windows windows-v0.0.<newest>'
}
exit $p.ExitCode
