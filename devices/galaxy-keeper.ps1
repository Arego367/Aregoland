# Keeps the Galaxy's test app in front (cover sheet 5704, card 0.130), like
# iphone-keeper on the Mac. The Galaxy A17 (RZGL618P50X) holds the role
# `android-erwachsen` in the seat test app eu.aregoland.app.test (since
# 12.12.2026, 3202cr; `kind` moved to emulator-5554 then, 6326 - until then the
# Galaxy held kind, the dates below are kind's). A hand walk in the REAL app
# (kz-hand galaxy launch eu.aregoland.app, a P-check in the live world) leaves
# that app or the home screen in front; the test app sits in the background,
# sends nothing, and every partner's red naming kind is held back. 2.12.2026:
# the P240 walk (5665e, 02:13-02:57 UTC) left the home screen in front and
# kind was silent from 02:07 until a hand launched the test app at 03:20.
# adb-steps gives the front back at a job's end (5666, Front-Back), the
# iPhone hand at its session's end (5690, giveBackFront); the Galaxy hand runs
# one command at a time and knows no end - so this keeper looks.
#
# 6333: since 6326 (12.12.2026) kind lives in emulator-5554's test app, and
# 6302 put the REAL app of phone B on that same emulator (card 4 P314). The
# keeper then guarded only the Galaxy (android-erwachsen); a P314 walk left
# B's real app in front on 5554 and kind stood silent from 12.12 18:16 UTC
# for two days. So the keeper now guards every laptop device whose test app
# holds a role - $Devices, serial = role; a role that moves is one line here.
#
# One round (the task KZ-Galaxy-Keeper, every 5 minutes), per device: nothing while a job
# runs (C:\kz\runner.lock\current) or a hand touched a laptop device in the
# last $HandQuietMin minutes (C:\kz\hand\galaxy.log) - a walk in progress, maybe
# with the real app in front on purpose. Otherwise, when $Role has sent no
# result for $SilentMin minutes (GET dev.aregoland.eu/testgeraete/rollen, its
# lastAt) and the app in front is not the test app, the screen is woken
# (keycode WAKEUP, never POWER) and the test app launched - at most once in
# $BoundMin minutes. A test app already in front is never launched again
# (that reloads its page, 3637j) unless it hangs (6892, below).
# 5747: an ANR dialog of the test app (the window "Application Not
# Responding: eu.aregoland.app.test") has no package in front, and a launch
# does not get past it - 2.12.2026 kind stood silent 15:04-16:29 UTC behind
# one while the keeper launched twice in vain. So the keeper presses the
# dialog's close button (android:id/aerr_close) first, then launches.
# 5965: a test app that has no activity left at all was ENDED, not set aside
# (a Play Store update of Android System WebView stops every app using it:
# events log "am_kill ... eu.aregoland.app.test ... stop com.google.android.
# webview due to installPackageLI", then "proc died without state saved"; the
# real app below it comes to the front). 22.11 and 6.12.2026 kind then stood
# silent 24 min until the silence bound ran out. Such a test app is launched
# in the next round, without waiting for $SilentMin minutes of silence - the
# job and hand checks still go first.
# 6458: an emulator whose Android itself starves (15.12.2026, emulator-5554:
# load 33, system_server 61 % kernel, restarted at 19:24 UTC, then "Process
# system / System UI isn't responding" without end) keeps every launch from
# taking: the keeper logged "front now none (NOT back)" twice and kind stood
# silent 19:13-20:27 UTC until a cold restart (emulator-reboot.ps1). So on an
# emulator serial, a launch that does not bring the test app to the front
# while a system ANR dialog or no window at all has the focus ends in a cold
# restart of that emulator (C:\kz\emulator-reboot.ps1, laid by install) - at
# most once in $RebootBoundMin minutes. The Galaxy is never restarted.
# 6552: an emulator can also starve while its test app stays in front and keeps
# sending results - only red ones. 16.12 08:11Z (6493, up 12 h, load 14) and
# 17.12 03:51Z (6552, up 19.5 h, load 6.4, 288 % sys, 3.7 of 4 GB used) every
# kind call stayed in "connecting" with "Sammelfehler 701 (TURN host lookup
# received error.)" - the WebView's DNS lookups starve - until a cold restart.
# Neither case had a system ANR dialog, so the rule above never fired. So an
# emulator up at least $StarveUpMin minutes whose 5-minute load average is at
# least $StarveLoad (its 4 cores busy) is cold-restarted, too - at most once in
# $StarveBoundMin minutes, and only between jobs and hand walks like the rest.
# 6491ag: 23.12.2026 kind's app took several times its usual CPU from about
# 04:08Z on, 7 h after the emulator's start; pc.close then held the page up to
# 80 s, and after the cold restart at 05:15Z the CPU was back to normal. The
# bound was 8 h, so the keeper could not act: it is 3 h now, and Starve-Look
# keeps the busiest threads of each case in C:\kz\starve-looks first.
# 6491ac: the first three looks (23./24.12.2026) showed no starved emulator: load5
# 4.1-4.8 with 44-95 % of the CPU idle, twice in the middle of the app's own call
# work (WebRTC, audio). A load average counts waiting threads, too. So a restart
# also needs the CPU itself taken: at most $StarveIdleMax % idle over 5 s, asked
# twice 20 s apart (6552 had 288 of 400 % in the kernel alone).
# 7014: the emulator gets slower with its uptime, long before the starve rule sees
# it. In three cycles (23.-25.12.2026) kind's calm CPU rose from 1-2 s a minute
# after a cold restart to 4-7 s, and calls.mid-call-media from 12-25 s in the first
# 4 h to 34-38 s at 5 h, 61-72 s at 8 h and 153 s at 13 h; each cold restart put it
# back. The look at 13 h shows 263-348 of 400 % in the kernel, 2-4 % in user code,
# spread over every process: the emulator, not the app (the Galaxy does not do
# it). What inside the emulator grows is not known. All page-load reds of kind that
# no check of its own explained came at 7.9 h or later. So an emulator up
# $RenewUpMin minutes is cold-restarted, load or not; a try that fails is
# repeated after $RenewBoundMin minutes. emulator-reboot waits for a call's end.
# 6564: the third Galaxy silence after a hand walk (6508, 6511, 17.12 6470aj:
# the native app left at Menschen, android-erwachsen silent 05:08-05:57 UTC,
# a hand relaunch the cure each time). Two causes: every hand line reset the
# quiet bound, a bare look (screen, log, ping, wait) too - the walk's last
# touch was 05:32 UTC, but looks at 05:34 and 05:48 pushed the keeper past the
# hand's relaunch at 05:55; and the bound was one for all three devices (a walk
# on emu2 held the Galaxy too). So a device's quiet bound runs from ITS last
# touching hand command ($Hands: hand name = serial). And a walk that is done
# says so: `kz-device laptop release` runs `galaxy-keeper return <cover>`
# first, which puts the test app back on every role device at once (no
# silence or hand bound) and logs the app that stood in front and the cover
# sheet - so the walk that left it is named.
# 7186: the laptop is held in parts now; the release of the emulators or of
# Windows no longer runs `return`, so it cannot disturb a walk on the Galaxy.
# 6720: an emulator can lose its name lookup for good while everything else on
# it is fine. After the home line outage of 21.12.2026 emulator-5554 answered
# "unknown host" for relay and dev for 15 hours - load 0.4, test app in front,
# no ANR dialog - while the laptop resolved both through the same DNS server;
# no rule above fits that, and kind stood silent from 16:02 UTC until a cold
# restart at 07:08 UTC. So an emulator whose role is silent for $SilentMin
# minutes and which resolves none of $LookupNames, twice $LookupGapSec seconds
# apart, is cold-restarted, at most once in $DnsBoundMin minutes. The silence
# is read from dev itself, so while the home line is down it is unknown and
# nothing is restarted: a restart cannot help then.
# 6749: the WebView update of 5965 again (22.12.2026 04:34 local, the native app
# came to the front), but this time Android kept the ended test app's
# ActivityRecord (saved state, no process) - so "no activity" did not see it,
# and the silence rule needs dev's answer. The test app came back only at 08:02.
# So a test app without a process counts as ended, too - known from the phone
# alone, without the server.
# 6892: a test app in front can be cut off while it runs. 23.12.2026 the Galaxy's
# page went on with its scenarios, but every request it made timed out: all six
# worker threads of the WebView's pool in the app stood in a read of a
# PipedInputStream that never came (thread stacks), so fetch, caches and storage
# waited for ever, and android-erwachsen was silent from 18:41 UTC with its test
# app in front, where no rule looked. Only a new process gets out of that. So a
# test app that is in front while its role is silent for $HungMin minutes is
# ended and started anew, at most once in $HungBoundMin minutes. A page that
# reaches dev sends its own figures every minute, its test run paused or not -
# so this silence is never a pause.
#
# 7051: an emulator can freeze while adb still lists it as `device` - every
# command to it then waits for ever. On 25.12.2026 the round itself hung on that,
# so no rule above could act, and kind stood silent. Now every adb call has an
# end, and an emulator that answers no `echo` twice 30 s apart is cold-restarted,
# at most once in $FrozenBoundMin minutes - also while a job runs, when it stays
# mute for about 6 minutes (the job hangs on it). An emulator that is gone from
# adb is started again once its role is silent for $SilentMin minutes.
#
#   kz-device laptop start <folder> galaxy-keeper install   lays this file as
#       C:\kz\galaxy-keeper.ps1 with the task KZ-Galaxy-Keeper and runs one round
#   kz-device laptop start <folder> galaxy-keeper state     what a round would
#       see (silence, front app, hand and job), nothing changed; the log's tail
#   kz-device laptop start <folder> galaxy-keeper log       its last 40 lines
#   kz-device laptop job galaxy-keeper return <cover>        the test app back in
#       front on every role device now (bin/kz-device's `release` calls it)
#   (no word)                                               one round - the task's call
#
# ASCII ONLY: Windows PowerShell 5.1 reads a file without BOM as ANSI (3273n).
param([string]$Mode = '', [string]$Who = '')
$ErrorActionPreference = 'Continue'
$Base = 'C:\kz'
# serial = the role its test app holds (6326: Galaxy android-erwachsen,
# emulator-5554 kind; emulator-5556 holds none - only the real app C, 6302)
# 6816a (Aras Q1933): Safari on the Mac carries `kind`, emulator-5554 is off
# (devices/emu1.ps1) and holds no role - so the keeper leaves it alone.
$Devices = [ordered]@{ 'RZGL618P50X' = 'android-erwachsen' }
# 6564: the hand's device names (devices/hand/kz-hand.ps1) - its log line is
# "<date> <time> <hand> <command>"; a look does not count as a touch
$Hands = @{ 'galaxy' = 'RZGL618P50X'; 'emu1' = 'emulator-5554'; 'emu2' = 'emulator-5556' }
$Looks = @('screen', 'log', 'ping', 'wait')
$Serial = ''
$Role = ''
$Package = 'eu.aregoland.app.test'
$SilentMin = 20       # the longest scenario waits about 6 min on its partner
$HandQuietMin = 20    # a hand walk waits on the phone between its commands
$BoundMin = 30
$RebootBoundMin = 60
$StarveUpMin = 180    # 6552: a fresh emulator may be busy; 6491ag: it slowed down after 7 h already (was 480)
$StarveLoad = 4.0     # 5-minute load average, the emulator's 4 cores
$StarveBoundMin = 360
$StarveIdleMax = 30    # 6491ac: idle share of all cores, in percent
$RenewUpMin = 300     # 7014: slower from about 5 h on, red from 7.9 h on
$RenewBoundMin = 60
$LookupNames = @('relay.aregoland.eu', 'dev.aregoland.eu')
$LookupGapSec = 30    # 6720: a line that just came back gets a moment
$DnsBoundMin = 60
$HungMin = 30         # 6892: silent with the test app in front
$HungBoundMin = 60
$FrozenGapSec = 30     # 7051: between two looks at an emulator that does not answer
$FrozenBoundMin = 30
$RolesUrl = 'https://dev.aregoland.eu/testgeraete/rollen'
$Task = 'KZ-Galaxy-Keeper'
$Log = Join-Path $Base 'galaxy-keeper.log'
# mtime = the keeper's last launch on that device (the Galaxy keeps its old name)
function Started-File([string]$serial) {
	if ($serial -eq 'RZGL618P50X') { return Join-Path $Base 'galaxy-keeper.started' }
	return Join-Path $Base "galaxy-keeper-$serial.started"
}
$HandLog = Join-Path $Base 'hand\galaxy.log'
$RunnerCurrent = Join-Path $Base 'runner.lock\current'

