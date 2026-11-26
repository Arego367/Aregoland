# The three browser members on the Windows laptop (3489kb, Aras 24.10.: "Die
# Browser sollten auf den Laptop einfach laufen, Edge, Chrome und Mozilla"):
# Edge as edge-laptop, Chrome as chrome-laptop, Firefox as firefox-laptop -
# each its own account in a profile of its own (C:\kz\browser\<role>), never
# the login of the Windows app beside them (card 0.130, 3544e).
#
#   kz-device laptop start <jobs folder> browser-roles install
#       lays this file as C:\kz\browser-roles.ps1 with a line in the Startup
#       folder (KZ-Browser.cmd: `start` at every logon), then starts each
#       browser on dev's page as `#testwelt=1&einrichten=<role>` - the page
#       walks the first start and takes its role by itself
#       (src/app/lib/testmode/setup-drive.ts). Free a role held elsewhere first
#       (`kz-host action app dev-testrolle freigeben <role>`). Again = the newer
#       script replaces the old one; a browser that runs is left running.
#   ... browser-roles start   starts the ones that do not run (the logon call)
#   ... browser-roles stop    ends the three; their profiles (accounts) stay
#   ... browser-roles state   which runs, which browser is missing
#   ... browser-roles renew   restarts the one member whose browser has run
#       longest, if that is $RenewHours or more (5085) - at most one per call,
#       so the three keep apart by an hour. `install` lays it as the hourly
#       task KZ-Browser-Renew; each renewal is a line in C:\kz\browser-renew.log.
#       It opens the page as `#testwelt=1&erneuert=<ms>`, the time it ended the
#       old browser, so the page does not count the renewal as a restart (5272).
#
# Why renew (5085): a page that reloads onto every new build stays in the same
# renderer process for days. That process grows with every reload (chrome-laptop
# 31.10-18.11: the page's heap right after a start climbed from 1.5 GB to
# 2.1 GB, its renderer held 1.5 GB) until the page stalls near the heap limit
# (page-load and call setup red, healed only by a fresh process).
#
# A browser asks for microphone and camera per site; a test member must not
# (every call scenario would hang at "getUserMedia anfordern", 3572): Edge and
# Chrome run with --use-fake-ui-for-media-stream (the real devices, the
# question answered yes), Firefox with media.navigator.permission.disabled.
# The laptop's speakers stay muted by quiet.ps1. Background throttling is off,
# so a window behind another keeps its test loop. ASCII ONLY (3273n).
$ErrorActionPreference = 'Continue'
$Base = 'C:\kz'
$Home_ = Join-Path $Base 'browser'
$Dev = 'https://dev.aregoland.eu/'
$Startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\KZ-Browser.cmd'
$RenewHours = 24
$RenewTask = 'KZ-Browser-Renew'
$RenewLog = Join-Path $Base 'browser-renew.log'

$Browsers = @(
	@{ Role = 'edge-laptop'; Proc = 'msedge.exe'; Kind = 'chromium'; Exe = @(
		"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
		"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") },
	@{ Role = 'chrome-laptop'; Proc = 'chrome.exe'; Kind = 'chromium'; Exe = @(
		"$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
		"${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
		"$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") },
	@{ Role = 'firefox-laptop'; Proc = 'firefox.exe'; Kind = 'firefox'; Exe = @(
		"$env:ProgramFiles\Mozilla Firefox\firefox.exe",
		"${env:ProgramFiles(x86)}\Mozilla Firefox\firefox.exe") }
)

# Firefox reads user.js at every start; these keep the member quiet and unasked.
$FirefoxPrefs = @(
	'user_pref("media.navigator.permission.disabled", true);',
	'user_pref("browser.shell.checkDefaultBrowser", false);',
	'user_pref("browser.aboutwelcome.enabled", false);',
	'user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);',
	'user_pref("browser.startup.homepage_override.mstone", "ignore");',
	'user_pref("browser.sessionstore.resume_from_crash", false);',
	'user_pref("dom.timeout.enable_budget_timer_throttling", false);',
	'user_pref("widget.windows.window_occlusion_tracking.enabled", false);'
)

function ExeOf($b) { $b.Exe | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1 }
function DirOf($b) { Join-Path $Home_ $b.Role }

