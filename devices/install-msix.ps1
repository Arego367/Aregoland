# Install the Store package (MSIX) of a seat's build check on the laptop
# (597dg). The laptop downloads it itself from the run's pre-release:
#
#   kz-build-fetch --jobs                       (a small folder: devices\ only)
#   kz-device laptop start <folder> install-msix <run>
#
# Without <run>, the package in the sent folder's artifacts\ is taken.
#
# It takes the TEST package (*-test.msix). An unsigned package that holds an
# exe installs from the .msix only elevated, for all users (597el: Windows
# answered 0x80073D2B to Add-AppxPackage -AllowUnsigned in a job, which runs
# without admin). So the job registers the UNPACKED package instead — Windows'
# developer way: Developer Mode on (Einstellungen → System → Für Entwickler →
# Entwicklermodus, once, by a person), then Add-AppxPackage -Register on the
# folder's AppxManifest.xml, per user, no admin, no signature — with the
# publisher's „unsigned" OID taken out, which that way refuses (597er). Same manifest,
# exe and pictures as the Store package; the ZIP itself Windows already read
# (the refusal named the content, not the file).
# A packaged app keeps its data apart from the NSIS install's — both may stand
# side by side. Only the test package's own process is stopped, never another
# Aregoland a seat may be running on the laptop.
$ErrorActionPreference = 'Continue'
if ($args.Count -ge 1 -and $args[0] -match '^[0-9]+$') {
	. (Join-Path $PSScriptRoot 'seat-build-download.ps1')
	if (-not (Get-SeatBuild $args[0] '*-test.msix')) { exit 2 }
}
$pakete = @(Get-ChildItem -Path (Join-Path $env:KZ_SRC 'artifacts') -Filter '*-test.msix' -ErrorAction SilentlyContinue)
if ($pakete.Count -eq 0) { 'no package: give the run number, or send a folder with artifacts\*-test.msix'; exit 2 }
$paket = $pakete[0]

$entwickler = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock' -ErrorAction SilentlyContinue).AllowDevelopmentWithoutDevLicense
if ($entwickler -ne 1) {
	'not installable here: Developer Mode is off. A person turns it on once (Einstellungen -> System -> Fuer Entwickler -> Entwicklermodus); then run this job again.'
	exit 3
}

# The test package's own process only (its install location), never another Aregoland.
Get-AppxPackage -Name 'Aregoland.Test' -ErrorAction SilentlyContinue | ForEach-Object {
	$ort = $_.InstallLocation
	Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $ort -and $_.Path.StartsWith($ort, [StringComparison]::OrdinalIgnoreCase) } |
		ForEach-Object { "stopping $($_.ProcessName) ($($_.Id)) of the earlier test package"; Stop-Process -Id $_.Id -Force }
	"removing earlier test package $($_.PackageFullName)"
	Remove-AppxPackage -Package $_.PackageFullName
}

# Unpack next to the job: a fixed folder, so the registration outlives the job's own folder.
$ziel = Join-Path $env:LOCALAPPDATA 'aregoland-msix-test'
Remove-Item -Recurse -Force $ziel -ErrorAction SilentlyContinue
# .NET's own unzip: Expand-Archive wants a .zip name, and [Content_Types].xml is a wildcard to it.
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($paket.FullName, $ziel)
# The package's own bookkeeping parts are not part of a layout.
Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath (Join-Path $ziel 'AppxBlockMap.xml'), (Join-Path $ziel '[Content_Types].xml')

# The test package's publisher carries Microsoft's „unsigned" OID — what an
# unsigned .msix needs. A loose registration (-Register) refuses exactly that
# OID (0x80073D2D, 597er: „nicht im Unsigned-Namespace"), so the unpacked
# manifest gets the plain publisher back. The package itself stays as built.
$manifest = Join-Path $ziel 'AppxManifest.xml'
$text = [System.IO.File]::ReadAllText($manifest)
$text = $text -replace ', OID\.2\.25\.311729368913984317654407730594956997722=1', ''
[System.IO.File]::WriteAllText($manifest, $text, (New-Object System.Text.UTF8Encoding($false)))

"registering $($paket.Name) from $ziel"
try {
	Add-AppxPackage -Register (Join-Path $ziel 'AppxManifest.xml') -ErrorAction Stop
} catch {
	"install failed: $($_.Exception.Message)"
	exit 1
}
Get-AppxPackage -Name 'Aregoland.Test' | ForEach-Object { "installed: $($_.Name) $($_.Version) from $($_.InstallLocation) (dev mode: $($_.IsDevelopmentMode))" }
Get-StartApps | Where-Object { $_.Name -like '*Aregoland*' } | ForEach-Object { "start menu: $($_.Name) $($_.AppID)" }
exit 0
