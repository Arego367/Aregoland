#!/usr/bin/env python3
"""Abgleich von aussen (Aufgabe 1396c): liefern die Adressen aus, was wir gebaut haben?

Laeuft auf dem Forgejo-Runner — NICHT auf dem App-Server (S9): wer dort
Wurzelrechte hat, schaltet jeden Waechter ab, der dort laeuft. Geladen wird wie
ein Browser laedt, per HTTPS ueber die oeffentliche Adresse; damit ist die
Auslieferungs-Schicht (nginx) mitgeprueft, auch ein Einschub, der keine Datei
anfasst.

DER ANKER ist `SHA256SUMS` samt `SHA256SUMS.minisig` (restart-frontend.sh,
1396b): die SHA-256 jeder ausgelieferten Datei, unterschrieben auf dem
Bau-Server. Beide liegen offen neben der App — wer den App-Server hat, kann sie
umschreiben, aber keine gueltige Unterschrift erzeugen. Geprueft wird gegen den
oeffentlichen Schluessel aus `desktop/src-tauri/tauri.conf.json`. Die
Ed25519-Pruefung steht unten selbst (RFC 8032), damit der Weg nichts braucht,
was auf dem Runner fehlen koennte (P2).

ZWEI STUFEN, weil sie verschiedene Angriffe fangen:
  1  jeder Lauf, ein paar Kilobyte. Liste + Unterschrift, jede HTML-Datei voll
     geladen (ein nginx-`sub_filter` greift standardmaessig nur bei text/html),
     `build-commit.txt`, `/version`; alle anderen Dateien per HEAD: da, keine
     Rueckfall-Seite, und nicht juenger als die Liste selbst. Faengt den
     Unvorsichtigen — ein Zeitstempel laesst sich zurueckstellen.
  2  alle drei Stunden und in der ersten Stunde nach einem Bau: jede Datei voll
     geladen und gehasht, dazu die Known-Commits-Liste aus `/version` gegen
     Forgejo. Das ist der Beweis.

Aufruf:  delivery-check.py <issue.json> [--stufe 1|2|auto]
Umgebung: REPO_API, FORGEJO_TOKEN (nur Lesen, fuer „laeuft gerade ein Deploy?"),
          DEV_BASIC_AUTH ("nutzer:passwort" fuer dev.aregoland.eu; der Workflow
          holt es vom Bau-Server, secrets/dev-basic-auth). Fehlt es, ist das ein
          Befund — dev. gilt dann sichtbar als UNGEPRUEFT, nie still als geprueft.
Rueckgabe 0; ob gemeldet wird, steht allein daran, ob <issue.json> geschrieben ist.
"""

import base64
import datetime
import email.utils
import hashlib
import importlib.util
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
WURZEL = os.path.dirname(os.path.dirname(HERE))
_spec = importlib.util.spec_from_file_location(
    "report_failure", os.path.join(HERE, "report-failure.py"))
melden = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(melden)

TITEL = "[Delivery-Failure] What is delivered is not what we built"
TITEL_STUMM = "[Delivery-Failure] An address did not answer the delivery check"
# 2459a — die Pruef-Kennung, unter der die Zentrale zaehlt: sprachneutral, nie der Titel.
ID = "delivery-check/mismatch"
ID_STUMM = "delivery-check/silent"
TAURI_CONF = os.path.join(WURZEL, "desktop", "src-tauri", "tauri.conf.json")
TIMEOUT_S = 60
FRISCH_S = 3600          # so lange nach dem Bau laeuft jeder Lauf als Stufe 2
DEPLOY_FENSTER_S = 3 * 3600
ZEIT_SPIEL_S = 2          # Sekunden-Aufloesung von Last-Modified
# Keine Antwort mitten im Lauf ist meist ein Neustart der Maschine (Fehler #161:
# der App-Server startete 02:18 UTC neu, eine einzige Datei blieb stumm und kam
# als „ausgeliefert wird nicht, was wir gebaut haben"). So lange wird gewartet,
# dann das Ziel einmal ganz neu geprueft; bleibt es stumm, heisst der Befund
# „unerreichbar" — nie „veraendert", und nie still in Ordnung (S10).
WARTE_STUMM_S = 120

