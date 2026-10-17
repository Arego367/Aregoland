#!/usr/bin/env bash
#
# Self-test of the range escalation deploy/ssh-schutz/ssh-bereich-eskalation.sh
# (1359c; own ranges updated at 3206a). 3372k test gap.
#
# The script can lock us out, so its decisions are driven against known input
# (SSH_BEREICH_QUELLE replaces the journal) with a stand-in `nft` and `logger`
# that log every call. Each point is one rule of the script's head:
#
#   B1 a /24 with ≥3 addresses and ≥60 attempts → step 1, one day, in the set
#   B2 one loud address alone never takes its block down (collateral guard)
#   B3 three addresses below 60 attempts together → nothing
#   B4 our own ranges are never locked: CC 2.29.2.145 (3206a), the app and the
#      build server, Aras' NetCologne range
#   B5 a block still locked stays at its step
#   B6 after expiry the ladder climbs 1 → 7 → 30 days and stays at 30
#   B7 `frei` lifts the lock now, keeps the step, and drops it from the set
#   B8 a block quiet for longer than the memory is forgotten
#
# Local:  bash tests/ssh-bereich-eskalation-selftest.sh

set -uo pipefail
cd "$(dirname "$0")/.."
SKRIPT="$PWD/deploy/ssh-schutz/ssh-bereich-eskalation.sh"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
LOG="$TMP/calls.log"
LISTE="$TMP/lib/ssh-bereiche.tsv"
QUELLE="$TMP/journal"

cat > "$TMP/bin/nft" <<NFT
#!/bin/bash
echo "nft \$*" >> "$LOG"
exit 0
NFT
printf '#!/bin/bash\nexit 0\n' > "$TMP/bin/logger"
chmod +x "$TMP/bin/nft" "$TMP/bin/logger"

# klopf <ip-prefix> <addresses> <attempts per address>
klopf() {
	local pre="$1" n="$2" je="$3" i k
	for ((i = 1; i <= n; i++)); do
		for ((k = 0; k < je; k++)); do echo "Oct 17 sshd[1]: Invalid user admin from $pre.$i port 22"; done
	done >> "$QUELLE"
}
lauf() {
	: > "$LOG"
	PATH="$TMP/bin:$PATH" SSH_BEREICH_LISTE="$LISTE" SSH_BEREICH_QUELLE="$QUELLE" bash "$SKRIPT" "$@" > "$TMP/out" 2>&1
	echo $?
}
zeile() { grep -P "^\Q$1\E\t" "$LISTE" 2>/dev/null; }
stufe() { zeile "$1" | cut -f2; }
tage() { local bis; bis=$(zeile "$1" | cut -f3); echo $(( (bis - $(date -u +%s) + 3600) / 86400 )); }
abgelaufen() { # set the block's lock end into the past
	awk -F'\t' -v b="$1" 'BEGIN{OFS="\t"} $1==b {$3=1} {print}' "$LISTE" > "$LISTE.x" && mv "$LISTE.x" "$LISTE"
}

FEHLER=0
ok() { if [ "$1" = 0 ]; then echo "  ok  $2"; else echo "  XX  $2"; FEHLER=$((FEHLER+1)); fi; }

: > "$QUELLE"
klopf 203.0.113 3 20          # B1: 3 addresses, 60 attempts
klopf 198.51.100 1 1000       # B2: one loud address
klopf 192.0.2 3 19            # B3: 57 attempts
klopf 2.29.2 3 30             # B4: CC's /24 (CC is .145; the block overlaps it)
klopf 46.225.115 3 30         # B4: app server
klopf 204.168.253 3 30        # B4: build server
klopf 195.14.200 3 30         # B4: NetCologne
r=$(lauf pruefen)
ok $([ "$r" = 0 ] && [ "$(stufe 203.0.113.0/24)" = 1 ] && [ "$(tage 203.0.113.0/24)" = 1 ]; echo $?) "B1 a loud block from 3 addresses → step 1, one day"
ok $(grep -q "add element inet aregoland-ssh auto4 { 203.0.113.0/24 }" "$LOG"; echo $?) "B1 the block is put into the set"
ok $([ -z "$(zeile 198.51.100.0/24)" ]; echo $?) "B2 one loud address does not take its block down"
ok $([ -z "$(zeile 192.0.2.0/24)" ]; echo $?) "B3 below 60 attempts nothing is locked"
eigen=0
for b in 2.29.2.0/24 46.225.115.0/24 204.168.253.0/24 195.14.200.0/24; do
	[ -z "$(zeile "$b")" ] && grep -q "UEBERSPRUNGEN: $b" "$TMP/out" || eigen=1
done
ok $eigen "B4 own ranges (CC, app, build, NetCologne) are skipped, never listed"

r=$(lauf pruefen)
ok $([ "$(stufe 203.0.113.0/24)" = 1 ] && grep -q "unveraendert: 203.0.113.0/24" "$TMP/out"; echo $?) "B5 a block still locked keeps its step"

abgelaufen 203.0.113.0/24; lauf pruefen >/dev/null
ok $([ "$(stufe 203.0.113.0/24)" = 2 ] && [ "$(tage 203.0.113.0/24)" = 7 ]; echo $?) "B6 second time → step 2, seven days"
abgelaufen 203.0.113.0/24; lauf pruefen >/dev/null
ok $([ "$(stufe 203.0.113.0/24)" = 3 ] && [ "$(tage 203.0.113.0/24)" = 30 ]; echo $?) "B6 third time → step 3, thirty days"
abgelaufen 203.0.113.0/24; lauf pruefen >/dev/null
ok $([ "$(stufe 203.0.113.0/24)" = 4 ] && [ "$(tage 203.0.113.0/24)" = 30 ]; echo $?) "B6 and it stays at thirty days"

r=$(lauf frei 203.0.113.0/24)
ok $([ "$r" = 0 ] && [ "$(stufe 203.0.113.0/24)" = 4 ] && [ "$(zeile 203.0.113.0/24 | cut -f3)" = 0 ]; echo $?) "B7 frei lifts the lock and keeps the step"
ok $(grep -q "flush set" "$LOG" && ! grep -q "add element" "$LOG"; echo $?) "B7 the set is rebuilt without it"

printf '%s\t%s\t%s\t%s\n' "198.18.0.0/24" 2 1 $(( $(date -u +%s) - 151 * 86400 )) >> "$LISTE"
: > "$QUELLE"; lauf pruefen >/dev/null
ok $([ -z "$(zeile 198.18.0.0/24)" ] && [ -n "$(zeile 203.0.113.0/24)" ]; echo $?) "B8 a block quiet for 151 days is forgotten, a recent one stays"

if [ "$FEHLER" -gt 0 ]; then echo; echo "$FEHLER check(s) failed"; exit 1; fi
echo; echo "ssh-bereich-eskalation-selftest: all checks green"