# The browser runs when one of its processes carries this member's profile on its command line.
function Running($b) {
	$dir = DirOf $b
	@(Get-CimInstance Win32_Process -Filter "Name='$($b.Proc)'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -and $_.CommandLine -like "*$dir*" })
}

# When the member's browser started: its oldest process (the main one).
function StartedAt($b) {
	(Running $b | Sort-Object CreationDate | Select-Object -First 1).CreationDate
}

# The member's biggest process in MB (private memory) - written to the log, not decided on.
function BiggestMB($b) {
	$ids = @((Running $b).ProcessId)
	$m = (Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Maximum).Maximum
	[math]::Round($m / 1MB)
}

function Launch($b, [string]$url) {
	$exe = ExeOf $b
	if (-not $exe) { "$($b.Role): $($b.Proc) is not installed"; return }
	if ((Running $b).Count) { "$($b.Role): runs"; return }
	$dir = DirOf $b
	New-Item -ItemType Directory -Force -Path $dir | Out-Null
	if ($b.Kind -eq 'firefox') {
		Set-Content -Path (Join-Path $dir 'user.js') -Value $FirefoxPrefs -Encoding ASCII
		$cmd = "`"$exe`" -profile `"$dir`" -no-remote -new-window `"$url`""
	} else {
		$cmd = "`"$exe`" --user-data-dir=`"$dir`" --no-first-run --no-default-browser-check --use-fake-ui-for-media-stream " +
			"--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --new-window `"$url`""
	}
	# Detached from this run (as start-test-app.ps1 does): a WMI-created process is no child of the runner.
	$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
	"$($b.Role): started $($b.Proc) (pid $($r.ProcessId), return $($r.ReturnValue)) on $url"
}

switch ($args[0]) {
	'install' {
		New-Item -ItemType Directory -Force -Path $Base, $Home_ | Out-Null
		Copy-Item -Force $PSCommandPath (Join-Path $Base 'browser-roles.ps1')
		Set-Content -Path $Startup -Encoding ASCII -Value "@powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Base\browser-roles.ps1`" start"
		"browser-roles: laid $Base\browser-roles.ps1 and $Startup"
		$tr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $Base\browser-roles.ps1 renew"
		schtasks.exe /Create /TN $RenewTask /SC HOURLY /TR $tr /F | Out-Null
		"browser-roles: hourly task $RenewTask $(if ($LASTEXITCODE -eq 0) { 'laid' } else { "NOT laid (schtasks $LASTEXITCODE)" })"
		foreach ($b in $Browsers) { Launch $b "$Dev#testwelt=1&einrichten=$($b.Role)" }
		'each page sets itself up within a few minutes; /api/testgeraete shows the roles then'
	}
	'start' { foreach ($b in $Browsers) { Launch $b "$Dev#testwelt=1" } }
	'stop' {
		foreach ($b in $Browsers) {
			foreach ($p in (Running $b)) { Stop-Process -Id $p.ProcessId -ErrorAction SilentlyContinue }
			"$($b.Role): stopped"
		}
	}
	'renew' {
		$old = @($Browsers | Where-Object { (ExeOf $_) -and (Running $_).Count } |
			ForEach-Object { [pscustomobject]@{ B = $_; At = (StartedAt $_) } } |
			Where-Object { $_.At -and ((Get-Date) - $_.At).TotalHours -ge $RenewHours } | Sort-Object At)
		if (-not $old.Count) { "renew: none has run $RenewHours h"; break }
		$b = $old[0].B
		$line = "$(Get-Date -Format s) $($b.Role): ran since $($old[0].At.ToString('s')), biggest process $(BiggestMB $b) MB - renewed"
		# 5272: the fresh page learns when its browser was ended (erneuert=<ms>) - a renewal is no restart (metrics.ts).
		$ended = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
		foreach ($p in (Running $b)) { Stop-Process -Id $p.ProcessId -ErrorAction SilentlyContinue }
		Start-Sleep -Seconds 5
		Launch $b "$Dev#testwelt=1&erneuert=$ended"
		Add-Content -Path $RenewLog -Value $line -Encoding ASCII
		$line
	}
	'state' {
		foreach ($b in $Browsers) {
			$exe = ExeOf $b
			if (-not $exe) { "$($b.Role): $($b.Proc) not installed" }
			else { "$($b.Role): $(if ((Running $b).Count) { 'runs' } else { 'does not run' }) ($exe)" }
		}
		"startup line: $(if (Test-Path $Startup) { 'laid' } else { 'missing' })"
		schtasks.exe /Query /TN $RenewTask 2>$null | Out-Null
		"renew task: $(if ($LASTEXITCODE -eq 0) { 'laid' } else { 'missing' })"
		foreach ($b in $Browsers) { if ((Running $b).Count) { "$($b.Role): since $((StartedAt $b).ToString('s')), biggest process $(BiggestMB $b) MB" } }
		if (Test-Path $RenewLog) { Get-Content $RenewLog -Tail 5 }
	}
	default { 'browser-roles install | start | stop | renew | state'; exit 2 }
}
exit 0
