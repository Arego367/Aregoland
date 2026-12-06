#!/bin/bash
# The Linux VM's way to the Nest-Test VM's FIRST Nest under the ONE address
# every device of its account uses (cover sheet 5665): http://127.0.0.1:8765.
#
# Why: the Nest's address list travels between an account's devices (4237t,
# value pot nest_endpoints, last list wins). The Galaxy reaches the Nest only
# as http://127.0.0.1:8765 (adb reverse + the laptop's relay,
# devices/nest-galaxy.ps1); an address only the Linux VM can resolve
# (nest-test.mshome.net) would travel to the phone and stand there unreachable.
# So the Linux VM gets a relay of its own on its loopback:
#   127.0.0.1:8765  ->  nest-test.mshome.net:8765 (the first Nest; `second`: :8766)
# and its app's Nest address is http://127.0.0.1:8765 too.
#
#   kz-device linux start <folder> nest-linux-relay on [second]
#       starts the relay (python3, detached, outlives the job) and lays an
#       autostart entry (~/.config/autostart/aregoland-nest-relay.desktop), so it
#       comes back with the desktop session after a VM reboot. SEE: health
#       through the relay = the Nest's /nest/health.
#   kz-device linux start <folder> nest-linux-relay status
#       the relay's process and target, the port, health direct and through it.
#   kz-device linux start <folder> nest-linux-relay off
#       relay and autostart entry away.
#
# A test tool, never shipped (3273c).
set -euo pipefail
PORT=8765
TARGET=nest-test.mshome.net
TPORT=8765
[ "${2:-}" = second ] && TPORT=8766
DIR=$HOME/kz
RELAY=$DIR/nest-relay.py
LOG=$DIR/nest-relay.log
AUTO=$HOME/.config/autostart/aregoland-nest-relay.desktop

health() { curl -s -m 5 "$1/nest/health" 2>/dev/null || echo "(nothing answers at $1)"; }
pids() { pgrep -f "python3 $RELAY" || true; }

write_relay() {
	mkdir -p "$DIR"
	cat > "$RELAY" <<'PY'
# 5665: 127.0.0.1:<port> -> <target>:<tport>, one pair of streams per connection.
import asyncio, sys
port, target, tport = int(sys.argv[1]), sys.argv[2], int(sys.argv[3])

async def pipe(r, w):
    try:
        while True:
            b = await r.read(65536)
            if not b:
                break
            w.write(b)
            await w.drain()
    except Exception:
        pass
    finally:
        try:
            w.write_eof()
        except Exception:
            pass

async def serve(cr, cw):
    try:
        tr, tw = await asyncio.wait_for(asyncio.open_connection(target, tport), 10)
    except Exception as e:
        print(f"connect {target}:{tport} failed: {e}", flush=True)
        cw.close()
        return
    await asyncio.gather(pipe(cr, tw), pipe(tr, cw))
    cw.close(); tw.close()

async def main():
    srv = await asyncio.start_server(serve, "127.0.0.1", port)
    print(f"relay 127.0.0.1:{port} -> {target}:{tport}", flush=True)
    async with srv:
        await srv.serve_forever()

asyncio.run(main())
PY
}

case "${1:-status}" in
on)
	for p in $(pids); do kill "$p" 2>/dev/null || true; echo "former relay ended (pid $p)"; done
	sleep 1
	if grep -q ":$PORT" <<<"$(ss -ltn "sport = :$PORT")"; then
		echo "error: something else listens on 127.0.0.1:$PORT:"; ss -ltnp "sport = :$PORT"; exit 1
	fi
	write_relay
	setsid nohup python3 "$RELAY" "$PORT" "$TARGET" "$TPORT" >"$LOG" 2>&1 </dev/null &
	mkdir -p "$(dirname "$AUTO")"
	cat > "$AUTO" <<EOF
[Desktop Entry]
Type=Application
Name=Aregoland Nest relay (test, 5665)
Exec=python3 $RELAY $PORT $TARGET $TPORT
X-GNOME-Autostart-enabled=true
NoDisplay=true
EOF
	sleep 2
	echo "relay: $(pids | tr '\n' ' ')-> $TARGET:$TPORT ($(head -1 "$LOG" 2>/dev/null))"
	echo "health direct:        $(health "http://$TARGET:$TPORT")"
	echo "health through relay: $(health "http://127.0.0.1:$PORT")"
	echo "In the app on this VM: Nest address http://127.0.0.1:$PORT"
	;;
status)
	p=$(pids | tr '\n' ' ')
	if [ -n "$p" ]; then echo "relay runs (pid $p): $(ps -o args= -p "${p%% *}")"; else echo "relay does not run"; fi
	echo "autostart: $([ -f "$AUTO" ] && echo present || echo absent)"
	echo "listening on $PORT: $(ss -ltn "sport = :$PORT" | tail -n +2 | wc -l)"
	echo "health direct (first Nest): $(health "http://$TARGET:8765")"
	echo "health through relay:       $(health "http://127.0.0.1:$PORT")"
	echo "relay log:"; tail -5 "$LOG" 2>/dev/null || echo "(none)"
	;;
off)
	for p in $(pids); do kill "$p" 2>/dev/null || true; echo "relay ended (pid $p)"; done
	rm -f "$AUTO"
	echo off
	;;
*) echo "nest-linux-relay: on [second] | status | off"; exit 2 ;;
esac
