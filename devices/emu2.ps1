# The laptop's second emulator, emulator-5556 (AVD Test_B), off unless a check needs it (6116ff).
#   kz-device laptop job emu2 [state|start|stop]
# It holds no test role - only the real app C for three-phone checks (README,
# 6302). Left running for days it starved (22.12.2026: load 8.7, its package
# service gone) and made a good part of the laptop's load. Off by default, its data stays.
# `start` runs the laptop's own task EmulatorTestB-einmal (no trigger, so
# nothing starts it by itself) and waits for the package service; `stop` ends it.
# emu1.ps1 calls this file for the first emulator (6816a).
param([string]$Cmd = 'state', [string]$Avd = 'Test_B', [int]$Port = 5556, [string]$Task = 'EmulatorTestB-einmal', [string]$Me = 'emu2')
$ErrorActionPreference = 'Continue'
$adb = 'C:\Android\sdk\platform-tools\adb.exe'
$serial = "emulator-$Port"
$NeedMb = 5500   # measured 29.12.2026: a started emulator took 4.9 GB; the rest is for the laptop
function Proc { Get-CimInstance Win32_Process -Filter "Name like 'qemu-system%'" | Where-Object { $_.CommandLine -match "-avd $Avd" } }
function Ready { "$(& $adb -s $serial shell service check package 2>$null)" -match ': found' }
switch ($Cmd) {
	'state' {
		if (Proc) { "running since $((Proc).CreationDate), package service answers: $(Ready)" } else { 'off' }
	}
	'start' {
		if (Proc) { "already running, package service answers: $(Ready)"; exit 0 }
		# 7186: the Linux VM and the emulators can belong to two checks now; an emulator
		# that takes the last memory would slow the other check into false reds
		$free = [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1KB)
		if ($free -lt $NeedMb) { "error: $free MB of memory free, an emulator needs about $NeedMb - not started. See what else runs: kz-device who, kz-device laptop job linux-vm state"; exit 1 }
		Start-ScheduledTask -TaskName $Task
		$end = (Get-Date).AddMinutes(5)
		while ((Get-Date) -lt $end) {
			Start-Sleep 5
			if ("$(& $adb -s $serial shell getprop sys.boot_completed 2>$null)".Trim() -eq '1' -and (Ready)) { "started; ready. Stop it after the check: $Me stop"; exit 0 }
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
