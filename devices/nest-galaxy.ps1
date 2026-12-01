# The test Nest for the Galaxy (cover sheet 4239y, 5665) - card 10 P62 (folder
# sync on Android), P240 (the Nest wakes a closed app) and every Nest point
# walked on the phone.
#
# The Nest-Test VM (nest-test.mshome.net) carries two Nests: the FIRST on 8765
# (paired to the live account of the Linux VM's app, 4237; the one nest-reason
# acts on) and a SECOND on 8766 (devices/nest-second.sh, once the Galaxy's own
# account). Since 5665 the relay goes to the FIRST Nest by default; `second`
# as the second word picks the other one.
# The VM sits on the laptop's Hyper-V network: the laptop reaches it, the Galaxy
# on Wi-Fi does not. The Galaxy hangs on the laptop's USB, so:
#   * `adb reverse tcp:8765 tcp:8765` - the phone's 127.0.0.1:8765 is the
#     laptop's 127.0.0.1:8765;
#   * a small relay on the laptop's loopback 127.0.0.1:8765 passes every
#     connection on to nest-test.mshome.net:8765 (or :8766 with `second`;
#     C:\kz\nest-relay.ps1, started apart from the job, as the job's user -
#     loopback needs no admin). The Windows app on the laptop reaches the same
#     Nest through it as http://127.0.0.1:8765 too.
# In the app on the Galaxy the Nest's address is then http://127.0.0.1:8765
# (Wolke -> Menue -> "Nest hinzufuegen" -> card "Adresse des Nests"). The
# address list travels between an account's devices (4237t, value pot
# nest_endpoints): every device of the first Nest's account uses this ONE
# address - the Linux VM through its own relay (devices/nest-linux-relay.sh).
# The Android app's page is its bundle (http://tauri.localhost), so a plain-http
# Nest is no mixed content; the plugin's network_security_config.xml allows
# cleartext for all but app.aregoland.eu (4239ad).
# Pairing the Galaxy to the first Nest's account: devices/README.md
# "The Galaxy on the first Nest (5665)".
#
#   kz-device laptop start <jobs folder> nest-galaxy on [second]     relay up + adb reverse
#   kz-device laptop start <jobs folder> nest-galaxy status [second] relay, reverse, /nest/health through it
#   kz-device laptop start <jobs folder> nest-galaxy off             both away again
#   kz-device laptop start <jobs folder> nest-galaxy ls       what P62test holds on the phone now
#   kz-device laptop start <jobs folder> nest-galaxy logcat   the phone's last lines about the way to the Nest
#   kz-device laptop start <jobs folder> nest-galaxy folder [n]
#       lays the P62 test folder on the phone: /sdcard/Documents/P62test with
#       a.txt, b.txt, sub/c.txt, and with n > 0 also photos/IMG_0001.jpg ... n files
#       of 1 MB each (random bytes - for timing one round, not for viewing).
#       Again = laid anew (the old P62test goes first).
#   `on` with the relay running towards the other Nest ends it and starts it anew.
#
# SENDING (4239ad): `kz-build-fetch --jobs` lays ~200 KB (every step file); a
# folder that big hung in `kz-device laptop start` for 10+ min twice. Send a folder
# with only this job (mkdir -p x/devices; cp <jobs>/devices/nest-galaxy.ps1
# x/devices/ - 7 KB, `start` answers in seconds), or `send` once and `run <id>
# nest-galaxy <action>` for each action.
# `adb reverse` ends when the cable or adb restarts: then `on` again. The relay
# outlives the job (it is meant to); `off` ends it. A test tool, never shipped (3273c).
param([string]$Action = 'status', [string]$Arg = '')
$ErrorActionPreference = 'Stop'
$Serial = 'RZGL618P50X'
$Port = 8765
$Target = 'nest-test.mshome.net'
# 5665: the FIRST Nest (8765) by default - the live account's, which nest-reason
# acts on; `second` = the second Nest (8766, devices/nest-second.sh).
$TargetPort = if ($Arg -eq 'second') { 8766 } else { 8765 }
$Count = 0
if ($Action -eq 'folder' -and $Arg) { $Count = [int]$Arg }
$Relay = 'C:\kz\nest-relay.ps1'

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'no adb on this laptop'; exit 2 }

$relaySource = @'
# 4239y: 127.0.0.1:PORT -> TARGET:TPORT, one pair of sockets per connection.
# Polled, no script-block callbacks (they would run without a runspace).
$port = PORT; $target = 'TARGET'; $tport = TPORT
$l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
$l.Start()
$pairs = New-Object System.Collections.ArrayList
$accept = $l.AcceptTcpClientAsync()
while ($true) {
  if ($accept.Wait(200)) {
    $c = $accept.Result
    $accept = $l.AcceptTcpClientAsync()
    $t = [System.Net.Sockets.TcpClient]::new()
    try { $t.Connect($target, $tport) } catch { $c.Close(); continue }
    $a = $c.GetStream(); $b = $t.GetStream()
    [void]$pairs.Add(@{ c = $c; t = $t; half = $false; up = $a.CopyToAsync($b); down = $b.CopyToAsync($a) })
  }
  foreach ($p in @($pairs)) {
    # The phone stopped sending: pass that on, keep the answer coming.
    if ($p.up.IsCompleted -and -not $p.half) { try { $p.t.Client.Shutdown([System.Net.Sockets.SocketShutdown]::Send) } catch {}; $p.half = $true }
    # The Nest's side ended: the answer is through, close both.
    if ($p.down.IsCompleted) { [void]$p.up.Wait(500); $p.c.Close(); $p.t.Close(); $pairs.Remove($p) }
  }
}
'@ -creplace 'TPORT', $TargetPort -creplace 'PORT', $Port -creplace 'TARGET', $Target

