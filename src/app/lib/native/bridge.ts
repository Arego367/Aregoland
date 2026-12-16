/**
 * Bruecke zum nativen Shell (Tauri-Android).
 *
 * Im Browser/PC-Tauri: kein Effekt — die Helfer geben null zurueck und Listener
 * laufen ins Leere. Im nativen Tauri-Android-Shell laufen die Aufrufe über das
 * Tauri-Plugin (`plugin:aregolandnative|*`); native Events kommen über den
 * Plugin→window-Spiegel (bridgeTauriNativeEvents) als CustomEvents
 * ("aregolandnative:*") am window an.
 */

import { registerPushToken } from '@/app/lib/signal/push-wakeup';
import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey } from '@/app/auth/signing-key';
import { isDeviceLockedSignError, retryAfterUnlock } from '@/app/auth/sign-unlock';
import { isTauri } from '@/app/lib/tauri-bridge';
import { isPlaygroundHost } from '@/app/lib/playground-host';
import { createColdStartFlushGate } from '@/app/lib/native/cold-start-flush-gate';
import { NATIVE_NETWORK_TYPE_EVENT, setNativeNetworkType } from '@/app/lib/network-type';

export interface ShellInfo {
  /** 3375ab: `ios` = the Apple app on iPhone/iPad (native/ios). The Mac app
   *  answers `null` like the PC shell. */
  platform: 'android' | 'ios';
  applicationId: string;
  versionName: string;
  versionCode: number;
  /** 6480: the commit the shell was built from (the Apple shell; "" without a
   *  stamp). The Tauri test app answers its own command `shell_commit` instead. */
  buildCommit?: string;
  /** Aufgabe 658b: Handy-Modell (Hersteller + Modell) für die Diagnose. Rein
   *  technisch, nicht identifizierend. Fehlt bei älteren Hüllen ohne das Feld. */
  deviceModel?: string;
  fcmAvailable: boolean;
  /**
   * 3375ab: the wake-up channel when it is not FCM — the iPhone app registers
   * its APNs device token as `apns` (TestFlight/store) or `apns-dev` (a build
   * signed on the Mac), whichever host its entitlement names. Missing = FCM.
   */
  pushProvider?: 'apns' | 'apns-dev';
  /** 3375cm: the iPhone's PushKit token for calls ("" until PushKit gave one). */
  voipToken?: string;
  /** 3630k: the iPhone's network type as the system knows it (`wifi`, `cellular`,
   *  `ethernet`, `none`, "" = not yet known); a change comes as `networkTypeChanged`. */
  networkType?: string;
  /** Aufgabe 1074b: native Hardware-Keystore-API verfügbar (Android-Shell). */
  hardwareKeystore?: boolean;
  /**
   * 2952mh/2952mm: the shell keeps a Keystore namespace of its own per world
   * (the Kotlin shell and the Tauri app prefix every alias of the test world) —
   * so the test world's page may use the Keystore without ever reaching the
   * real account's key.
   */
  keystoreWorldScoped?: boolean;
  /**
   * Aufgabe 1261d: Native-Sicherheits-Stack-Status. Werte werden direkt
   * von der nativen Hülle gemeldet — die App läuft nur, wenn die App-
   * Hülle die Root-Detection passiert hat (sonst wäre WebView gar nicht
   * geladen). Cert-Pinning ist via NetworkSecurityConfig hartverdrahtet.
   */
  rootDetected?: boolean;
  certPinning?: boolean;
  playIntegrityAvailable?: boolean;
  /**
   * 4193u: the phone app can restart itself (`restart_app`) — so the row
   * „Neue Version bereit" offers „Jetzt neu starten" there. Missing = an older
   * phone app: the row asks to close and reopen the app instead.
   */
  selfRestart?: boolean;
  /**
   * 5059: the phone app captures the screen itself for calls (MediaProjection,
   * `screen_capture_start`) — the WebView has no `getDisplayMedia`. Missing =
   * a shell without it: the call screens hide the button (screen-capture.ts).
   */
  screenCapture?: boolean;
}

export type HardwareSecurityLevel = 'STRONGBOX' | 'TEE' | 'SOFTWARE' | 'UNKNOWN';

export interface NativeHardwareKeyResult {
  publicKeyJwk: JsonWebKey;
  /**
   * Volle X.509-Attestation-Kette (Leaf → … → Google-Root), jedes Zertifikat als
   * base64url-DER. Der Server verifiziert sie gegen den Google-Root (589e). Null,
   * wenn der Hersteller keine Attestation liefert.
   */
  attestationChain: string[] | null;
  securityLevel: HardwareSecurityLevel;
  /**
   * Generated with `setUnlockedDeviceRequired(true)` (Android 9+)? Missing when
   * the shell predates the field — the key then makes no claim about it.
   */
  unlockedDeviceRequired?: boolean;
}

// ── Tauri-IPC-Brücke (Aufgabe 497n) ──────────────────────────────────────────
//
// Die native Android-Hülle ist Tauri (Deckblatt 497; die alte Kotlin-Eigenbau-
// WebView ist mit 508p komplett entfernt). Die nativen Funktionen leben in einem
// eigenen Tauri-Plugin (`plugin:aregolandnative|*`, Rust+Kotlin). Zwei Laufzeit-
// Welten teilen sich denselben live geladenen Web-Code:
//
//   • Tauri-Android          → Tauri-Plugin (dieser Pfad)
//   • Browser/PWA + PC-Tauri → kein Android-Shell (getShellInfo() == null)
//
// Tauri-`invoke` ist asynchron; die bestehende `getShellInfo()`-API ist synchron
// und hat viele synchrone Aufrufer (Identitäts-/Version-/Sicherheits-Logik). Damit
// die nicht alle async werden müssen, wird die ShellInfo EINMALIG beim App-Start
// über `initNativeBridge()` geholt und gecacht; `getShellInfo()` liest danach den
// Cache synchron. Nur das Android-Tauri-Plugin meldet `platform: 'android'` — PC-
// Tauri liefert das nicht, bleibt also KEIN Native-Shell.
//
// Sicher in jeder Welt: fehlt das Plugin (z.B. Tauri-Gerüst vor 497o), wirft
// `invoke` und wir fallen still auf den No-Op-Pfad zurück.

const TAURI_NATIVE_PLUGIN = 'aregolandnative';

let tauriShellInfo: ShellInfo | null = null;
let tauriInitDone = false;

/** True, sobald initNativeBridge() ein Android-Tauri-Shell erkannt hat. Exportiert
 *  für die Geschwister-Module der Brücke (z.B. photo-backup-bridge), damit auch
 *  sie auf den Tauri-Android-Plugin-Pfad bzw. den Browser-No-Op routen können. */
export function hasTauriAndroidShell(): boolean {
  return tauriShellInfo?.platform === 'android';
}

/** 3375ab: a phone shell of either kind (Android or the iPhone app). */
function hasPhoneShell(): boolean {
  return tauriShellInfo !== null;
}

export async function invokeNativePlugin<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  // Dynamischer Import — Vite bündelt das Tauri-Core-Modul in einen eigenen Chunk,
  // der im reinen Browser nie geladen wird (isTauri()-Schranke greift vorher).
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(`plugin:${TAURI_NATIVE_PLUGIN}|${command}`, args);
}

/**
 * Einmalig beim App-Start aufrufen (main.tsx, vor dem ersten Render). Holt im
 * Tauri-Android-Webview die ShellInfo über das native Plugin und cacht sie für
 * die synchronen `getShellInfo()`-Aufrufer.
 *
 * No-Op im reinen Browser/PWA (isTauri() == false) und in PC-Tauri (das Plugin
 * meldet dort kein `platform: 'android'`). Wirft nie — ein fehlendes Plugin
 * (Tauri-Gerüst vor dem Brücken-Plugin) lässt das Shell schlicht „nicht nativ".
 */
export async function initNativeBridge(): Promise<void> {
  if (tauriInitDone) return;
  tauriInitDone = true;
  if (!isTauri()) return;
  try {
    const info = await invokeNativePlugin<ShellInfo | null>('shell_info');
    if (info && (info.platform === 'android' || info.platform === 'ios')) tauriShellInfo = info;
    if (typeof info?.networkType === 'string') setNativeNetworkType(info.networkType);
  } catch {
    // Plugin (noch) nicht vorhanden oder PC-Tauri ohne Mobil-Plugin → kein Shell.
  }
  // Nach erkanntem Android-Shell die nativen Plugin-Events auf die window-Events
  // spiegeln (Aufgabe 497p), damit die bestehenden JS-Hörer unverändert greifen.
  await bridgeTauriNativeEvents();
}

// ── Tauri-Plugin-Events → window-CustomEvents (Aufgabe 497p) ──────────────────
//
// Das native Plugin feuert Ereignisse über Tauris Plugin-Event-Kanal (Kotlin
// `trigger(name, data)`); JS hört sie über `addPluginListener`. Die gesamte
// bestehende App hört aber auf `window`-CustomEvents `aregolandnative:*` (alte
// Kotlin-Hülle injizierte die per WebView-`dispatchEvent`). Damit sich an den
// Hörern (use-p2p-handlers, device-sync, setupNativePushRegistration unten)
// nichts ändert, spiegeln wir die Plugin-Events 1:1 auf dieselben window-Events:
//
//   Plugin `fcmTokenChanged` {token}  → window `aregolandnative:fcm-token-changed`
//   Plugin `pushWakeup`     {_t,room} → window `aregolandnative:push-wakeup`
//   Plugin `photoBackupBatch` {family,items} → window `aregolandnative:photo-backup-batch`
//   Plugin `photoBackupPermissionResult` {granted} → window `…photo-backup-permission-result`
//   Plugin `sharedFilesChanged` {} → window `aregolandnative:shared-files-changed` (4317)
//
// Einmalig beim Start; nur auf Tauri-Android. Fehlt die Event-Unterstützung
// (älteres Gerüst-Plugin ohne FCM), bleibt es still ein No-Op.

