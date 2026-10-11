#!/bin/bash
# Stufen-Sperre fuer ganze Adress-Bereiche (Deckblatt 1359c).
#
# WOZU — und was fail2ban dabei NICHT abdeckt.
#
# fail2ban zaehlt je EINZELNER Adresse. Fuer die Flut vom 25.08.2026 hat das
# gereicht: alle 18 Adressen rissen die Schwelle muehelos (der schwaechste
# Fluter kam auf 903 gezaehlte Versuche in 24 h). Die Annahme, die Flut sei so
# breit verteilt, dass keine Adresse auffaellt, hat sich also NICHT bestaetigt.
#
# Der Grund fuer dieses Skript ist ein anderer: Ein Angreifer, der seine
# Versuche duenn genug ueber viele Adressen EINES Blocks streut, bleibt je
# Adresse unter der Schwelle und damit unsichtbar — waehrend der Block als
# Ganzes laut ist. Genau diese Luecke schliesst die Zaehlung hier: sie summiert
# ueber den Block statt ueber die Adresse.
#
# Aras' Leiter gilt fuer Bereiche genauso wie fuer Einzeladressen (1359b):
#   1. Auffaelligkeit ->  1 Tag
#   2. Auffaelligkeit ->  7 Tage
#   3. und jede weitere -> 30 Tage
#
# WANN EIN BLOCK ALS AUFFAELLIG GILT — beide Bedingungen zusammen:
#   * mindestens MIN_ADRESSEN verschiedene Adressen des Blocks klopfen, UND
#   * zusammen mindestens MIN_VERSUCHE gezaehlte Fehlversuche im Zeitfenster.
#
# Die erste Bedingung ist der Schutz vor Kollateralschaden: ein einzelner
# lauter Rechner darf NICHT seinen ganzen Block mitreissen — in einem /24 eines
# Anbieters sitzen fremde, unbeteiligte Nachbarn. Erst wenn mehrere Adressen
# desselben Blocks gemeinsam klopfen, ist es der Block und nicht der Nachbar.
#
# BEFEHLE
#   ssh-bereich-eskalation.sh pruefen   Journal auswerten, Stufen fortschreiben, Set neu setzen
#   ssh-bereich-eskalation.sh setzen    Nur das Set aus der Merkliste neu setzen (nach Neustart)
#   ssh-bereich-eskalation.sh stand     Merkliste im Klartext zeigen
#   ssh-bereich-eskalation.sh frei <bereich>   Einen Bereich sofort freigeben (Stufe bleibt stehen)

set -u

TABELLE="inet aregoland-ssh"
MENGE="auto4"
MERKLISTE="${SSH_BEREICH_LISTE:-/var/lib/aregoland/ssh-bereiche.tsv}"
FENSTER="${SSH_BEREICH_FENSTER:-1 day ago}"
MIN_ADRESSEN="${SSH_BEREICH_MIN_ADRESSEN:-3}"
MIN_VERSUCHE="${SSH_BEREICH_MIN_VERSUCHE:-60}"
# Wie lange ein Block nach seiner letzten Sperre noch als Wiederholungstaeter
# erkannt wird. Gleiche Absicht wie `dbpurgeage` bei fail2ban.
GEDAECHTNIS_TAGE="${SSH_BEREICH_GEDAECHTNIS:-150}"

# Bereiche, die NIE gesperrt werden duerfen — unsere eigenen Wege. Ein Fehler
# hier sperrt uns selbst aus, und zwar dauerhaft und ohne Vorwarnung.
EIGENE=(
	"2.29.2.145/32"     # CC (die KZ), feste Adresse seit 28.08.2026
	"195.14.192.0/18"   # NetCologne-Einwahl — Aras' Anschluss (wechselnde Adresse)
	"204.168.253.0/24"  # Bau-Server
	"46.225.115.0/24"   # App-Server
	"172.16.0.0/12"     # Docker-Bruecken
	"10.0.0.0/8" "192.168.0.0/16" "127.0.0.0/8"
)

fehler() { echo "FEHLER: $*" >&2; exit 1; }
jetzt() { date -u +%s; }

