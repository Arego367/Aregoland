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
#   pkg <package>          the app (default: the Aregoland app in front, else the
#                          first installed of eu.aregoland.app.kotlin, eu.aregoland.app;
#                          when a launch hands over to the other app, the steps follow it)
#   launch                 start the app (monkey, launcher intent) - after `unlock`'s
#                          wake and keyguard pass, as `reach`'s relaunch (5492f: a launch
#                          onto the lock screen waited 6 min behind it)
#   reach <text>           back out (relaunching if needed) until <text> shows - e.g. `reach Menschen`
#   close                  like swiping it away: HOME, then `am kill` - never
#                          force-stop (a stopped app gets no FCM at all)
#   close-cold             `close` for a restart check: the process must end - one a
#                          service keeps is ended with `run-as <pkg> kill -9` (debuggable
#                          build); its pid is kept for `pid-new` after `launch` (4929aj)
#   lock / unlock          screen off / wake + dismiss the keyguard. A device with a
#                          PIN keeps its screen on (`lockpin=yes` locks anyway);
#                          `unlock` stops at a PIN keypad without the PIN file (below)
#   tap <text>             wait up to 20 s for a node whose text or description
#                          is <text> or ends with it (`tap~ <text>`: contains it),
#                          scrolling down, then up, until it shows; then into the
#                          safe band (never under the navigation bar) and tapped
#                          once it holds still.
#                          `a|b` names the same label in two languages
#                          (German|English), whichever the device shows
#   tap! <text>            where it stands, no scrolling or centring (rows in a sheet
#                          or picker - a swipe there drags the sheet itself)
#   tap? <text>            like tap, but only if it shows within 6 s (first-run screens);
#                          `tap~? <text>`: the same, any text containing it (3653ar)
#                          A tapped `Anhalten` (the test loop paused) is resumed
#                          by the run itself when it ends without its own `tap Weiter`
#                          on that device - a failed run left the loop paused and
#                          the role silent (3637)
#                          Likewise a seat test app (*.test) that stood in front when
#                          the run chose the device is launched again at the end if
#                          another app was left there - the store check left the
#                          store app in front and the role silent (5666)
#   tap-end @ <a>          the rightmost clickable element in the row of text <a>
#                          (the header avatar beside a title, when its name is missing)
#   tap-start @ <a>        the leftmost one (a nameless "+" left of the voice button)
#   leave-testlauf [s]     close the test app's Testlauf screen by its header arrow and
#                          check it is gone (up to three tries, 3522bq); with [s]: wait
#                          up to s seconds for it first (after a cold start it comes
#                          late), and check it stays gone (3202cg)
#   tap-field <label>      the text input nearest below <label> (a code field's
#                          six boxes have no text; tap it, then `type`);
#                          `tap-field~ <part>` by a part of the label,
#                          `tap-field *` the input on screen (scrolls until one shows)
#   tap-row <label> @ <a>  the <label> button in the row of text <a> (one button per row)
#   world [test|live]      say which world the app in front is in (dashboard banner
#                          "Testumgebung"); with a value, stop on a mismatch
#   require <name> <value> stop unless name=value was given (guard for wipe-app)
#   holds <role>|none      stop unless the test app holds that role (its band
#                          "Testumgebung - <role>"); none = role pick, first
#                          start or ended account (guard for wipe-app, 6326)
#   tap-last <text>        the last node with the label (a title repeating its button)
#   read <regex> into <x>  the first screen text matching <regex> (group 1 if any),
#                          spaces removed, becomes {x} for the following lines -
#                          so a code shown on one device is typed on the next
#   kill-bg                HOME, then `run-as <pkg> kill -9` the app's process: Android's
#                          own clean-up of a background app (NOT `am kill`, 4937ad); a
#                          debuggable build only (the test app is) - 3202cg, P146
#   pid-new                after `launch`: the app runs under a NEW pid (not the one
#                          kill-bg ended) - proves the start was a real cold start
#   reload-page            reload the page inside the running app (as an update does),
#                          through the WebView's devtools socket - debuggable build only
#   wipe-app               pm clear: DESTROYS the app's data and account on that
#                          device - only for a device to be linked afresh
#   unlock                 wake and dismiss the keyguard; at a PIN keypad it types the PIN
#                          from C:\kz\pin-<serial>.txt (laptop only, never logged; 3202dc)
#   wait <text> [s]        wait for it (default 20 s);  gone <text> [s]: until it is not there
#                          (`wait~` / `gone~`: any text containing it, e.g. a message bubble)
#   type <text>            adb input text (ASCII; spaces allowed)
#   back | home | key <code> | sleep <s>
#   edge-back [percent]    the back gesture: a swipe in from the left edge at that
#                          height (default 50, 4673); a device with buttons is
#                          switched to gesture navigation for the job (3501w)
#   keyboard-away          BACK only if the keyboard shows (never closes the sheet)
#   safe-top <percent>     the top of the safe band for the taps that follow (default 35):
#                          a node above it is scrolled down before the tap - for a
#                          screen whose sticky header is taller (Alltag: ~52)
#   scroll up|down [n]     n swipes; `up` = towards the page's top (DPAD keys only
#                          move the focus in a WebView, they do not scroll it)
#   shot <name>            screenshot into the result (<name>-<serial>.png)
#   screen                 list the texts on the screen and the focused window
#   dump [name]            the raw screen XML into the result (dump-<serial>.xml,
#                          with a name dump-<name>-<serial>.xml)
#   shade                  list the app's notifications (id, title, text)
#   mark [serial]          notices standing now count as OLD for the expectations
#                          below (`logcat-start` and `clear-shade` set it too);
#                          with a serial: that device's mark, without leaving the
#                          device the steps act on (set it while the sender's
#                          picker is open: only what comes after the send counts)
#   mark-at <epoch ms>     notices posted after that moment count as new (a send in
#                          another job or by the server sender, handed over as a value)
#   stay-awake on|off      the screen stays on while plugged in, beyond the job's end
#                          (`off` puts the former setting back) - 5665g
#   keep-front             the app in front stays there when the job ends: the seat
#                          test app is not brought back (5666) - for a pairing whose
#                          next part needs the other app awake (5665g)
#   keeper-off [min]       the galaxy-keeper leaves this device alone for [min] minutes
#                          (default 20, at most 60): an app swiped away on purpose
#                          stays away until the next job (P137: the wake needs it
#                          ended, 3501as); `keeper-on` gives the device back early
#   keep-paused            the test loop this job paused stays paused when it ends
#                          (a later job resumes it with Testlauf ansehen / Weiter)
#   expect-none <s> [label]  no NEW message notice of the app for <s> seconds
#   expect-some <s> [label]  a NEW message notice appears within <s> seconds (prints it)
#   expect-gone <s> [label]  the NEW message notices are gone within <s> seconds
#                          [label]: only notices whose title or text holds it
#                          (`Neue Datei|New file`) - the test loops post others
#   tap-reached [s]        after open-notice: the device log says the tap reached the page
#                          with its target (shell 'tap target=', page 'notification-clicked')
#   open-notice [label]    pull the shade down and tap the newest message notice
#                          (with a label: the newest one holding it)
#   in-order <a>,<b>,...   from where the page stands (a chat's end) scroll towards
#                          its top until <a> was passed: each name shows exactly
#                          once and they stand top to bottom in the given order;
#                          then back to where it stood (3522af, P99)
#   absent <a>,<b>,...     none of the names shows, from the page's end up to
#                          [up=<n>] swipes towards its top (default 6)
#   tap-not <part> ! <not> the first node holding <part> but not <not> (a chat
#                          row other than the partner's)
#   clear-shade            pull the shade and press its clear-all, then `mark`
#   net off [s] | net on   Wi-Fi and mobile data off / back as they were (3526m).
#                          Comes back by itself: at `net on`, at the end of the
#                          run, on a failure, and after [s] seconds (default 300,
#                          at most 900) through a timer on the phone, should the
#                          job die. Refused on a device reached over Wi-Fi adb
#                          (ip:port) - it would cut its own line
#   grant <permission>     pm grant the app a runtime permission; `grant location`
#                          = ACCESS_COARSE_LOCATION (all the app asks for) and
#                          location switched on; what it switched on goes back
#                          off at the end of the run
#   fake-location <lat>,<lon>  a fixed position for the phone, through Android's
#                          own test providers `network` and `fused` (the ones the
#                          app reads): for a phone that gets no fix indoors
#                          (3526ag, the SIM-less Galaxy). The phone's own place
#                          lookup stays real. Taken off again at the end of the
#                          run and on a failure
#   logcat-start           clear the device log (and `mark`)
#   location-state [name]  whether the fake-location loop runs, the location
#                          providers and their last positions, and the log's location
#                          lines since logcat-start, into the result (<name>-<serial>.txt)
#   logcat-watch           dump this device's log at the end of the job, without clearing it
#   logcat-full [name]     3892v: the WHOLE device log since logcat-start (main, system,
#                          crash, events - not only the Arego tags) into the result
#                          (logcatfull-<name>-<serial>.txt), and prints the lines that say
#                          why an app left the screen: crashes, kills, low memory, the
#                          WebView renderer, focus and pause/stop of activities. Once
#                          given, the run dumps it again at its end or on a failure
#   app-alive              whether the app's process runs (pidof) and which window has
#                          the focus - a crash/kill from a mere Home or a covering window
#   heap-start             3892v: attach to the app page's WebView DevTools socket (a
#                          debuggable build - the seat build check's APK is one) and
#                          start V8's sampling heap profiler
#   heap-report [name]     the JS heap now (used/total) and the 25 functions whose
#                          sampled allocations are still alive, largest first; the
#                          whole aggregate into heap-<name>-<serial>.txt
#   cpu-profile <s> [name] 6435: V8's sampling CPU profiler on the app page for <s>
#                          seconds (attaches like heap-start): the 30 functions by
#                          their own time and the 30 by their time with callees, into
#                          the log; the whole profile into cpu-<name>-<serial>.cpuprofile
#   page-eval <name> <js>  6435: one expression on the app page (returnByValue);
#                          its answer into eval-<name>-<serial>.txt, the first 1500
#                          characters into the log - a readout, never a change
#                          (6479: the attach goes to a laptop port adb picks, tcp:0,
#                          and fails unless that page's user agent names Android -
#                          a fixed 9223 read chrome-laptop's page instead; after
#                          `on <other>` the next of these steps attaches anew)
#   logcat-dump [name]     AregoFcmService / AregoWakeupNotifier / AregoShellNative / AregoPage /
#                          AregoLocation lines since then (AregoPage carries the test app's
#                          delivery probe as `AregoPage delivery <line>`, 4355ah), into
#                          the result (logcat-<serial>.txt) and the job log; with a name
#                          logcat-<name>-<serial>.txt, kept beside the end-of-run dump (4892w)
#   record-start [name]    record the screen of this device (3522r) - half size, low
#                          bit rate, so the file stays small for the way back; Android
#                          ends a recording after 180 s by itself (record-stop and
#                          record-start again for a longer run)
#   record-stop            end it and put it into the result (<name>-<serial>.mp4);
#                          a run that fails or ends keeps what was recorded the same way
#   seed-image <name> [MB] put a picture of about MB megabytes (default 6; noise, so it
#                          does not shrink) as Download/<name>.jpg on the device and
#                          tell the media store - for a sender who has to pick a big photo
#   seed-pdf <name>        a one-page PDF as Download/<name>.pdf
#                          (everything seeded is taken off the device at the end of the run)
#   hold <text>            long press on it (like tap: waits, scrolls into view)
#   pick <a>[,<b>,...]     in the system file picker the app opened (Dateien/Files,
#                          photo picker): choose these files by name; several = long
#                          press on the first, tap the others, then its Auswaehlen/Select.
#                          Opens Downloads (where seed-* put them) in the list view and
#                          matches a name without its extension. Waits until the
#                          picker is gone and the app is in front again
#   bundle dev|live|<hash> the web bundle the app shows (Einstellungen: the line
#                          "Version: <hash>" at the end; the Testlauf screen: "...
#                          Version <hash>") must be dev's (live's) current
#                          buildCommit from /version, or start with <hash>; stops on a
#                          mismatch and says both. Read where it stands when the
#                          screen shows it (the Testlauf screen - every role, also
#                          Kind, whose header menu has no Einstellungen, 3522ae);
#                          else opens Einstellungen from the dashboard header and
#                          goes back out of them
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
# A word without `=` continues the value before it: `role=Zweites Elternteil`
# arrives as two words when the line on the way splits it at the space (3522af).
$lastVar = $null
foreach ($a in ($args | Select-Object -Skip 1)) {
	$i = $a.IndexOf('=')
	if ($i -gt 0) { $lastVar = $a.Substring(0, $i); $vars[$lastVar] = $a.Substring($i + 1) }
	elseif ($lastVar) { $vars[$lastVar] = "$($vars[$lastVar]) $a" }
}
$log = Join-Path $env:KZ_RESULT 'steps.log'
function Say([string]$t) { $line = "$(Get-Date -Format 'HH:mm:ss') $t"; $line; Add-Content -Path $log -Value $line -Encoding UTF8 }

$MSG_IDS = @('29792', '29793')   # 0x7460, 0x7461
$script:dev = $null
$script:pkg = $null
$script:pkgFixed = $null
# The app `on` chose per device - for `mark <serial>` from another device.
$script:pkgOf = @{}
# 3522cd: when open-notice tapped, per device (device clock, for logcat -T).
$script:tapAtOf = @{}

function Adb { & $adb -s $script:dev @args 2>&1 | Out-String }

function Pick-Pkg {
	if ($script:pkgFixed) { return $script:pkgFixed }
	$list = Adb shell pm list packages aregoland
	foreach ($p in 'eu.aregoland.app.kotlin', 'eu.aregoland.app') {
		if ($list -match "package:$([regex]::Escape($p))(\r?\n|$)") { return $p }
	}
	return $null
}

# The Aregoland app in front, if any. A device can carry two (the Galaxy:
# the Kotlin preview and the store app), and launching one may hand over to
# the other (3501) - the steps then act on the one the person would see.
function Front-Pkg {
	$w = Adb shell dumpsys window
	if ($w -match 'mCurrentFocus=Window\{\S+ \S+ (eu\.aregoland[A-Za-z0-9_.]*)/') { return $Matches[1] }
	return $null
}
function Follow-Front {
	if ($script:pkgFixed) { return }
	$f = Front-Pkg
	if ($f -and $f -ne $script:pkg) { Say "  $($script:pkg) handed over to $f - the steps follow $f"; $script:pkg = $f }
}

# The line above the navigation bar: its real top from the window's insets
# (`navigationBars frame=[0,2274][1080,2400]`), else 200 px above the edge.
# A fixed 200 px kept a chat composer docked at the bottom out of reach
# (3495as: emulator-5556, 'no input field on the screen').
$script:safeBottomOf = @{}
# The top of the safe band, as a share of the height (`safe-top`, 3576br).
$script:safeTopShare = 0.35
function Safe-Bottom {
	if ($script:safeBottomOf.ContainsKey($script:dev)) { return $script:safeBottomOf[$script:dev] }
	$size = Screen-Size
	$line = $size[1] - 200
	$w = Adb shell dumpsys window
	if ($w -match 'navigationBars?\S* frame=\[\d+,(\d+)\]\[\d+,(\d+)\]') {
		$top = [int]$Matches[1]
		if ($top -gt ($size[1] * 0.8) -and $top -lt $size[1]) { $line = $top - 16 }
	}
	$script:safeBottomOf[$script:dev] = $line
	return $line
}

# 5492f: wake the device and pass its keyguard - `unlock`, and before every
# `launch` and relaunch: P137's prepare launched the test app onto the
# Galaxy's lock screen (12.12, run 20261212-134116-4944) and `reach` waited
# 6 min for a page that stood behind it. 28 step files launch without an
# `unlock` of their own; none of them means to launch onto a locked screen
# (the locked rounds `lock` after their launch). At a PIN keypad the PIN comes
# from C:\kz\pin-<serial>.txt (laptop only, never logged; 3202dc).
function Keyguard-Up {
	$w = Adb shell dumpsys window
	if ($w -match 'isKeyguardShowing=(true|false)') { return $w -match 'isKeyguardShowing=true' }
	return $w -match 'mCurrentFocus=\S*\s*\S*\s*(Keyguard|Bouncer)'
}

function Pass-Keyguard {
	Adb shell input keyevent 224 | Out-Null
	Start-Sleep -Seconds 1
	Adb shell wm dismiss-keyguard | Out-Null
	Start-Sleep -Seconds 2
	# On One UI the lock screen is the NotificationShade window: focus alone
	# cannot tell it from an open shade, where a typed PIN would land in the
	# shade - `isKeyguardShowing=true` (dumpsys window, read on the Galaxy
	# 12.12) says it is the lock.
	if (Keyguard-Up) {
		if (Has-Pin) {
			# 3202dc (P104's locked round): the device's PIN from a file on the
			# laptop, typed on its keypad - never into a step file, never in a
			# log. Without the file a job cannot pass the keypad.
			$pinFile = "C:\kz\pin-$($script:dev).txt"
			if (-not (Test-Path $pinFile)) { Fail "$($script:dev) stands at its PIN keypad - a job cannot unlock it without $pinFile (the PIN, one line); a person enters the PIN once" }
			$pin = (Get-Content $pinFile -TotalCount 1).Trim()
			if ($pin -notmatch '^\d{4,16}$') { Fail "$pinFile holds no PIN (4 to 16 digits on its first line)" }
			Adb shell input text $pin | Out-Null
			Adb shell input keyevent 66 | Out-Null
			Start-Sleep -Seconds 3
			if (Keyguard-Up) { Fail "$($script:dev) still stands at its keypad after the PIN from $pinFile" }
			Say "  unlocked with the PIN from $pinFile"
		}
	}
}

