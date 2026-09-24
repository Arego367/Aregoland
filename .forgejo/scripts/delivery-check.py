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

TITEL = "[Auslieferung-Failure] Ausgeliefert wird nicht, was wir gebaut haben"
TAURI_CONF = os.path.join(WURZEL, "desktop", "src-tauri", "tauri.conf.json")
TIMEOUT_S = 60
FRISCH_S = 3600          # so lange nach dem Bau laeuft jeder Lauf als Stufe 2
DEPLOY_FENSTER_S = 3 * 3600
ZEIT_SPIEL_S = 2          # Sekunden-Aufloesung von Last-Modified

# Wohin geschaut wird — jede Adresse, ueber die ein Bau-Ordner ausgeliefert
# wird, mit ihrem EIGENEN nginx-Block (1396s): der Abgleich laeuft ja gerade
# deshalb ueber HTTPS, damit die Auslieferungs-Schicht mitgeprueft ist.
#   app    app.aregoland.eu  → dist-app/
#   dev    dev.aregoland.eu  → dist-dev/, hinter Basic-Auth (`auth` = True:
#          ohne Zugang kein Urteil, sondern ein Befund)
#   haupt  aregoland.eu      → ebenfalls dist-dev/, oeffentlich. Zwei Pfade biegt
#          nginx dort mit Absicht um (deploy/nginx/aregoland.conf): /index.html
#          ist ein 301 in die App, /sw.js ein Abmelde-Service-Worker.
ZIELE = [
    {"name": "app", "basis": "https://app.aregoland.eu", "auslassen": set(), "auth": None,
     "version": True},
    {"name": "dev", "basis": "https://dev.aregoland.eu", "auslassen": set(), "auth": True,
     "version": True},
    {"name": "haupt", "basis": "https://aregoland.eu", "auslassen": {"index.html", "sw.js"},
     "auth": None, "version": False},
]

# Das Huellen-Bundle traegt seine eigene Unterschrift, die die Geraete selbst
# pruefen (ota_downloader.rs) — und es ist das groesste Stueck. In Stufe 2 nur
# per HEAD, nicht geladen.
NUR_KOPF = re.compile(r"^bundles/shell-[0-9a-f]{40}\.tar$")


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
        raise ValueError("öffentlicher Schlüssel hat nicht das minisign-Format")
    return b[2:10], b[10:]


