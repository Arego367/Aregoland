#!/bin/bash
# Wächter über die Datensicherung (Aufgabe 1095, beauftragt in 1095n).
#
# WOZU: Der Exit-Code von `pruefen` war längst da — nur saß niemand in dem Raum,
# in dem er ruft. Genau dieses Deckblatt gibt es, weil eine kaputte Sicherung
# **sieben Wochen** still war. Die wöchentliche Wartung kann das nicht auffangen:
# sie hat Prio -2, verfallene Termine sind ausdrücklich gewollt (bei Deckblatt
# 875 verfielen drei in Folge, 23 Tage), und der Eingang ist nach spätestens
# 7 Tagen leer. Ein Schutz, den jemand von Hand anstoßen muss, ist keiner (S12);
# ein Sicherheits-Versprechen ohne Beweis ist Werbung (S7).
#
# WO ES LÄUFT: täglich per Cron auf dem Forgejo-/Bau-Server — der einzigen
# Maschine, die ALLE zu prüfenden Stellen sieht:
#   * den Eingang des Benutzers `aregoland-backup` (kommt vom App-Server noch
#     etwas an?) — das ist der Fall dieses Deckblatts; und seit 2728 auch, ob
#     die App-Datenbank darin ist und der Lauf dort ohne Fehler endete. Das
#     sagt der Absender mit jeder Lieferung (`<name>.stand`), denn hier kann
#     niemand entschlüsseln: 34 Nächte lang kam nur das Geheimnis-Paket an,
#     und „frisch angekommen" hieß hier „in Ordnung";
#   * die eigenen lokalen `.cms` (veralten sie, weil `sichern` hier scheitert,
#     läuft auch das Aufräumen nicht mehr und Abgelaufenes liegt über der
#     Frist — der R6-Teil);
#   * ob die installierte Annahme-Stelle noch die Fassung aus dem Checkout ist.
#     Sie ist eine KOPIE (der Benutzer `aregoland-backup` darf den Checkout
#     nicht lesen, sein erzwungener SSH-Befehl zeigt auf eine eigene Datei) und
#     zieht darum mit keinem Deploy nach. In ihr sitzt die R6-Frist des
#     Eingangs — eine alte Fassung hielte still eine andere Frist, als Repo und
#     Doku zusagen. Diese Abweichung meldet der Wächter unter einem EIGENEN
#     Titel: sie ist kein Ausfall der Sicherung, und die Meldung soll sagen, was
#     zu tun ist (`nachziehen`), statt „es wird nicht gesichert" zu behaupten.
#   * the Forgejo backup folder on the data volume — only whether anything
#     there is past its period (`forgejo-backup.sh pruefen`, 1368) — and, like
#     the inbox, whether its installed copy is still the checkout's version.
#
# WAS ES NICHT TUT: entschlüsseln. Hier liegt nur das Zertifikat; der private
# Schlüssel bleibt allein auf der KZ. Geprüft werden Vorhandensein, Alter, Form
# und Frist. Die echte Rückhol-Probe bleibt im Wartungs-Schritt, wo der
# Schlüssel liegt.
#
# WIE GEMELDET WIRD: über die vorhandene CI-Melde-Stelle
# `.forgejo/scripts/report-failure.py` — ein Forgejo-Issue im Code-Repo, dessen
# Titel mit `[…-Failure]` beginnt. Der KZ-Poller macht daraus automatisch eine
# Aufgabe `Fehler #…` an den Developer mit Prio 1. Nichts Neues erfunden (A13),
# keine neue Abhängigkeit (P2), und an der KZ ist dafür nichts zu ändern.
# Die Melde-Stelle bringt das „kein Dauerfeuer" schon mit: bei einem bereits
# OFFENEN Issue mit demselben Titel hängt sie nur einen Kommentar an. Deshalb
# ist der Titel hier **fest** — kein Datum, keine Zahl. Ein geschlossenes Issue
# zählt bewusst nicht: fällt die Sicherung nach einer Reparatur wieder um, soll
# ein neues aufgehen, statt still im Verlauf eines erledigten zu verschwinden.
#
# WAS ES BEWUSST NICHT ABDECKT: den Ausfall dieser Maschine selbst. Dann ist
# Forgejo mit weg, und das ist ohnehin laut (Entscheidung 1095n). Bleibt die
# kleinere Lücke, dass jemand den Cron-Eintrag entfernt — dagegen prüft der
# Wartungs-Schritt „Datensicherung nachprüfen" zusätzlich, ob dieser Wächter
# überhaupt noch eingetragen ist.
#
# BEFEHLE
#   backup-waechter.sh wachen     Prüfen und bei Problem melden (das macht der Cron)
#   backup-waechter.sh probe      Wie `wachen`, meldet aber NICHT — zeigt nur den Befund
#   backup-waechter.sh kopie      Nur den Vergleich Kopien ↔ Checkout, Exit 1 bei Abweichung
#   backup-waechter.sh nachziehen Abweichende Kopien aus dem Checkout installieren, danach neu vergleichen
#   backup-waechter.sh melde-test Legt eine Test-Meldung an (Nachweis, dass der Weg trägt)
#   backup-waechter.sh einrichten Täglichen Cron-Eintrag setzen
#
# Läuft als root auf dem Forgejo-Server.

