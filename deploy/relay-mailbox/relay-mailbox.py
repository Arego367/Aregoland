#!/usr/bin/env python3
"""
Relay mailbox — sealed sends for people without a Nest (task 6595b).

WHY. When the recipient has no Nest and the sender's app ends right after
sending, the content stayed on the sender's phone and the recipient got only
an empty wake-up (6583). Aras decided (6583l/6583o, Q1805-1808, Q1814): the
sender's app deposits the SEALED send here at send time, beside the live path;
the recipient's device fetches it on wake-up and on open.

WHAT THE RELAY SEES. Only sealed parcels at a blinded mailbox address — no
content, no sender, no name. The address is

    box = sha256hex("aregoland/relay-mailbox/v1|" + x + "|" + y)

of the recipient DEVICE's sealing key (P-256, the JWK `x`/`y` strings, base64url
without padding). The sender knows that key (it seals to it anyway); the relay
cannot turn the hash back into a device. Parcels are encrypted again at rest
(AES-256-GCM, a key that never leaves this machine; the directory name is an
HMAC of the address, so a copy of the disk shows no address either).

WHO MAY TAKE. Only the device that holds the private half of that key. It
proves it WITHOUT signing (a passkey would prompt, a locked keystore phone
cannot sign on a wake-up) by ECDH against the relay's own proof key:

    K     = HKDF-SHA256(ECDH(device, relay), salt = 32 zero bytes,
                        info = "aregoland/relay-mailbox/v1/proof", 32 bytes)
    proof = hex HMAC-SHA256(K, "aregoland/relay-mailbox/v1/open|" + box + "|" + at)

`at` is the device's clock in ms and must be within 10 min of the relay's.
A good proof gives a token for 10 minutes, bound to that one box.

LIMITS (Aras): at most 7 days, at most 500 MB per mailbox, a parcel at most
the sealed form of an 8 MB file (PARCEL_MAX). Beyond: refused, the sender's
app keeps trying as today. From 90 % disk the relay refuses new parcels (the
machine guard in KZ sets a task already at 70 %).

KEEPS NOTHING ELSE. No access log, no address, no IP is written anywhere; the
per-source rate limit lives in memory only. The figures (machines only:
bytes, parcels, mailboxes with a waiting parcel) go to /run/aregoland-mailbox/
figures every minute for KZ's server monitor.

DOORS (https://relay.aregoland.eu:8443):
    GET    /mailbox/v1/key                 -> {"v":1,"key":{kty,crv,x,y}}
    HEAD   /mailbox/v1/box/<box>/<id>      200 already there | 404 not (no body: a
             sender asks before it uploads a parcel it may have laid already)
    PUT    /mailbox/v1/box/<box>/<id>      body = the sealed parcel (octets)
             201 stored | 200 already there | 413 too large | 507 full | 429 slow down
    POST   /mailbox/v1/open                {"box","key":{"x","y"},"at","proof"}
             -> {"token","parcels":[{"id","size","at"}]} | 403
    GET    /mailbox/v1/parcel/<id>         Authorization: Bearer <token> -> octets
    DELETE /mailbox/v1/parcel/<id>         Authorization: Bearer <token> -> 204
             (pickup acknowledged, or a copy that already arrived live)
    GET    /mailbox/v1/health              -> {"ok":true}

Python 3 standard library plus python3-cryptography (Ubuntu's own package,
already on the relay) — nothing else.
"""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import ssl
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

# ── Limits ─────────────────────────────────────────────────────────────
KEEP_SECONDS = 7 * 24 * 3600                 # Aras: at most 7 days
BOX_MAX_BYTES = 500 * 1000 * 1000            # Aras: at most 500 MB per mailbox
# An 8 MiB file travels base64 inside the JSON of the send (x 4/3) and is
# sealed once more (PWv1 adds 97 bytes): ~11.2 MB. 12 MiB leaves room for
# the rest of the send and nothing larger.
PARCEL_MAX = 12 * 1024 * 1024
DISK_REFUSE_FROM = 0.90                      # refuse new parcels from 90 % disk
CLOCK_SKEW_MS = 10 * 60 * 1000
TOKEN_SECONDS = 10 * 60
LIST_MAX = 200                               # parcels named per open
CONCURRENT_UPLOADS = 8                       # RAM guard (1.8 GB box, coturn beside)
RATE_WINDOW = 600                            # per source, memory only
RATE_BYTES = 1024 * 1024 * 1024              # 1 GiB per source per 10 min
RATE_OPENS = 600                             # opens per source per 10 min
SOCKET_TIMEOUT = 30

