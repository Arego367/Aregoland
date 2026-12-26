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
#   ASLEEP (6816a, Aras Q1912/Q1924): chrome-laptop and firefox-laptop. Only a
#       call that names one starts it (`start chrome-laptop`, for a check, then
#       `stop` again); install, the logon start and the renewal pass them over.
#       Their profiles and accounts stay. The list: $Asleep below.
#   ... browser-roles start   starts the ones that do not run (the logon call)
#   ... browser-roles stop    ends all of them; their profiles (accounts) stay
#   ... browser-roles state   which runs, which browser is missing
#   ... browser-roles stop <role> / start <role>   the same for one member (6283)
#   ... browser-roles page-close <role>   (Edge, Chrome) closes the member's dev
#       page but keeps its browser running on a blank tab - its service worker
#       stays and takes the wakes while no window of the app is open (6259)
#   ... browser-roles page-open <role> [hash]   opens dev again in that browser,
#       as a person would - no notice touched (`#testwelt=1` unless a hash is given);
#       it (and every start) allows dev's notices first (6259, Allow-Notices)
#   ... browser-roles read <role> [minutes]   (Edge, Chrome) what the open page
#       shows: its address, the screen's text (the open chat's last messages
#       stand there) and the delivery and push probe lines of the last minutes
#       (60 unless given) and whether notices are allowed - read through the
#       browser's debug port.
#   ... browser-roles read <role> [minutes] <AL-ID>   (6304) the same, but first
#       opens the member's chat with that contact (test app on dev only, while
#       test mode runs: `__aregolandOpenChat`, testmode/navigator.ts) and reads
#       3 s later - the screen part then shows that chat's last messages, so a
#       check sees whether a sent text arrived. `== chat` names what happened
#       (opened / no contact / no chat yet); the chat stays open afterwards.
#
# The debug port (6283): Edge listens on 127.0.0.1:9222, Chrome on 9223 - the
# laptop's loopback only (--remote-debugging-address), never the network; it
# reaches nothing but the member's own test profile on dev. A member started
# before 6283 has no port: `stop <role>` then `start <role>`. The page offers its
# probe texts there on dev only (diagnostics.ts `__aregolandProbeText`).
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
$Asleep = @('chrome-laptop', 'firefox-laptop')