/**
 * Einen Schritt des nativen Brücken-Aufbaus in die Push-Sonde schreiben.
 *
 * INHALTSFREI: nur der Name des Schritts und ob er geklappt hat — keine Kennung,
 * kein Inhalt. Über ein window-Event statt Direkt-Import, weil `diagnostics`
 * hierher importiert (Modul-Zyklus).
 *
 * Damit diese Zeilen ankommen, MUSS `initDiagnosticsProbes()` VOR
 * `initNativeBridge()` laufen (siehe main-app.tsx) — sonst feuern sie, bevor ihr
 * Mithörer steht, und die Sonde bleibt genau dort leer, wo sie beweisen soll, ob
 * die Brücke zustande kam.
 */
function noteBridgeStep(step: string, ok: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('aregoland-native-bridge', { detail: { event: step, ok } }));
  } catch {
    /* Diagnose ist Beiwerk — nie den Brücken-Aufbau gefährden. */
  }
}

let tauriEventsBridged = false;

async function bridgeTauriNativeEvents(): Promise<void> {
  // 3375ab: the iPhone app as well — its shell answers register_listener and
  // sends `fcmTokenChanged` (the APNs token); the other events never come there.
  if (tauriEventsBridged || !hasPhoneShell()) return;
  tauriEventsBridged = true;
  try {
    const { addPluginListener } = await import('@tauri-apps/api/core');
    const relay = (winEvent: string) => (payload: unknown) => {
      window.dispatchEvent(new CustomEvent(winEvent, { detail: payload ?? {} }));
    };
    // Jeden Hörer EINZELN anmelden und Fehler einzeln auffangen (873aa): vorher
    // hingen alle an einem gemeinsamen try — schlug der erste fehl, wurden die
    // folgenden (u.a. `pushWakeup`!) nie angemeldet, und zwar lautlos. Genau das
    // wäre von außen als „Weckruf kommt nie an" erschienen, ohne jede Spur.
    // Zusätzlich wird jede Anmeldung in die Push-Sonde geschrieben (nur Name +
    // ok/Fehler, kein Inhalt) — window-Event statt Import (Zyklus bridge↔diagnostics).
    const bridgeOne = async (pluginEvent: string, winEvent: string) => {
      try {
        await addPluginListener(TAURI_NATIVE_PLUGIN, pluginEvent, relay(winEvent));
        noteBridgeStep(pluginEvent, true);
      } catch {
        noteBridgeStep(pluginEvent, false);
      }
    };
    await bridgeOne('fcmTokenChanged', 'aregolandnative:fcm-token-changed');
    // 3375cn: the iPhone's PushKit token for calls.
    await bridgeOne('voipTokenChanged', 'aregolandnative:voip-token-changed');
    await bridgeOne('pushWakeup', 'aregolandnative:push-wakeup');
    // 3630k: the iPhone's network type changed (NetworkPath.swift).
    await bridgeOne('networkTypeChanged', NATIVE_NETWORK_TYPE_EVENT);
    // 448bv: „Handy entsperrt" — die JS-Hörer (Leitung wecken + Pending flushen,
    // Inbox neu verbinden) warteten seit dem Tauri-Umzug auf einen Sender, den es
    // nicht gab. Die Hülle feuert es jetzt aus einem ACTION_USER_PRESENT-Empfänger.
    await bridgeOne('userUnlocked', 'aregolandnative:user-unlocked');
    // Tap auf eine Weck-Meldung: `detail.target` trägt das Sprung-Ziel (JSON,
    // rein lokal gebildet). Nimmt die Inbox in notification-target.ts an.
    await bridgeOne('notificationClicked', 'aregolandnative:notification-clicked');
    // Foto-Sicherung (Aufgabe 497ap): neue Aufnahmen + Permission-Ergebnis auf
    // dieselben window-Events spiegeln, die photo-backup-bridge schon hört.
    await bridgeOne('photoBackupBatch', 'aregolandnative:photo-backup-batch');
    await bridgeOne('photoBackupPermissionResult', 'aregolandnative:photo-backup-permission-result');
    // 4317: something arrived in (or left) the share inbox — „Teilen" → „Aregoland".
    await bridgeOne('sharedFilesChanged', 'aregolandnative:shared-files-changed');
    // 4470: the call's sound route changed (a headset came or went).
    await bridgeOne('callAudioRoutes', NATIVE_CALL_AUDIO_EVENT);
    // 5059b: the Android app went into (or out of) its picture-in-picture window.
    await bridgeOne('pictureInPictureChanged', NATIVE_PIP_EVENT);
    // Anruf (Aufgabe 497s): native Anruf-Ereignisse auf dieselben window-Events
    // spiegeln, die use-p2p-handlers (call-incoming) und App.tsx (call-accepted/
    // -rejected) bereits hören. Gepufferte Kaltstart-Events holt das Frontend per
    // flushNativeColdStartCalls() nach, sobald seine Hörer stehen.
    await bridgeOne('callIncoming', 'aregolandnative:call-incoming');
    await bridgeOne('callAccepted', 'aregolandnative:call-accepted');
    await bridgeOne('callRejected', 'aregolandnative:call-rejected');
    // 558m: persistenter nativer Anruf-Mitschnitt (Sperrbildschirm/geschlossen,
    // überlebt eine tote WebView). Die Hülle reicht ihn bei jedem drainPendingCallEvents
    // durch; call-diagnostics sortiert die Zeilen nach Zeitstempel in die Diagnose ein.
    await bridgeOne('callNativeDiag', 'aregolandnative:call-native-diag');
  } catch {
    // `@tauri-apps/api/core` gar nicht ladbar → keine Brücke, kein Fehler.
    // (Einzelne fehlschlagende Hörer fängt jetzt bridgeOne ab, nicht mehr dieses
    // äußere try — sonst riss der erste Fehler alle folgenden mit.)
    noteBridgeStep('alle', false);
  }
}

/**
 * Holt den FCM-Token über das Tauri-Plugin (Aufgabe 497p). invoke ist async.
 * Liefert null, wenn (noch) kein Token da ist oder das Plugin fehlt.
 */
async function getTauriFcmToken(): Promise<string | null> {
  try {
    const t = await invokeNativePlugin<string>('get_fcm_token');
    return t && t.length > 0 ? t : null;
  } catch {
    return null;
  }
}

/**
 * The install's wake key (3407): registered with the token, the server seals
 * the kind of each wake-up under it, so Google never reads `family`/`guardian`.
 * Null in a shell from before 3407 — it then registers without one and keeps
 * the legacy wake-up.
 */
export async function getTauriPushWakeKey(): Promise<string | null> {
  try {
    const k = await invokeNativePlugin<string>('get_push_wake_key');
    return k && k.length > 0 ? k : null;
  } catch {
    return null;
  }
}

export function getShellInfo(): ShellInfo | null {
  // Tauri-Android und die iPhone-App (3375ab): gecachte ShellInfo aus
  // initNativeBridge() (synchron). Sonst (Browser/PWA/PC-Tauri/Mac) keine.
  // Wer Android-Eigenes braucht, fragt `platform === 'android'`.
  return tauriShellInfo;
}

export function isNativeShell(): boolean {
  return getShellInfo() !== null;
}

/**
 * Registriert den FCM-Token des nativen Shells beim Signaling-Server
 * (ECDSA-signiert mit der Identitaet aus dem WebView). Hoert auf
 * 'aregolandnative:fcm-token-changed' fuer Token-Rotation.
 *
 * Gibt eine Cleanup-Funktion zurueck (Listener abmelden).
 * No-Op im Browser oder wenn FCM in der nativen Hülle nicht konfiguriert ist.
 */
