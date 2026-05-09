# Push-Pipeline (FCM HTTP v1)

## Zweck
Wakeup-Pushes an Android-Geraete, damit die Aregoland-App auch im
Hintergrund Inbox/P2P-Verbindung neu pruefen kann. Aregoland sendet keine
Nachrichteninhalte ueber Push — Push ist reines Wakeup-Signal (P2P-Prinzip).

## Status
`live` — Firebase-Projekt `aregoland-3c3f3` aktiv. Beide Geheimnisse
liegen auf dem Aregoland-Server, das `com.google.gms.google-services`-Plugin
ist im Release-Build aktiv (siehe Forgejo-Release `v0.1.1`), Signaling-Server
laedt den Service-Account beim Boot.

## Bestandteile

### Server (Signaling)
- `signaling-server/server.js` — `/push/wakeup`-Handler nutzt FCM HTTP v1
  (`projects/<id>/messages:send`) mit OAuth-2.0-Bearer-Token.
- Service-Account-JSON via `FCM_SERVICE_ACCOUNT_PATH` — Default-Pfad
  `/home/node/app/data/fcm-service-account.json` auf dem data-Volume.
- Boot-Log: `[fcm] Service-Account geladen: project=<id>` (Erfolg) bzw.
  `[fcm] kein Service-Account ... — FCM-Wakeups deaktiviert` (Fallback).
- APNs-Pfad parallel via HTTP/2 + JWT (unveraendert).

### Android-Hülle
- Dependency: `com.google.firebase:firebase-messaging-ktx` ueber
  `firebase-bom:33.7.0` (`android/app/build.gradle`).
- `com.google.gms.google-services`-Plugin nur aktiv wenn
  `android/app/google-services.json` lokal vorliegt
  (`buildConfigField FCM_AVAILABLE` reflektiert das auch zur Laufzeit).
- `AregolandFirebaseMessagingService`
  — `onNewToken`: persistiert Token in `PushTokenStore` (SharedPreferences) +
    LocalBroadcast `ACTION_NEW_TOKEN`.
  — `onMessageReceived` ohne Notification-Payload (= stiller Wakeup):
    LocalBroadcast `ACTION_WAKEUP` mit Daten als JSON.
  — `onMessageReceived` mit Notification-Payload (= sichtbarer Push):
    `NotificationCompat`-Notification (Channel `aregoland_default`).
    Click oeffnet `MainActivity` mit Daten als Intent-Extras.
- `MainActivity`
  — installiert `NativeBridge` als JavaScript-Interface `AregoNative`.
  — registriert `LocalBroadcastReceiver` und dispatcht CustomEvents in
    die WebView.
  — verarbeitet Notification-Click-Extras und dispatcht
    `aregolandnative:notification-clicked`.

### WebView ↔ Native
- `window.AregoNative.getShellInfo()` — JSON mit `platform`,
  `applicationId`, `versionName`, `fcmAvailable`.
- `window.AregoNative.getFcmToken()` — letzter Token oder leerer String;
  stoesst zugleich Async-Refresh an.
- Native Events am window:
  - `aregolandnative:fcm-token-changed` — `{ token: string }`
  - `aregolandnative:push-wakeup` — `{ ...data }`
  - `aregolandnative:notification-clicked` — `{ ...data }`

### Web-Adapter
- `src/app/lib/native/bridge.ts` — typisierte Helfer
  (`getShellInfo`, `isNativeShell`, `getNativeFcmToken`,
  `setupNativePushRegistration`).
- `setupNativePushRegistration(identity)` ruft beim Login einmal den
  initialen Token ab und hoert auf `aregolandnative:fcm-token-changed`.
  Registrierung ueber existierenden `registerPushToken` (ECDSA-signiert)
  in `src/app/lib/signal/push-wakeup.ts`.
- Hook: `src/app/App.tsx` (useEffect auf `identity?.aregolandId`),
  No-Op im Browser oder ohne FCM.

## Geheimnisse — nicht im Repo
- `android/app/google-services.json` — in `android/.gitignore`.
  Vorlage: `google-services.json.example`.
- Service-Account-JSON fuer den Server — auf das data-Volume gemountet,
  separat per scp / Secret-Volume verteilt.
- **Datei-Eigentuemer** im Container: `signaling-server/data/fcm-service-account.json`
  muss UID 1000 (`node`-User im Container) gehoeren, sonst EACCES beim Start.
  Fix: `chown 1000:1000 <pfad> && chmod 600 <pfad>`.

## Bootstrap-Schritte (einmalig durchgefuehrt)
1. Firebase-Projekt anlegen (Firebase-Console). — Projekt `aregoland-3c3f3`.
2. Android-App im Projekt registrieren mit Package-Name `eu.aregoland.app`.
3. `google-services.json` herunterladen und nach
   `android/app/google-services.json` legen.
4. Service-Account erstellen → JSON nach
   `/root/Aregoland/signaling-server/data/fcm-service-account.json`.
   Eigentuemer auf UID 1000 setzen (`chown 1000:1000`).
5. Signaling-Server neu starten (`./restart-signaling.sh`) — Boot-Log
   muss `[fcm] Service-Account geladen` zeigen.
6. AAB neu bauen + Forgejo-Release: `cd android && ./release-aab.sh`.

## Abhaengigkeiten
- Nutzt: [architecture](architecture.md) (native Hülle), Web-Adapter im
  React-Bundle, `/push/register` und `/push/wakeup` im Signaling-Server.
- Genutzt von: P2P-Wakeups bei Anrufen / Inbox-Zustellung.

## Einschraenkungen
- iOS-Pfad fehlt noch (APNs auf Server-Seite ist da, native iOS-Hülle ist
  eigene Aufgabe).
- Kein VAPID/Web-Push — Browser-PWA verbleibt ohne Push, Push laeuft
  ausschliesslich ueber FCM/APNs in der nativen Hülle.
