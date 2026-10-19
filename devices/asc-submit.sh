#!/bin/bash
# The App Store submission of Aregoland (cover sheet 3375, step 3375w):
#   asc-submit status   — per platform the version being prepared, its build,
#                         the newest processed builds and their export answer,
#                         the review submissions and the encryption declaration
#   asc-submit attach   — puts the newest valid build of the version on it and
#                         answers its export compliance (see asc-submit.py)
#   asc-submit countries — the EU only (France once the declaration is approved)
#   asc-submit submit   — price, countries, attach, then hands iOS and macOS to App Review
# The entry itself (texts, pictures, age, review notes) is asc-listing's work;
# App Privacy was entered by hand (3375dt/3375dy).
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
export ASC_KEY_FILE ASC_KEY_ID ASC_ISSUER_ID
python3 "$KZ_SRC/devices/asc-submit.py" "${1:-status}"
