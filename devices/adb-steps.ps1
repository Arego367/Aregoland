# Run a step file against the laptop's Android devices, unattended (3495s).
#
#   kz-device laptop start <folder> adb-steps <steps file> [name=value ...]
#
# The steps file lies in the sent folder (e.g. devices\steps\3495-muted.txt);
# every {name} in it is replaced by the value given on the command line, {n}
# by a fresh 6-digit nonce of this run (so a test text is unique). One step per
# line, `#` starts a comment. The first failing step ends the run (exit 1)
# after listing the texts on that device's screen and taking a screenshot -
# the step file is then fixed, not the job.
#
# Steps:
#   on <serial>            the device the next steps act on (RZGL618P50X, emulator-5554, ...)
#   pkg <package>          the app (default: the first installed of
#                          eu.aregoland.app.kotlin, eu.aregoland.app)
#   launch                 start the app (monkey, launcher intent)
#   reach <text>           back out (relaunching if needed) until <text> shows - e.g. `reach Menschen`
#   close                  like swiping it away: HOME, then `am kill` - never
#                          force-stop (a stopped app gets no FCM at all)
#   lock / unlock          screen off / wake + dismiss the keyguard (no PIN on the test phones)
#   tap <text>             wait up to 20 s for a node whose text or description
#                          is <text> or ends with it (`tap~ <text>`: contains it),
#                          scrolling down up to 3 times, and tap its centre.
#                          `a|b` names the same label in two languages
#                          (German|English), whichever the device shows
#   wait <text> [s]        wait for it (default 20 s);  gone <text> [s]: until it is not there
#                          (`wait~` / `gone~`: any text containing it, e.g. a message bubble)
#   type <text>            adb input text (ASCII; spaces allowed)
#   back | home | key <code> | sleep <s>
#   shot <name>            screenshot into the result (<name>-<serial>.png)
#   screen                 list the texts on the screen and the focused window
#   shade                  list the app's notifications (id, title, text)
#   expect-none <s>        no message notice of the app at any moment for <s> seconds
#   expect-some <s>        a message notice appears within <s> seconds (prints it)
#   expect-gone <s>        every message notice is gone within <s> seconds
#   open-notice            pull the shade down and tap the app's message notice
#   logcat-start           clear the device log
#   logcat-dump            AregoFcmService / AregoWakeupNotifier lines since then, into
#                          the result (logcat-<serial>.txt) and the job log
#
# Message notices are the wake-up notices of WakeupNotifier: ids 0x7460
# (message) and 0x7461 (file), the same in both Android shells.
#
# Never waits for a tap on the phone (README: a job must end by itself); the
# devices stay silent - nothing here touches the sound.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'no adb on this laptop'; exit 2 }
if ($args.Count -lt 1) { 'usage: adb-steps <steps file> [name=value ...]'; exit 2 }

$file = Join-Path $env:KZ_SRC $args[0]
if (-not (Test-Path $file)) { "no steps file $file"; exit 2 }
$vars = @{ 'n' = ('{0:D6}' -f (Get-Random -Minimum 0 -Maximum 999999)) }
foreach ($a in ($args | Select-Object -Skip 1)) {
	$i = $a.IndexOf('=')
	if ($i -gt 0) { $vars[$a.Substring(0, $i)] = $a.Substring($i + 1) }
}
$log = Join-Path $env:KZ_RESULT 'steps.log'
function Say([string]$t) { $line = "$(Get-Date -Format 'HH:mm:ss') $t"; $line; Add-Content -Path $log -Value $line -Encoding UTF8 }

$MSG_IDS = @('29792', '29793')   # 0x7460, 0x7461
$script:dev = $null
$script:pkg = $null
$script:pkgFixed = $null

function Adb { & $adb -s $script:dev @args 2>&1 | Out-String }

function Pick-Pkg {
	if ($script:pkgFixed) { return $script:pkgFixed }
	$list = Adb shell pm list packages aregoland
	foreach ($p in 'eu.aregoland.app.kotlin', 'eu.aregoland.app') {
		if ($list -match "package:$([regex]::Escape($p))(\r?\n|$)") { return $p }
	}
	return $null
}

function Screen-Size {
	$s = Adb shell wm size
	if ($s -match '(\d+)x(\d+)\s*$') { return @([int]$Matches[1], [int]$Matches[2]) }
	if ($s -match 'Physical size: (\d+)x(\d+)') { return @([int]$Matches[1], [int]$Matches[2]) }
	return @(1080, 2400)
}