set -uo pipefail

CHECKOUT="${AREGOLAND_CHECKOUT:-/root/Aregoland}"
BACKUP_USER="${AREGOLAND_BACKUP_USER:-aregoland-backup}"
ANNAHME="${AREGOLAND_ANNAHME:-/home/$BACKUP_USER/backup-annehmen.sh}"
# Die Fassung, die dort liegen SOLL — der Checkout, den jeder Deploy nachzieht.
ANNAHME_QUELLE="${AREGOLAND_ANNAHME_QUELLE:-$CHECKOUT/deploy/backup-annehmen.sh}"
SICHERN="${AREGOLAND_SICHERN:-$CHECKOUT/deploy/backup-secrets.sh}"
# The installed copy of `deploy/forgejo-backup.sh` (what cron calls), 1368 —
# a copy for the same reason as the inbox: no deploy updates it, so it is
# compared against the checkout exactly like the inbox.
FORGEJO_SICHERUNG="${AREGOLAND_FORGEJO_SICHERUNG:-/usr/local/sbin/forgejo-backup}"
FORGEJO_SICHERUNG_QUELLE="${AREGOLAND_FORGEJO_SICHERUNG_QUELLE:-$CHECKOUT/deploy/forgejo-backup.sh}"
FORGEJO_SICHERUNG_BESITZER="${AREGOLAND_FORGEJO_SICHERUNG_BESITZER:-root}"
MELDER="${AREGOLAND_MELDER:-$CHECKOUT/.forgejo/scripts/report-failure.py}"
GEHEIMNISSE="${AREGOLAND_FORGEJO_ENV:-$CHECKOUT/secrets/forgejo.env}"

# Fest, ohne Datum — nur so erkennt die Melde-Stelle die Wiederholung.
TITEL="[Backup-Failure] The data backup is not in order"
TITEL_KOPIE="[Backup-Failure] The intake point differs from the repo"
TITEL_KOPIE_FORGEJO="[Backup-Failure] The Forgejo backup differs from the repo"

log() { echo "[$(date '+%F %T')] [watchdog] $*"; }