export function setupNativePushRegistration(identity: UserIdentity): () => void {
  const info = getShellInfo();

  // Ohne Weck-Kanal in dieser Hülle gibt es keinen Token zu registrieren — No-Op.
  // 3375ab: die iPhone-App weckt über APNs (`pushProvider`), nicht über FCM.
  if (!info || !(info.fcmAvailable || info.pushProvider)) return () => {};
  const provider = info.pushProvider ?? 'fcm';

  /**
   * One registrar per token: dedupes the same token (`lastRegistered`) and runs
   * one registration of it at a time (2943, G LOW 10: focus + visibility +
   * token event fire together). 3375cn: the iPhone has two — its APNs token for
   * the lines and its PushKit token for calls (`apns-voip`/`apns-voip-dev`,
   * no wake key: a call push carries no sealed kind).
   */
  const makeRegistrar = (regProvider: Parameters<typeof registerPushToken>[3], withWakeKey: boolean) => {
    let lastRegistered: string | null = null;
    let inFlightKey: string | null = null;
    const registerFresh = async (token: string): Promise<void> => {
      if (!token) return;
      if (token === lastRegistered) return;
      const key = token;
      if (inFlightKey === key) return;
      inFlightKey = key;
      try {
        const wakeKey = withWakeKey ? await getTauriPushWakeKey() : null;
        await registerPushToken(identity.deviceId, getSigningKey(identity), token, regProvider, identity.publicKeyJwk, wakeKey);
        lastRegistered = token;
        console.info('[native-bridge] push token registered');
        // 564b: Push-Diagnose-Sonde mithören lassen (window-Event statt Direkt-Import,
        // sonst Modul-Zyklus bridge↔diagnostics). Inhaltsfrei — nur „registriert/Fehler".
        try { window.dispatchEvent(new CustomEvent('aregoland-push-register', { detail: { ok: true } })); } catch { /* egal */ }
      } catch (err) {
        console.warn('[native-bridge] push register failed', err);
        // 5102e: a push wake on a locked phone cannot sign (3712) — every first
        // registration after such a wake failed (diagnose #269/#272/#273,
        // 18.11.) and read like a network fault. Said as such, and tried again
        // at the unlock (the lock-screen call overlay shows the app without a
        // visibility change, so the recheck below may not come for long).
        const locked = isDeviceLockedSignError(err);
        if (locked) retryAfterUnlock(`push-register:${regProvider}`, () => registerFresh(token));
        try { window.dispatchEvent(new CustomEvent('aregoland-push-register', { detail: { ok: false, why: locked ? 'device_locked' : 'other' } })); } catch { /* egal */ }
      } finally {
        if (inFlightKey === key) inFlightKey = null;
      }
    };
    return registerFresh;
  };
  const registerIfFresh = makeRegistrar(provider, true);
  const voipProvider = info.pushProvider === 'apns' ? 'apns-voip' : info.pushProvider === 'apns-dev' ? 'apns-voip-dev' : null;
  const registerVoipIfFresh = voipProvider ? makeRegistrar(voipProvider, false) : null;

  // Selbst-Heilung (Aufgabe 424): registerIfFresh greift NICHT, wenn beim ersten
  // Aufruf noch kein Token gecacht ist — `getFcmToken()` liefert dann "" und stößt
  // nur einen async Token-Refresh an, dessen einmaliges `fcm-token-changed`-Event
  // verpasst/fehlschlagen kann (Netz, Token noch nicht bereit). Ergebnis war: kein
  // Gerät registriert je seinen Wake-Token → der Anruf-Push an eine geschlossene
  // App hat keine Adresse. Darum bei jeder Rückkehr in den Vordergrund den (dann
  // gecachten) Token erneut abfragen und registrieren — dedupliziert über
  // lastRegistered, also ein No-Op, sobald der Token einmal sitzt.
  const recheck = () => {
    // Der Token kommt nur über die Hülle (async, 497p) — FCM auf Android, der
    // APNs-Token auf dem iPhone (3375ab, gleicher Befehl). Browser/PC-Tauri haben
    // keinen Wake-Token (dort ist die Funktion oben schon ausgestiegen).
    if (hasPhoneShell()) {
      void getTauriFcmToken().then((t) => { if (t) void registerIfFresh(t); });
    }
    // 3375cn: the iPhone's PushKit token stands in a fresh shell_info.
    if (registerVoipIfFresh) {
      void invokeNativePlugin<ShellInfo | null>('shell_info')
        .then((fresh) => { if (fresh?.voipToken) void registerVoipIfFresh(fresh.voipToken); })
        .catch(() => {});
    }
  };

  recheck();

  const onTokenChanged = (e: Event) => {
    const detail = (e as CustomEvent<{ token?: string }>).detail;
    if (detail?.token) void registerIfFresh(detail.token);
  };
  const onVoipTokenChanged = (e: Event) => {
    const detail = (e as CustomEvent<{ token?: string }>).detail;
    if (detail?.token && registerVoipIfFresh) void registerVoipIfFresh(detail.token);
  };
  const onVisible = () => { if (document.visibilityState === 'visible') recheck(); };
  window.addEventListener('aregolandnative:fcm-token-changed', onTokenChanged);
  window.addEventListener('aregolandnative:voip-token-changed', onVoipTokenChanged);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', recheck);

  return () => {
    window.removeEventListener('aregolandnative:fcm-token-changed', onTokenChanged);
    window.removeEventListener('aregolandnative:voip-token-changed', onVoipTokenChanged);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', recheck);
  };
}

// ── Standard-Klingelton im Vordergrund (Aufgabe 440f) ────────────────────────

/**
 * Startet den ECHTEN Standard-Klingelton des Geräts (geloopt) über die native
 * Hülle — derselbe Ton wie die System-Anruf-Benachrichtigung im Hintergrund.
 * Gibt false zurück, wenn keine native Hülle vorhanden ist (Browser/Desktop) —
 * dann fällt der Aufrufer auf den synthetisierten Ton zurück.
 */
export function nativeStartRingtone(): boolean {
  // Tauri-Android: das native Plugin spielt den Geräte-Klingelton (497s). invoke
  // ist async; wir feuern fire-and-forget und melden „nativ verfügbar" (true),
  // damit call-tone.ts NICHT zusätzlich den synthetisierten Ton startet.
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('start_ringtone').catch(() => {});
    return true;
  }
  return false;
}

/** Stoppt den nativen Standard-Klingelton. No-Op im Browser. */
export function nativeStopRingtone(): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('stop_ringtone').catch(() => {});
}

/**
 * Meldet den lokal aufgelösten Anrufer-Namen an die native Hülle (Aufgabe 440y).
 * Das native Sperrbildschirm-Deckblatt und die System-Anruf-Benachrichtigung
 * zeigen damit, WER anruft, statt nur „Eingehender Anruf". Der Name kommt
 * ausschließlich aus den lokalen Kontakt-/Profil-Daten der WebView (gleiche
 * Quelle wie das In-App-Banner) — er steht NIE im Push und läuft nie über
 * Firebase. No-Op im Browser oder wenn die Hülle die Methode nicht kennt.
 */
export function nativeSetIncomingCallerName(name: string): void {
  if (!name) return;
  // 3375cn: the iPhone puts the name into its CallKit call.
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('set_incoming_caller_name', { name }).catch(() => {});
}

/**
 * 509f: Reicht den REIN LOKAL aufgelösten Anrufer-Namen an die bereits gepostete
 * „Verpasster Anruf"-Benachrichtigung nach (Gegenstück zu nativeSetIncomingCallerName,
 * aber für den verpassten Anruf). Steht NIE im Push/Firebase. Die Hülle aktualisiert
 * nur eine bereits sichtbare Verpasst-Benachrichtigung — war die App sichtbar, hat der
 * FCM-Dienst keine gepostet und das hier ist ein No-Op (dann reicht die In-App-Liste).
 * No-Op im Browser oder wenn die Hülle die Methode nicht kennt.
 */
export function nativeNotifyMissedCallCaller(name: string): void {
  if (!name) return;
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('notify_missed_call_caller', { name }).catch(() => {});
}

/**
 * 746 (B3): Reicht den REIN LOKAL aus dem P2P-Inhalt aufgelösten Absender (title)
 * + Vorschau (body) an die schon gepostete generische Weck-Benachrichtigung des
 * Typs `kind` nach — die Hülle ersetzt „Neue Nachricht" durch Absender + Vorschau.
 * Inhalt kommt ausschließlich aus den lokalen Daten der geweckten WebView; er
 * steht NIE im Push/Firebase. No-Op, wenn für den Typ keine Meldung steht, im
 * Browser oder wenn die Hülle die Methode nicht kennt.
 */
export function nativeEnrichWakeup(kind: string, title: string, body?: string, target?: string): void {
  if (!kind) return;
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('enrich_wakeup', {
    kind,
    title,
    body: body ?? null,
    // Beim Anreichern kennt die WebView den Chat — also kann der Tap dorthin
    // führen statt nur auf die Liste. Rein lokal aufgelöst, nie aus dem Push.
    target: target ?? null,
  }).catch(() => {});
}

/**
 * 3495c: Nimmt die grobe Weck-Meldung des Typs `kind` zurück („Neue Nachricht",
 * gepostet, bevor die WebView wusste, welcher Chat es ist) — der Inhalt ist da
 * und sie meldet sich nicht (stummer Chat, Ruhezeit, Schalter aus). Nicht für
 * ein Doppel: der Weckruf kann einer anderen Nachricht gelten, deren Inhalt
 * noch unterwegs ist. Die Hülle lässt eine schon angereicherte
 * Meldung stehen (sie gehört zu einer echten Nachricht) und postet eine eben
 * zurückgenommene wieder, wenn kurz danach doch etwas zu melden kommt. No-Op im
 * Browser; eine ältere Hülle kennt den Befehl nicht, das wird geschluckt (P18).
 */
export function nativeWithdrawWakeup(kind: string): void {
  if (!kind) return;
  // 5662: the iPhone app takes back every delivered notice of the kind — it
  // draws one per wake and never names them, so a withdraw for one muted chat
  // would also take the notices of other, real messages. There only kinds
  // whose withdraw means „nothing of this kind is open" (IOS_WITHDRAW_KINDS).
  if (!hasTauriAndroidShell() && !(hasPhoneShell() && IOS_WITHDRAW_KINDS.has(kind))) return;
  void invokeNativePlugin<void>('withdraw_wakeup', { kind }).catch(() => {});
}

/** 5662: the kinds the iPhone app takes back — `nest`: withdrawn only when no Nest has an un-hidden reason. */
const IOS_WITHDRAW_KINDS: ReadonlySet<string> = new Set(['nest']);

