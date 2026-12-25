# The Galaxy hand (cover sheet 3643): the same commands as the iPhone and Mac
# hands, over adb on the laptop - for the Galaxy A17 and the two emulators.
# Laid by devices\hand.ps1 install as C:\kz\hand\kz-hand.ps1; the laptop's door
# runs it for the word `hand <base64 JSON>`:
#
#   kz-hand.ps1 -B64 <base64 of the JSON command devices/hand/kz-hand --json makes>
#
# It prints one JSON answer in the form all three hands share (written down in
# devices/hand/kz-hand): ok, cmd, app (the package in front), elements
# (type, label, value, id, frame [x,y,w,h] in px), alerts, size, unit "px",
# png (base64). Never waits for a tap on the phone; nothing touches the sound;
# `close` is HOME + am kill, never force-stop (a stopped app gets no FCM).
# ASCII ONLY: Windows PowerShell 5.1 reads a file without BOM as ANSI (3273n).
param([string]$B64 = '')
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Log = Join-Path $PSScriptRoot 'galaxy.log'

function Answer($h) { $h | ConvertTo-Json -Depth 6 -Compress; exit 0 }
function No([string]$why) { Answer @{ ok = $false; error = $why } }

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { No 'no adb on this laptop' }
try { $c = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($B64)) | ConvertFrom-Json } catch { No 'not a command kz-hand --json made' }
$serials = @{ galaxy = 'RZGL618P50X'; emu1 = 'emulator-5554'; emu2 = 'emulator-5556' }
$serial = $serials[[string]$c.device]
if (-not $serial) { No "$($c.device) is not at the laptop (galaxy emu1 emu2)" }
Add-Content -Path $Log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $($c.device) $($c.cmd)" -Encoding UTF8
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
$state = "$(Adb-Run 20 @('-s', $serial, 'get-state'))".Trim()
if ($state -ne 'device') { No "$($c.device) ($serial) is not on adb: $state" }
$Frozen = "$($c.device) ($serial) is on adb but answers no command - frozen; an emulator is restarted by the laptop's keeper (galaxy-keeper), or now: emulator-reboot $serial cold"
if ([string]$c.cmd -ne 'log' -and "$(Adb-Run 20 @('-s', $serial, 'shell', 'echo', 'kz-ok'))" -notmatch 'kz-ok') { No $Frozen }

function Adb {
	$t = Adb-Run 90 (@('-s', $serial) + $args)
	if ($null -eq $t) { No $Frozen }
	return $t
}

function Front-Pkg {
	$w = Adb shell dumpsys window
	if ($w -match 'mCurrentFocus=Window\{\S+ \S+ ([A-Za-z0-9_.]+)/') { return $Matches[1] }
	if ($w -match 'mCurrentFocus=Window\{\S+ \S+ ([A-Za-z0-9_.]+)\}') { return $Matches[1] }
	return ''
}

function Screen-Size {
	$s = Adb shell wm size
	if ($s -match 'Override size: (\d+)x(\d+)') { return @([int]$Matches[1], [int]$Matches[2]) }
	if ($s -match 'Physical size: (\d+)x(\d+)') { return @([int]$Matches[1], [int]$Matches[2]) }
	return @(1080, 2400)
}

