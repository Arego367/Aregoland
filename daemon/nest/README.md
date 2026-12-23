# Aregoland-Nest-Gerät (persönliches Speicher-Gerät)

Ein **immer-an Speicher-Gerät** für das eigene Konto — „ein weiteres EUDI-Gerät
im Speicher-Modus" (Variante A, Aufgabe 577c). Es tritt einem **persönlichen
Konto** bei (anders als der Haus-Knoten in `../`, der an ein *Haus* gebunden ist)
und hält die Nest-Daten der Schicht 1: **rein P2P, kein Server, keine fremde
Cloud**. Zwei Geräte auf „Alle Geräte" sichern sich gegenseitig — das Nest-Gerät
ist das immer erreichbare zweite Gerät.

> **Nur für Server** gedacht (eigener im Keller oder gemietet — kein Unterschied),
> nicht für den PC: für den PC gibt es die App. Kein Eigentümer-Sonderweg — jeder
> Nutzer setzt es genauso auf.

## Einrichten — EIN Befehl

Auf einem frischen Linux-Server, als root:

```bash
curl -fsSL https://aregoland.eu/nest/install | sudo bash
```

**Falls `curl: command not found`** (sehr schlankes System ohne curl): curl
einmalig nachinstallieren und den Befehl oben erneut laufen lassen.

```bash
apt update && apt install -y curl        # Debian/Ubuntu
dnf install -y curl                      # Fedora/RHEL
pacman -Sy --noconfirm curl              # Arch
```

Steht `wget` schon da, tut es das auch: `wget -qO- https://aregoland.eu/nest/install | sudo bash`.
Auf einer frischen Container-Vorlage ist das aber meist KEIN Ausweg — gemessen an
der Debian-13-Standardvorlage von Proxmox (2098bb): dort fehlen curl **und** wget.
Den Download-Schritt kann das Install-Skript nicht selbst übernehmen — es muss
erst geladen sein.

> Über `install-proxmox` stellt sich die Frage nicht: das Skript installiert
> curl im Container, bevor es den Installer startet.

Der Installer

- bringt Node mit (falls nötig) und lädt das **fertige Nest-Programm** als
  öffentliches Bundle (kein Quellcode-Klonen, kein Forgejo-Login) und prüft es
  vor dem Entpacken gegen die **signierte** Prüfsummen-Liste der Auslieferung
  (`app.aregoland.eu/SHA256SUMS` + `.minisig`, Release-Schlüssel 4F3FA8E7A6208924,
  5138) — ohne gültige Signatur oder wenn das Bundle nicht in der Liste steht,
  bricht er ab; der Updater prüft jede spätere Fassung genauso,
- holt die eine Laufzeit-Bibliothek (`better-sqlite3`) — WebSocket bringt Node
  seit Fassung 22 selbst mit (991c),
- richtet den `systemd`-Dienst ein,
- **verbindet das Nest mit EINEM Code** (siehe unten) und startet den Dienst.

**Keine technische Frage.** Alle Vorgaben sind fest: Server = der eine Aregoland-
Server, Speicher = lokale Platte automatisch, kein Limit/Pfad/Backend beim
Install. Speicher-Limit und Geräte-Name stellt man **später in der App** ein
(Wolke → Nest-Eintrag auf der Wolke-Wurzel → das jeweilige Nest-Gerät). Default
bis dahin: freie Platte,
Name „Nest (\<hostname\>)".

## Kopplung — ein Code (5927k; vorher Code S ↔ Code A, 598b/598h)

Nach der Installation zeigt das Terminal nur das (Designer-Blatt
`Designer/In-Bau/Nest-einrichten-Fassung2-5927.html`):

```
Das Nest ist installiert.

Gib diesen Code in der Aregoland-App ein
(Wolke → Hinzufügen → Nest hinzufügen):

    K 7 P 2 Q X – 9 D M R 4 T

Warte auf die App …

✓ Verbunden mit Aras (AL-7Q2K).
```

Wer den Code in der App eintippt, verbindet das Nest **sofort** mit seinem
Konto — es gibt keinen Rückweg-Code (Code A) mehr. Aras' Wahl (5927i, Q1411):
es ist eine frische Einrichtung; nimmt ein Fremder das Nest in diesem Moment,
steht sein Name in der letzten Zeile, und man löscht das Nest und fängt neu an.

- **Keine Zeitgrenze.** Der Code gilt, bis das Nest verbunden ist: das Nest legt
  ihn jede Minute erneut auf den Server (`keepCode`; der Server verlängert
  denselben Nest-Code, ein eingelöster, aber nicht zu Ende gebrachter liegt
  danach wieder da).