/**
 * 3495bs: Eine Zeile ins Geräte-Log der Android-Hülle (logcat, Tag
 * `AregoPage`) — für Geräte-Prüfungen per adb. Nur inhaltsfreie Zeilen (die
 * der Push-Sonde). Der Produktions-Build wirft `console.*` weg, darum ein
 * Befehl. No-Op im Browser; eine ältere Hülle kennt ihn nicht (P18).
 */
/**
 * 6145at: a small in-page trace of a background wake, read by the Android
 * shell with evaluateJavascript a few seconds after it injected the wake
 * (logcat `push:thaw page-trace …`). The page's own device log goes through
 * the plugin bridge — which is exactly what is in question while the app is
 * hidden — so this ring is read from outside instead. Content-free: event
 * names, kinds and milliseconds only.
 */
export function wakeTrace(ev: string): void {
  const w = window as unknown as { __aregoWakeTrace?: string[] };
  const ring = (w.__aregoWakeTrace ??= []);
  ring.push(`${Date.now() % 1_000_000} ${ev}`.slice(0, 120));
  if (ring.length > 50) ring.splice(0, ring.length - 50);
}

/**
 * 6145at: on a wake while hidden, does the bridge answer (plugin round trip)
 * and does the network answer (a fetch of the page's own icon)? Each result
 * lands in [wakeTrace] with its time.
 */
export function probeWakePaths(): void {
  const t0 = Date.now();
  if (hasPhoneShell()) {
    void invokeNativePlugin<void>('log_line', { line: 'wake ipc probe' })
      .then(() => wakeTrace(`ipc-ok ${Date.now() - t0}ms`), () => wakeTrace(`ipc-fail ${Date.now() - t0}ms`));
  }
  void fetch('/favicon.ico', { cache: 'no-store' })
    .then((r) => wakeTrace(`net-${r.status} ${Date.now() - t0}ms`), () => wakeTrace(`net-fail ${Date.now() - t0}ms`));
}

export function nativeDeviceLog(line: string): void {
  // 4892ac: the iPhone app too — it prints the line on its console (`AregoPage …`),
  // which `apple-testworld bgwake` reads; an older iPhone shell answers „unknown"
  // and the catch below swallows it.
  if (!line || !hasPhoneShell()) return;
  void invokeNativePlugin<void>('log_line', { line: line.slice(0, 300) }).catch(() => {});
}

/**
 * 3495j: Auf einem anderen eigenen Gerät gelesen — die Nachrichten-Meldung, die
 * in diesen Chat führt (`target`, wie an {@link nativeEnrichWakeup} gegeben),
 * geht. Ohne Ziel gehen alle Nachrichten-Meldungen: hier ist nichts mehr
 * ungelesen. No-Op im Browser; eine ältere Hülle kennt den Befehl nicht, das
 * wird geschluckt (P18).
 */
/**
 * 3495cd: the keys of the muted chats (pair rooms, group ids) into the shell —
 * its push service posts nothing for a wake-up that names only muted chats
 * (`MutedWakeLogic.kt`, iPhone `NotifShared.isMutedOnly`). `mutedJson` is
 * `{"keys":[…]}`. An older shell does not know the command and ignores it.
 */
export function nativeSetMutedChats(mutedJson: string): void {
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('set_muted_chats', { mutedJson }).catch(() => {});
}

export function nativeClearReadWakeup(target?: string): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('clear_read_wakeup', target ? { target } : {}).catch(() => {});
}

/**
 * 4998: the call diagnostics switch (Hilfe → Diagnose) to the Android shell.
 * Its own call recorder (CallDiagStore) writes only while it is on and empties
 * itself when it goes off. Only Android has that recorder. No-op elsewhere.
 */
export function nativeSetCallDiag(on: boolean): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('set_call_diag', { on }).catch(() => {});
}

/**
 * Meldet die aktiven Ruhezeit-Fenster an die native Hülle (Aufgabe 446f).
 * Die Hülle speichert sie und der FCM-Dienst unterdrückt die Nachrichten-
 * Benachrichtigung am gesperrten Gerät, solange ein Fenster läuft. Inhaltsfrei
 * — nur Zeitfenster + Wochentage, keine Kontakte. No-Op im Browser.
 */
export function nativeSetQuietHours(windowsJson: string): void {
  // Tauri-Android: über das native Plugin spiegeln (fire-and-forget — der
  // FCM-Dienst liest die gespiegelten Werte erst beim nächsten Wecksignal).
  // 3375ac: the iPhone app as well — its notification extension decides by it.
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('set_quiet_hours', { windowsJson }).catch(() => {});
}

/**
 * 448aj: Master-Schalter der Benachrichtigungen (push/messages/calls/sounds) in
 * die Hülle spiegeln. Der FCM-Dienst liest sie, bevor er am gesperrten Gerät
 * eine Anruf-/Nachrichten-Benachrichtigung zeigt. No-Op im Browser.
 */
export function nativeSetNotifPrefs(prefsJson: string): void {
  // 3375ac: the iPhone app as well — its notification extension decides by it.
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('set_notif_prefs', { prefsJson }).catch(() => {});
}

/**
 * 2958: Notification texts of the current language (JSON object keyed by the
 * shell's string resource names, see notif-text-table.ts) into the shell. The
 * FCM service and the call notifiers use them while the app is closed and fall
 * back to their German resources. No-op in the browser; an older shell without
 * the command rejects, which is swallowed.
 */
export function nativeSetNotifTexts(textsJson: string): void {
  // 3375ac: the iPhone app as well — its notification extension decides by it.
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('set_notif_texts', { textsJson }).catch(() => {});
}

/**
 * 550q (Variante B): Spiegelt die erlaubten Anruf-Pair-Rooms (Kontakte-only-Gate)
 * in die Hülle. Der FCM-Dienst prüft sie, bevor er am gesperrten Gerät klingelt —
 * ein Nicht-Kontakt wird still abgewiesen. Inhaltsfrei: nur opake Raum-IDs +
 * ein „Fremde erlauben"-Flag, keine Kontaktliste/Namen. No-Op im Browser.
 */
export function nativeSetCallContacts(contactsJson: string): void {
  // 3375cn: the iPhone's CallKit gate decides by the same rooms.
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('set_call_contacts', { contactsJson }).catch(() => {});
}

/**
 * Spiegelt den Erinnerungs-Plan (Kennung, Titel, Zeitpunkt) aus dem lokalen
 * Speicher in die Hülle. Dort stellt sie daraus ihre EIGENEN Wecker — die
 * Erinnerung kommt dann ohne Netz, auch im Flugmodus, auch bei ganz
 * geschlossener App. Und sie kann den fälligen Termin beim Namen nennen, weil
 * der Titel lokal vorliegt.
 *
 * Der Titel bleibt auf dem Gerät (app-privat, wie der Speicher selbst); an den
 * Server geht nie einer. No-Op im Browser — dort macht das der Service Worker.
 *
 * @returns true, wenn die Hülle bestätigt, dass sie die Wecker selbst stellt.
 *   Eine ältere Hülle (Web-Bundle neuer als die Hülle) antwortet ohne diese
 *   Zusage → false; dann bleibt der Server-Weg ihr Sicherheitsnetz.
 */
export async function nativeSetReminders(remindersJson: string): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  // 4307bd: the same plan again (a plain return to the front re-plans) is not
  // written again — the shell holds it already, and its answer stands.
  if (lastReminders && lastReminders.json === remindersJson) return lastReminders.local;
  try {
    const res = await invokeNativePlugin<{ local?: boolean } | null>('set_reminders', { remindersJson });
    const local = res?.local === true;
    lastReminders = { json: remindersJson, local };
    return local;
  } catch {
    lastReminders = null;
    return false;
  }
}

/**
 * 4307bd: what the shell last confirmed, per kind (reminders, day widget,
 * passkey copy). Measured in 4307ba: every return to the front wrote all
 * three again, unchanged. Held only in this page's memory: a new page (or a
 * new process) writes once, and a failed write is tried again next time.
 */
let lastReminders: { json: string; local: boolean } | null = null;
let lastDayWidgetJson: string | null = null;
let lastPasskeys: { key: string; result: AutofillStoreResult } | null = null;

/** Tests only: forget what the shell last confirmed. */
export function resetNativeWriteMemo(): void {
  lastReminders = null;
  lastDayWidgetJson = null;
  lastPasskeys = null;
}

/**
 * 650a: Anruf-Bereitschaft der Plattform-Berechtigungen der nativen Android-Hülle.
 *  - `fullScreenIntent`: darf der Anruf-Full-Screen über dem Sperrbildschirm feuern
 *    (Android-14-Sonderberechtigung „Vollbild-Benachrichtigungen"). Fehlt sie,
 *    degradiert Android den klingelnden Anruf zu einer stummen Kopfzeilen-Meldung
 *    und der Sperrbildschirm geht GAR NICHT an — genau der Rest-Bug am gesperrten Gerät.
 *  - `postNotifications`: sind Benachrichtigungen überhaupt erlaubt (Android 13+).
 * Gibt `null` außerhalb der nativen Hülle (Browser/PWA/PC-Tauri) — dort gibt es
 * keinen nativen Sperrbildschirm-Anruf und die Anruf-Einstellung blendet den
 * Hinweis aus.
 */
