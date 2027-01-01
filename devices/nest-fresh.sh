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
#   kz-device nest start <folder> nest-fresh code
#       (6116er) after `install`: points this Nest at the test world (dev, never
#       live — a test app's account lives there), runs its updater once (it lays
#       the emergency console), starts the pairing and prints the 12 characters.
#       A test app enters them: `kz-device windows job start-test-app nest <code>`.
#   kz-device nest start <folder> nest-fresh wait
#       waits up to 3 min for „Verbunden mit …", then the Nest's state.
#   kz-device nest start <folder> nest-fresh console-file
#       (6116er) lays the sent folder's nest-emergency.js into the container —
#       the console of a Nest version that is not live yet.
#   kz-device nest start <folder> nest-fresh console [entry…]
#       (6116er) opens the container's console as a person would, types each
#       entry with Enter and prints what stands there; no entry = only look, an
#       entry `sleep:<s>` waits. No spaces in an entry (the door splits there). For card 10 P312: a wrong code, the right one,
#       2, 3, 4, the same code again; an unused code after more than an hour.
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
code)
	need_lxd; exists || { echo "error: no $C yet — run 'nest-fresh install' first"; exit 2; }
	in_c sed -i -e 's#^AREGOLAND_SERVER_URL=.*#AREGOLAND_SERVER_URL=https://dev.aregoland.de#' \
		-e 's#^AREGOLAND_WS_URL=.*#AREGOLAND_WS_URL=wss://dev.aregoland.de/ws-signal#' /etc/aregoland-nest.env
	in_c grep '^AREGOLAND_' /etc/aregoland-nest.env
	say "updater run (lays the emergency console)"
	in_c systemctl start aregoland-nest-update.service || true
	in_c journalctl -u aregoland-nest-update -n 8 --no-pager -o cat || true
	in_c rm -f /run/nest-pair.log
	in_c systemd-run --quiet --collect --unit=nest-fresh-pair sh -c 'exec /usr/local/bin/aregoland-nest-pair </dev/null >/run/nest-pair.log 2>&1'
	for _ in $(seq 1 30); do sleep 1; in_c grep -qs 'Warte auf die App' /run/nest-pair.log && break; done
	in_c tail -25 /run/nest-pair.log
	;;
wait)
	need_lxd
	for _ in $(seq 1 90); do in_c grep -qs 'Verbunden mit\|bgebrochen' /run/nest-pair.log && break; sleep 2; done
	in_c tail -8 /run/nest-pair.log
	sleep 5
	say "nest: $(in_c systemctl is-active aregoland-nest || true), health: $(in_c curl -s -m 5 http://127.0.0.1:8765/nest/health || echo '(nothing)')"
	;;
console-file)
	need_lxd; exists || { echo "error: no $C yet"; exit 2; }
	src="$(cd "$(dirname "$0")/.." && pwd)/daemon/nest/nest-emergency.js"
	[ -f "$src" ] || { echo "error: no daemon/ in the sent folder ($src)"; exit 2; }
	# both places: the updater copies the program folder's file over a differing one
	for d in /opt/aregoland-nest/nest /usr/local/lib/aregoland-nest; do $LXC file push --mode 0644 - "$C$d/nest-emergency.js" <"$src"; done
	in_c systemctl restart console-getty
	say "laid: $(in_c sha256sum /usr/local/lib/aregoland-nest/nest-emergency.js | cut -c1-12), here $(sha256sum "$src" | cut -c1-12)"
	;;
console)
	need_lxd; exists || { echo "error: no $C yet"; exit 2; }
	shift
	pgrep -af 'lxc console|forkconsole' | grep -v pgrep && { echo "(a former look still holds the console — ended)"; $S pkill -f "lxc console $C" || true; $S pkill -f "forkconsole.*$C" || true; sleep 2; } || true
	# stdin of the pty child is its own terminal; the program comes as an argument
	python3 -c '
import os, pty, re, select, sys, time
name, entries = sys.argv[1], sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm"
    os.execvp("sudo", ["sudo", "-n", "/snap/bin/lxc", "console", name])
# prints what comes until it was quiet for `quiet` s, `most` s at the longest
def read(quiet, most):
    out, end = b"", time.time() + most
    while time.time() < end and select.select([fd], [], [], quiet)[0]:
        try:
            d = os.read(fd, 65536)
        except OSError:
            break
        if not d:
            break
        out += d
    text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", out.decode("utf-8", "replace")).replace("\r", "")
    print(text, end="", flush=True)
read(4, 8)
if not entries:
    os.write(fd, b"\r"); read(2, 6)
for e in entries:
    if e.startswith("sleep:"):
        time.sleep(float(e[6:])); read(1, 5); continue
    print(f"\n[types: {e}]", flush=True)
    os.write(fd, e.encode() + b"\r")
    read(5, 25)  # a wrong code asks again after 3 s, the network check takes up to 10 s
# detach (ctrl-a, then q as its own key) and see the client gone — a client
# left behind keeps the console and the next look is refused
try:
    os.write(fd, b"\x01"); time.sleep(0.5); os.write(fd, b"q")
except OSError:
    pass
read(2, 4)
os.close(fd)
os.waitpid(pid, 0)
print()
' "$C" "$@"
	;;
status)
	need_lxd
	$LXC list
	if exists; then
		say "nest: $(in_c systemctl is-active aregoland-nest 2>/dev/null || true), version $(in_c cat /opt/aregoland-nest/nest/version.json 2>/dev/null || echo none)"
		say "health: $(in_c curl -s -m 5 http://127.0.0.1:8765/nest/health 2>/dev/null || echo '(nothing)')"
		say "console:"; in_c systemctl list-units --no-pager --plain --no-legend '*getty*' || true
		in_c ps -eo tty,etimes,args --no-headers | grep -i 'getty\|nest-emergency' || true
		say "journal:"; in_c journalctl -u aregoland-nest -n 15 --no-pager 2>/dev/null || true
	fi
	;;
remove)
	need_lxd
	if exists; then $LXC delete --force "$C"; say "removed $C"; else say "no $C"; fi
	;;
*) echo "nest-fresh: setup | install | code | wait | console-file | console [entry…] | status | remove"; exit 2 ;;
esac