DOMAIN_BOX = b"aregoland/relay-mailbox/v1|"
DOMAIN_PROOF_INFO = b"aregoland/relay-mailbox/v1/proof"
DOMAIN_OPEN = "aregoland/relay-mailbox/v1/open|"

STATE = os.environ.get("MAILBOX_STATE", "/var/lib/aregoland-mailbox")
RUN = os.environ.get("MAILBOX_RUN", "/run/aregoland-mailbox")
TLS_DIR = os.environ.get("MAILBOX_TLS", "/etc/aregoland-mailbox/tls")
PORT = int(os.environ.get("MAILBOX_PORT", "8443"))
BIND = os.environ.get("MAILBOX_BIND", "0.0.0.0")
PLAIN = os.environ.get("MAILBOX_PLAIN") == "1"   # local trial only, never on the relay

HEX64 = re.compile(r"^[0-9a-f]{64}$")
B64URL43 = re.compile(r"^[A-Za-z0-9_-]{43}$")


def b64u_dec(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def b64u_enc(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


# ── Keys (laid on first start, never leave the machine) ────────────────
def _read_or_make(path: str, make) -> bytes:
    if os.path.exists(path):
        with open(path, "rb") as f:
            return f.read()
    data = make()
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    os.replace(tmp, path)
    return data


os.makedirs(os.path.join(STATE, "keys"), mode=0o700, exist_ok=True)
os.makedirs(os.path.join(STATE, "boxes"), mode=0o700, exist_ok=True)
STORE_KEY = _read_or_make(os.path.join(STATE, "keys", "store.key"), lambda: secrets.token_bytes(32))
_PROOF_PEM = _read_or_make(
    os.path.join(STATE, "keys", "proof.pem"),
    lambda: ec.generate_private_key(ec.SECP256R1()).private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()),
)
PROOF_KEY = serialization.load_pem_private_key(_PROOF_PEM, password=None)
_pub = PROOF_KEY.public_key().public_numbers()
PROOF_JWK = {"kty": "EC", "crv": "P-256",
             "x": b64u_enc(_pub.x.to_bytes(32, "big")), "y": b64u_enc(_pub.y.to_bytes(32, "big"))}
AEAD = AESGCM(STORE_KEY)


def box_of(x: str, y: str) -> str:
    return hashlib.sha256(DOMAIN_BOX + x.encode() + b"|" + y.encode()).hexdigest()


def box_dir(box: str) -> str:
    return os.path.join(STATE, "boxes", hmac.new(STORE_KEY, box.encode(), hashlib.sha256).hexdigest())


def parcel_path(box: str, pid: str) -> str:
    return os.path.join(box_dir(box), pid + ".p")


def box_bytes(d: str) -> int:
    total = 0
    try:
        with os.scandir(d) as it:
            for e in it:
                if e.name.endswith(".p"):
                    total += e.stat().st_size
    except FileNotFoundError:
        pass
    return total


def disk_too_full() -> bool:
    u = shutil.disk_usage(STATE)
    return u.total > 0 and (u.used / u.total) >= DISK_REFUSE_FROM


# ── Memory-only state ──────────────────────────────────────────────────
_lock = threading.Lock()
_box_locks: dict = {}
_tokens: dict = {}          # token -> (box, expires)
_rate: dict = {}            # source -> [window_start, bytes, opens]
_uploads = threading.BoundedSemaphore(CONCURRENT_UPLOADS)


def box_lock(box: str) -> threading.Lock:
    with _lock:
        lk = _box_locks.get(box)
        if lk is None:
            lk = _box_locks[box] = threading.Lock()
        return lk


def rate_ok(source: str, add_bytes: int = 0, add_open: int = 0) -> bool:
    now = time.time()
    with _lock:
        r = _rate.get(source)
        if r is None or now - r[0] > RATE_WINDOW:
            r = _rate[source] = [now, 0, 0]
        if r[1] + add_bytes > RATE_BYTES or r[2] + add_open > RATE_OPENS:
            return False
        r[1] += add_bytes
        r[2] += add_open
        return True


def proof_ok(box: str, x: str, y: str, at: int, proof: str) -> bool:
    if not (B64URL43.match(x) and B64URL43.match(y) and HEX64.match(proof)):
        return False
    if box_of(x, y) != box:
        return False
    if abs(int(time.time() * 1000) - at) > CLOCK_SKEW_MS:
        return False
    try:
        peer = ec.EllipticCurvePublicNumbers(
            int.from_bytes(b64u_dec(x), "big"), int.from_bytes(b64u_dec(y), "big"), ec.SECP256R1()).public_key()
        shared = PROOF_KEY.exchange(ec.ECDH(), peer)
    except Exception:
        return False
    k = HKDF(algorithm=hashes.SHA256(), length=32, salt=bytes(32), info=DOMAIN_PROOF_INFO).derive(shared)
    want = hmac.new(k, (DOMAIN_OPEN + box + "|" + str(at)).encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, proof)


def token_box(header: str):
    if not header or not header.startswith("Bearer "):
        return None
    tok = header[7:].strip()
    now = time.time()
    with _lock:
        t = _tokens.get(tok)
        if not t or t[1] < now:
            _tokens.pop(tok, None)
            return None
        return t[0]


# ── Sweep and figures ──────────────────────────────────────────────────
def sweep_and_count() -> None:
    now = time.time()
    total = parcels = boxes = 0
    root = os.path.join(STATE, "boxes")
    try:
        dirs = list(os.scandir(root))
    except FileNotFoundError:
        dirs = []
    for d in dirs:
        if not d.is_dir():
            continue
        left = 0
        with os.scandir(d.path) as it:
            for e in it:
                try:
                    st = e.stat()
                except FileNotFoundError:
                    continue
                if e.name.endswith(".tmp") and now - st.st_mtime > 3600:
                    _unlink(e.path)
                    continue
                if not e.name.endswith(".p"):
                    continue
                if now - st.st_mtime > KEEP_SECONDS:
                    _unlink(e.path)
                    continue
                left += 1
                total += st.st_size
        if left == 0:
            try:
                os.rmdir(d.path)
            except OSError:
                pass
        else:
            parcels += left
            boxes += 1
    with _lock:
        for tok in [t for t, v in _tokens.items() if v[1] < now]:
            del _tokens[tok]
        for src in [s for s, r in _rate.items() if now - r[0] > RATE_WINDOW]:
            del _rate[src]
    try:
        os.makedirs(RUN, exist_ok=True)
        tmp = os.path.join(RUN, "figures.tmp")
        with open(tmp, "w") as f:
            f.write(f"bytes {total}\nparcels {parcels}\nboxes {boxes}\nat {int(now)}\n")
        os.chmod(tmp, 0o644)
        os.replace(tmp, os.path.join(RUN, "figures"))
    except OSError:
        pass


def _unlink(p: str) -> None:
    try:
        os.unlink(p)
    except FileNotFoundError:
        pass


def sweeper() -> None:
    while True:
        try:
            sweep_and_count()
        except Exception as e:  # never an address in the message
            print(f"sweep failed: {type(e).__name__}", file=sys.stderr, flush=True)
        time.sleep(60)


# ── HTTP ───────────────────────────────────────────────────────────────
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "aregoland-mailbox"
    sys_version = ""

    def log_message(self, *args):  # keeps nothing: no access log
        pass

    def log_error(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(SOCKET_TIMEOUT)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Cache-Control", "no-store")

    def _json(self, code: int, body: dict):
        data = json.dumps(body).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _empty(self, code: int):
        self.send_response(code)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _drain_refuse(self, code: int, body: dict, length: int):
        # Answer without reading a large body; close so the rest is not parsed as a request.
        self.close_connection = True
        self._json(code, body)

    def _source(self) -> str:
        return self.client_address[0]

    def do_OPTIONS(self):
        self._empty(204)

    def do_GET(self):
        p = self.path.split("?", 1)[0]
        if p == "/mailbox/v1/key":
            return self._json(200, {"v": 1, "key": PROOF_JWK})
        if p == "/mailbox/v1/health":
            return self._json(200, {"ok": True})
        m = re.match(r"^/mailbox/v1/parcel/([0-9a-f]{64})$", p)
        if m:
            box = token_box(self.headers.get("Authorization", ""))
            if not box:
                return self._json(403, {"error": "token"})
            pid = m.group(1)
            try:
                with open(parcel_path(box, pid), "rb") as f:
                    blob = f.read()
                plain = AEAD.decrypt(blob[:12], blob[12:], (box + "|" + pid).encode())
            except FileNotFoundError:
                return self._json(404, {"error": "gone"})
            except Exception:
                return self._json(500, {"error": "unreadable"})
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(plain)))
            self.end_headers()
            self.wfile.write(plain)
            return
        self._json(404, {"error": "no such door"})

    def do_HEAD(self):
        p = self.path.split("?", 1)[0]
        m = re.match(r"^/mailbox/v1/box/([0-9a-f]{64})/([0-9a-f]{64})$", p)
        code = 404
        if m and os.path.exists(parcel_path(m.group(1), m.group(2))):
            code = 200
        self.send_response(code)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_PUT(self):
        p = self.path.split("?", 1)[0]
        m = re.match(r"^/mailbox/v1/box/([0-9a-f]{64})/([0-9a-f]{64})$", p)
        if not m:
            return self._json(404, {"error": "no such door"})
        box, pid = m.group(1), m.group(2)
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.close_connection = True
            return self._json(411, {"error": "length"})
        if length <= 0:
            return self._json(400, {"error": "empty"})
        if length > PARCEL_MAX:
            return self._drain_refuse(413, {"error": "too large", "max": PARCEL_MAX}, length)
        if not rate_ok(self._source(), add_bytes=length):
            return self._drain_refuse(429, {"error": "slow down"}, length)
        path = parcel_path(box, pid)
        if os.path.exists(path):
            self.close_connection = True
            return self._json(200, {"stored": True, "again": True})
        if disk_too_full():
            return self._drain_refuse(507, {"error": "full", "full": "disk"}, length)
        if not _uploads.acquire(timeout=20):
            return self._drain_refuse(503, {"error": "busy"}, length)
        try:
            body = self._read_exact(length)
            if body is None:
                self.close_connection = True
                return
            with box_lock(box):
                d = box_dir(box)
                if os.path.exists(path):
                    return self._json(200, {"stored": True, "again": True})
                if box_bytes(d) + length + 28 > BOX_MAX_BYTES:
                    return self._json(507, {"error": "full", "full": "box"})
                os.makedirs(d, mode=0o700, exist_ok=True)
                nonce = secrets.token_bytes(12)
                blob = nonce + AEAD.encrypt(nonce, body, (box + "|" + pid).encode())
                tmp = path + "." + secrets.token_hex(4) + ".tmp"
                fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as f:
                    f.write(blob)
                os.replace(tmp, path)
            return self._json(201, {"stored": True})
        finally:
            _uploads.release()

    def _read_exact(self, n: int):
        chunks = []
        left = n
        try:
            while left > 0:
                c = self.rfile.read(min(left, 256 * 1024))
                if not c:
                    return None
                chunks.append(c)
                left -= len(c)
        except (OSError, TimeoutError):
            return None
        return b"".join(chunks)

    def do_POST(self):
        p = self.path.split("?", 1)[0]
        if p != "/mailbox/v1/open":
            return self._json(404, {"error": "no such door"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 4096:
            self.close_connection = True
            return self._json(400, {"error": "bad request"})
        if not rate_ok(self._source(), add_open=1):
            self.close_connection = True
            return self._json(429, {"error": "slow down"})
        raw = self._read_exact(length)
        try:
            q = json.loads(raw or b"")
            box = str(q["box"])
            key = q["key"]
            x, y = str(key["x"]), str(key["y"])
            at = int(q["at"])
            proof = str(q["proof"])
        except Exception:
            return self._json(400, {"error": "bad request"})
        if not HEX64.match(box) or not proof_ok(box, x, y, at, proof):
            return self._json(403, {"error": "proof"})
        token = secrets.token_urlsafe(32)
        with _lock:
            _tokens[token] = (box, time.time() + TOKEN_SECONDS)
        items = []
        try:
            with os.scandir(box_dir(box)) as it:
                for e in it:
                    if e.name.endswith(".p") and HEX64.match(e.name[:-2]):
                        st = e.stat()
                        items.append({"id": e.name[:-2], "size": max(0, st.st_size - 28), "at": int(st.st_mtime * 1000)})
        except FileNotFoundError:
            pass
        items.sort(key=lambda i: i["at"])
        return self._json(200, {"token": token, "expiresIn": TOKEN_SECONDS,
                                "parcels": items[:LIST_MAX], "more": len(items) > LIST_MAX})

    def do_DELETE(self):
        p = self.path.split("?", 1)[0]
        m = re.match(r"^/mailbox/v1/parcel/([0-9a-f]{64})$", p)
        if not m:
            return self._json(404, {"error": "no such door"})
        box = token_box(self.headers.get("Authorization", ""))
        if not box:
            return self._json(403, {"error": "token"})
        with box_lock(box):
            _unlink(parcel_path(box, m.group(1)))
            try:
                os.rmdir(box_dir(box))
            except OSError:
                pass
        return self._empty(204)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def handle_error(self, request, client_address):  # no address into the journal
        pass


def main() -> None:
    srv = Server((BIND, PORT), Handler)
    if not PLAIN:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(os.path.join(TLS_DIR, "fullchain.pem"), os.path.join(TLS_DIR, "privkey.pem"))
        # The handshake runs in the request's own thread (first read), not in
        # accept(): a slow or silent client must not hold the door for others.
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=sweeper, daemon=True).start()
    print(f"relay mailbox listening on {PORT} ({'plain' if PLAIN else 'tls'})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
