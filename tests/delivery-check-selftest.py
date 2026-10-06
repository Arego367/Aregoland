#!/usr/bin/env python3
"""Prueft den Abgleich von aussen (1396c, .forgejo/scripts/delivery-check.py).

Kein Netz nach draussen: ein kleiner HTTP-Server auf 127.0.0.1 spielt die
Auslieferung, samt nginx' Rueckfall auf index.html fuer fehlende Dateien. Die
Liste wird mit einem Wegwerf-Schluessel unterschrieben — das Unterschreiben
steht nur hier im Test, der Abgleich selbst kann es nicht.

Warum: der Abgleich ist die einzige Stelle, die merkt, dass ausgeliefert wird,
was wir nicht gebaut haben. Im Normalfall tut er nichts; ob er im Ernstfall
anschlaegt, sieht man ihm im Betrieb nicht an.

Von Hand:  python3 tests/delivery-check-selftest.py
"""

import base64
import hashlib
import http.server
import importlib.util
import os
import shutil
import sys
import tempfile
import threading

WURZEL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location(
    "delivery_check", os.path.join(WURZEL, ".forgejo", "scripts", "delivery-check.py"))
w = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(w)

FEHLER = []


def pruefe(beschreibung, bedingung):
    print("  %s  %s" % ("ok " if bedingung else "ROT", beschreibung))
    if not bedingung:
        FEHLER.append(beschreibung)


# ── Ed25519: RFC 8032, Test 1 und 2 ──────────────────────────────────────────
PK1 = bytes.fromhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
SIG1 = bytes.fromhex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
                     "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
PK2 = bytes.fromhex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c")
SIG2 = bytes.fromhex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
                     "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")
pruefe("RFC 8032 Test 1 gilt", w.ed25519_pruefen(PK1, b"", SIG1))
pruefe("RFC 8032 Test 2 gilt", w.ed25519_pruefen(PK2, b"\x72", SIG2))
pruefe("falsche Nachricht gilt NICHT", not w.ed25519_pruefen(PK2, b"\x73", SIG2))
pruefe("fremder Schluessel gilt NICHT", not w.ed25519_pruefen(PK1, b"\x72", SIG2))
pruefe("verbogene Signatur gilt NICHT",
       not w.ed25519_pruefen(PK1, b"", SIG1[:40] + bytes([SIG1[40] ^ 1]) + SIG1[41:]))


# ── Unterschreiben (nur im Test) ─────────────────────────────────────────────
def _kodieren(pt):
    zinv = pow(pt[2], w._P - 2, w._P)
    x, y = pt[0] * zinv % w._P, pt[1] * zinv % w._P
    return (y | ((x & 1) << 255)).to_bytes(32, "little")


def schluessel_aus(geheim):
    h = hashlib.sha512(geheim).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:], _kodieren(w._mul(a, w._G))


def signieren(geheim, nachricht):
    a, praefix, pk = schluessel_aus(geheim)
    r = int.from_bytes(hashlib.sha512(praefix + nachricht).digest(), "little") % w._Q
    rb = _kodieren(w._mul(r, w._G))
    k = int.from_bytes(hashlib.sha512(rb + pk + nachricht).digest(), "little") % w._Q
    return rb + ((r + k * a) % w._Q).to_bytes(32, "little")


pruefe("Test-Signierer und Pruefer passen zusammen",
       w.ed25519_pruefen(schluessel_aus(b"\x01" * 32)[2], b"x", signieren(b"\x01" * 32, b"x")))

GEHEIM = b"\x07" * 32
KID = b"\x24\x89\x20\xa6\xe7\xa8\x3f\x4f"
SCHLUESSEL = (KID, schluessel_aus(GEHEIM)[2])


def minisig(daten, geheim=GEHEIM, kid=KID):
    sig = signieren(geheim, hashlib.blake2b(daten, digest_size=64).digest())
    tc = b"timestamp:1\tfile:SHA256SUMS"
    return ("untrusted comment: signature from tauri secret key\n"
            + base64.b64encode(b"ED" + kid + sig).decode() + "\n"
            + "trusted comment: " + tc.decode() + "\n"
            + base64.b64encode(signieren(geheim, sig + tc)).decode() + "\n").encode()


pruefe("der echte oeffentliche Schluessel aus tauri.conf.json ist lesbar",
       len(w.schluessel_lesen()[1]) == 32)


