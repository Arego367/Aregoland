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

Der Workflow erkennt automatisch ob Frontend- oder Signaling-Änderungen anstehen
(Job `detect-changes`, Pfad-Filter `signaling-server/`):

- **Frontend-Änderungen** → SSH auf Server, Code pullen, `./restart-frontend.sh`, danach Health-Check.
- **Signaling-only Änderung** → nur Code pullen, dann Flag `/root/.signaling-restart-pending` setzen — der eigentliche Restart läuft via systemd timer `signaling-restart.timer` täglich um 03:00.
- **Manueller Trigger (`workflow_dispatch`)** → Full Deploy via `./start.sh`.

Auf dem Server passiert in jedem Fall:
```bash
cd /root/Aregoland
git fetch origin main
git reset --hard origin/main
./restart-frontend.sh   # bzw. ./start.sh bei manual deploy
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

Der Signaling-Server wird NICHT direkt beim Deploy neu gestartet.
Stattdessen setzt der Workflow die Flag-Datei `/root/.signaling-restart-pending`.
Der systemd timer `signaling-restart.timer` prüft täglich um 03:00 ob die Flag existiert
und führt dann `./restart-signaling.sh` aus.

```bash
systemctl status signaling-restart.timer   # Timer-Status prüfen
systemctl list-timers signaling-restart    # Nächste Ausführung
```

## Checkliste: "Änderungen kommen nicht online"

### Stufe 1 — Forgejo
- [ ] Code auf main gepusht? (git log auf Forgejo prüfen)
- [ ] Forgejo Actions Workflow durchgelaufen? (Actions Tab)
- [ ] `detect-changes` hat `frontend=true` ausgegeben?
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
| .forgejo/workflows/deploy.yml | CI/CD Workflow (Frontend + Signaling-Detection) |
| restart-frontend.sh | Frontend-Deploy-Skript auf dem Server |
| start.sh | Full-Deploy-Skript (manueller Trigger) |
| vite.config.ts | Build-Konfiguration + Version-Defines |
| src/sw.ts | Service Worker — skipWaiting() prüfen |
| src/app/components/SpacesScreen.tsx | Versions-Anzeige |
| src/app/screens/SettingsScreen.tsx | Versions-Anzeige |

## Lessons Learned

**Commit allein deployt nicht — immer pushen:** Aregoland nutzt `on: push: branches: [main]` als Deploy-Trigger.

**Issues erst als done markieren wenn deployed:** Der vollständige Deploy-Zyklus muss durchlaufen sein.

**Bundle-Hash nach Push verifizieren:** Nach jedem Push den aktuellen `__GIT_HASH__` auf https://aregoland.de gegen den lokalen `git rev-parse --short HEAD` abgleichen.