function Say([string]$line) {
	# one line per change, not one every 5 minutes
	$last = Get-Content $Log -Tail 1 -ErrorAction SilentlyContinue
	if ($last -and $last.Length -gt 20 -and $last.Substring(20) -eq $line) { return }
	Add-Content -Path $Log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $line" -Encoding ASCII
}

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
# 7051: every adb call ends after $sec seconds. An emulator can freeze while adb
# still lists it as `device`; each command to it then waits for ever (25.12.2026,
# emulator-5554: the keeper, the door's quiet script and the hand all hung, and
# with them the laptop's queue). $null = no answer in time.
function Adb-Run([int]$sec, [object[]]$list) {
	$i = New-Object System.Diagnostics.ProcessStartInfo
	$i.FileName = $adb
	# quoted as Windows PowerShell passes them: only what holds a space
	$i.Arguments = (@($list | ForEach-Object { if ("$_" -match '\s') { '"' + $_ + '"' } else { "$_" } }) -join ' ')
	$i.UseShellExecute = $false; $i.CreateNoWindow = $true
	$i.RedirectStandardOutput = $true; $i.RedirectStandardError = $true
	$i.StandardOutputEncoding = [System.Text.Encoding]::UTF8
	$p = [System.Diagnostics.Process]::Start($i)
	$o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
	if (-not $p.WaitForExit($sec * 1000)) { try { $p.Kill() } catch { }; return $null }
	# bounded, too: an adb server this call started may keep the pipes open
	$t = ''
	if ($o.Wait(5000)) { $t += $o.Result }
	if ($e.Wait(1000)) { $t += $e.Result }
	return $t
}
$Mute = @{}   # serials that let a call run out in this round: not asked again
function Adb {
	if ($Mute[$script:Serial]) { return '' }
	$t = Adb-Run 60 (@('-s', $script:Serial) + $args)
	if ($null -eq $t) { $Mute[$script:Serial] = $true; return '' }
	return $t
}
function Adb-State { return "$(Adb-Run 20 @('-s', $script:Serial, 'get-state'))".Trim() }
# does the Android behind the serial answer at all
function Answers { return "$(Adb-Run 20 @('-s', $script:Serial, 'shell', 'echo', 'kz-ok'))" -match 'kz-ok' }
# no answer $times times in a row; back at the first answer
function Frozen([int]$times) {
	for ($i = 0; $i -lt $times; $i++) {
		if ($i -gt 0) { Start-Sleep -Seconds $FrozenGapSec }
		if (Answers) { return $false }
	}
	return $true
}