# ── Die zwei Seiten prüfen ───────────────────────────────────────────────────
# Sammelt die Beanstandungen in $BEFUND und liefert 1, wenn etwas nicht stimmt.
BEFUND=""
pruefe_beide() {
  BEFUND=""
  local schlecht=0 ausgabe rc

  if [ -x "$ANNAHME" ]; then
    ausgabe=$(runuser -u "$BACKUP_USER" -- "$ANNAHME" pruefen 2>&1); rc=$?
    if [ "$rc" -ne 0 ]; then
      BEFUND="${BEFUND}**Inbox (what the app server delivers):**\n\`\`\`\n${ausgabe}\n\`\`\`\n\n"
      schlecht=1
    fi
  else
    BEFUND="${BEFUND}**Inbox:** intake point \`$ANNAHME\` is missing or not executable.\n\n"
    schlecht=1
  fi

  if [ -x "$SICHERN" ]; then
    ausgabe=$("$SICHERN" pruefen 2>&1); rc=$?
    if [ "$rc" -ne 0 ]; then
      BEFUND="${BEFUND}**This machine's own backup (signing secrets):**\n\`\`\`\n${ausgabe}\n\`\`\`\n\n"
      schlecht=1
    fi
  else
    BEFUND="${BEFUND}**Own backup:** \`$SICHERN\` is missing or not executable.\n\n"
    schlecht=1
  fi

  # The Forgejo backup folder: only its period is checked here — whether a
  # package arrives is watched on CC, which pulls it into the bucket. An old
  # copy without `pruefen` would take the word as `sichern` and pack a second
  # backup, so it is asked only once it knows the command.
  if [ -x "$FORGEJO_SICHERUNG" ] && grep -q '^  pruefen)' "$FORGEJO_SICHERUNG"; then
    ausgabe=$("$FORGEJO_SICHERUNG" pruefen 2>&1); rc=$?
    if [ "$rc" -ne 0 ]; then
      BEFUND="${BEFUND}**Forgejo backup folder:**\n\`\`\`\n${ausgabe}\n\`\`\`\n\n"
      schlecht=1
    fi
  else
    BEFUND="${BEFUND}**Forgejo backup:** \`$FORGEJO_SICHERUNG\` is missing or an old copy without \`pruefen\` — install \`deploy/forgejo-backup.sh\` again.\n\n"
    schlecht=1
  fi

  return "$schlecht"
}

# ── Die installierte Kopie gegen den Checkout ────────────────────────────────
# Sammelt in $KOPIE_BEFUND und liefert 1 bei jeder Abweichung: Inhalt (Hash),
# Besitzer oder Rechte. Der Besitzer zählt mit, weil eine Kopie, die root
# gehört, zwar läuft, aber beim nächsten Nachziehen per Hand leicht mit
# falschen Rechten liegen bleibt — `nachziehen` stellt alle drei zugleich her.
KOPIE_BEFUND=""
KOPIE_DIFF=""
# Which copy is meant (1368: there are two). `kopie_waehlen annahme|forgejo`
# sets the installed path, its source in the checkout, owner, mode, what it
# carries, and the title its report goes under.
K_IST="" K_SOLL="" K_BESITZER="" K_RECHTE="" K_NAME="" K_TRAEGT="" K_TITEL=""
kopie_waehlen() {
  case "$1" in
    annahme)
      K_IST="$ANNAHME" K_SOLL="$ANNAHME_QUELLE" K_BESITZER="$BACKUP_USER" K_RECHTE=700
      K_NAME="The intake point" K_TRAEGT="the R6 period of the inbox" K_TITEL="$TITEL_KOPIE" ;;
    forgejo)
      K_IST="$FORGEJO_SICHERUNG" K_SOLL="$FORGEJO_SICHERUNG_QUELLE" K_BESITZER="$FORGEJO_SICHERUNG_BESITZER" K_RECHTE=755
      K_NAME="The Forgejo backup" K_TRAEGT="the period of the Forgejo backup folder" K_TITEL="$TITEL_KOPIE_FORGEJO" ;;
    *) return 1 ;;
  esac
}
KOPIEN="annahme forgejo"

pruefe_kopie() {
  KOPIE_BEFUND=""
  KOPIE_DIFF=""
  local soll ist besitzer rechte
  if [ ! -f "$K_SOLL" ]; then
    KOPIE_BEFUND="\`$K_SOLL\` is missing in the checkout — what to compare against is not there. The checkout is not on \`main\`, or the file was moved in the repo (then this path belongs changed here too)."
    return 1
  fi
  if [ ! -f "$K_IST" ]; then
    KOPIE_BEFUND="$K_NAME \`$K_IST\` is missing entirely."
    return 1
  fi
  soll=$(sha256sum < "$K_SOLL" | cut -d' ' -f1)
  ist=$(sha256sum < "$K_IST" | cut -d' ' -f1)
  besitzer=$(stat -c '%U' "$K_IST")
  rechte=$(stat -c '%a' "$K_IST")
  if [ "$soll" != "$ist" ]; then
    KOPIE_BEFUND="Content differs.\n- installed: \`$K_IST\` sha256 \`$ist\`\n- checkout: \`$K_SOLL\` sha256 \`$soll\`"
    KOPIE_DIFF=$(diff -u "$K_IST" "$K_SOLL" | sed -n 1,80p)
    return 1
  fi
  if [ "$besitzer" != "$K_BESITZER" ] || [ "$rechte" != "$K_RECHTE" ]; then
    KOPIE_BEFUND="Content the same, but owner/mode are \`$besitzer $rechte\` instead of \`$K_BESITZER $K_RECHTE\`."
    return 1
  fi
  return 0
}

