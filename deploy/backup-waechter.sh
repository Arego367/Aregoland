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
#     etwas an?) — das ist der Fall dieses Deckblatts;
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
FORGEJO_SICHERUNG="${AREGOLAND_FORGEJO_SICHERUNG:-/home/aras/forgejo-backup.sh}"
FORGEJO_SICHERUNG_QUELLE="${AREGOLAND_FORGEJO_SICHERUNG_QUELLE:-$CHECKOUT/deploy/forgejo-backup.sh}"
FORGEJO_SICHERUNG_BESITZER="${AREGOLAND_FORGEJO_SICHERUNG_BESITZER:-root}"
MELDER="${AREGOLAND_MELDER:-$CHECKOUT/.forgejo/scripts/report-failure.py}"
GEHEIMNISSE="${AREGOLAND_FORGEJO_ENV:-$CHECKOUT/secrets/forgejo.env}"

# Fest, ohne Datum — nur so erkennt die Melde-Stelle die Wiederholung.
TITEL="[Sicherung-Failure] Datensicherung ist nicht in Ordnung"
TITEL_KOPIE="[Sicherung-Failure] Annahme-Stelle weicht vom Repo ab"
TITEL_KOPIE_FORGEJO="[Sicherung-Failure] Forgejo-Sicherung weicht vom Repo ab"

log() { echo "[$(date '+%F %T')] [wächter] $*"; }

# ── Die zwei Seiten prüfen ───────────────────────────────────────────────────
# Sammelt die Beanstandungen in $BEFUND und liefert 1, wenn etwas nicht stimmt.
BEFUND=""
pruefe_beide() {
  BEFUND=""
  local schlecht=0 ausgabe rc

  if [ -x "$ANNAHME" ]; then
    ausgabe=$(runuser -u "$BACKUP_USER" -- "$ANNAHME" pruefen 2>&1); rc=$?
    if [ "$rc" -ne 0 ]; then
      BEFUND="${BEFUND}**Eingang (was der App-Server liefert):**\n\`\`\`\n${ausgabe}\n\`\`\`\n\n"
      schlecht=1
    fi
  else
    BEFUND="${BEFUND}**Eingang:** Annahme-Stelle \`$ANNAHME\` fehlt oder ist nicht ausführbar.\n\n"
    schlecht=1
  fi

  if [ -x "$SICHERN" ]; then
    ausgabe=$("$SICHERN" pruefen 2>&1); rc=$?
    if [ "$rc" -ne 0 ]; then
      BEFUND="${BEFUND}**Eigene Sicherung dieser Maschine (Signier-Geheimnisse):**\n\`\`\`\n${ausgabe}\n\`\`\`\n\n"
      schlecht=1
    fi
  else
    BEFUND="${BEFUND}**Eigene Sicherung:** \`$SICHERN\` fehlt oder ist nicht ausführbar.\n\n"
    schlecht=1
  fi

  # The Forgejo backup folder: only its period is checked here — whether a
  # package arrives is watched on CC, which pulls it into the bucket. An old
  # copy without `pruefen` would take the word as `sichern` and pack a second
  # backup, so it is asked only once it knows the command.
  if [ -x "$FORGEJO_SICHERUNG" ] && grep -q '^  pruefen)' "$FORGEJO_SICHERUNG"; then
    ausgabe=$("$FORGEJO_SICHERUNG" pruefen 2>&1); rc=$?
    if [ "$rc" -ne 0 ]; then
      BEFUND="${BEFUND}**Forgejo-Sicherungs-Ordner:**\n\`\`\`\n${ausgabe}\n\`\`\`\n\n"
      schlecht=1
    fi
  else
    BEFUND="${BEFUND}**Forgejo-Sicherung:** \`$FORGEJO_SICHERUNG\` fehlt oder ist eine alte Kopie ohne \`pruefen\` — \`deploy/forgejo-backup.sh\` neu einspielen.\n\n"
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
      K_NAME="Die Annahme-Stelle" K_TRAEGT="die R6-Frist des Eingangs" K_TITEL="$TITEL_KOPIE" ;;
    forgejo)
      K_IST="$FORGEJO_SICHERUNG" K_SOLL="$FORGEJO_SICHERUNG_QUELLE" K_BESITZER="$FORGEJO_SICHERUNG_BESITZER" K_RECHTE=755
      K_NAME="Die Forgejo-Sicherung" K_TRAEGT="die Frist des Forgejo-Sicherungs-Ordners" K_TITEL="$TITEL_KOPIE_FORGEJO" ;;
    *) return 1 ;;
  esac
}
KOPIEN="annahme forgejo"