export interface CallReadiness {
  fullScreenIntent: boolean;
  postNotifications: boolean;
}

export async function nativeCallReadiness(): Promise<CallReadiness | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    return await invokeNativePlugin<CallReadiness>('call_readiness');
  } catch {
    return null;
  }
}

/**
 * 650a: Öffnet die Android-14-Sonderseite „Vollbild-Benachrichtigungen" (bzw. vor
 * Android 14 die App-Detail-Einstellungen), damit der Nutzer die klingelnde
 * Anruf-Vollansicht über dem Sperrbildschirm erlauben kann. No-Op im Browser.
 */
export function nativeOpenFullScreenIntentSettings(): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('open_full_screen_intent_settings').catch(() => {});
}

/**
 * 956: Ist die App vom Akku-Sparen ausgenommen?
 *
 * WARUM das zählt: Eine Nachricht liegt IMMER beim Absender und fließt nur P2P.
 * Legt Android die App schlafen, geht sie nicht raus — das ist die Wurzel von
 * „Meldung da, Nachricht nicht" (Deckblatt 956). Wer die App vom Akku-Sparen
 * ausnimmt, wird seltener und weniger hart eingefroren; bei Samsung fällt das
 * besonders ins Gewicht.
 *
 * `null` außerhalb der nativen Hülle — Browser und PC kennen kein Akku-Sparen,
 * dort blendet die Einstellungs-Seite den Hinweis aus.
 */
export async function nativeBatteryUnrestricted(): Promise<boolean | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    const r = await invokeNativePlugin<{ unrestricted?: boolean }>('battery_unrestricted');
    return r?.unrestricted !== false;
  } catch {
    // Kommt die Auskunft nicht, keinen Hinweis zeigen: Er würde zu einem Dialog
    // führen, über den wir nichts wissen.
    return null;
  }
}

/**
 * 956: Fragt den Nutzer, ob die App vom Akku-Sparen ausgenommen werden darf —
 * System-Dialog für genau diese App, ein Tipp auf „Zulassen" genügt. Findet die
 * Hülle den Dialog nicht (Hersteller-Build), führt sie ihn stattdessen auf die
 * System-Liste bzw. die App-Detail-Seite. No-Op im Browser/auf dem PC.
 */
export function nativeRequestBatteryUnrestricted(): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('request_battery_unrestricted').catch(() => {});
}

/**
 * 3412: the system's notification permission, asked by the phone shell —
 * POST_NOTIFICATIONS on Android, UNUserNotificationCenter on the iPhone; their
 * WebViews give the page no web Notification API to ask through. The shell
 * shows the dialog only while nothing was answered; a yes or no stands.
 * Resolves granted yes/no; null outside a phone shell or in a shell from
 * before 3412, which lacks the command.
 */
export async function nativeRequestNotificationPermission(): Promise<boolean | null> {
  if (!hasPhoneShell()) return null;
  try {
    return (await invokeNativePlugin<boolean>('request_notification_permission')) === true;
  } catch {
    return null;
  }
}

/**
 * 3547: the phone shell's notification permission, only looked at — `granted`,
 * `default` (never asked: the system dialog can still come) or `denied`
 * (refused or switched off in the phone's settings: only those help). Null
 * outside a phone shell or in a shell from before 3547, which lacks the command.
 */
export type ShellNotifPermission = 'granted' | 'default' | 'denied';

export async function nativeNotificationPermissionState(): Promise<ShellNotifPermission | null> {
  if (!hasPhoneShell()) return null;
  try {
    const r = await invokeNativePlugin<{ state?: string } | null>('notification_permission_state');
    return r?.state === 'granted' || r?.state === 'default' || r?.state === 'denied' ? r.state : null;
  } catch {
    return null;
  }
}

/** 3547: this app's notification page in the phone's settings. No-op outside a phone shell. */
export function nativeOpenNotificationSettings(): void {
  if (!hasPhoneShell()) return;
  void invokeNativePlugin<void>('open_notification_settings').catch(() => {});
}

// ── Anruf über dem Sperrbildschirm (Aufgabe 440am) ───────────────────────────

/**
 * Quelle eines laufenden Anrufs aus WebView-Sicht: der 1:1-Anruf (ChatScreen,
 * Default), der Haus-Gruppen-Anruf (SpacesScreen) und der Gruppen-Anruf
 * (App.tsx, 5019: `group`). Der native
 * Anruf-Vordergrunddienst ist EIN prozessweiter Dienst für beide — `notify_call_ended`
 * darf erst rausgehen, wenn KEINE Quelle mehr einen Anruf hält, sonst stöppelt
 * das Ende des einen Anrufs dem parallel laufenden anderen Mikrofon/Kamera ab
 * (Android entzieht sie ohne laufenden Dienst beim Minimieren).
 */
export type NativeCallSource = 'p2p' | 'space' | 'group';

/** Quellen mit aktuell laufendem Anruf (nur auf der nativen Hülle gepflegt). */
const activeNativeCallSources = new Set<NativeCallSource>();

/**
 * 5021: what the test mode reads after a group call — `shell: false` on a
 * device without a phone shell (no ongoing-call service there at all), else
 * whether `source` still holds the shell's service („Anruf läuft").
 */
export function nativeCallSourceHeld(source: NativeCallSource): { shell: boolean; held: boolean } {
  return { shell: hasPhoneShell(), held: activeNativeCallSources.has(source) };
}

/**
 * Meldet der nativen Hülle, dass der Anruf-Screen der WebView jetzt sichtbar ist.
 * Bei einem über dem Sperrbildschirm angenommenen Anruf entfernt die Hülle damit
 * ihre „Verbindung wird aufgebaut"-Abdeckung — Ton/Bild werden über dem
 * Sperrbildschirm sichtbar. No-Op im Browser/auf entsperrtem Gerät (die Hülle
 * prüft selbst, ob der Anruf über dem Sperrbildschirm lief).
 *
 * 669: `video` gibt den Anruf-Typ mit — bei Video-Anrufen deklariert der
 * Anruf-Vordergrunddienst dann zusätzlich den Kamera-FGS-Typ. Ohne ihn entzieht
 * Android der App beim Minimieren die Kamera und der Video-Anruf bricht ab.
 * Mehrfachaufruf ist gewollt idempotent (die native Seite wertet einen mic-only
 * laufenden Dienst auf, stuft aber nie herab).
 *
 * `source` registriert, WER den Anruf hält (1:1 vs. Haus-Anruf) — Gegenstück in
 * `nativeNotifyCallEnded`.
 */
export function nativeNotifyCallScreenVisible(video = false, source: NativeCallSource = 'p2p'): void {
  if (!hasPhoneShell()) return; // 3375cn: the iPhone too
  activeNativeCallSources.add(source);
  void invokeNativePlugin<void>('notify_call_screen_visible', { video }).catch(() => {});
}

/**
 * Meldet der nativen Hülle, dass der Anruf der angegebenen Quelle beendet ist.
 * Der native `notify_call_ended` (Vordergrunddienst stoppen + ggf. nach einem
 * Sperrbildschirm-Anruf wieder sperren) geht erst raus, wenn KEINE Quelle mehr
 * einen Anruf hält — läuft z.B. parallel zum beendeten Haus-Anruf noch ein
 * 1:1-Anruf, behält der den Dienst (und damit Mikrofon/Kamera im Hintergrund);
 * das Sperren nach einem Sperrbildschirm-Anruf verschiebt sich dann bis zum Ende
 * des letzten Anrufs. No-Op im Browser.
 */
/** 5406p: does a call of this page hold the shell's call state now (the test mode stays off it)? */
export function nativeCallSourcesActive(): boolean {
  return activeNativeCallSources.size > 0;
}

export function nativeNotifyCallEnded(source: NativeCallSource = 'p2p'): void {
  if (!hasPhoneShell()) return; // 3375cn: the iPhone ends its CallKit call
  activeNativeCallSources.delete(source);
  if (activeNativeCallSources.size > 0) return;
  void invokeNativePlugin<void>('notify_call_ended').catch(() => {});
}

/**
 * 509a: Räumt JEDE system-seitige „Eingehender Anruf"-Anzeige weg, solange die App
 * im VORDERGRUND ist — dann ist das In-App-Klingel-Banner der einzige sichtbare
 * Kanal (Aras' Vorgabe: „App offen → nur in der App"). Behebt das Doppel-Klingeln
 * (Banner + System-Benachrichtigung) und das Weiterklingeln nach dem Annehmen im
 * Banner. Deckt beide Welten ab:
 *  - native Tauri-Android-Hülle: die FCM-Anruf-Benachrichtigung über das Plugin
 *    wegräumen (native Seite lässt sie ÜBER DEM SPERRBILDSCHIRM stehen — 508
 *    bleibt unberührt),
 *  - Browser/PWA: die Service-Worker-Anruf-Benachrichtigung schließen.
 * Der Vordergrund-Check (document.visibilityState) liegt hier, damit ein im
 * Hintergrund klingelndes Gerät seine Benachrichtigung behält.
 *
 * 538q: Mit `roomId` beansprucht der sichtbare Client diesen Anruf-Raum kurzzeitig
 * auf der nativen Seite — ein knapp DANACH eintreffender call-Push (das WebRTC-Offer
 * kommt über P2P an und zeigt das Banner, BEVOR der langsamere FCM-Push ankommt)
 * wird dann gar nicht erst als doppelte native Benachrichtigung gepostet. Ohne
 * roomId (z.B. beim Annehmen/Ablehnen) nur wegräumen.
 */