# Der Diff ist Quelltext mit eigenen Backslashes — er geht roh hinaus (%s), nur
# der Befund-Text selbst wird mit %b gelesen.
kopie_befund_zeigen() {
  printf '%b\n' "$KOPIE_BEFUND"
  [ -z "$KOPIE_DIFF" ] || printf '\n```diff\n%s\n```\n' "$KOPIE_DIFF"
}

kopie_koerper_bauen() {
  printf '%s\n\n' "$K_NAME on the build server (\`$K_IST\`) is not the version from the repo. **Backups still run** — but by a version nobody reads any more: this file carries $K_TRAEGT."
  kopie_befund_zeigen
  echo
  cat <<'ENDE'
---

**What to do:**

1. Read the diff above. Usually the copy is the **older** one — the file was changed in the repo and never carried over (no deploy does that). Then carry it over:
   ```
   ssh forgejo 'sudo -n /root/Aregoland/deploy/backup-waechter.sh nachziehen'
   ```
   That lays both copies down from the checkout with their owner and mode and compares again afterwards.
2. If the copy is the **newer** one (someone changed it directly on the server), the change belongs in the repo — do not turn it back. Bring it onto `main` first, then carry it over.

This is done when `backup-waechter.sh kopie` says „same". Until then the watchdog reports again every morning.

Technology and background: `6 Spaces Module.md`, section on the data backup.
ENDE
}

# ── Melden ───────────────────────────────────────────────────────────────────
melde() {
  local koerper="$1" titel="${2:-$TITEL}"
  [ -f "$MELDER" ] || { log "ERROR: the report script is missing ($MELDER) — cannot report"; return 1; }
  [ -f "$GEHEIMNISSE" ] || { log "ERROR: $GEHEIMNISSE is missing — no Forgejo access"; return 1; }

  # shellcheck disable=SC1090
  set -a; . "$GEHEIMNISSE"; set +a
  [ -n "${FORGEJO_TOKEN:-}" ] && [ -n "${FORGEJO_BASE:-}" ] && [ -n "${FORGEJO_REPO:-}" ] \
    || { log "ERROR: FORGEJO_BASE/REPO/TOKEN incomplete"; return 1; }

  export REPO_API="${FORGEJO_BASE%/}/api/v1/repos/${FORGEJO_REPO}/issues"
  export FORGEJO_TOKEN

  local datei; datei=$(mktemp /tmp/sicherung-meldung-XXXXXX.json)
  TITEL="$titel" BODY="$koerper" python3 - > "$datei" <<'PYEOF'
import json, os
print(json.dumps({"title": os.environ["TITEL"], "body": os.environ["BODY"]}))
PYEOF

  if python3 "$MELDER" "$datei"; then
    log "reported (or attached to an open report)"
    rm -f "$datei"; return 0
  fi
  log "ERROR: the report script did not run through"
  rm -f "$datei"; return 1
}

koerper_bauen() {
  printf '%b' "The daily watchdog over the data backup has gone off. **Backups are not running reliably right now.**\n\n${BEFUND}"
  cat <<'ENDE'
---

**What this means:** the inbox is still emptied after 7 days, even when nothing new arrives (it has to be — otherwise user data would lie without a limit, R6). If this stays standing, after seven days at the latest there is **no** backup left at all, not just an outdated one.

**Where to look:**

```
ssh aregoland '/root/Aregoland/deploy/backup-secrets.sh pruefen; tail -20 /root/backups/backup.log'
ssh forgejo   'sudo -n /root/Aregoland/deploy/backup-secrets.sh pruefen'
ssh forgejo   'sudo -n -u aregoland-backup /home/aregoland-backup/backup-annehmen.sh stand'
ssh forgejo   'sudo -n tail -20 /home/aregoland-backup/annahme.log'
```

Most common causes: the sending run on the app server does not get through (network, key, certificate), or its cron entry is gone — exactly that was cover sheet 1095. If the inbox says the **app database is not in the newest backup** or the run **reported errors**, a package did arrive, but only with the secrets: the reason stands in `/root/backups/backup.log` on the app server (cover sheet 2728: a failing VACUUM, 34 nights unseen, because a fresh package was all this watchdog could see).

**Do not:** extend the 7-day deletion to „save the last good state". That would be the R6 breach. The answer to an empty inbox is this report, not a longer retention.

Technology and background: `6 Spaces Module.md`, section on the data backup.
ENDE
}