# The screen's nodes (uiautomator dump, read with a regex as adb-steps does:
# [xml] threw on characters XML 1.0 refuses, 3495w). A WebView builds its tree
# only once asked - an empty dump is asked again a few times (3495af).
function Nodes {
	$raw = ''
	for ($try = 1; $try -le 6; $try++) {
		$msg = (Adb shell uiautomator dump /sdcard/kz-hand.xml).Trim()
		if ($msg -match 'dumped to') {
			$raw = Adb exec-out cat /sdcard/kz-hand.xml
			if ($raw -match '\s(text|content-desc)="[^"]+"' -or -not $raw.Contains('android.webkit.WebView')) { break }
		}
		Start-Sleep -Milliseconds 1200
	}
	$out = New-Object System.Collections.Generic.List[object]
	foreach ($m in [regex]::Matches($raw, '<node\b[^>]*>')) {
		$tag = $m.Value
		$get = { param($n) if ($tag -match "\s$n=`"([^`"]*)`"") { ([System.Net.WebUtility]::HtmlDecode($Matches[1]) -replace '[\s\u00A0]+', ' ').Trim() } else { '' } }
		$text = & $get 'text'; $desc = & $get 'content-desc'; $id = & $get 'resource-id'
		$class = & $get 'class'; $pkg = & $get 'package'
		$click = $tag -match 'clickable="true"'
		if (-not ($tag -match 'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"')) { continue }
		$l = [int]$Matches[1]; $t = [int]$Matches[2]; $w = [int]$Matches[3] - $l; $h = [int]$Matches[4] - $t
		if ($w -le 0 -or $h -le 0) { continue }
		$short = ($class -split '\.')[-1]
		$type = switch ($short) {
			'Button' { 'button' } 'ImageButton' { 'button' } 'TextView' { 'text' } 'EditText' { 'field' }
			'ImageView' { 'image' } 'CheckBox' { 'checkbox' } 'Switch' { 'switch' } 'RadioButton' { 'radio' }
			'WebView' { 'webview' } 'ScrollView' { 'scroll' } default { if ($click) { 'button' } else { 'other' } }
		}
		$label = if ($desc) { $desc } else { $text }
		$value = if ($desc -and $text) { $text } elseif ($type -eq 'field') { $text } else { '' }
		if ($type -eq 'field') { $label = $desc }
		if (-not $label -and -not $value -and -not $id -and -not $click -and $type -ne 'field') { continue }
		$e = [ordered]@{ type = $type; label = $label; frame = @($l, $t, $w, $h) }
		if ($value) { $e.value = $value }
		if ($id) { $e.id = $id }
		if ($tag -match 'enabled="false"') { $e.enabled = $false }
		$e.pkg = $pkg
		$out.Add([pscustomobject]$e)
	}
	return $out
}

# A label: exact first, then a label ending with it; `~part` any holding it,
# `a|b` either form - as in the iPhone hand.
function Matches-Label([string]$text, [string]$want, [bool]$loose) {
	if (-not $text) { return $false }
	foreach ($f in ($want -split '\|')) {
		$f = $f.Trim(); if (-not $f) { continue }
		if ($f.StartsWith('~')) { $p = $f.Substring(1); if ($p -and $text.IndexOf($p, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true } }
		elseif ($loose) { if ($text.EndsWith(" $f")) { return $true } }
		elseif ($text -ceq $f) { return $true }
	}
	return $false
}
function Find([string]$want, [int]$nth, $nodes) {
	foreach ($loose in $false, $true) {
		$hits = @($nodes | Where-Object { (Matches-Label $_.label $want $loose) -or (Matches-Label $_.value $want $loose) -or (Matches-Label $_.id $want $loose) })
		if ($hits.Count -gt $nth) { return $hits[$nth] }
	}
	return $null
}
function Centre($e) { return @([int]($e.frame[0] + $e.frame[2] / 2), [int]($e.frame[1] + $e.frame[3] / 2)) }
function Spot {
	if ($c.label) {
		$e = Find ([string]$c.label) ([int]$c.nth) (Nodes)
		if (-not $e) { No "no element '$($c.label)' (screen lists what there is)" }
		return @((Centre $e), $e)
	}
	if ($null -ne $c.x -and $null -ne $c.y) { return @(@([int]$c.x, [int]$c.y), $null) }
	No 'give a label or x y'
}
function Element-Out($e) { $o = [ordered]@{}; foreach ($p in $e.PSObject.Properties) { if ($p.Name -ne 'pkg') { $o[$p.Name] = $p.Value } }; return $o }

$SYSTEM_PKGS = '^(com\.android\.systemui|com\.(google\.)?android\.permissioncontroller|com\.samsung\.android\.permissioncontroller|com\.(google\.)?android\.packageinstaller|android)$'
function Alerts($nodes) {
	$sys = @($nodes | Where-Object { $_.pkg -match $SYSTEM_PKGS })
	$buttons = @($sys | Where-Object { $_.type -eq 'button' -and $_.label } | ForEach-Object { $_.label })
	if ($buttons.Count -eq 0) { return @() }
	$texts = @($sys | Where-Object { $_.type -eq 'text' -and $_.label } | ForEach-Object { $_.label } | Select-Object -First 6)
	return @([ordered]@{ title = $(if ($texts.Count) { $texts[0] } else { '' }); texts = $texts; buttons = $buttons })
}

# 6321: an emulator taken off the net for a check (airplane mode), back by
# itself when the time is up - a hidden process on the laptop, so it comes back
# even if nobody says net-on. The file names the time it comes back.
$NetFile = Join-Path $PSScriptRoot "net-off-$serial.txt"
function Net-Note {
	$air = (Adb shell settings get global airplane_mode_on).Trim()
	$until = if (Test-Path $NetFile) { (Get-Content $NetFile -ErrorAction SilentlyContinue | Select-Object -First 1) } else { '' }
	if ($air -eq '1') { return "net OFF (airplane mode)$(if ($until) { " until $until" })" }
	return 'net on'
}

$front = Front-Pkg
switch ([string]$c.cmd) {
	'ping' { Answer @{ ok = $true; app = $front; note = "$serial on adb; $(Net-Note)" } }
	'net-off' {
		if ($serial -notlike 'emulator-*') { No 'net-off: only on the emulators (emu1 emu2)' }
		$m = [int]$c.minutes
		if ($m -lt 1 -or $m -gt 15) { No 'net-off <minutes> (1 to 15)' }
		Adb shell cmd connectivity airplane-mode enable | Out-Null
		Start-Sleep -Seconds 2
		if ((Adb shell settings get global airplane_mode_on).Trim() -ne '1') { No 'airplane mode did not switch on' }
		$back = (Get-Date).AddMinutes($m).ToString('HH:mm:ss')
		Set-Content -Path $NetFile -Value $back -Encoding ASCII
		$later = "Start-Sleep -Seconds $($m * 60); & '$adb' -s $serial shell cmd connectivity airplane-mode disable; Remove-Item -Force '$NetFile' -ErrorAction SilentlyContinue"
		Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', $later) | Out-Null
		Answer @{ ok = $true; app = $front; note = "airplane mode on, back by itself at $back (laptop time)" }
	}
	'net-on' {
		if ($serial -notlike 'emulator-*') { No 'net-on: only on the emulators (emu1 emu2)' }
		Adb shell cmd connectivity airplane-mode disable | Out-Null
		Remove-Item -Force $NetFile -ErrorAction SilentlyContinue
		Start-Sleep -Seconds 2
		Answer @{ ok = $true; app = $front; note = (Net-Note) }
	}
	'log' { Answer @{ ok = $true; log = ((Get-Content $Log -Tail 40 -ErrorAction SilentlyContinue) -join "`n") } }
	'screen' {
		$nodes = Nodes
		$size = Screen-Size
		$a = [ordered]@{ ok = $true; app = $front; unit = 'px'; size = $size; elements = @($nodes | Select-Object -First 600 | ForEach-Object { Element-Out $_ }); alerts = @(Alerts $nodes) }
		if ($c.shot -ne $false) {
			$tmp = Join-Path $env:TEMP "kz-hand-$PID.png"
			Adb shell screencap -p /sdcard/kz-hand.png | Out-Null
			Adb pull /sdcard/kz-hand.png $tmp | Out-Null
			if (Test-Path $tmp) { $a.png = [Convert]::ToBase64String([IO.File]::ReadAllBytes($tmp)); Remove-Item -Force $tmp }
		}
		Answer $a
	}
	'tap' { $s = Spot; Adb shell input tap $s[0][0] $s[0][1] | Out-Null; Answer @{ ok = $true; app = $front; at = $s[0]; element = $(if ($s[1]) { Element-Out $s[1] }) } }
	'hold' {
		$s = Spot; $ms = [int](1000 * $(if ($c.secs) { [double]$c.secs } else { 1.2 }))
		Adb shell input swipe $s[0][0] $s[0][1] $s[0][0] $s[0][1] $ms | Out-Null
		Answer @{ ok = $true; app = $front; at = $s[0] }
	}
	'swipe' {
		if ($c.from -and $c.to) {
			Adb shell input swipe ([int]$c.from[0]) ([int]$c.from[1]) ([int]$c.to[0]) ([int]$c.to[1]) 300 | Out-Null
			Answer @{ ok = $true; app = $front }
		}
		$size = Screen-Size
		$box = @(0, 0, $size[0], $size[1]); $el = $null
		if ($c.label) {
			$el = Find ([string]$c.label) ([int]$c.nth) (Nodes)
			if (-not $el) { No "no element '$($c.label)' (screen lists what there is)" }
			$box = $el.frame
		}
		# inside the box, between 15 % and 85 % (a screen swipe keeps off the
		# status and navigation bars)
		$cx = [int]($box[0] + $box[2] / 2); $cy = [int]($box[1] + $box[3] / 2)
		$x1 = [int]($box[0] + $box[2] * 0.15); $x2 = [int]($box[0] + $box[2] * 0.85)
		$y1 = [int]($box[1] + $box[3] * 0.15); $y2 = [int]($box[1] + $box[3] * 0.85)
		switch ([string]$c.dir) {
			'up' { $p = @($cx, $y2, $cx, $y1) } 'down' { $p = @($cx, $y1, $cx, $y2) }
			'left' { $p = @($x2, $cy, $x1, $cy) } 'right' { $p = @($x1, $cy, $x2, $cy) }
			default { No 'swipe up|down|left|right, or from x y to x y' }
		}
		Adb shell input swipe $p[0] $p[1] $p[2] $p[3] 300 | Out-Null
		Answer @{ ok = $true; app = $front; element = $(if ($el) { Element-Out $el }) }
	}
	'type' {
		$text = [string]$c.text
		if ($text -match '[^\x20-\x7E]') { No 'adb input text takes ASCII only (no umlauts) - tap the keys of the on-screen keyboard instead' }
		# a double quote does not survive Windows' argument passing to adb.exe
		if ($text.Contains('"')) { No 'type: no double quote (Windows passes it to adb broken)' }
		if ($c.into) {
			$e = Find ([string]$c.into) ([int]$c.nth) (Nodes)
			if (-not $e) { No "no element '$($c.into)'" }
			$p = Centre $e; Adb shell input tap $p[0] $p[1] | Out-Null; Start-Sleep -Milliseconds 500
		}
		# every sign but letters and digits escaped for the phone's shell; a space is %s
		$esc = -join ($text.ToCharArray() | ForEach-Object { if ($_ -eq ' ') { '%s' } elseif ($_ -match '[A-Za-z0-9]') { "$_" } else { "\$_" } })
		Adb shell input text $esc | Out-Null
		Answer @{ ok = $true; app = $front }
	}
	'key' {
		$codes = @{ home = 3; back = 4; enter = 66; return = 66; tab = 61; delete = 67; backspace = 67; escape = 111; recent = 187; menu = 82; up = 19; down = 20; left = 21; right = 22; wakeup = 224 }
		$k = [string]$c.key
		$code = if ($k -match '^\d+$') { [int]$k } else { $codes[$k] }
		if (-not $code) { No "key '$k'" }
		# no sound and no power: volume (24, 25, 164) and power (26) are refused
		if (@(24, 25, 26, 164) -contains $code) { No "key code $code is refused (the devices stay silent, the screen stays on)" }
		Adb shell input keyevent $code | Out-Null
		Answer @{ ok = $true; app = $front }
	}
	'launch' {
		$pkg = [string]$c.app
		if ($c.fresh) { Adb shell input keyevent 3 | Out-Null; Adb shell am kill $pkg | Out-Null; Start-Sleep -Milliseconds 800 }
		$r = Adb shell monkey -p $pkg -c android.intent.category.LAUNCHER 1
		if ($r -match 'No activities found') { No "no app $pkg on $serial" }
		Start-Sleep -Seconds 2
		Answer @{ ok = $true; app = (Front-Pkg) }
	}
	'close' {
		$pkg = [string]$c.app
		Adb shell input keyevent 3 | Out-Null; Start-Sleep -Milliseconds 600
		Adb shell am kill $pkg | Out-Null
		Answer @{ ok = $true; app = (Front-Pkg); note = "HOME and am kill $pkg (never force-stop)" }
	}
	'alert' {
		$nodes = Nodes
		$list = @(Alerts $nodes)
		if (-not $c.button) { Answer @{ ok = $true; app = $front; alerts = $list } }
		$e = Find ([string]$c.button) 0 @($nodes | Where-Object { $_.pkg -match $SYSTEM_PKGS -and $_.type -eq 'button' })
		if (-not $e) { Answer @{ ok = $false; error = "no alert button '$($c.button)'"; alerts = $list } }
		$p = Centre $e; Adb shell input tap $p[0] $p[1] | Out-Null
		Answer @{ ok = $true; pressed = $e.label }
	}
	'wait' {
		$secs = if ($c.secs) { [Math]::Min([double]$c.secs, 120) } else { 20 }
		$until = (Get-Date).AddSeconds($secs)
		do {
			$there = [bool](Find ([string]$c.label) 0 (Nodes))
			if ($there -ne [bool]$c.gone) { Answer @{ ok = $true; app = (Front-Pkg) } }
			Start-Sleep -Milliseconds 700
		} while ((Get-Date) -lt $until)
		if ($c.gone) { No "'$($c.label)' still there" } else { No "no element '$($c.label)' (screen lists what there is)" }
	}
	default { No "command '$($c.cmd)' is not one of the Galaxy hand's" }
}