- **Die 12 Zeichen.** Die ersten 6 kennt der Server (Rendezvous), die letzten 6
  stammen aus dem Schlüssel DIESES Nests (2949al). Die App prüft sie selbst: hat
  sich jemand mit eigenem Schlüssel dazwischengedrängt, passt die zweite Hälfte
  nicht, und es wird nichts übertragen.
- **Kein Terminal nötig.** Die Kopplung liest nichts ein — sie läuft auch unter
  `pct exec` (Proxmox) oder abgesetzt. Die Detail-Zeilen stehen in
  `<NEST_DATA_DIR>/pairing.log` (`NEST_PAIR_VERBOSE=1` zeigt sie auch an).
  Die Datei hält nur die letzte Kopplung (jede beginnt sie neu), ohne Namen des
  anfragenden Geräts und ohne AL-ID, und das laufende Nest löscht sie 7 Tage
  nach ihrer letzten Zeile (6055).
- **Abgebrochen (Strg+C)?** Der Dienst wird trotzdem eingerichtet. Später:
  `sudo aregoland-nest-pair` — der Befehl liegt bereit, bevor gekoppelt wird.
- **Abgewiesene Verknüpfung** (z. B. Kind-Gerät ohne Ja des Verwalters): die
  Kopplung endet nicht, der Code gilt weiter.

**Wie das mit „Server speichert nichts" zusammenpasst:** der Code ist ein
Rendezvous auf dem Signaling-Server (`/code`, je 5 Min, beim Einlösen gelöscht —
der Kontakt-Kurzcode-Weg, nur für den Nest-Typ). Server-sichtbar ist nur die
öffentliche Geräte-Identität (deviceId + Public-Key); der Info-Block
(Name/Host/System/Zeit) reist **mit dem Code verschlüsselt**. Die App
verschlüsselt den Konto-Anker (eudi_hash, Byte-Material, Gutschein für den
Speicher-Link, Name + AL-ID des Verbindenden) Ende-zu-Ende gegen den Public-Key
des Nests und stellt ihn über den reinen Inbox-Relay zu — **der Server sieht nur
Ciphertext**. Das Nest nimmt den ersten Anker, der sich öffnen lässt, und
verknüpft sich per EINEM `/identity/link` (selbst signiert, `role:'storage'`) als
reines Speicher-Gerät — nie Konto-Anker; ohne Personen-Gerät im Konto lehnt der
Server ab (611d).

## Im Heimnetz — ohne Code abtippen (5995o)

Ein **neues** Nest ist im Heimnetz auch ohne Terminal zu finden (Aras 5995c,
Q1422/Q1503; Designer-Blatt `Designer/In-Bau/Nest-Heimnetz-Fassung2-5995.html`):

- **Name im Heimnetz:** `al-nest.local` (eigener kleiner mDNS-Responder,
  `nest-mdns.js`, kein avahi). Ist der Name im Netz schon vergeben (zweites Nest),
  heißt es `al-nest-2.local`, `-3`, …
- **Die Seite:** `http://al-nest.local` (oder die IP) — noch nicht verbunden:
  Name, QR-Code, der Code (6 – 6), „In Aregoland öffnen“
  (`https://app.aregoland.eu/?nest=<Code>`); verbunden: nur „Verbunden mit
  {Name} ({AL-ID})“, nie wieder ein Code. Sprache des Browsers, wenn die App sie
  hat, sonst Englisch (`home-texts.js`). Port 80 (die Dienst-Einheit hat dafür
  `CAP_NET_BIND_SERVICE`); ist er belegt, 8780.
- **Für die App:** der Dienst `_aregoland-nest._tcp` mit TXT
  `v, name, host, state=new|linked, port` und `code` NUR solange nicht verbunden;
  dasselbe ohne `code`, dazu `version`, unter `GET /nest-home.json`. Keine CORS-Freigabe, und
  ein fremder Host-Name wird auf die IP umgeleitet: Eine Website, die jemand im
  Heimnetz offen hat, liest weder Code noch Namen (6845).
- **Nur das Heimnetz:** Seite und Namens-Antworten gehen nur an private Adressen
  (10/8, 172.16/12, 192.168/16, Link-Local, IPv6-ULA, Loopback). Auf einem
  gemieteten Server mit öffentlicher Adresse sieht aus dem Internet niemand
  Code oder Namen — dort bleibt der Code im Terminal.
