# Push-Pipeline (FCM HTTP v1)

## Zweck
Wakeup-Pushes an Android-Geraete, damit die Aregoland-App auch im
Hintergrund Inbox/P2P-Verbindung neu pruefen kann. Aregoland sendet keine
Nachrichteninhalte ueber Push — Push ist reines Wakeup-Signal (P2P-Prinzip).

## Status
`live` — Firebase-Projekt `aregoland-3c3f3` aktiv. Android-Seite jetzt in der
Tauri-Hülle (Tauri-Plugin `desktop/tauri-plugin-aregolandnative/`); der
Signaling-Server laedt den Service-Account beim Boot.

## Bestandteile

### Server (Signaling)
- `signaling-server/server.js` — `/push/wakeup`-Handler nutzt FCM HTTP v1
  (`projects/<id>/messages:send`) mit OAuth-2.0-Bearer-Token.
- Service-Account-JSON via `FCM_SERVICE_ACCOUNT_PATH` — Default-Pfad
  `/home/node/app/data/fcm-service-account.json` auf dem data-Volume.
- Boot-Log: `[fcm] Service-Account geladen: project=<id>` (Erfolg) bzw.
  `[fcm] kein Service-Account ... — FCM-Wakeups deaktiviert` (Fallback).
- APNs-Pfad parallel via HTTP/2 + JWT (unveraendert).

### Android-Hülle (Tauri-Plugin)
Code in `desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/`.
- `AregolandFcmService.kt` (`FirebaseMessagingService`, im Plugin-Manifest als
  `com.google.firebase.MESSAGING_EVENT`-Service registriert, per Manifest-Merge
  ins generierte `gen/android` gezogen):
  — `onNewToken`: persistiert Token in `PushTokenStore` (SharedPreferences) +
    LocalBroadcast `ACTION_NEW_TOKEN`.
  — `onMessageReceived`: liest Routing-Metadaten aus `remoteMessage.data`
    (inhaltslos — KEINE Nachrichten/Namen). Bei `_t=call` und nicht sichtbarer
    App: native Anruf-Benachrichtigung via `IncomingCallNotifier` (gegated über
    `NotifPrefsStore`). Bei `_t=callcancel`: ggf. stille Verpasst-Benachrichtigung
    via `MissedCallNotifier`, Klingeln wegraeumen. In allen Faellen zusaetzlich
    stiller Wakeup als LocalBroadcast `ACTION_WAKEUP` (Payload als JSON).
- `AregolandNativePlugin.kt` hoert auf die LocalBroadcasts und feuert die
  Plugin-Events (`fcmTokenChanged`, `pushWakeup`) ueber Tauris Plugin-Event-Kanal
  an die WebView — der Dienst bleibt von der (ggf. nicht lebenden) WebView entkoppelt.

### WebView ↔ Native (Tauri-IPC)
Brücke ueber Tauri-IPC (`plugin:aregolandnative|<command>`), nicht mehr das
synchrone `window.AregoNative`-JS-Interface (das bleibt nur als Fallback fuer die
entfernte Kotlin-Hülle im Code stehen).
- `shell_info` (gecacht via `initNativeBridge()`) — `platform`, `applicationId`,
  `versionName`, `versionCode`, `fcmAvailable`.
- `get_fcm_token` — letzter Token oder null; stoesst Async-Refresh an.
- Plugin-Events → window-CustomEvents (1:1 gespiegelt in `bridge.ts`):
  - `fcmTokenChanged` → `aregolandnative:fcm-token-changed` `{ token }`
  - `pushWakeup` → `aregolandnative:push-wakeup` `{ ...data }`

### Web-Adapter
- `src/app/lib/native/bridge.ts` — typisierte Helfer
  (`initNativeBridge`, `getShellInfo`, `isNativeShell`, `getNativeFcmToken`,
  `setupNativePushRegistration`). Routet zwischen Tauri-Android-Plugin und dem
  alten `window.AregoNative`-Fallback (`hasTauriAndroidShell()`).
- `setupNativePushRegistration(identity)` ruft beim Login einmal den
  initialen Token ab und hoert auf `aregolandnative:fcm-token-changed`.
  Registrierung ueber existierenden `registerPushToken` (ECDSA-signiert)
  in `src/app/lib/signal/push-wakeup.ts`.
- Hook: `src/app/App.tsx`, No-Op im Browser oder ohne FCM.

## Firebase-Config & Geheimnisse
- **Android-Firebase-Config:** statisch im Plugin als String-Ressourcen
  (`desktop/tauri-plugin-aregolandnative/android/src/main/res/values/aregoland_firebase.xml`
  — `google_app_id`, `gcm_defaultSenderId`, `google_api_key`, `project_id`).
  KEINE `google-services.json` und KEIN `com.google.gms.google-services`-Gradle-
  Plugin mehr noetig: Androids `FirebaseInitProvider` (aus der firebase-messaging-
  AAR, per Manifest-Merge registriert) initialisiert den Default-`FirebaseApp` aus
  genau diesen Ressourcen. Kein Geheimnis — dieselben Werte stecken in jeder APK.
- **Service-Account-JSON fuer den Server** — auf das data-Volume gemountet,
  separat per scp / Secret-Volume verteilt.
- **Datei-Eigentuemer** im Container: `signaling-server/data/fcm-service-account.json`
  muss UID 1000 (`node`-User im Container) gehoeren, sonst EACCES beim Start.
  Fix: `chown 1000:1000 <pfad> && chmod 600 <pfad>`.

## Bootstrap-Schritte (einmalig durchgefuehrt)
1. Firebase-Projekt anlegen (Firebase-Console). — Projekt `aregoland-3c3f3`.
2. Android-App im Projekt registrieren mit Package-Name `eu.aregoland.app`.
3. Firebase-Config-Werte in `res/values/aregoland_firebase.xml` des Plugins
   hinterlegen (statt `google-services.json`).
4. Service-Account erstellen → JSON nach
   `/root/Aregoland/signaling-server/data/fcm-service-account.json`.
   Eigentuemer auf UID 1000 setzen (`chown 1000:1000`).
5. Signaling-Server neu starten (`./restart-signaling.sh`) — Boot-Log
   muss `[fcm] Service-Account geladen` zeigen.
6. Android-Release bauen (siehe [build-pipeline.md](build-pipeline.md)).

## Abhaengigkeiten
- Nutzt: [architecture](architecture.md) (native Hülle), Web-Adapter im
  React-Bundle, `/push/register` und `/push/wakeup` im Signaling-Server.
- Genutzt von: P2P-Wakeups bei Anrufen / Inbox-Zustellung.

## Einschraenkungen
- iOS-Pfad fehlt noch (APNs auf Server-Seite ist da, native iOS-Hülle ist
  eigene Aufgabe).
- Kein VAPID/Web-Push — Browser-PWA verbleibt ohne Push, Push laeuft
  ausschliesslich ueber FCM/APNs in der nativen Hülle.