export function suppressSystemIncomingCallUi(roomId?: string): void {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  // 3375cn: on the iPhone it ends CallKit's ring while the page rings itself.
  if (hasPhoneShell()) {
    void invokeNativePlugin<void>(
      'cancel_incoming_call_notification',
      roomId ? { room: roomId } : undefined,
    ).catch(() => {});
  }
  // Browser/PWA: eine vom Service Worker gepostete Anruf-Benachrichtigung schließen
  // (der SW-push-Pfad zeigt sie, wenn er die Seite kurz als „nicht sichtbar" sah).
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.ready
      .then((reg) => reg.getNotifications())
      .then((list) => {
        for (const n of list) {
          if ((n.data as { type?: string } | undefined)?.type === 'call') n.close();
        }
      })
      .catch(() => {});
  }
}

/**
 * Task 497s: on Tauri-Android, incoming call events that arise from a cold start
 * through tapping the call notification (callIncoming/callAccepted/callRejected)
 * are buffered natively until the frontend has registered its window listeners.
 * This function gives the shell the "I am ready" signal and flushes the buffered
 * events.
 *
 * Deferred by setTimeout(0) so it runs ONLY after every mount effect
 * (use-p2p-handlers for call-incoming, App.tsx for call-accepted/-rejected) has
 * attached its listeners — otherwise the flushed window events fired into
 * nothing. No-op outside Tauri-Android.
 *
 * 2037a — THE DOOR: every call makes the shell hand out its WHOLE buffer again
 * (call events, the native trace, held-back wake-ups and the target of a tapped
 * notification). That is wanted as long as it happens once per occasion — "the
 * frontend is newly there". It must never hang on the render clock, though: with
 * a flapping line an effect that re-ran on every render called in here every
 * second, and the shell's 120-second buffer went out every time (Support #129:
 * 123 calls in 13 minutes, 38 deliveries of the same tap). The lock therefore
 * sits HERE and not at the caller: it holds no matter who calls, and a later
 * caller cannot bypass it by accident. Rule and reasoning live in
 * `cold-start-flush-gate.ts`.
 */
const FLUSH_MIN_GAP_MS = 1500;
const coldStartFlushGate = createColdStartFlushGate(
  () => { void drainNativeColdStartCalls(); },
  FLUSH_MIN_GAP_MS,
);

export function flushNativeColdStartCalls(): void {
  if (!hasPhoneShell()) return; // 3375cn: the iPhone buffers its call events too
  // setTimeout(0) BEFORE the door: the very first occasion comes out of a mount
  // effect, and the sibling effects' listeners only stand after it.
  setTimeout(() => coldStartFlushGate.request(), 0);
}

/**
 * Kurz nachfassen, bis `arrived()` „ja" sagt — höchstens `NATIVE_SETTLE_STEPS`
 * mal im Abstand von `NATIVE_SETTLE_STEP_MS`.
 *
 * Ohne Prüfer (oder wenn nichts kommt) kostet das einen Makrotask bzw. die
 * wenigen Schritte und der Start läuft weiter. Bewusst nicht länger: Der
 * gewöhnliche Start — niemand hat etwas angetippt — darf davon nichts merken.
 */
const NATIVE_SETTLE_STEPS = 4;
const NATIVE_SETTLE_STEP_MS = 20;

async function settle(arrived?: () => boolean): Promise<void> {
  for (let i = 0; i < NATIVE_SETTLE_STEPS; i++) {
    await new Promise<void>((r) => setTimeout(r, i === 0 ? 0 : NATIVE_SETTLE_STEP_MS));
    try {
      if (!arrived || arrived()) return;
    } catch {
      return; // ein kaputter Prüfer darf den Start nicht aufhalten
    }
  }
}

/**
 * Dasselbe Abholen, aber ZUM ABWARTEN — für den Start VOR dem ersten Render
 * (main-app.tsx). Nur so kann die App ihren ersten Bildschirm schon richtig
 * wählen: Kommt die angetippte Meldung bzw. der angenommene Anruf erst nach dem
 * ersten Malen an, hat der Nutzer die Startseite bereits gesehen.
 *
 * Die Hülle LEERT ihren Puffer dabei nicht — der reguläre Abruf nach dem Mount
 * (flushNativeColdStartCalls) bekommt dieselben Ereignisse noch einmal und
 * verwirft das Doppel über die laufende Nummer. Hier geht also nichts verloren,
 * auch wenn zu diesem frühen Zeitpunkt noch kein Mithörer in `App` steht.
 *
 * Wirft nie und hängt nie. Zwei Deckel: `timeoutMs` greift, wenn die Hülle auf
 * den Befehl gar nicht antwortet; das Nachfassen danach ist mit
 * `NATIVE_SETTLE_STEPS` begrenzt (~60 ms). Kommt nichts, läuft der Start einfach
 * weiter — dann bleibt es beim bisherigen Verhalten (kurzes Aufblitzen der
 * Startseite, aber nichts ist kaputt).
 */
export function drainNativeColdStartCalls(
  arrived?: () => boolean,
  timeoutMs = 400,
): Promise<void> {
  if (!hasPhoneShell()) return Promise.resolve(); // 3375cn
  // Dieser Aufruf ist der Auslöser für den GANZEN nativen Mitschnitt: Erst er
  // lässt die Hülle `callNativeDiag` feuern, aus dem die angekommenen Pushes
  // in die Sonde wandern. Schlug er fehl, verschluckte das leere `catch` es
  // spurlos — und die Sonde blieb leer, ohne dass jemand den Grund sah. Das
  // Ergebnis steht jetzt in der Sonde (nur Name + ok/Fehler, kein Inhalt).
  const call = invokeNativePlugin<void>('drain_pending_call_events')
    .then(() => { noteBridgeStep('drain_pending_call_events', true); })
    .catch(() => { noteBridgeStep('drain_pending_call_events', false); })
    // Die Hülle schickt Puffer-Inhalt und Antwort auf getrennten Wegen zur
    // WebView; ein Makrotask Nachlauf gibt dem gefeuerten Ereignis die
    // Gelegenheit, noch VOR dem Render bei seinem Mithörer anzukommen.
    // Die Hülle schickt Puffer-Inhalt und Antwort auf GETRENNTEN Wegen zur
    // WebView (die Ereignisse über den UI-Thread, die Antwort über die
    // Befehls-Brücke) — auf die Reihenfolge ist kein Verlass. Darum nach der
    // Antwort kurz nachfassen, bis der Aufrufer sagt „ist da". Ohne `arrived`
    // (oder wenn nichts kommt, der Normalfall beim gewöhnlichen Start) reicht
    // ein Makrotask und der Start läuft weiter.
    .then(() => settle(arrived))
    // Nichts darf hier durchschlagen — am Aufrufer hängt der erste Render.
    .catch(() => {});
  return Promise.race([call, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}

/**
 * 2037a: tell the shell that the target of a notification tap HAS arrived.
 *
 * Until then the shell hands it out again on every "frontend is ready" — it
 * cannot know whether the WebView was still alive at the tap. Without this
 * acknowledgement the replaying only ended with the shell's TTL (two minutes),
 * and every fetch in that window delivered the same tap once more. The TTL
 * stays — but as the last net for the case that no frontend reports in at all,
 * not as the regular way out.
 *
 * `tid` is the running number of the tap; the shell only clears while it still
 * holds the same one — a NEWER tap that arrived meanwhile stays standing.
 *
 * Silent when the shell does not know the command (older build): then the TTL
 * applies as before, and the web side's de-dup catches the repeat exactly as it
 * did. No-op outside Tauri-Android.
 */
export function nativeAckNotificationTarget(tid: number): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('ack_notification_target', { tid }).catch(() => {});
}

/**
 * 3529: the device back found no level left — the app goes to the background
 * as Android's own back would. No-op outside an Android shell.
 */
export function nativeLeaveApp(): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('leave_app').catch(() => {});
}

// ── Anruf-Ton-Routing (Aufgabe 504o, 4470) ───────────────────────────────────

/** Where the call's sound plays (4470): headset, cable, earpiece, loudspeaker. */
export type CallAudioRouteId = 'bluetooth' | 'wired' | 'earpiece' | 'speaker';

/** One route that is there now; a Bluetooth headset carries its own name. */
export interface CallAudioRoute { id: CallAudioRouteId; name?: string }

/** The shell's whole view of the call's sound: what is there and what plays. */
export interface CallAudioRoutes {
  active: boolean;
  current: CallAudioRouteId | null;
  routes: CallAudioRoute[];
}

/**
 * 5059b: the window event the Android app's picture-in-picture change arrives
 * as (plugin `pictureInPictureChanged`, `{active}`) — while the screen is
 * shared and the person is in another app, the call shrinks into it.
 */
export const NATIVE_PIP_EVENT = 'aregolandnative:picture-in-picture';

/** The window event a route change during the call arrives as (plugin `callAudioRoutes`). */
export const NATIVE_CALL_AUDIO_EVENT = 'aregolandnative:call-audio-routes';

const ROUTE_IDS: readonly CallAudioRouteId[] = ['bluetooth', 'wired', 'earpiece', 'speaker'];

