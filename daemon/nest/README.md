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

> Über `install-proxmox.sh` stellt sich die Frage nicht: das Skript installiert
> curl im Container, bevor es den Installer startet.

Der Installer

- bringt Node mit (falls nötig) und lädt das **fertige Nest-Programm** als
  öffentliches Bundle (kein Quellcode-Klonen, kein Forgejo-Login),
- holt die eine Laufzeit-Bibliothek (`better-sqlite3`) — WebSocket bringt Node
  seit Fassung 22 selbst mit (991c),
- richtet den `systemd`-Dienst ein,
- **koppelt interaktiv mit gegenseitigem Beweis** (siehe unten) und startet den Dienst.

**Keine technische Frage.** Alle Vorgaben sind fest: Server = der eine Aregoland-
Server, Speicher = lokale Platte automatisch, kein Limit/Pfad/Backend beim
Install. Speicher-Limit und Geräte-Name stellt man **später in der App** ein
(Wolke → Nest-Eintrag auf der Wolke-Wurzel → das jeweilige Nest-Gerät). Default
bis dahin: freie Platte,
Name „Nest (\<hostname\>)".

## Kopplung — gegenseitiger Beweis (Code S ↔ Code A, 598b/598h)

Damit sich kein Mitleser dazwischenschiebt, gibt es einen **kurzen, tippbaren**
Code in **jede** Richtung (je 6 Zeichen) — kein langes Key-Material, kein
Copy-Paste, keine Aregoland-Installation auf dem Server-PC. Am Ende des Installs
(oder jederzeit per `sudo aregoland-nest-pair`):

1. Das Terminal zeigt **Code S** (6 Zeichen). In der App:
   > **Wolke → oben in der Kopfzeile auf „+" → „Nest hinzufügen"** → Code S eingeben.
2. Die App zeigt **„Ein Nest will sich verbinden"** mit den Infos des Knotens
   (Name/Host/System/Zeit — **keine technische ID**) → **Annehmen / Ablehnen**.
3. Bei Annehmen zeigt die App **Code A** (6 Zeichen). Den tippt man **im Terminal** ein.

> Code S gilt **5 Minuten** (Einmal-Code). Abgelaufen? Einfach erneut
> `sudo aregoland-nest-pair` — es kommt ein frischer Code.

**Wie das mit „Server speichert nichts" zusammenpasst:** Code S ist ein
**Einmal-Rendezvous** auf dem Signaling-Server (`/code`, 5 Min, beim Einlösen
gelöscht — exakt der Kontakt-Kurzcode-Weg, nur für den Nest-Typ). Server-sichtbar
sind dabei nur die öffentliche Geräte-Identität (deviceId + Public-Key, beides
nicht geheim); der Info-Block (Name/Host/System/Zeit) reist **mit Code S
verschlüsselt** (der Server sieht ihn nie im Klartext). Die deviceId ist **rein
intern** (Inbox-Routing + Selbst-Zertifizierung) und wird **nirgends angezeigt** —
der Knoten ist ein normales Gerät unter dem Konto, der Name kommt später aus der App.

Erst bei passendem Code A verknüpft sich der Knoten. Die App verschlüsselt den
Konto-Anker (eudi_hash) **zusammen mit Code A** Ende-zu-Ende gegen den Public-Key
des Knotens und stellt ihn über den reinen Inbox-Relay zu — **der Server sieht nur
Ciphertext und speichert nichts**. Der Knoten entschlüsselt, prüft den am Terminal
getippten Code A und verknüpft sich per EINEM `/identity/link` (selbst signiert,
`role:'storage'`) als reines Speicher-Gerät — der Server setzt `cloud_device_mode`
gleich im selben Aufruf auf `storage`, macht den Knoten nie zum Konto-Anker und
lehnt ab, falls das Konto noch kein primäres Personen-Gerät hat (611d).

> Terminal verloren / Kopplung abgebrochen? Erneut koppeln:  `sudo aregoland-nest-pair`

- **EUDI-Slot:** In der Testphase ist das Alter Selbstauskunft; der echte
  EUDI-Bind kommt später. Die Verknüpfung selbst ist schon der EUDI-Anker-Pfad.
- **Kinder:** kein FSK-/Verwalter-Gate am Gerät — der Verwalter koppelt es; der
  Server propagiert Verwalter + FSK automatisch beim Verknüpfen.

## Proxmox-Container

Auf dem Proxmox-Host (legt einen schlanken Debian-LXC an und führt darin den
Ein-Befehl-Installer aus):

```bash
bash daemon/nest/install-proxmox.sh
```

## Konfiguration (`/etc/aregoland-nest.env`)

Vom Installer fest geschrieben — normalerweise nichts von Hand zu ändern:

| Variable | Bedeutung | Wert |
| --- | --- | --- |
| `AREGOLAND_SERVER_URL` | Server-Adresse (Kopplung + Verknüpfen) | `https://app.aregoland.eu` |
| `AREGOLAND_WS_URL` | Signaling-/Inbox-Adresse | `wss://app.aregoland.eu/ws-signal` |
| `NEST_DATA_DIR` | Daten-Verzeichnis auf der eigenen Platte | `/var/lib/aregoland-nest` |

Speicher-Limit und Geräte-Name stehen **bewusst nicht** in der Env — sie kommen
aus der App (über den gekoppelten Kanal). Default ohne gesetzten Wert: kein Limit
(freie Platte), Name „Nest (\<hostname\>)".

## Betrieb

```bash
systemctl status aregoland-nest        # Status
journalctl -u aregoland-nest -f        # Logs (Kopplung, Auslastung, Warnungen)
```

## Tests

```bash
node tests/nest-account-crypto.smoke.mjs   # ID-Ableitung + Anker-Round-Trip
node tests/nest-storage-quota.smoke.mjs    # Limit-Mathematik
node tests/nest-fs-storage.smoke.mjs       # Ablegen/Holen/Dopplung/Limit
```
