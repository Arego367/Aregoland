#!/bin/bash
# Put the AppImage of a seat's build check on the Linux VM (cover sheet 3381).
# The folder comes from `kz-build-fetch <run>`: devices/ and the built files in
# artifacts/.
#
#   kz-device linux start <folder> install-linux
#
# An AppImage needs no install and no sudo: it goes to
# ~/Applications/aregoland-check.AppImage (the one before it is replaced) and
# is started there by whoever tests. Built without updater signatures.
set -u
f=$(ls "$KZ_SRC"/artifacts/*.AppImage 2>/dev/null | head -n 1)
[ -n "$f" ] || { echo "no artifacts/*.AppImage in the sent folder — fetch the run with kz-build-fetch first"; exit 2; }
mkdir -p "$HOME/Applications"
install -m 755 "$f" "$HOME/Applications/aregoland-check.AppImage" || exit 1
echo "installed $(basename "$f") as $HOME/Applications/aregoland-check.AppImage ($(sha256sum "$HOME/Applications/aregoland-check.AppImage" | cut -d' ' -f1))"
