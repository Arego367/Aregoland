#!/bin/bash
# Nachbau eines ausgelieferten Standes — dasselbe Rezept wie der Deploy, in einer
# frischen Umgebung (Deckblatt 1398, S8/R9).
#
#   scripts/nachbau.sh <commit> <stufe> [--variieren] [--ziel dev|app]
#
# Klont <commit> frisch in <stufe>/src, baut ihn mit genau dem Befehl, mit dem der
# Deploy baut (`restart-frontend.sh <ziel> --build-only`), und gibt am Ende den
# Fingerabdruck aus — denselben Wert, den `https://app.aregoland.eu/version.json`
# unter `hash` fuehrt. Stimmen beide ueberein, gehoert das ausgelieferte Buendel
# Byte fuer Byte zu diesem Quellcode. Wie ein Dritter das nachfaehrt: REPRODUCE.md.
#
# Gebaut wird das Ziel `dev` — mit dem Schalter der Test-App fuer `--ziel dev`
# (Vorgabe) und ohne ihn fuer `--ziel app` (3653c, Karte 0.130: dev's Buendel
# traegt den Testmodus, das Store-Buendel nicht; `AREGOLAND_TEST_APP`, den
# `restart-frontend.sh` sonst nach dem Ziel setzt). Sonst geht nichts
# Ziel-Eigenes in den Fingerabdruck ein — `app` legt NACH dem Fingerabdruck nur
# das OTA-Buendel und `version.json` dazu, und beide sind ausgenommen. Aeltere
# Commits kennen den Schalter nicht und bauen beide Male dasselbe.
#
# `--variieren` baut absichtlich unter anderen Bedingungen als der Deploy, damit
# ein Rueckfall auffaellt, statt von der gleichen Umgebung verdeckt zu werden:
#   * andere Uhr — jede JavaScript-Uhr im Bau geht um 400 Tage, 7 h 13 min 17 s
#     vor (Vorlade-Datei unten). Rutscht irgendwo wieder die Systemuhr ins
#     Buendel (985 hat sie herausgenommen), weicht der Wert ab — egal ob sie auf
#     die Millisekunde oder nur aufs Jahr genau eingeht. Die Systemuhr selbst
#     bleibt richtig; TLS und Git sehen die echte Zeit.
#   * andere Zeitzone (UTC+14) und andere Spracheinstellung (POSIX statt UTF-8)
#     — auch fuer tar, das den Fingerabdruck schnuert.
#   * anderer Pfad — die Stufe liegt nicht unter /root/Aregoland; ein absoluter
#     Pfad im Buendel faellt damit auf.
# Ohne den Schalter baut das Skript so neutral wie ein Dritter.
#
# Letzte Zeilen der Ausgabe (die liest der Waechter):
#   nachbau-commit=<40 hex>
#   nachbau-hash=<64 hex>
# Daneben <stufe>/dateien.sha256 — SHA-256 je Datei, damit eine Abweichung sagt,
# WELCHE Datei es ist.
#
# Laeuft ohne root (seit 2981: `restart-frontend.sh --build-only` braucht es
# nicht mehr; der Waechter baut als build-deploy). Ein Dritter nimmt einen
# Wegwerf-Container (REPRODUCE.md).

set -euo pipefail

commit="${1:-}"
stufe="${2:-}"
shift 2 2>/dev/null || true
variieren=""
ziel="dev"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --variieren) variieren="--variieren"; shift ;;
    --ziel) ziel="${2:-}"; shift 2 2>/dev/null || shift ;;
    *) echo "Unbekannter Schalter: $1" >&2; exit 2 ;;
  esac
done