# Wohin geschaut wird — jede Adresse, ueber die ein Bau-Ordner ausgeliefert
# wird, mit ihrem EIGENEN nginx-Block (1396s): der Abgleich laeuft ja gerade
# deshalb ueber HTTPS, damit die Auslieferungs-Schicht mitgeprueft ist.
#   app    app.aregoland.eu  → dist-app/
#   dev    dev.aregoland.eu  → dist-dev/, hinter Basic-Auth (`auth` = True:
#          ohne Zugang kein Urteil, sondern ein Befund)
#
# Bis 2961 stand hier noch `haupt` (aregoland.eu). Seit 2961e liefert die Wurzel
# den Bau-Ordner nicht mehr aus: nur die Haus-Seite unter `/<kuerzel>`, die
# Rechts-Seiten, `/assets/`, wenige Bilder und `/nest/` — alles andere, auch
# `SHA256SUMS` und `build-commit.txt`, ist dort ein echtes 404
# (deploy/nginx/aregoland.conf). Ein Abgleich jeder gebauten Datei liefe dort
# also nur noch in Befunde. Die Bytes sind dieselben wie unter app. (derselbe
# Ordner /srv/aregoland/live/current), die prueft das Ziel `app` voll; die
# Rechts-Seiten der Wurzel misst deploy.yml am Inhalt.
ZIELE = [
    {"name": "app", "basis": "https://app.aregoland.eu", "auslassen": set(), "auth": None,
     "version": True},
    {"name": "dev", "basis": "https://dev.aregoland.eu", "auslassen": set(), "auth": True,
     "version": True},
]

# Das Huellen-Bundle traegt seine eigene Unterschrift, die die Geraete selbst
# pruefen (ota_downloader.rs) — und es ist das groesste Stueck. In Stufe 2 nur
# per HEAD, nicht geladen.
NUR_KOPF = re.compile(r"^bundles/shell-[0-9a-f]{40}\.tar$")

# Die 404-Seite ist in nginx `internal` und haengt an `error_page 404` (2961h):
# ein direkter Abruf liefert sie mit Status 404, nicht 200. Fuer sie gilt 404
# als richtige Antwort (200 auch, falls ein Block sie offen liefert) — die Bytes
# werden in jedem Fall gegen die unterschriebene Liste gemessen.
STATUS_SOLL = {"404.html": (200, 404)}


# ── Ed25519 nach RFC 8032, Abschnitt 6 (nur Pruefen) ─────────────────────────

_P = 2 ** 255 - 19
_Q = 2 ** 252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_I = pow(2, (_P - 1) // 4, _P)


def _add(a, b):
    x = (a[1] - a[0]) * (b[1] - b[0]) % _P
    y = (a[1] + a[0]) * (b[1] + b[0]) % _P
    c = 2 * a[3] * b[3] * _D % _P
    d = 2 * a[2] * b[2] % _P
    e, f, g, h = y - x, d - c, d + c, y + x
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _mul(s, pt):
    r = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            r = _add(r, pt)
        pt = _add(pt, pt)
        s >>= 1
    return r


def _gleich(a, b):
    return ((a[0] * b[2] - b[0] * a[2]) % _P == 0
            and (a[1] * b[2] - b[1] * a[2]) % _P == 0)


def _x(y, vorzeichen):
    if y >= _P:
        return None
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P)
    if x2 == 0:
        return None if vorzeichen else 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = x * _I % _P
    if (x * x - x2) % _P != 0:
        return None
    if (x & 1) != vorzeichen:
        x = _P - x
    return x