# ── Eine gespielte Auslieferung ──────────────────────────────────────────────
DIST = tempfile.mkdtemp()


# Der gespielte dev.-Block: Basic-Auth wie `.htpasswd-dev`, und auf Wunsch ein
# Einschub in text/html wie ein `sub_filter` — keine Datei wird dabei geaendert.
DEV = {"zugang": None, "einschub": None, "seite404": True}


class Nginx(http.server.SimpleHTTPRequestHandler):
    """Wie `try_files $uri $uri/ /index.html`: Fehlendes wird zur App-Seite."""
    def __init__(self, *a, **k):
        super().__init__(*a, directory=DIST, **k)

    def _auth_ok(self):
        if DEV["zugang"] is None:
            return True
        soll = "Basic " + base64.b64encode(DEV["zugang"].encode()).decode()
        if self.headers.get("Authorization") == soll:
            return True
        self.send_response(401)
        self.send_header("Content-Length", "0")
        self.end_headers()
        return False

    def do_HEAD(self):
        if self._auth_ok():
            super().do_HEAD()

    def do_GET(self):
        if not self._auth_ok():
            return
        if DEV["einschub"] and self.path.split("?")[0] in ("/", "/index.html"):
            leib = open(os.path.join(DIST, "index.html"), "rb").read().replace(
                b"</script>", b"</script>" + DEV["einschub"], 1)
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(leib)))
            self.end_headers()
            self.wfile.write(leib)
            return
        if self.path.split("?")[0] == "/404.html" and DEV["seite404"] is not None:
            # wie `error_page 404 /404.html` + `internal` (2961h): die Seite, aber Status 404
            leib = DEV["seite404"] if DEV["seite404"] is not True else open(
                os.path.join(DIST, "404.html"), "rb").read()
            self.send_response(404)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(leib)))
            self.end_headers()
            self.wfile.write(leib)
            return
        super().do_GET()

    def translate_path(self, path):
        echt = super().translate_path(path)
        return echt if os.path.isfile(echt) else os.path.join(DIST, "index.html")

    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Nginx)
threading.Thread(target=server.serve_forever, daemon=True).start()
ZIEL = {"name": "app", "basis": "http://127.0.0.1:%d" % server.server_port,
        "auslassen": set(), "auth": None}
COMMIT = "a" * 40


def schreiben(pfad, inhalt):
    voll = os.path.join(DIST, pfad)
    os.makedirs(os.path.dirname(voll), exist_ok=True)
    with open(voll, "wb") as f:
        f.write(inhalt)


def bauen(signier_geheim=GEHEIM):
    shutil.rmtree(DIST)
    os.makedirs(DIST)
    schreiben("index.html", b"<!doctype html><script src=/assets/main-a.js></script>")
    schreiben("assets/main-a.js", b"console.log(1)")
    schreiben("bedienung/0 Übersicht Bedienung.md", b"# Hallo")
    schreiben("404.html", b"<!doctype html><title>Nicht gefunden</title>")
    schreiben("build-commit.txt", COMMIT.encode() + b"\n")
    zeilen = []
    for wurzel, _, dateien in os.walk(DIST):
        for d in dateien:
            p = os.path.relpath(os.path.join(wurzel, d), DIST)
            zeilen.append("%s  %s" % (hashlib.sha256(open(os.path.join(DIST, p), "rb").read())
                                      .hexdigest(), p))
    liste = ("\n".join(sorted(zeilen, key=lambda z: z.split("  ", 1)[1])) + "\n").encode()
    alt = 1_700_000_000
    for wurzel, _, dateien in os.walk(DIST):
        for d in dateien:
            os.utime(os.path.join(wurzel, d), (alt, alt))
    schreiben("SHA256SUMS", liste)
    schreiben("SHA256SUMS.minisig", minisig(liste, signier_geheim))
    os.utime(os.path.join(DIST, "SHA256SUMS"), (alt + 10, alt + 10))


def lauf(stufe):
    erg = w.ziel_pruefen(ZIEL, stufe, SCHLUESSEL, lambda sha: True)
    return erg, [k for k, _ in erg["befunde"]]


bauen()
erg, b = lauf(1)
pruefe("heile Auslieferung, Stufe 1 → nichts", b == [])
erg, b = lauf(2)
pruefe("heile Auslieferung, Stufe 2 → nichts (auch Pfad mit Leerzeichen/Umlaut)", b == [])