# Does the device have a screen lock with a credential (PIN, pattern)?
# `locksettings verify` without an old credential succeeds only when there is
# none.
$script:pinOf = @{}
function Has-Pin {
	if (-not $script:pinOf.ContainsKey($script:dev)) {
		$v = Adb shell locksettings verify
		$script:pinOf[$script:dev] = -not ($v -match 'verified successfully')
	}
	return $script:pinOf[$script:dev]
}

function Screen-Size {
	$s = Adb shell wm size
	if ($s -match '(\d+)x(\d+)\s*$') { return @([int]$Matches[1], [int]$Matches[2]) }
	if ($s -match 'Physical size: (\d+)x(\d+)') { return @([int]$Matches[1], [int]$Matches[2]) }
	return @(1080, 2400)
}

# The screen's nodes from `uiautomator dump`. Read with a regex, not [xml]: a
# chat or the Hilfe screen can carry characters XML 1.0 refuses (a lone half
# of an emoji), [xml] threw, and the screen came back EMPTY without a word
# (3495w, the Galaxy). A dump that fails is retried and then said.
# A WebView builds its accessibility tree only once something asks for it:
# right after a launch the first dumps hold the WebView node with no text in
# it (Galaxy, 3495af: "the dump holds no text" while the screenshot showed
# the whole Hilfe screen; a later dump had everything). Such a dump is asked
# again, up to ~15 s, before it counts as an empty screen.
function Ui-Nodes {
	$raw = ''
	$script:dumpTextless = $false
	for ($try = 1; $try -le 10; $try++) {
		$msg = (Adb shell uiautomator dump /sdcard/kz-ui.xml).Trim()
		if ($msg -match 'dumped to') {
			$raw = & $adb -s $script:dev exec-out cat /sdcard/kz-ui.xml 2>$null | Out-String
			if ($raw.Contains('<node')) {
				$hasText = $raw -match '\s(text|content-desc)="[^"]+"'
				$webView = $raw.Contains('android.webkit.WebView')
				if ($hasText -or -not $webView) { break }
				$script:dumpTextless = $true
				if ($try -ge 3 -and $try % 3 -eq 0) {
					# A small nudge that changes nothing on screen: the tree is built
					# for a window that is being looked at.
					Adb shell input keyevent 0 | Out-Null
				}
				Start-Sleep -Milliseconds 1500
				continue
			}
		}
		if ($try -ge 3) { break }
		Start-Sleep -Milliseconds 700
	}
	if ($raw -match '\s(text|content-desc)="[^"]+"') { $script:dumpTextless = $false }
	# Not said from here: what a function writes is returned with its nodes.
	# 3501ae: the last dump's raw tree, for `Dump-Is-Shade`
	$script:lastRaw = $raw
	if (-not $raw.Contains('<node')) { $script:dumpError = $msg; return @() }
	$script:dumpError = $null
	# Parsed as a TREE: a label is often a zero-size, screen-reader-only text
	# node inside its tile (the dashboard's "1 unread message Circle" has
	# bounds [0,0][0,0] while its tile is on screen, 3495ao) - such a node
	# takes the bounds of its tile (nearest clickable ancestor). A tile
	# scrolled out of view has no area itself and stays out of view.
	$all = New-Object System.Collections.Generic.List[object]
	$stack = New-Object System.Collections.Generic.Stack[int]
	foreach ($m in [regex]::Matches($raw, '<node\b[^>]*?(/?)>|</node>')) {
		$tag = $m.Value
		if ($tag -eq '</node>') { if ($stack.Count -gt 0) { [void]$stack.Pop() }; continue }
		$t = ''; $d = ''
		# Whitespace made one space: a badge sits on its own line in the tile
		# ("195 ungelesene Nachrichten<br>Menschen"), often with a no-break space.
		if ($tag -match '\stext="([^"]*)"') { $t = ([System.Net.WebUtility]::HtmlDecode($Matches[1]) -replace '[\s\u00A0]+', ' ').Trim() }
		if ($tag -match '\scontent-desc="([^"]*)"') { $d = ([System.Net.WebUtility]::HtmlDecode($Matches[1]) -replace '[\s\u00A0]+', ' ').Trim() }
		$click = $tag -match 'clickable="true"'
		$edit = $tag -match 'class="android\.widget\.EditText"'
		# 3522bg: a ticked row in a picker (checked / selected / activated)
		$sel = $tag -match '\s(checked|selected|activated)="true"'
		$l = 0; $tp = 0; $r = 0; $bt = 0
		if ($tag -match 'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"') { $l = [int]$Matches[1]; $tp = [int]$Matches[2]; $r = [int]$Matches[3]; $bt = [int]$Matches[4] }
		$parent = if ($stack.Count -gt 0) { $stack.Peek() } else { -1 }
		$all.Add([pscustomobject]@{ text = $t; desc = $d; click = $click; edit = $edit; sel = $sel; l = $l; t = $tp; r = $r; b = $bt; parent = $parent })
		if ($m.Groups[1].Value -ne '/') { $stack.Push($all.Count - 1) }
	}
	$out = @()
	foreach ($n in $all) {
		if (-not $n.text -and -not $n.desc -and -not $n.click -and -not $n.edit -and -not $n.sel) { continue }
		# vis: the node - or, for a zero-size label, the nearest CLICKABLE
		# ancestor (its tile or button) - has an area on screen. Only up to the
		# clickable one: the scroll area above a tile that scrolled away still
		# has an area, and would make it look visible.
		$box = $n
		$hasArea = { param($q) (($q.r - $q.l) -gt 4) -and (($q.b - $q.t) -gt 4) }
		if (-not (& $hasArea $n)) {
			$box = $null
			$up = $n
			while ($up) {
				if ($up.click) { if (& $hasArea $up) { $box = $up }; break }
				if ($up.parent -lt 0) { break }
				$up = $all[$up.parent]
			}
		}
		$vis = [bool]$box
		if (-not $box) { $box = $n }
		$out += [pscustomobject]@{ text = $n.text; desc = $n.desc; vis = $vis; click = $n.click; edit = $n.edit; sel = $n.sel; x = [int](($box.l + $box.r) / 2); y = [int](($box.t + $box.b) / 2); top = $box.t; bottom = $box.b; left = $box.l; right = $box.r }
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
function Find-Node([string]$want, [bool]$contains, [bool]$visible = $false) {
	$forms = Label-Forms $want
	$nodes = @(Ui-Nodes | Where-Object { -not $visible -or $_.vis })
	foreach ($pass in 1, 2) {
		foreach ($n in $nodes) {
			foreach ($v in @($n.text, $n.desc)) {
				if (-not $v) { continue }
				foreach ($f in $forms) {
					if ($contains) { if ($v -like "*$f*") { return $n } }
					# `?` stands for one letter: this file is read as ANSI by Windows
					# PowerShell, so a label in it is written without umlauts (Ausw?hlen).
					elseif ($pass -eq 1) { if ($v -eq $f -or ($f.Contains('?') -and $v -like $f)) { return $n } }
					elseif ($v -like "* $f") { return $n }
				}
			}
		}
	}
	return $null
}

function Find-AllNodes([string]$want, [bool]$contains) {
	$forms = Label-Forms $want
	$hits = @()
	foreach ($n in (Ui-Nodes)) {
		foreach ($v in @($n.text, $n.desc)) {
			if (-not $v) { continue }
			$hit = $false
			foreach ($f in $forms) { if ($v -eq $f -or $v -like "* $f" -or ($contains -and $v -like "*$f*")) { $hit = $true } }
			if ($hit) { $hits += $n; break }
		}
	}
	return $hits
}

# How a search scrolls when the node is not in view: 3 swipes down, then 12
# up - enough to come back from the BOTTOM of a long page (the Devices page
# after pasting a code stood at its last card, the button far above; 6 up
# did not reach it, 3495ao) - then 6 down again.
$SEARCH_MOVES = @('down', 'down', 'down') + (@('up') * 12) + (@('down') * 6)
function Swipe-Page([string]$dir) {
	$size = Screen-Size
	$x = [int]($size[0] / 2); $hi = [int]($size[1] * 0.42); $lo = [int]($size[1] * 0.85)
	# `down` = further down the page (finger moves up), `up` = back towards its top.
	# Both swipes run between 42 % and 85 % of the height - inside the content.
	# An `up` swipe that started at 30 % began on the sticky header (below the
	# update banner) and scrolled nothing: a tile at the page's top was never
	# found again (3495ao, emulator-5554 dashboard).
	# The other swipes in this file use the same two heights.
	if ($dir -eq 'down') { Adb shell input swipe $x $lo $x $hi 300 | Out-Null } else { Adb shell input swipe $x $hi $x $lo 300 | Out-Null }
	Start-Sleep -Milliseconds 700
}

# The node with the label, scrolled into view the way `tap` does: where it
# stands, then down, then up past the start. Also brings it above the safe
# line at the bottom (navigation bar). For tap-row, tap-end and tap-field,
# whose anchor may stand low on a long screen (3495ai: "Zurueck zur echten
# App" at the bottom of the Testlauf screen).
function Find-Scrolled([string]$want, [bool]$contains) {
	$size = Screen-Size
	$node = $null
	$moves = $SEARCH_MOVES
	for ($s = 0; $s -le $moves.Count -and -not $node; $s++) {
		$until = (Get-Date).AddSeconds($(if ($s -eq 0) { 20 } else { 2 }))
		while (-not $node -and (Get-Date) -lt $until) { $node = Find-Node $want $contains $true; if (-not $node) { Start-Sleep -Milliseconds 800 } }
		if (-not $node -and $s -lt $moves.Count) {
			$x = [int]($size[0] / 2); $hi = [int]($size[1] * 0.42); $lo = [int]($size[1] * 0.85)
			if ($moves[$s] -eq 'down') { Adb shell input swipe $x $lo $x $hi 300 | Out-Null } else { Adb shell input swipe $x $hi $x $lo 300 | Out-Null }
			Start-Sleep -Milliseconds 700
		}
	}
	if (-not $node) { return $null }
	$safeBottom = Safe-Bottom
	for ($k = 0; $k -lt 3 -and $node.bottom -gt $safeBottom; $k++) {
		$d = $node.bottom - [int]($size[1] / 2)
		$from = [int]($size[1] * 0.7); $to = [Math]::Max([int]($size[1] * 0.15), $from - $d)
		Adb shell input swipe $node.x $from $node.x $to 400 | Out-Null
		Start-Sleep -Milliseconds 800
		$again = Find-Node $want $contains $true
		if (-not $again) { break }
		$node = $again
	}
	return $node
}

# in-order / absent (3522af, 3522ao, 3522cj): which named messages a page
# longer than the screen holds, and in which order. Slow drags towards the
# page's top (no fling) until it stops moving (read from labels that moved
# between two dumps). Each dump is read on its own: its named messages top to
# bottom (the same name within 60 px is one message - a file row names itself
# twice). A name counts as often as the most messages of it ONE dump showed;
# the order is merged from the dumps. Positions are never compared across
# dumps - the moved distance drifts, and one message was counted twice.
function Name-Hits([string[]]$names, [int]$maxUp, [bool]$untilFirst) {
	$size = Screen-Size
	$x = [int]($size[0] / 2); $from = [int]($size[1] * 0.45); $to = [int]($size[1] * 0.75)
	$hits = New-Object System.Collections.Generic.List[object]
	$moved = 0
	$prev = $null
	$swipes = 0
	$extra = 0
	for ($k = 0; $k -le $maxUp; $k++) {
		$nodes = @(Ui-Nodes | Where-Object { $_.vis })
		if ($null -ne $prev) {
			$label = { param($n) "$($n.text)|$($n.desc)" }
			$count = { param($list) $h = @{}; foreach ($n in $list) { $l = & $label $n; if ($l -ne '|') { $h[$l] = 1 + [int]$h[$l] } }; $h }
			$cp = & $count $prev; $cn = & $count $nodes
			$deltas = @()
			foreach ($n in $nodes) {
				$l = & $label $n
				if ($l -eq '|' -or $cn[$l] -ne 1 -or $cp[$l] -ne 1) { continue }
				$o = $prev | Where-Object { (& $label $_) -eq $l } | Select-Object -First 1
				# 3522ax: only labels that moved - the chat header and the composer stand
				# still, and their 0 won the median: 'the page did not move' after one drag
				if ([Math]::Abs(($n.bottom - $n.top) - ($o.bottom - $o.top)) -le 2 -and ($n.top - $o.top) -ne 0) { $deltas += ($n.top - $o.top) }
			}
			# Nothing moved that was seen twice: the top - unless the screen holds other
			# labels than before (the page moved, every label in view was cut at an
			# edge); then the drag's own length.
			$d = 0
			if ($deltas.Count -gt 0) { $sorted = @($deltas | Sort-Object); $d = $sorted[[int][Math]::Floor($sorted.Count / 2)] }
			elseif ((@($cn.Keys | Sort-Object) -join "`n") -ne (@($cp.Keys | Sort-Object) -join "`n")) { $d = $to - $from }
			# Say would put its line into what this function returns (3522an: an empty name in the list)
			if ($d -lt 10) { Say "  the page did not move any more (its top)" | Write-Host; break }
			$moved += $d
		}
		# 3522cj: what this ONE dump shows, top to bottom - the same name within
		# 60 px is one message (a file row names itself in its chip and in the
		# caption under it). Positions are never compared across dumps: the moved
		# distance drifts, and one message counted twice ('a,b,a,c,b,d,c,d').
		$inDump = New-Object System.Collections.Generic.List[object]
		foreach ($n in ($nodes | Sort-Object { $_.top })) {
			foreach ($nm in $names) {
				if (-not ("$($n.text)" -like "*$nm*" -or "$($n.desc)" -like "*$nm*")) { continue }
				$same = $null
				foreach ($h in $inDump) { if ($h.name -eq $nm -and $n.top -le ($h.bottom + 60) -and $n.bottom -ge ($h.top - 60)) { $same = $h; break } }
				if ($same) { $same.top = [Math]::Min($same.top, $n.top); $same.bottom = [Math]::Max($same.bottom, $n.bottom) }
				else { $inDump.Add([pscustomobject]@{ name = $nm; top = $n.top; bottom = $n.bottom }) }
			}
		}
		# A name's count = the most messages of it one dump showed; the order = the
		# order within the dumps, merged: a name not seen before goes in before the
		# first known name that stands below it in this dump (scrolling up shows
		# the earlier ones above).
		$seq = @($inDump | ForEach-Object { $_.name })
		for ($q = 0; $q -lt $seq.Count; $q++) {
			$nm = $seq[$q]
			$c = @($seq | Where-Object { $_ -eq $nm }).Count
			$known = $hits | Where-Object { $_.name -eq $nm } | Select-Object -First 1
			if ($known) { if ($c -gt $known.count) { $known.count = $c }; continue }
			$below = $null
			for ($r = $q + 1; $r -lt $seq.Count -and -not $below; $r++) { $below = $hits | Where-Object { $_.name -eq $seq[$r] } | Select-Object -First 1 }
			$entry = [pscustomobject]@{ name = $nm; count = $c }
			if ($below) { $hits.Insert($hits.IndexOf($below), $entry) } else { $hits.Add($entry) }
		}
		$prev = $nodes
		if ($untilFirst -and @($hits | Where-Object { $_.name -eq $names[0] }).Count -gt 0) {
			# one drag more past the first name: a second copy right above it shows
			$extra++
			if ($extra -gt 1) { break }
		}
		if ($k -lt $maxUp) { Adb shell input swipe $x $from $x $to 1500 | Out-Null; Start-Sleep -Milliseconds 900; $swipes++ }
	}
	# back to the end of the page, where the steps stood
	for ($k = 0; $k -lt $swipes + 2; $k++) { Swipe-Page 'down' }
	return @($hits)
}

function Screen-Texts {
	$seen = @()
	foreach ($n in (Ui-Nodes)) {
		if (-not $n.text -and -not $n.desc) { continue }
		$v = $n.text; if (-not $v) { $v = "[$($n.desc)]" }
		if ($seen -notcontains $v) { $seen += $v }
	}
	if ($seen.Count -eq 0 -and $script:dumpError) { return "(no screen dump: $($script:dumpError))" }
	if ($seen.Count -eq 0 -and $script:dumpTextless) { return '(the dump holds the WebView but none of its texts, also after ~15 s of asking - its accessibility tree is not built)' }
	if ($seen.Count -eq 0) { return '(the dump holds no text)' }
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
				if (-not $recs.ContainsKey($cur)) { $recs[$cur] = [pscustomobject]@{ id = $cur; title = ''; text = ''; t = [long]0 } }
			} else { $cur = $null }
			continue
		}
		if (-not $cur) { continue }
		# When it was (re)posted - a notice of the same kind replaces the old one
		# under the same id, so its time tells a fresh notice from a stale one.
		if ($line -match '(?:mUpdateTimeMs|postTime|mCreationTimeMs)=(\d{12,})') { $tv = [long]$Matches[1]; if ($tv -gt $recs[$cur].t) { $recs[$cur].t = $tv } }
		if ($line -match 'android\.title=\S+ \((.*)\)\s*$' -and -not $recs[$cur].title) { $recs[$cur].title = $Matches[1] }
		elseif ($line -match 'android\.text=\S+ \((.*)\)\s*$' -and -not $recs[$cur].text) { $recs[$cur].text = $Matches[1] }
	}
	return @($recs.Values)
}
function Msg-Notices { return @(Shade | Where-Object { $MSG_IDS -contains $_.id }) }

