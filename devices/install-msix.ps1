# Install the Store package (MSIX) of a seat's build check on the laptop
# (597dg). The laptop downloads it itself from the run's pre-release:
#
#   kz-build-fetch --jobs                       (a small folder: devices\ only)
#   kz-device laptop start <folder> install-msix <run>
#
# Without <run>, the package in the sent folder's artifacts\ is taken.
#
# It takes the TEST package (*-test.msix): unsigned, its publisher carries
# Microsoft's „unsigned" OID, so Windows 11 installs it with -AllowUnsigned.
# The Store package (*-store.msix) only installs once Microsoft signed it.
# A packaged app keeps its data apart from the NSIS install's — both may stand
# side by side; this package replaces only an earlier test package.
$ErrorActionPreference = 'Continue'
if ($args.Count -ge 1 -and $args[0] -match '^[0-9]+$') {
	. (Join-Path $PSScriptRoot 'seat-build-download.ps1')
	if (-not (Get-SeatBuild $args[0] '*-test.msix')) { exit 2 }
}
$pakete = @(Get-ChildItem -Path (Join-Path $env:KZ_SRC 'artifacts') -Filter '*-test.msix' -ErrorAction SilentlyContinue)
if ($pakete.Count -eq 0) { 'no package: give the run number, or send a folder with artifacts\*-test.msix'; exit 2 }
$paket = $pakete[0]
Get-Process -Name 'aregoland*' -ErrorAction SilentlyContinue | ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
Get-AppxPackage -Name 'Aregoland.Test' -ErrorAction SilentlyContinue | ForEach-Object { "removing earlier test package $($_.PackageFullName)"; Remove-AppxPackage -Package $_.PackageFullName }
"installing $($paket.Name)"
try {
	Add-AppxPackage -Path $paket.FullName -AllowUnsigned -ErrorAction Stop
} catch {
	"install failed: $($_.Exception.Message)"
	Get-AppPackageLog -ActivityID ($_.Exception.Data['ActivityId']) -ErrorAction SilentlyContinue | Select-Object -First 20 | Format-List | Out-String
	exit 1
}
Get-AppxPackage -Name 'Aregoland.Test' | ForEach-Object { "installed: $($_.Name) $($_.Version) from $($_.InstallLocation)" }
Get-StartApps | Where-Object { $_.Name -like '*Aregoland*' } | ForEach-Object { "start menu: $($_.Name) $($_.AppID)" }
exit 0
