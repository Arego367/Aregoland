#!/bin/bash
# Look at every Aregoland desktop shell's OTA state on this machine without
# touching it (6578): the running Aregoland processes and, per app data
# folder, the active OTA pointer, the floors and the staged folders.
#
#   kz-device linux|mac start <folder> ota-look
set -u
echo "== processes"
ps -axo pid,etime,args 2>/dev/null | grep -i aregoland | grep -v -e grep -e ota-look | cut -c1-200
echo "== OTA folders"
for root in "$HOME/.local/share" "$HOME/Library/Application Support" "$HOME/Library/Containers"; do
	[ -d "$root" ] || continue
	find "$root" -maxdepth 4 -type d -name ota-bundle 2>/dev/null | while read -r d; do
		echo "-- $d"
		for f in active signed-floor manifest-floor; do
			[ -f "$d/$f" ] && echo "   $f: $(cat "$d/$f") ($(date -r "$d/$f" -u +%FT%TZ 2>/dev/null || stat -f %Sm "$d/$f"))"
		done
		ls -la "$d" | sed 's/^/   /'
	done
done
