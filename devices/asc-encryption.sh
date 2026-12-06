#!/bin/bash
# The app's encryption declaration in App Store Connect (cover sheet 3375,
# step 3375bt). Aregoland uses standard algorithms not supplied by the OS
# (Signal protocol, MLS, AES-GCM, ECDSA/ECDH P-256 …), no proprietary ones,
# and is offered in France with the ANSSI declaration (dossier 34791764,
# 17.10.2026) — its attestation lies on the Mac at ~/kz/anssi-attestation-*.pdf.
#   asc-encryption status   — the declarations, their state and Apple's code
#   asc-encryption create   — creates the declaration and uploads the attestation
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
export ASC_KEY_FILE ASC_KEY_ID ASC_ISSUER_ID
DOC=$(ls "$HOME"/kz/anssi-attestation-*.pdf 2>/dev/null | sed -n 1p || true)
python3 "$KZ_SRC/devices/asc-encryption.py" "${1:-status}" "$DOC"
