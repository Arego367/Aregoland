#!/usr/bin/env bash
#
# Aufgabe 525 — Regressions-Netz fuer die KERN-ABLAEUFE als Deploy-Gate.
#
# Anlass (518i/518j): Szenario 1 (Anruf/Chat) war ~20x LEISE kaputt — keiner
# merkte es, bis jemand von Hand pruefte. Dieses Skript spielt die vier
# Kern-Ablaeufe — ANRUF, CHAT, GERAETE-ABGLEICH, ANMELDEN — bei JEDEM Push durch.
# In deploy.yml haengt der eigentliche Deploy per `needs` an diesem Lauf: ist hier
# etwas rot, wird NICHT deployt und der Developer bekommt eine KZ-Aufgabe. So
# faengt das Netz "leise kaputt" VOR der naechsten Handy-Version.
#
# Davor laeuft seit 774 Phase 0: Lint (eslint). Gleicher Anlass — der Linter war
# auf main unbemerkt rot, weil ihn kein Gate aufrief. Begruendung siehe dort.
#
# KURATIERT, nicht "alles in tests/": die Liste unten enthaelt NUR Tests, die
# gegen den aktuellen Code verifiziert gruen sind. Veraltete Tests (Test-Rot aus
# alten Refactors — falsche Identity-Form, entfernte Funktionen, Quelltext-Regex
# auf umbenannte Konstanten) gehoeren bewusst NICHT ins Gate, sonst waere es
# dauerhaft rot und damit wertlos. Wer einen Test ergaenzt/entfernt: erst lokal
# `bash tests/core-flows-gate.sh` gruen sehen, dann hier eintragen.
#
# Lokal laufen lassen (gleicher Lauf wie die CI):  bash tests/core-flows-gate.sh
#
# Voraussetzung: Node + Playwright-Browser vorhanden, Vite-Dienst auf :5173
# (Playwright nutzt ihn via reuseExistingServer; sonst startet er ihn selbst).

set -euo pipefail
cd "$(dirname "$0")/.."

# CI=1 aktiviert in playwright.config.ts die CI-Zweige (2 Worker gegen WebRTC-
# CPU-Stau + 2 Retries gegen Rest-Flaky). Beim lokalen Lauf ohne CI bleibt alles
# deterministisch (0 Retries) — strenger, gut zum Pruefen vor dem Eintragen.
export CI=1

echo "==================================================================="
echo " KERN-ABLAUF-GATE  (Anruf · Chat · Geraete-Abgleich · Anmelden)"
echo "==================================================================="

# ── Phase 0: Lint (eslint, deterministisch, Sekunden) ───────────────────────
# Anlass 774: `eslint .` lief nirgends scharf — kein Workflow, kein Gate, und
# `pnpm build` ist nur `tsc --noEmit && vite build`. Darum war der Linter auf main
# unbemerkt rot, und keinem fiel es auf. Ein Pruefwerkzeug, das nie scharf laeuft,
# ist Deko: es verrottet. Genau die "leise kaputt"-Klasse, gegen die dieses Netz
# gebaut ist — also laeuft Lint hier bei JEDEM Push mit.
#
# Zuerst, weil am billigsten: Sekunden statt Minuten und 100% deterministisch
# (kein Browser, kein WebRTC) — dieselbe Fail-Fast-Logik wie Phase 1 vor Phase 2.
#
# STRENGE — nur Fehler blockieren, Warnungen werden geduldet: eslint exitet bei
# Warnungen mit 0, ein --max-warnings bleibt BEWUSST weg. Der Bestand hat 152
# Warnungen; eine Obergrenze wuerde den Deploy an einem einzelnen `prefer-const`
# aufhalten und das Gate nach der Kuratierungs-Regel oben wertlos machen.
#
# Die Fehler-Ebene hat trotzdem echte Zaehne (58 Regeln), gerade fuer Bugs, die
# der Typcheck NICHT sieht: react-hooks/rules-of-hooks (ein Hook hinter einer
# Bedingung → Absturz zur Laufzeit), no-debugger (vergessenes `debugger` ginge
# sonst live), no-constant-binary-expression / no-dupe-else-if /
# no-unsafe-optional-chaining (echte Logik-Fehler) und no-undef in den
# Node-Skripten.
#
# --quiet zeigt nur Fehler. Nicht Kosmetik: das Failure-Issue haengt nur die
# LETZTEN 6000 Zeichen des Logs an (deploy.yml) — ungefiltert wuerden die 152
# Warnungen genau die Fehler aus dem Ausschnitt draengen, wegen derer das Gate
# rot ist. Am Urteil aendert --quiet nichts (Warnungen zaehlen ohnehin nicht).
#
# `pnpm lint` statt `npx eslint`: eine einzige Definition von "Lint"
# (package.json), identisch zum Hand-Lauf. `npx` wuerde eslint bei fehlendem
# node_modules still aus dem Netz nachladen und mit einer FREMDEN Version pruefen.
echo
echo "── Phase 0: Lint (eslint) ──────────────────────────────────────────"
pnpm lint --quiet
echo "Phase 0 gruen."