# NUR anlegen, wenn es fehlt — und NIE die Rechte eines vorhandenen
# Verzeichnisses setzen. `install -d -m 755 "$(dirname …)"` stand hier zuerst und
# hat beim Testen mit einer Merkliste unter /tmp prompt /tmp selbst auf 0755
# gesetzt: kein Nutzer ausser root konnte dort mehr schreiben. Ein Verzeichnis,
# das schon da ist, gehoert jemand anderem — wir fassen es nicht an.
verzeichnis="$(dirname "$MERKLISTE")"
[ -d "$verzeichnis" ] || mkdir -p "$verzeichnis" || fehler "kann $verzeichnis nicht anlegen"
[ -f "$MERKLISTE" ] || : > "$MERKLISTE"

# Liegt <bereich> in einem unserer eigenen Bereiche? Rein rechnerisch, ohne
# Fremdwerkzeug: beide auf 32-Bit-Zahlen bringen und die Netzmaske vergleichen.
ist_eigener() {
	local pruef="$1"
	python3 - "$pruef" "${EIGENE[@]}" <<'PY'
import ipaddress, sys
try:
    kandidat = ipaddress.ip_network(sys.argv[1], strict=False)
except ValueError:
    sys.exit(0)                      # unlesbar -> nicht als "eigen" werten
for eigen in sys.argv[2:]:
    try:
        netz = ipaddress.ip_network(eigen, strict=False)
    except ValueError:
        continue
    if kandidat.version == netz.version and (kandidat.overlaps(netz)):
        sys.exit(1)                  # Ueberschneidung -> Finger weg
sys.exit(0)
PY
}

# Stufe -> Sperrdauer in Sekunden. Genau Aras' Leiter.
dauer_fuer_stufe() {
	case "$1" in
	1) echo 86400 ;;      # 1 Tag
	2) echo 604800 ;;     # 7 Tage
	*) echo 2592000 ;;    # 30 Tage, und so bleibt es
	esac
}

