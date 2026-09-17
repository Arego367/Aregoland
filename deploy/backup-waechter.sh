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
# Maschine, die BEIDE zu prüfenden Seiten sieht:
#   * den Eingang des Benutzers `aregoland-backup` (kommt vom App-Server noch
#     etwas an?) — das ist der Fall dieses Deckblatts;
#   * die eigenen lokalen `.cms` (veralten sie, weil `sichern` hier scheitert,
#     läuft auch das Aufräumen nicht mehr und Abgelaufenes liegt über der
#     Frist — der R6-Teil).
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
#   backup-waechter.sh melde-test Legt eine Test-Meldung an (Nachweis, dass der Weg trägt)
#   backup-waechter.sh einrichten Täglichen Cron-Eintrag setzen
#
# Läuft als root auf dem Forgejo-Server.

set -uo pipefail

CHECKOUT="${AREGOLAND_CHECKOUT:-/root/Aregoland}"
BACKUP_USER="${AREGOLAND_BACKUP_USER:-aregoland-backup}"
ANNAHME="${AREGOLAND_ANNAHME:-/home/$BACKUP_USER/backup-annehmen.sh}"
SICHERN="${AREGOLAND_SICHERN:-$CHECKOUT/deploy/backup-secrets.sh}"
MELDER="${AREGOLAND_MELDER:-$CHECKOUT/.forgejo/scripts/report-failure.py}"
GEHEIMNISSE="${AREGOLAND_FORGEJO_ENV:-$CHECKOUT/secrets/forgejo.env}"

# Fest, ohne Datum — nur so erkennt die Melde-Stelle die Wiederholung.
TITEL="[Sicherung-Failure] Datensicherung ist nicht in Ordnung"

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

  return "$schlecht"
}

# ── Melden ───────────────────────────────────────────────────────────────────
melde() {
  local koerper="$1"
  [ -f "$MELDER" ] || { log "FEHLER: Melde-Stelle fehlt ($MELDER) — kann nicht melden"; return 1; }
  [ -f "$GEHEIMNISSE" ] || { log "FEHLER: $GEHEIMNISSE fehlt — kein Forgejo-Zugang"; return 1; }

  # shellcheck disable=SC1090
  set -a; . "$GEHEIMNISSE"; set +a
  [ -n "${FORGEJO_TOKEN:-}" ] && [ -n "${FORGEJO_BASE:-}" ] && [ -n "${FORGEJO_REPO:-}" ] \
    || { log "FEHLER: FORGEJO_BASE/REPO/TOKEN unvollständig"; return 1; }

  export REPO_API="${FORGEJO_BASE%/}/api/v1/repos/${FORGEJO_REPO}/issues"
  export FORGEJO_TOKEN

  local datei; datei=$(mktemp /tmp/sicherung-meldung-XXXXXX.json)
  TITEL="$TITEL" KOERPER="$koerper" python3 - > "$datei" <<'PYEOF'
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
    if pruefe_beide; then
      log "in Ordnung — nichts zu melden"
      exit 0
    fi
    log "Befund: Sicherungslage nicht in Ordnung — melde"
    melde "$(koerper_bauen)"
    ;;
  probe)
    if pruefe_beide; then
      echo "in Ordnung — es gäbe nichts zu melden"
    else
      echo "WÜRDE MELDEN. Befund:"; printf '%b\n' "$BEFUND"
    fi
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
    echo "Befehle: wachen | probe | melde-test | einrichten"; exit 1 ;;
esac
