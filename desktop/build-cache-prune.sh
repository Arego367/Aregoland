#!/bin/bash
# Bau-Cache-Aufräumen auf dem Bau-Server (Aufgabe 1217).
#
# WOZU. Auf dem Bau-Server liegen alle Bau-Zwischenstände auf EINEM Datenträger
# (`/dev/sdb`, 99 GB) — und seit Aufgabe 1212 liegen dort auch die
# Forgejo-Sicherungen. Die Bau-Caches wachsen nur; es räumte sie nichts auf. Im
# August 2026 waren es 62 GB und noch 19 GB frei; eine Sicherung braucht rund
# 5,6 GB. Läuft der Datenträger voll, scheitert der nächtliche Abzug — still.
# Dieses Skript hält die Caches auf einem Stand, der jeden Bau schnell hält und
# trotzdem Platz lässt.
#
# WAS HIER LIEGT (alles per bind-mount auf /dev/sdb, siehe /etc/fstab):
#   /root/Aregoland          → Quellbaum inkl. desktop/src-tauri/target
#   /root/.rustup            → Rust-Werkzeugketten
#   /root/.cargo             → Paket-Register        (bleibt, klein)
#   /root/.gradle            → Gradle-Caches         (bleibt, klein)
#   /root/.cache/cargo-xwin  → Windows-SDK/CRT       (bleibt, teuer nachzuladen)
#   /opt/android-sdk         → Android-SDK/NDK + Emulator
#
# DIE REGELN — und warum genau die:
#
#  1. `target/**/debug` — goes to the bin once untouched for 7 days.
#     Only `desktop/rust-tests.sh` builds the debug profile (before every
#     release, 1308); it marks the tree on every run, even when nothing was
#     rebuilt. Seven days without a release then cost one cold test build
#     (~2 min). The 7 days also protect a running session by hand.
#
#  2. `target/<tripel>` und `target/release` — fliegen, wenn 45 Tage unberührt.
#     Das sind die eigentlichen Bau-Caches: wird das Ziel gebaut, ist der Ordner
#     frisch. 45 Tage sind reichlich Abstand zur beobachteten Kadenz (Android
#     und Linux mehrmals im Monat, Windows seltener) — ein Ziel, das anderthalb
#     Monate niemand gebaut hat, wird nicht mehr gebaut. Kommt es doch zurück,
#     kostet es einen einmaligen Voll-Bau, keine Korrektheit.
#
#  3. Werkzeugketten in `$RUSTUP_HOME/toolchains`, die NICHT die festgenagelte
#     Fassung sind — fliegen ohne Altersgrenze.
#     Das ist keine Sparmaßnahme, sondern S8: ausgeliefert wird mit der Fassung
#     aus `rust-toolchain.toml`/`toolchain.lock`. Eine zusätzlich herumliegende
#     `stable` ist genau das „was gerade auf dem Rechner liegt", vor dem der
#     Pflock schützen soll. Die festgenagelte Fassung fasst das Skript nie an;
#     fehlte sie, holt rustup sie von selbst wieder — wieder dieselbe.
#     The rustup default is moved onto the pin in the same rule (cover sheet
#     2177): a default on a binned toolchain is fetched again by the next
#     cargo call outside the tree, in whatever version that channel has then.
#
#  4. `system-images` und `emulator` im Android-SDK — fliegen nach 14 Tagen.
#     Der Emulator ist Diagnose-Werkzeug, kein Bau-Bestandteil: kein Workflow
#     und kein Skript ruft ihn auf, er steht in keiner `toolchain.lock` und
#     nichts davon landet je in einer ausgelieferten Datei. Ein Abbild wiegt
#     rund 4 GB. Wer länger daran misst, legt `.behalten` in den Ordner.
#
#  5. Alles andere bleibt: NDK, Build-Tools und Plattformen (in `toolchain.lock`
#     verankert — S8), Gradle, das cargo-Register und der cargo-xwin-Cache.
#     Zusammen unter 6 GB, und jedes Stück davon ist teuer nachzuladen.
#
# P6 — NICHTS WIRD HART GELÖSCHT. Fälliges wandert erst in eine Mülltonne
# (`<Wurzel>/.muelltonne/<datum>/`) und liegt dort 7 Tage. Geleert wird am
# ANFANG jedes Laufs, damit der Platz zu Beginn frei wird und nicht erst am
# Ende. Bei täglichem Lauf steht damit immer eine Woche Rückholzeit zur
# Verfügung. Die Tonne liegt bewusst INNERHALB der jeweiligen Wurzel: nur so ist
# sicher, dass `mv` auf demselben Dateisystem bleibt — ein Wurf über eine
# Dateisystem-Grenze wäre ein Kopiervorgang und würde Platz FRESSEN statt
# freizugeben. Das Skript prüft das vor jedem Wurf und bricht sonst ab.
#
# DER BAU-LOCK. Das Skript nimmt denselben Lock wie deploy/desktop/android
# (`/root/.aregoland-build.lock`) und zwar OHNE zu warten. Läuft gerade ein Bau,
# steigt es sofort und ohne Fehler aus — der nächste Lauf holt es nach. Ein
# Ordner, der einem laufenden Bau unter den Füßen weggezogen wird, gäbe sonst
# einen Fehlschlag, den niemand zuordnen kann.
#
# BEFEHLE
#   build-cache-prune.sh stand       Was liegt da, was wäre fällig (fasst nichts an)
#   build-cache-prune.sh lauf        Tonne leeren, dann Fälliges hineinwerfen
#   build-cache-prune.sh leeren      Nur die Tonne leeren
#   build-cache-prune.sh einrichten  Täglichen systemd-Timer einrichten
#
# Läuft als root auf dem Bau-Server.

