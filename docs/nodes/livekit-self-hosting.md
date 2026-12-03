# LiveKit-SFU auf dem eigenen Haus-Knoten

Aregoland nutzt für Gruppen-Video ein souveränes SFU-Modell: Die SFU läuft auf
dem **eigenen Haus-Knoten** — demselben Server, der auch den Aregoland-Daemon
(Card 6.73) hostet. Es gibt **keinen** zentralen oder fremden Media-Server. Der
Aregoland-Signaling-Server vermittelt nur den Adress-Handshake; Bild und Ton
laufen nie über ihn (Eiserne Regel: der Server speichert/leitet keine Inhalte).

## Überblick

```
Klein-Call (≤ Schwelle)        Groß-Call (> Schwelle)
─────────────────────          ──────────────────────
Client A ◄──► Client B         Client A ─┐
   (WebRTC-Mesh, P2P)                     ├─► LiveKit-SFU  (DEIN Knoten)
Client C ◄──► …                Client B ─┘      ▲
                               Client C ────────┘
                                          Token vom Daemon (Eigenbau)
```

- **Mesh zuerst:** Kleine Calls laufen direkt P2P zwischen den Geräten (8er-Mesh).
- **SFU ab Schwelle:** Ab `LIVEKIT_SFU_THRESHOLD`+1 Teilnehmern (Default: ab dem
  7.) wechselt der Call auf die SFU **deines** Knotens.
- **E2E-Verschlüsselung:** Die SFU sieht nur Ciphertext (LiveKit E2EE /
  Insertable Streams, AES-GCM-256). Schlüssel verlassen die Clients nie.
- **Token lokal:** Die Zugangs-Token stellt der Daemon selbst aus — kein
  `livekit-server-sdk`, keine fremde Cloud (`daemon/livekit-token.js`).

---

## 0. Ohne Vorwissen: der Installer (3510fx)

Ohne Docker richtet der Ein-Befehl-Installer das Video gleich mit ein:

```bash
curl -fsSL https://aregoland.eu/knoten/install | sudo bash
```

Er fragt nach einem **Namen** für den Server (z. B. `video.mein-haus.de`) — den
legst du vorher beim Anbieter deiner Domain als A-Eintrag auf die Adresse des
Servers an. Der Installer prüft, dass der Name auf diesen Rechner zeigt, und
sagt sonst, welche Adresse einzutragen ist. Dann holt er ein Zertifikat bei
Actalis, einer Zertifizierungsstelle in der EU (5760; certbot aus der
Paketverwaltung, ohne E-Mail-Adresse, erneuert sich selbst; verlangt Actalis
ein Konto, fragt er nach „Key ID“ und „HMAC Key“ aus dessen Kundenbereich oder
nimmt `AREGOLAND_ACME_EAB_KID` und `AREGOLAND_ACME_EAB_HMAC_KEY`), richtet LiveKit in einer festen, gegen ihre Prüfsumme geprüften
Fassung ein (seine API nur auf `127.0.0.1:7880`, seine Ausgabe geht nirgendwohin)
und davor den TLS-Zugang auf Port 443 (`daemon/tls-proxy.js`, eigener Code).
Zuletzt fragt er, wie viele Personen der Server je Anruf trägt (Vorschlag:
12 je Prozessorkern). Leer lassen = der Server macht kein Video.

## 0b. Große Anrufe über mehrere Server (3510fm)

Wird ein Anruf größer als `LIVEKIT_CAPACITY`, nimmt der nächste Server des
Hauses den Rest. Der **Weiterleiter** (`lk-forward`, `daemon/forwarder/`) reicht
die versiegelten Bild- und Tonpakete zwischen den Servern durch, ohne sie zu
öffnen; die Apps entschlüsseln sie mit dem Schlüssel des Absenders wie immer.
Er ist gebaut aus LiveKits Go-Bibliothek `server-sdk-go` (Apache 2.0) und Pion
(MIT); die Liste aller Bausteine mit Lizenz liegt beim Programm
(`forwarder-THIRD-PARTY.md`). Einzurichten ist nichts, und **kein weiterer
Port**: er verbindet sich nur nach außen, zur öffentlichen SFU-Adresse des
anderen Servers. Er schreibt keine Adresse auf.

### Prüfaufbau im lokalen Netz (3741)

Zwei Server eines Hauses ohne eigene Domain im Internet, etwa zwei VMs auf
einem Laptop, für die Prüfpunkte P187–P191 (Karte 6.73):

* **Netz:** beide VMs am selben Netz wie die Testgeräte (in Hyper-V ein
  externer Switch, nicht der Default Switch mit NAT), mit fester Adresse. Die
  Geräte erreichen die Server direkt: TCP 443 (TLS-Zugang) und TCP+UDP 7881
  (Bild und Ton); nach außen brauchen die Server nur 443 zum Aregoland-Server.
  Port 80 und die Zertifizierungsstelle werden nicht gebraucht.