[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Verwendung: $0 <commit, 40 hex> <stufe> [--variieren] [--ziel dev|app]" >&2; exit 2; }
[[ -n "$stufe" && "$stufe" == /* ]] || { echo "Die Stufe muss ein absoluter Pfad sein." >&2; exit 2; }
case "$ziel" in
  dev) test_app=1 ;;
  app) test_app=0 ;;
  *) echo "Das Ziel ist dev oder app, nicht '$ziel'." >&2; exit 2 ;;
esac

repo="${AREGOLAND_REPO:-https://forgejo.aregoland.de/aregoland/aregoland.git}"

# tar schreibt die Datei-Rechte mit in den Fingerabdruck, und die Rechte der
# gebauten Dateien kommen aus der umask. Der Bau-Server baut mit 022; wer mit 002
# baut, bekommt denselben Inhalt und trotzdem einen anderen Wert.
umask 022

rm -rf "$stufe"
mkdir -p "$stufe"
echo "→ Klone $repo @ $commit nach $stufe/src ..."
git clone -q --no-checkout "$repo" "$stufe/src"
git -C "$stufe/src" checkout -q --detach "$commit"
[[ "$(git -C "$stufe/src" rev-parse HEAD)" == "$commit" ]] || { echo "Checkout steht nicht auf $commit." >&2; exit 1; }

# 2981: commits before 43cdfef9 refuse `--build-only` without root unless a
# signer is named. A rebuild never signs and never publishes, so in this
# throwaway copy only that one refusal is switched off — the build itself, and
# so the fingerprint, stays exactly the commit's. Exactly one line or none
# (newer commits allow it themselves); anything else is a stop.
if [[ $EUID -ne 0 ]]; then
  alt='^if \[\[ \$EUID -ne 0 \]\] && ! \[\[ "\$MODE" == "build" && -n "\$\{AREGOLAND_SIGNER:-\}" \]\]; then$'
  n="$(grep -cE "$alt" "$stufe/src/restart-frontend.sh" || true)"
  case "$n" in
    0) ;;
    1) sed -i -E "s/$alt/if false; then  # nachbau.sh: build-only without root (2981)/" "$stufe/src/restart-frontend.sh"
       echo "→ Alter Stand: Root-Sperre von --build-only in der Wegwerf-Kopie abgeschaltet (2981)." ;;
    *) echo "restart-frontend.sh traegt die alte Root-Sperre ${n}-mal — nicht eindeutig." >&2; exit 1 ;;
  esac
fi

if [[ "$variieren" == "--variieren" ]]; then
  # Die Vorlade-Datei liegt NEBEN dem Checkout, nicht darin — sie darf nicht ins
  # Buendel geraten und den Vergleich selbst verfaelschen.
  cat > "$stufe/uhr-verschieben.mjs" <<'MJS'
const VERSATZ_MS = ((400 * 24 + 7) * 60 + 13) * 60 * 1000 + 17 * 1000;
const EchtesDatum = Date;
function VerschobenesDatum(...args) {
  if (!new.target) return new EchtesDatum(EchtesDatum.now() + VERSATZ_MS).toString();
  return args.length === 0 ? new EchtesDatum(EchtesDatum.now() + VERSATZ_MS) : new EchtesDatum(...args);
}
VerschobenesDatum.prototype = EchtesDatum.prototype;
VerschobenesDatum.now = () => EchtesDatum.now() + VERSATZ_MS;
VerschobenesDatum.parse = EchtesDatum.parse;
VerschobenesDatum.UTC = EchtesDatum.UTC;
globalThis.Date = VerschobenesDatum;
MJS
  export NODE_OPTIONS="--import=file://$stufe/uhr-verschieben.mjs${NODE_OPTIONS:+ $NODE_OPTIONS}"
  export TZ="Pacific/Kiritimati"
  export LANG="C" LC_ALL="C"
  unset LANGUAGE
  # Beweis, dass die Verschiebung greift — sonst waere ein gruener Vergleich nichts wert.
  jetzt_node="$(node -e 'process.stdout.write(String(Math.floor(Date.now()/1000)))')"
  jetzt_echt="$(date +%s)"
  (( jetzt_node - jetzt_echt > 399 * 86400 )) || { echo "Uhr-Verschiebung greift nicht (node $jetzt_node, echt $jetzt_echt)." >&2; exit 1; }
  echo "→ Variiert: Node-Uhr $(node -e 'process.stdout.write(new Date().toISOString())'), TZ=$TZ, LC_ALL=$LC_ALL, Pfad $stufe/src"
fi

# Der Deploy baut mit genau diesem Aufruf (deploy.yml, Schritt „Beide Oberflächen
# auf dem Bau-Server bauen"). Kein eigener Nachbau des Rezepts hier — ein
# zweites Rezept wuerde neben dem ersten auseinanderlaufen (A22).
# Ausgang 90 heisst dort „gebaut, aber nicht signiert" — ein Nachbau hat den
# Signier-Schluessel nie, und in den Fingerabdruck geht keine Signatur ein.
rc=0
( cd "$stufe/src" && AREGOLAND_TEST_APP="$test_app" ./restart-frontend.sh dev --build-only ) || rc=$?
[[ "$rc" -eq 0 || "$rc" -eq 90 ]] || { echo "Bau scheiterte (Ausgang $rc)." >&2; exit "$rc"; }

hash="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["hash"])' "$stufe/src/dist-dev/version.json")"
[[ "$hash" =~ ^[0-9a-f]{64}$ ]] || { echo "Kein Fingerabdruck in dist-dev/version.json." >&2; exit 1; }

# Je Datei, fuer die Diagnose — dieselbe Auswahl wie der Fingerabdruck.
( cd "$stufe/src/dist-dev" && find . -type f ! -path './bundles/*' ! -name version.json -print0 \
    | LC_ALL=C sort -z | xargs -0 sha256sum ) > "$stufe/dateien.sha256"

echo "nachbau-ziel=$ziel"
echo "nachbau-commit=$commit"
echo "nachbau-hash=$hash"
