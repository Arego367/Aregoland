# The Galaxy hand on the laptop (cover sheet 3643): lays devices\hand\kz-hand.ps1
# as C:\kz\hand\kz-hand.ps1, which the laptop's door runs for `hand <...>`
# (kz-hand galaxy|emu1|emu2 ... from KZ), and asks each Android device once.
#
#   kz-device laptop start <jobs folder> hand install
#   kz-device laptop start <jobs folder> hand log
#   kz-device laptop start <jobs folder> hand try <base64 of kz-hand --json ...>
#
# Again = the newer script replaces the old one. ASCII ONLY (3273n).
$ErrorActionPreference = 'Stop'
$dir = 'C:\kz\hand'
switch ($args[0]) {
	'install' {
		New-Item -ItemType Directory -Force -Path $dir | Out-Null
		Copy-Item -Force (Join-Path $env:KZ_SRC 'devices\hand\kz-hand.ps1') (Join-Path $dir 'kz-hand.ps1')
		"hand: laid $dir\kz-hand.ps1"
		foreach ($d in 'galaxy', 'emu1', 'emu2') {
			$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("{`"device`":`"$d`",`"cmd`":`"ping`"}"))
			"$d : $(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'kz-hand.ps1') -B64 $b64)"
		}
	}
	'log' { Get-Content (Join-Path $dir 'galaxy.log') -Tail 40 -ErrorAction SilentlyContinue }
	# one command as a job, for a laptop whose door does not know `hand` yet:
	# the base64 that `devices/hand/kz-hand --json ... | base64` makes
	'try' { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'kz-hand.ps1') -B64 $args[1] }
	default { 'hand install | hand log | hand try <base64>'; exit 2 }
}
