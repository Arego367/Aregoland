---
name: aregoland-deploy
description: Aregoland Deployment-Diagnose und Reparatur. Verwende diesen Skill immer wenn Änderungen nicht online kommen, der Deploy fehlschlägt, die falsche Version angezeigt wird, Nginx Probleme hat, der Service Worker nicht aktualisiert wird, oder irgendetwas mit dem Build- und Deploy-Prozess nicht stimmt. Auch bei Fragen zur Infrastruktur, Server-Zugang oder CI/CD-Pipeline.
---

# Aregoland Deployment Skill

## Infrastruktur

```
Entwickler (lokal) → Forgejo (aregoland/aregoland, Branch: main)
  → Forgejo Actions (.forgejo/workflows/deploy.yml)
  → Server (46.225.115.51)
  → Nginx → dist/ → Browser
```

| Komponente | Wert |
|---|---|
| Server IP | 46.225.115.51 |
| SSH | root@46.225.115.51 |
| Projektverzeichnis | /root/Aregoland |
| Git Remote | https://forgejo.aregoland.de/aregoland/aregoland.git |
| Branch | main |
| Forgejo | https://forgejo.aregoland.de |

## Forgejo Secrets (Org-Ebene, müssen korrekt gesetzt sein)

| Secret | Wert |
|---|---|
| SERVER_HOST | 46.225.115.51 |
| SERVER_USER | root |
| SERVER_SSH_KEY | (privater ED25519 Deploy-Key) |

## Deploy-Ablauf

### Forgejo Actions (deploy.yml)

**deploy.yml baut seit 2650bz kein Frontend mehr.** dev (seit 2716c) und live (app. und die Hauptseite, seit 2650bz) kommen über den neuen Weg: `core.yml` baut, das Signier-Konto signiert, der Empfänger prüft und schwenkt `/srv/aregoland/<dev|live>/current`; nginx liefert von dort, das Signaling liest `/version` aus `/srv/aregoland/<dev|live>/meta`. dev bekommt jede Landung, live nur die Nacht-Auslieferung (CC, 03:00, oder ein Mensch startet sie) — und dort genau das, was der Tester grün gemeldet hat. `/root/Aregoland/dist-app/` bleibt auf dem letzten alten Bau stehen und wird nicht mehr ausgeliefert.

- **Push auf main** → Gate, dann „Fetch the tested state on the app server" (hebt den Checkout, aus dem nginx-Konfiguration und Units kommen), „Align the signaling state" (`./restart-signaling.sh all --if-changed`, baut und startet nur bei Abweichung, `0 App Module.md` 0.20), nginx reload, Health-Check.
- **Manueller Trigger (`workflow_dispatch`)** → Job `deploy-manual`: Signaling + nginx auf `origin/main` (`restart-signaling.sh all`), ohne Frontend.
- **Live hängt hinter main?** Das ist so gewollt. Was live läuft: `cat /srv/aregoland/live/meta/version-prod.json`; warum etwas nicht mitging, steht im Nacht-Log der Routine in CC.

Auf dem Server passiert in jedem Fall:
```bash
cd /root/Aregoland
git fetch origin main
git reset --hard origin/main
./restart-signaling.sh all --if-changed   # Frontend: siehe oben, neuer Weg
```

> ⚠️ **NIE `git clean -fdx` auf dem Server.** Das `-x` löscht ALLE git-ignorierten
> Dateien — und genau die sind auf dem Server unersetzlich und liegen NICHT in Forgejo:
> `.env` (alle Zugangsschlüssel), `secrets/` (inkl. `fcm-service-account.json`),
> `signaling-server/data/` (laufende Signaling-Daten) sowie `dist/` `dist-dev/` `dist-app/`
> (die gebauten App-Dateien → ohne sie liefert Nginx 404).
> Dieser Befehl hat in 568t am 2026-06-24 den kompletten Ausfall (Aufgabe 572) verursacht.
>
> Zum Aufräumen entweder **`git clean -fd`** (ohne `-x`, lässt ignorierte Dateien in Ruhe)
> oder mit ausdrücklichen Ausnahmen:
> ```bash
> git clean -fdx -e .env -e secrets -e 'dist*' -e signaling-server/data
> ```
> `git reset --hard origin/main` allein ist verlustfrei (setzt nur getrackte Dateien
> auf den Remote-Stand) — die Gefahr steckt einzig im `-x` von `git clean`.

### Deploy-Skript auf dem Server (restart-frontend.sh)

Das Skript nutzt `$SCRIPT_DIR` für portable Pfade. Ablauf:
```bash
pnpm install --frozen-lockfile  # Fallback: pnpm install
pnpm build                      # dist/ neu bauen — KRITISCH
systemctl stop aregoland-vite       # Vite Dev-Server stoppen (falls aktiv)
systemctl restart nginx         # Nginx neu starten (nicht nur reload)
```

## Nginx Konfiguration

Document Root muss auf `/root/Aregoland/dist/` zeigen.