pruefe_kopie() {
  KOPIE_BEFUND=""
  KOPIE_DIFF=""
  local soll ist besitzer rechte
  if [ ! -f "$K_SOLL" ]; then
    KOPIE_BEFUND="Im Checkout fehlt \`$K_SOLL\` — womit verglichen werden soll, ist nicht da. Der Checkout ist nicht auf \`main\`, oder die Datei wurde im Repo verschoben (dann gehört dieser Pfad hier mit geändert)."
    return 1
  fi
  if [ ! -f "$K_IST" ]; then
    KOPIE_BEFUND="$K_NAME \`$K_IST\` fehlt ganz."
    return 1
  fi
  soll=$(sha256sum < "$K_SOLL" | cut -d' ' -f1)
  ist=$(sha256sum < "$K_IST" | cut -d' ' -f1)
  besitzer=$(stat -c '%U' "$K_IST")
  rechte=$(stat -c '%a' "$K_IST")
  if [ "$soll" != "$ist" ]; then
    KOPIE_BEFUND="Inhalt weicht ab.\n- installiert: \`$K_IST\` sha256 \`$ist\`\n- Checkout: \`$K_SOLL\` sha256 \`$soll\`"
    KOPIE_DIFF=$(diff -u "$K_IST" "$K_SOLL" | sed -n 1,80p)
    return 1
  fi
  if [ "$besitzer" != "$K_BESITZER" ] || [ "$rechte" != "$K_RECHTE" ]; then
    KOPIE_BEFUND="Inhalt gleich, aber Besitzer/Rechte sind \`$besitzer $rechte\` statt \`$K_BESITZER $K_RECHTE\`."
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
  printf '%s\n\n' "$K_NAME auf dem Bau-Server (\`$K_IST\`) ist nicht die Fassung aus dem Repo. **Gesichert wird trotzdem** — aber nach einer Fassung, die niemand mehr liest: in dieser Datei sitzt $K_TRAEGT."
  kopie_befund_zeigen
  echo
  cat <<'ENDE'
---

**Was zu tun ist:**

1. Den Diff oben lesen. Meist ist die Kopie die **ältere** — die Datei wurde im Repo geändert und nie hinübergezogen (kein Deploy tut das). Dann nachziehen:
   ```
   ssh forgejo 'sudo -n /root/Aregoland/deploy/backup-waechter.sh nachziehen'
   ```
   Das legt beide Kopien aus dem Checkout mit ihrem Besitzer und ihren Rechten hin und vergleicht danach neu.
2. Ist die Kopie die **neuere** (jemand hat direkt auf dem Server geändert), gehört die Änderung ins Repo — nicht zurückdrehen. Erst auf `main` bringen, dann nachziehen.

Erledigt ist das, wenn `backup-waechter.sh kopie` „gleich" sagt. Bis dahin meldet der Wächter jeden Morgen wieder.

Technik und Hintergrund: `6 Spaces Module.md`, Abschnitt Datensicherung.
ENDE
}

# ── Melden ───────────────────────────────────────────────────────────────────
melde() {
  local koerper="$1" titel="${2:-$TITEL}"
  [ -f "$MELDER" ] || { log "FEHLER: Melde-Stelle fehlt ($MELDER) — kann nicht melden"; return 1; }
  [ -f "$GEHEIMNISSE" ] || { log "FEHLER: $GEHEIMNISSE fehlt — kein Forgejo-Zugang"; return 1; }

  # shellcheck disable=SC1090
  set -a; . "$GEHEIMNISSE"; set +a
  [ -n "${FORGEJO_TOKEN:-}" ] && [ -n "${FORGEJO_BASE:-}" ] && [ -n "${FORGEJO_REPO:-}" ] \
    || { log "FEHLER: FORGEJO_BASE/REPO/TOKEN unvollständig"; return 1; }

  export REPO_API="${FORGEJO_BASE%/}/api/v1/repos/${FORGEJO_REPO}/issues"
  export FORGEJO_TOKEN

  local datei; datei=$(mktemp /tmp/sicherung-meldung-XXXXXX.json)
  TITEL="$titel" KOERPER="$koerper" python3 - > "$datei" <<'PYEOF'
import json, os
print(json.dumps({"title": os.environ["TITEL"], "body": os.environ["KOERPER"]}))
PYEOF

  if python3 "$MELDER" "$datei"; then
    log "gemeldet (oder an eine offene Meldung angehängt)"
    rm -f "$datei"; return 0
  fi
  log "FEHLER: Melde-Stelle lief nicht durch"
  rm -f "$datei"; return 1
}