/** Reads the shell's answer; anything else (an older shell answers nothing) → null. */
export function readCallAudioRoutes(raw: unknown): CallAudioRoutes | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { active?: unknown; current?: unknown; routes?: unknown };
  if (typeof o.active !== 'boolean' || !Array.isArray(o.routes)) return null;
  const routes: CallAudioRoute[] = [];
  for (const r of o.routes) {
    const id = (r as { id?: unknown })?.id;
    if (typeof id !== 'string' || !ROUTE_IDS.includes(id as CallAudioRouteId)) continue;
    if (routes.some((x) => x.id === id)) continue;
    const name = (r as { name?: unknown }).name;
    routes.push(typeof name === 'string' && name.trim() ? { id: id as CallAudioRouteId, name: name.trim() } : { id: id as CallAudioRouteId });
  }
  const current = typeof o.current === 'string' && routes.some((r) => r.id === o.current) ? (o.current as CallAudioRouteId) : null;
  return { active: o.active, current, routes };
}

/**
 * Sets the call's sound route through the native Android shell. `active=true`
 * switches into the phone-call mode with `route` — none given keeps the pick
 * that stands, else the shell takes the best one there (Bluetooth before cable
 * before earpiece, never the loudspeaker by itself); `active=false` releases it
 * when the call ends. Answers what is there and what plays; null in the browser,
 * on the desktop, and from a shell older than 4470 (that one knows only
 * `speaker`, which goes along for it).
 *
 * The web platform has NO API to choose the route — the WebView routes as the
 * system likes. Hence natively (AudioManager, `CallAudioRouter.kt`).
 */
export async function nativeSetCallAudioMode(active: boolean, route: CallAudioRouteId | null = null): Promise<CallAudioRoutes | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    const raw = await invokeNativePlugin<unknown>('set_call_audio_mode', { active, speaker: route === 'speaker', route });
    return readCallAudioRoutes(raw);
  } catch {
    return null;
  }
}

// ── Hardware-Keystore (Aufgabe 1074b; Tauri-Android-Pfad 497o) ────────────────
//
// Zwei Laufzeit-Welten, gleicher Web-Code (siehe Tauri-IPC-Block oben):
//   • Tauri-Android          → Tauri-Plugin (`plugin:aregolandnative|*_hardware_key`),
//                               async — die Funktionen geben hier ein Promise zurück.
//   • Browser/PWA + PC-Tauri → kein Hardware-Keystore (Software-/WebAuthn-Pfad).
//
// Die Tauri-Befehle liefern bereits getypte Objekte (kein JSON-String mehr); das
// Result-/Fehler-Format bleibt drop-in zum Software-Pfad (raw IEEE-P1363, 64 B).

/** True wenn dieses Gerät die Hardware-Keystore-API anbietet (native Android-Shell). */
export function hasNativeHardwareKeyApi(): boolean {
  // 2952mm (Aras 2952ml: dev is a second live): the test world (dev's page in
  // the shell) uses the Keystore as live does — where the shell keeps the test
  // world's keys in a namespace of their own (`keystoreWorldScoped`: the Kotlin
  // shell and the Tauri app prefix every alias, so a test page never reaches
  // the REAL account's key). An older shell without it (3461eq) does not grant
  // dev's page the commands; there the test account takes the software key.
  if (isPlaygroundHost()) return tauriShellInfo?.hardwareKeystore === true && tauriShellInfo.keystoreWorldScoped === true;
  // Tauri-Android: die gecachte ShellInfo meldet, ob das Plugin den Keystore kann.
  return tauriShellInfo?.hardwareKeystore === true;
}

/**
 * Entfernt den Hardware-Schlüssel-Eintrag (z.B. nach fehlgeschlagener Anmeldung).
 * Best-effort-Aufräumen — auf Tauri-Android fire-and-forget (invoke ist async).
 */
export function nativeDeleteHardwareKey(alias: string): void {
  if (!tauriShellInfo) return;
  void invokeNativePlugin<boolean>('delete_hardware_key', { alias }).catch(() => {});
}

/**
 * Legt einen ECDSA-P-256-Schlüssel im AndroidKeyStore an (StrongBox bevorzugt,
 * TEE-Fallback). Ergebnis enthält den Public-Key als JWK + Attestation +
 * Security-Level für die UI-Anzeige.
 */
export async function nativeGenerateHardwareKey(
  alias: string,
  attestationChallenge: Uint8Array,
): Promise<NativeHardwareKeyResult> {
  const challengeB64 = bufferToBase64Url(attestationChallenge);
  if (tauriShellInfo) {
    // Plugin wirft (invoke rejected) bei Keystore-Fehler — direkt durchreichen.
    const r = await invokeNativePlugin<{
      publicKeyJwk: JsonWebKey;
      attestationChain?: string[] | null;
      securityLevel?: string;
      unlockedDeviceRequired?: boolean | null;
    }>('generate_hardware_key', { alias, attestationChallengeB64: challengeB64 });
    return {
      publicKeyJwk: r.publicKeyJwk,
      attestationChain: Array.isArray(r.attestationChain) ? r.attestationChain : null,
      securityLevel: normalizeSecurityLevel(r.securityLevel),
      ...(typeof r.unlockedDeviceRequired === 'boolean'
        ? { unlockedDeviceRequired: r.unlockedDeviceRequired }
        : {}),
    };
  }
  throw new Error('native_hardware_key_unavailable');
}

/**
 * Signiert UTF-8-Bytes mit dem Hardware-Schlüssel. Liefert eine raw IEEE-P1363-
 * Signatur (64 B r||s) als Standard-Base64 — drop-in zum bestehenden
 * Software-Pfad (signWithJwk).
 */
export async function nativeSignWithHardwareKey(alias: string, data: Uint8Array): Promise<string> {
  const dataB64 = bufferToBase64Url(data);
  if (tauriShellInfo) {
    const r = await invokeNativePlugin<{ signatureBase64?: string }>(
      'sign_with_hardware_key', { alias, dataB64 });
    if (!r || typeof r.signatureBase64 !== 'string') throw new Error('native_hardware_sign_failed');
    return r.signatureBase64;
  }
  throw new Error('native_hardware_key_unavailable');
}

function normalizeSecurityLevel(v: unknown): HardwareSecurityLevel {
  return v === 'STRONGBOX' || v === 'TEE' || v === 'SOFTWARE' ? v : 'UNKNOWN';
}

function bufferToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// ── Play-Store-Deep-Link (Aufgabe 1261c) ─────────────────────────────────────

/**
 * Oeffnet den eigenen Play-Store-Eintrag — bevorzugt ueber die native Bruecke
 * (`market://`-Intent), Fallback auf die Web-URL im aktuellen Tab.
 *
 * Im Browser kein nativer Pfad: die Web-URL wird in einem neuen Tab geoeffnet.
 * Aufrufer sehen nur „opened" / „failed" ueber den Boolean-Rueckgabewert.
 */
export function openPlayStore(): boolean {
  // Tauri-Android: native Brücke feuert den `market://`-Intent. invoke ist async;
  // wir feuern und melden optimistisch „geöffnet" (wie der window.open-Pfad auch
  // keinen echten Erfolg zurückmelden kann).
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<boolean>('open_play_store').catch(() => {});
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      window.open(
        'https://play.google.com/store/apps/details?id=eu.aregoland.app',
        '_blank',
        'noopener,noreferrer',
      );
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

// ── Wetter-Widget (Aufgabe 1311; Tauri-Android-Pfad 497aq) ────────────────────
//
// Homescreen-AppWidget. Das Widget hat keinen localStorage-Zugriff — die WebView
// spiegelt den aktiven Standort als JSON in app-private SharedPreferences, der
// native WeatherWidgetProvider rendert von dort und holt Open-Meteo selbst
// (direkt vom Gerät, kein Server — eiserne Regel). Zwei Laufzeit-Welten, gleicher
// Web-Code (siehe Tauri-IPC-Block oben):
//   • Tauri-Android          → Tauri-Plugin (`plugin:aregolandnative|*_weather_widget*`),
//                               async fire-and-forget (invoke ist async, kein Rückgabewert
//                               nötig — das Widget rendert eigenständig).
//   • Browser/PWA + PC-Tauri → kein Widget (No-Op).

/**
 * Spiegelt den aktiven Wetter-Standort (JSON) an die native Hülle, die ihn in
 * app-private SharedPreferences ablegt; leerer String entfernt ihn. No-Op im
 * Browser/auf Plattformen ohne Widget.
 */
export function nativeSetWeatherWidgetLocation(locationJson: string): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('set_weather_widget_location', { locationJson }).catch(() => {});
}

/** Stößt ein sofortiges Refresh aller installierten Wetter-Widgets an. No-Op im Browser. */
export function nativeRefreshWeatherWidget(): void {
  if (!hasTauriAndroidShell()) return;
  void invokeNativePlugin<void>('refresh_weather_widget').catch(() => {});
}

// ── Standort (Deckblatt 1185, Support #108) ──────────────────────────────────
//
// In der nativen Hülle holen wir den Standort NICHT über `navigator.geolocation`.
// Der Weg ist dort nachweislich kaputt: wry beantwortet die Anfrage der WebView
// erst nach einer Prüfung, die BEIDE Standort-Berechtigungen verlangt (grob UND
// genau). Die genaue fragen wir aus Datenminimierung nie an (R6) — also ist die
// Prüfung immer falsch, also startet wry für jede Anfrage eine Berechtigungs-
// Activity, die die WebView in den Hintergrund schiebt. Die WebView bricht ihre
// laufende Anfrage ab und stellt sie beim Zurückkommen neu: eine Schleife, die
// im Mitschnitt zu #108 als ~150 Sichtbarkeits-Wechsel steht und erst mit
// unserem eigenen 15-s-Timeout endet. Antwort kam nie eine.
//
// Der native Befehl umgeht das komplett (Androids LocationManager, kein
// Fremd-Paket — P2). Im Browser und auf dem PC bleibt `navigator.geolocation`
// der Weg; dort funktioniert er.