* **Namen:** je Server ein A-Eintrag in einer Domain, die du verwaltest, auf
  seine lokale Adresse (z. B. `vk1.…` → 192.168.1.51, `vk2.…` → 192.168.1.52).
  Manche Router verwerfen öffentliche Namen mit lokaler Adresse
  („DNS-Rebind-Schutz“) — dann dort eine Ausnahme für die beiden Namen.
* **Zertifikat:** eines für beide Namen, über die DNS-Prüfung, auf irgendeinem
  Rechner: `certbot certonly --manual --preferred-challenges dns -d vk1.… -d vk2.…`
  (die zwei TXT-Einträge setzt du beim Domain-Anbieter). `fullchain.pem` und
  `privkey.pem` kommen auf beide VMs.
* **Installer**, an die Testwelt gehängt, Kapazität 3:

```bash
curl -fsSL https://aregoland.eu/knoten/install | sudo \
  AREGOLAND_NODE_SERVER=https://dev.aregoland.eu \
  AREGOLAND_VIDEO_DOMAIN=vk1.… AREGOLAND_VIDEO_CAPACITY=3 \
  AREGOLAND_VIDEO_CERT=/root/fullchain.pem AREGOLAND_VIDEO_KEY=/root/privkey.pem bash
# der zweite Server genauso mit vk2.… und am Ende:  … bash -s -- --traffic
```

Das mitgebrachte Zertifikat erneuert sich nicht selbst (der Installer sagt
es); nach dem Test die beiden Knoten in der App entfernen.

---

## 1. Voraussetzungen

- Docker + Docker Compose (v2)
- Öffentliche IP-Adresse oder Domain mit TLS
- Ports: **7880** (HTTP/WS-API), **7881** (RTC, UDP+TCP), **443** (TLS via Proxy)
- Mindestens 1 CPU-Kern, 512 MB RAM (für wenige Teilnehmer)

### Plattformen

| Plattform | Hinweise |
|-----------|----------|
| **Raspberry Pi 4/5** (ARM64) | LiveKit bietet ARM64-Images. Min. 2 GB RAM empfohlen. |
| **Synology / QNAP NAS** | Docker-Paket installieren, Compose via SSH. |
| **Hetzner VPS** | CX22 (2 vCPU, 4 GB) reicht für ~20 gleichzeitige Teilnehmer. |
| **DigitalOcean** | Basic Droplet für kleine Communities. |

---

## 2. Aufsetzen (Daemon + SFU zusammen)

Daemon und SFU werden **gemeinsam** gestartet — die Vorlage liegt unter
`daemon/docker-compose.yml` + `daemon/livekit.yaml`.

```bash
cd daemon
cp livekit.yaml livekit.yaml.local   # Secret eintragen (s.u.)
```

### Gemeinsames API-Secret

Daemon und SFU-Container teilen ein API-Secret, damit der Daemon gültige Token
ausstellen kann. Erzeuge eins:

```bash
openssl rand -base64 32
```

Trage **denselben** Wert an zwei Stellen ein:

1. `.env` neben dem Compose-File:
   ```bash
   AREGOLAND_SERVER_URL=https://aregoland.de
   LIVEKIT_URL=wss://knoten.deine-domain.de     # öffentliche SFU-Adresse
   LIVEKIT_API_KEY=aregoland
   LIVEKIT_API_SECRET=<dein-generiertes-secret>
   LIVEKIT_SFU_THRESHOLD=6
   # optional: wie viele Teilnehmer dieser Server trägt; hat das Haus einen
   # weiteren Server, kommen die übrigen dorthin (sobald der Weiterleiter
   # zwischen den Servern läuft). Leer/0 = keine Grenze.
   LIVEKIT_CAPACITY=25
   ```
2. `livekit.yaml` unter `keys:`:
   ```yaml
   keys:
     aregoland: <dein-generiertes-secret>
   ```

### Starten

```bash
docker compose up -d
docker compose logs -f daemon   # zeigt den Pairing-Token beim ersten Start
```

### Mit dem Haus verbinden (Pairing)

Beim ersten Start zeigt der Daemon einen Pairing-Token im Log. Gründer/Verwalter
gibt ihn in der App ein (**Haus → Knoten**). Danach ist der Knoten an das Haus
gebunden und meldet dem Signaling-Server bei jeder Verbindung automatisch, dass
er eine SFU anbietet (`sfu`-Inserat im `node_auth`, mit URL + Schwelle). Eine
separate Registrierung gibt es **nicht** mehr (die alte Server-Node-Registry ist
seit Aufgabe 25 entfernt).

---

## 3. Netzwerk-Konfiguration

### Ports