- **Proxmox-Konsole (5995r):** über dem Anmelde-Prompt steht vor dem Verbinden
  „Nest verbinden: http://al-nest.local“ und „oder http://<IP>“, danach
  „✓ Verbunden mit {Name} ({AL-ID}).“ Das Nest legt die Zeilen in
  `update/console.json`, der Updater (root) schreibt sie nach
  `/etc/issue.d/aregoland-nest.issue` und ruft `agetty --reload` — nur auf einer
  Maschine, die allein dem Nest gehört. Ohne Heimnetz-Adresse (gemieteter
  Server) steht vor dem Verbinden nichts dort.
- **Der Dienst koppelt selbst:** Ein noch nicht verbundenes Nest wartet im
  Dienst auf die App (derselbe eine Code wie im Terminal); verbunden → der
  Dienst startet neu als verbundenes Nest. Installer und `aregoland-nest-pair`
  halten den Dienst während ihrer Kopplung an — es liegt immer nur ein Code.

**Schon verbundenes Nest.** Der Installer fragt
„Dieses Nest ist schon verbunden. Neu mit deinem Konto verbinden? [J/n]“
(Enter = ja; `NEST_PAIR_AGAIN=j|n` beantwortet es vorab; ohne Terminal bleibt es,
wie es ist). `sudo aregoland-nest-pair` von Hand verbindet ohne Frage neu.
Identität und Daten bleiben; verbinden kann es dann nur ein Gerät DESSELBEN
Kontos (5357 Übernahme) — der Anker eines anderen Kontos wird übergangen.

- **EUDI-Slot:** In der Testphase ist das Alter Selbstauskunft; der echte
  EUDI-Bind kommt später. Die Verknüpfung selbst ist schon der EUDI-Anker-Pfad.
- **Kinder:** kein FSK-/Verwalter-Gate am Gerät — der Verwalter koppelt es; der
  Server propagiert Verwalter + FSK automatisch beim Verknüpfen.

## Proxmox-Container

Auf dem Proxmox-Host (Proxmox → Knoten → Shell). Legt einen schlanken
Debian-LXC an, richtet darin das Nest ein und verbindet es — alles im selben
Fenster, ohne `pct enter`, ohne Passwort:

```bash
curl -fsSL https://aregoland.eu/nest/install-proxmox | bash
```

- Die Konsole des Nests ist zu: keine Anmeldung, kein Passwort, kein Befehl
  (`--cmode tty`, root gesperrt). Der Updater hält sie alle 15 Minuten zu,
  auch auf einem Nest einer älteren Fassung (`nest-console-lock.js`).
  Neustart und Ausschalten gehen über die App.
- Neu verbinden, auf dem Host: `aregoland-nest-pair [<Container-ID>]`. Er
  schließt bei älteren Containern auch die Konsole (`--cmode shell` →
  `--cmode tty`) und ruft drinnen `aregoland-nest-pair` auf.
- Ein Container einer älteren Fassung ohne den Host-Befehl:
  `pct exec <ID> -- aregoland-nest-pair`, dann `pct set <ID> --cmode tty`.

## Große Dateien, Abbrüche, volles Nest

**Keine Größen-Grenze für Dateien.** Die App schickt eine Datei in Stücken
(8 MiB, das Nest darf eine andere Größe festlegen), jedes für sich
verschlüsselt (`POST /nest/upload`, `PUT /nest/upload/<id>/<n>`, `finish`).
Das Nest schreibt jedes Stück sofort an seine Stelle in einer Temp-Datei unter
`<NEST_DATA_DIR>/uploads/` — im Arbeitsspeicher liegt nie mehr als ein Stück.
Beim Abschluss prüft es den Fingerabdruck über die ganze Datei und übernimmt sie
in den Speicher (eigene Platte: umbenennen; S3: mehrteiliger Upload). Zurück
geht es genauso in Stücken (`GET /nest/object/<hash>?offset=&length=`).
`NEST_BYTE_MAX_BYTES` gilt nur noch für den alten Ein-Stück-Weg älterer Apps.

**Abbrüche.** Reißt die Leitung oder ist das Nest eine Weile aus, macht die App
beim nächsten Kontakt dort weiter, wo das Nest steht — es merkt sich je Upload,
welche Stücke da sind, auch über einen Neustart. Ein offener Upload ohne
Bewegung wird nach 7 Tagen verworfen.

