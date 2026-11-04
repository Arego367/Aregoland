# Shared by install-apk.ps1 and install-windows.ps1 (cover sheet 3381): the
# files of build check run <run> from its Forgejo pre-release
# `seat-build-<run>` into $env:KZ_SRC\artifacts. The repo is public; no token.
# Dot-source it, then: Get-SeatBuild <run> '*.apk'. Messages go to Write-Host,
# so the function's only output is its $true/$false.
function Get-SeatBuild([string]$run, [string]$muster) {
	[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
	$ProgressPreference = 'SilentlyContinue'   # the progress bar makes Invoke-WebRequest crawl
	# 4344: a store release by its tag (android-v0.0.<n>) — the very APK the users got.
	# 4357: windows-v0.0.<n> too — the release the store gate checks before the updater offers it.
	$tag = if ($run -match '^(android|windows)-v[0-9.]+$') { $run } else { "seat-build-$run" }
	$api = "https://forgejo.aregoland.de/api/v1/repos/Aregoland/aregoland/releases/tags/$tag"
	try { $rel = Invoke-RestMethod -Uri $api -UseBasicParsing } catch { Write-Host "no release $tag ($($_.Exception.Message)) - older than 7 days, or its publish job failed"; return $false }
	$ziel = Join-Path $env:KZ_SRC 'artifacts'
	New-Item -ItemType Directory -Force -Path $ziel | Out-Null
	$n = 0
	foreach ($a in @($rel.assets | Where-Object { $_.name -like $muster })) {
		$f = Join-Path $ziel $a.name
		Write-Host "downloading $($a.name) ($([math]::Round($a.size / 1MB, 1)) MB)"
		$t = Get-Date
		Invoke-WebRequest -Uri $a.browser_download_url -OutFile $f -UseBasicParsing
		if ((Get-Item $f).Length -ne $a.size) { Write-Host "download of $($a.name) is short: $((Get-Item $f).Length) of $($a.size) bytes"; return $false }
		Write-Host "  done in $([math]::Round(((Get-Date) - $t).TotalSeconds)) s"
		$n++
	}
	if ($n -eq 0) { Write-Host "$tag has no $muster"; return $false }
	return $true
}
