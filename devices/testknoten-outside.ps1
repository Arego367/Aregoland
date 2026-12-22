# testknoten-outside — GET the test node's house line from the laptop's own
# network (5793): HTTP code and the first bytes. TLS is checked by Windows;
# a name or trust fault ends in an exception, which is printed.
# 502 while the node is unpaired; the house-line JSON once it is paired (5794).
$url = 'https://aregoland.de/testknoten123/house-line'
"host: $env:COMPUTERNAME · $url"
try {
  $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 20
  "http $($r.StatusCode)"
  $r.Content.Substring(0, [Math]::Min(300, $r.Content.Length))
} catch {
  $resp = $_.Exception.Response
  if ($resp) { "http $([int]$resp.StatusCode) (TLS ok, answer is an error code)" }
  else { "fault: $($_.Exception.Message)" }
}