# Das nftables-Set aus der Merkliste neu setzen. Die Merkliste ist die einzige
# Wahrheit; das Set im Kern ist nur ihr Abbild. Damit kann beides nie
# auseinanderlaufen — der Fehler, den dieses Deckblatt aufgedeckt hat.
set_setzen() {
	nft list set $TABELLE $MENGE >/dev/null 2>&1 \
		|| fehler "Menge $MENGE fehlt — laeuft ssh-schutz.sh laden?"
	local n=$(jetzt) eintraege=()
	while IFS=$'\t' read -r bereich stufe bis letzte; do
		[ -n "${bereich:-}" ] || continue
		case "$bereich" in \#*) continue ;; esac
		[ "${bis:-0}" -gt "$n" ] 2>/dev/null && eintraege+=("$bereich")
	done < "$MERKLISTE"

	nft flush set $TABELLE $MENGE
	if [ ${#eintraege[@]} -gt 0 ]; then
		local liste; liste=$(IFS=,; echo "${eintraege[*]}")
		nft add element $TABELLE $MENGE "{ $liste }" \
			|| fehler "konnte die Bereiche nicht setzen: $liste"
	fi
	echo "${#eintraege[@]} Bereich(e) gesperrt."
}

case "${1:-stand}" in
pruefen)
	n=$(jetzt)
	# Gezaehlt wird dasselbe Muster, das auch fail2ban zaehlt: `Invalid user
	# <name> from <IP>`. Bewusst NICHT `Connection closed by ... [preauth]` —
	# das erzeugt unser eigener Bau-Server bei jedem Deploy (ssh-keyscan).
	# SSH_BEREICH_QUELLE erlaubt es, statt des Journals eine Datei zu lesen.
	# Nur dafuer da, dass dieses Skript ueberhaupt pruefbar ist: es kann uns
	# aussperren, also muss man seine Entscheidungen gegen bekannte Eingaben
	# durchspielen koennen, ohne auf eine echte Flut zu warten.
	auffaellig=$( { [ -n "${SSH_BEREICH_QUELLE:-}" ] && cat "$SSH_BEREICH_QUELLE" \
			|| journalctl -u ssh -u sshd --since "$FENSTER" --no-pager 2>/dev/null; } \
		| grep -oE '[Ii]nvalid user [^ ]+ from ([0-9]{1,3}\.){3}[0-9]{1,3}' \
		| grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}' \
		| awk -F. -v mina="$MIN_ADRESSEN" -v minv="$MIN_VERSUCHE" '
			{ block = $1"."$2"."$3".0/24"; versuche[block]++; if (!seen[block,$0]++) adressen[block]++ }
			END { for (b in versuche) if (adressen[b] >= mina && versuche[b] >= minv)
				print b, adressen[b], versuche[b] }' )

	[ -n "$auffaellig" ] || echo "Kein Block auffaellig im Fenster \"$FENSTER\"."

	while read -r block anz ver; do
		[ -n "${block:-}" ] || continue
		if ! ist_eigener "$block"; then
			echo "UEBERSPRUNGEN: $block ist einer unserer eigenen Bereiche."
			continue
		fi
		alt=$(grep -P "^\Q$block\E\t" "$MERKLISTE" 2>/dev/null | sed -n 1p)
		stufe=0; bis=0
		if [ -n "$alt" ]; then
			stufe=$(printf '%s' "$alt" | cut -f2)
			bis=$(printf '%s' "$alt" | cut -f3)
		fi
		if [ "${bis:-0}" -gt "$n" ] 2>/dev/null; then
			echo "unveraendert: $block ist noch gesperrt (Stufe $stufe)."
			continue
		fi
		stufe=$((stufe + 1))
		dauer=$(dauer_fuer_stufe "$stufe")
		neu_bis=$((n + dauer))
		grep -vP "^\Q$block\E\t" "$MERKLISTE" > "$MERKLISTE.neu" 2>/dev/null || : > "$MERKLISTE.neu"
		printf '%s\t%s\t%s\t%s\n' "$block" "$stufe" "$neu_bis" "$n" >> "$MERKLISTE.neu"
		mv "$MERKLISTE.neu" "$MERKLISTE"
		echo "GESPERRT: $block — Stufe $stufe, $((dauer / 86400)) Tag(e); $anz Adressen, $ver Versuche."
		logger -t ssh-bereich-eskalation "Block $block Stufe $stufe fuer $((dauer/86400))d ($anz Adressen, $ver Versuche)"
	done <<< "$auffaellig"

	# Vergessen, was lange genug ruhig ist — sonst waechst die Liste ewig.
	grenze=$((n - GEDAECHTNIS_TAGE * 86400))
	awk -F'\t' -v g="$grenze" 'NF>=4 && $4+0 >= g' "$MERKLISTE" > "$MERKLISTE.neu" && mv "$MERKLISTE.neu" "$MERKLISTE"

	set_setzen
	;;

setzen)
	set_setzen
	;;

stand)
	n=$(jetzt)
	if [ ! -s "$MERKLISTE" ]; then echo "Merkliste ist leer — noch kein Block aufgefallen."; exit 0; fi
	printf '%-20s %-6s %-22s %s\n' BEREICH STUFE "GESPERRT BIS" "ZULETZT AUFFAELLIG"
	while IFS=$'\t' read -r bereich stufe bis letzte; do
		[ -n "${bereich:-}" ] || continue
		if [ "${bis:-0}" -gt "$n" ]; then zustand=$(date -u -d "@$bis" '+%Y-%m-%d %H:%M UTC'); else zustand="frei (Stufe bleibt)"; fi
		printf '%-20s %-6s %-22s %s\n' "$bereich" "$stufe" "$zustand" "$(date -u -d "@${letzte:-0}" '+%Y-%m-%d %H:%M UTC')"
	done < "$MERKLISTE"
	;;

frei)
	[ $# -ge 2 ] || fehler "Aufruf: frei <bereich>"
	b="$2"
	grep -qP "^\Q$b\E\t" "$MERKLISTE" || fehler "$b steht nicht in der Merkliste"
	awk -F'\t' -v b="$b" 'BEGIN{OFS="\t"} $1==b {$3=0} {print}' "$MERKLISTE" > "$MERKLISTE.neu" && mv "$MERKLISTE.neu" "$MERKLISTE"
	set_setzen
	echo "$b freigegeben. Die erreichte Stufe bleibt stehen — beim naechsten Mal geht es dort weiter."
	;;

*)
	fehler "unbekannter Befehl '${1:-}' — pruefen | setzen | stand | frei <bereich>"
	;;
esac