function Keyguard-Up {
	# 3202ds (from 5492f, adb-steps): on One UI the lock screen IS the
	# NotificationShade window - focus alone cannot tell it from an open shade,
	# where a typed PIN would land. `isKeyguardShowing` says it; focus only
	# where that line is missing.
	$w = Adb shell dumpsys window
	if ($w -match 'isKeyguardShowing=(true|false)') { return $w -match 'isKeyguardShowing=true' }
	return $w -match 'mCurrentFocus=\S*\s*\S*\s*(Keyguard|Bouncer)'
}

function Front-Pkg {
	$w = Adb shell dumpsys window
	if ($w -match 'mCurrentFocus=Window\{\S+ \S+ ([A-Za-z0-9_.]+)/') { return $Matches[1] }
	if ($w -match 'mCurrentFocus=Window\{\S+ \S+ ([A-Za-z0-9_.]+)\}') { return $Matches[1] }
	return ''
}
# minutes since the role's last result (server clock), $null when unknown
function Silent-Min {
	try {
		$r = Invoke-RestMethod -Uri $RolesUrl -TimeoutSec 15 -UseBasicParsing
		$row = @($r.roles | Where-Object { $_.role -eq $script:Role }) | Select-Object -First 1
		if (-not $row -or -not $row.lastAt) { return $null }
		$last = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$row.lastAt).UtcDateTime
		return [int][Math]::Floor(((Get-Date).ToUniversalTime() - $last).TotalMinutes)
	} catch { return $null }
}
# 5965: whether the test app still has an activity in any task (`dumpsys
# activity activities` lists it as ActivityRecord{... eu.aregoland.app.test/
# .MainActivity t<task>} - only a live record, not a task's intent or a recent);
# $false = it was ended (WebView update, crash, low memory), not set aside
function Has-Activity {
	$a = Adb shell dumpsys activity activities
	return $a -match ('ActivityRecord\{[^}]*' + [regex]::Escape($Package) + '/')
}
# 6749: whether the test app has a process. Only pidof's own empty answer says
# no - an adb error is text and counts as running.
function Has-Process {
	return (Adb shell "pidof $Package; echo end").Trim() -ne 'end'
}
# 6552: the emulated Android's uptime (minutes) and 5-minute load average
function Starve-State {
	$up = (Adb shell cat /proc/uptime).Trim()
	$ld = (Adb shell cat /proc/loadavg).Trim()
	$upMin = -1; $load5 = -1.0
	if ($up -match '^(\d+)') { $upMin = [int][Math]::Floor([double]$Matches[1] / 60) }
	if ($ld -match '^\S+\s+(\d+(\.\d+)?)') { $load5 = [double]::Parse($Matches[1], [Globalization.CultureInfo]::InvariantCulture) }
	return @{ UpMin = $upMin; Load5 = $load5 }
}
# 6491ac: the idle share of all cores over 5 s, in percent; -1 when not readable
function Idle-Share {
	$t = Adb shell "top -b -d 5 -n 2 -m 1"
	$m = [regex]::Matches($t, '(\d+)%cpu.*?(\d+)%idle')
	if ($m.Count -lt 2) { return -1 }
	$last = $m[$m.Count - 1]
	return [int][Math]::Round(100.0 * [int]$last.Groups[2].Value / [int]$last.Groups[1].Value)
}
# is the CPU itself taken, twice in a row
function Cpu-Taken {
	$a = Idle-Share
	if ($a -lt 0 -or $a -gt $StarveIdleMax) { return $false }
	Start-Sleep -Seconds 20
	$b = Idle-Share
	return ($b -ge 0 -and $b -le $StarveIdleMax)
}
# 6720: $true when the emulated Android resolves none of $LookupNames. Only the
# words "unknown host" count - no adb answer is not a dead lookup.
function Lookup-Dead {
	foreach ($n in $LookupNames) {
		if ((Adb shell "ping -c1 -W3 $n 2>&1 | head -1") -notmatch 'unknown host') { return $false }
	}
	return $true
}
# 6491ag: what eats the starved emulator - load, memory and the busiest threads,
# before the cold restart wipes it. One file per case, the last 10 are kept.
function Starve-Look {
	$dir = Join-Path $Base 'starve-looks'
	New-Item -ItemType Directory -Force -Path $dir | Out-Null
	$text = Adb shell "cat /proc/uptime /proc/loadavg; grep -E 'MemAvail|SwapFree|SwapTotal' /proc/meminfo; echo == threads; top -H -b -d 3 -n 2 -m 40; echo == processes; top -b -n 1 -m 20"
	Set-Content -Path (Join-Path $dir "$Serial-$(Get-Date -Format 'yyyyMMdd-HHmmss').txt") -Value $text -Encoding UTF8
	Get-ChildItem $dir -Filter "$Serial-*.txt" | Sort-Object Name -Descending | Select-Object -Skip 10 | Remove-Item -Force -ErrorAction SilentlyContinue
}
function Cold-Restart([string]$why, [string]$markFile) {
	$script_ = Join-Path $Base 'emulator-reboot.ps1'
	if (-not (Test-Path $script_)) { Say "$Serial $Role $why - NO emulator-reboot.ps1 laid"; return }
	Set-Content -Path $markFile -Value (Get-Date -Format s) -Encoding ASCII
	$env:KZ_RESULT = $env:TEMP
	$out = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script_ $Serial cold 2>&1 | Out-String)
	$Mute.Remove($Serial)
	$last = (($out -split "`r?`n") | Where-Object { $_ -match 'booted|did not|emulator-reboot:' } | Select-Object -Last 1)
	$after = Front-Pkg
	Say "$Serial $Role $why - cold restart: $(if ($last) { $last.Trim() } else { 'no answer' }), front now $(if ($after) { $after } else { 'none' })"
}
function Age-Min([string]$file) {
	if (-not (Test-Path $file)) { return [int]::MaxValue }
	return [int][Math]::Floor(((Get-Date) - (Get-Item $file).LastWriteTime).TotalMinutes)
}
# 6564: minutes since the last hand command that TOUCHED this serial (a look
# does not count); MaxValue when none stands in the log's tail
function Hand-Min([string]$serial) {
	$lines = @(Get-Content $HandLog -Tail 2000 -ErrorAction SilentlyContinue)
	for ($i = $lines.Count - 1; $i -ge 0; $i--) {
		if ($lines[$i] -notmatch '^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) (\S+) (\S+)') { continue }
		if ($Hands[$Matches[2]] -ne $serial -or $Looks -contains $Matches[3]) { continue }
		$at = [datetime]::MinValue
		if (-not [datetime]::TryParseExact($Matches[1], 'yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$at)) { continue }
		return [int][Math]::Floor(((Get-Date) - $at).TotalMinutes)
	}
	return [int]::MaxValue
}

switch ($Mode) {
	'install' {
		New-Item -ItemType Directory -Force -Path $Base | Out-Null
		Copy-Item -Force $PSCommandPath (Join-Path $Base 'galaxy-keeper.ps1')
		# 6458: the cold restart of a starved emulator
		$reboot = Join-Path (Split-Path -Parent $PSCommandPath) 'emulator-reboot.ps1'
		if (Test-Path $reboot) { Copy-Item -Force $reboot (Join-Path $Base 'emulator-reboot.ps1') } else { "galaxy-keeper: no emulator-reboot.ps1 beside it - a starved emulator is NOT restarted" }
		# 7051: what the laptop's emulator start tasks run
		$start = Join-Path (Split-Path -Parent $PSCommandPath) 'emu-start.ps1'
		if (Test-Path $start) { Copy-Item -Force $start (Join-Path $Base 'emu-start.ps1') }
		$tr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $Base\galaxy-keeper.ps1"
		# 6597: /RL HIGHEST - an emulator started by a job (the runner is elevated)
		# is a process a plain task cannot read the command line of; the starve
		# restart at 17.12 16:30Z then found "neither emulator.exe nor qemu-system
		# runs avd Test_A", kind starved on and its calls went red (6176z twin).
		schtasks.exe /Create /TN $Task /SC MINUTE /MO 5 /TR $tr /RL HIGHEST /F | Out-Null
		"galaxy-keeper: task $Task $(if ($LASTEXITCODE -eq 0) { 'laid (every 5 min)' } else { "NOT laid (schtasks $LASTEXITCODE)" })"
		Say 'installed'
		& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Base 'galaxy-keeper.ps1')
		Get-Content $Log -Tail 3 -ErrorAction SilentlyContinue
		exit 0
	}
	'log' { if (Test-Path $Log) { Get-Content $Log -Tail 40 } else { 'no log yet' }; exit 0 }
	'state' {
		$q = (schtasks.exe /Query /TN $Task /XML 2>$null | Out-String)
		"task $Task : $(if ($LASTEXITCODE -eq 0) { "laid, run level $(if ($q -match 'HighestAvailable') { 'highest' } else { 'LIMITED - cannot read emulator command lines, reinstall (6597)' })" } else { 'missing' })"
		"job running: $(Test-Path $RunnerCurrent); last hand command: $(Age-Min $HandLog) min ago (quiet bound $HandQuietMin)"
		foreach ($d in $Devices.GetEnumerator()) {
			$script:Serial = $d.Key; $script:Role = $d.Value
			"- $Serial ($Role)"
			"  last touching hand command: $(Hand-Min $Serial) min ago (quiet bound $HandQuietMin; looks do not count)"
			"  answers adb: $(if ($adb) { Answers } else { 'no adb' }) (no = frozen; last restart for it $(Age-Min (Join-Path $Base "galaxy-keeper-$Serial.frozen")) min ago, bound $FrozenBoundMin)"
			"  $Role silent: $(Silent-Min) min (bound $SilentMin)"
			"  front: $(if ($adb) { Front-Pkg } else { 'no adb' })"
			"  test app has an activity: $(if ($adb) { Has-Activity } else { 'no adb' }) (none = launched without the silence bound)"
			"  test app has a process: $(if ($adb) { Has-Process } else { 'no adb' }) (none = the same)"
			"  ANR dialog of the test app: $(if ($adb -and ((Adb shell dumpsys window) -match ('mCurrentFocus=Window\{[^}]*Not Responding: ' + [regex]::Escape($Package)))) { 'yes' } else { 'no' })"
			"  last launch by the keeper: $(Age-Min (Started-File $Serial)) min ago (bound $BoundMin)"
			if ($Serial -match '^emulator-') { "  last cold restart by the keeper: $(Age-Min (Join-Path $Base "galaxy-keeper-$Serial.rebooted")) min ago (bound $RebootBoundMin); script laid: $(Test-Path (Join-Path $Base 'emulator-reboot.ps1'))" }
			if ($Serial -match '^emulator-' -and $adb) { $st = Starve-State; "  starving: up $($st.UpMin) min (bound $StarveUpMin), load5 $($st.Load5) (bound $StarveLoad), idle $(Idle-Share) % (bound $StarveIdleMax), last starve restart $(Age-Min (Join-Path $Base "galaxy-keeper-$Serial.starved")) min ago (bound $StarveBoundMin)" }
			if ($Serial -match '^emulator-' -and $adb) { "  renewed by uptime: from $RenewUpMin min up, last time $(Age-Min (Join-Path $Base "galaxy-keeper-$Serial.renewed")) min ago (bound $RenewBoundMin)" }
			if ($Serial -match '^emulator-' -and $adb) { "  name lookup dead: $(Lookup-Dead) (restarted only when $Role is silent, too), last lookup restart $(Age-Min (Join-Path $Base "galaxy-keeper-$Serial.dns")) min ago (bound $DnsBoundMin)" }
			"  in front and silent: ended and launched from $HungMin min on, last time $(Age-Min (Join-Path $Base "galaxy-keeper-$Serial.hung")) min ago (bound $HungBoundMin)"
			$off = Join-Path $Base "keeper-off-$Serial.txt"
			"  left alone by a job (keeper-off): $(if (Test-Path $off) { 'until ' + (Get-Content $off -TotalCount 1) } else { 'no' })"
		}
		if (Test-Path $Log) { "- $Log (last 5)"; Get-Content $Log -Tail 5 }
		exit 0
	}
	'' { }
	'return' { }
	default { 'galaxy-keeper install | state | log | return <cover> | (no word = one round)'; exit 2 }
}

# a job drives the devices right now - its own fronts are its business (5666);
# `return` IS a job (kz-device release queues it), so it goes on
# 7051: a round beside a job only looks for a frozen emulator
$JobRuns = ($Mode -ne 'return' -and (Test-Path $RunnerCurrent))
if (-not $adb) { Say 'no adb'; exit 0 }

function Keep-Round {
$st = $null
$state = Adb-State
$frozenFile = Join-Path $Base "galaxy-keeper-$Serial.frozen"
if ($state -eq 'device' -and (Frozen $(if ($JobRuns) { 7 } else { 2 }))) {
	if ($Serial -notmatch '^emulator-\d+$') { Say "$Serial $Role on adb, but answers no command"; return }
	if ((Age-Min $frozenFile) -ge $FrozenBoundMin) { Cold-Restart 'frozen (on adb, answers no command)' $frozenFile }
	return
}
if ($JobRuns) { return }
# a hand walk in progress on this device - perhaps the real app in front on purpose
if ((Hand-Min $Serial) -lt $HandQuietMin) { return }
if ($state -ne 'device') {
	Say "$Serial not on adb: $state"
	$quiet = Silent-Min
	if ($Serial -match '^emulator-\d+$' -and $null -ne $quiet -and $quiet -ge $SilentMin -and (Age-Min $frozenFile) -ge $FrozenBoundMin) { Cold-Restart "silent $quiet min, not on adb" $frozenFile }
	return
}
# 3501as: a job swiped the test app away on purpose and the next job needs it
# ended (P137) - adb-steps `keeper-off` names until when (`keeper-on` clears it)
$offFile = Join-Path $Base "keeper-off-$Serial.txt"
if (Test-Path $offFile) {
	$offUntil = [datetime]::MinValue
	if ([datetime]::TryParse((Get-Content $offFile -TotalCount 1), [ref]$offUntil) -and $offUntil -gt (Get-Date)) { return }
	Remove-Item -Path $offFile -ErrorAction SilentlyContinue
}
# 6552: a starving emulator, test app in front or not
if ($Serial -match '^emulator-\d+$') {
	$starveFile = Join-Path $Base "galaxy-keeper-$Serial.starved"
	$st = Starve-State
	if ($st.UpMin -ge $StarveUpMin -and $st.Load5 -ge $StarveLoad -and (Age-Min $starveFile) -ge $StarveBoundMin -and (Cpu-Taken)) {
		Starve-Look
		Cold-Restart "starving (up $($st.UpMin) min, load5 $($st.Load5))" $starveFile
		return
	}
	# 7014: old enough to be slow
	$renewFile = Join-Path $Base "galaxy-keeper-$Serial.renewed"
	if ($st.UpMin -ge $RenewUpMin -and (Age-Min $renewFile) -ge $RenewBoundMin) {
		Cold-Restart "renewed (up $($st.UpMin) min, load5 $($st.Load5))" $renewFile
		return
	}
	# 6720: its name lookup is dead, test app in front or not
	$dnsFile = Join-Path $Base "galaxy-keeper-$Serial.dns"
	$quiet = Silent-Min
	if ($null -ne $quiet -and $quiet -ge $SilentMin -and (Age-Min $dnsFile) -ge $DnsBoundMin -and (Lookup-Dead)) {
		Start-Sleep -Seconds $LookupGapSec
		if (Lookup-Dead) {
			Cold-Restart "silent $quiet min, name lookup dead (up $($st.UpMin) min, load5 $($st.Load5))" $dnsFile
			return
		}
	}
}
$front = Front-Pkg
$silent = Silent-Min
if ($front -eq $Package) {
	# 6892: in front and silent - it is cut off or hangs
	$hungFile = Join-Path $Base "galaxy-keeper-$Serial.hung"
	# 7051: the silence is older than this boot - its first result needs a moment
	if ($st -and $st.UpMin -ge 0 -and $st.UpMin -lt $HungMin) { return }
	if ($null -eq $silent -or $silent -lt $HungMin -or (Age-Min $hungFile) -lt $HungBoundMin) { return }
	Set-Content -Path $hungFile -Value (Get-Date -Format s) -Encoding ASCII
	$how = End-App
	Bring-Back $front "silent $silent min with the test app in front ($how)"
	return
}
$endedWhy = if (-not (Has-Activity)) { 'no activity' } elseif (-not (Has-Process)) { 'no process' } else { '' }
$ended = $endedWhy -ne ''
if (-not $ended -and ($null -eq $silent -or $silent -lt $SilentMin)) { return }
$startedFile = Started-File $Serial
if ((Age-Min $startedFile) -lt $BoundMin) { return }
Bring-Back $front "silent $(if ($null -eq $silent) { 'unknown' } else { $silent }) min$(if ($ended) { ", test app ended ($endedWhy)" })"
}

# 6892: ends a hanging test app. HOME + am kill like the hand's `close`; an app
# that outlives it (a foreground service) is force-stopped - the launch right
# after it takes the stopped state away again, so push still arrives.
function End-App {
	Adb shell input keyevent 3 | Out-Null
	Start-Sleep -Seconds 2
	Adb shell am kill $Package | Out-Null
	Start-Sleep -Seconds 2
	if (-not (Has-Process)) { return 'ended' }
	Adb shell am force-stop $Package | Out-Null
	Start-Sleep -Seconds 2
	return $(if (Has-Process) { 'NOT ended' } else { 'force-stopped' })
}

# wake, unlock, close the test app's ANR dialog, launch it; one log line
function Bring-Back([string]$front, [string]$why) {
$startedFile = Started-File $Serial
$power = Adb shell dumpsys power
if ($power -match 'mWakefulness=(Asleep|Dozing)') { Adb shell input keyevent 224 | Out-Null; Start-Sleep -Seconds 2 }
# 3202dn (Aras): a phone at its PIN keypad keeps every launch behind the lock
# ("NOT back - locked?"). Its PIN lies in C:\kz\pin-<serial>.txt (laid by
# Aras, never logged) - typed here as adb-steps' `unlock` does (3202dc).
$locked = ''
if ((Keyguard-Up)) {
	$pinFile = "C:\kz\pin-$Serial.txt"
	Adb shell wm dismiss-keyguard | Out-Null
	Start-Sleep -Seconds 2
	if ((Test-Path $pinFile) -and (Keyguard-Up)) {
		$pin = (Get-Content $pinFile -TotalCount 1).Trim()
		if ($pin -match '^\d{4,16}$') {
			Adb shell input text $pin | Out-Null
			Adb shell input keyevent 66 | Out-Null
			Start-Sleep -Seconds 3
		}
	}
	$locked = if ((Keyguard-Up)) { ' (stays locked' + $(if (Test-Path $pinFile) { ' - PIN from file refused)' } else { " - no $pinFile)" }) } else { ' (unlocked)' }
}
$anr = ''
if ((Adb shell dumpsys window) -match ('mCurrentFocus=Window\{[^}]*Not Responding: ' + [regex]::Escape($Package))) {
	$anr = ' (closed its ANR dialog'
	Adb shell uiautomator dump /sdcard/galaxy-keeper.xml | Out-Null
	$ui = Adb shell cat /sdcard/galaxy-keeper.xml
	if ($ui -match 'resource-id="android:id/aerr_close"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"') {
		$x = [int](([int]$Matches[1] + [int]$Matches[3]) / 2); $y = [int](([int]$Matches[2] + [int]$Matches[4]) / 2)
		Adb shell input tap $x $y | Out-Null
		$anr += ')'
	} else { $anr += ' - NO close button found)' }
	Start-Sleep -Seconds 3
	$front = 'ANR dialog'
}
Adb shell monkey -p $Package -c android.intent.category.LAUNCHER 1 | Out-Null
Set-Content -Path $startedFile -Value (Get-Date -Format s) -Encoding ASCII
Start-Sleep -Seconds 6
$now = Front-Pkg
Say "$Serial $Role $why, front was $(if ($front) { $front } else { 'none' }) - launched ${Package}$locked$anr, front now $(if ($now) { $now } else { 'none' })$(if ($now -ne $Package) { ' (NOT back - locked?)' })"
# 6458: a starved emulator - a system ANR dialog or no focus at all after the launch
if ($now -ne $Package -and $Serial -match '^emulator-\d+$') {
	$sysAnr = (Adb shell dumpsys window) -match 'mCurrentFocus=Window\{[^}]*Not Responding: (system|com\.android\.)'
	$rebootFile = Join-Path $Base "galaxy-keeper-$Serial.rebooted"
	if (($sysAnr -or -not $now) -and (Age-Min $rebootFile) -ge $RebootBoundMin) {
		Cold-Restart "$(if ($sysAnr) { 'system ANR dialog' } else { 'no window in focus' }) after the launch" $rebootFile
	}
}
}

# 6564: a walk is done (kz-device laptop release) - the test app back now
function Return-Round {
	$state = Adb-State
	if ($state -ne 'device') { "$Serial ($Role): not on adb: $state"; return }
	if (Frozen 1) { "$Serial ($Role): on adb, but answers no command - the keeper's next round looks at it"; return }
	$offFile = Join-Path $Base "keeper-off-$Serial.txt"
	$offUntil = [datetime]::MinValue
	if ((Test-Path $offFile) -and [datetime]::TryParse((Get-Content $offFile -TotalCount 1), [ref]$offUntil) -and $offUntil -gt (Get-Date)) { "$Serial ($Role): left alone (keeper-off until $offUntil)"; return }
	$front = Front-Pkg
	if ($front -eq $Package) { "$Serial ($Role): test app in front already"; return }
	Bring-Back $front "returned at the release by $(if ($Who) { $Who } else { 'an unnamed holder' })"
	"$Serial ($Role): $((Get-Content $Log -Tail 1).Substring(20))"
}

foreach ($d in $Devices.GetEnumerator()) {
	$script:Serial = $d.Key; $script:Role = $d.Value
	# 7186: a job of a part of the laptop gives back only that part's phones; what
	# stands in front on another one is the business of the check that holds it
	if ($Mode -eq 'return' -and $env:KZ_SERIALS -and ($env:KZ_SERIALS -split ',') -notcontains $Serial) { continue }
	if ($Mode -eq 'return') { Return-Round } else { Keep-Round }
}
exit 0
