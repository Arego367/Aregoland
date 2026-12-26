# linux-vm.ps1 - the Linux VM on the laptop, asleep since 6816b (Aras Q1903):
# Linux is not checked until its app starts, so the VM costs the laptop memory
# for nothing. It is kept, never deleted, and started for a check that needs it.
#
#   kz-device laptop job linux-vm state   touches nothing: every VM with state,
#                                         memory and what the laptop's start does with it
#   ... linux-vm stop    shuts the guest down cleanly and takes its autostart off
#   ... linux-vm start   starts it; its door answers after about three minutes;
#                        the autostart stays off. `linux-vm stop` ends the check.
#
# Only the VM of the Linux app; the Nest-Test VM is never touched here.
param([string]$What = 'state')
$ErrorActionPreference = 'Stop'
if (@('state', 'stop', 'start') -notcontains $What) { 'usage: linux-vm state | stop | start'; exit 2 }
if (-not (Get-Command Get-VM -ErrorAction SilentlyContinue)) { 'linux-vm: no Hyper-V commands for this account'; exit 3 }

function ShowAll {
	Get-VM | ForEach-Object { '{0} | {1} | memory {2} MB | start {3} | stop {4} | up {5}' -f $_.Name, $_.State, [int]($_.MemoryAssigned / 1MB), $_.AutomaticStartAction, $_.AutomaticStopAction, $_.Uptime }
	$os = Get-CimInstance Win32_OperatingSystem
	'laptop memory free {0} MB of {1} MB' -f [int]($os.FreePhysicalMemory / 1KB), [int]($os.TotalVisibleMemorySize / 1KB)
}

if ($What -eq 'state') {
	ShowAll
	Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -like 'KZ*' } | ForEach-Object { 'task {0} | {1} | {2}' -f $_.TaskName, $_.State, (($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join ' ; ') }
	exit 0
}

$Name = 'Ubuntu-Test'
$vm = Get-VM -Name $Name -ErrorAction SilentlyContinue
if (-not $vm) { "linux-vm: no VM '$Name' on this laptop"; ShowAll; exit 2 }
Set-VM -Name $Name -AutomaticStartAction Nothing

if ($What -eq 'stop') {
	if ($vm.State -ne 'Off') {
		# A clean shutdown by the guest itself; never a power cut, its disk stays whole.
		Stop-VM -Name $Name -Force -ErrorAction Continue
		for ($i = 0; $i -lt 60 -and (Get-VM -Name $Name).State -ne 'Off'; $i++) { Start-Sleep -Seconds 2 }
	}
	ShowAll
	if ((Get-VM -Name $Name).State -ne 'Off') { "linux-vm: $Name did not shut down in 2 minutes - look at it, nothing was forced"; exit 1 }
	"${Name}: off, kept, does not start with the laptop"
	exit 0
}

if ($vm.State -ne 'Running') { Start-VM -Name $Name }
for ($i = 0; $i -lt 60; $i++) {
	if ("$((Get-VM -Name $Name).Heartbeat)" -like 'Ok*') { break }
	Start-Sleep -Seconds 2
}
ShowAll
if ("$((Get-VM -Name $Name).Heartbeat)" -notlike 'Ok*') { "linux-vm: $Name runs, but the guest does not answer yet"; exit 1 }
"${Name}: running; its door (kz-device linux status) answers after about three minutes. End the check with linux-vm stop."
exit 0