# ── Phase 1: Smoke-Tests (Node/tsx, deterministisch, schnell) ────────────────
# Logik-Ebene der vier Ablaeufe ohne Browser. Laeuft vor dem Browser-Lauf →
# bricht der billige, 100% verlaessliche Teil, sparen wir uns den teuren
# Browser-Lauf (fail-fast).
SMOKE_TESTS=(
  # CHAT — Ende-zu-Ende-Verschluesselung der Nachrichten (Signal/MLS-Fundament)
  #        + Sicherheitsnummer-Algorithmus (MITM-Schutz, treibt fail-closed)
  tests/mls.smoke.mjs
  tests/mls.fullimpl.smoke.mjs
  tests/safety-number.smoke.mjs
  tests/mls.clientconfig-reload.smoke.mjs
  # GERAETE-ABGLEICH — eigene Cloud, Haus-Wolke, Sync-Logik (LWW/Tombstone)
  tests/cloud-backup-engine.smoke.mjs
  tests/cloud-backup-transfer.smoke.mjs
  tests/space-cloud-crypto.smoke.mjs
  tests/space-cloud-folder-key.smoke.mjs
  tests/space-cloud-folder-key-sync.smoke.mjs
  tests/space-cloud-delegation.smoke.mjs
  tests/space-cloud-delegation-sync.smoke.mjs
  tests/space-cloud-name-key.smoke.mjs
  tests/space-cloud-rejoin-key.smoke.mjs
  tests/space-cloud-upload-path.smoke.mjs
  tests/space-cloud-index-sync.smoke.mjs
  tests/space-access-notify.smoke.mjs
  tests/space-sync-roster.smoke.mjs
  tests/transfer-throttle.smoke.mjs
  tests/task-sender-binding.smoke.mjs
  # ANMELDEN — Menschen-Aufbau, Org-Baum, Kind-Kontakt-Freigabe, Verwalter-Krypto
  tests/menschen-build.smoke.mjs
  tests/org-tree.smoke.mjs
  tests/child-contact-approval.smoke.mjs
  tests/guardian-settings-crypto.smoke.mjs
  tests/guardian-fsk-stale.smoke.mjs
  # ANRUF — Anrufverlauf-/In-Chat-Anruf-Logik
  tests/call-log.smoke.mjs
)

echo
echo "── Phase 1: Smoke-Tests (Node) ─────────────────────────────────────"
for t in "${SMOKE_TESTS[@]}"; do
  echo ">>> $t"
  npx tsx "$t"
done
echo "Phase 1 gruen."

# ── Phase 2: Browser-E2E (Playwright) ────────────────────────────────────────
# Deterministische Specs + die echten WebRTC-Anruf-Tests. Die WebRTC-Tests bauen
# ECHTE Verbindungen ueber einen eigenen Signaling-Server-Subprozess auf — das ist
# genau die Schicht, in der Szenario 1 real brach und die ein reiner Logik-Test
# umgeht. Retries (CI) fangen Rest-Flaky; ein echter Bruch faellt 3x durch → rot.
PLAYWRIGHT_TESTS=(
  # ANRUF — Smoke (ein Kontext) + Edge-Cases + UI + Signal-Konvergenz
  tests/call-e2e.spec.ts
  tests/call-manager.spec.ts
  tests/call-edge-cases.spec.ts
  tests/call-overlay-ui.spec.ts
  tests/video-call-ui.spec.ts
  tests/signal-call-convergence.spec.ts
  # ANRUF — Beschaffung der TURN-Zugangsdaten im Aufbau (Zeitlimit, Fehler-
  # Gedaechtnis, Vorabruf). Ohne Zeitlimit wartete der Aufbau unbegrenzt aufs
  # Netz und der Anruf starb an der Klingel-Frist, statt es ohne TURN zu
  # versuchen. Ohne echtes WebRTC → schnell und deterministisch.
  tests/turn-credentials-fetch.spec.ts
  # ANRUF — echte Zwei-Kontext-/Gruppen-/Reconnect-Anrufe (Signaling+WebRTC)
  tests/call-2ctx-e2e.spec.ts
  tests/group-call-seal.spec.ts
  tests/space-call-reconnect.spec.ts
  # CHAT — Signal-Protokoll, Signal-QA (X3DH/Double-Ratchet/Forward-Secrecy/
  #        TOFU/Identitaets-Stabilitaet), Avatar-Transport,
  #        Kontakt-Teilen-Payload (Unicode-Roundtrip)
  tests/signal-protocol.spec.ts
  tests/signal-qa.spec.ts
  tests/avatar-chunk-transport.spec.ts
  tests/app-runtime.spec.ts
)

# ── Signaling-Server-Abhaengigkeiten sicherstellen ──────────────────────────
# Die echten Zwei-Kontext-/Gruppen-Anruf-Tests (call-2ctx-e2e, group-call-seal)
# starten den Signaling-Server als Host-Subprozess (node signaling-server/server.js)
# — der braucht signaling-server/node_modules (ws, better-sqlite3). Diese liegen
# NICHT in Forgejo (git-ignoriert). Wird der Host-Ordner mal geleert (z.B. ein
# versehentliches `git clean -fdx`, Anlass 568t/572), schlaegt der Server-Start
# mit ERR_MODULE_NOT_FOUND ('ws') fehl und das Gate bliebe dauerhaft rot, bis es
# jemand von Hand bemerkt. Darum hier selbst-heilend nachinstallieren, falls die
# Abhaengigkeiten fehlen. Vorhanden = Sekundenbruchteil (nur ein Datei-Check).
if [ ! -d signaling-server/node_modules/ws ]; then
  echo "→ signaling-server/node_modules fehlt — installiere (npm ci) ..."
  ( cd signaling-server && npm ci )
fi

echo
echo "── Phase 2: Browser-E2E (Playwright) ───────────────────────────────"
npx playwright test "${PLAYWRIGHT_TESTS[@]}" --reporter=line

echo
echo "==================================================================="
echo " KERN-ABLAUF-GATE GRUEN — Anruf · Chat · Geraete-Abgleich · Anmelden"
echo "==================================================================="
