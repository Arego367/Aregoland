#!/bin/bash
# Look at the Mac's memory without touching anything (5112):
#
#   kz-device mac start <folder> mac-memory-look
#
# 5092k/5081: macOS showed „Dein System hat keinen Programmspeicher mehr."
# while its list named only the test app (~0.4–0.7 GB) and Safari (~0.6 GB) —
# the window lists apps, not the processes that hold the memory. This prints
# the pressure, the swap, the memory figures and the processes with the
# largest resident size, so the holder is named. Ends nothing, starts nothing.
set -u
echo "--- hw"; sysctl -n hw.memsize | awk '{printf "RAM %.1f GiB\n", $1/1073741824}'
echo "--- swap"; sysctl -n vm.swapusage
echo "--- memory_pressure"; memory_pressure 2>/dev/null | tail -12
echo "--- vm_stat"; vm_stat | sed -n 1,25p
echo "--- top 30 by resident size (rss KiB)"
ps -axo pid,etime,rss,vsz,comm | sort -k3 -nr | sed -n 1,30p | cut -c1-200
echo "--- footprint (top 15)"
top -l 1 -o mem -n 15 -stats pid,command,mem,cmprs,time 2>/dev/null | tail -17
echo "--- swapfiles"; ls -la /System/Volumes/VM 2>/dev/null | tail -20
echo "--- jetsam/memory lines of the last 2 h"
log show --last 2h --style compact --predicate 'eventMessage CONTAINS[c] "memorystatus" OR eventMessage CONTAINS[c] "low swap" OR eventMessage CONTAINS[c] "jetsam"' 2>/dev/null | tail -30 | cut -c1-250