| Port | Protokoll | Zweck |
|------|-----------|-------|
| 7880 | TCP | LiveKit HTTP/WS-API |
| 7881 | TCP + UDP | WebRTC Media (RTC) |
| 443 | TCP | TLS (via Reverse Proxy auf `LIVEKIT_URL`) |

### TLS mit Nginx (empfohlen)

```nginx
server {
    listen 443 ssl http2;
    server_name knoten.deine-domain.de;

    ssl_certificate /etc/letsencrypt/live/knoten.deine-domain.de/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/knoten.deine-domain.de/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:7880;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
```

`LIVEKIT_URL` ist dann `wss://knoten.deine-domain.de`.

### Hinter NAT / Router

Falls der Knoten hinter einem NAT sitzt (z.B. Raspberry Pi im Heimnetz):
1. Port-Forwarding für 7880 (TCP) und 7881 (TCP+UDP) einrichten.
2. `node_ip` in `livekit.yaml` auf die öffentliche IP setzen.
3. DynDNS nutzen, falls keine feste IP.

---

## 4. Sicherheitshinweise

### E2E-Verschlüsselung

- **Die SFU kann Medieninhalte NICHT entschlüsseln.** Aregoland nutzt LiveKit
  E2EE (Insertable Streams) mit AES-GCM-256-Schlüsseln, die zwischen den Clients
  über verschlüsselte Kanäle ausgetauscht werden (derselbe Call-Sender-Key wie im
  Mesh, Card 6.24).
- Die SFU sieht nur Ciphertext — selbst bei vollem Server-Zugriff.
- Schlüssel werden niemals an die SFU übermittelt. Das API-Secret signiert nur
  die Zugangs-Token, es entschlüsselt keine Medien.

### Verkehrs-Knoten (3510aj)

Ein Knoten mit `NODE_KIND=traffic` in der `.env` ist ein **Verkehrs-Knoten**: er reicht nur Verschlüsseltes weiter (Video an viele über seine SFU), bekommt nichts vom Haus (keine Beiträge, keinen Hausstand, keine Wünsche, keine Seite) und liest nichts. Er braucht kaum Leistung — ein kleiner Server genügt. Ohne `LIVEKIT_URL` hat er nichts zu tun. In der App steht er unter „Knoten“ als „Verkehrs-Knoten“.

### Datenschutz-Empfehlungen

1. **Keine IP-Adressen aufschreiben (3510ai):** Der Aregoland-Knoten selbst schreibt keine IP-Adressen auf. Die Ausgabe des LiveKit-Containers geht nirgendwohin (`logging: driver: none` in `docker-compose.yml`) — dessen WebRTC-Teil kann sonst Adressen nennen. Schalte auch das Zugriffs-Protokoll deines TLS-Proxys ab (nginx: `access_log off;` im `server`-Block; Caddy: keinen `log`-Block setzen). Solange jemand verbunden ist, sieht der Server seine Adresse trotzdem technisch — nur aufgeschrieben wird sie nicht.
2. **Keine Aufzeichnung:** LiveKit Recording/Egress NICHT aktivieren.
3. **Minimale Retention:** Keine Datenbank-Backups mit Session-Daten.
4. **Transparenz:** Informiere deine Community, dass du einen Knoten betreibst.

### Updates

```bash
docker compose pull
docker compose up -d
```

Prüfe regelmäßig auf neue LiveKit-Versionen:
[LiveKit Releases](https://github.com/livekit/livekit/releases)

### Firewall

```bash
sudo ufw allow 7880/tcp
sudo ufw allow 7881/tcp
sudo ufw allow 7881/udp
```

---

## Troubleshooting

| Problem | Lösung |
|---------|--------|
| Clients verbinden sich nicht | Ports prüfen (7880, 7881 TCP+UDP), Firewall checken |
| SFU-Container crasht beim Start (`rand.Intn(0x0)`) | `use_external_ip: false` + `node_ip` (öffentliche IP) in `livekit.yaml` setzen — im Container findet die STUN-IP-Erkennung sonst nichts und der Start crasht |
| Daemon crasht mit `EACCES … identity.json` | Veraltetes Daemon-Image — neu bauen (`docker compose build daemon`); seit Aufgabe 529i legt das Dockerfile das `data`-Verzeichnis node-eigen an |
| "ICE failed" | NAT-Konfiguration prüfen, `node_ip` in livekit.yaml setzen |
| Token wird abgelehnt | `LIVEKIT_API_SECRET` (.env) ≠ `keys:`-Wert (livekit.yaml) → angleichen |
| Hohe Latenz | Knoten näher an den Nutzern platzieren, UDP sicherstellen |
| "E2EE not supported" | Browser braucht Insertable Streams (Chrome 94+, Firefox 117+) |
| Call bleibt im Mesh | `LIVEKIT_URL` gesetzt? Daemon-Log: "SFU aktiv …"? Schwelle erreicht? |