**Volles Nest.** Bevor ein Byte fließt, prüft das Nest, ob die Datei passt: unter
das Limit aus der App UND auf die Platte (abzüglich 1 GiB Reserve und dessen,
was laufende Uploads schon zugesagt bekamen). Passt sie nicht, antwortet es mit
`507` und den Zahlen; die App zeigt „Nest ist voll", behält die Dateien und
schickt sie, sobald Platz da ist. Läuft die Platte mitten im Upload voll, endet
nur dieser Upload (`507`), die Temp-Datei wird gelöscht, der Dienst läuft weiter.
Mit S3 kann das Nest seinen freien Platz nicht messen — dann gilt nur das
Limit aus der App; die App sagt das in den Einstellungen.

**Anmeldung ohne mitlesbares Token.** Die App unterschreibt jede Anfrage
(`Authorization: Nest-Sig t=…,s=…`, HMAC über Methode, Pfad und Zeit); das
Token aus dem Konto-Geheimnis geht dabei nicht über die Leitung, eine
mitgelesene Unterschrift taugt nur für genau diese Anfrage und zehn Minuten.
Geht die Uhr des Geräts falsch, antwortet das Nest mit seiner Zeit und die App
unterschreibt neu. Ältere Apps schicken noch das Bearer-Token — das nimmt das
Nest weiter an. Umgekehrt fragt die App vorher `GET /nest/health`: nur ein Nest,
das dort `sig: 1` meldet, bekommt Unterschriften; ein Nest von vorher bekommt
weiter das Token, bis es aktualisiert ist. Hat ein Nest einmal `sig: 1` gemeldet, schickt
ihm die App das Token nie wieder.

## Updates (4225v)

Das Nest hält sich selbst aktuell. Der Installer legt dafür einen kleinen
Updater an, der als root läuft (`/usr/local/lib/aregoland-nest/nest-updater.js`):

- `aregoland-nest-update.timer` sieht alle 15 Minuten nach, ob unter
  `https://aregoland.eu/nest/nest-version.json` eine neue Version bereitliegt.
- Ob er sie einspielt, steht in der App: **Sofort** (Standard), **Geplant**
  (jeden Tag oder einmal pro Woche zu einer Uhrzeit, bis zwei Stunden danach)
  oder **Nie**. „Jetzt aktualisieren" in der App legt die Datei
  `/var/lib/aregoland-nest/update/now`; `aregoland-nest-update.path` startet den
  Updater dann sofort.
- Einspielen heißt: Bundle laden, gegen die veröffentlichte SHA-256 prüfen,
  neben das Programm entpacken, Dienst anhalten, tauschen, starten. Kommt das
  Nest mit der neuen Version nicht hoch, liegt sofort wieder die alte da und
  läuft. Daten (`/var/lib/aregoland-nest`) und Kopplung bleiben unberührt.
- Was er gefunden hat, steht in `/var/lib/aregoland-nest-update/status.json`;
  die App zeigt daraus Version, „Update bereit" und den letzten Fehler.

Ein Nest, das vor dem 01.11.2026 eingerichtet wurde, hat den Updater noch
nicht: einmal den Einrichtungs-Befehl oben ausführen — danach geht es von selbst.
Von Hand anstoßen: `sudo systemctl start aregoland-nest-update.service`, Logs:
`journalctl -u aregoland-nest-update`.

## Konfiguration (`/etc/aregoland-nest.env`)

Vom Installer fest geschrieben — normalerweise nichts von Hand zu ändern:

| Variable | Bedeutung | Wert |
| --- | --- | --- |
| `AREGOLAND_SERVER_URL` | Server-Adresse (Kopplung + Verknüpfen) | `https://app.aregoland.eu` |
| `AREGOLAND_WS_URL` | Signaling-/Inbox-Adresse | `wss://app.aregoland.eu/ws-signal` |
| `NEST_DATA_DIR` | Daten-Verzeichnis auf der eigenen Platte | `/var/lib/aregoland-nest` |
| `NEST_ALLOWED_ORIGINS` | Zusätzlich erlaubte Browser-Adressen (kommagetrennt) | leer |
| `NEST_BYTE_MAX_BYTES` | Höchstgröße für den Ein-Stück-Weg älterer Apps, in Bytes (nicht vom Installer geschrieben) | `268435456` (256 MiB) |

Speicher-Limit und Geräte-Name stehen **bewusst nicht** in der Env — sie kommen
aus der App (über den gekoppelten Kanal). Default ohne gesetzten Wert: kein Limit
(freie Platte), Name „Nest (\<hostname\>)".