koerper_bauen() {
  printf '%b' "Der tägliche Wächter über die Datensicherung schlägt an. **Es wird gerade nicht verlässlich gesichert.**\n\n${BEFUND}"
  cat <<'ENDE'
---

**Was das heißt:** Der Eingang wird weiter nach 7 Tagen geleert, auch wenn nichts Neues ankommt (so muss es sein — sonst lägen Nutzerdaten unbefristet, R6). Bleibt das hier stehen, ist nach spätestens sieben Tagen **gar keine** Sicherung mehr da, nicht nur eine veraltete.

**Wo nachsehen:**

```
ssh aregoland '/root/Aregoland/deploy/backup-secrets.sh pruefen; tail -20 /root/backups/backup.log'
ssh forgejo   'sudo -n /root/Aregoland/deploy/backup-secrets.sh pruefen'
ssh forgejo   'sudo -n -u aregoland-backup /home/aregoland-backup/backup-annehmen.sh stand'
ssh forgejo   'sudo -n tail -20 /home/aregoland-backup/annahme.log'
```

Häufigste Ursachen: der Sende-Lauf auf dem App-Server kommt nicht durch (Netz, Schlüssel, Zertifikat), oder sein Cron-Eintrag ist weg — genau das war Deckblatt 1095.

**Nicht tun:** die 7-Tage-Löschung verlängern, um „den letzten guten Stand zu retten". Das wäre der R6-Bruch. Die Antwort auf einen leeren Eingang ist diese Meldung, nicht eine längere Aufbewahrung.

Technik und Hintergrund: `6 Spaces Module.md`, Abschnitt Datensicherung.
ENDE
}

case "${1:-wachen}" in
  wachen)
    # Zwei Befunde, zwei Titel: jeder für sich gemeldet. Exit 1 nur, wenn eine
    # Meldung nicht hinausging — ein gemeldeter Befund ist ein erledigter Lauf.
    rc=0
    if pruefe_beide; then
      log "Sicherung in Ordnung"
    else
      log "Befund: Sicherungslage nicht in Ordnung — melde"
      melde "$(koerper_bauen)" || rc=1
    fi
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      if pruefe_kopie; then
        log "$K_NAME gleich dem Checkout"
      else
        log "Befund: $K_NAME weicht vom Checkout ab — melde"
        melde "$(kopie_koerper_bauen)" "$K_TITEL" || rc=1
      fi
    done
    exit "$rc"
    ;;
  probe)
    if pruefe_beide; then
      echo "Sicherung in Ordnung — es gäbe nichts zu melden"
    else
      echo "WÜRDE MELDEN. Befund:"; printf '%b\n' "$BEFUND"
    fi
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      if pruefe_kopie; then
        echo "$K_NAME gleich dem Checkout"
      else
        echo "WÜRDE MELDEN ($K_TITEL):"; kopie_befund_zeigen
      fi
    done
    ;;
  kopie)
    rc=0
    for k in $KOPIEN; do
      kopie_waehlen "$k"
      if pruefe_kopie; then echo "gleich: $K_IST = $K_SOLL"; else kopie_befund_zeigen; rc=1; fi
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
      [ -f "$K_SOLL" ] || { log "FEHLER: $K_SOLL fehlt"; rc=1; continue; }
      gruppe=$(id -gn "$K_BESITZER") || { log "FEHLER: Benutzer $K_BESITZER fehlt"; rc=1; continue; }
      if ! { install -o "$K_BESITZER" -g "$gruppe" -m "$K_RECHTE" "$K_SOLL" "$K_IST.neu" && mv -f "$K_IST.neu" "$K_IST"; }; then
        log "FEHLER: Nachziehen gescheitert ($K_IST)"; rc=1; continue
      fi
      if pruefe_kopie; then log "nachgezogen — $K_NAME gleich dem Checkout"; else kopie_befund_zeigen; rc=1; fi
    done
    exit "$rc"
    ;;
  melde-test)
    # Nachweis, dass der Melde-Weg wirklich trägt (S7). Eigener, ebenfalls
    # fester Titel, damit die Probe keine echte Meldung überschreibt oder
    # unterdrückt.
    TITEL="[Sicherung-Failure] Probelauf des Sicherungs-Wächters"
    melde "Dies ist ein **Probelauf** (\`backup-waechter.sh melde-test\`), kein echter Ausfall.

Er weist nach, dass der Weg vom Wächter bis in die Kommandozentrale trägt: Forgejo-Issue mit \`[…-Failure]\`-Titel → KZ-Poller → Aufgabe \`Fehler #…\` an den Developer.

Diese Aufgabe kann geschlossen werden, sobald sie angekommen ist."
    ;;
  einrichten)
    selbst="$(readlink -f "$0")"
    # 5:30 — nach dem Sende-Lauf (3:30) und nach dem Aufräumen (4:30).
    zeile="30 5 * * * $selbst wachen >> /root/backups/waechter.log 2>&1"
    mkdir -p /root/backups
    bestand="$(crontab -l 2>/dev/null | grep -v 'backup-waechter.sh')"
    printf '%s\n%s\n' "$bestand" "$zeile" | grep -v '^$' | crontab -
    log "Cron gesetzt: $zeile"
    crontab -l | grep backup-waechter
    ;;
  *)
    echo "Befehle: wachen | probe | kopie | nachziehen | melde-test | einrichten"; exit 1 ;;
esac