# Fresh = posted after the last `mark` (set by `mark`, `logcat-start` and
# `clear-shade`). A device whose own test loop leaves its notices standing
# (the Galaxy as role Kind: 'Neue Nachricht' 22:35, 'Neue Datei' 23:27) made
# `expect-some` pass at once (3495bb). Without a time in the dump, a notice
# counts as fresh when it differs from what stood at the mark.
$script:markOf = @{}
$script:markSeen = @{}
function Device-Ms { $sec = (Adb shell date +%s).Trim(); if ($sec -match '^\d+$') { return [long]$sec * 1000 } return [long]0 }
function Set-Mark {
	$script:markOf[$script:dev] = (Device-Ms) - 1000
	$script:markSeen[$script:dev] = @(Msg-Notices | ForEach-Object { "$($_.id)|$($_.title)|$($_.text)|$($_.t)" })
}
function Fresh-Notices {
	$all = Msg-Notices
	if (-not $script:markOf.ContainsKey($script:dev)) { return $all }
	$mk = $script:markOf[$script:dev]; $seen = $script:markSeen[$script:dev]
	return @($all | Where-Object { if ($_.t -gt 0) { $_.t -ge $mk } else { $seen -notcontains "$($_.id)|$($_.title)|$($_.text)|$($_.t)" } })
}
# `expect-some 120 Neue Datei|New file`: only notices whose title or text
# holds one of the forms count - a device's own test loop and its partners
# post 'Neue Nachricht' and 'Neuer Termin' in between (3522ae).
# Callers wrap the answer in @(): one notice alone comes back bare and has no Count in PowerShell 5.1,
# so expect-none and expect-gone passed with exactly one notice standing (6830). Name-Hits the same.
function Label-Notices($list, [string]$label) {
	# No notice at all arrives here as one $null: it must not count as a notice.
	$list = @($list | Where-Object { $_ })
	if (-not $label) { return @($list) }
	$forms = Label-Forms $label
	return @($list | Where-Object { $nt = $_; @($forms | Where-Object { "$($nt.title)" -like "*$_*" -or "$($nt.text)" -like "*$_*" }).Count -gt 0 })
}
# `<s> [label]` of expect-some/-none/-gone.
function Secs-Label([string]$rest) {
	if ($rest -notmatch '^(\d+)(\s+(.+))?$') { Fail "wants: <seconds> [label]" }
	return @([int]$Matches[1], "$($Matches[3])".Trim())
}
function Show-Notices($list) {
	if ($list.Count -eq 0) { return '(none)' }
	return (($list | ForEach-Object {
		$at = ''; if ($_.t -gt 0) { $at = ' posted ' + [DateTimeOffset]::FromUnixTimeMilliseconds($_.t).ToLocalTime().ToString('HH:mm:ss') }
		"id=$($_.id) '$($_.title)' $($_.text)$at"
	}) -join '; ')
}

# What `net off` / `grant location` changed, per device - put back by Restore-All.
$script:netBack = @{}
$script:locationBack = @{}
# 3526ag: test location providers set by `fake-location` (serial -> providers).
$script:fakeLocOf = @{}
# 3522r: running recordings (serial -> name) and seeded files (serial -> paths).
$script:recOf = @{}
$script:seedsOf = @{}
# 3637: test loops this run paused (serial -> package) - resumed by Restore-All.
$script:pausedLoops = @{}
# 5666: the seat test app (eu.aregoland.app*.test) in front when a run first
# chose the device - its test loop is the role's scenario loop. A run that left
# another app in front (the store check opens the store app) left the role
# silent with its loop alive in the background; Restore-All brings it back.
$script:frontAtStart = @{}

# Stop a device's recording and fetch it. Android finalises the file on SIGINT
# (kill -2); a recording that already hit its 180 s is fetched as it is.
function Record-Stop([string]$serial) {
	$name = $script:recOf[$serial]
	if (-not $name) { return }
	$script:recOf.Remove($serial)
	$remote = "/sdcard/kz-rec-$name.mp4"
	& $adb -s $serial shell 'p=$(pidof screenrecord); [ -n "$p" ] && kill -2 $p' 2>&1 | Out-Null
	for ($i = 0; $i -lt 20; $i++) {
		if (-not ((& $adb -s $serial shell pidof screenrecord 2>$null | Out-String).Trim())) { break }
		Start-Sleep -Milliseconds 500
	}
	Start-Sleep -Seconds 1
	$f = Join-Path $env:KZ_RESULT "$name-$serial.mp4"
	& $adb -s $serial pull $remote $f 2>&1 | Out-Null
	& $adb -s $serial shell rm -f $remote 2>&1 | Out-Null
	if (Test-Path $f) { Say ("  recording $name-$serial.mp4 ({0:N1} MB)" -f ((Get-Item $f).Length / 1MB)) }
	else { Say "  recording $name on ${serial}: no file came back" }
}

function Media-Scan([string]$serial, [string]$remote) {
	& $adb -s $serial shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$remote" 2>&1 | Out-Null
	& $adb -s $serial shell content call --uri content://media --method scan_volume --arg external_primary 2>&1 | Out-Null
}

function Seed-Push([string]$local, [string]$fileName) {
	$remote = "/sdcard/Download/$fileName"
	$out = & $adb -s $script:dev push $local $remote 2>&1 | Out-String
	Remove-Item -Path $local -ErrorAction SilentlyContinue
	if ($out -notmatch 'pushed|file pushed|\d+ files? pushed') { Fail "could not put $fileName on $($script:dev): $($out.Trim())" }
	Adb shell touch $remote | Out-Null
	Media-Scan $script:dev $remote
	if (-not $script:seedsOf.ContainsKey($script:dev)) { $script:seedsOf[$script:dev] = @() }
	$script:seedsOf[$script:dev] += $remote
}

# A JPEG of random pixels: it does not compress, so its size is what was asked
# (a photo of a white wall would shrink to a few hundred KB).
function New-NoiseJpeg([string]$path, [double]$mb) {
	Add-Type -AssemblyName System.Drawing
	$perPixel = 2.4
	for ($round = 0; $round -lt 3; $round++) {
		$px = $mb * 1MB / $perPixel
		$w = [int][Math]::Sqrt($px * 4 / 3); $h = [int]($w * 3 / 4)
		$bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
		$rect = New-Object System.Drawing.Rectangle 0, 0, $w, $h
		$data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, $bmp.PixelFormat)
		$bytes = New-Object byte[] ($data.Stride * $h)
		(New-Object System.Random).NextBytes($bytes)
		[System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $data.Scan0, $bytes.Length)
		$bmp.UnlockBits($data)
		$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
		$ep = New-Object System.Drawing.Imaging.EncoderParameters 1
		$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]92)
		$bmp.Save($path, $codec, $ep)
		$bmp.Dispose()
		$got = (Get-Item $path).Length
		if ($got -ge $mb * 1MB * 0.9) { break }
		$perPixel = $perPixel * $got / ($mb * 1MB)
	}
}

# A one-page PDF with a line of text, offsets counted so a reader opens it.
function New-TinyPdf([string]$path, [string]$line) {
	$objs = @(
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		$null,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	)
	$stream = "BT /F1 24 Tf 72 760 Td ($line) Tj ET"
	$objs[3] = "<< /Length $($stream.Length) >>`nstream`n$stream`nendstream"
	$sb = New-Object System.Text.StringBuilder
	[void]$sb.Append("%PDF-1.4`n")
	$offsets = @()
	for ($i = 0; $i -lt $objs.Count; $i++) {
		$offsets += $sb.Length
		[void]$sb.Append("$($i + 1) 0 obj`n$($objs[$i])`nendobj`n")
	}
	$xref = $sb.Length
	[void]$sb.Append("xref`n0 $($objs.Count + 1)`n0000000000 65535 f `n")
	foreach ($o in $offsets) { [void]$sb.Append(('{0:D10} 00000 n `n' -f $o)) }
	[void]$sb.Append("trailer`n<< /Size $($objs.Count + 1) /Root 1 0 R >>`nstartxref`n$xref`n%%EOF`n")
	[System.IO.File]::WriteAllText($path, $sb.ToString(), [System.Text.Encoding]::ASCII)
}

# The system picker in front? (DocumentsUI on every Android, the photo picker of
# the media provider from Android 13.)
function Picker-Front {
	$w = Adb shell dumpsys window
	return ($w -match 'mCurrentFocus=Window\{\S+ \S+ (com\.(google\.)?android\.(documentsui|providers\.media\S*|photopicker\S*)|com\.android\.providers\.downloads\.ui)/')
}

# 3501w: pull the notification shade down and SEE it open. `cmd statusbar
# expand-notifications` alone left the Galaxy (One UI, PIN, 3-button
# navigation) on its launcher right after `unlock` - the notice step then
# searched the launcher's tree. Not open after the command: a swipe down from
# the top edge, as a finger does it, up to two times. $false = still closed.
# 3501ae: the window focus alone said "open" on the Galaxy while the dump
# right after was the launcher (gesture rounds 15.11, 07:10/07:11) - the shade
# had closed again, or never stood. Open = the focus says so AND the dump is
# the shade's tree (systemui, no launcher in it).
function Dump-Is-Shade {
	$r = "$($script:lastRaw)"
	return (($r -match 'package="com\.android\.systemui"') -and ($r -notmatch 'package="[^"]*launcher[^"]*"'))
}
function Shade-Open {
	if (-not ((Adb shell dumpsys window) -match 'mCurrentFocus=\S*\s*\S*\s*NotificationShade')) { return $false }
	[void](Ui-Nodes)
	return (Dump-Is-Shade)
}
function Open-Shade {
	Adb shell cmd statusbar expand-notifications | Out-Null
	Start-Sleep -Seconds 2
	if (Shade-Open) { return $true }
	$size = Screen-Size
	$x = [int]($size[0] / 2)
	for ($i = 1; $i -le 2; $i++) {
		Adb shell input swipe $x 1 $x ([int]($size[1] * 0.7)) 400 | Out-Null
		Start-Sleep -Seconds 2
		if (Shade-Open) { Say "  the shade opened by a swipe from the top edge ($i)"; return $true }
	}
	return $false
}

# 3501w: what `edge-back` switched to gesture navigation, per device (serial ->
# the old navigation_mode) - put back by Restore-All.
$script:navBack = @{}

function Net-On([string]$serial) {
	$was = $script:netBack[$serial]
	if (-not $was) { return }
	if ($was.wifi) { & $adb -s $serial shell svc wifi enable 2>&1 | Out-Null }
	if ($was.data) { & $adb -s $serial shell svc data enable 2>&1 | Out-Null }
	$script:netBack.Remove($serial)
	Say "  network back on $serial (wifi=$($was.wifi), data=$($was.data))"
}

# Open the Testlauf screen and press "Weiter" until its "Anhalten" shows
# again (the loop runs). Test-mode texts exist in German only. Never Fail:
# it runs inside Fail's own clean-up. Never BACK either: on a screen whose
# dump is (still) empty that walked out of the app, and a relaunch of an app
# already in front reloads its page - both left the Galaxy paused (3637j).
# Each round says what it saw, so a red run shows where it stood.
function Loop-Resume([string]$serial, [string]$package) {
	$script:dev = $serial; $script:pkg = $package
	Say "  resuming the test loop on $serial ($package)"
	for ($i = 1; $i -le 10; $i++) {
		$front = Front-Pkg
		if ($front -ne $package) {
			Say "    [$i] $(if ($front) { $front } else { 'no Aregoland app' }) in front - launching $package"
			Adb shell monkey -p $package -c android.intent.category.LAUNCHER 1 | Out-Null
			Start-Sleep -Seconds 10
			continue
		}
		if (Find-Node 'Anhalten' $false $true) {
			Say "  test loop running again on $serial"
			return
		}
		$weiter = $null
		if (Find-Node 'Angehalten' $false) { $weiter = Find-Node 'Weiter' $false $true }
		$open = if (-not $weiter) { Find-Node 'Testlauf ansehen' $false $true } else { $null }
		if ($weiter) {
			Say "    [$i] paused - Weiter at $($weiter.x),$($weiter.y)"
			Adb shell input tap $weiter.x $weiter.y | Out-Null
			Start-Sleep -Seconds 5
		} elseif ($open) {
			Say "    [$i] Testlauf ansehen at $($open.x),$($open.y)"
			Adb shell input tap $open.x $open.y | Out-Null
			Start-Sleep -Seconds 6
		} else {
			$texts = Screen-Texts
			if ($texts.Length -gt 300) { $texts = $texts.Substring(0, 300) + ' ...' }
			Say "    [$i] neither Weiter nor Testlauf ansehen - waiting: $texts"
			Start-Sleep -Seconds 5
		}
	}
	Say "  test loop on $serial could NOT be resumed - Testlauf -> Weiter by hand"
	Shot 'resume-failed'
}

# 5666: put the seat test app back in front when the run left another app
# there. Never Fail (it runs inside Fail's own clean-up); an app already in
# front is not launched again (that would reload its page, 3637j).
function Front-Back([string]$serial, [string]$package) {
	if (-not $package) { return }
	$script:dev = $serial; $script:pkg = $package
	for ($i = 1; $i -le 4; $i++) {
		$front = Front-Pkg
		if ($front -eq $package) {
			if ($i -gt 1) { Say "  $package in front again on $serial" }
			return
		}
		if ($i -eq 4) { break }
		Say "  $package was in front on $serial at the start, now $(if ($front) { $front } else { 'no Aregoland app' }) - launching $package"
		Adb shell monkey -p $package -c android.intent.category.LAUNCHER 1 | Out-Null
		Start-Sleep -Seconds 6
	}
	Say "  $package could NOT be brought back to the front on $serial - its role stays silent until it is"
	Shot 'front-back-failed'
}

# 3522am: the Arego lines of a device's log since `logcat-start`, into the
# result. Every wake line is said (the sender's 'wakeup gesendet typ=..
# ergebnis=..', the receiver's 'wake kind=.. world=..'), then the last few.
# A run that ends - done or failed - dumps every device it started a log on,
# so a failed expectation still leaves the evidence behind.
$script:logcatOf = @{}
function Logcat-Dump([string]$serial, [string]$name = '') {
	$lc = & $adb -s $serial logcat -d -s 'AregoFcmService:*' 'AregoWakeupNotifier:*' 'AregoShellNative:*' 'AregoPage:*' 'AregoLocation:*' 2>&1 | Out-String
	# 4892w: a named dump keeps its own file - the busy Galaxy's log buffer rotates
	# within minutes, and the end-of-run dump would overwrite the early one.
	$f = Join-Path $env:KZ_RESULT $(if ($name) { "logcat-$name-$serial.txt" } else { "logcat-$serial.txt" })
	Set-Content -Path $f -Value $lc -Encoding UTF8
	$lines = @($lc -split "`r?`n" | Where-Object { $_ -match 'Arego' })
	Say "  logcat ${serial}: $($lines.Count) lines (logcat-$serial.txt)"
	foreach ($l in ($lines | Where-Object { $_ -match '(?i)wake' } | Select-Object -Last 20)) { Say "    $l" }
	foreach ($l in ($lines | Select-Object -Last 8)) { Say "    $l" }
}

