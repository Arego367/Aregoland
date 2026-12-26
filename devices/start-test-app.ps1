# Start the Windows test app for a role (3653ar, card 0.130):
#
#   kz-device laptop start <folder> start-test-app <role>
#
# "Aregoland Test" (install-windows <run> test) is ended if it runs and started
# anew as `--einrichten <role>`: its page walks the first start by itself
# (language, welcome, a new account at the role's level) and takes the role
# (testmode/setup-drive.ts). Free the role on the KZ first if another device
# holds it (`kz-host action app dev-testrolle freigeben <role>`). Then the
# role's rows show in /api/testgeraete within a few minutes. The real app
# "Aregoland" beside it is not touched.
#
#   ... start-test-app renew-install   lays this file as C:\kz\start-test-app.ps1
#       and the hourly task KZ-TestApp-Renew that calls `renew` (5089)
#   ... start-test-app renew   restarts the test app if it has run $RenewHours
#       or more, plainly (no --einrichten: its account and role stay); each
#       renewal is a line in C:\kz\test-app-renew.log
#   ... start-test-app renew-state   the app's start time, its biggest
#       WebView2 process, whether the task is laid, the last log lines
#   ... start-test-app fresh <role>   (5508) the test app's whole data folder
#       (%LOCALAPPDATA%\eu.aregoland.desktop.test: its WebView2 storage and its
#       native mirrors, which would bring the old account back) is moved aside
#       to C:\kz\test-app-aside\<time> - kept, not deleted - and the app starts
#       as `--einrichten <role>` on an empty device. For a test app whose dev
#       account is gone when its page cannot clear it itself (a dev build
#       older than 5508). Free the role on the KZ first if another device holds it.
#   ... start-test-app nest <CODE>   (6816b) links an own Nest to the account that
#       stands in the test app: the 12 characters `nest-lab third code` prints,
#       dashes and spaces allowed. The app starts anew, its role and account stay;
#       the page redeems the code itself (testmode/setup-drive.ts) and sends the
#       result `connection.nest-drive` to /api/testgeraete.
#   ... start-test-app pause <minutes>   (6632, 1 to 15) ends the test app for a
#       check that needs its app closed (card 10 P324) and brings it back by itself:
#       the one-time task KZ-TestApp-Resume runs `resume` when the time is up, also
#       after a restart of the laptop. The job ends at once, the next one can start.
#   ... start-test-app resume   brings it back earlier; does nothing when it runs
#   ... start-test-app look   (5508) touches nothing: renew-state, the installed
#       version, the page origins in its WebView2 storage with their newest
#       write, the test mode's own keys there (aregoland_testrolle,
#       aregoland_testmodus - the role word and the mark, nothing of a person;
#       ldb files are compressed, so a key may not show)
#       and a screenshot screen.png - 29.11 it showed freund's app on "Dein
#       Konto gibt es nicht mehr" where a look at the processes saw a running app
#
# Why renew (5089, like the browser members in 5085): the test app keeps its
# page in one WebView2 renderer for days, and every build reload leaves that
# renderer bigger (freund 18.11: the heap right after a page start grew from
# 242 MB to 492 MB in 7 h; 17.11 it stalled near 2 GB, 5008, healed only by a
# fresh app). A fresh app is a fresh WebView2. ASCII ONLY (3273n).
param([string]$Role = '', [string]$FreshRole = '')
$ErrorActionPreference = 'Continue'
$Base = 'C:\kz'
$RenewHours = 24
$RenewTask = 'KZ-TestApp-Renew'
$ResumeTask = 'KZ-TestApp-Resume'
$RenewLog = Join-Path $Base 'test-app-renew.log'
# 6176z: every renew round overwrites this one line with what it decided - a round that
# renews nothing left no trace before, and freund stood 3 days unrenewed unseen.
$RenewLast = Join-Path $Base 'test-app-renew-last.txt'
# The WebView2 of the test app: its processes carry this user data folder on their command line.
$WebData = 'eu.aregoland.desktop.test\EBWebView'
$modes = @('renew', 'renew-install', 'renew-state', 'look', 'fresh', 'nest', 'pause', 'resume')
if ($modes -notcontains $Role -and $Role -notmatch '^[a-z][a-z0-9-]{0,29}$') { 'usage: start-test-app <role> (kind, elternteil, freund, grosseltern, kind2) | renew | renew-install | renew-state | look | fresh <role> | nest <CODE> | pause <minutes> | resume'; exit 2 }
$keys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
$entry = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Aregoland Test*' } | Select-Object -First 1
if (-not $entry -or -not $entry.InstallLocation) { 'no "Aregoland Test" installed - install-windows <run> test first'; exit 2 }
$dir = $entry.InstallLocation.Trim('"')
$exe = Get-ChildItem -Path $dir -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike 'uninstall*' } | Select-Object -First 1
if (-not $exe) { "no exe in $dir"; exit 2 }