def minisign_pruefen(daten, sig_text, schluessel):
    """None, wenn gueltig — sonst der Grund."""
    kid, pk = schluessel
    zeilen = _zeilen(sig_text)
    if len(zeilen) < 4 or not zeilen[2].startswith("trusted comment: "):
        return "Signatur-Datei hat nicht das minisign-Format"
    try:
        b = base64.b64decode(zeilen[1].strip(), validate=True)
        global_sig = base64.b64decode(zeilen[3].strip(), validate=True)
    except ValueError:
        return "Signatur-Datei ist kein gültiges base64"
    if len(b) != 74 or b[:2] not in (b"Ed", b"ED"):
        return "Signatur-Datei hat nicht das minisign-Format"
    if b[2:10] != kid:
        return "unterschrieben mit einem ANDEREN Schlüssel (Kennung %s)" % b[2:10][::-1].hex().upper()
    sig = b[10:]
    nachricht = hashlib.blake2b(daten, digest_size=64).digest() if b[:2] == b"ED" else daten
    if not ed25519_pruefen(pk, nachricht, sig):
        return "Unterschrift passt nicht zum Inhalt"
    vertraut = zeilen[2][len("trusted comment: "):].encode("utf-8")
    if not ed25519_pruefen(pk, sig + vertraut, global_sig):
        return "Unterschrift über den Kommentar passt nicht"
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
            return e.code, _kopf(e.headers or {}), b""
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
    erg = {"befunde": [], "fehlt_liste": False, "info": "", "liste_roh": b"", "frisch": False}
    n = ziel["name"]

    def befund(schluessel_, text):
        erg["befunde"].append(("%s:%s" % (n, schluessel_), "**%s** (`%s`): %s" % (
            n, ziel["basis"], text)))

    if ziel.get("auth") is True:
        befund("ungeprueft", "**nicht geprüft** — der Zugang für die Basic-Auth fehlt "
               "(`secrets/dev-basic-auth` auf dem Bau-Server nicht lesbar). Diese Adresse "
               "gilt damit als ungeprüft, nicht als in Ordnung.")
        return erg
    st, kopf, liste = holen(ziel, "SHA256SUMS")
    st_sig, _, sig = holen(ziel, "SHA256SUMS.minisig")
    if st == 401:
        befund("ungeprueft", "**nicht geprüft** — die Basic-Auth weist den Zugang ab (HTTP 401). "
               "Stimmt `secrets/dev-basic-auth` auf dem Bau-Server noch mit "
               "`/etc/nginx/.htpasswd-dev` überein?")
        return erg
    if st is None:
        befund("unerreichbar", "gar keine Antwort — nicht prüfbar. Keine Antwort ist ein Nein.")
        return erg
    if st != 200 or _ist_html(kopf, liste) or st_sig != 200 or not sig:
        erg["fehlt_liste"] = True
        befund("liste-fehlt", "`SHA256SUMS` oder `SHA256SUMS.minisig` wird nicht ausgeliefert "
               "(HTTP %s / %s). Ohne sie belegt nichts, dass das Ausgelieferte von uns ist." % (
                   st, st_sig))
        return erg
    erg["liste_roh"] = liste
    grund = minisign_pruefen(liste, sig.decode("utf-8", "replace"), schluessel)
    if grund:
        befund("unterschrift", "die Unterschrift unter `SHA256SUMS` ist ungültig — %s. "
               "Die Liste ist nicht die, die der Bau-Server unterschrieben hat." % grund)
        return erg
    try:
        eintraege = liste_lesen(liste.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        befund("liste-unlesbar", "unterschrieben, aber unlesbar: %s" % e)
        return erg
    listen_zeit = _zeit(kopf)
    erg["frisch"] = listen_zeit is not None and time.time() - listen_zeit < FRISCH_S

    # Der Commit, an den die Liste gebunden ist: build-commit.txt steht in ihr.
    st_c, _, commit_roh = holen(ziel, "build-commit.txt")
    commit = commit_roh.decode("ascii", "replace").strip()
    if eintraege.get("build-commit.txt") != hashlib.sha256(commit_roh).hexdigest():
        befund("build-commit.txt", "`build-commit.txt` weicht von der unterschriebenen Liste ab.")
    erg["info"] = "Stand %s, %d Dateien" % (commit[:8] or "?", len(eintraege))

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
            befund("version", "`/version` liefert nichts Lesbares (HTTP %s)." % st_v)
        else:
            if (version.get("buildCommit") or "") != commit:
                befund("version-commit", "`/version` nennt `%s`, die unterschriebene Liste `%s`." % (
                    (version.get("buildCommit") or "?")[:12], commit[:12]))
            if stufe == 2:
                for k in version.get("knownCommits") or []:
                    if commit_bekannt(k) is False:
                        befund("known-" + k, "`/version` führt `%s` als bekannten Stand — "
                               "diesen Commit gibt es bei Forgejo nicht. Damit gälte ein "
                               "fremdes Bündel als „bekannt“." % k)

    for pfad in sorted(eintraege):
        if pfad in ziel["auslassen"] or pfad == "build-commit.txt":
            continue
        soll = eintraege[pfad]
        voll = (stufe == 2 and not NUR_KOPF.match(pfad)) or pfad.endswith(".html")
        if voll:
            st_d, kopf_d, leib = holen(ziel, pfad)
            if st_d != 200:
                befund(pfad, "`%s` — HTTP %s statt der Datei." % (pfad, st_d))
            elif hashlib.sha256(leib).hexdigest() != soll:
                befund(pfad, "`%s` — ausgeliefert wird etwas anderes als gebaut "
                       "(SHA-256 `%s…`, unterschrieben `%s…`)." % (
                           pfad, hashlib.sha256(leib).hexdigest()[:12], soll[:12]))
            continue
        st_d, kopf_d, _ = holen(ziel, pfad, "HEAD")
        if st_d != 200:
            befund(pfad, "`%s` — HTTP %s statt der Datei." % (pfad, st_d))
        elif _ist_html(kopf_d) and not pfad.endswith((".html", ".htm")):
            befund(pfad, "`%s` — statt der Datei kommt eine HTML-Seite (fehlt sie auf dem "
                   "Server?)." % pfad)
        else:
            zeit = _zeit(kopf_d)
            if zeit is not None and listen_zeit is not None and zeit > listen_zeit + ZEIT_SPIEL_S:
                befund(pfad, "`%s` — nach dem Bau geändert (%s, die Liste ist von %s)." % (
                    pfad, _utc(zeit), _utc(listen_zeit)))

    # Hat die Liste waehrend des Laufs gewechselt, war mitten drin ein Deploy —
    # dann ist das Ergebnis nicht verwertbar. Der Aufrufer wiederholt.
    st2, _, liste2 = holen(ziel, "SHA256SUMS")
    if st2 == 200 and liste2 != liste:
        erg["gewechselt"] = True
    return erg


def _utc(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%d.%m.%Y %H:%M UTC")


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
            status, _ = melden.request("GET", "%s/git/commits/%s" % (root, sha), token)
            if status in (401, 403):
                status, _ = melden.request("GET", "%s/git/commits/%s" % (root, sha), None)
            gemerkt[sha] = True if status == 200 else False if status in (404, 422) else None
        return gemerkt[sha]
    return bekannt


def stufe_waehlen(wunsch, jetzt=None):
    if wunsch in ("1", "2"):
        return int(wunsch)
    jetzt = jetzt or datetime.datetime.now(datetime.timezone.utc)
    return 2 if jetzt.hour % 3 == 0 and jetzt.minute < 15 else 1


def text_bauen(befunde, stufe, infos):
    zeilen = ["Der Abgleich von außen (`.forgejo/workflows/delivery-check.yml`, Stufe %d) hat "
              "geladen, was die Adressen wirklich ausliefern — per HTTPS, wie ein Browser — und "
              "es gegen die auf dem Bau-Server unterschriebene Liste `SHA256SUMS` gehalten." % stufe,
              ""]
    zeilen += ["* " + t for _, t in befunde]
    zeilen += ["", "Gemessen: " + "; ".join(infos) + "." if infos else "",
               "",
               "**Was zu tun ist:** Ist es kein Deploy, der gerade eingeschwenkt hat, hat jemand "
               "auf dem App-Server etwas an der Auslieferung geändert — an einer Datei in "
               "`dist-*/` oder an nginx (`/etc/nginx/conf.d/`, `sub_filter`). Herausfinden, was "
               "und von wem. Auch wenn es sich als harmlos herausstellt: hier festhalten, "
               "nicht still wegwischen.",
               "",
               "**Grenzen** (Card 2.9.4): Der Abgleich merkt eine Änderung, er verhindert sie "
               "nicht. Gegen jemanden, der Bau-Server und App-Server zugleich hat, hilft er nicht."]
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
        befunde = [("pubkey", "Der öffentliche Schlüssel aus `desktop/src-tauri/tauri.conf.json` "
                    "ist nicht lesbar (%s) — der Abgleich ist blind." % e)]
        with open(ziel_pfad, "w", encoding="utf-8") as f:
            json.dump({"title": TITEL, "body": text_bauen(befunde, 0, []),
                       "kennung": "auslieferung pubkey"}, f, ensure_ascii=False)
        return 0

    bekannt = commit_pruefer(root, token) if root else (lambda sha: None)
    stufe = stufe_waehlen(wunsch)
    befunde, infos, ohne_urteil = [], [], []
    for ziel in ziele:
        z_stufe = stufe
        for versuch in range(2):
            erg = ziel_pruefen(ziel, z_stufe, schluessel, bekannt)
            if erg["frisch"] and z_stufe == 1 and wunsch == "auto":
                z_stufe = 2  # in der ersten Stunde nach einem Bau immer voll
                erg = ziel_pruefen(ziel, z_stufe, schluessel, bekannt)
            if not erg.get("gewechselt"):
                break
            print("[abgleich] %s: Liste hat während des Laufs gewechselt — noch einmal." % ziel["name"])
        if erg["fehlt_liste"] and root and deploy_unterwegs(root, token):
            print("[abgleich] %s: keine Liste, aber ein Deploy ist unterwegs — kein Urteil." % ziel["name"])
            ohne_urteil.append(ziel["name"])
            continue
        print("[abgleich] %s: Stufe %d, %s, %d Befund(e)" % (
            ziel["name"], z_stufe, erg["info"] or "-", len(erg["befunde"])))
        if erg["info"]:
            infos.append("%s %s (Stufe %d)" % (ziel["name"], erg["info"], z_stufe))
        befunde += erg["befunde"]

    if not befunde:
        if ohne_urteil:
            print("[abgleich] Keine Abweichung; ohne Urteil (Deploy unterwegs): %s." % ", ".join(ohne_urteil))
        else:
            print("[abgleich] Ausgeliefert wird, was gebaut wurde — nichts zu melden.")
        return 0
    for _, t in befunde:
        print("[abgleich] ABWEICHUNG: %s" % t)
    kennung = "auslieferung " + hashlib.sha1(
        "\n".join(sorted(k for k, _ in befunde)).encode("utf-8")).hexdigest()[:16]
    with open(ziel_pfad, "w", encoding="utf-8") as f:
        json.dump({"title": TITEL, "body": text_bauen(befunde, stufe, infos), "kennung": kennung},
                  f, ensure_ascii=False)
    print("[abgleich] MELDUNG geschrieben nach %s" % ziel_pfad)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        # Ein Waechter darf nicht still an sich selbst sterben: der Workflow
        # macht aus Ausgang 1 eine eigene Meldung.
        print("[abgleich] unerwarteter Fehler: %s" % e)
        sys.exit(1)