function Ui-Nodes {
	Adb shell uiautomator dump /sdcard/kz-ui.xml | Out-Null
	$raw = & $adb -s $script:dev exec-out cat /sdcard/kz-ui.xml 2>$null | Out-String
	$i = $raw.IndexOf('<?xml')
	if ($i -lt 0) { return @() }
	try { $x = [xml]$raw.Substring($i) } catch { return @() }
	$out = @()
	foreach ($n in $x.SelectNodes('//node')) {
		$t = ([string]$n.text).Trim()
		$d = ([string]$n.'content-desc').Trim()
		if (-not $t -and -not $d) { continue }
		if ([string]$n.bounds -match '\[(\d+),(\d+)\]\[(\d+),(\d+)\]') {
			$out += [pscustomobject]@{ text = $t; desc = $d; x = [int](([int]$Matches[1] + [int]$Matches[3]) / 2); y = [int](([int]$Matches[2] + [int]$Matches[4]) / 2) }
		}
	}
	return $out
}

# A label may name its forms in other languages: `tap Menschen|People` taps
# whichever shows (a device may run the app in English). Not read from the
# locale files: a sent folder above ~64 KB hangs on the way to the laptop
# (3495s), so a job folder carries devices\ only (kz-build-fetch --jobs).
function Label-Forms([string]$want) { return @($want -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }

# Exact first; then a text that ENDS with the label (a badge reads
# "1 unread message Circle"); `contains` takes any text holding it.
function Find-Node([string]$want, [bool]$contains) {
	$forms = Label-Forms $want
	$nodes = Ui-Nodes
	foreach ($pass in 1, 2) {
		foreach ($n in $nodes) {
			foreach ($v in @($n.text, $n.desc)) {
				if (-not $v) { continue }
				foreach ($f in $forms) {
					if ($contains) { if ($v -like "*$f*") { return $n } }
					elseif ($pass -eq 1) { if ($v -eq $f) { return $n } }
					elseif ($v -like "* $f") { return $n }
				}
			}
		}
	}
	return $null
}

function Screen-Texts {
	$seen = @()
	foreach ($n in (Ui-Nodes)) {
		$v = $n.text; if (-not $v) { $v = "[$($n.desc)]" }
		if ($seen -notcontains $v) { $seen += $v }
	}
	return ($seen | Select-Object -First 40) -join ' | '
}

function Shot([string]$name) {
	Adb shell screencap -p /sdcard/kz-screen.png | Out-Null
	$f = Join-Path $env:KZ_RESULT "$name-$($script:dev).png"
	& $adb -s $script:dev pull /sdcard/kz-screen.png $f 2>&1 | Out-Null
	Say "  screenshot $name-$($script:dev).png"
}

# The app's notifications from `dumpsys notification --noredact`: id, title, text.
function Shade {
	$raw = Adb shell dumpsys notification --noredact
	$recs = @{}
	$cur = $null
	foreach ($line in ($raw -split "`r?`n")) {
		if ($line -match 'NotificationRecord\(.*pkg=(\S+) .*id=(-?\d+)') {
			if ($Matches[1] -eq $script:pkg) {
				$cur = $Matches[2]
				if (-not $recs.ContainsKey($cur)) { $recs[$cur] = [pscustomobject]@{ id = $cur; title = ''; text = '' } }
			} else { $cur = $null }
			continue
		}
		if (-not $cur) { continue }
		if ($line -match 'android\.title=\S+ \((.*)\)\s*$' -and -not $recs[$cur].title) { $recs[$cur].title = $Matches[1] }
		elseif ($line -match 'android\.text=\S+ \((.*)\)\s*$' -and -not $recs[$cur].text) { $recs[$cur].text = $Matches[1] }
	}
	return @($recs.Values)
}
function Msg-Notices { return @(Shade | Where-Object { $MSG_IDS -contains $_.id }) }
function Show-Notices($list) { if ($list.Count -eq 0) { return '(none)' } return (($list | ForEach-Object { "id=$($_.id) '$($_.title)' $($_.text)" }) -join '; ') }

function Fail([string]$why) {
	Say "FAILED: $why"
	if ($script:dev) {
		Say "  on screen ($($script:dev)): $(Screen-Texts)"
		Shot 'failed'
	}
	exit 1
}

function Need-Dev { if (-not $script:dev) { Fail 'no device chosen yet (step `on <serial>` first)' } }

$attached = @(& $adb devices | Select-Object -Skip 1 | ForEach-Object { $p = $_ -split "`t"; if ($p.Count -eq 2 -and $p[1] -eq 'device') { $p[0] } })
Say "steps $($args[0]), nonce $($vars['n']), devices: $($attached -join ', ')"

$nr = 0
foreach ($rawLine in (Get-Content -Path $file -Encoding UTF8)) {
	$nr++
	$line = $rawLine.Trim()
	if (-not $line -or $line.StartsWith('#')) { continue }
	foreach ($k in $vars.Keys) { $line = $line.Replace("{$k}", $vars[$k]) }
	if ($line -match '\{[a-z0-9]+\}') { Fail "line ${nr}: $line - no value for $($Matches[0]) (give it as name=value)" }
	$sp = $line.IndexOf(' ')
	if ($sp -lt 0) { $cmd = $line; $rest = '' } else { $cmd = $line.Substring(0, $sp); $rest = $line.Substring($sp + 1).Trim() }
	if ($rest.Length -ge 2 -and $rest.StartsWith('"') -and $rest.EndsWith('"')) { $rest = $rest.Substring(1, $rest.Length - 2) }
	Say "[$nr] $line"
	switch ($cmd) {
		'on' {
			if ($attached -notcontains $rest) { Fail "$rest is not attached" }
			$script:dev = $rest
			$script:pkg = Pick-Pkg
			if (-not $script:pkg) { Fail "no Aregoland app on $rest" }
			Say "  app $($script:pkg)"
		}
		'pkg' { $script:pkgFixed = $rest; if ($script:dev) { $script:pkg = $rest } }
		'launch' { Need-Dev; Adb shell monkey -p $script:pkg -c android.intent.category.LAUNCHER 1 | Out-Null; Start-Sleep -Seconds 4 }
		'reach' {
			# Back out of whatever screen the app stands on until <text> shows
			# (e.g. a dashboard tile); relaunch when back left the app.
			Need-Dev
			$found = $false
			for ($i = 0; $i -lt 8 -and -not $found; $i++) {
				if ((Adb shell dumpsys window) -notmatch "mCurrentFocus=.*$([regex]::Escape($script:pkg))") {
					Adb shell monkey -p $script:pkg -c android.intent.category.LAUNCHER 1 | Out-Null
					Start-Sleep -Seconds 4
				}
				if (Find-Node $rest $false) { $found = $true; break }
				Adb shell input keyevent 4 | Out-Null
				Start-Sleep -Seconds 1
			}
			if (-not $found) { Fail "could not reach a screen with '$rest'" }
		}
		'close' {
			Need-Dev
			Adb shell input keyevent 3 | Out-Null
			Start-Sleep -Seconds 2
			Adb shell am kill $script:pkg | Out-Null
			Start-Sleep -Seconds 1
			$procId = (Adb shell pidof $script:pkg).Trim()
			if ($procId) { Say "  process still there ($procId) - Android keeps it while a service runs" } else { Say '  process gone' }
		}
		'lock' {
			Need-Dev
			if ((Adb shell dumpsys power) -match 'mWakefulness=Awake') { Adb shell input keyevent 26 | Out-Null }
			Start-Sleep -Seconds 1
		}
		'unlock' {
			Need-Dev
			Adb shell input keyevent 224 | Out-Null
			Start-Sleep -Seconds 1
			Adb shell wm dismiss-keyguard | Out-Null
			Start-Sleep -Seconds 1
		}
		{ $_ -eq 'tap' -or $_ -eq 'tap~' } {
			Need-Dev
			$contains = ($cmd -eq 'tap~')
			$node = $null
			$size = Screen-Size
			for ($s = 0; $s -le 3 -and -not $node; $s++) {
				$until = (Get-Date).AddSeconds($(if ($s -eq 0) { 20 } else { 3 }))
				while (-not $node -and (Get-Date) -lt $until) { $node = Find-Node $rest $contains; if (-not $node) { Start-Sleep -Milliseconds 800 } }
				if (-not $node -and $s -lt 3) {
					$x = [int]($size[0] / 2)
					Adb shell input swipe $x ([int]($size[1] * 0.75)) $x ([int]($size[1] * 0.3)) 300 | Out-Null
					Start-Sleep -Milliseconds 700
				}
			}
			if (-not $node) { Fail "no '$rest' on the screen" }
			Adb shell input tap $node.x $node.y | Out-Null
			Start-Sleep -Milliseconds 1200
		}
		{ $_ -eq 'wait' -or $_ -eq 'gone' -or $_ -eq 'wait~' -or $_ -eq 'gone~' } {
			Need-Dev
			$contains = $cmd.EndsWith('~')
			$cmd = $cmd.TrimEnd('~')
			$secs = 20
			if ($rest -match '^(.*\S)\s+(\d+)$') { $rest = $Matches[1]; $secs = [int]$Matches[2] }
			$until = (Get-Date).AddSeconds($secs)
			$ok = $false
			while ((Get-Date) -lt $until) {
				$there = [bool](Find-Node $rest $contains)
				if (($cmd -eq 'wait' -and $there) -or ($cmd -eq 'gone' -and -not $there)) { $ok = $true; break }
				Start-Sleep -Seconds 1
			}
			if (-not $ok) { Fail "'$rest' $(if ($cmd -eq 'wait') { 'did not appear' } else { 'stayed' }) within $secs s" }
		}
		'type' { Need-Dev; Adb shell input text ($rest -replace ' ', '%s') | Out-Null; Start-Sleep -Milliseconds 600 }
		'back' { Need-Dev; Adb shell input keyevent 4 | Out-Null; Start-Sleep -Seconds 1 }
		'home' { Need-Dev; Adb shell input keyevent 3 | Out-Null; Start-Sleep -Seconds 1 }
		'key' { Need-Dev; Adb shell input keyevent $rest | Out-Null; Start-Sleep -Milliseconds 600 }
		'sleep' { Start-Sleep -Seconds ([int]$rest) }
		'shot' { Need-Dev; Shot $rest }
		'screen' {
			Need-Dev
			$focus = ((Adb shell dumpsys window) -split "`r?`n" | Where-Object { $_ -match 'mCurrentFocus=' } | Select-Object -First 1)
			Say "  focus: $($focus.Trim())"
			Say "  on screen: $(Screen-Texts)"
		}
		'shade' { Need-Dev; Say "  notifications: $(Show-Notices (Shade))" }
		'expect-none' {
			Need-Dev
			$until = (Get-Date).AddSeconds([int]$rest)
			while ((Get-Date) -lt $until) {
				$m = Msg-Notices
				if ($m.Count -gt 0) { Fail "a message notice stood: $(Show-Notices $m)" }
				Start-Sleep -Seconds 3
			}
			Say "  no message notice for $rest s"
		}
		'expect-some' {
			Need-Dev
			$until = (Get-Date).AddSeconds([int]$rest)
			$m = @()
			while ((Get-Date) -lt $until -and $m.Count -eq 0) { $m = Msg-Notices; if ($m.Count -eq 0) { Start-Sleep -Seconds 3 } }
			if ($m.Count -eq 0) { Fail "no message notice within $rest s" }
			Say "  notice: $(Show-Notices $m)"
		}
		'expect-gone' {
			Need-Dev
			$start = Get-Date
			$until = $start.AddSeconds([int]$rest)
			$m = Msg-Notices
			while ((Get-Date) -lt $until -and $m.Count -gt 0) { Start-Sleep -Seconds 3; $m = Msg-Notices }
			if ($m.Count -gt 0) { Fail "the message notice stayed $rest s: $(Show-Notices $m)" }
			Say "  message notices gone after $([int]((Get-Date) - $start).TotalSeconds) s"
		}
		'open-notice' {
			Need-Dev
			$m = Msg-Notices
			if ($m.Count -eq 0) { Fail 'no message notice to open' }
			Adb shell cmd statusbar expand-notifications | Out-Null
			Start-Sleep -Seconds 2
			$want = $m[0].title
			$node = Find-Node $want $false
			if (-not $node) { $node = Find-Node $want $true }
			if (-not $node) { Fail "the notice '$want' is not in the opened shade" }
			Adb shell input tap $node.x $node.y | Out-Null
			Start-Sleep -Seconds 5
		}
		'logcat-start' { Need-Dev; Adb logcat -c | Out-Null }
		'logcat-dump' {
			Need-Dev
			$lc = Adb logcat -d -s 'AregoFcmService:*' 'AregoWakeupNotifier:*'
			$f = Join-Path $env:KZ_RESULT "logcat-$($script:dev).txt"
			Set-Content -Path $f -Value $lc -Encoding UTF8
			$lines = @($lc -split "`r?`n" | Where-Object { $_ -match 'Arego' })
			Say "  logcat: $($lines.Count) lines (logcat-$($script:dev).txt)"
			foreach ($l in ($lines | Select-Object -Last 8)) { Say "    $l" }
		}
		default { Fail "line ${nr}: unknown step '$cmd'" }
	}
}
Say 'all steps done'
exit 0