function Get-RelayProcess {
  @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*nest-relay.ps1*" })
}

# The port the running relay passes on to (its file says it), or 0.
function Get-RelayTargetPort {
  if (-not (Test-Path $Relay)) { return 0 }
  $m = Select-String -Path $Relay -Pattern '\$tport = (\d+)' | Select-Object -First 1
  if ($m) { [int]$m.Matches[0].Groups[1].Value } else { 0 }
}

function Test-Health {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://127.0.0.1:$Port/nest/health"
    "health through the relay: $($r.StatusCode) $($r.Content)"
  } catch { "health through the relay: FAILED ($($_.Exception.Message))" }
}

switch ($Action) {
  'on' {
    $running = Get-RelayProcess
    if ($running -and (Get-RelayTargetPort) -ne $TargetPort) {
      foreach ($p in $running) { Stop-Process -Id $p.ProcessId -Force; "relay to port $(Get-RelayTargetPort) ended (pid $($p.ProcessId))" }
      Start-Sleep -Seconds 1
    }
    if (-not (Get-RelayProcess)) {
      New-Item -ItemType Directory -Force -Path (Split-Path $Relay) | Out-Null
      Set-Content -Path $Relay -Value $relaySource -Encoding UTF8
      $cmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Relay`""
      $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
      "relay started (pid $($r.ProcessId)): 127.0.0.1:$Port -> ${Target}:$TargetPort"
      Start-Sleep -Seconds 2
    } else { "relay already runs (pid $((Get-RelayProcess)[0].ProcessId))" }
    & $adb -s $Serial reverse "tcp:$Port" "tcp:$Port"
    if ($LASTEXITCODE -ne 0) { "adb reverse failed - is the Galaxy ($Serial) on USB and authorized?"; exit 2 }
    "adb reverse: the Galaxy's 127.0.0.1:$Port = the laptop's 127.0.0.1:$Port"
    Test-Health
    "In the app on the Galaxy: Nest address http://127.0.0.1:$Port"
  }
  'off' {
    & $adb -s $Serial reverse --remove "tcp:$Port" 2>$null
    foreach ($p in Get-RelayProcess) { Stop-Process -Id $p.ProcessId -Force; "relay ended (pid $($p.ProcessId))" }
    'off'
  }
  'status' {
    $p = Get-RelayProcess
    if ($p) { "relay runs (pid $($p[0].ProcessId)) -> ${Target}:$(Get-RelayTargetPort)" } else { 'relay does not run' }
    'adb reverse list:'; & $adb -s $Serial reverse --list
    try { $d = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://${Target}:$TargetPort/nest/health"; "Nest VM direct: $($d.StatusCode) $($d.Content)" } catch { "Nest VM direct: FAILED ($($_.Exception.Message))" }
    Test-Health
    # From the phone's own side: toybox nc on its loopback, through adb reverse
    # (the sleep keeps nc's input open - toybox nc quits at its input's end).
    $probe = "(printf 'GET /nest/health HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n'; sleep 2) | nc 127.0.0.1 $Port; echo rc=`$?"
    $phone = (& $adb -s $Serial shell $probe 2>&1) -join ' | '
    "health from the Galaxy (127.0.0.1:$Port): $phone"
  }
  'folder' {
    $dir = '/sdcard/Documents/P62test'
    $sh = "rm -rf $dir; mkdir -p $dir/sub; echo 'P62 a' > $dir/a.txt; head -c 27019 /dev/urandom > $dir/b.txt; echo 'P62 c' > $dir/sub/c.txt"
    if ($Count -gt 0) { $sh += "; mkdir -p $dir/photos; i=1; while [ `$i -le $Count ]; do dd if=/dev/urandom of=$dir/photos/IMG_`$(printf %04d `$i).jpg bs=1048576 count=1 2>/dev/null; i=`$((i+1)); done" }
    & $adb -s $Serial shell $sh
    "laid ${dir}:"; & $adb -s $Serial shell "find $dir -type f | wc -l; du -sh $dir"
  }
  'ls' {
    # The P62 test folder as the phone holds it (every file with its size).
    & $adb -s $Serial shell "cd /sdcard/Documents/P62test 2>/dev/null && find . -type f -not -path './photos/*' -exec ls -l {} \; ; echo photos: `$(ls photos 2>/dev/null | wc -l)" 2>&1
  }
  'logcat' {
    # The phone's last lines about the way to the Nest: WebView console, cleartext, CORS, net errors.
    & $adb -s $Serial logcat -d -t 4000 | Select-String -Pattern 'cleartext|127\.0\.0\.1|CORS|ERR_|chromium|Console|nest' | Select-Object -Last 40 | ForEach-Object { $_.Line }
    'relay connections:'; netstat -an | Select-String ":$Port\s|:$TargetPort\s" | Select-Object -First 15 | ForEach-Object { $_.Line }
  }
  default { "unknown action '$Action' (on [second] | status [second] | off | folder [n] | ls | logcat)"; exit 2 }
}