def _punkt(b):
    if len(b) != 32:
        return None
    y = int.from_bytes(b, "little")
    vorzeichen = y >> 255
    y &= (1 << 255) - 1
    x = _x(y, vorzeichen)
    return None if x is None else (x, y, 1, x * y % _P)


_GY = 4 * pow(5, _P - 2, _P) % _P
_G = (_x(_GY, 0), _GY, 1, _x(_GY, 0) * _GY % _P)


def ed25519_pruefen(oeffentlich, nachricht, signatur):
    if len(oeffentlich) != 32 or len(signatur) != 64:
        return False
    a = _punkt(oeffentlich)
    r = _punkt(signatur[:32])
    if a is None or r is None:
        return False
    s = int.from_bytes(signatur[32:], "little")
    if s >= _Q:
        return False
    h = int.from_bytes(hashlib.sha512(signatur[:32] + oeffentlich + nachricht).digest(),
                       "little") % _Q
    return _gleich(_mul(s, _G), _add(r, _mul(h, a)))


# ── minisign ─────────────────────────────────────────────────────────────────

def _zeilen(text):
    return text.replace("\r", "").split("\n")


def schluessel_lesen(pfad=TAURI_CONF):
    """(schluessel_id, oeffentlich) aus der Updater-Einstellung der Huelle."""
    with open(pfad, "r", encoding="utf-8") as f:
        conf = json.load(f)
    roh = conf["plugins"]["updater"]["pubkey"]
    zeilen = _zeilen(base64.b64decode(roh).decode("utf-8"))
    b = base64.b64decode(zeilen[1].strip())
    if len(b) != 42 or b[:2] != b"Ed":
        raise ValueError("public key is not in minisign format")
    return b[2:10], b[10:]


def minisign_pruefen(daten, sig_text, schluessel):
    """None, wenn gueltig — sonst der Grund."""
    kid, pk = schluessel
    zeilen = _zeilen(sig_text)
    if len(zeilen) < 4 or not zeilen[2].startswith("trusted comment: "):
        return "signature file is not in minisign format"
    try:
        b = base64.b64decode(zeilen[1].strip(), validate=True)
        global_sig = base64.b64decode(zeilen[3].strip(), validate=True)
    except ValueError:
        return "signature file is not valid base64"
    if len(b) != 74 or b[:2] not in (b"Ed", b"ED"):
        return "signature file is not in minisign format"
    if b[2:10] != kid:
        return "signed with a DIFFERENT key (key id %s)" % b[2:10][::-1].hex().upper()
    sig = b[10:]
    nachricht = hashlib.blake2b(daten, digest_size=64).digest() if b[:2] == b"ED" else daten
    if not ed25519_pruefen(pk, nachricht, sig):
        return "signature does not match the content"
    vertraut = zeilen[2][len("trusted comment: "):].encode("utf-8")
    if not ed25519_pruefen(pk, sig + vertraut, global_sig):
        return "signature over the comment does not match"
    return None


def liste_lesen(text):
    """{pfad: sha256} aus einer `sha256sum`-Ausgabe (samt Rueckstrich-Maskierung)."""
    eintraege = {}
    for zeile in text.split("\n"):
        if not zeile:
            continue
        maskiert = zeile.startswith("\\")
        if maskiert:
            zeile = zeile[1:]
        m = re.match(r"^([0-9a-f]{64}) [ *](.+)$", zeile)
        if not m:
            raise ValueError("unlesbare Zeile in SHA256SUMS: %r" % zeile[:80])
        pfad = m.group(2)
        if maskiert:
            pfad = re.sub(r"\\(.)", lambda t: {"n": "\n", "\\": "\\", "r": "\r"}.get(t.group(1), t.group(1)), pfad)
        eintraege[pfad] = m.group(1)
    return eintraege


# ── Netz ─────────────────────────────────────────────────────────────────────

