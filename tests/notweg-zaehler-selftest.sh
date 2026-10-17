#!/usr/bin/env bash
#
# Self-test of the relay counter loader deploy/notweg-zaehler/notweg-zaehler.sh
# (1838b; acct-before-load at 3206 / P2-7). 3372k test gap.
#
# The loader refuses every state in which the counter would LOOK sharp and
# count nothing: ports in the rule file that coturn does not use, and kernel
# byte accounting that stays off. The point of 3206 is the ORDER — the check
# runs BEFORE anything is loaded, so a refused load leaves no table behind.
# Driven on the literal script with the repo's own rule file, a throwaway
# turnserver.conf, and stand-ins for `nft` and `sysctl` that log every call:
#
#   N1 ports agree, accounting on      → loads: `nft -c` then `nft -f`, exit 0
#   N2 a port differs                  → exit 1, names it, `nft -f` never runs
#   N3 accounting stays 0              → exit 1, `nft -f` never runs
#   N4 nft says ok but no table        → exit 1 ("check by hand")
#   N5 `stand` without the table       → exit 1, says CC sees no numbers
#   N6 the relay range is compared as min-port-max-port
#
# Local:  bash tests/notweg-zaehler-selftest.sh

set -uo pipefail
cd "$(dirname "$0")/.."
SKRIPT="$PWD/deploy/notweg-zaehler/notweg-zaehler.sh"
REGELN="$PWD/deploy/notweg-zaehler/notweg-zaehler.nft"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
LOG="$TMP/calls.log"

# nft: logs; `list table` succeeds only when $TMP/table exists; `-f` creates it
# unless FAKE_NFT_NOTABLE is set.
cat > "$TMP/bin/nft" <<NFT
#!/bin/bash
echo "nft \$*" >> "$LOG"
case "\$*" in
  "-c -f "*) exit 0 ;;
  "-f "*) [ -n "\${FAKE_NFT_NOTABLE:-}" ] || touch "$TMP/table"; exit 0 ;;
  "list table "*) [ -e "$TMP/table" ] ;;
  "list counters "*) echo "counter x {"; echo " packets 1 bytes 2"; exit 0 ;;
  *) exit 0 ;;
esac
NFT
# sysctl: -w sets the value only when FAKE_ACCT_STUCK is unset.
cat > "$TMP/bin/sysctl" <<SYS
#!/bin/bash
echo "sysctl \$*" >> "$LOG"
case "\$1" in
  -wq|-w) [ -n "\${FAKE_ACCT_STUCK:-}" ] || echo 1 > "$TMP/acct"; exit 0 ;;
  -n) cat "$TMP/acct" 2>/dev/null || echo 0 ;;
esac
SYS
chmod +x "$TMP/bin/nft" "$TMP/bin/sysctl"

conf() { # turn tls min max
	printf 'listening-port=%s\ntls-listening-port=%s\nmin-port=%s\nmax-port=%s\n' "$1" "$2" "$3" "$4" > "$TMP/turnserver.conf"
}
lauf() {
	rm -f "$LOG" "$TMP/table" "$TMP/acct"; : > "$LOG"
	PATH="$TMP/bin:$PATH" NOTWEG_NFT="$REGELN" TURN_CONF="$TMP/turnserver.conf" bash "$SKRIPT" "$@" > "$TMP/out" 2>&1
	echo $?
}

FEHLER=0
ok() { if [ "$1" = 0 ]; then echo "  ok  $2"; else echo "  XX  $2"; FEHLER=$((FEHLER+1)); fi; }
hat() { grep -q -- "$1" "$2"; }

conf 3478 5349 49152 49251
r=$(lauf laden)
ok $([ "$r" = 0 ] && hat "^nft -c -f $REGELN" "$LOG" && hat "^nft -f $REGELN" "$LOG"; echo $?) "N1 matching ports + accounting → checked, loaded, exit 0"
ok $([ "$(grep -n '^nft -c -f' "$LOG" | cut -d: -f1)" -lt "$(grep -n '^nft -f' "$LOG" | cut -d: -f1)" ]; echo $?) "N1 the dry run comes before the load"

conf 3479 5349 49152 49251
r=$(lauf laden)
ok $([ "$r" = 1 ] && hat "port mismatch for turn_port" "$TMP/out" && ! hat "^nft -f" "$LOG"; echo $?) "N2 a differing port refuses and loads nothing"

conf 3478 5349 49152 49999
r=$(lauf laden)
ok $([ "$r" = 1 ] && hat "relay_ports: turnserver.conf says '49152-49999'" "$TMP/out" && ! hat "^nft -f" "$LOG"; echo $?) "N6 the relay range is compared as min-max"

conf 3478 5349 49152 49251
r=$(FAKE_ACCT_STUCK=1 lauf laden)
ok $([ "$r" = 1 ] && hat "nf_conntrack_acct is '0'" "$TMP/out" && ! hat "^nft -f" "$LOG" && [ ! -e "$TMP/table" ]; echo $?) "N3 accounting off refuses before anything is loaded"

r=$(FAKE_NFT_NOTABLE=1 lauf laden)
ok $([ "$r" = 1 ] && hat "check by hand" "$TMP/out"; echo $?) "N4 a load that leaves no table is red"

r=$(lauf stand)
ok $([ "$r" = 1 ] && hat "CC sees no numbers" "$TMP/out"; echo $?) "N5 stand without the table is red"

if [ "$FEHLER" -gt 0 ]; then echo; echo "$FEHLER check(s) failed"; exit 1; fi
echo; echo "notweg-zaehler-selftest: all checks green"
