# The laptop's first emulator, emulator-5554 (AVD Test_A), off unless a check needs it (6816a, Aras Q1933).
#   kz-device laptop job emu1 [state|start|stop]
# Until 26.12.2026 its test app held the role `kind`; Safari on the Mac carries
# that role now. Its data stays: the test app (no role any more) and the real app
# of phone B (README, 6302). It took 4 GB of the laptop's memory day and night.
param([string]$Cmd = 'state')
& (Join-Path $PSScriptRoot 'emu2.ps1') $Cmd 'Test_A' 5554 'EmulatorTestA-einmal' 'emu1'
exit $LASTEXITCODE
