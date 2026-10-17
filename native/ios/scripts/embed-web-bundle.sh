#!/bin/bash
# Xcode „Run Script" build phase of the Apple shell (cover sheets 2711, 3375).
#
# Puts into the app bundle what the shell shares with the Tauri build, read
# from where Tauri keeps it — never a copy in this folder:
#   web/                           the repo's dist/ (run `pnpm exec vite build --outDir dist` first)
#   ipc-shim.js                    native/shared/ipc-shim.js (the same file Android uses)
#   content-security-policy.txt    app.security.csp from desktop/src-tauri/tauri.conf.json
#   de.lproj/Localizable.strings   the push lines (3375aa): the plugin's Android strings
#                                  wakeup.xml + calls.xml, the keys APNs names
# plutil reads JSON on macOS; no jq on a stock Mac.
set -euo pipefail
REPO_ROOT="$(cd "${SRCROOT}/../.." && pwd)"
DEST="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}"
[[ -f "${REPO_ROOT}/dist/index.html" ]] || { echo "error: ${REPO_ROOT}/dist/index.html missing — run vite build first"; exit 1; }
rm -rf "${DEST}/web"
# On a fresh Mac build the Resources folder does not exist yet before this phase.
mkdir -p "${DEST}"
cp -R "${REPO_ROOT}/dist" "${DEST}/web"
cp "${REPO_ROOT}/native/shared/ipc-shim.js" "${DEST}/ipc-shim.js"
plutil -extract app.security.csp raw -o "${DEST}/content-security-policy.txt" "${REPO_ROOT}/desktop/src-tauri/tauri.conf.json"
mkdir -p "${DEST}/de.lproj"
python3 - "${REPO_ROOT}/desktop/tauri-plugin-aregolandnative/android/src/main/res/values" "${DEST}/de.lproj/Localizable.strings" <<'PY'
import sys, xml.etree.ElementTree as ET
src, out = sys.argv[1:3]
lines = []
for name in ("wakeup.xml", "calls.xml"):
    for s in ET.parse(f"{src}/{name}").getroot().iter("string"):
        text = (s.text or "").replace("\\", "\\\\").replace('"', '\\"').replace("%1$s", "%@")
        lines.append(f'"{s.get("name")}" = "{text}";')
open(out, "w", encoding="utf-8").write("\n".join(lines) + "\n")
PY