/** Ungefährer Standort aus der nativen Hülle. Koordinaten bleiben im Gerät. */
export interface NativeLocationFix {
  latitude: number;
  longitude: number;
  /** Genauigkeitsradius in Metern, falls das Gerät ihn mitliefert. */
  accuracyMeters?: number;
  /** Alter des Fixes in Millisekunden (0 = frisch gemessen). */
  ageMs?: number;
}

/**
 * Holt den ungefähren Standort über die native Hülle. Die Hülle fragt die
 * Berechtigung bei Bedarf selbst an und antwortet danach.
 *
 * Wirft mit dem GRUND als `message` ("permission-denied" / "location-disabled" /
 * "no-provider" / "no-fix" / "timeout"), damit der Aufrufer sagen kann, warum es
 * nicht ging und wer es auflösen kann (P14). Wirft auch, wenn die Hülle den
 * Befehl noch nicht kennt — dann meldet Tauri „not found"/„not allowed", und der
 * Aufrufer fällt auf den Browser-Weg zurück ([isMissingNativeCommand]).
 */
export function nativeGetLocation(): Promise<NativeLocationFix> {
  return invokeNativePlugin<NativeLocationFix>('get_location');
}

/**
 * The town of a coordinate through the phone's own lookup (3526; Android's
 * Geocoder). `name` is absent when nothing was found. Throws the missing-command
 * wording on a shell without it ([isMissingNativeCommand]) — the PC shell answers
 * without a name. The caller passes the coordinate coarse.
 */
export function nativeReverseGeocode(
  latitude: number,
  longitude: number,
  language: string,
): Promise<{ name?: string } | null> {
  return invokeNativePlugin<{ name?: string } | null>('reverse_geocode', { latitude, longitude, language });
}

/**
 * Kennt diese Hülle den Befehl gar nicht? Dann läuft eine ältere Fassung, in
 * der das Web-Bündel schon neu ist (die Web-Aktualisierung erreicht die alte
 * Hülle, der native Teil kommt nur mit einem Store-Update). Nur DANN ist der
 * Browser-Weg der richtige Rückfall — bei einem echten Grund wie
 * „permission-denied" wäre er nur ein zweiter, stummer 15-s-Timeout.
 */
export function isMissingNativeCommand(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message ?? err ?? '').toLowerCase();
  // Only Tauri's own wording for an unknown command / missing permission entry.
  // A bare „not allowed" also sits in Android exception texts (a
  // SecurityException) — that is a real reason, not an old shell, and the
  // browser fallback would only add a silent 15 s hang.
  return MISSING_COMMAND_PATTERNS.some((re) => re.test(msg));
}

const MISSING_COMMAND_PATTERNS: readonly RegExp[] = [
  /\bcommand\b.*\bnot found\b/, // Tauri: "command get_location not found"
  /\bno command\b.*\bfound\b/, // Android plugin: "No command get_location found for plugin …"
  /\bplugin\b.*\bnot found\b/, // plugin not registered in this shell
  /\bnot allowed by acl\b/, // Tauri 2 ACL: "… not allowed by ACL"
  /\bnot allowed\. permissions associated with this command\b/, // Tauri 2 ACL, newer wording
  /\bunknown command\b/,
];

// ── Alltag-Widgets (Aufgabe 697) ──────────────────────────────────────────────
//
// Zwei Homescreen-AppWidgets („Heute" + „Monat"). Sie haben keinen localStorage-
// Zugriff — die WebView rechnet einen kompakten Alltag-Schnappschuss (Termine/
// Geburtstage/Aufgaben + Monats-Raster + aufgelöste Theme-Farben) und spiegelt
// ihn als JSON in app-private SharedPreferences; die Provider rendern von dort
// (kein Server — eiserne Regel). Browser/PWA + PC-Tauri sind No-Op.

/**
 * Spiegelt den Alltag-Schnappschuss (JSON) an die native Hülle, die ihn in
 * app-private SharedPreferences ablegt; leerer String entfernt ihn. No-Op im
 * Browser/auf Plattformen ohne Widget. Wer warten muss (Konto-Löschung räumt
 * den Schnappschuss, bevor neu geladen wird), wartet auf das Versprechen; es
 * wirft nie.
 */
export function nativeSetDayWidgetData(dataJson: string): Promise<void> {
  if (!hasTauriAndroidShell()) return Promise.resolve();
  // 4307bd: an unchanged snapshot is not written again (the shell re-renders the widget on each write).
  if (lastDayWidgetJson === dataJson) return Promise.resolve();
  return invokeNativePlugin<void>('set_day_widget_data', { dataJson })
    .then(() => { lastDayWidgetJson = dataJson; })
    .catch(() => { lastDayWidgetJson = null; });
}

// 2944d #25: `nativeRefreshDayWidget` removed — it had no caller. Saving a
// snapshot (`set_day_widget_data`) already re-renders both widgets, and the
// day change after midnight is handled by the shell itself (DayWidgetShared
// midnight alarm). The native command `refresh_day_widget` stays for older
// bundles.


// ── 597j: Android autofill ────────────────────────────────────────────────

/** Answer of `set_autofill_items`: `error` is `autofill_no_screen_lock` without a secure screen lock. */
export interface AutofillStoreResult {
  stored: boolean;
  error: string;
}

/** What the vault's settings card shows: is Aregoland the chosen service, is there a screen lock, does a copy lie. */
export interface AutofillStatus {
  supported: boolean;
  enabled: boolean;
  screenLock: boolean;
  stored: boolean;
}

/**
 * Hands the shell the copy its autofill service fills from (`AutofillVault.kt`):
 * a JSON list of the vault's entries. `null` outside the Android shell or when
 * the shell is older than the command.
 */
export async function nativeSetAutofillItems(itemsJson: string): Promise<AutofillStoreResult | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    return await invokeNativePlugin<AutofillStoreResult>('set_autofill_items', { itemsJson });
  } catch {
    return null;
  }
}

/** `null` outside the Android shell or with an older shell. */
export async function nativeAutofillStatus(): Promise<AutofillStatus | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    return await invokeNativePlugin<AutofillStatus>('autofill_status');
  } catch {
    return null;
  }
}

/** Opens Android's autofill-service choice with Aregoland preselected; `false` when it could not. */
export async function nativeOpenAutofillSettings(): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  try {
    return await invokeNativePlugin<boolean>('open_autofill_settings');
  } catch {
    return false;
  }
}

// ── 597cw: Android passkey provider ───────────────────────────────────────

/**
 * Hands the shell the copy its passkey provider signs from (`PasskeyVault.kt`):
 * a JSON list of the vault's passkeys. `wipe` clears the copy and the passkeys
 * made here that the vault has not taken yet (account gone on this device).
 * Same answer as `set_autofill_items`; `null` outside the Android shell or
 * with an older shell.
 */
export async function nativeSetPasskeys(itemsJson: string, wipe = false): Promise<AutofillStoreResult | null> {
  if (!hasTauriAndroidShell()) return null;
  // 4307bd: the same copy again is not handed over again; its last answer stands.
  const key = `${wipe ? 1 : 0}\n${itemsJson}`;
  if (lastPasskeys && lastPasskeys.key === key) return lastPasskeys.result;
  try {
    const result = await invokeNativePlugin<AutofillStoreResult>('set_passkeys', { itemsJson, wipe });
    lastPasskeys = result ? { key, result } : null;
    return result;
  } catch {
    lastPasskeys = null;
    return null;
  }
}

/** The passkeys the provider made on this phone that the vault has not taken yet (JSON list); `null` without the command. */
export async function nativeTakeNewPasskeys(): Promise<string | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    const r = await invokeNativePlugin<{ itemsJson: string }>('take_new_passkeys');
    return typeof r?.itemsJson === 'string' ? r.itemsJson : null;
  } catch {
    return null;
  }
}

/** Is Aregoland a chosen passkey provider (Android 14+), is there a screen lock, does a copy lie. `null` outside the Android shell or with an older shell. */
export async function nativePasskeyStatus(): Promise<AutofillStatus | null> {
  if (!hasTauriAndroidShell()) return null;
  try {
    return await invokeNativePlugin<AutofillStatus>('passkey_status');
  } catch {
    return null;
  }
}

/** Opens Android's choice of passkey providers; `false` when it could not. */
export async function nativeOpenPasskeySettings(): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  try {
    return await invokeNativePlugin<boolean>('open_passkey_settings');
  } catch {
    return false;
  }
}

/**
 * 597ay: whether this shell can light the screen fully for the vault's show
 * view (0.1.103) — only the Android shells. The show view says „ganz hell"
 * only where this is true.
 */
export function canRaiseBrightness(): boolean {
  return hasTauriAndroidShell();
}

/** Full brightness on (`true`) or back to the system's own (`false`); `false` when the shell could not. */
export async function nativeSetFullBrightness(on: boolean): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  try {
    return await invokeNativePlugin<boolean>('set_full_brightness', { on });
  } catch {
    return false;
  }
}