case "${1:-wachen}" in
  wachen)
    # Zwei Befunde, zwei Titel: jeder für sich gemeldet. Exit 1 nur, wenn eine
    # Meldung nicht hinausging — ein gemeldeter Befund ist ein erledigter Lauf.
    rc=0
    if pruefe_beide; then
      log "backup in order"
    else
      log "finding: the backup state is not in order — reporting"
      melde "$(koerper_bauen)" || rc=1
    fi
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      if pruefe_kopie; then
        log "$K_NAME same as the checkout"
      else
        log "finding: $K_NAME differs from the checkout — reporting"
        melde "$(kopie_koerper_bauen)" "$K_TITEL" || rc=1
      fi
    done
    exit "$rc"
    ;;
  probe)
    if pruefe_beide; then
      echo "backup in order — there would be nothing to report"
    else
      echo "WOULD REPORT. Finding:"; printf '%b\n' "$BEFUND"
    fi
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      if pruefe_kopie; then
        echo "$K_NAME same as the checkout"
      else
        echo "WOULD REPORT ($K_TITEL):"; kopie_befund_zeigen
      fi
    done
    ;;
  kopie)
    rc=0
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      if pruefe_kopie; then echo "same: $K_IST = $K_SOLL"; else kopie_befund_zeigen; rc=1; fi
    done
    exit "$rc"
    ;;
  nachziehen)
    # Erst daneben ablegen, dann umbenennen: eine Lieferung, die genau jetzt
    # ankommt, sieht die alte oder die neue Datei, nie eine halbe. Nur, was
    # abweicht, wird angefasst.
    rc=0
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      pruefe_kopie && continue
      [ -f "$K_SOLL" ] || { log "ERROR: $K_SOLL is missing"; rc=1; continue; }
      gruppe=$(id -gn "$K_BESITZER") || { log "ERROR: user $K_BESITZER is missing"; rc=1; continue; }
      if ! { install -o "$K_BESITZER" -g "$gruppe" -m "$K_RECHTE" "$K_SOLL" "$K_IST.neu" && mv -f "$K_IST.neu" "$K_IST"; }; then
        log "ERROR: carrying over failed ($K_IST)"; rc=1; continue
      fi
      if pruefe_kopie; then log "carried over — $K_NAME same as the checkout"; else kopie_befund_zeigen; rc=1; fi
    done
    exit "$rc"
    ;;
  melde-test)
    # Nachweis, dass der Melde-Weg wirklich trägt (S7). Eigener, ebenfalls
    # fester Titel, damit die Probe keine echte Meldung überschreibt oder
    # unterdrückt.
    TITEL="[Backup-Failure] Probe run of the backup watchdog"
    melde "This is a **probe run** (\`backup-waechter.sh melde-test\`), not a real outage.

It proves that the path from the watchdog into CC holds: Forgejo issue with a \`[…-Failure]\` title → CC poller → task \`Fehler #…\` to the Developer.

This task can be closed as soon as it has arrived."
    ;;
  einrichten)
    selbst="$(readlink -f "$0")"
    # 5:30 — nach dem Sende-Lauf (3:30) und nach dem Aufräumen (4:30).
    zeile="30 5 * * * $selbst wachen >> /root/backups/waechter.log 2>&1"
    mkdir -p /root/backups
    bestand="$(crontab -l 2>/dev/null | grep -v 'backup-waechter.sh')"
    printf '%s\n%s\n' "$bestand" "$zeile" | grep -v '^$' | crontab -
    log "cron set: $zeile"
    crontab -l | grep backup-waechter
    ;;
  *)
    echo "Commands: wachen | probe | kopie | nachziehen | melde-test | einrichten"; exit 1 ;;
esac
