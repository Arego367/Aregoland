# Switch the Store package's autostart off or on the way the app itself does
# it (597eu, card 0 P59) — without a person clicking in the app:
#
#   kz-device laptop start <folder> msix-autostart off|on
#
# The app's „Mit dem PC starten" runs PowerShell from inside its package and
# calls Windows' StartupTask API (desktop/src-tauri/src/background.rs
# set_startup_task). This job runs the same lines inside the installed test
# package (Invoke-CommandInDesktopPackage — the package's own identity, as
# the app has it) and reads the task's state from the registry before and
# after: 2 = on, anything else = off (Disable() writes 1). Needs the test package from install-msix.
$ErrorActionPreference = 'Continue'
$was = if ($args.Count -ge 1) { $args[0] } else { '' }
if ($was -ne 'off' -and $was -ne 'on') { 'usage: msix-autostart off|on'; exit 2 }
$paket = Get-AppxPackage -Name 'Aregoland.Test' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $paket) { 'no test package installed: run install-msix <run> first'; exit 2 }
$schluessel = "HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData\$($paket.PackageFamilyName)\AregolandAutostart"
function Zustand { $s = (Get-ItemProperty $schluessel -ErrorAction SilentlyContinue).State; if ($null -eq $s) { 'none' } else { $s } }
"before: State=$(Zustand)"

# The same PowerShell the app runs (background.rs startup_task_script).
$change = if ($was -eq 'on') { '$state = Await ($task.RequestEnableAsync()) ([Windows.ApplicationModel.StartupTaskState])' } else { '$task.Disable(); $state = $task.State' }
$befehl = "`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Runtime.WindowsRuntime; `$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { `$_.Name -eq 'AsTask' -and `$_.GetParameters().Count -eq 1 -and `$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation``1' })[0]; function Await(`$op, `$type) { `$t = `$asTask.MakeGenericMethod(`$type).Invoke(`$null, @(`$op)); `$t.Wait(-1) | Out-Null; `$t.Result }; [Windows.ApplicationModel.StartupTask,Windows.ApplicationModel,ContentType=WindowsRuntime] | Out-Null; `$task = Await ([Windows.ApplicationModel.StartupTask]::GetAsync('AregolandAutostart')) ([Windows.ApplicationModel.StartupTask]); $change; Write-Output `$state"
$kodiert = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($befehl))
Invoke-CommandInDesktopPackage -PackageFamilyName $paket.PackageFamilyName -AppId 'Aregoland' -Command 'powershell.exe' -Args "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $kodiert"
# The command runs on its own; give it a moment, then read again.
for ($i = 0; $i -lt 20; $i++) {
	Start-Sleep -Seconds 1
	$jetzt = Zustand
	if (($was -eq 'off' -and "$jetzt" -ne '2' -and "$jetzt" -ne 'none') -or ($was -eq 'on' -and "$jetzt" -eq '2')) { break }
}
"after: State=$(Zustand) (wanted ${was}: $(if ($was -eq 'on') { '2' } else { 'not 2' }))"
$z = "$(Zustand)"
if (($was -eq 'off' -and $z -ne '2' -and $z -ne 'none') -or ($was -eq 'on' -and $z -eq '2')) { exit 0 } else { exit 1 }