function AppProcs { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like "$dir*" }) }
function WebProcs {
	@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -and $_.CommandLine -like "*$WebData*" })
}
# When the app started: its main process (the exe itself).
function StartedAt { (AppProcs | Where-Object { $_.Path -eq $exe.FullName } | Sort-Object StartTime | Select-Object -First 1).StartTime }
# The biggest WebView2 process in MB (private memory) - written to the log, not decided on.
function BiggestMB {
	$ids = @((WebProcs).ProcessId)
	if (-not $ids.Count) { return 0 }
	[math]::Round((Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Maximum).Maximum / 1MB)
}
function StopApp {
	AppProcs | ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
	Start-Sleep -Seconds 3
	# A WebView2 that outlives its app would hand its old renderer to the new one.
	WebProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 2
}
# Detached from this run (as emulator-reboot.ps1 does): a WMI-created process is no child of the runner.
function StartApp([string]$cmdArgs) {
	$cmd = "`"$($exe.FullName)`""
	if ($cmdArgs) { $cmd += " $cmdArgs" }
	Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
}

switch ($Role) {
	'renew-install' {
		New-Item -ItemType Directory -Force -Path $Base | Out-Null
		Copy-Item -Path $PSCommandPath -Destination (Join-Path $Base 'start-test-app.ps1') -Force
		$tr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $Base\start-test-app.ps1 renew"
		# 6176z: /RL HIGHEST - a test app started by a job (the runner is elevated) is
		# a process the plain task cannot read the path of; it then saw "does not run"
		# and freund ran 3 days unrenewed (8.-10.12) up to a 2 GB heap.
		schtasks.exe /Create /TN $RenewTask /SC HOURLY /TR $tr /RL HIGHEST /F | Out-Null
		"start-test-app: hourly task $RenewTask $(if ($LASTEXITCODE -eq 0) { 'laid' } else { "NOT laid (schtasks $LASTEXITCODE)" })"
		# 6176z: one round at once, so the laying shows what the task itself sees.
		schtasks.exe /Run /TN $RenewTask | Out-Null
		Start-Sleep -Seconds 20
		if (Test-Path $RenewLast) { "first round: $(Get-Content $RenewLast -Raw)".Trim() } else { 'first round: no answer within 20 s' }
		exit 0
	}
	'renew-state' {
		schtasks.exe /Query /TN $RenewTask 2>$null | Out-Null
		"renew task: $(if ($LASTEXITCODE -eq 0) { 'laid' } else { 'missing' })"
		# 6176z: whether the task really runs - its last run, last result, state and next run.
		$info = Get-ScheduledTaskInfo -TaskName $RenewTask -ErrorAction SilentlyContinue
		$task = Get-ScheduledTask -TaskName $RenewTask -ErrorAction SilentlyContinue
		if ($info) { "renew task: state $($task.State), last run $($info.LastRunTime.ToString('s')) result $($info.LastTaskResult), next run $($info.NextRunTime.ToString('s')), missed $($info.NumberOfMissedRuns)" }
		if ($task) { "renew task: runs as $($task.Principal.UserId) ($($task.Principal.LogonType)), action $($task.Actions[0].Execute) $($task.Actions[0].Arguments)" }
		$laid = Join-Path $Base 'start-test-app.ps1'
		if (Test-Path $laid) { "renew task: its script $(if ((Get-FileHash $laid).Hash -eq (Get-FileHash $PSCommandPath).Hash) { 'is this one' } else { "differs from this one (written $((Get-Item $laid).LastWriteTime.ToString('s')))" })" }
		$at = StartedAt
		if ($at) { "test app: since $($at.ToString('s')), biggest WebView2 process $(BiggestMB) MB" } else { 'test app: does not run' }
		if (Test-Path $RenewLast) { "renew task: last round: $(Get-Content $RenewLast -Raw)".Trim() }
		if (Test-Path $RenewLog) { Get-Content $RenewLog -Tail 5 }
		exit 0
	}
	'fresh' {
		if ($FreshRole -notmatch '^[a-z][a-z0-9-]{0,29}$') { 'usage: start-test-app fresh <role>'; exit 2 }
		StopApp
		$data = Join-Path $env:LOCALAPPDATA 'eu.aregoland.desktop.test'
		if (Test-Path $data) {
			$aside = Join-Path $Base "test-app-aside\$(Get-Date -Format 'yyyyMMdd-HHmmss')"
			New-Item -ItemType Directory -Force -Path (Split-Path $aside) | Out-Null
			try { Move-Item -Path $data -Destination $aside -ErrorAction Stop; "moved $data aside to $aside" }
			catch { "could not move $data aside: $($_.Exception.Message) - nothing started"; exit 1 }
		} else { "no $data - the app starts empty anyway" }
		$r = StartApp "--einrichten $FreshRole"
		"started $($exe.FullName) fresh for role $FreshRole (pid $($r.ProcessId), return $($r.ReturnValue)); its page sets itself up within a few minutes"
		Add-Content -Path $RenewLog -Value "$(Get-Date -Format s) test app: fresh for $FreshRole, old data aside (pid $($r.ProcessId), return $($r.ReturnValue))" -Encoding ASCII
		if ($r.ReturnValue -ne 0) { exit 1 }
		exit 0
	}
	'pause' {
		$min = 0
		if (-not [int]::TryParse($FreshRole, [ref]$min) -or $min -lt 1 -or $min -gt 15) { 'usage: start-test-app pause <minutes> (1 to 15)'; exit 2 }
		if (-not (StartedAt)) { 'the test app does not run - nothing paused'; exit 1 }
		# The way back is laid before the app ends: without it nothing is stopped.
		$script = Join-Path $Base 'start-test-app-resume.ps1'
		New-Item -ItemType Directory -Force -Path $Base | Out-Null
		Copy-Item -Path $PSCommandPath -Destination $script -Force
		$until = (Get-Date).AddMinutes($min)
		try {
			$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $script resume"
			$trigger = New-ScheduledTaskTrigger -Once -At $until
			$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
			Register-ScheduledTask -TaskName $ResumeTask -Action $action -Trigger $trigger -Settings $set -RunLevel Highest -Force -ErrorAction Stop | Out-Null
		} catch { "could not lay the way back: $($_.Exception.Message) - nothing paused"; exit 1 }
		StopApp
		if (StartedAt) { 'the test app still runs after the stop'; exit 1 }
		"paused at $(Get-Date -Format s), back by itself at $($until.ToString('s')) (task $ResumeTask)"
		Add-Content -Path $RenewLog -Value "$(Get-Date -Format s) test app: paused for $min min" -Encoding ASCII
		exit 0
	}
	'resume' {
		$at = StartedAt
		if ($at) { "the test app runs since $($at.ToString('s'))"; $code = 0 }
		else {
			$r = StartApp ''
			$line = "$(Get-Date -Format s) test app: back after a pause (pid $($r.ProcessId), return $($r.ReturnValue))"
			Add-Content -Path $RenewLog -Value $line -Encoding ASCII
			$line
			$code = $(if ($r.ReturnValue -eq 0) { 0 } else { 1 })
		}
		if ($code -eq 0) { Unregister-ScheduledTask -TaskName $ResumeTask -Confirm:$false -ErrorAction SilentlyContinue }
		exit $code
	}
	'look' {
		$at = StartedAt
		if ($at) { "test app: since $($at.ToString('s')), biggest WebView2 process $(BiggestMB) MB" } else { 'test app: does not run' }
		"installed: $($entry.DisplayName) $($entry.DisplayVersion) in $dir, exe written $((Get-Item $exe.FullName).LastWriteTime.ToString('s'))"
		AppProcs | ForEach-Object { "  $($_.ProcessName) pid $($_.Id) since $($_.StartTime.ToString('s'))" }
		"webview2 processes: $(@(WebProcs).Count)"
		$ls = Join-Path $env:LOCALAPPDATA "$WebData\Default\Local Storage\leveldb"
		if (Test-Path $ls) {
			$files = @(Get-ChildItem $ls -File | Where-Object { $_.Extension -in '.log', '.ldb' } | Sort-Object LastWriteTime)
			"local storage: $($files.Count) files, newest $(($files | Select-Object -Last 1).LastWriteTime.ToString('s'))"
			foreach ($f in $files) {
				# the live .log is held open by WebView2: read it shared
				try {
					$fs = [IO.File]::Open($f.FullName, 'Open', 'Read', 'ReadWrite')
					$buf = New-Object byte[] $fs.Length; [void]$fs.Read($buf, 0, $buf.Length); $fs.Close()
				} catch { "  $($f.Name): not readable ($($_.Exception.Message))"; continue }
				$text = [Text.Encoding]::GetEncoding(28591).GetString($buf)
				$origins = @([regex]::Matches($text, '_(https?://[a-z0-9.\-:]+)\x00') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
				$keys = @([regex]::Matches($text, 'aregoland_test(rolle|modus)[\x00-\x1f]{1,4}([\x20-\x7e]{0,30})') | ForEach-Object { "$($_.Value.Substring(0, 19))=$($_.Groups[2].Value)" } | Sort-Object -Unique)
				"  $($f.Name) $($f.LastWriteTime.ToString('s')) $([math]::Round($f.Length / 1KB)) KB origins: $($origins -join ' ') keys: $($keys -join ' ')"
			}
		} else { "no local storage at $ls" }
		if (Test-Path $RenewLog) { "- $RenewLog (last 5)"; Get-Content $RenewLog -Tail 5 }
		if ($env:KZ_RESULT) {
			try {
				Add-Type -AssemblyName System.Windows.Forms, System.Drawing
				$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
				$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
				$g = [System.Drawing.Graphics]::FromImage($bmp)
				$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
				$bmp.Save((Join-Path $env:KZ_RESULT 'screen.png'), [System.Drawing.Imaging.ImageFormat]::Png)
				'screenshot: screen.png'
			} catch { "no screenshot: $($_.Exception.Message)" }
		}
		exit 0
	}
	'renew' {
		$at = StartedAt
		$seen = "$(@(AppProcs).Count) app process(es) under $dir as $env:USERNAME"
		# Not running is left alone: a stopped test app may be a deliberate stop.
		if (-not $at) { $m = "$(Get-Date -Format s) renew: the test app does not run ($seen)"; Set-Content -Path $RenewLast -Value $m -Encoding ASCII; $m; exit 0 }
		if (((Get-Date) - $at).TotalHours -lt $RenewHours) { $m = "$(Get-Date -Format s) renew: runs since $($at.ToString('s')), not $RenewHours h yet ($seen)"; Set-Content -Path $RenewLast -Value $m -Encoding ASCII; $m; exit 0 }
		$line = "$(Get-Date -Format s) test app: ran since $($at.ToString('s')), biggest WebView2 process $(BiggestMB) MB - renewed"
		StopApp
		$r = StartApp ''
		$line += " (pid $($r.ProcessId), return $($r.ReturnValue))"
		Add-Content -Path $RenewLog -Value $line -Encoding ASCII
		$line
		if ($r.ReturnValue -ne 0) { exit 1 }
		exit 0
	}
}

if ($Role -eq 'nest') {
	$code = ($FreshRole -replace '[^A-Za-z0-9]', '').ToLower()
	if ($code -notmatch '^[a-z2-9]{12}$') { 'usage: start-test-app nest <the 12 characters of the Nest>'; exit 2 }
	StopApp
	$r = StartApp "--einrichten nest-$code"
	"started $($exe.FullName) with a Nest code (pid $($r.ProcessId), return $($r.ReturnValue)); its answer is the result connection.nest-drive in /api/testgeraete"
	if ($r.ReturnValue -ne 0) { exit 1 }
	exit 0
}

StopApp
$r = StartApp "--einrichten $Role"
"started $($exe.FullName) for role $Role (pid $($r.ProcessId), return $($r.ReturnValue)); its page sets itself up within a few minutes"
if ($r.ReturnValue -ne 0) { exit 1 }