> `NEST_ALLOWED_ORIGINS` braucht nur, wer die Aregoland-Oberfläche unter einem
> EIGENEN Namen ausliefert. Die Adressen der Aregoland-App kennt das Gerät selbst,
> `localhost` ebenso. Eine fremde Seite darf hier nicht mitreden — darum eine
> Liste und kein `*`.

## Betrieb

```bash
systemctl status aregoland-nest        # Status
journalctl -u aregoland-nest -f        # Logs (Kopplung, Auslastung, Warnungen)
```

**Port 8765 ist vor der Kopplung ZU — das ist kein Fehler.** Der Byte-Empfang
braucht das Konto-Geheimnis aus dem Kopplungs-Anker als Anmeldung; solange nicht
gekoppelt ist, läuft der Dienst, sagt „Noch nicht verbunden — warte auf die App"
und horcht auf 8765 nicht (nur die Seite im Heimnetz, Port 80, ist offen — 5995o).
`ss -ltn | grep 8765` liefert also erst NACH dem Koppeln eine Zeile. Erst dann
trägt man die Adresse `http://SERVER:8765` in der App ein.

**„Nicht erreichbar" in der App, obwohl `curl` antwortet?** Zwei Ursachen, beide
nicht am Netzwerk:
* Die App ist ein Browser und schickt vor jeder Anfrage eine CORS-Vorabfrage;
  `curl` tut das nicht. Ein Nest von vor 2098br beantwortet sie mit `401` — dann
  hilft nur das aktuelle Bundle.
