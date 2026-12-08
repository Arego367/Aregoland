#!/bin/bash
# The App Store entry of Aregoland (cover sheet 3375, steps 3375w/3375do):
#   asc-listing status            — what App Store Connect holds: versions,
#                                   texts per language, category, age rating,
#                                   screenshot sets, review details
#   asc-listing apply [shots-dir] — enters the texts, category, age rating,
#                                   review notes and the screenshots (shots-dir:
#                                   iphone-*.png / ipad-*.png / mac-*.png)
#   asc-listing review-phone <nr> — the App Review contact phone on every
#                                   version (6089); the number is never kept here
# The wording stands in asc-listing.json beside this file (approved by Aras,
# 3375at/3375do); the App Privacy answers have no API — they are entered by hand.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
export ASC_KEY_FILE ASC_KEY_ID ASC_ISSUER_ID
python3 "$KZ_SRC/devices/asc-listing.py" "${1:-status}" "${2:-}"
