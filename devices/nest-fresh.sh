#!/bin/bash
# A FRESH machine for the Nest installer (card 10 P86 installer part, cover
# sheet 5210) — without resetting the Nest-Test VM, which carries the
# live-paired Nest and the Galaxy's second Nest (nest-second.sh).
#
# The fresh machine is an LXD system container on that VM: its own Ubuntu
# 24.04, its own systemd, its own network behind lxdbr0 (NAT, so its Nest's
# port 8765 is not the VM's), thrown away and made anew every round. The VM's
# Nests see nothing of it.
#
#   kz-device nest start <folder> nest-fresh setup
#       once: LXD from the snap store and `lxd init --auto` (bridge lxdbr0).
#   kz-device nest start <folder> nest-fresh install
#       deletes a former container, launches `nest-fresh` from ubuntu:24.04
#       (768 MiB), waits for its network, runs the live one-liner in it as
#       root — `curl -fsSL https://aregoland.eu/nest/install | bash` — and
#       prints the whole output. Since the one-code pairing (5927k) the
#       installer needs no terminal: it prints the pairing code („Gib diesen
#       Code in der Aregoland-App ein …") and „Warte auf die App …" and waits
#       for an app that never comes here. The job ends that wait itself
#       (5357m): as soon as „Warte auf die App" stands, it interrupts the
#       pairing (SIGINT to the pairing process) — the installer then says
#       „Nicht verbunden. Später erneut:  sudo aregoland-nest-pair" and starts
#       the service. SEE: „Bundle geprüft: signiert, SHA-256 …", the code line,
#       „Warte auf die App …", the job's line „PAIRING: waits for the app as P86
#       expects — ended by the job", and the Nest active in the container. The
#       container stays for a look until `remove` or the next `install`.
#   kz-device nest start <folder> nest-fresh status
#       LXD, the container, its Nest unit, /nest/health, its journal.
#   kz-device nest start <folder> nest-fresh remove
#       the container away (LXD stays).
#
# Runs as the VM's job user `test`, which has sudo (4237o). A test tool,
# never shipped (3273c).
set -euo pipefail
S="sudo -n"
C=nest-fresh
LXC="$S /snap/bin/lxc"
say() { echo "== $*"; }
need_lxd() { [ -x /snap/bin/lxc ] && $LXC info >/dev/null 2>&1 || { echo "error: no LXD yet — run 'nest-fresh setup' once"; exit 2; }; }
exists() { $LXC info "$C" >/dev/null 2>&1; }
in_c() { $LXC exec "$C" -- "$@"; }

case "${1:-status}" in
setup)
	if [ ! -x /snap/bin/lxc ]; then
		say "snap install lxd"
		$S snap install lxd
	fi
	if ! $LXC network show lxdbr0 >/dev/null 2>&1; then
		say "lxd init --auto"
		$S /snap/bin/lxd init --auto
	fi
	$LXC version
	$LXC network list
	;;
install)
	need_lxd
	if exists; then say "deleting the former $C"; $LXC delete --force "$C"; fi
	say "launching a fresh $C (ubuntu:24.04)"
	$LXC launch ubuntu:24.04 "$C" -c limits.memory=768MiB
	for _ in $(seq 1 60); do
		in_c sh -c 'getent hosts aregoland.eu >/dev/null 2>&1' && break
		sleep 2
	done
	in_c sh -c 'getent hosts aregoland.eu' || { echo "error: the container has no network"; $LXC list "$C"; exit 1; }
	# cloud-init still installing packages would hold apt's lock against the installer.
	in_c cloud-init status --wait >/dev/null 2>&1 || true
	say "the container is fresh: $(in_c sh -c 'ls /opt/aregoland-nest 2>/dev/null | wc -l') files in /opt/aregoland-nest, node $(in_c sh -c 'command -v node || echo none')"
	say "RUN: curl -fsSL https://aregoland.eu/nest/install | bash   (as root, no terminal)"
	rc=0
	out=$(mktemp)
	# setsid: no controlling terminal, as `curl … | bash` from a script. The
	# one-code pairing then waits for the app (5927k); the job ends that wait
	# once „Warte auf die App" stands (5357m). timeout only as a floor under a
	# hang (a job must end by itself).
	in_c timeout 1200 setsid bash -c 'curl -fsSL https://aregoland.eu/nest/install | bash' </dev/null >"$out" 2>&1 &
	pid=$!
	shown=0 waited=0
	while kill -0 "$pid" 2>/dev/null && [ "$waited" -lt 900 ]; do
		if grep -q 'Warte auf die App' "$out"; then waited=-1; break; fi
		sleep 2; waited=$((waited + 2))
	done
	if [ "$waited" -eq -1 ]; then
		sleep 3
		in_c pkill -INT -f '/opt/aregoland-nest/nest/index.js' || true
		for _ in $(seq 1 60); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
		shown=1
	fi
	wait "$pid" || rc=$?
	cat "$out"; rm -f "$out"
	say "installer ended with $rc"
	if [ "$shown" -eq 1 ]; then
		say "PAIRING: waits for the app as P86 expects — ended by the job"
	else
		say "PAIRING: no „Warte auf die App“ line — not as P86 expects"
	fi
	say "nest in the container: $(in_c systemctl is-active aregoland-nest 2>/dev/null || true), version $(in_c cat /opt/aregoland-nest/nest/version.json 2>/dev/null || echo none)"
	say "health: $(in_c curl -s -m 5 http://127.0.0.1:8765/nest/health 2>/dev/null || echo '(nothing — an unpaired Nest opens no port)')"
	say "data dir: $(in_c sh -c 'ls /var/lib/aregoland-nest 2>/dev/null' | tr '\n' ' ')"
	;;
status)
	need_lxd
	$LXC list
	if exists; then
		say "nest: $(in_c systemctl is-active aregoland-nest 2>/dev/null || true), version $(in_c cat /opt/aregoland-nest/nest/version.json 2>/dev/null || echo none)"
		say "health: $(in_c curl -s -m 5 http://127.0.0.1:8765/nest/health 2>/dev/null || echo '(nothing)')"
		say "journal:"; in_c journalctl -u aregoland-nest -n 15 --no-pager 2>/dev/null || true
	fi
	;;
remove)
	need_lxd
	if exists; then $LXC delete --force "$C"; say "removed $C"; else say "no $C"; fi
	;;
*) echo "nest-fresh: setup | install | status | remove"; exit 2 ;;
esac