# 3892v: the app page through the WebView's DevTools socket - what holds the
# heap when the WebView dies of a V8 OOM. One connection per run.
$script:cdp = $null
$script:cdpDev = $null
$script:cdpId = 0
function Cdp-Send([string]$method, $params) {
	$script:cdpId++
	$id = $script:cdpId
	$msg = @{ id = $id; method = $method; params = $(if ($params) { $params } else { @{} }) } | ConvertTo-Json -Depth 8 -Compress
	$bytes = [Text.Encoding]::UTF8.GetBytes($msg)
	[void]$script:cdp.SendAsync([ArraySegment[byte]]::new($bytes), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
	$buf = New-Object byte[] 1048576
	$until = (Get-Date).AddSeconds(120)
	while ((Get-Date) -lt $until) {
		$ms = New-Object IO.MemoryStream
		do {
			$r = $script:cdp.ReceiveAsync([ArraySegment[byte]]::new($buf), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
			$ms.Write($buf, 0, $r.Count)
		} while (-not $r.EndOfMessage)
		$text = [Text.Encoding]::UTF8.GetString($ms.ToArray())
		$o = $text | ConvertFrom-Json
		if ($o.id -eq $id) {
			if ($o.error) { Fail "devtools $method : $($o.error.message)" }
			return $o.result
		}
	}
	Fail "devtools $method : no answer within 120 s"
}
# 6479: the WebView's DevTools socket on a laptop port adb picks itself
# (tcp:0, the port is printed). A fixed port (9223) was held by a browser
# role's loopback debug port: the forward failed silently and page-eval /
# heap-* / cpu-profile read a WINDOWS browser page. The page's own user agent
# must name Android, or the step fails by name.
$script:fwdOf = @{}
function Devtools-Forward([string]$procId, [string]$what) {
	$out = (Adb forward tcp:0 "localabstract:webview_devtools_remote_$procId").Trim()
	if ($out -notmatch '^\d+$') { Fail "${what}: no devtools forward for process $procId ($out) - not a debuggable build?" }
	$port = [int]$out
	$script:fwdOf["$($script:dev) $port"] = @($script:dev, $port)
	$ver = $null
	try { $ver = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 20 } catch { Fail "${what}: devtools port $port answers no /json/version ($($_.Exception.Message))" }
	$ua = [string]$ver.'User-Agent'
	if ($ua -notmatch 'Android') { Fail "${what}: devtools port $port is not the phone's WebView (user agent: $ua)" }
	return $port
}
function Devtools-Unforward([string]$serial, [int]$port) {
	& $adb -s $serial forward --remove "tcp:$port" 2>&1 | Out-Null
	$script:fwdOf.Remove("$serial $port")
}
function Cdp-Connect {
	$appPid = (Adb shell pidof $script:pkg).Trim()
	if (-not $appPid) { Fail "$($script:pkg) does not run - no page to attach to" }
	$sock = @((Adb shell cat /proc/net/unix) -split "`r?`n" | ForEach-Object { if ($_ -match '@(webview_devtools_remote_\d+)') { $Matches[1] } } | Select-Object -Unique)
	$mine = @($sock | Where-Object { $_ -eq "webview_devtools_remote_$appPid" })
	if ($mine.Count -eq 0) { Fail "no webview_devtools_remote_$appPid socket (is it a debuggable build? sockets: $($sock -join ', '))" }
	$port = Devtools-Forward $appPid 'devtools attach'
	$pages = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json" -TimeoutSec 20
	$page = @($pages | Where-Object { $_.type -eq 'page' -and $_.webSocketDebuggerUrl } | Select-Object -First 1)
	if ($page.Count -eq 0) { Fail 'the DevTools socket names no page' }
	$script:cdp = New-Object Net.WebSockets.ClientWebSocket
	$script:cdp.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(20)
	[void]$script:cdp.ConnectAsync([Uri]$page[0].webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
	$script:cdpDev = $script:dev
	Say "  attached to $($page[0].url) (pid $appPid, $($script:dev), laptop port $port)"
}
# 6479: an attach belongs to the device it was made on - after `on <other>`
# the next page step attaches anew instead of reading the old device.
function Cdp-Ready {
	if ($script:cdp -and $script:cdpDev -ne $script:dev) {
		try { $script:cdp.Dispose() } catch { }
		$script:cdp = $null
	}
	if (-not $script:cdp) { Cdp-Connect }
}
function Heap-Report([string]$name) {
	$u = Cdp-Send 'Runtime.getHeapUsage' $null
	$p = Cdp-Send 'HeapProfiler.getSamplingProfile' $null
	$agg = @{}
	$stack = New-Object System.Collections.Stack
	$stack.Push($p.profile.head)
	while ($stack.Count -gt 0) {
		$n = $stack.Pop()
		$cf = $n.callFrame
		$file = ($cf.url -split '/')[-1]
		$key = "$(if ($cf.functionName) { $cf.functionName } else { '(anonymous)' }) $file`:$($cf.lineNumber + 1)"
		if ($n.selfSize -gt 0) { $agg[$key] = [double]($agg[$key]) + $n.selfSize }
		foreach ($c in @($n.children)) { if ($c) { $stack.Push($c) } }
	}
	$top = $agg.GetEnumerator() | Sort-Object Value -Descending
	$f = Join-Path $env:KZ_RESULT "heap-$name-$($script:dev).txt"
	Set-Content -Path $f -Value (($top | ForEach-Object { "{0,12:N0}  {1}" -f $_.Value, $_.Key }) -join "`n") -Encoding UTF8
	Say ("  heap {0:N0} MB used of {1:N0} MB (heap-{2}-{3}.txt); live sampled allocations by function:" -f ($u.usedSize / 1MB), ($u.totalSize / 1MB), $name, $script:dev)
	foreach ($e in ($top | Select-Object -First 25)) { Say ("    {0,8:N1} MB  {1}" -f ($e.Value / 1MB), $e.Key) }
}

# 3892v: the whole log, for "why did the app leave the screen" - the app's own
# tags do not say it when the system or the WebView ended it.
$script:fullLogOf = @{}
function Logcat-Full([string]$serial, [string]$name) {
	$lc = & $adb -s $serial logcat -d -b main,system,crash,events 2>&1 | Out-String
	$f = Join-Path $env:KZ_RESULT "logcatfull-$name-$serial.txt"
	Set-Content -Path $f -Value $lc -Encoding UTF8
	$pkgRe = [regex]::Escape($script:pkg)
	$why = @($lc -split "`r?`n" | Where-Object {
		$_ -match '(?i)FATAL EXCEPTION|AndroidRuntime|lowmemorykiller|lmkd|am_kill|am_proc_died|am_crash|am_anr|am_low_memory|has died|Killing \d+|renderer.*(gone|crash|kill)|RenderProcessGone|chromium.*(OOM|out of memory)|Out of memory|wm_on_(paused|stop)_called|wm_pause_activity|input_focus|onTrimMemory|am_on_top_resumed_lost|wm_set_resumed_activity'
	} | Where-Object { $_ -match $pkgRe -or $_ -match '(?i)lowmemorykiller|lmkd|am_low_memory|input_focus|wm_set_resumed_activity|launcher' })
	Say "  whole log ${serial}: $(@($lc -split "`r?`n").Count) lines (logcatfull-$name-$serial.txt); $($why.Count) about the app leaving"
	foreach ($l in ($why | Select-Object -Last 40)) { Say "    $($l.Trim())" }
}

function Restore-All {
	foreach ($k in @($script:fwdOf.Keys)) { Devtools-Unforward $script:fwdOf[$k][0] $script:fwdOf[$k][1] }
	foreach ($serial in @($script:fullLogOf.Keys)) { Logcat-Full $serial 'end' }
	$script:fullLogOf = @{}
	foreach ($serial in @($script:logcatOf.Keys)) { Logcat-Dump $serial }
	$script:logcatOf = @{}
	foreach ($serial in @($script:recOf.Keys)) { Record-Stop $serial }
	foreach ($serial in @($script:fakeLocOf.Keys)) {
		& $adb -s $serial shell 'f=/data/local/tmp/kz-fakeloc.pid; [ -f $f ] && kill $(cat $f); rm -f $f' 2>&1 | Out-Null
		foreach ($prov in $script:fakeLocOf[$serial]) { & $adb -s $serial shell cmd location providers remove-test-provider $prov 2>&1 | Out-Null }
		& $adb -s $serial shell appops set com.android.shell android:mock_location default 2>&1 | Out-Null
		Say "  test location providers taken off $serial"
	}
	$script:fakeLocOf = @{}
	foreach ($serial in @($script:pausedLoops.Keys)) { Loop-Resume $serial $script:pausedLoops[$serial] }
	$script:pausedLoops = @{}
	foreach ($serial in @($script:frontAtStart.Keys)) { Front-Back $serial $script:frontAtStart[$serial] }
	$script:frontAtStart = @{}
	foreach ($serial in @($script:seedsOf.Keys)) {
		foreach ($r in $script:seedsOf[$serial]) {
			& $adb -s $serial shell rm -f $r 2>&1 | Out-Null
			Media-Scan $serial $r
		}
		Say "  seeded files taken off $serial ($($script:seedsOf[$serial].Count))"
	}
	$script:seedsOf = @{}
	foreach ($serial in @($script:netBack.Keys)) { Net-On $serial }
	foreach ($serial in @($script:navBack.Keys)) {
		& $adb -s $serial shell settings put secure navigation_mode $script:navBack[$serial] 2>&1 | Out-Null
		Say "  navigation back to navigation_mode=$($script:navBack[$serial]) on $serial"
	}
	$script:navBack = @{}
	foreach ($serial in @($script:locationBack.Keys)) {
		& $adb -s $serial shell cmd location set-location-enabled false 2>&1 | Out-Null
		Say "  location back off on $serial"
	}
	$script:locationBack = @{}
}

function Fail([string]$why) {
	Say "FAILED: $why"
	if ($script:dev) {
		Say "  on screen ($($script:dev)): $(Screen-Texts)"
		Shot 'failed'
	}
	Restore-All
	exit 1
}

function Need-Dev { if (-not $script:dev) { Fail 'no device chosen yet (step `on <serial>` first)' } }

# 3522bm: a slow emulator shows Android's '<app> isn't responding' (ANR) after a
# cold start; every step then waited on that dialog until it failed. Before
# each step and inside `reach`/`wait`: the dialog in front -> 'Wait' / 'Warten'.
# One `dumpsys window` (the focused window's title) - cheap enough per step.
function Pass-Anr {
	if (-not $script:dev) { return $false }
	$w = Adb shell dumpsys window
	if ($w -notmatch 'mCurrentFocus=Window\{[^}]*(Application Not Responding|Anwendung reagiert nicht|isn.t responding|reagiert nicht)') { return $false }
	$btn = Find-Node 'Warten|Wait' $false $true
	if (-not $btn) { return $false }
	Adb shell input tap $btn.x $btn.y | Out-Null
	Say "  Android's 'not responding' dialog stood - tapped '$($btn.text)'" | Write-Host
	Start-Sleep -Seconds 3
	return $true
}

$attached = @(& $adb devices | Select-Object -Skip 1 | ForEach-Object { $p = $_ -split "`t"; if ($p.Count -eq 2 -and $p[1] -eq 'device') { $p[0] } })
Say "steps $($args[0]), nonce $($vars['n']), devices: $($attached -join ', ')"

$nr = 0
foreach ($rawLine in (Get-Content -Path $file -Encoding UTF8)) {
	$nr++
	$line = $rawLine.Trim()
	if (-not $line -or $line.StartsWith('#')) { continue }
	foreach ($k in $vars.Keys) { $line = $line.Replace("{$k}", $vars[$k]) }
	if ($line -match '\{[a-z][a-z0-9]*\}') { Fail "line ${nr}: $line - no value for $($Matches[0]) (give it as name=value)" }
	$sp = $line.IndexOf(' ')
	if ($sp -lt 0) { $cmd = $line; $rest = '' } else { $cmd = $line.Substring(0, $sp); $rest = $line.Substring($sp + 1).Trim() }
	if ($rest.Length -ge 2 -and $rest.StartsWith('"') -and $rest.EndsWith('"')) { $rest = $rest.Substring(1, $rest.Length - 2) }
	Say "[$nr] $line"
	if ($cmd -ne 'on' -and $cmd -ne 'pkg') { [void](Pass-Anr) }
	switch ($cmd) {
		'on' {
			if ($attached -notcontains $rest) { Fail "$rest is not attached" }
			$script:dev = $rest
			$script:pkg = Pick-Pkg
			if (-not $script:pkg) { Fail "no Aregoland app on $rest" }
			$front = Front-Pkg
			if ($front -and -not $script:pkgFixed) { $script:pkg = $front }
			if (-not $script:frontAtStart.ContainsKey($rest)) { $script:frontAtStart[$rest] = $(if ($front -match '\.test$') { $front } else { $null }) }
			$all = ((Adb shell pm list packages aregoland) -split "`r?`n" | ForEach-Object { $_ -replace '^package:', '' } | Where-Object { $_ }) -join ', '
			Say "  app $($script:pkg) (installed: $all)"
			$script:pkgOf[$rest] = $script:pkg
		}
		'pkg' { $script:pkgFixed = $rest; if ($script:dev) { $script:pkg = $rest } }
		'launch' { Need-Dev; Pass-Keyguard; Adb shell monkey -p $script:pkg -c android.intent.category.LAUNCHER 1 | Out-Null; Start-Sleep -Seconds 4; Follow-Front }
		'reach' {
			# Back out of whatever screen the app stands on until <text> shows
			# (e.g. a dashboard tile); relaunch when back left the app.
			Need-Dev
			$found = $false
			for ($i = 0; $i -lt 8 -and -not $found; $i++) {
				if ((Front-Pkg) -ne $script:pkg) {
					Pass-Keyguard
					Adb shell monkey -p $script:pkg -c android.intent.category.LAUNCHER 1 | Out-Null
					Start-Sleep -Seconds 4
					Follow-Front
					# 3522bf: a cold start on the emulator takes its time before the page
					# shows its first screen - wait for it, do not press back into it.
					$until = (Get-Date).AddSeconds(30)
					while (-not $found -and (Get-Date) -lt $until) { if (Find-Node $rest $false) { $found = $true } else { [void](Pass-Anr); Start-Sleep -Seconds 2 } }
					if ($found) { break }
				}
				if (Find-Node $rest $false) { $found = $true; break }
				# A screen whose texts the dump does not carry is no reason to go
				# back: that walked out of the app to the launcher (3495af).
				# 3522bf: the 2 GB emulator's WebView takes long after a cold start -
				# up to 60 s for its texts, then the search goes on (no back press).
				if ($script:dumpTextless) {
					$until = (Get-Date).AddSeconds(60)
					while ($script:dumpTextless -and (Get-Date) -lt $until) {
						[void](Pass-Anr)
						Start-Sleep -Seconds 3
						if (Find-Node $rest $false) { $found = $true; break }
					}
					if ($found) { break }
					if ($script:dumpTextless) { Fail "the app is in front, but its WebView gives the dump no text (60 s waited) - nothing to find '$rest' by; pressing back would only leave the app" }
					continue
				}
				if (Pass-Anr) { continue }
				Adb shell input keyevent 4 | Out-Null
				Start-Sleep -Seconds 1
			}
			if (-not $found) { Fail "could not reach a screen with '$rest'" }
		}
		'kill-bg' {
			# 3202cg (P146): the app cleared by Android in the background - its
			# process ended hard, nothing of the page told. `am kill` leaves a
			# recent app running (4937ad); `run-as` reaches the app's own uid and
			# works on a debuggable build (the test app is one).
			Need-Dev
			Adb shell input keyevent 3 | Out-Null
			Start-Sleep -Seconds 2
			$old = (Adb shell pidof $script:pkg).Trim()
			if (-not $old) { Fail "kill-bg: $($script:pkg) has no process to end" }
			$out = (Adb shell run-as $script:pkg kill -9 $old).Trim()
			if ($out) { Fail "kill-bg: run-as $($script:pkg) kill -9 ${old}: $out" }
			Start-Sleep -Seconds 2
			$left = (Adb shell pidof $script:pkg).Trim()
			if ($left -eq $old) { Fail "kill-bg: process $old still runs" }
			$script:killedPid = $old
			Say "  process $old ended (kill -9)$(if ($left) { ", Android started $left at once" })"
		}
		'pid-new' {
			Need-Dev
			if (-not $script:killedPid) { Fail 'pid-new wants a kill-bg or close-cold before it' }
			$now = (Adb shell pidof $script:pkg).Trim()
			if (-not $now) { Fail 'pid-new: the app has no process' }
			if ($now -eq $script:killedPid) { Fail "pid-new: still the old process $now" }
			Say "  new process $now (was $($script:killedPid))"
		}
		'reload-page' {
			# 3202cg (P146): the page reloads inside the running app, as after an
			# update - the process stays. Through the WebView's devtools socket
			# (webview_devtools_remote_<pid>): Page.reload on the app's page.
			Need-Dev
			$procId = (Adb shell pidof $script:pkg).Trim()
			if (-not $procId) { Fail 'reload-page: the app has no process' }
			$port = Devtools-Forward $procId 'reload-page'
			try {
				$pages = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json" -TimeoutSec 10
				$page = @($pages | Where-Object { $_.type -eq 'page' -and $_.webSocketDebuggerUrl }) | Select-Object -First 1
				if (-not $page) { Fail 'reload-page: the WebView shows no page' }
				$ws = New-Object System.Net.WebSockets.ClientWebSocket
				$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait(10000) | Out-Null
				if ($ws.State -ne 'Open') { Fail 'reload-page: devtools socket did not open' }
				$msg = [Text.Encoding]::UTF8.GetBytes('{"id":1,"method":"Page.reload","params":{}}')
				$ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList (,$msg)), 'Text', $true, [Threading.CancellationToken]::None).Wait(10000) | Out-Null
				$buf = New-Object byte[] 4096
				$got = $ws.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList (,$buf)), [Threading.CancellationToken]::None)
				if (-not $got.Wait(10000)) { Fail 'reload-page: no answer to Page.reload' }
				$answer = [Text.Encoding]::UTF8.GetString($buf, 0, $got.Result.Count)
				if ($answer -match '"error"') { Fail "reload-page: $answer" }
				try { $ws.CloseAsync('NormalClosure', '', [Threading.CancellationToken]::None).Wait(3000) | Out-Null } catch { }
				Say "  page reloaded inside process $procId ($($page.url -replace '\?.*$',''))"
			} finally {
				Devtools-Unforward $script:dev $port
			}
			Start-Sleep -Seconds 3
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
		'close-cold' {
			# 4929aj (card 0 P146): `close` as a restart check needs it - the app
			# really ended. On the Galaxy a running service keeps the process after
			# HOME + `am kill` (run 20261124-094737-14468: "process still there"),
			# and the next `launch` only brought the running page back. Here a
			# process that stays is ended with `run-as <pkg> kill -9` (a debuggable
			# build: the test app), and its pid is kept for `pid-new` after `launch`.
			Need-Dev
			Adb shell input keyevent 3 | Out-Null
			Start-Sleep -Seconds 2
			$old = (Adb shell pidof $script:pkg).Trim()
			if (-not $old) { Fail "close-cold: $($script:pkg) has no process" }
			Adb shell am kill $script:pkg | Out-Null
			Start-Sleep -Seconds 1
			$left = (Adb shell pidof $script:pkg).Trim()
			if ($left -eq $old) {
				$out = (Adb shell run-as $script:pkg kill -9 $old).Trim()
				if ($out) { Fail "close-cold: process $old stays after am kill and run-as kill -9 failed: $out" }
				Start-Sleep -Seconds 2
				$left = (Adb shell pidof $script:pkg).Trim()
				if ($left -eq $old) { Fail "close-cold: process $old still runs" }
				Say "  process $old kept by a service - ended with kill -9$(if ($left) { ", Android started $left at once" })"
			} else { Say "  process $old gone$(if ($left) { ", Android started $left at once" })" }
			$script:killedPid = $old
		}
		'lock' {
			# A phone with a PIN would stay behind its keypad: no job knows the
			# PIN, and the run (and the device's own test loop) ended there
			# (3495as, the Galaxy). On such a device the screen stays on unless
			# `lockpin=yes` is given - with the app swiped away a notice behaves
			# the same, only the lock screen itself is not shown.
			Need-Dev
			if ((Has-Pin) -and $vars['lockpin'] -ne 'yes') {
				Say '  skipped: this device has a PIN - `unlock` could not come back past it (give lockpin=yes to lock anyway)'
				break
			}
			# 3202dk: a PIN phone is locked only when `unlock` can come back - its
			# PIN file is there. Without it the phone stood locked for days and its
			# test loop with it (P104, 12.12).
			if ((Has-Pin) -and -not (Test-Path "C:\kz\pin-$($script:dev).txt")) {
				Fail "not locked: $($script:dev) has a PIN and C:\kz\pin-$($script:dev).txt is missing - nothing could unlock it again"
			}
			if ((Adb shell dumpsys power) -match 'mWakefulness=Awake') { Adb shell input keyevent 26 | Out-Null }
			Start-Sleep -Seconds 1
		}
		'unlock' { Need-Dev; Pass-Keyguard }
		{ $_ -eq 'tap' -or $_ -eq 'tap~' -or $_ -eq 'tap?' -or $_ -eq 'tap~?' } {
			Need-Dev
			$contains = ($cmd -eq 'tap~' -or $cmd -eq 'tap~?')
			$optional = ($cmd -eq 'tap?' -or $cmd -eq 'tap~?')
			$node = $null
			$size = Screen-Size
			# First where it stands, then 3 swipes down, then up again past the
			# start (a screen may be scrolled down already).
			$moves = $SEARCH_MOVES
			for ($s = 0; $s -le $moves.Count -and -not $node; $s++) {
				$until = (Get-Date).AddSeconds($(if ($optional) { 6 } elseif ($s -eq 0) { 20 } else { 2 }))
				while (-not $node -and (Get-Date) -lt $until) { $node = Find-Node $rest $contains $true; if (-not $node) { Start-Sleep -Milliseconds 800 } }
				if (-not $node -and $s -lt $moves.Count -and -not ($optional -and -not (Find-Node $rest $contains))) {
					$x = [int]($size[0] / 2)
					$hi = [int]($size[1] * 0.42); $lo = [int]($size[1] * 0.85)
					if ($moves[$s] -eq 'down') { Adb shell input swipe $x $lo $x $hi 300 | Out-Null } else { Adb shell input swipe $x $hi $x $lo 300 | Out-Null }
					Start-Sleep -Milliseconds 700
				} elseif (-not $node) { break }
			}
			# `break` here ends the switch clause, not the loop over the lines.
			if (-not $node -and $optional) { Say "  not there - skipped"; break }
			if (-not $node) { Fail "no '$rest' on the screen" }
			# Into the safe band first: the app draws under the navigation bar,
			# so a node half below the screen's edge has its centre ON the bar -
			# the tap went HOME and the app was gone (3495ab, the consent line
			# and its "Weiter" on a fresh start). Scroll it towards the middle;
			# what cannot scroll is tapped in its visible part above the bar.
			$safeBottom = Safe-Bottom
			for ($k = 0; $k -lt 3 -and $node.y -gt $safeBottom; $k++) {
				$d = $node.y - [int]($size[1] / 2)
				$from = [int]($size[1] * 0.7); $to = [Math]::Max([int]($size[1] * 0.15), $from - $d)
				Adb shell input swipe $node.x $from $node.x $to 400 | Out-Null
				Start-Sleep -Milliseconds 800
				$again = Find-Node $rest $contains $true
				if (-not $again) { break }
				$node = $again
			}
			# The top third too: the dump does not clip a node to its scroll
			# area, so a tile half under the sticky header counts as in view and
			# the finger hit the header (3495ao, the dashboard's Circle tile).
			# Brought towards the middle; what does not move (the header's own
			# buttons: Menue, Zurueck) is tapped where it stands.
			# A screen whose sticky header reaches further down (Alltag: banner,
			# title, view row, date row, conflicts - half the height) says so
			# with `safe-top`; a row scrolled under it kept its old place in the
			# dump, and the tap hit the date arrow (3576bd/br). The swipe starts
			# below the header: one that starts on it scrolls nothing.
			$safeTop = [int]($size[1] * $script:safeTopShare)
			for ($k = 0; $k -lt 3 -and $node.y -lt $safeTop; $k++) {
				$mid = [int](($safeTop + (Safe-Bottom)) / 2)
				$d = [Math]::Max([int]($size[1] / 2), $mid) - $node.y
				$from = [Math]::Max([int]($size[1] * 0.45), $safeTop + 40); $to = [Math]::Min([int]($size[1] * 0.85), $from + $d)
				Adb shell input swipe $node.x $from $node.x $to 400 | Out-Null
				Start-Sleep -Milliseconds 900
				$again = Find-Node $rest $contains $true
				if (-not $again) { break }
				$moved = ($again.y -ne $node.y)
				$node = $again
				if (-not $moved) { break }
			}
			if ($node.y -gt $safeBottom) {
				$ny = [Math]::Max($node.top + 6, [Math]::Min($node.bottom - 6, $safeBottom))
				if ($ny -gt $safeBottom) { Fail "'$rest' sits under the navigation bar (y $($node.top)-$($node.bottom), safe up to $safeBottom) and does not scroll up" }
				$node = [pscustomobject]@{ text = $node.text; desc = $node.desc; vis = $true; x = $node.x; y = $ny; top = $node.top; bottom = $node.bottom }
			}
			# The screen must hold still: a badge or a toast that moves the page
			# between the dump and the tap sent the finger onto the next button
			# (3495w, the dashboard tapped "Testlauf ansehen" for "Menschen").
			for ($k = 0; $k -lt 5; $k++) {
				Start-Sleep -Milliseconds 400
				$again = Find-Node $rest $contains $true
				if (-not $again -or ($again.x -eq $node.x -and $again.top -eq $node.top)) { break }
				if ($again.y -le $safeBottom) { $node = $again } else { Start-Sleep -Milliseconds 400 }
			}
			Adb shell input tap $node.x $node.y | Out-Null
			Start-Sleep -Milliseconds 1200
			if ((Label-Forms $rest) -contains 'Anhalten') { $script:pausedLoops[$script:dev] = $script:pkg }
			elseif ((Label-Forms $rest) -contains 'Weiter') { $script:pausedLoops.Remove($script:dev) }
		}
		'tap-start' {
			# tap-start @ <anchor>: the leftmost clickable element in the anchor's
			# row - the chat's "+" beside the voice button, in a bundle that leaves
			# it nameless (3522r, emulator-5556 on the store app).
			Need-Dev
			if ($rest -notmatch '^@\s+(.+)$') { Fail 'tap-start wants: tap-start @ <anchor>' }
			$anchorText = $Matches[1]
			$anchor = Find-Scrolled $anchorText $false
			if (-not $anchor) { Fail "no '$anchorText' on the screen" }
			$row = @(Ui-Nodes | Where-Object { $_.click -and $_.vis -and $_.top -le $anchor.y -and $_.bottom -ge $anchor.y })
			if ($row.Count -eq 0) { Fail "nothing clickable in the row of '$anchorText'" }
			$best = $row | Sort-Object { $_.x } | Select-Object -First 1
			Adb shell input tap $best.x $best.y | Out-Null
			Start-Sleep -Milliseconds 1200
		}
		'leave-testlauf' {
			# 3522bq: leave the test app's Testlauf screen by its header arrow and
			# make sure it is gone. A single `tap-start @ Testlauf` + `gone Testlauf
			# 10` left it standing on the Galaxy right after `bundle dev` (the tap
			# fell in while the screen was still settling). Up to three tries; the
			# screen is there while its own title and its Anhalten/Weiter show.
			Need-Dev
			# 3501aa: the screen's title stands in the header band. After `tap
			# Weiter` the resumed loop may already have moved on (an open chat,
			# run 20261114-075333-23620) - a 'Testlauf' text lower down there is
			# no Testlauf screen, and its row has no arrow to tap.
			# 4929ao: the band alone missed it - above the page the test app shows
			# its "Testumgebung" banner, and on the Galaxy (2340 px) the title
			# stood at y 634, under a 20 % band of 468 (run
			# 20261124-122800-15116: "no Testlauf overlay" with the page on
			# screen). So the title counts where its own row holds the back arrow
			# (a chat's "Testlauf" text has none), in the upper 40 %.
			$band = [int]((Screen-Size)[1] * 0.4)
			$standing = {
				$t = Find-Node 'Testlauf' $false $true
				if (-not $t -or $t.y -gt $band) { return $false }
				if (-not (Find-Node 'Anhalten|Weiter|Angehalten' $false $true)) { return $false }
				$back = @(Ui-Nodes | Where-Object { $_.click -and $_.vis -and $_.top -le $t.y -and $_.bottom -ge $t.y -and "$($_.desc) $($_.text)" -match 'Zur.ck|Back' })
				$back.Count -gt 0
			}
			# 3202cg: `leave-testlauf <s>` - after a cold start the overlay comes only
			# once the run's role check answered, seconds after the page stands:
			# wait up to <s> for it (a warm start brings none - then go on).
			$waitFor = 0
			if ($rest -match '^\d+$') { $waitFor = [int]$rest }
			if ($waitFor -gt 0) {
				$until = (Get-Date).AddSeconds($waitFor)
				while (-not (& $standing) -and (Get-Date) -lt $until) { Start-Sleep -Seconds 2 }
				if (-not (& $standing)) { Say "  no Testlauf overlay within $waitFor s"; break }
			}
			for ($try = 1; $try -le 3 -and (& $standing); $try++) {
				$title = Find-Node 'Testlauf' $false $true
				$row = @(Ui-Nodes | Where-Object { $_.click -and $_.vis -and $_.top -le $title.y -and $_.bottom -ge $title.y })
				$arrow = $row | Where-Object { "$($_.desc) $($_.text)" -match 'Zur.ck|Back' } | Select-Object -First 1
				if (-not $arrow) { $arrow = $row | Sort-Object { $_.x } | Select-Object -First 1 }
				if (-not $arrow) {
					# the loop took the screen away while we looked
					Start-Sleep -Seconds 2
					if (-not (& $standing)) { break }
					Fail "the Testlauf screen shows no way back in its header"
				}
				Adb shell input tap $arrow.x $arrow.y | Out-Null
				Start-Sleep -Milliseconds 2500
				if ($try -gt 1) { Say "  the Testlauf screen still stood - tapped its arrow again ($try)" }
			}
			if (& $standing) { Fail "the Testlauf screen stays after three taps on its arrow" }
			if ($waitFor -gt 0) {
				# it must stay away: the page under it is read next
				Start-Sleep -Seconds 6
				if (& $standing) { Fail "the Testlauf screen came back after it was closed" }
			}
			Say "  the Testlauf screen is closed"
		}
		'tap-end' {
			# tap-end @ <anchor>: the rightmost clickable element in the anchor's
			# row - the header avatar ("Menue") beside a screen title. For a
			# button whose name the dump does not carry (an app bundle older than
			# its aria-label: emulator-5554, 3495ab).
			Need-Dev
			if ($rest -notmatch '^@\s+(.+)$') { Fail 'tap-end wants: tap-end @ <anchor>' }
			$anchorText = $Matches[1]
			$anchor = Find-Scrolled $anchorText $false
			if (-not $anchor) { Fail "no '$anchorText' on the screen" }
			$row = @(Ui-Nodes | Where-Object { $_.click -and $_.vis -and $_.top -le $anchor.y -and $_.bottom -ge $anchor.y })
			if ($row.Count -eq 0) { Fail "nothing clickable in the row of '$anchorText'" }
			$best = $row | Sort-Object { $_.x } -Descending | Select-Object -First 1
			Adb shell input tap $best.x $best.y | Out-Null
			Start-Sleep -Milliseconds 1200
		}
		{ $_ -eq 'tap-field' -or $_ -eq 'tap-field~' } {
			# tap-field <label>: the text input nearest below its label (or under
			# it). A code field draws six boxes and lays a transparent input over
			# them - the boxes carry no text, the input none either, so no word
			# step reached it and `type` went nowhere (3495ai, "Kurzcode").
			# `tap-field~` matches the label by a part; `tap-field *` takes the
			# input field on screen, scrolling until one shows - for a field whose
			# only label is its placeholder (the pasted device code, 3495al).
			Need-Dev
			$size = Screen-Size
			if ($rest -eq '*') {
				$fields = @()
				$moves = @('none') + $SEARCH_MOVES
				foreach ($mv in $moves) {
					if ($mv -ne 'none') {
						$x = [int]($size[0] / 2); $hi = [int]($size[1] * 0.42); $lo = [int]($size[1] * 0.85)
						if ($mv -eq 'down') { Adb shell input swipe $x $lo $x $hi 300 | Out-Null } else { Adb shell input swipe $x $hi $x $lo 300 | Out-Null }
						Start-Sleep -Milliseconds 700
					}
					$sb = Safe-Bottom
					# A field reaching under the line (a chat composer docked at the
					# bottom) counts when its top is above it; it is tapped there.
					$fields = @(Ui-Nodes | Where-Object { $_.edit -and $_.vis -and $_.top -lt ($sb - 20) })
					if ($fields.Count -gt 0) { break }
				}
				if ($fields.Count -eq 0) { Fail 'no input field on the screen (scrolled down and up)' }
				$best = $fields | Sort-Object { $_.top } | Select-Object -First 1
				if ($best.y -gt ($sb - 10)) { $best = [pscustomobject]@{ x = $best.x; y = [int](($best.top + [Math]::Min($best.bottom, $sb)) / 2) } }
			} else {
				$anchor = Find-Scrolled $rest ($cmd -eq 'tap-field~')
				if (-not $anchor) { Fail "no '$rest' on the screen" }
				$fields = @(Ui-Nodes | Where-Object { $_.edit -and $_.vis })
				if ($fields.Count -eq 0) { Fail "no input field on the screen" }
				$below = @($fields | Where-Object { $_.bottom -ge $anchor.top })
				if ($below.Count -eq 0) { $below = $fields }
				$best = $below | Sort-Object { [Math]::Abs($_.top - $anchor.bottom) } | Select-Object -First 1
			}
			Adb shell input tap $best.x $best.y | Out-Null
			Start-Sleep -Milliseconds 1000
		}
		'tap-row' {
			# tap-row <label> @ <anchor>: of several equal buttons (one per row,
			# e.g. "Uebernehmen" beside each test role) the one in the anchor's
			# row - the nearest by height. The anchor matches exactly first, so
			# "Kind" is not "Zweites Kind".
			Need-Dev
			if ($rest -notmatch '^(.+?)\s+@\s+(.+)$') { Fail 'tap-row wants: tap-row <label> @ <anchor>' }
			$label = $Matches[1]; $anchorText = $Matches[2]
			$anchor = Find-Scrolled $anchorText $false
			if (-not $anchor) { Fail "no '$anchorText' on the screen" }
			$hits = @(Find-AllNodes $label $false | Where-Object { $_.vis })
			if ($hits.Count -eq 0) { Fail "no '$label' on the screen" }
			$best = $hits | Sort-Object { [Math]::Abs($_.y - $anchor.y) } | Select-Object -First 1
			if ([Math]::Abs($best.y - $anchor.y) -gt 250) { Fail "no '$label' in the row of '$anchorText' (nearest $([Math]::Abs($best.y - $anchor.y)) px away)" }
			Adb shell input tap $best.x $best.y | Out-Null
			Start-Sleep -Milliseconds 1200
		}
		'world' {
			# world test|live: the app in front stands in that world - the
			# dashboard of the test world carries the banner "Testumgebung".
			# Both sides of a pairing must be in one world (3495ab).
			Need-Dev
			$isTest = [bool](Find-Node 'Testumgebung' $true)
			$is = if ($isTest) { 'test' } else { 'live' }
			Say "  world: $is"
			if ($rest -and $rest -ne $is) { Fail "$($script:dev) is in the $is world, the step file wants $rest" }
		}
		'tap!' {
			# tap! <text>: where it stands - no scrolling, no centring. For a row
			# in a bottom sheet or picker: a centring swipe there drags the sheet
			# itself, and the pick was lost (3495ay, "Neue Gruppe" - the contact
			# stayed unpicked). Only the navigation bar is still kept clear.
			Need-Dev
			$node = $null
			$until = (Get-Date).AddSeconds(20)
			while (-not $node -and (Get-Date) -lt $until) { $node = Find-Node $rest $false $true; if (-not $node) { $node = Find-Node $rest $true $true }; if (-not $node) { Start-Sleep -Milliseconds 800 } }
			if (-not $node) { Fail "no '$rest' in view (tap! does not scroll)" }
			$sb = Safe-Bottom
			$ty = $node.y
			if ($ty -gt $sb) { $ty = [Math]::Max($node.top + 6, $sb - 10) }
			if ($ty -gt $sb) { Fail "'$rest' sits under the navigation bar - tap! does not scroll; use tap" }
			Adb shell input tap $node.x $ty | Out-Null
			Start-Sleep -Milliseconds 1200
		}
		'require' {
			# require <name> <value>: stop unless {name} was given as exactly that
			# (a guard for a destructive step file: wipe=yes).
			if ($rest -notmatch '^([a-z0-9]+)\s+(\S+)$') { Fail 'require wants: require <name> <value>' }
			if ($vars[$Matches[1]] -ne $Matches[2]) { Fail "this step file needs $($Matches[1])=$($Matches[2]) on the command line" }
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
				if (Pass-Anr) { continue }
				Start-Sleep -Seconds 1
			}
			if (-not $ok) { Fail "'$rest' $(if ($cmd -eq 'wait') { 'did not appear' } else { 'stayed' }) within $secs s" }
		}
		'tap-last' {
			# The LAST node with the label - a screen whose title repeats its
			# button (`Kontakt hinzufuegen` as title and as button). Only what is
			# in view counts; otherwise the page is scrolled like for `tap`.
			Need-Dev
			$hits = @()
			$until = (Get-Date).AddSeconds(20)
			while ($hits.Count -eq 0 -and (Get-Date) -lt $until) { $hits = @(Find-AllNodes $rest $false | Where-Object { $_.vis }); if ($hits.Count -eq 0) { Start-Sleep -Milliseconds 800 } }
			foreach ($mv in $SEARCH_MOVES) {
				if ($hits.Count -gt 0) { break }
				Swipe-Page $mv
				$hits = @(Find-AllNodes $rest $false | Where-Object { $_.vis })
			}
			if ($hits.Count -eq 0) { Fail "no '$rest' on the screen (scrolled down and up)" }
			$node = $hits[$hits.Count - 1]
			Adb shell input tap $node.x $node.y | Out-Null
			Start-Sleep -Milliseconds 1200
		}

		'read' {
			# read <regex> into <name>: the first screen text matching <regex>
			# (its group 1 if it has one), spaces taken out, becomes {name}
			# for the following lines - on any device.
			Need-Dev
			if ($rest -notmatch '^(.+)\s+into\s+([a-z0-9]+)$') { Fail "read wants: read <pattern> into <name>" }
			$pat = $Matches[1]; $name = $Matches[2]
			$val = $null
			$until = (Get-Date).AddSeconds(30)
			while (-not $val -and (Get-Date) -lt $until) {
				foreach ($n in (Ui-Nodes)) {
					foreach ($v in @($n.text, $n.desc)) {
						if ($v -and $v -match $pat) { if ($Matches.Count -gt 1 -and $Matches[1]) { $val = $Matches[1] } else { $val = $Matches[0] }; break }
					}
					if ($val) { break }
				}
				if (-not $val) { Start-Sleep -Seconds 1 }
			}
			if (-not $val) { Fail "no text matching '$pat' on the screen" }
			$vars[$name] = ($val -replace '\s', '')
			Say "  {$name} = $($vars[$name])"
		}
		'holds' {
			# holds <role name>|none (6326): what the test app in front holds,
			# read from its band "Testumgebung - <role>" (testmode.banner.titleRole).
			# The guard before a wipe: 12.12 the Galaxy's test app was wiped for a
			# new role while it still held kind - a stale note said kind lived on
			# the emulator, and kind was left without a device (rule 148). Fails
			# closed: what it cannot see, it does not take as "none".
			Need-Dev
			$want = $rest.Trim()
			if (-not $want -or $want -match '^\{') { Fail 'holds wants: holds=<the role name its band shows, e.g. Kind>|none on the command line' }
			$roleless = 'Testrolle w?hlen|Dein Konto gibt es nicht mehr|Neues Konto anlegen|Ich habe die Datenschutzerkl?rung'
			$held = $null
			$until = (Get-Date).AddSeconds(20)
			while ((Get-Date) -lt $until) {
				$band = Find-Node 'Testumgebung ? ' $true
				if ($band) {
					$v = @($band.text, $band.desc) | Where-Object { $_ -like '*Testumgebung ? *' } | Select-Object -First 1
					$held = ($v -replace '^.*Testumgebung . ', '').Trim()
					break
				}
				if (Find-Node $roleless $true) { $held = 'none'; break }
				if (Pass-Anr) { continue }
				Start-Sleep -Seconds 1
			}
			if (-not $held) { Shot 'holds'; Fail 'holds: neither a role band nor a role-less screen in 20 s - bring the test app to its start page and run again' }
			Say "  holds: $held"
			if ($held -ne $want) { Shot 'holds'; Fail "the test app holds $held, the command line says holds=$want - free that role and give it a device of its own first (rule 148)" }
		}
		'wipe-app' {
			# DESTROYS the app's data on this device - its account is gone
			# there. Only in a step file meant for it (a device to be linked
			# afresh); never by default.
			Need-Dev
			Say "  pm clear $($script:pkg): $((Adb shell pm clear $script:pkg).Trim())"
			Start-Sleep -Seconds 2
		}
		'type' { Need-Dev; Adb shell input text ($rest -replace ' ', '%s') | Out-Null; Start-Sleep -Milliseconds 600 }
		'back' { Need-Dev; Adb shell input keyevent 4 | Out-Null; Start-Sleep -Seconds 1 }
		'edge-back' {
			# 4673: the back GESTURE - a swipe in from the screen's left edge at
			# mid height, as a thumb does it. Android takes it as back only under
			# gesture navigation (secure navigation_mode 2); with the three
			# buttons the swipe would only scroll the page, so the step stops
			# and says so instead of passing for a back that never happened.
			Need-Dev
			$mode = ((Adb shell settings get secure navigation_mode) | Out-String).Trim()
			# 3501w: three buttons (the Galaxy): switch to gesture navigation for
			# the job and put the old mode back at its end (Restore-All).
			if ($mode -ne '2') {
				if (-not $script:navBack.ContainsKey($script:dev)) { $script:navBack[$script:dev] = $(if ($mode -match '^\d+$') { $mode } else { '0' }) }
				Adb shell settings put secure navigation_mode 2 | Out-Null
				Start-Sleep -Seconds 2
				$mode = ((Adb shell settings get secure navigation_mode) | Out-String).Trim()
				if ($mode -ne '2') { Fail "edge-back: $($script:dev) refused gesture navigation (navigation_mode=$mode) - the edge swipe is no back there; switch it in the device's settings or leave the step out" }
				Say "  gesture navigation on for this job (was navigation_mode=$($script:navBack[$script:dev]))"
			}
			# `edge-back <percent>`: the height of the swipe (default 50). On a list
			# the system missed one swipe in two on the 2 GB emulator and the page
			# took it as a tap on the row under it - another chat opened (4673y);
			# a height with nothing to tap at the left edge keeps such a miss harmless.
			$size = Screen-Size
			$share = 50
			if ($rest -match '^(\d{1,2})$') { $share = [int]$Matches[1] } elseif ($rest) { Fail 'edge-back wants: edge-back [percent of the height]' }
			$y = [int]($size[1] * $share / 100)
			Adb shell input swipe 2 $y ([int]($size[0] * 0.45)) $y 250 | Out-Null
			Say "  swiped in from the left edge at y=$y (gesture back)"
			Start-Sleep -Seconds 1
		}
		'safe-top' {
			if ($rest -notmatch '^(\d{1,2})$') { Fail 'safe-top wants a percent of the height: safe-top 52' }
			$script:safeTopShare = [int]$Matches[1] / 100
			Say "  safe band from $($Matches[1]) % of the height"
		}
		'keyboard-away' {
			# BACK only while the keyboard shows: a plain `back` with no keyboard
			# up closes the sheet beneath it, draft and all (3576n).
			Need-Dev
			if ((Adb shell dumpsys input_method) -match 'mInputShown=true') {
				Adb shell input keyevent 4 | Out-Null; Start-Sleep -Seconds 1
				Say '  keyboard put away'
			} else { Say '  no keyboard shown - nothing to do' }
		}
		'home' { Need-Dev; Adb shell input keyevent 3 | Out-Null; Start-Sleep -Seconds 1 }
		'key' { Need-Dev; Adb shell input keyevent $rest | Out-Null; Start-Sleep -Milliseconds 600 }
		'scroll' {
			# scroll up|down [n]: n swipes (default 1); `up` = towards the page's top.
			Need-Dev
			if ($rest -notmatch '^(up|down)(\s+(\d+))?$') { Fail 'scroll wants: scroll up|down [n]' }
			$dir = $Matches[1]; $n = 1; if ($Matches[3]) { $n = [int]$Matches[3] }
			for ($k = 0; $k -lt $n; $k++) { Swipe-Page $dir }
		}
		'sleep' { Start-Sleep -Seconds ([int]$rest) }
		'shot' { Need-Dev; Shot $rest }
		'screen' {
			Need-Dev
			$focus = ((Adb shell dumpsys window) -split "`r?`n" | Where-Object { $_ -match 'mCurrentFocus=' } | Select-Object -First 1)
			Say "  focus: $($focus.Trim())"
			Say "  on screen: $(Screen-Texts)"
		}
		'shade' { Need-Dev; Say "  notifications: $(Show-Notices (Shade))" }
		'dump' {
			# The raw screen as uiautomator sees it (dump-<serial>.xml) - for a
			# label the dump carries in another attribute than text/content-desc.
			# `dump <name>`: dump-<name>-<serial>.xml, so a run keeps a before and
			# an after (3576ar: a sheet's scroll bounds around one swipe).
			Need-Dev
			[void](Ui-Nodes)
			$dn = if ($rest) { "dump-$rest-$($script:dev).xml" } else { "dump-$($script:dev).xml" }
			$f = Join-Path $env:KZ_RESULT $dn
			& $adb -s $script:dev pull /sdcard/kz-ui.xml $f 2>&1 | Out-Null
			Say "  $dn"
		}
		'expect-none' {
			Need-Dev
			$sl = Secs-Label $rest; $secs = $sl[0]; $lbl = $sl[1]
			$until = (Get-Date).AddSeconds($secs)
			while ((Get-Date) -lt $until) {
				$m = @(Label-Notices (Fresh-Notices) $lbl)
				if ($m.Count -gt 0) { Fail "a message notice came: $(Show-Notices $m)" }
				Start-Sleep -Seconds 3
			}
			$old = @(Msg-Notices).Count
			$note = ''; if ($old) { $note = " ($old other or older one(s) stand: $(Show-Notices (Msg-Notices)))" }
			$what = 'message notice'; if ($lbl) { $what = "'$lbl' notice" }
			Say "  no new $what for $secs s$note"
		}
		'expect-some' {
			Need-Dev
			$sl = Secs-Label $rest; $secs = $sl[0]; $lbl = $sl[1]
			$until = (Get-Date).AddSeconds($secs)
			$m = @()
			while ((Get-Date) -lt $until -and $m.Count -eq 0) { $m = @(Label-Notices (Fresh-Notices) $lbl); if ($m.Count -eq 0) { Start-Sleep -Seconds 3 } }
			$what = 'message notice'; if ($lbl) { $what = "'$lbl' notice" }
			if ($m.Count -eq 0) { Fail "no new $what within $secs s (standing: $(Show-Notices (Msg-Notices)))" }
			Say "  new notice: $(Show-Notices $m)"
		}
		'expect-gone' {
			# The notices that came since the mark must go; older ones may stay.
			Need-Dev
			$sl = Secs-Label $rest; $secs = $sl[0]; $lbl = $sl[1]
			$start = Get-Date
			$until = $start.AddSeconds($secs)
			$m = @(Label-Notices (Fresh-Notices) $lbl)
			while ((Get-Date) -lt $until -and $m.Count -gt 0) { Start-Sleep -Seconds 3; $m = @(Label-Notices (Fresh-Notices) $lbl) }
			if ($m.Count -gt 0) { Fail "the message notice stayed $secs s: $(Show-Notices $m)" }
			Say "  the new message notices are gone after $([int]((Get-Date) - $start).TotalSeconds) s"
		}
		'mark' {
			# `mark <serial>`: that device's mark, from wherever the steps stand -
			# set while the sender's picker is open, so only what comes after the
			# send counts (3522ae). Its app is the one `on` found there.
			if ($rest) {
				if ($attached -notcontains $rest) { Fail "$rest is not attached" }
				$keepDev = $script:dev; $keepPkg = $script:pkg
				$script:dev = $rest
				if ($script:pkgOf.ContainsKey($rest)) { $script:pkg = $script:pkgOf[$rest] } else { $script:pkg = Pick-Pkg }
				Set-Mark
				Say "  mark set on $rest ($(@(Msg-Notices).Count) notice(s) standing count as old)"
				$script:dev = $keepDev; $script:pkg = $keepPkg
			} else { Need-Dev; Set-Mark; Say "  mark set ($(@(Msg-Notices).Count) notice(s) standing count as old)" }
		}
		'mark-at' {
			# mark-at <epoch ms>: notices posted after that moment count as new -
			# the moment another job or the server sender (3522bs) sent something,
			# handed over as a value. Device and server clocks both run on NTP -
			# but an emulator's clock ran 0.6 s behind the server (4114z: the notice
			# stood at 15:15:05.979, the sender's sent= said 15:15:06.555, and the
			# notice counted as old). 10 s of slack before the moment.
			Need-Dev
			if ($rest -notmatch '^\d{12,}$') { Fail 'mark-at wants: mark-at <epoch milliseconds>' }
			$script:markOf[$script:dev] = [long]$rest - 10000
			$script:markSeen[$script:dev] = @()
			Say "  notices posted after $([DateTimeOffset]::FromUnixTimeMilliseconds([long]$rest).ToLocalTime().ToString('HH:mm:ss')) count as new"
		}
		'stay-awake' {
			# 5665g: `stay-awake on` keeps the screen on while the phone is plugged
			# in (global stay_on_while_plugged_in = 7), across the job's end - so
			# a pairing waiting between two jobs is not put to sleep (and the PIN
			# lock does not come). The former value is kept on the phone and put
			# back by `stay-awake off`.
			Need-Dev
			$was = '/data/local/tmp/kz-stayon-was'
			if ($rest -eq 'on') {
				$old = (Adb shell settings get global stay_on_while_plugged_in).Trim()
				$saved = (Adb shell "cat $was 2>/dev/null").Trim()
				if (-not $saved) { Adb shell "echo '$old' > $was" | Out-Null }
				Adb shell settings put global stay_on_while_plugged_in 7 | Out-Null
				Say "  screen stays on while plugged in on $($script:dev) (was $(if ($saved) { $saved } else { $old }))"
			} elseif ($rest -eq 'off') {
				$saved = (Adb shell "cat $was 2>/dev/null").Trim()
				if ($saved -notmatch '^\d+$') { $saved = '0' }
				Adb shell settings put global stay_on_while_plugged_in $saved | Out-Null
				Adb shell "rm -f $was" | Out-Null
				Say "  stay_on_while_plugged_in back to $saved on $($script:dev)"
			} else { Fail "stay-awake wants on | off" }
		}
		'keeper-off' {
			# 3501as: galaxy-keeper.ps1 launches a test app with no activity left
			# in its next round (5965) - for P137 the app must stay ended between
			# the prepare job and the check job, or the sender reaches it over a
			# standing line and sends no wake. The keeper skips a device while
			# C:\kz\keeper-off-<serial>.txt names a time still ahead.
			Need-Dev
			$min = 20
			if ($rest -match '^(\d{1,2})$') { $min = [Math]::Min(60, [Math]::Max(1, [int]$Matches[1])) } elseif ($rest) { Fail 'keeper-off wants: keeper-off [minutes]' }
			$until = (Get-Date).AddMinutes($min)
			Set-Content -Path "C:\kz\keeper-off-$($script:dev).txt" -Value ($until.ToString('s')) -Encoding ASCII
			Say "  the keeper leaves $($script:dev) alone until $($until.ToString('HH:mm'))"
		}
		'keeper-on' {
			Need-Dev
			Remove-Item -Path "C:\kz\keeper-off-$($script:dev).txt" -ErrorAction SilentlyContinue
			Say "  the keeper looks after $($script:dev) again"
		}
		'keep-front' {
			# 5665g: the app in front now stays in front when the job ends - the
			# seat test app is NOT brought back (5666). For a pairing whose next
			# part needs this app awake: its delivery is live only. The role's
			# test loop is silent until the test app is launched again.
			Need-Dev
			$script:frontAtStart[$script:dev] = $null  # kept as a key: a later `on` does not lay it anew
			Say "  $(Front-Pkg) stays in front on $($script:dev) after this job (the test app is not brought back)"
		}
		'keep-paused' {
			# 3522bs: the test loop this job paused stays paused when the job ends -
			# a later job (the check after the server sender's send) resumes it.
			Need-Dev
			$script:pausedLoops.Remove($script:dev)
			Say "  the test loop on $($script:dev) stays paused after this job"
		}
		'clear-shade' {
			# Pull the shade and press its clear-all: what the app cannot withdraw
			# itself is gone then. Samsung names it "Alle loeschen" / "Loeschen".
			Need-Dev
			if (-not (Open-Shade)) { Say '  the shade did not open' }
			$btn = $null
			foreach ($lbl in @('Alle l' + [char]0x00F6 + 'schen', 'L' + [char]0x00F6 + 'schen', 'Clear all', 'Clear')) { $btn = Find-Node $lbl $false $true; if ($btn) { break } }
			if ($btn) { Adb shell input tap $btn.x $btn.y | Out-Null; Start-Sleep -Seconds 2; Say '  shade cleared' } else { Say '  no clear-all button in the shade' }
			Adb shell cmd statusbar collapse | Out-Null
			Start-Sleep -Seconds 1
			Set-Mark
		}
		'tap-reached' {
			# tap-reached <s> (3522cd): did the tapped notice reach the app WITH its
			# target? The shell logs 'tap target=<screen> tagged=<..>' when the
			# tap's intent carries one (AregoWakeupNotifier, test app builds with
			# 3522cd), the page 'notification-clicked' when it got it (AregoPage).
			# Read from the device log since the last open-notice.
			Need-Dev
			$secs = 20; if ($rest -match '^\d+$') { $secs = [int]$rest }
			$since = $script:tapAtOf[$script:dev]
			if ($null -eq $since) { Fail 'tap-reached comes after an open-notice' }
			# no usable device time: the whole log since logcat-start (the prepare job's)
			if ($since -notmatch '^\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$') { Say "  no device time for the tap ('$since') - reading the whole log"; $since = '' }
			$until = (Get-Date).AddSeconds($secs)
			$got = @()
			while ((Get-Date) -lt $until) {
				$lc = if ($since) { Adb logcat -d -T "$since" -s 'AregoWakeupNotifier:*' 'AregoPage:*' } else { Adb logcat -d -s 'AregoWakeupNotifier:*' 'AregoPage:*' }
				$got = @($lc -split "`r?`n" | Where-Object { $_ -match 'tap target=|notification-clicked|notification-tap-claim' })
				if (@($got | Where-Object { $_ -match 'notification-clicked' }).Count -gt 0) { break }
				Start-Sleep -Seconds 2
			}
			foreach ($l in $got) { Say "    $l" }
			if (@($got | Where-Object { $_ -match 'notification-clicked' }).Count -eq 0) {
				$native = @($got | Where-Object { $_ -match 'tap target=' }).Count -gt 0
				Fail $(if ($native) { "the shell had the tap's target, but the page never said notification-clicked within $secs s" } else { "the tap reached the app without a target (no 'tap target=' from the shell, no notification-clicked from the page within $secs s)" })
			}
			Say "  the tap reached the page with its target"
		}
		'open-notice' {
			# The newest of the run's notices (else the newest standing): pull the
			# shade, tap it where it stands (no scroll - a swipe in the shade
			# drags the shade), and say so when the shade stayed open.
			# `open-notice <label>`: only one whose title or text holds it (3522ae).
			Need-Dev
			# 3522cd: the moment of the tap, for `tap-reached` (logcat -T)
			# 3522co: quoted for the device's own shell - unquoted, its space split the
			# format into two words, `date` failed and tap-reached read an empty window
			$script:tapAtOf[$script:dev] = (Adb shell "date '+%m-%d %H:%M:%S.000'").Trim()
			$m = @(Label-Notices (Fresh-Notices) $rest)
			if ($m.Count -eq 0) { $m = @(Label-Notices (Msg-Notices) $rest) }
			if ($m.Count -eq 0) { if ($rest) { Fail "no '$rest' notice to open (standing: $(Show-Notices (Msg-Notices)))" } else { Fail 'no message notice to open' } }
			$n = $m | Sort-Object { $_.t } -Descending | Select-Object -First 1
			$shade = Open-Shade
			if (-not $shade) { Say "  the shade did not open (neither the statusbar command nor a swipe from the top)" }
			$node = $null
			$until = (Get-Date).AddSeconds(12)
			$reopen = 0
			while (-not $node -and (Get-Date) -lt $until) {
				if ($n.text) { $node = Find-Node $n.text $true $true }
				if (-not $node) { $node = Find-Node $n.title $false $true }
				if (-not $node) {
					# 3501ae: the shade closed again under us (the Galaxy) - the dump
					# is the launcher, not the shade: pull it down once more.
					if (-not (Dump-Is-Shade) -and $reopen -lt 2) {
						$reopen++
						Say "  the shade stood closed in the dump - pulling it down again ($reopen)"
						$shade = Open-Shade
						$until = (Get-Date).AddSeconds(8)
					} else { Start-Sleep -Milliseconds 700 }
				}
			}
			# 3522bf: the system bundles an app's notices and shows only the newest
			# ('Neue Nachricht (3)' over a 'Neue Datei'). Open the bundle by its
			# expand button and look again - never by tapping the bundle itself,
			# that opens the app without any notice's target.
			# 3522bz: Android 15 bundles notices that are in groups of their own too
			# ('Neue Nachricht (3)' on the Galaxy, run 13098) - and One UI's bundle
			# may carry no expand button the dump names. Two ways open it: its
			# expand button, or a slow swipe down on the bundle's line (the newest
			# standing notice's title).
			$countTapped = $false
			for ($ex = 1; $ex -le 3 -and -not $node; $ex++) {
				$expand = @(Ui-Nodes | Where-Object { $_.vis -and $_.click -and ("$($_.desc) $($_.text)" -match '(?i)\b(Erweitern|Ausklappen|Expand|Mehr anzeigen|Show more)\b') })
				if ($expand.Count -gt 0) {
					foreach ($e in $expand) { Adb shell input tap $e.x $e.y | Out-Null; Start-Sleep -Milliseconds 900 }
					Say "  opened $($expand.Count) bundle(s) by their expand button to find '$($n.title)'"
				} else {
					# 5281: One UI folds the app's notices under the group's top line,
					# which may be another of the app's notices (the fetch notice
					# 'Aregoland holt Neues ab' with 5 children, 4929, 24.11) - not a
					# message notice. Its line: the newest of ALL the app's standing
					# notices the shade shows. The group opens by its count (a bare
					# number at the line's right, about 971,428 on the Galaxy); without
					# one (or its tap did not unfold it), by a slow swipe down on the line.
					$gline = $null; $gTitle = ''
					foreach ($cand in @(Shade | Where-Object { $_.title } | Sort-Object { $_.t } -Descending)) {
						$gline = Find-Node $cand.title $false $true
						if ($gline) { $gTitle = $cand.title; break }
					}
					if (-not $gline) { break }
					$count = @(Ui-Nodes | Where-Object {
						$_.vis -and ("$($_.text)" -match '^\d{1,3}$' -or "$($_.desc)" -match '^\d{1,3}(\s+\S+)?$') -and
						[math]::Abs($_.y - $gline.y) -le 160 -and $_.x -gt $gline.x
					} | Sort-Object { [math]::Abs($_.y - $gline.y) } | Select-Object -First 1)
					if ($count.Count -gt 0 -and -not $countTapped) {
						$countTapped = $true
						Adb shell input tap $count[0].x $count[0].y | Out-Null
						Start-Sleep -Milliseconds 1200
						Say "  opened the group '$gTitle' by its count '$($count[0].text)$($count[0].desc)' at $($count[0].x),$($count[0].y) to find '$($n.title)'"
					} else {
						Adb shell input swipe $gline.x $gline.y $gline.x ($gline.y + 500) 600 | Out-Null
						Start-Sleep -Milliseconds 1200
						Say "  swiped the group '$gTitle' open to find '$($n.title)'"
					}
				}
				if ($n.text) { $node = Find-Node $n.text $true $true }
				if (-not $node) { $node = Find-Node $n.title $false $true }
			}
			if (-not $node) {
				[void](Ui-Nodes)
				$df = Join-Path $env:KZ_RESULT "shade-$($script:dev).xml"
				& $adb -s $script:dev pull /sdcard/kz-ui.xml $df 2>&1 | Out-Null
				Say "  the shade as the dump sees it: shade-$($script:dev).xml"
			}
			if (-not $node) { Adb shell cmd statusbar collapse | Out-Null; if (-not $shade) { Fail "the shade did not open on $($script:dev) - the notice '$($n.title)' could not be looked for (standing: $(Show-Notices (Msg-Notices)))" }; Fail "the notice '$($n.title)' is not in the opened shade (standing: $(Show-Notices (Msg-Notices)))" }
			# Several notices of the app stand as one stack ("Aregoland Kotlin-Test",
			# 3495be): the first tap only unfolds it. Shade still open -> find the
			# notice again in the unfolded stack and tap that one.
			$opened = $false
			for ($try = 1; $try -le 3 -and -not $opened; $try++) {
				Adb shell input tap $node.x $node.y | Out-Null
				Start-Sleep -Seconds 4
				if ((Adb shell dumpsys window) -notmatch 'mCurrentFocus=\S*\s*\S*\s*NotificationShade') { $opened = $true; break }
				$again = $null
				if ($n.text) { $again = Find-Node $n.text $true $true }
				if (-not $again) { $again = Find-Node $n.title $false $true }
				if ($again) { $node = $again }
			}
			if (-not $opened) {
				Adb shell cmd statusbar collapse | Out-Null
				Fail "the tap on '$($n.title)' did not open the app (the shade stayed open, 3 tries)"
			}
			# 3522ay: a tap on the notice itself takes it away (auto-cancel). Still
			# standing = the tap went to the group of the app's notices, which
			# opens the app WITHOUT the notice's target - the page never hears of
			# a tap (P98 24.10: no 'notification-clicked' in the log, the chat
			# never opened). Then the notice itself, now with the app in front.
			for ($again = 1; $again -le 2; $again++) {
				Start-Sleep -Seconds 2
				$still = @(Msg-Notices | Where-Object { $_.id -eq $n.id -and $_.t -eq $n.t })
				if ($still.Count -eq 0) { break }
				Say "  the notice '$($n.title)' still stands - the tap opened the app without it (a group of notices); tapping the notice itself ($again)"
				[void](Open-Shade)
				$node = $null
				if ($n.text) { $node = Find-Node $n.text $true $true }
				if (-not $node) { $node = Find-Node $n.title $false $true }
				if (-not $node) { Adb shell cmd statusbar collapse | Out-Null; Fail "the notice '$($n.title)' stands but is not in the opened shade" }
				Adb shell input tap $node.x $node.y | Out-Null
				Start-Sleep -Seconds 3
				# a group opens on the first tap: tap the unfolded notice once more
				if ((Adb shell dumpsys window) -match 'mCurrentFocus=\S*\s*\S*\s*NotificationShade') {
					$node = $null
					if ($n.text) { $node = Find-Node $n.text $true $true }
					if (-not $node) { $node = Find-Node $n.title $false $true }
					if ($node) { Adb shell input tap $node.x $node.y | Out-Null; Start-Sleep -Seconds 3 }
				}
			}
			if (@(Msg-Notices | Where-Object { $_.id -eq $n.id -and $_.t -eq $n.t }).Count -gt 0) {
				Adb shell cmd statusbar collapse | Out-Null
				Fail "the notice '$($n.title)' was never tapped itself - it still stands after three taps"
			}
			Say "  tapped the notice '$($n.title)' itself (it is gone from the shade)"
		}
		'net' {
			Need-Dev
			if ($rest -match '^on$') { Net-On $script:dev; Start-Sleep -Seconds 5; break }
			if ($rest -notmatch '^off(\s+(\d+))?$') { Fail 'net wants: net off [seconds] | net on' }
			if ($script:dev -match ':') { Fail "$($script:dev) is reached over Wi-Fi adb - switching its network off would cut the line" }
			$secs = 300; if ($Matches[2]) { $secs = [Math]::Min(900, [int]$Matches[2]) }
			if (-not $script:netBack.ContainsKey($script:dev)) {
				$wifi = (Adb shell settings get global wifi_on).Trim() -ne '0'
				$data = (Adb shell settings get global mobile_data).Trim() -eq '1'
				$script:netBack[$script:dev] = @{ wifi = $wifi; data = $data }
				# The phone's own timer: a job that dies leaves no phone offline.
				$back = @(); if ($wifi) { $back += 'svc wifi enable' }; if ($data) { $back += 'svc data enable' }
				if ($back.Count) { Adb shell "nohup sh -c 'sleep $secs; $($back -join '; ')' >/dev/null 2>&1 &" | Out-Null }
			}
			Adb shell svc wifi disable | Out-Null
			Adb shell svc data disable | Out-Null
			Start-Sleep -Seconds 3
			Say "  network off on $($script:dev) (back by itself after $secs s at the latest)"
		}
		'grant' {
			Need-Dev
			if (-not $rest) { Fail 'grant wants a permission (e.g. grant location)' }
			$perm = $rest
			if ($rest -eq 'location') {
				$perm = 'android.permission.ACCESS_COARSE_LOCATION'
				if ((Adb shell cmd location is-location-enabled).Trim() -ne 'true') {
					Adb shell cmd location set-location-enabled true | Out-Null
					$script:locationBack[$script:dev] = $true
					Say '  location switched on (goes back off at the end)'
				}
			} elseif ($perm -notmatch '\.') { $perm = "android.permission.$perm" }
			$out = (Adb shell pm grant $script:pkg $perm).Trim()
			if ($out) { Fail "pm grant $($script:pkg) ${perm}: $out" }
			Say "  granted $perm to $($script:pkg)"
		}
		'fake-location' {
			Need-Dev
			if ($rest -notmatch '^(-?\d+(\.\d+)?),(-?\d+(\.\d+)?)$') { Fail 'fake-location wants: fake-location <lat>,<lon> (e.g. 52.52,13.40)' }
			$where = "$($Matches[1]),$($Matches[3])"
			Adb shell appops set com.android.shell android:mock_location allow | Out-Null
			$done = @()
			foreach ($prov in 'network', 'fused') {
				$out = (Adb shell cmd location providers add-test-provider $prov).Trim()
				if ($out -match 'xception|not allowed|denied') { Say "  test provider $prov refused: $out"; continue }
				$done += $prov
				Adb shell cmd location providers set-test-provider-enabled $prov true | Out-Null
				Adb shell cmd location providers set-test-provider-location $prov --location $where --accuracy 100 | Out-Null
			}
			$script:fakeLocOf[$script:dev] = $done
			if ($done.Count -eq 0) { Fail 'the phone refused every test location provider (the shell may not mock locations here)' }
			# A test provider answers a fresh request (getCurrentLocation) only with a
			# position set after it, and the last one set may be past what the app
			# takes as last known (3526ap: "Der Standort kam nicht rechtzeitig"):
			# the phone sets it again every second until the end of the run.
			$sets = ($done | ForEach-Object { "cmd location providers set-test-provider-location $_ --location $where --accuracy 100" }) -join '; '
			$pidf = '/data/local/tmp/kz-fakeloc.pid'
			Adb shell "[ -f $pidf ] && kill `$(cat $pidf); nohup sh -c 'while :; do $sets; sleep 1; done' >/dev/null 2>&1 & echo `$! > $pidf" | Out-Null
			Say "  position $where through test providers $($done -join ', '), set again every second (taken off at the end)"
		}
		'logcat-start' { Need-Dev; Adb logcat -c | Out-Null; Set-Mark; $script:logcatOf[$script:dev] = $true }
		'logcat-dump' { Need-Dev; Logcat-Dump $script:dev $(if ($rest) { $rest -replace '[^A-Za-z0-9_.-]', '-' } else { '' }) }
		'logcat-full' {
			Need-Dev
			$name = if ($rest) { $rest -replace '[^A-Za-z0-9_.-]', '-' } else { 'now' }
			Logcat-Full $script:dev $name
			$script:fullLogOf[$script:dev] = $true
		}
		'heap-start' {
			Need-Dev
			Cdp-Ready
			[void](Cdp-Send 'HeapProfiler.enable' $null)
			[void](Cdp-Send 'HeapProfiler.startSampling' @{ samplingInterval = 32768 })
			Say '  sampling heap profiler started'
		}
		'heap-report' {
			Need-Dev
			if (-not $script:cdp -or $script:cdpDev -ne $script:dev) { Fail 'heap-report wants heap-start first (on this device)' }
			$name = if ($rest) { $rest -replace '[^A-Za-z0-9_.-]', '-' } else { 'now' }
			Heap-Report $name
		}
		'cpu-profile' {
			Need-Dev
			$parts = @($rest -split '\s+', 2)
			$secs = [int]$parts[0]
			if ($secs -lt 1 -or $secs -gt 600) { Fail 'cpu-profile wants 1 to 600 seconds' }
			$name = if ($parts.Count -gt 1 -and $parts[1]) { $parts[1] -replace '[^A-Za-z0-9_.-]', '-' } else { 'now' }
			Cdp-Ready
			[void](Cdp-Send 'Profiler.enable' $null)
			[void](Cdp-Send 'Profiler.setSamplingInterval' @{ interval = 1000 })
			[void](Cdp-Send 'Profiler.start' $null)
			Say "  cpu profile for $secs s"
			Start-Sleep -Seconds $secs
			$r = Cdp-Send 'Profiler.stop' $null
			$prof = $r.profile
			$f = Join-Path $env:KZ_RESULT "cpu-$name-$($script:dev).cpuprofile"
			Set-Content -Path $f -Value ($prof | ConvertTo-Json -Depth 100 -Compress) -Encoding UTF8
			# Own time per node from the samples and their time deltas (microseconds).
			$byId = @{}
			foreach ($n in @($prof.nodes)) { $byId[[string]$n.id] = $n }
			$own = @{}
			$samples = @($prof.samples); $deltas = @($prof.timeDeltas)
			for ($i = 0; $i -lt $samples.Count; $i++) { $k = [string]$samples[$i]; $own[$k] = [double]($own[$k]) + [double]($deltas[$i]) }
			$parent = @{}
			foreach ($n in @($prof.nodes)) { foreach ($c in @($n.children)) { if ($null -ne $c) { $parent[[string]$c] = [string]$n.id } } }
			$self = @{}; $total = @{}
			foreach ($id in $own.Keys) {
				$cf = $byId[$id].callFrame
				$key = "$(if ($cf.functionName) { $cf.functionName } else { '(anonymous)' }) $(($cf.url -split '/')[-1]):$($cf.lineNumber + 1):$($cf.columnNumber + 1)"
				$self[$key] = [double]($self[$key]) + $own[$id]
				# With callees: once per function on the sample's stack.
				$seen = @{}; $at = $id
				while ($at) {
					$c2 = $byId[$at].callFrame
					$k2 = "$(if ($c2.functionName) { $c2.functionName } else { '(anonymous)' }) $(($c2.url -split '/')[-1]):$($c2.lineNumber + 1):$($c2.columnNumber + 1)"
					if (-not $seen.ContainsKey($k2)) { $seen[$k2] = $true; $total[$k2] = [double]($total[$k2]) + $own[$id] }
					$at = $parent[$at]
				}
			}
			Say ("  cpu profile {0} s (cpu-{1}-{2}.cpuprofile); own time:" -f $secs, $name, $script:dev)
			foreach ($e in ($self.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 30)) { Say ("    {0,8:N1} ms  {1}" -f ($e.Value / 1000), $e.Key) }
			Say '  with callees:'
			foreach ($e in ($total.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 30)) { Say ("    {0,8:N1} ms  {1}" -f ($e.Value / 1000), $e.Key) }
		}
		'page-eval' {
			Need-Dev
			$parts = @($rest -split '\s+', 2)
			if ($parts.Count -lt 2) { Fail 'page-eval wants a name and an expression' }
			$name = $parts[0] -replace '[^A-Za-z0-9_.-]', '-'
			Cdp-Ready
			$r = Cdp-Send 'Runtime.evaluate' @{ expression = $parts[1]; returnByValue = $true; awaitPromise = $true }
			if ($r.exceptionDetails) { Fail "page-eval $name : $($r.exceptionDetails.text) $($r.exceptionDetails.exception.description)" }
			$v = $r.result.value
			$text = if ($v -is [string]) { $v } else { $v | ConvertTo-Json -Depth 20 }
			$f = Join-Path $env:KZ_RESULT "eval-$name-$($script:dev).txt"
			Set-Content -Path $f -Value $text -Encoding UTF8
			Say "  page-eval $name ($($text.Length) characters, eval-$name-$($script:dev).txt):"
			Say "    $($text.Substring(0, [Math]::Min(1500, $text.Length)))"
		}
		'app-alive' {
			Need-Dev
			$appPid = (Adb shell pidof $script:pkg).Trim()
			$focus = @((Adb shell dumpsys window) -split "`r?`n" | Where-Object { $_ -match 'mCurrentFocus=' } | Select-Object -First 1)
			Say "  $($script:pkg): $(if ($appPid) { "running (pid $appPid)" } else { 'NOT running' }); focus: $(($focus -join '').Trim())"
		}
		# 3522bs: dump this device's log at the end (or a failure) WITHOUT clearing
		# it - what came in between two jobs (the wake while the server sender sent) stays.
		'logcat-watch' { Need-Dev; $script:logcatOf[$script:dev] = $true; Say '  its log is dumped at the end of this job' }
		'location-state' {
			# 3526as: what Android's location service holds right now - whether the
			# fake-location loop still runs, the providers and their last positions
			# (dumpsys), and the location lines of the log since logcat-start.
			Need-Dev
			$name = if ($rest) { $rest -replace '[^A-Za-z0-9_.-]', '-' } else { 'location' }
			$alive = (Adb shell 'f=/data/local/tmp/kz-fakeloc.pid; [ -f $f ] && kill -0 $(cat $f) 2>/dev/null && echo alive').Trim()
			Say "  fake-location loop: $(if ($alive -eq 'alive') { 'running' } else { 'not running' })"
			$dump = Adb shell dumpsys location
			$log = Adb shell 'logcat -d | grep -i location | tail -80'
			$f = Join-Path $env:KZ_RESULT "$name-$($script:dev).txt"
			Set-Content -Path $f -Value ("== dumpsys location ==`n$dump`n== logcat (location) ==`n$log") -Encoding UTF8
			$keep = @($dump -split "`r?`n" | Where-Object { $_ -match '(?i)(network|fused|gps) provider|enabled|last location|test provider' } | Select-Object -First 14)
			foreach ($l in $keep) { Say "    $($l.Trim())" }
			Say "  ($name-$($script:dev).txt)"
		}
		'record-start' {
			Need-Dev
			if ($script:recOf[$script:dev]) { Fail "$($script:dev) records already ($($script:recOf[$script:dev]))" }
			$name = if ($rest) { $rest -replace '[^A-Za-z0-9_.-]', '-' } else { 'recording' }
			# Half the screen (a multiple of 16, what every encoder takes) at 1.5
			# Mbit/s: about 11 MB for the full 180 s instead of a few hundred.
			$size = Screen-Size
			$w = [int]([Math]::Floor($size[0] / 2 / 16) * 16); $h = [int]([Math]::Floor($size[1] / 2 / 16) * 16)
			$remote = "/sdcard/kz-rec-$name.mp4"
			Adb shell "rm -f $remote; nohup screenrecord --time-limit 180 --bit-rate 1500000 --size ${w}x${h} $remote >/dev/null 2>&1 &" | Out-Null
			Start-Sleep -Seconds 2
			if (-not ((Adb shell pidof screenrecord).Trim())) {
				# Some encoders refuse a scaled size: then the native one.
				Adb shell "nohup screenrecord --time-limit 180 --bit-rate 1500000 $remote >/dev/null 2>&1 &" | Out-Null
				Start-Sleep -Seconds 2
				if (-not ((Adb shell pidof screenrecord).Trim())) { Fail "screenrecord does not start on $($script:dev)" }
			}
			$script:recOf[$script:dev] = $name
			Say "  recording $name on $($script:dev) (${w}x${h}, at most 180 s)"
		}
		'record-stop' {
			Need-Dev
			if (-not $script:recOf[$script:dev]) { Fail "$($script:dev) records nothing (record-start first)" }
			Record-Stop $script:dev
		}
		'seed-image' {
			Need-Dev
			$parts = @($rest -split '\s+' | Where-Object { $_ })
			if ($parts.Count -lt 1 -or $parts[0] -notmatch '^[A-Za-z0-9_.-]+$') { Fail 'seed-image wants: seed-image <name> [MB]' }
			$mb = 6.0; if ($parts.Count -ge 2) { $mb = [double]::Parse($parts[1], [Globalization.CultureInfo]::InvariantCulture) }
			$local = Join-Path ([IO.Path]::GetTempPath()) "kz-seed-$($parts[0]).jpg"
			New-NoiseJpeg $local $mb
			$len = (Get-Item $local).Length
			Seed-Push $local "$($parts[0]).jpg"
			Say ("  Download/{0}.jpg on {1} ({2:N1} MB)" -f $parts[0], $script:dev, ($len / 1MB))
		}
		'seed-pdf' {
			Need-Dev
			if ($rest -notmatch '^[A-Za-z0-9_.-]+$') { Fail 'seed-pdf wants: seed-pdf <name>' }
			$local = Join-Path ([IO.Path]::GetTempPath()) "kz-seed-$rest.pdf"
			New-TinyPdf $local "Testlauf $rest"
			Seed-Push $local "$rest.pdf"
			Say "  Download/$rest.pdf on $($script:dev)"
		}
		'hold' {
			Need-Dev
			$node = Find-Scrolled $rest $false
			if (-not $node) { Fail "no '$rest' on the screen" }
			Adb shell input swipe $node.x $node.y $node.x $node.y 900 | Out-Null
			Start-Sleep -Milliseconds 1200
		}
		'pick' {
			Need-Dev
			$names = @($rest -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
			if ($names.Count -eq 0) { Fail 'pick wants: pick <file>[,<file>...]' }
			$order = $null
			# An emulator takes its time: the picker's window stands blank (no
			# focus) for 20 s and more before its list comes (3522r, emulator-5554).
			$until = (Get-Date).AddSeconds(45)
			while (-not (Picker-Front) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 700 }
			if (-not (Picker-Front)) { Fail "no system file picker in front after 45 s (the app's + / file button first)" }
			# 3522at: Recent held kz99a but not kz99c (eleven seeded files, the
			# picked ones the oldest), and its grid view cuts a long name
			# ("kz99c0207..."). So the files are taken where seed-* put them:
			# Downloads, in the list view, matched without their extension. Before
			# anything is chosen - a selection may not survive a folder change.
			$menu = Find-Node 'Root-Verzeichnis anzeigen|Stammverzeichnisse anzeigen|Show roots|Navigationsleiste ?ffnen|Open navigation drawer' $false $true
			if ($menu) { Adb shell input tap $menu.x $menu.y | Out-Null; Start-Sleep -Seconds 2 }
			$dl = Find-Node 'Downloads|Download' $false $true
			if ($dl) { Adb shell input tap $dl.x $dl.y | Out-Null; Start-Sleep -Seconds 2 }
			$lv = Find-Node 'Listenansicht|List view' $false $true
			if ($lv) { Adb shell input tap $lv.x $lv.y | Out-Null; Start-Sleep -Seconds 1 }
			for ($i = 0; $i -lt $names.Count; $i++) {
				$node = Find-Scrolled ($names[$i] -replace '\.[A-Za-z0-9]+$', '') $true
				if (-not $node) { Fail "the picker shows no '$($names[$i])' (Downloads, list view)" }
				if ($names.Count -gt 1 -and $i -eq 0) { Adb shell input swipe $node.x $node.y $node.x $node.y 900 | Out-Null }
				else { Adb shell input tap $node.x $node.y | Out-Null }
				Start-Sleep -Milliseconds 900
			}
			if ($names.Count -gt 1) {
				# The picker counts what is chosen ("2 ausgewaehlt" / "2 selected").
				# A picker opened for ONE file keeps one: the second tap replaced
				# the first (3522r: the store app before 3522b has no `multiple`).
				# 3522bg: whether a file is chosen is read from its own row (the row or a
				# node in it is checked/selected/activated), not from the counter text -
				# '3 of 4' stood while the screen showed all four ticked (3522bb, 3522bf).
				# A row that did not take its tap (tapped during the selection's
				# animation) gets it once more; then every row must be chosen.
				$rowChosen = {
					param($base)
					$nodes = @(Ui-Nodes | Where-Object { $_.vis })
					$hit = $nodes | Where-Object { "$($_.text) $($_.desc)" -like "*$base*" } | Select-Object -First 1
					if (-not $hit) { return $null }
					return (@($nodes | Where-Object { $_.sel -and $_.top -le $hit.y -and $_.bottom -ge $hit.y }).Count -gt 0)
				}
				Start-Sleep -Milliseconds 1200
				$missing = @()
				# 3522bz: the order the picker holds is the order of the taps that
				# took - a row tapped again goes to the end, and the app sends in
				# exactly that order. It becomes {picked} for the lines below.
				$order = [System.Collections.Generic.List[string]]::new()
				foreach ($nm in $names) { $order.Add($nm) }
				foreach ($nm in $names) {
					$b = $nm -replace '\.[A-Za-z0-9]+$', ''
					$node = Find-Scrolled $b $true
					$state = & $rowChosen $b
					if ($state -eq $false -and $node) {
						Say "  $nm is not chosen in the picker - tapping it once more"
						Adb shell input tap $node.x $node.y | Out-Null
						Start-Sleep -Milliseconds 1200
						$state = & $rowChosen $b
						if ($state -ne $false) { [void]$order.Remove($nm); $order.Add($nm) }
					}
					if ($state -eq $false) { $missing += $nm }
					elseif ($state -eq $null) { Say "  ${nm}: its row's state cannot be read (no ticked attribute in the dump) - trusting the taps" }
				}
				if ($missing.Count -gt 0) { Fail "the picker does not hold $($missing -join ', ') as chosen after a second tap - the app opened it for one file only (an app bundle without multi-select?)" }
				$count = $null
				foreach ($n in (Ui-Nodes)) { if ($n.text -match '^(\d+)\s+(ausgew.hlt|selected)') { $count = [int]$Matches[1]; break } }
				if ($count -ne $null) { Say "  the picker's counter reads $count of $($names.Count)" }
				$ok = Find-Node 'Ausw?hlen|Select|?ffnen|Open|Fertig|Done|Hinzuf?gen|Add' $false $true
				if (-not $ok) { Fail "the picker shows no Auswaehlen/Select button after choosing $($names.Count) files" }
				Adb shell input tap $ok.x $ok.y | Out-Null
			}
			$until = (Get-Date).AddSeconds(15)
			while ((Picker-Front) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 700 }
			if (Picker-Front) { Fail 'the picker is still open after choosing' }
			Start-Sleep -Seconds 2
			Follow-Front
			if (-not $order) { $order = $names }
			$vars['picked'] = (@($order) -join ',')
			Say "  picked $($names -join ', ') - the picker's order: $($vars['picked']) (= {picked})"
		}
		'in-order' {
			Need-Dev
			$names = @($rest -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
			if ($names.Count -lt 1) { Fail 'in-order wants: in-order <a>,<b>,...' }
			$hits = @(Name-Hits $names 14 $true)
			Say "  top to bottom: $(($hits | ForEach-Object { $_.name }) -join ', ')"
			$bad = @()
			foreach ($nm in $names) {
				$h = $hits | Where-Object { $_.name -eq $nm } | Select-Object -First 1
				$c = if ($h) { $h.count } else { 0 }
				if ($c -ne 1) { $bad += "$nm $c times" }
			}
			if ($bad.Count -gt 0) { Shot 'in-order'; Fail "not each once: $($bad -join ', ')" }
			$seq = @($hits | ForEach-Object { $_.name })
			if (($seq -join ',') -ne ($names -join ',')) { Shot 'in-order'; Fail "order on the page $($seq -join ', '), wanted $($names -join ', ')" }
			Say "  each once, in order: $($names -join ', ')"
		}
		'absent' {
			Need-Dev
			$up = 6
			if ($rest -match '^(.*?)\s+up=(\d+)$') { $rest = $Matches[1]; $up = [int]$Matches[2] }
			$names = @($rest -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
			if ($names.Count -lt 1) { Fail 'absent wants: absent <a>,<b>,... [up=<n>]' }
			$hits = @(Name-Hits $names $up $false)
			if ($hits.Count -gt 0) { Shot 'absent'; Fail "shows here: $(($hits | ForEach-Object { $_.name }) -join ', ')" }
			Say "  none of $($names -join ', ') here ($up drags up)"
		}
		'tap-not' {
			# tap-not <part> ! <not>: a chat row other than the partner's.
			Need-Dev
			if ($rest -notmatch '^(.+?)\s+!\s+(.+)$') { Fail 'tap-not wants: tap-not <part> ! <not>' }
			$wantRaw = $Matches[1]; $notRaw = $Matches[2]
			$want = Label-Forms $wantRaw; $not = Label-Forms $notRaw
			$node = $null
			$until = (Get-Date).AddSeconds(20)
			while (-not $node -and (Get-Date) -lt $until) {
				foreach ($n in @(Ui-Nodes | Where-Object { $_.vis -and $_.bottom -lt (Safe-Bottom) })) {
					$v = "$($n.text) $($n.desc)"
					if (@($want | Where-Object { $v -like "*$_*" }).Count -eq 0) { continue }
					if (@($not | Where-Object { $v -like "*$_*" }).Count -gt 0) { continue }
					$node = $n; break
				}
				if (-not $node) { Start-Sleep -Milliseconds 800 }
			}
			if (-not $node) { Fail "no '$wantRaw' other than '$notRaw' on the screen" }
			Say "  tapped '$(("$($node.text) $($node.desc)").Trim())'"
			Adb shell input tap $node.x $node.y | Out-Null
			Start-Sleep -Milliseconds 1500
		}
		'bundle' {
			Need-Dev
			$want = $rest
			$known = @()
			if ($rest -eq 'dev' -or $rest -eq 'live') {
				$url = if ($rest -eq 'dev') { 'https://dev.aregoland.eu/version' } else { 'https://app.aregoland.eu/version' }
				[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
				$known = @()
				try { $v = Invoke-RestMethod -Uri $url -TimeoutSec 20; $want = $v.buildCommit; if ($v.knownCommits) { $known = @($v.knownCommits) } } catch { Fail "could not ask $url : $($_.Exception.Message)" }
				if (-not $want) { Fail "$url names no buildCommit" }
			}
			if ($want -notmatch '^[0-9a-f]{6,40}$') { Fail 'bundle wants: bundle dev | live | <commit hash>' }
			# Einstellungen: "Version: <hash> - <date>"; Testlauf: "<device> . Android . Version <hash>".
			$readVersion = { foreach ($n in (Ui-Nodes)) { if ($n.text -match '(?:^|\s)Version:?\s*([0-9a-f]{6,40})(?![0-9a-z.])') { return $Matches[1] } }; return $null }
			$have = & $readVersion
			$opened = $false
			if (-not $have) {
				$opened = $true
				# Not on Einstellungen yet: the header menu (named "Menue" - an older
				# bundle leaves the avatar nameless, then the round button at the
				# top right), then its "Einstellungen".
				$menu = Find-Node 'Men?|Menu' $false $true
				if (-not $menu) {
					$size = Screen-Size
					$menu = @(Ui-Nodes | Where-Object {
						$_.click -and $_.vis -and -not $_.text -and -not $_.desc -and
						$_.top -lt ($size[1] * 0.4) -and $_.x -gt ($size[0] * 0.7) -and
						[Math]::Abs(($_.right - $_.left) - ($_.bottom - $_.top)) -lt (($_.bottom - $_.top) * 0.25)
					} | Sort-Object { $_.top } | Select-Object -First 1)
					if ($menu.Count -eq 0) { $menu = $null } else { $menu = $menu[0] }
				}
				if (-not $menu) { Fail 'no header menu to reach Einstellungen from (go to Einstellungen first)' }
				Adb shell input tap $menu.x $menu.y | Out-Null
				Start-Sleep -Seconds 2
				$set = Find-Node 'Einstellungen|Settings' $false $true
				if (-not $set) { Fail 'the header menu shows no Einstellungen/Settings (a child role has none - put `bundle` where the Testlauf screen shows)' }
				Adb shell input tap $set.x $set.y | Out-Null
				Start-Sleep -Seconds 3
			}
			for ($k = 0; $k -lt 8 -and -not $have; $k++) {
				$have = & $readVersion
				if (-not $have) { Swipe-Page 'down' }
			}
			if (-not $have) { Fail "no 'Version: <hash>' line at the end of Einstellungen" }
			# dev also names the commits whose bundle is the same as its own (knownCommits).
			$same = @(@($want) + @($known | Where-Object { $_ }) | Where-Object { $_.StartsWith($have) -or $have.StartsWith($_) })
			if ($same.Count -eq 0) { Fail "the app carries bundle $have, $rest is $($want.Substring(0, [Math]::Min(12, $want.Length)))" }
			# 3892v: say what was compared - "fc0df647 = fc0df647" read as a check when
			# the caller had only copied the app's own hash into the step.
			$wantShort = $want.Substring(0, [Math]::Min(12, $want.Length))
			Say "  the app carries bundle $have; $(if ($rest -eq 'dev' -or $rest -eq 'live') { "$rest's current buildCommit is $wantShort" } else { "asked for $wantShort" }) - $(if ($want.StartsWith($have) -or $have.StartsWith($want)) { 'the same' } else { "one of $rest's knownCommits" })"
			# Opened here, closed here: the steps go on where they stood.
			if ($opened) { Adb shell input keyevent 4 | Out-Null; Start-Sleep -Seconds 2 }
		}
		default { Fail "line ${nr}: unknown step '$cmd'" }
	}
}
Restore-All
Say 'all steps done'
exit 0