$Browsers = @(
	@{ Role = 'edge-laptop'; Proc = 'msedge.exe'; Kind = 'chromium'; Port = 9222; Policy = 'Microsoft\Edge'; Exe = @(
		"${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
		"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") },
	@{ Role = 'chrome-laptop'; Proc = 'chrome.exe'; Kind = 'chromium'; Port = 9223; Policy = 'Google\Chrome'; Exe = @(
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
	'user_pref("widget.windows.window_occlusion_tracking.enabled", false);',
	'user_pref("permissions.default.desktop-notification", 1);'
)

# 6259: a member allows dev's notices, as a person who said yes - without it the
# page never subscribes to Web Push, the server holds no address for it
# (`[push/wakeup] ... reason=no_tokens`) and no wake ever reaches its service
# worker. Edge and Chrome by the user's own policy (HKCU, no admin; only dev's
# address), Firefox by the pref above. Read live by a running browser.
function Allow-Notices($b) {
	if (-not $b.Policy) { return }
	$key = "HKCU:\Software\Policies\$($b.Policy)\NotificationsAllowedForUrls"
	New-Item -Path $key -Force | Out-Null
	Set-ItemProperty -Path $key -Name '1' -Value $Dev.TrimEnd('/')
}

function ExeOf($b) { $b.Exe | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1 }
function DirOf($b) { Join-Path $Home_ $b.Role }

# The browser runs when one of its processes carries this member's profile on its command line.
function Running($b) {
	$dir = DirOf $b
	@(Get-CimInstance Win32_Process -Filter "Name='$($b.Proc)'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -and $_.CommandLine -like "*$dir*" })
}

# Asked through this, never as `(Running $b).Count` (6830): a function hands a list of one on as the bare
# process, and PowerShell 5.1 gives a bare process no Count. Firefox carries the profile on its main process
# only, so it read as "does not run", was never renewed and could be started a second time.
function Runs($b) { @(Running $b).Count -gt 0 }

# When the member's browser started: its oldest process (the main one).
function StartedAt($b) {
	(Running $b | Sort-Object CreationDate | Select-Object -First 1).CreationDate
}

# The member's biggest process in MB (private memory) - written to the log, not decided on.
function BiggestMB($b) {
	$ids = @(Running $b | ForEach-Object { $_.ProcessId })
	# Firefox's page processes do not name the profile - they are its children (6830).
	$ids += @(Get-CimInstance Win32_Process -Filter "Name='$($b.Proc)'" -ErrorAction SilentlyContinue |
		Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId })
	$m = (Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Maximum).Maximum
	[math]::Round($m / 1MB)
}

function Launch($b, [string]$url) {
	$exe = ExeOf $b
	if (-not $exe) { "$($b.Role): $($b.Proc) is not installed"; return }
	if (Runs $b) { "$($b.Role): runs"; return }
	$dir = DirOf $b
	New-Item -ItemType Directory -Force -Path $dir | Out-Null
	Allow-Notices $b
	if ($b.Kind -eq 'firefox') {
		Set-Content -Path (Join-Path $dir 'user.js') -Value $FirefoxPrefs -Encoding ASCII
		$cmd = "`"$exe`" -profile `"$dir`" -no-remote -new-window `"$url`""
	} else {
		$cmd = "`"$exe`" --user-data-dir=`"$dir`" --no-first-run --no-default-browser-check --use-fake-ui-for-media-stream " +
			"--remote-debugging-port=$($b.Port) --remote-debugging-address=127.0.0.1 " +
			"--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --new-window `"$url`""
	}
	# Detached from this run (as start-test-app.ps1 does): a WMI-created process is no child of the runner.
	$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
	"$($b.Role): started $($b.Proc) (pid $($r.ProcessId), return $($r.ReturnValue)) on $url"
}

# 6283: the members a call names - one by its role, or all of them.
# A function's output is its answer, so a refusal is written straight to the job's output.
function Quit([int]$code, [string]$line) { [Console]::Out.WriteLine($line); exit $code }

function Pick([string]$role) {
	if (-not $role) { return $Browsers }
	$b = @($Browsers | Where-Object { $_.Role -eq $role })
	if (-not $b.Count) { Quit 2 "no member '$role': $(($Browsers | ForEach-Object { $_.Role }) -join ', ')" }
	$b[0]
}

# 6816a: the members that run all the time.
function Awake { $Browsers | Where-Object { $Asleep -notcontains $_.Role } }

function Stop-Member($b) {
	foreach ($p in (Running $b)) { Stop-Process -Id $p.ProcessId -ErrorAction SilentlyContinue }
	"$($b.Role): stopped"
}

# 6283: the member's debug port, for the calls that need it.
function PortOf($b) {
	if (-not $b.Port) { Quit 2 "$($b.Role): no debug port (Firefox) - read, page-close and page-open need Edge or Chrome" }
	if (-not (Runs $b)) { Quit 3 "$($b.Role): does not run - start $($b.Role)" }
	$b.Port
}

function Targets([int]$port) {
	# PowerShell 5.1 hands a JSON array on as ONE object - held in a variable, it is unrolled.
	try { $list = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 5 }
	catch { Quit 3 "no debug port on 127.0.0.1:$port - started before 6283? stop <role>, then start <role>" }
	$list
}

function DevPage([int]$port) {
	Targets $port | Where-Object { $_.type -eq 'page' -and $_.url -like "$Dev*" } | Select-Object -First 1
}

# One DevTools call on a page's socket; answers the result object.
function Cdp([string]$ws, [string]$method, $params) {
	$sock = New-Object System.Net.WebSockets.ClientWebSocket
	$ct = [Threading.CancellationToken]::None
	try {
		$sock.ConnectAsync([Uri]$ws, $ct).Wait(10000) | Out-Null
		$msg = @{ id = 1; method = $method; params = $params } | ConvertTo-Json -Depth 6 -Compress
		$out = [Text.Encoding]::UTF8.GetBytes($msg)
		$sock.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $out)), 'Text', $true, $ct).Wait(10000) | Out-Null
		$buf = New-Object byte[] 65536
		$ms = New-Object IO.MemoryStream
		$until = (Get-Date).AddSeconds(30)
		while ((Get-Date) -lt $until) {
			$t = $sock.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buf)), $ct)
			if (-not $t.Wait(30000)) { break }
			$ms.Write($buf, 0, $t.Result.Count)
			if ($t.Result.EndOfMessage) {
				$text = [Text.Encoding]::UTF8.GetString($ms.ToArray())
				$ms.SetLength(0)
				$r = $text | ConvertFrom-Json
				if ($r.id -eq 1) { return $r }
			}
		}
		$null
	} finally { $sock.Dispose() }
}

$Cmd, $Arg1, $Arg2, $Arg3 = $args[0], $args[1], $args[2], $args[3]
switch ($Cmd) {
	'install' {
		New-Item -ItemType Directory -Force -Path $Base, $Home_ | Out-Null
		Copy-Item -Force $PSCommandPath (Join-Path $Base 'browser-roles.ps1')
		Set-Content -Path $Startup -Encoding ASCII -Value "@powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Base\browser-roles.ps1`" start"
		"browser-roles: laid $Base\browser-roles.ps1 and $Startup"
		$tr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $Base\browser-roles.ps1 renew"
		schtasks.exe /Create /TN $RenewTask /SC HOURLY /TR $tr /F | Out-Null
		"browser-roles: hourly task $RenewTask $(if ($LASTEXITCODE -eq 0) { 'laid' } else { "NOT laid (schtasks $LASTEXITCODE)" })"
		foreach ($b in (Awake)) { Launch $b "$Dev#testwelt=1&einrichten=$($b.Role)" }
		'each page sets itself up within a few minutes; /api/testgeraete shows the roles then'
	}
	'start' { foreach ($b in $(if ($Arg1) { Pick $Arg1 } else { Awake })) { Launch $b "$Dev#testwelt=1" } }
	'stop' { foreach ($b in (Pick $Arg1)) { Stop-Member $b } }
	'page-close' {
		if (-not $Arg1) { 'browser-roles page-close <role>'; exit 2 }
		$b = Pick $Arg1; $port = PortOf $b
		$pages = @(Targets $port | Where-Object { $_.type -eq 'page' -and $_.url -like "$Dev*" })
		# A blank tab first: the browser must not end with its last window.
		Invoke-RestMethod -Method Put -Uri "http://127.0.0.1:$port/json/new?about:blank" -TimeoutSec 5 | Out-Null
		foreach ($p in $pages) { Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/close/$($p.id)" -TimeoutSec 5 | Out-Null }
		"$($b.Role): closed $($pages.Count) dev page(s) at $(Get-Date -Format s); the browser runs on (its service worker stays)"
	}
	'page-open' {
		if (-not $Arg1) { 'browser-roles page-open <role> [hash]'; exit 2 }
		$b = Pick $Arg1; $port = PortOf $b
		Allow-Notices $b
		$hash = if ($Arg2) { [string]$Arg2 } else { 'testwelt=1' }
		$url = "$Dev#$($hash.TrimStart('#'))"
		# Escaped whole: a bare '#' would end the request's address there.
		Invoke-RestMethod -Method Put -Uri "http://127.0.0.1:$port/json/new?$([Uri]::EscapeDataString($url))" -TimeoutSec 5 | Out-Null
		"$($b.Role): opened $url at $(Get-Date -Format s)"
	}
	'read' {
		if (-not $Arg1) { 'browser-roles read <role> [minutes] [AL-ID]'; exit 2 }
		$b = Pick $Arg1; $port = PortOf $b
		$min = if ([string]$Arg2 -match '^\d+$') { [int]$Arg2 } else { 60 }
		# 6304: an AL-ID in either place after the role opens that chat first.
		$alId = @([string]$Arg2, [string]$Arg3) | Where-Object { $_ -match '^AL-[A-Za-z0-9-]+$' } | Select-Object -First 1
		if (-not $alId -and (@([string]$Arg2, [string]$Arg3) | Where-Object { $_ -and $_ -notmatch '^\d+$' })) {
			"$($b.Role): '$Arg2 $Arg3' is neither minutes nor an AL-ID (AL-...)"; exit 2
		}
		$page = DevPage $port
		if (-not $page) { "$($b.Role): no dev page open"; exit 3 }
		$chat = $null
		if ($alId) {
			$open = "(() => { const o = window.__aregolandOpenChat; return o ? o('$alId') : '(this build offers no chat opening - test mode off or before 6304)'; })()"
			$o = Cdp $page.webSocketDebuggerUrl 'Runtime.evaluate' @{ expression = $open; returnByValue = $true }
			$chat = if (-not $o) { 'the page did not answer' } elseif ($o.error) { $o.error.message } elseif ($o.result.exceptionDetails) { "the page threw: $($o.result.exceptionDetails.exception.description)" } else { [string]$o.result.result.value }
			Start-Sleep -Seconds 3
		}
		$since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $min * 60000
		$expr = "(() => { const p = window.__aregolandProbeText; const t = (id) => p ? p(id, $since) : '(this build offers no probe text)'; " +
			"return ['== address', location.href, '== screen', (document.body ? document.body.innerText : '').slice(-6000), " +
			"'== notices', (typeof Notification === 'undefined' ? 'none' : Notification.permission), " +
			"'== delivery probe', t('delivery'), '== push probe', t('push')].join('\n'); })()"
		$r = Cdp $page.webSocketDebuggerUrl 'Runtime.evaluate' @{ expression = $expr; returnByValue = $true }
		if (-not $r) { "$($b.Role): the page did not answer"; exit 1 }
		if ($r.error) { "$($b.Role): $($r.error.message)"; exit 1 }
		if ($r.result.exceptionDetails) { "$($b.Role): the page threw: $($r.result.exceptionDetails.exception.description)"; exit 1 }
		"$($b.Role) at $(Get-Date -Format s), the last $min min:"
		if ($alId) { '== chat'; $chat }
		$r.result.result.value
	}
	'renew' {
		$old = @(Awake | Where-Object { (ExeOf $_) -and (Runs $_) } |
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
			else { "$($b.Role): $(if (Runs $b) { 'runs' } else { 'does not run' })$(if ($Asleep -contains $b.Role) { ', asleep' }) ($exe)" }
		}
		"startup line: $(if (Test-Path $Startup) { 'laid' } else { 'missing' })"
		schtasks.exe /Query /TN $RenewTask 2>$null | Out-Null
		"renew task: $(if ($LASTEXITCODE -eq 0) { 'laid' } else { 'missing' })"
		foreach ($b in $Browsers) { if (Runs $b) { "$($b.Role): since $((StartedAt $b).ToString('s')), biggest process $(BiggestMB $b) MB" } }
		if (Test-Path $RenewLog) { Get-Content $RenewLog -Tail 5 }
	}
	default { 'browser-roles install | start [role] | stop [role] | renew | state | page-close <role> | page-open <role> [hash] | read <role> [minutes] [AL-ID]'; exit 2 }
}
exit 0