class _KeineWeiterleitung(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_OEFFNER = urllib.request.build_opener(_KeineWeiterleitung)


def holen(ziel, pfad, methode="GET"):
    """(status, kopf, leib). Status None = gar keine Antwort (nach 3 Versuchen).

    `Accept-Encoding: identity`: nginx hat gzip und gzip_static — sonst kaeme
    eine gepackte Fassung, und die Pruefsumme passte nie. Keine Weiterleitung
    folgen: ein 301 ist eine Antwort, nicht die Datei. Der Pfad wird kodiert —
    Leerzeichen und Umlaute in Dateinamen gibt es (bedienung/…).
    """
    url = "%s/%s" % (ziel["basis"], urllib.parse.quote(pfad))
    for versuch in range(3):
        req = urllib.request.Request(url, method=methode)
        req.add_header("Accept-Encoding", "identity")
        req.add_header("Cache-Control", "no-cache")
        if ziel.get("auth"):
            req.add_header("Authorization", "Basic " + base64.b64encode(
                ziel["auth"].encode("utf-8")).decode("ascii"))
        try:
            with _OEFFNER.open(req, timeout=TIMEOUT_S) as res:
                return res.status, _kopf(res.headers), res.read() if methode == "GET" else b""
        except urllib.error.HTTPError as e:
            # Auch eine Fehlerseite hat Bytes — die 404-Seite wird an ihnen gemessen (2961h).
            try:
                leib = e.read() if methode == "GET" else b""
            except Exception:
                leib = b""
            return e.code, _kopf(e.headers or {}), leib
        except Exception:  # Netz weg, Zeitueberschreitung, TLS
            time.sleep(2 * (versuch + 1))
    return None, {}, b""


def _kopf(roh):
    """Kopfzeilen mit kleingeschriebenen Namen — HTTP kennt keine Gross-/Kleinschreibung."""
    return {k.lower(): v for k, v in roh.items()}


def _zeit(kopf):
    roh = kopf.get("last-modified")
    if not roh:
        return None
    try:
        return email.utils.parsedate_to_datetime(roh).timestamp()
    except (TypeError, ValueError):
        return None


def _ist_html(kopf, leib=b""):
    art = (kopf.get("content-type") or "").lower()
    return "text/html" in art or leib[:15].lower().startswith((b"<!doctype", b"<html"))


# ── Die Pruefung eines Ziels ─────────────────────────────────────────────────

def ziel_pruefen(ziel, stufe, schluessel, commit_bekannt):
    """{"befunde": [(schluessel, text)], "fehlt_liste": bool, "info": str, "liste_roh": bytes,
        "frisch": bool}"""
    erg = {"befunde": [], "fehlt_liste": False, "info": "", "liste_roh": b"", "frisch": False,
           "unerreichbar": False}
    n = ziel["name"]
    stumm = []

    def befund(schluessel_, text):
        erg["befunde"].append(("%s:%s" % (n, schluessel_), "**%s** (`%s`): %s" % (
            n, ziel["basis"], text)))

    if ziel.get("auth") is True:
        befund("ungeprueft", "**not checked** — the basic auth credentials are missing "
               "(`secrets/dev-basic-auth` on the build server not readable). This address "
               "therefore counts as unchecked, not as in order.")
        return erg
    st, kopf, liste = holen(ziel, "SHA256SUMS")
    st_sig, _, sig = holen(ziel, "SHA256SUMS.minisig")
    if st == 401:
        befund("ungeprueft", "**not checked** — basic auth refuses the credentials (HTTP 401). "
               "Does `secrets/dev-basic-auth` on the build server still match "
               "`/etc/nginx/.htpasswd-dev`?")
        return erg
    if st is None:
        erg["unerreichbar"] = True
        befund("unerreichbar", "no answer at all — not checkable. No answer is a no.")
        return erg
    if st != 200 or _ist_html(kopf, liste) or st_sig != 200 or not sig:
        erg["fehlt_liste"] = True
        befund("liste-fehlt", "`SHA256SUMS` or `SHA256SUMS.minisig` is not delivered "
               "(HTTP %s / %s). Without them nothing proves that what is delivered is ours." % (
                   st, st_sig))
        return erg
    erg["liste_roh"] = liste
    grund = minisign_pruefen(liste, sig.decode("utf-8", "replace"), schluessel)
    if grund:
        befund("unterschrift", "the signature on `SHA256SUMS` is invalid — %s. "
               "The list is not the one the build server signed." % grund)
        return erg
    try:
        eintraege = liste_lesen(liste.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        befund("liste-unlesbar", "signed, but unreadable: %s" % e)
        return erg
    listen_zeit = _zeit(kopf)
    erg["frisch"] = listen_zeit is not None and time.time() - listen_zeit < FRISCH_S

    # Der Commit, an den die Liste gebunden ist: build-commit.txt steht in ihr.
    st_c, _, commit_roh = holen(ziel, "build-commit.txt")
    commit = commit_roh.decode("ascii", "replace").strip()
    if eintraege.get("build-commit.txt") != hashlib.sha256(commit_roh).hexdigest():
        befund("build-commit.txt", "`build-commit.txt` differs from the signed list.")
    erg["info"] = "state %s, %d files" % (commit[:8] or "?", len(eintraege))

    # /version kommt aus dem Signaling-Container, nicht aus dist/ — eine Kopie,
    # die man getrennt verfaelschen kann (Weg 4). Nur auf app.: aregoland.eu
    # leitet /version nicht an den Container weiter.
    if ziel.get("version"):
        st_v, _, v = holen(ziel, "version")
        try:
            version = json.loads(v.decode("utf-8")) if st_v == 200 else None
        except ValueError:
            version = None
        if version is None:
            befund("version", "`/version` delivers nothing readable (HTTP %s)." % st_v)
        else:
            if (version.get("buildCommit") or "") != commit:
                befund("version-commit", "`/version` names `%s`, the signed list `%s`." % (
                    (version.get("buildCommit") or "?")[:12], commit[:12]))
            if stufe == 2:
                for k in version.get("knownCommits") or []:
                    if commit_bekannt(k) is False:
                        befund("known-" + k, "`/version` lists `%s` as a known state — "
                               "this commit does not exist on Forgejo. A foreign bundle "
                               "would thus count as „known“." % k)

    for pfad in sorted(eintraege):
        if pfad in ziel["auslassen"] or pfad == "build-commit.txt":
            continue
        soll = eintraege[pfad]
        voll = (stufe == 2 and not NUR_KOPF.match(pfad)) or pfad.endswith(".html")
        if voll:
            st_d, kopf_d, leib = holen(ziel, pfad)
            if st_d is None:
                stumm.append(pfad)
            elif st_d not in STATUS_SOLL.get(pfad, (200,)):
                befund(pfad, "`%s` — HTTP %s instead of the file." % (pfad, st_d))
            elif hashlib.sha256(leib).hexdigest() != soll:
                befund(pfad, "`%s` — something other than what was built is delivered "
                       "(SHA-256 `%s…`, signed `%s…`)." % (
                           pfad, hashlib.sha256(leib).hexdigest()[:12], soll[:12]))
            continue
        st_d, kopf_d, _ = holen(ziel, pfad, "HEAD")
        if st_d is None:
            stumm.append(pfad)
        elif st_d != 200:
            befund(pfad, "`%s` — HTTP %s instead of the file." % (pfad, st_d))
        elif _ist_html(kopf_d) and not pfad.endswith((".html", ".htm")):
            befund(pfad, "`%s` — an HTML page comes instead of the file (is it missing on the "
                   "server?)." % pfad)
        else:
            zeit = _zeit(kopf_d)
            if zeit is not None and listen_zeit is not None and zeit > listen_zeit + ZEIT_SPIEL_S:
                befund(pfad, "`%s` — changed after the build (%s, the list is from %s)." % (
                    pfad, _utc(zeit), _utc(listen_zeit)))

    if stumm:
        erg["unerreichbar"] = True
        befund("unerreichbar", "no answer at all for %d file(s) during the run (`%s`%s) — "
               "not checkable. No answer is a no." % (
                   len(stumm), stumm[0], ", …" if len(stumm) > 1 else ""))

    # Hat die Liste waehrend des Laufs gewechselt, war mitten drin ein Deploy —
    # dann ist das Ergebnis nicht verwertbar. Der Aufrufer wiederholt.
    st2, _, liste2 = holen(ziel, "SHA256SUMS")
    if st2 == 200 and liste2 != liste:
        erg["gewechselt"] = True
    return erg


def _utc(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


# ── Forgejo ──────────────────────────────────────────────────────────────────

def deploy_unterwegs(root, token):
    """True, wenn gerade ein deploy.yml-Lauf offen ist, der hoechstens 3 h alt ist."""
    frage = urllib.parse.urlencode({"page": 1, "limit": 30})
    daten = melden.read_json("%s/actions/runs?%s" % (root, frage), token)
    for lauf in (daten or {}).get("workflow_runs") or []:
        if (lauf.get("workflow_id") or "") != "deploy.yml":
            continue
        if (lauf.get("status") or "").lower() not in ("running", "waiting", "queued", "blocked"):
            continue
        roh = lauf.get("created") or lauf.get("created_at") or ""
        try:
            alter = time.time() - datetime.datetime.fromisoformat(
                roh.replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
        if alter < DEPLOY_FENSTER_S:
            return True
    return False


def commit_pruefer(root, token):
    gemerkt = {}

    def bekannt(sha):
        if not re.match(r"^[0-9a-f]{40}$", sha or ""):
            return False
        if sha not in gemerkt:
            status, _ = melden.lesen("%s/git/commits/%s" % (root, sha), token)
            gemerkt[sha] = True if status == 200 else False if status in (404, 422) else None
        return gemerkt[sha]
    return bekannt


def stufe_waehlen(wunsch, jetzt=None):
    if wunsch in ("1", "2"):
        return int(wunsch)
    jetzt = jetzt or datetime.datetime.now(datetime.timezone.utc)
    return 2 if jetzt.hour % 3 == 0 and jetzt.minute < 15 else 1


def text_bauen(befunde, stufe, infos):
    zeilen = ["The delivery check from outside (`.forgejo/workflows/delivery-check.yml`, level %d) "
              "loaded what the addresses really deliver — over HTTPS, like a browser — and "
              "held it against the list `SHA256SUMS` signed on the build server." % stufe,
              ""]
    zeilen += ["* " + t for _, t in befunde]
    zeilen += ["", "Measured: " + "; ".join(infos) + "." if infos else "", ""]
    if all(k.endswith(":unerreichbar") for k, _ in befunde):
        zeilen += ["**What to do:** the address gave no answer at all, twice, %d s apart — "
                   "nothing is proven, neither changed nor in order. First look whether the "
                   "app server was restarting or down at that time (`last -x reboot`, "
                   "`journalctl -u nginx`). If it was up and answering, something between "
                   "the runner and the address swallowed the requests — find out what." % WARTE_STUMM_S]
        return "\n".join(zeilen)
    zeilen += ["**What to do:** unless a deploy has just swung in, someone changed something "
               "about the delivery on the app server — a file in `dist-*/` or nginx "
               "(`/etc/nginx/conf.d/`, `sub_filter`). Find out what, and by whom. Even if it "
               "turns out harmless: record it here, do not wipe it away silently.",
               "",
               "**Limits** (card 2.9.4): the check notices a change, it does not prevent it. "
               "Against someone who holds the build server and the app server at once, it "
               "does not help."]
    return "\n".join(zeilen)


def main():
    args = sys.argv[1:]
    wunsch = "auto"
    if "--stufe" in args:
        i = args.index("--stufe")
        wunsch = args[i + 1] if i + 1 < len(args) else wunsch
        del args[i:i + 2]
    ziel_pfad = args[0] if args else "/tmp/issue-auslieferung.json"
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""
    root = melden.repo_root(api)

    dev_auth = (os.environ.get("DEV_BASIC_AUTH") or "").strip()
    ziele = [dict(z, auth=(dev_auth or True)) if z.get("auth") is True else z for z in ZIELE]

    try:
        schluessel = schluessel_lesen()
    except Exception as e:
        befunde = [("pubkey", "The public key from `desktop/src-tauri/tauri.conf.json` "
                    "is not readable (%s) — the check is blind." % e)]
        with open(ziel_pfad, "w", encoding="utf-8") as f:
            json.dump({"title": TITEL, "id": ID, "body": text_bauen(befunde, 0, []),
                       "kennung": "delivery pubkey"}, f, ensure_ascii=False)
        return 0

    bekannt = commit_pruefer(root, token) if root else (lambda sha: None)
    stufe = stufe_waehlen(wunsch)
    befunde, infos, ohne_urteil = [], [], []
    for ziel in ziele:
        z_stufe = stufe
        gewartet = False
        for versuch in range(3):
            erg = ziel_pruefen(ziel, z_stufe, schluessel, bekannt)
            if erg["frisch"] and z_stufe == 1 and wunsch == "auto":
                z_stufe = 2  # in der ersten Stunde nach einem Bau immer voll
                erg = ziel_pruefen(ziel, z_stufe, schluessel, bekannt)
            if erg.get("gewechselt"):
                print("[check] %s: the list changed during the run — once more." % ziel["name"])
                continue
            if erg.get("unerreichbar") and not gewartet:
                print("[check] %s: no answer during the run — waiting %d s, then once more." % (
                    ziel["name"], WARTE_STUMM_S))
                time.sleep(WARTE_STUMM_S)
                gewartet = True
                continue
            break
        if erg["fehlt_liste"] and root and deploy_unterwegs(root, token):
            print("[check] %s: no list, but a deploy is under way — no verdict." % ziel["name"])
            ohne_urteil.append(ziel["name"])
            continue
        print("[check] %s: level %d, %s, %d finding(s)" % (
            ziel["name"], z_stufe, erg["info"] or "-", len(erg["befunde"])))
        if erg["info"]:
            infos.append("%s %s (level %d)" % (ziel["name"], erg["info"], z_stufe))
        befunde += erg["befunde"]

    if not befunde:
        if ohne_urteil:
            print("[check] No difference; without a verdict (deploy under way): %s." % ", ".join(ohne_urteil))
        else:
            print("[check] What was built is what is delivered — nothing to report.")
        return 0
    for _, t in befunde:
        print("[check] DIFFERENCE: %s" % t)
    kennung = "delivery " + hashlib.sha1(
        "\n".join(sorted(k for k, _ in befunde)).encode("utf-8")).hexdigest()[:16]
    nur_stumm = all(k.endswith(":unerreichbar") for k, _ in befunde)
    with open(ziel_pfad, "w", encoding="utf-8") as f:
        json.dump({"title": TITEL_STUMM if nur_stumm else TITEL, "id": ID_STUMM if nur_stumm else ID,
                   "body": text_bauen(befunde, stufe, infos), "kennung": kennung},
                  f, ensure_ascii=False)
    print("[check] REPORT written to %s" % ziel_pfad)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        # Ein Waechter darf nicht still an sich selbst sterben: der Workflow
        # macht aus Ausgang 1 eine eigene Meldung.
        print("[check] unexpected error: %s" % e)
        sys.exit(1)