set -uo pipefail

# ── Stellschrauben ───────────────────────────────────────────────────────────
REPO_ROOT="${AREGOLAND_REPO:-/root/Aregoland}"
TARGET_DIR="${AREGOLAND_TARGET:-${REPO_ROOT}/desktop/src-tauri/target}"
RUSTUP_DIR="${RUSTUP_HOME:-/root/.rustup}"
SDK_DIR="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_LOCK="${AREGOLAND_BUILD_LOCK:-/root/.aregoland-build.lock}"

TONNE_TAGE="${AREGOLAND_CACHE_TONNE_TAGE:-7}"    # Rückholzeit in der Tonne
DEBUG_TAGE="${AREGOLAND_CACHE_DEBUG_TAGE:-7}"    # Regel 1
TRIPEL_TAGE="${AREGOLAND_CACHE_TRIPEL_TAGE:-45}" # Regel 2
EMU_TAGE="${AREGOLAND_CACHE_EMU_TAGE:-14}"       # Regel 4
# Wie lange auf den Bau-Lock gewartet wird. 0 = gar nicht (so läuft der Timer:
# stört nie einen Bau, der nächste Lauf holt es nach). Wer von Hand aufräumt,
# setzt hier Sekunden und wartet den laufenden Bau ab.
LOCK_WARTEN="${AREGOLAND_CACHE_LOCK_WARTEN:-0}"

HEUTE="$(date +%F)"
TROCKEN=0   # 1 = nur zeigen (Befehl `stand`)

log()  { echo "[bau-cache] $*"; }
warn() { echo "[bau-cache] WARNUNG: $*" >&2; }

# ── Hilfsmittel ──────────────────────────────────────────────────────────────

# Ist in diesem Ordner seit weniger als N Tagen etwas angefasst worden?
# `-quit` bricht beim ersten Treffer ab — kein Durchlauf über 11 GB.
frisch() {   # $1 = Ordner, $2 = Tage
  [ -e "$1" ] || return 1
  [ -n "$(find "$1" -type f -newermt "-$2 days" -print -quit 2>/dev/null)" ]
}

groesse() { du -sh "$1" 2>/dev/null | cut -f1; }

# Die Tonne einer Wurzel. Bewusst INNERHALB der Wurzel — siehe Kopf.
tonne_von() { echo "$1/.muelltonne"; }