bauen()
schreiben("assets/main-a.js", b"console.log(2)")  # neue mtime
erg, b = lauf(1)
pruefe("geaenderte Datei mit neuer Zeit → Stufe 1 merkt es", "app:assets/main-a.js" in b)
os.utime(os.path.join(DIST, "assets/main-a.js"), (1_700_000_000, 1_700_000_000))
erg, b = lauf(1)
pruefe("mit zurueckgestellter Zeit sieht Stufe 1 es NICHT (benannte Grenze)", b == [])
erg, b = lauf(2)
pruefe("… Stufe 2 aber doch (der Beweis)", "app:assets/main-a.js" in b)

bauen()
schreiben("index.html", b"<!doctype html><script src=/evil.js></script><script src=/assets/main-a.js></script>")
os.utime(os.path.join(DIST, "index.html"), (1_700_000_000, 1_700_000_000))
erg, b = lauf(1)
pruefe("Einschub in index.html → schon Stufe 1 (HTML wird immer voll geladen)",
       "app:index.html" in b)

bauen()
os.remove(os.path.join(DIST, "assets/main-a.js"))
erg, b = lauf(1)
pruefe("fehlende Datei (nginx liefert die App-Seite) → gemeldet", "app:assets/main-a.js" in b)

bauen()
os.remove(os.path.join(DIST, "SHA256SUMS"))
erg, b = lauf(1)
pruefe("fehlende Liste → gemeldet, nicht still", b == ["app:liste-fehlt"] and erg["fehlt_liste"])

bauen()
schreiben("assets/main-a.js", b"console.log(3)")
liste = open(os.path.join(DIST, "SHA256SUMS"), "rb").read().replace(
    hashlib.sha256(b"console.log(1)").hexdigest().encode(),
    hashlib.sha256(b"console.log(3)").hexdigest().encode())
schreiben("SHA256SUMS", liste)
erg, b = lauf(2)
pruefe("Liste umgeschrieben, damit sie passt → Unterschrift ungueltig", b == ["app:unterschrift"])

bauen(signier_geheim=b"\x09" * 32)
erg, b = lauf(1)
pruefe("mit fremdem Schluessel unterschrieben → gemeldet", b == ["app:unterschrift"])

bauen()
schreiben("build-commit.txt", b"b" * 40 + b"\n")
os.utime(os.path.join(DIST, "build-commit.txt"), (1_700_000_000, 1_700_000_000))
erg, b = lauf(1)
pruefe("fremde build-commit.txt → gemeldet", "app:build-commit.txt" in b)

ZIEL["auslassen"] = {"index.html"}
bauen()
schreiben("index.html", b"umgebogen")
erg, b = lauf(2)
pruefe("ausgelassene Pfade (nginx biegt sie mit Absicht um) → nicht gemeldet", b == [])
ZIEL["auslassen"] = set()

# 404.html: nginx liefert sie nur mit Status 404 (2961h) — die Bytes zaehlen.
bauen()
erg, b = lauf(1)
pruefe("404.html mit Status 404 und den gebauten Bytes → nichts", b == [])
DEV["seite404"] = b"<!doctype html><script src=//fremd.example/x.js></script>"
erg, b = lauf(1)
pruefe("404.html mit Status 404, aber fremden Bytes → gemeldet", b == ["app:404.html"])
DEV["seite404"] = None
os.remove(os.path.join(DIST, "404.html"))
erg, b = lauf(1)
pruefe("404.html fehlt (die App-Seite kommt mit 200) → gemeldet", b == ["app:404.html"])
DEV["seite404"] = True
bauen()
_holen = w.holen
w.holen = lambda ziel, pfad, methode="GET": (
    (404, {}, open(os.path.join(DIST, "index.html"), "rb").read())
    if pfad == "index.html" else _holen(ziel, pfad, methode))
erg, b = lauf(1)
w.holen = _holen
pruefe("… eine andere Datei mit Status 404 bleibt ein Befund, auch mit den gebauten Bytes",
       b == ["app:index.html"])

pruefe("Stufe: 03:05 UTC → 2, 04:05 UTC → 1",
       w.stufe_waehlen("auto", w.datetime.datetime(2026, 9, 25, 3, 5)) == 2
       and w.stufe_waehlen("auto", w.datetime.datetime(2026, 9, 25, 4, 5)) == 1)