* Eine Seite, die über `https` geladen wurde, darf mit einer `http://`-Adresse
  gar nicht erst sprechen. Die App sagt das inzwischen selbst („Von hier aus
  nicht erreichbar"). Im Browser bräuchte das Gerät eine https-Adresse; die
  PC-App ist davon nicht betroffen.

**Große Dateien (413) — nur noch bei älteren Apps.** Die aktuelle App schickt
jede Datei in Stücken (siehe „Große Dateien, Abbrüche, volles Nest"); für sie
gibt es keine Größen-Grenze und kein `413`. Nur ältere Apps nehmen noch den
Ein-Stück-Weg (`PUT /nest/object`): dort liegt der Upload beim Empfang komplett
im Arbeitsspeicher (verschlüsselt und entschlüsselt, also grob doppelt bis
dreifach), darum nimmt das Gerät auf diesem Weg je Objekt höchstens 256 MiB an
und antwortet darüber mit `413` (`too_large`) — schon bevor es liest, wenn
`Content-Length` mehr ankündigt. Wer mit einer älteren App größere Dateien
sichern will und genug RAM hat, trägt z.B. `NEST_BYTE_MAX_BYTES=1073741824`
(1 GiB) in `/etc/aregoland-nest.env` ein und startet den Dienst neu — besser
ist, die App zu aktualisieren.

**Klartext-HTTP und falsche Anmeldungen.** Der Byte-Empfang hört auf allen
Schnittstellen (`0.0.0.0:8765`) ohne TLS. Inhalte sind Ende-zu-Ende verschlüsselt;
die aktuelle App unterschreibt jede Anfrage (`Nest-Sig`, siehe „Anmeldung ohne
mitlesbares Token"), das Token selbst geht nicht über die Leitung. Nur ältere
Apps schicken noch das Bearer-Token, und das geht lesbar über die Leitung — wer
noch so eine App benutzt, stellt das Gerät im fremden Netz besser hinter einen
TLS-Proxy oder ein VPN. Gegen Raten bremst das
Gerät selbst: wer von einer IP aus in einer Minute mehr als 10 mal mit `401`
abgewiesen wird, bekommt 5 Minuten lang `429` (mit `Retry-After`), ohne dass sein
Token noch geprüft wird. Die Zählung liegt nur im Speicher; hinter einem Proxy
teilen sich alle Clients die Proxy-IP.

**Neues Konto-Geheimnis nach dem Entfernen eines Geräts (2949f).** Wird ein
Gerät aus dem Konto entfernt, wechseln die übrigen Geräte auf ein neues
Konto-Geheimnis. Das Nest bekommt es direkt: das entfernende Gerät holt sich
mit `GET /nest/rotate` den Schlüssel des Nests (Kennung + öffentlicher
Schlüssel, nichts Geheimes) und schickt das neue Geheimnis mit
`POST /nest/rotate` — verschlossen gegen diesen Schlüssel und unterschrieben
mit seinem Geräte-Schlüssel. Das Nest nimmt es nur, wenn die Unterschrift
stimmt, der Umschlag dieses Nest nennt, der Stand neuer ist als der gehaltene
und der Server das Gerät noch neben dem Nest im Konto führt (das Nest fragt
dazu selbst, unterschrieben, `/identity/list`). Das entfernte Gerät steht dort
nicht mehr — seine „Rotation" wird abgelehnt, und sein altes Geheimnis gilt am
Nest ab da nicht mehr. Kein Neustart nötig. `GET /nest/health` meldet `rot: 1`.
Ist der Server nicht erreichbar, antwortet das Nest `503` und nimmt nichts.

**Beleg statt „liegt da".** Bevor die App ihr Original durch eine Vorschau
ersetzt, fragt sie `GET /nest/held/<hash>?n=<Zufall>`. Nur ein Nest mit dem
Konto-Geheimnis kann darauf den passenden Beleg (HMAC über Fingerabdruck und
Zufallszahl) geben — ein Gerät dazwischen auf einer `http://`-Adresse nicht.
Ein Nest von vorher kennt die Route nicht: die Datei liegt dann trotzdem dort,
die App behält aber ihr Original.

**Abgleich-Speicher.** Der Abgleich antwortet seitenweise (höchstens 2000
Änderungen, dazu `more: true`) und nennt seinen Speicher (`storeId`). Wird das
Nest neu aufgesetzt, bekommt es einen neuen Namen — die App merkt daran, dass
dort ihr Verlauf fehlt, und schickt ihn ganz. Löschungen mit einem Zeitstempel
in der Zukunft werden auf „jetzt" gesetzt, Einträge mehr als einen Tag in der
Zukunft abgewiesen.

**Speicher-Limit.** Ein Limit, das das Nest nicht lesen kann (Tippfehler, `0`),
wird mit `400 bad_limit` abgewiesen — nur ein leeres Feld heißt „kein Limit".

## Tests

```bash
node tests/nest-account-crypto.smoke.mjs   # ID-Ableitung + Anker-Round-Trip
node tests/nest-cors.smoke.mjs            # Vorabfrage + erlaubte Ursprünge
node tests/nest-upload-pieces.smoke.mjs    # Stück-Upload: fortsetzen, volles Nest, Neustart
node tests/nest-rotation.smoke.mjs         # neues Konto-Geheimnis nach dem Entfernen (2949f)
node tests/nest-sync-store.smoke.mjs       # Abgleich seitenweise, Speicher-Name, Zukunfts-Stempel
node tests/nest-low-rest.smoke.mjs         # Wiederholte Anfrage, verlorene Datei, Abgleich im Limit

# App-Seite gegen den echten Daemon (aus dem Repo-Wurzelordner):
npx tsx tests/nest-piece-client.smoke.mjs  # App-Client des Stück-Wegs, Nest-Sig
npx tsx tests/nest-upload-queue.smoke.mjs  # Warteschlange: beim nächsten Kontakt weiter
npx tsx tests/nest-mesh-resume.smoke.mjs   # fortsetzbarer Empfang zwischen eigenen Geräten
npx tsx tests/nest-held-proof.smoke.mjs    # Beleg „liegt im Nest" vor dem Ersetzen des Originals
npx tsx tests/nest-code-s-binding.smoke.mjs # Code an den Nest-Schlüssel gebunden
node tests/nest-one-code.smoke.mjs         # 5927k: ein Code, Terminal-Zeilen, Code bleibt, letzte Zeile
node tests/nest-takeover-pair.smoke.mjs    # 5357: Übernahme nur durch dasselbe Konto
```

Die Smokes für die Limit-Mathematik und das Ablegen/Holen/Dopplung/Limit hat
der Schnitt 2870a69d gelöscht.

## Anruf-Relais (5584)

Das Nest übernimmt den Aufbau der Anrufe seiner Person (coturn, TURN) — von
Anfang an eingeschaltet (Aras 5584m). Die Gespräche bleiben Ende-zu-Ende
verschlüsselt; coturn schreibt kein Protokoll und behält nichts. **Der Installer
öffnet keinen Port** und fasst weder Firewall noch Router an — er legt das eigene
Geheimnis `/etc/aregoland-nest-turn.secret` an, der Updater (root) richtet coturn
als `aregoland-nest-turn.service` ein. Ports (Vorgabe 3478 UDP/TCP, 5349 TCP,
49152–49251 UDP): auf der Nest-Seite der App „Nutzen", „Nicht nutzen" oder
„Andere Ports". Regeln: `nest/nest-relay.js`, Karte 10.74.
