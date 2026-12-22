# The laptop's second emulator, emulator-5556 (AVD Test_B), off unless a check needs it (6116ff).
#   kz-device laptop job emu2 [state|start|stop]
# It holds no test role - only the real app C for three-phone checks (README,
# 6302). Left running for days it starved (22.12.2026: load 8.7, its package
# service gone) and made a good part of the laptop's load. Off by default, its data stays.
# `start` runs the laptop's own task EmulatorTestB-einmal (no trigger, so
# nothing starts it by itself) and waits for the package service; `stop` ends it.
param([string]$Cmd = 'state')
$ErrorActionPreference = 'Continue'
$adb = 'C:\Android\sdk\platform-tools\adb.exe'
$serial = 'emulator-5556'
function Proc { Get-CimInstance Win32_Process -Filter "Name like 'qemu-system%'" | Where-Object { $_.CommandLine -match '-avd Test_B' } }
function Ready { "$(& $adb -s $serial shell service check package 2>$null)" -match ': found' }
switch ($Cmd) {
	'state' {
		if (Proc) { "running since $((Proc).CreationDate), package service answers: $(Ready)" } else { 'off' }
	}
	'start' {
		if (Proc) { "already running, package service answers: $(Ready)"; exit 0 }
		Start-ScheduledTask -TaskName 'EmulatorTestB-einmal'
		$end = (Get-Date).AddMinutes(5)
		while ((Get-Date) -lt $end) {
			Start-Sleep 5
			if ("$(& $adb -s $serial shell getprop sys.boot_completed 2>$null)".Trim() -eq '1' -and (Ready)) { "started; ready. Stop it after the check: emu2 stop"; exit 0 }
		}
		'error: not ready after 5 min'; exit 1
	}
	'stop' {
		if (-not (Proc)) { 'off already'; exit 0 }
		& $adb -s $serial emu kill
		for ($i = 0; $i -lt 12 -and (Proc); $i++) { Start-Sleep 3 }
		if (Proc) { 'error: still running after 36 s'; exit 1 }
		'stopped; its data stays'
	}
	default { "error: state, start or stop - not '$Cmd'"; exit 2 }
}