Cache-Header (kritisch):
- `index.html` → `Cache-Control: no-cache`
- `sw.js` → `Cache-Control: no-cache`
- `assets/*.js` (gehashte Dateien) → `Cache-Control: max-age=31536000`

## Service Worker (src/sw.ts)

`self.skipWaiting()` MUSS im Install-Event vorhanden sein.

## Signaling-Server Restart

Der Deploy startet den Signaling-Server direkt — aber nur, wenn der laufende
Container nicht schon dem Stand des Checkouts entspricht. Die Kennung des
Quell-Stands steckt als Image-Label `aregoland.signaling-state` im gebauten
Image; `--if-changed` liest sie aus dem Image des laufenden Containers zurück
(Details + Grenzen: `0 App Module.md` 0.20).

```bash
# Läuft der Container auf dem Stand des Checkouts?
cd /root/Aregoland && ./restart-signaling.sh all --if-changed   # sagt es und tut nur bei Abweichung etwas
docker inspect --format '{{.Image}}' aregoland-signaling        # Image-ID des laufenden Containers
docker inspect --format '{{index .Config.Labels "aregoland.signaling-state"}}' <image-id>
git ls-tree -r HEAD -- signaling-server aregoland-signaling.service aregoland-signaling-dev.service | sha256sum | cut -c1-16   # Soll-Kennung
```

Der systemd-Timer `signaling-restart.timer` (03:00 Europe/Berlin) ist ein
Überrest aus der Zeit vor dem direkten Neustart: er tut nur etwas, wenn die
Flag-Datei `/root/.signaling-restart-pending` existiert, und die setzt niemand
mehr — `restart-signaling.sh` räumt sie nur noch weg, falls sie herumliegt.

## Checkliste: "Änderungen kommen nicht online"

### Stufe 1 — Forgejo
- [ ] Code auf main gepusht? (git log auf Forgejo prüfen)
- [ ] Forgejo Actions Workflow durchgelaufen? (Actions Tab)
- [ ] Schritt „Ausgelieferten Stand messen" hat `frontend-bau=ja` ausgegeben? (`nein` heißt: das Bündel liegt schon auf dem Stand von main — dann liegt es nicht am Deploy)
- [ ] Forgejo Secrets korrekt? SERVER_HOST = 46.225.115.51

### Stufe 2 — Server
```bash
ssh root@46.225.115.51
cd /root/Aregoland && git log -1          # Welcher Commit läuft?
git fetch origin main && git reset --hard origin/main  # Code aktuell? (verlustfrei)
# ⚠️ NIE `git clean -fdx` — das -x löscht .env, secrets/, signaling-server/data, dist*/ (→ 404). Siehe Warnung oben.
pnpm install && pnpm build                # Neu bauen
ls -la dist/assets/index-*.js             # dist/ aktuell? (Datum prüfen)
systemctl status aregoland-vite               # Vite Dev-Server aus?
nginx -t                                  # Nginx Config OK?
systemctl restart nginx                   # Nginx neu starten
```

### Stufe 3 — Auslieferung
```bash
curl -I https://aregoland.de/             # Cache-Header prüfen
curl -sf https://aregoland.de/api/health  # Health-Check (Signaling)
grep -o "[a-f0-9]\{7\}" dist/assets/index-*.js | head  # Neuer Hash?
grep skipWaiting dist/sw.js               # skipWaiting() vorhanden?
```

### Stufe 4 — Browser
- [ ] Hard Refresh: Ctrl+Shift+R
- [ ] Service Worker deregistrieren: DevTools → Application → Service Workers → Unregister
- [ ] Cache leeren: DevTools → Application → Storage → Clear site data

## Versions-Anzeige

Vite Build-Time Defines in `vite.config.ts`:
- `__GIT_HASH__` → `git rev-parse --short HEAD`
- `__BUILD_DATE__` → Deutscher Zeitstempel (Europe/Berlin)

## Wichtige Dateien

| Datei | Zweck |
|---|---|
| .forgejo/workflows/deploy.yml | CI/CD Workflow (Frontend + Signaling-Detection, manueller Trigger `deploy-manual`) |
| restart-frontend.sh | Frontend-Deploy-Skript auf dem Server |
| restart-signaling.sh | Signaling-Deploy-Skript (Bild bauen, Dienst neu starten) |
| vite.config.ts | Build-Konfiguration + Version-Defines |
| src/sw.ts | Service Worker — skipWaiting() prüfen |
| src/app/components/SpacesScreen.tsx | Versions-Anzeige |
| src/app/screens/SettingsScreen.tsx | Versions-Anzeige |

## Lessons Learned

**Commit allein deployt nicht — immer pushen:** Aregoland nutzt `on: push: branches: [main]` als Deploy-Trigger.

**Issues erst als done markieren wenn deployed:** Der vollständige Deploy-Zyklus muss durchlaufen sein.

**Bundle-Hash nach Push verifizieren:** Nach jedem Push den aktuellen `__GIT_HASH__` auf https://aregoland.de gegen den lokalen `git rev-parse --short HEAD` abgleichen.