# ── dev.: hinter Basic-Auth, eigener nginx-Block (1396s) ─────────────────────
bauen()
DEV["zugang"] = "dev:geheim"
ZIEL["auth"] = True
erg, b = lauf(1)
pruefe("dev. ohne Zugang → sichtbar ungeprueft, nicht still in Ordnung", b == ["app:ungeprueft"])
ZIEL["auth"] = "dev:falsch"
erg, b = lauf(1)
pruefe("dev. mit abgewiesenem Zugang (401) → ungeprueft gemeldet", b == ["app:ungeprueft"])
ZIEL["auth"] = "dev:geheim"
erg, b = lauf(2)
pruefe("dev. mit Zugang, heile Auslieferung → nichts", b == [])
DEV["einschub"] = b"<script src=//fremd.example/x.js></script>"
erg, b = lauf(1)
pruefe("Mutant im nginx-Block von dev. (Einschub, keine Datei geaendert) → gemeldet",
       b == ["app:index.html"])
DEV.update(zugang=None, einschub=None)
ZIEL["auth"] = None

# ── Keine Antwort mitten im Lauf (Fehler #161: Neustart des App-Servers) ──────
# Eine stumme Datei ist „unerreichbar", nie „veraendert" — und nie still gut.
echt_holen = w.holen
STUMM = {"pfade": set(), "rest": 0}


def holen_mit_loch(ziel, pfad, methode="GET"):
    if pfad in STUMM["pfade"] and STUMM["rest"] > 0:
        STUMM["rest"] -= 1
        return None, {}, b""
    return echt_holen(ziel, pfad, methode)


w.holen = holen_mit_loch
bauen()
for stufe in (1, 2):
    STUMM.update(pfade={"assets/main-a.js"}, rest=99)
    erg, b = lauf(stufe)
    pruefe("stumme Datei, Stufe %d → unerreichbar, nicht als Aenderung" % stufe,
           b == ["app:unerreichbar"] and erg["unerreichbar"])
text = w.text_bauen(erg["befunde"], 2, [])
pruefe("… und der Text schickt zum Neustart, nicht zur Manipulation",
       "no answer at all" in text and "someone changed" not in text)
pruefe("… aber eine echte Aenderung daneben behaelt den Manipulations-Text",
       "someone changed" in w.text_bauen(erg["befunde"] + [("app:x", "x")], 2, []))
STUMM["pfade"] = {"SHA256SUMS"}
STUMM["rest"] = 99
erg, b = lauf(1)
pruefe("stumme Liste → unerreichbar", b == ["app:unerreichbar"] and erg["unerreichbar"])

# main(): einmal warten und neu pruefen — eine Luecke (Neustart) meldet nichts,
# ein Ziel, das stumm BLEIBT, meldet „unerreichbar" unter eigenem Titel.
echte_ziele, w.ZIELE = w.ZIELE, [dict(ZIEL)]
echter_schluessel, w.schluessel_lesen = w.schluessel_lesen, lambda: SCHLUESSEL
w.WARTE_STUMM_S = 0
os.environ.pop("REPO_API", None)
aus = os.path.join(DIST + "-issue.json")
for rest, soll in ((1, None), (99, w.TITEL_STUMM)):
    STUMM.update(pfade={"assets/main-a.js"}, rest=rest)
    if os.path.exists(aus):
        os.remove(aus)
    sys.argv = ["x", aus, "--stufe", "2"]
    w.main()
    titel = None
    if os.path.exists(aus):
        import json
        titel = json.load(open(aus, encoding="utf-8"))["title"]
    pruefe("main: %s → %s" % ("kurze Luecke" if rest == 1 else "bleibt stumm",
                               "keine Meldung" if soll is None else "Meldung „unerreichbar“"),
           titel == soll)
if os.path.exists(aus):
    os.remove(aus)
w.ZIELE, w.schluessel_lesen, w.holen = echte_ziele, echter_schluessel, echt_holen

pruefe("die echten Ziele: dev.aregoland.eu steht darin und braucht Zugang",
       any(z["basis"] == "https://dev.aregoland.eu" and z["auth"] is True for z in w.ZIELE))

server.shutdown()
shutil.rmtree(DIST, ignore_errors=True)
if FEHLER:
    print("\nAbgleich-Selbsttest ROT — %d Fall/Faelle." % len(FEHLER))
    sys.exit(1)
print("\nAbgleich-Selbsttest gruen.")
