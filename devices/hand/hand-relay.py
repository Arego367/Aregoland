#!/usr/bin/python3
"""The iPhone hand without its cable (6379), laid by devices/hand.sh install.

hand-serve.sh starts it in place of iproxy when usbmuxd sees no iPhone but
devicectl reaches it over Wi-Fi: it listens on 127.0.0.1:<port> (where
kz-hand always knocks) and carries every connection to the hand test on the
iPhone at the CoreDevice tunnel's address (encrypted, the paired Mac only).
It opens 127.0.0.1:<port> only once the hand on the iPhone answers there:
before that kz-hand finds nothing listening (refused) and waits for the
start, as it does with iproxy; an open port that resets every connection
reads to kz-hand as a hand that ended. It ends with hand-serve.sh (the EXIT
trap kills it).

    hand-relay.py <local port> <iPhone tunnel address> <iPhone port>
"""
import socket
import sys
import threading
import time


def pipe(src: socket.socket, dst: socket.socket) -> None:
    try:
        while True:
            data = src.recv(65536)
            if not data:
                break
            dst.sendall(data)
    except OSError:
        pass
    finally:
        for s in (src, dst):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def carry(client: socket.socket, host: str, port: int) -> None:
    try:
        far = socket.create_connection((host, port), timeout=15)
    except OSError as e:
        print(f"hand-relay: no way to {host}:{port}: {e}", flush=True)
        client.close()
        return
    far.settimeout(None)
    threading.Thread(target=pipe, args=(far, client), daemon=True).start()
    pipe(client, far)
    far.close()
    client.close()


def main() -> None:
    local, host, port = int(sys.argv[1]), sys.argv[2], int(sys.argv[3])
    while True:
        try:
            socket.create_connection((host, port), timeout=5).close()
            break
        except OSError:
            time.sleep(1)
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", local))
    srv.listen(16)
    print(f"hand-relay: 127.0.0.1:{local} → [{host}]:{port}", flush=True)
    while True:
        client, _ = srv.accept()
        threading.Thread(target=carry, args=(client, host, port), daemon=True).start()


if __name__ == "__main__":
    main()