# Einen Ordner in die Tonne seiner Wurzel werfen.
rein() {   # $1 = Wurzel, $2 = Pfad, $3 = Grund
  local wurzel="$1" pfad="$2" grund="$3"
  [ -e "$pfad" ] || return 0
  local gr; gr="$(groesse "$pfad")"

  if [ "$TROCKEN" = "1" ]; then
    log "  fällig: ${pfad}  (${gr})  — ${grund}"
    return 0
  fi

  local ziel; ziel="$(tonne_von "$wurzel")/$HEUTE"
  mkdir -p "$ziel" || { warn "$ziel nicht anlegbar — ${pfad} bleibt liegen."; return 1; }

  # Dateisystem-Prüfung: ein Wurf über eine Grenze wäre ein Kopiervorgang und
  # würde Platz fressen statt freigeben. Lieber liegen lassen als das.
  local fs_q fs_z
  fs_q="$(stat -c %d "$pfad" 2>/dev/null)"
  fs_z="$(stat -c %d "$ziel" 2>/dev/null)"
  if [ -z "$fs_q" ] || [ "$fs_q" != "$fs_z" ]; then
    warn "${pfad} und ${ziel} liegen auf verschiedenen Dateisystemen — nicht geworfen (ein mv wäre hier ein Kopiervorgang)."
    return 1
  fi

  # Der Pfad steckt im Namen, damit später erkennbar ist, woher das Stück kam.
  local name; name="$(echo "${pfad#/}" | tr '/' '_')"
  if mv -f "$pfad" "$ziel/$name" 2>/dev/null; then
    log "  → Tonne: ${pfad}  (${gr})  — ${grund}"
  else
    warn "${pfad} ließ sich nicht in die Tonne schieben."
    return 1
  fi
}

# ── Regel 1+2: der target-Baum ───────────────────────────────────────────────
regel_target() {
  [ -d "$TARGET_DIR" ] || { log "kein target-Baum unter ${TARGET_DIR} — übersprungen."; return 0; }
  log "target-Baum: ${TARGET_DIR}"

  # Regel 1 — jedes debug/ im Baum (Host-Profil und je Tripel).
  local d
  while IFS= read -r d; do
    [ -n "$d" ] || continue
    if frisch "$d" "$DEBUG_TAGE"; then
      log "  bleibt: ${d}  ($(groesse "$d"))  — in den letzten ${DEBUG_TAGE} Tagen angefasst"
    else
      rein "$TARGET_DIR" "$d" "Debug-Profil, seit über ${DEBUG_TAGE} Tagen unberührt — nur die Rust-Tests bauen debug, und die liefen so lange nicht"
    fi
  done < <(find "$TARGET_DIR" -mindepth 1 -maxdepth 2 -type d -name debug -not -path "*/.muelltonne/*" 2>/dev/null)

  # Regel 2 — die Ziel-Caches selbst.
  local t name
  for t in "$TARGET_DIR"/*; do
    [ -d "$t" ] || continue
    name="$(basename "$t")"
    case "$name" in
      .muelltonne|debug) continue ;;   # debug hat Regel 1
    esac
    if frisch "$t" "$TRIPEL_TAGE"; then
      log "  bleibt: ${t}  ($(groesse "$t"))  — in den letzten ${TRIPEL_TAGE} Tagen gebaut"
    else
      rein "$TARGET_DIR" "$t" "Ziel seit über ${TRIPEL_TAGE} Tagen nicht gebaut"
    fi
  done
}

# The rustup default follows the pin (cover sheet 2177). Rule 3 bins every
# toolchain that is not the pin — a default left on anything else would be
# downloaded again by the next cargo call outside the tree, at whatever version
# that channel has that day. Called only once the pin is read and both files
# agree, so it never acts where rule 3 does not. Only switches to a pin that is
# already installed: `rustup default` would otherwise download it, and a
# download is not this script's job.
default_folgt_pflock() {   # $1 = pin
  local pin="$1" rustup_bin cur
  rustup_bin="$(command -v rustup 2>/dev/null || echo "${CARGO_HOME:-/root/.cargo}/bin/rustup")"
  [ -x "$rustup_bin" ] || { warn "rustup nicht gefunden — Default bleibt, wie er ist."; return 0; }
  cur="$(RUSTUP_HOME="$RUSTUP_DIR" "$rustup_bin" default 2>/dev/null | awk '{print $1}')"
  if [ "${cur%%-*}" = "$pin" ]; then
    log "  rustup default: ${cur} — folgt dem Pflock"
    return 0
  fi
  if ! ls -d "$RUSTUP_DIR/toolchains/$pin"-* >/dev/null 2>&1 && [ ! -d "$RUSTUP_DIR/toolchains/$pin" ]; then
    warn "rustup default ist '${cur:-<keiner>}', der Pflock ${pin} ist nicht installiert — Default bleibt, wie er ist."
    return 0
  fi
  if [ "$TROCKEN" = "1" ]; then
    log "  fällig: rustup default ${cur:-<keiner>} → ${pin}"
    return 0
  fi
  if RUSTUP_HOME="$RUSTUP_DIR" "$rustup_bin" default "$pin" >/dev/null 2>&1; then
    log "  rustup default: ${cur:-<keiner>} → ${pin}"
  else
    warn "rustup default ${pin} gescheitert — Default bleibt ${cur:-<keiner>}."
  fi
}

# ── Regel 3: nicht festgenagelte Rust-Werkzeugketten ─────────────────────────
regel_rustup() {
  local tc="$RUSTUP_DIR/toolchains"
  [ -d "$tc" ] || { log "keine rustup-Werkzeugketten unter ${tc} — übersprungen."; return 0; }

  # Die festgenagelte Fassung aus dem Quellbaum lesen — NICHT raten. Findet das
  # Skript sie nicht, fasst es hier gar nichts an: lieber Platz verschenken als
  # den Pflock ziehen.
  local pin=""
  [ -f "$REPO_ROOT/rust-toolchain.toml" ] &&
    pin="$(sed -n 's/^[[:space:]]*channel[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$REPO_ROOT/rust-toolchain.toml" | sed -n 1p)"
  local pin_lock=""
  [ -f "$REPO_ROOT/toolchain.lock" ] &&
    pin_lock="$(sed -n 's/^AREGOLAND_TOOLCHAIN_RUST="\([^"]*\)".*/\1/p' "$REPO_ROOT/toolchain.lock" | sed -n 1p)"

  if [ -z "$pin" ] || [ -z "$pin_lock" ]; then
    warn "Rust-Fassung nicht aus rust-toolchain.toml/toolchain.lock lesbar — Werkzeugketten bleiben unangetastet."
    return 0
  fi
  if [ "$pin" != "$pin_lock" ]; then
    warn "rust-toolchain.toml sagt '${pin}', toolchain.lock sagt '${pin_lock}' — Werkzeugketten bleiben unangetastet, bis das jemand geradezieht."
    return 0
  fi

  log "Rust-Werkzeugketten: ${tc}  (festgenagelt: ${pin})"
  default_folgt_pflock "$pin"
  local k name
  for k in "$tc"/*; do
    [ -d "$k" ] || continue
    name="$(basename "$k")"
    if [ "${name#"$pin"-}" != "$name" ] || [ "$name" = "$pin" ]; then
      log "  bleibt: ${name}  ($(groesse "$k"))  — das ist der Pflock"
    else
      rein "$RUSTUP_DIR" "$k" "nicht die festgenagelte Fassung ${pin} — ausgeliefert wird nie damit (S8)"
    fi
  done
}

# ── Regel 4: Emulator-Abbilder ───────────────────────────────────────────────
regel_emulator() {
  [ -d "$SDK_DIR" ] || { log "kein Android-SDK unter ${SDK_DIR} — übersprungen."; return 0; }
  log "Android-SDK: ${SDK_DIR}  (nur Emulator-Teile, NDK/Build-Tools/Plattformen bleiben)"
  local p
  for p in "$SDK_DIR/system-images" "$SDK_DIR/emulator"; do
    [ -e "$p" ] || continue
    if [ -f "$p/.behalten" ]; then
      log "  bleibt: ${p}  ($(groesse "$p"))  — .behalten liegt drin"
    elif frisch "$p" "$EMU_TAGE"; then
      log "  bleibt: ${p}  ($(groesse "$p"))  — in den letzten ${EMU_TAGE} Tagen benutzt"
    else
      rein "$SDK_DIR" "$p" "Emulator ist Diagnose-Werkzeug, kein Bau-Bestandteil; seit über ${EMU_TAGE} Tagen unbenutzt"
    fi
  done
}

# ── Tonne leeren ─────────────────────────────────────────────────────────────
cmd_leeren() {
  local wurzel tonne ordner alter nam sek
  for wurzel in "$TARGET_DIR" "$RUSTUP_DIR" "$SDK_DIR"; do
    tonne="$(tonne_von "$wurzel")"
    [ -d "$tonne" ] || continue
    for ordner in "$tonne"/*; do
      [ -d "$ordner" ] || continue
      if [ -f "$ordner/.behalten" ]; then
        log "Tonne: $(basename "$ordner") bleibt (.behalten)"
        continue
      fi
      # Alter aus dem Ordnernamen (JJJJ-MM-TT) — nicht aus der mtime, die beim
      # Hineinwerfen wandert. Was nicht so heißt, hat das Skript nicht angelegt:
      # liegen lassen und melden, statt es still wegzuwerfen.
      local nam; nam="$(basename "$ordner")"
      if ! [[ "$nam" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
        warn "Tonne: ${ordner} heißt nicht nach einem Datum — nicht angefasst."
        continue
      fi
      local sek; sek="$(date -d "$nam" +%s 2>/dev/null)"
      if [ -z "$sek" ]; then
        warn "Tonne: ${ordner} — Datum nicht lesbar, nicht angefasst."
        continue
      fi
      alter=$(( ( $(date +%s) - sek ) / 86400 ))
      if [ "$alter" -ge "$TONNE_TAGE" ]; then
        if [ "$TROCKEN" = "1" ]; then
          log "Tonne: $(basename "$ordner") ($(groesse "$ordner")) wäre fällig (${alter} Tage alt)"
        else
          log "Tonne leeren: ${ordner} ($(groesse "$ordner"), ${alter} Tage alt)"
          rm -rf "$ordner"
        fi
      else
        log "Tonne: $(basename "$ordner") ($(groesse "$ordner")) bleibt noch $(( TONNE_TAGE - alter )) Tage"
      fi
    done
    rmdir "$tonne" 2>/dev/null
  done
}

platz() { df -h "$TARGET_DIR" 2>/dev/null | tail -1 | awk '{print $4" frei von "$2" ("$5" belegt)"}'; }

# ── Befehle ──────────────────────────────────────────────────────────────────
cmd_lauf() {
  # Der Bau-Lock, ohne Warten: läuft ein Bau, steigen wir sauber aus.
  # Erst prüfen, dann umleiten: ein fehlgeschlagenes `exec`-Umleiten beendet die
  # Shell auf der Stelle — ein `|| { … }` dahinter käme nie zum Zug, und der Lauf
  # stürbe ohne ein Wort.
  if ! ( : > "$BUILD_LOCK" ) 2>/dev/null && [ ! -w "$BUILD_LOCK" ]; then
    warn "Bau-Lock ${BUILD_LOCK} nicht beschreibbar (als root laufen lassen) — Abbruch."
    exit 1
  fi
  exec 9>"$BUILD_LOCK"
  if [ "$LOCK_WARTEN" -gt 0 ]; then
    log "Warte bis zu ${LOCK_WARTEN}s auf den Bau-Lock…"
    if ! flock -w "$LOCK_WARTEN" 9; then
      log "Bau-Lock nach ${LOCK_WARTEN}s nicht frei — nichts angefasst."
      exit 0
    fi
  elif ! flock -n 9; then
    log "Ein Bau läuft gerade (${BUILD_LOCK}) — nichts angefasst, der nächste Lauf holt es nach."
    exit 0
  fi
  { echo "[build-lock] Holder: build-cache-prune.sh, since $(date -Is), pid $$"
    echo "[build-lock] Holds only as long as flock -n 9 9>/root/.aregoland-build.lock fails. If the grab succeeds, the lock is free — whatever stands here and however old the lock file is. Never delete the lock file."
  } > /root/.aregoland-build.owner 2>/dev/null

  log "Platz vorher: $(platz)"
  log "— Tonne leeren (zuerst, damit der Platz gleich frei wird) —"
  cmd_leeren
  log "— Fälliges einsammeln —"
  regel_target
  regel_rustup
  regel_emulator
  log "Platz nachher: $(platz)"
}

cmd_stand() {
  TROCKEN=1
  log "Nur schauen — es wird nichts angefasst."
  log "Platz: $(platz)"
  cmd_leeren
  regel_target
  regel_rustup
  regel_emulator
}

cmd_einrichten() {
  # Die Einheiten liegen als echte Dateien im Repo (desktop/aregoland-bau-cache.*)
  # — nicht hier als Text erzeugt. So sind sie im Quellcode zu sehen und zu
  # prüfen, und der Server bekommt beim nächsten Deploy von selbst die neue
  # Fassung. Server-lokale Infrastruktur ohne Repo-Kopie verschwindet unbemerkt
  # (Lehre aus Support #101).
  local hier; hier="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  local u
  for u in aregoland-bau-cache.service aregoland-bau-cache.timer; do
    [ -f "$hier/$u" ] || { warn "$hier/$u fehlt — Repo unvollständig?"; return 1; }
    install -m 0644 "$hier/$u" "/etc/systemd/system/$u" || return 1
    log "eingespielt: /etc/systemd/system/$u"
  done
  systemctl daemon-reload
  systemctl enable --now aregoland-bau-cache.timer
  log "Timer eingerichtet:"; systemctl list-timers aregoland-bau-cache.timer --no-pager
}

case "${1:-stand}" in
  stand)      cmd_stand ;;
  lauf)       cmd_lauf ;;
  leeren)     cmd_leeren ;;
  einrichten) cmd_einrichten ;;
  *) echo "Befehle: stand | lauf | leeren | einrichten"; exit 1 ;;
esac
