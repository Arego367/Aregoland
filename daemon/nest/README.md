# Aregoland-Nest-Gerät (persönliches Speicher-Gerät)

Ein **immer-an Speicher-Gerät** für das eigene Konto — „ein weiteres EUDI-Gerät
im Speicher-Modus" (Variante A, Aufgabe 577c). Es tritt einem **persönlichen
Konto** bei (anders als der Haus-Knoten in `../`, der an ein *Haus* gebunden ist)
und hält die Nest-Daten der Schicht 1: **rein P2P, kein Server, keine fremde
Cloud**. Zwei Geräte auf „Alle Geräte" sichern sich gegenseitig — das Nest-Gerät
ist das immer erreichbare zweite Gerät.

## Was es tut

- Koppelt sich per **Terminal** mit dem Konto (kein Bildschirm/Kamera nötig).
- Speichert die angenommenen Nest-Bytes auf der **eigenen Platte** (oder in einem
  **eigenen S3-Bucket** als knoten-internes Ziel).
- Hält ein selbst gesetztes **Speicher-Limit** ein und **warnt ab 80–90 %**.

> Der eigentliche Byte-Empfang (Fotos/Videos/Dokumente) ist Aufgabe **577h** und
> dockt an der markierten Stelle in `index.js` an. **Weg B (577k):** Die Geräte
> laden ihre Bytes **direkt auf die eigene erreichbare Adresse** dieses Geräts
> hoch (eigener HTTP-Endpunkt, **kein** Fremd-Baustein, **kein**
> Server-Durchreichen) — der Server hilft nur beim Sich-Finden, berührt die
> Bytes NIE. Bis 577h gebaut ist, ist das Gerät gekoppelt und speicherbereit.

## Einrichten

### Beliebiger Linux-Server

```bash
sudo bash daemon/nest/install.sh
```

Der Installer legt einen System-Nutzer an, installiert die Abhängigkeiten, fragt
Server-Adresse, Speicher-Backend und Limit ab, richtet einen `systemd`-Dienst ein
und startet die **Kopplung** (siehe unten).

### Proxmox-Container

Auf dem Proxmox-Host:

```bash
bash daemon/nest/install-proxmox.sh
```

Legt einen schlanken Debian-LXC-Container an und installiert Node + Nest darin;
zum Schluss `install.sh` **im Container** ausführen.

## Kopplung (Terminal)

Beim Einrichten druckt das Gerät einen **Koppel-Code** (eine Zeile). In der App:

> **Wolke → Geräte & Sicherung → „Gerät hinzufügen" → „Code einfügen"**

Den Code einfügen und verbinden. Die App verschlüsselt den Konto-Anker Ende-zu-
Ende gegen den Public-Key des Geräts und stellt ihn über den reinen Inbox-Relay
zu — **der Server sieht nur Ciphertext und speichert nichts**. Das Gerät
entschlüsselt den Anker, verknüpft sich per `/identity/link` (selbst signiert)
und setzt seinen Wolke-Modus auf `storage`.

- **SSH nur Besitzer:** Nur wer Zugriff auf den Server hat, kann koppeln.
- **EUDI-Slot:** In der Testphase ist das Alter Selbstauskunft; der echte
  EUDI-Bind kommt später. Die Verknüpfung selbst ist schon der EUDI-Anker-Pfad.
- **Kinder:** kein FSK-/Verwalter-Gate am Gerät — der Verwalter koppelt es; der
  Server propagiert Verwalter + FSK automatisch beim Verknüpfen.

## Konfiguration (`/etc/aregoland-nest.env`)

| Variable | Bedeutung | Vorgabe |
| --- | --- | --- |
| `AREGOLAND_SERVER_URL` | Server-Adresse (Kopplung + Signaling) | — (Pflicht) |
| `NEST_DATA_DIR` | Daten-Verzeichnis auf der eigenen Platte | `daemon/nest/data` |
| `NEST_DEVICE_NAME` | Anzeige-Name in der Geräte-Liste | `Nest (<hostname>)` |
| `NEST_STORAGE_BACKEND` | `fs` (eigene Platte) oder `s3` | `fs` |
| `NEST_STORAGE_LIMIT` | Limit, z.B. `500GB`, `2TB` (leer = keins) | leer |
| `S3_ENDPOINT` … `S3_SECRET_KEY` | eigener S3-Bucket (nur bei `s3`) | — |

## Betrieb

```bash
systemctl status aregoland-nest        # Status
journalctl -u aregoland-nest -f        # Logs (Auslastung + Warnungen)
```

## Tests

```bash
node tests/nest-account-crypto.smoke.mjs   # ID-Ableitung + Anker-Round-Trip
node tests/nest-storage-quota.smoke.mjs    # Limit-Mathematik
node tests/nest-fs-storage.smoke.mjs       # Ablegen/Holen/Dopplung/Limit
```
