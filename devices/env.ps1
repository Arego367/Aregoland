# The laptop's tools and what runs on it - the first job on a new device
# (cover sheet 3273); env.sh is the same for the Mac and the Linux VM.
$ErrorActionPreference = 'Continue'
"device $env:KZ_DEVICE, run $env:KZ_RUN, $([Environment]::OSVersion.VersionString)"
foreach ($t in 'node', 'npm', 'adb', 'java') {
	$c = Get-Command $t -ErrorAction SilentlyContinue
	if ($c) { "${t}: $($c.Source)" } else { "${t}: -" }
}
$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if ($adb) {
	& $adb devices -l
	foreach ($line in (& $adb devices | Select-Object -Skip 1)) {
		$p = $line -split "`t"
		if ($p.Count -eq 2 -and $p[1] -eq 'device') {
			$f = Join-Path $env:KZ_RESULT "android-$($p[0]).png"
			& $adb -s $p[0] shell screencap -p /sdcard/kz-screen.png
			& $adb -s $p[0] pull /sdcard/kz-screen.png $f | Out-Null
			"screenshot: android-$($p[0]).png"
		}
	}
}
exit 0
