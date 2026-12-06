#!/bin/bash
# Apple's answer to a notarization handed in by mac-direct (cover sheet 3375).
# No argument: the last 10 submissions of the account. With a submission id:
# its status; once accepted the kept disk image is stapled, checked with
# spctl and comes back as result/<name>.dmg — the file that goes on our site
# (desktop/mac-release.sh, with the SHA-256 printed here).
# A second argument names the disk image for a submission whose file was not
# kept (the first one, handed in before 3375 split submit and check).
set -uo pipefail
. "$KZ_SRC/devices/apple-common.sh"
set +e
if [ $# -eq 0 ]; then notary history 2>&1 | sed -n 1,40p; exit 0; fi
if [ $# -ge 2 ] && ! ls "$NOTARY/$1"/* >/dev/null 2>&1; then
	case "$2" in "$HOME"/kz/runs/*.dmg) mkdir -p "$NOTARY/$1" && cp "$2" "$NOTARY/$1/" ;; *) echo "only a .dmg under ~/kz/runs"; exit 2 ;; esac
fi
notary_check "$1"; rc=$?
if [ "$rc" -eq 0 ]; then
	cp "$NOTARY/$1"/* "$KZ_RESULT/" && echo "download: $(ls "$KZ_RESULT" | grep '\.dmg$')"
	# The hash desktop/mac-release.sh insists on before it publishes.
	shasum -a 256 "$NOTARY/$1"/*.dmg
fi
exit "$rc"
