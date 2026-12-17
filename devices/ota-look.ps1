# Look at every Aregoland desktop shell's OTA state on this machine without
# touching it (6578): running Aregoland processes and, per app data folder,
# the active OTA pointer, the floors and the staged folders.
#
#   kz-device laptop start <folder> ota-look
"== processes"
Get-Process | Where-Object { $_.ProcessName -match 'aregoland' } |
  ForEach-Object { "{0} {1} {2} {3}" -f $_.Id, $_.ProcessName, $_.StartTime, $_.Path }
"== OTA folders"
$roots = @($env:LOCALAPPDATA, $env:APPDATA, (Join-Path $env:LOCALAPPDATA 'Packages'))
foreach ($r in $roots) {
  if (-not (Test-Path $r)) { continue }
  Get-ChildItem -Path $r -Directory -Recurse -Depth 5 -Filter ota-bundle -ErrorAction SilentlyContinue | ForEach-Object {
    $d = $_.FullName
    "-- $d"
    foreach ($f in 'active','signed-floor','manifest-floor') {
      $p = Join-Path $d $f
      if (Test-Path $p) { "   {0}: {1} ({2:u})" -f $f, (Get-Content $p -Raw).Trim(), (Get-Item $p).LastWriteTimeUtc }
    }
    Get-ChildItem $d | ForEach-Object { "   {0} {1:u}" -f $_.Name, $_.LastWriteTimeUtc }
  }
}
"== installed"
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -match 'Aregoland' } | ForEach-Object { "{0} {1} {2}" -f $_.DisplayName, $_.DisplayVersion, $_.InstallDate }
"== manifest from here"
try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 'https://app.aregoland.eu/ota-manifest.json'; "status {0}, {1} bytes" -f $r.StatusCode, $r.RawContentLength } catch { "manifest fetch FAILED: $_" }
"== shell files"
Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Aregoland') -Filter *.exe -ErrorAction SilentlyContinue | ForEach-Object { "{0} {1:u} {2} bytes" -f $_.Name, $_.LastWriteTimeUtc, $_.Length }
$exe = Join-Path $env:LOCALAPPDATA 'Aregoland\aregoland-desktop.exe'
if (Test-Path $exe) {
  $bytes = [System.IO.File]::ReadAllBytes($exe)
  $text = [System.Text.Encoding]::ASCII.GetString($bytes)
  $m = [regex]::Matches($text, '[0-9a-f]{40}') | ForEach-Object { $_.Value } | Sort-Object -Unique | Select-Object -First 6
  "40-hex strings in the shell: $($m -join ' ')"
}
