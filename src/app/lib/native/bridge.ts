/**
 * Bruecke zum nativen Shell (Android).
 *
 * Im Browser: kein Effekt — die Helfer geben null zurueck und Listener
 * laufen ins Leere. Im nativen Shell ist window.AregoNative durch
 * addJavascriptInterface gesetzt; native Events kommen als CustomEvents
 * ("aregolandnative:*") am window an.
 */

import { registerPushToken, type PushPrefs } from '@/app/lib/signal/push-wakeup';
import { getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { loadNotifSettings } from '@/app/lib/notif-settings';
import { effectiveChatPreviewLevel } from '@/app/lib/notif-content';
import { armedQuietWindows } from '@/app/lib/quiet-hours';
import { isTauri } from '@/app/lib/tauri-bridge';

/** Event, das eine erneute Push-Registrierung anstößt, wenn der Nutzer die
 *  Benachrichtigungs-Einstellungen ändert (459f). */
export const PUSH_PREFS_CHANGED_EVENT = 'aregoland-push-prefs-changed';

/**
 * 459f: Sammelt die aktuellen Benachrichtigungs-Einstellungen für die
 * Push-Registrierung. Der Server braucht sie, weil der zuverlässige
 * Nachrichten-Push vom Android-System angezeigt wird (die App kann am
 * gesperrten Gerät nicht mehr selbst filtern). Inhaltsfrei.
 */
export function collectPushPrefs(): PushPrefs {
  const ns = loadNotifSettings();
  return {
    // Master-Push aus ⇒ gar keine Nachrichten-Benachrichtigung.
    messages: ns.push && ns.messages,
    sounds: ns.sounds,
    // 459h: WIRKSAME Stufe nach FSK-18-Gate — ein nicht-FSK-18-Konto meldet dem
    // Server immer „none", auch wenn lokal eine höhere Stufe gespeichert ist.
    reveal: effectiveChatPreviewLevel(),
    quietWindows: armedQuietWindows(),
    // getTimezoneOffset() ist Minuten HINTER UTC → negieren für „östlich von UTC".
    tzOffset: -new Date().getTimezoneOffset(),
  };
}

export interface ShellInfo {
  platform: 'android';
  applicationId: string;
  versionName: string;
  versionCode: number;
  fcmAvailable: boolean;
  /** Aufgabe 1074b: native Hardware-Keystore-API verfügbar (Android-Shell). */
  hardwareKeystore?: boolean;
  /**
   * Aufgabe 1261d: Native-Sicherheits-Stack-Status. Werte werden direkt
   * von der nativen Hülle gemeldet — die App läuft nur, wenn die App-
   * Hülle die Root-Detection passiert hat (sonst wäre WebView gar nicht
   * geladen). Cert-Pinning ist via NetworkSecurityConfig hartverdrahtet.
   */
  rootDetected?: boolean;
  certPinning?: boolean;
  playIntegrityAvailable?: boolean;
}

interface NativeBridgeApi {
  getShellInfo(): string;
  getFcmToken(): string;
  // Aufgabe 1074b: Hardware-Keystore (synchrone JS-Interface-Methoden, JSON-Strings).
  hasHardwareKey?(alias: string): boolean;
  deleteHardwareKey?(alias: string): boolean;
  generateHardwareKey?(alias: string, attestationChallengeB64: string): string;
  signWithHardwareKey?(alias: string, dataB64: string): string;
  // Aufgabe 1261c: Play-Store-Deep-Link auf den eigenen App-Eintrag.
  openPlayStore?(): boolean;
  // Aufgabe 1261d: Play-Integrity-Token-Anforderung (asynchron, Result-JSON).
  requestPlayIntegrityToken?(nonceB64: string): string;
  // Aufgabe 440f: Standard-Geräte-Klingelton im Vordergrund (geloopt) abspielen/stoppen.
  startRingtone?(): void;
  stopRingtone?(): void;
  // Aufgabe 440y: Anrufer-Name (lokal aufgelöst, NIE aus dem Push) ans native
  // Sperrbildschirm-Deckblatt + die System-Anruf-Benachrichtigung melden, damit
  // dort steht, WER anruft — nicht nur „Eingehender Anruf".
  setIncomingCallerName?(name: string): void;
  // Aufgabe 448aq: Lokal aufgelösten Absender-Namen/Vorschau-Text an die bereits
  // gezeigte native Nachrichten-Benachrichtigung nachreichen (Gegenstück zu
  // setIncomingCallerName). Inhalt läuft NIE über Push/Firebase — er entsteht
  // rein lokal in der WebView. Leere Strings = nichts nachreichen.
  // 448bx: chatId markiert den Chat für den Tap auf die Meldung (öffnet exakt
  // diesen Chat). Steht nie auf dem Sperrbildschirm, läuft nie über Push.
  setIncomingMessageContent?(title: string, body: string, chatId: string): void;
  // Aufgabe 446f: Ruhezeit-Fenster in die Hülle spiegeln (SharedPreferences),
  // damit der FCM-Dienst die Nachrichten-Benachrichtigung am gesperrten Gerät
  // während einer Ruhezeit unterdrückt. JSON-Array [{start,end,days}].
  setQuietHours?(windowsJson: string): void;
  // Aufgabe 448aj: Master-Schalter der Benachrichtigungen (push/messages/calls/
  // sounds) in die Hülle spiegeln, damit der FCM-Dienst die native Anruf-/
  // Nachrichten-Benachrichtigung am gesperrten Gerät nur zeigt, wenn erlaubt.
  // JSON-Objekt { push, messages, calls, sounds }.
  setNotifPrefs?(prefsJson: string): void;
  // Aufgabe 440am: Ein über dem Sperrbildschirm angenommener Anruf. Die WebView
  // meldet, wann ihr Anruf-Screen sichtbar ist (native Abdeckung entfernen) und
  // wann der Anruf endet (Gerät wieder sperren). No-Op im Browser.
  notifyCallScreenVisible?(): void;
  notifyCallEnded?(): void;
  // Aufgabe 509a: Bei offener, entsperrter App die native System-Anruf-
  // Benachrichtigung wegräumen — das In-App-Klingel-Banner ist dann der alleinige
  // sichtbare Kanal (kein Doppel-Klingeln, kein Weiterklingeln nach dem Annehmen).
  cancelIncomingCallNotification?(): void;
  // Aufgabe 509f: Lokal aufgelösten Anrufer-Namen an eine bereits gepostete
  // „Verpasster Anruf"-Benachrichtigung nachreichen (Gegenstück zu
  // setIncomingCallerName, aber für den verpassten Anruf). Steht NIE im Push;
  // die Hülle aktualisiert nur eine bereits sichtbare Verpasst-Benachrichtigung
  // (App sichtbar = No-Op, da dort die In-App-Verlaufsliste greift).
  notifyMissedCallCaller?(name: string): void;
  // Aufgabe 486v: Nativer HTTP-Pfad für den Cloud-Backup-Transfer. Die WebView
  // ruft asynchron auf (kein Rückgabewert über die JS-Grenze); die Antwort kommt
  // als 'aregolandnative:http-response'-Event mit `requestId`. So laufen die
  // S3-Anfragen über den nativen HTTP-Client (HttpURLConnection) statt über
  // WebView-fetch und unterliegen NICHT der Browser-CORS-Policy. Siehe
  // `src/app/lib/native/http.ts`.
  httpRequest?(requestId: string, method: string, url: string, headersJson: string, bodyB64: string | null): void;
  // Aufgabe 1311: Homescreen-Wetter-Widget. Aktiven Standort (JSON) in app-private
  // SharedPreferences spiegeln (leer = entfernen) bzw. ein sofortiges Widget-Refresh
  // anstoßen. Das Widget hat keinen localStorage-Zugriff, daher der Hand-over.
  setWeatherWidgetLocation?(locationJson: string): void;
  refreshWeatherWidget?(): void;
}

export type HardwareSecurityLevel = 'STRONGBOX' | 'TEE' | 'SOFTWARE' | 'UNKNOWN';

export interface NativeHardwareKeyResult {
  publicKeyJwk: JsonWebKey;
  /** Base64URL des Leaf-Cert-DER (Android-Key-Attestation), falls vorhanden. */
  attestation: string | null;
  securityLevel: HardwareSecurityLevel;
}

declare global {
  interface Window {
    AregoNative?: NativeBridgeApi;
  }
}

// ── Tauri-IPC-Brücke (Aufgabe 497n) ──────────────────────────────────────────
//
// Die native Android-Hülle zieht von der Kotlin-Eigenbau-WebView auf Tauri um
// (Deckblatt 497). Die JS-zu-Native-Brücke `window.AregoNative` wird dabei durch
// Tauri-IPC abgelöst — die nativen Funktionen leben künftig in einem eigenen
// Tauri-Plugin (`plugin:aregolandnative|*`, Rust+Kotlin; CEO 497g/497j B). Drei
// Laufzeit-Welten teilen sich denselben live geladenen Web-Code:
//
//   • Tauri-Android  → Tauri-Plugin (dieser Pfad, sobald das Plugin steht)
//   • alte Kotlin-APK → window.AregoNative (Fallback, bleibt für die noch
//                       installierte Eigenbau-Hülle; Rückfall-Plan aus 497)
//   • Browser/PWA + PC-Tauri → kein Android-Shell (getShellInfo() == null)
//
// Tauri-`invoke` ist asynchron; die bestehende `getShellInfo()`-API ist synchron
// und hat viele synchrone Aufrufer (Identitäts-/Version-/Sicherheits-Logik). Damit
// die nicht alle async werden müssen, wird die ShellInfo EINMALIG beim App-Start
// über `initNativeBridge()` geholt und gecacht; `getShellInfo()` liest danach den
// Cache synchron. Nur das Android-Tauri-Plugin meldet `platform: 'android'` — PC-
// Tauri liefert das nicht, bleibt also (wie heute) KEIN Native-Shell.
//
// Sicher in jeder Welt: fehlt das Plugin (z.B. Tauri-Gerüst vor 497o), wirft
// `invoke` und wir fallen still auf den window.AregoNative- bzw. No-Op-Pfad zurück.

const TAURI_NATIVE_PLUGIN = 'aregolandnative';

let tauriShellInfo: ShellInfo | null = null;
let tauriInitDone = false;

/** True, sobald initNativeBridge() ein Android-Tauri-Shell erkannt hat. Exportiert
 *  für die Geschwister-Module der Brücke (z.B. photo-backup-bridge), damit auch
 *  sie zwischen Tauri-Android-Plugin und altem window.Arego*-Pfad routen können. */
export function hasTauriAndroidShell(): boolean {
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
    if (info && info.platform === 'android') tauriShellInfo = info;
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
//
// Einmalig beim Start; nur auf Tauri-Android. Fehlt die Event-Unterstützung
// (älteres Gerüst-Plugin ohne FCM), bleibt es still ein No-Op.

let tauriEventsBridged = false;

async function bridgeTauriNativeEvents(): Promise<void> {
  if (tauriEventsBridged || !hasTauriAndroidShell()) return;
  tauriEventsBridged = true;
  try {
    const { addPluginListener } = await import('@tauri-apps/api/core');
    const relay = (winEvent: string) => (payload: unknown) => {
      window.dispatchEvent(new CustomEvent(winEvent, { detail: payload ?? {} }));
    };
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'fcmTokenChanged', relay('aregolandnative:fcm-token-changed'));
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'pushWakeup', relay('aregolandnative:push-wakeup'));
    // Foto-Sicherung (Aufgabe 497ap): neue Aufnahmen + Permission-Ergebnis auf
    // dieselben window-Events spiegeln, die photo-backup-bridge schon hört.
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'photoBackupBatch', relay('aregolandnative:photo-backup-batch'));
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'photoBackupPermissionResult', relay('aregolandnative:photo-backup-permission-result'));
    // Anruf (Aufgabe 497s): native Anruf-Ereignisse auf dieselben window-Events
    // spiegeln, die use-p2p-handlers (call-incoming) und App.tsx (call-accepted/
    // -rejected) bereits hören. Gepufferte Kaltstart-Events holt das Frontend per
    // flushNativeColdStartCalls() nach, sobald seine Hörer stehen.
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'callIncoming', relay('aregolandnative:call-incoming'));
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'callAccepted', relay('aregolandnative:call-accepted'));
    await addPluginListener(TAURI_NATIVE_PLUGIN, 'callRejected', relay('aregolandnative:call-rejected'));
  } catch {
    // Plugin ohne Event-Unterstützung → keine Brücke, kein Fehler.
  }
}

/**
 * Holt den FCM-Token über das Tauri-Plugin (Aufgabe 497p). invoke ist async,
 * darum getrennt vom synchronen `getNativeFcmToken()` (window.AregoNative).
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

export function getShellInfo(): ShellInfo | null {
  // Tauri-Android: gecachte ShellInfo aus initNativeBridge() (synchron).
  if (tauriShellInfo) return tauriShellInfo;
  // Fallback: alte Kotlin-WebView (synchrones JS-Interface).
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.getShellInfo) return null;
  try {
    return JSON.parse(api.getShellInfo()) as ShellInfo;
  } catch {
    return null;
  }
}

export function isNativeShell(): boolean {
  return getShellInfo() !== null;
}

/**
 * Holt den aktuellen FCM-Token von der nativen Bruecke (oder null).
 * Stoesst zugleich einen async-Refresh an — das Ergebnis kommt als
 * 'aregolandnative:fcm-token-changed'-Event.
 */
export function getNativeFcmToken(): string | null {
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.getFcmToken) return null;
  try {
    const t = api.getFcmToken();
    return t && t.length > 0 ? t : null;
  } catch {
    return null;
  }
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

  // Ohne FCM in dieser Hülle gibt es keinen Wake-Token zu registrieren — No-Op.
  if (!info || !info.fcmAvailable) return () => {};

  let lastRegistered: string | null = null;
  // 459f: auch die zuletzt registrierten Einstellungen merken — ändert der Nutzer
  // sie (Nachrichten an/aus, Töne, Ruhezeiten, Anzeige-Stufe), muss der Token mit
  // den frischen prefs neu registriert werden, auch wenn der Token gleich blieb.
  let lastPrefsJson: string | null = null;

  const registerIfFresh = async (token: string) => {
    if (!token) return;
    const prefs = collectPushPrefs();
    const prefsJson = JSON.stringify(prefs);
    if (token === lastRegistered && prefsJson === lastPrefsJson) return;
    try {
      await registerPushToken(identity.deviceId, getSigningKey(identity), token, 'fcm', identity.publicKeyJwk, prefs);
      lastRegistered = token;
      lastPrefsJson = prefsJson;
      console.info('[native-bridge] push token registered');
    } catch (err) {
      console.warn('[native-bridge] push register failed', err);
    }
  };

  // Selbst-Heilung (Aufgabe 424): registerIfFresh greift NICHT, wenn beim ersten
  // Aufruf noch kein Token gecacht ist — `getFcmToken()` liefert dann "" und stößt
  // nur einen async Token-Refresh an, dessen einmaliges `fcm-token-changed`-Event
  // verpasst/fehlschlagen kann (Netz, Token noch nicht bereit). Ergebnis war: kein
  // Gerät registriert je seinen Wake-Token → der Anruf-Push an eine geschlossene
  // App hat keine Adresse. Darum bei jeder Rückkehr in den Vordergrund den (dann
  // gecachten) Token erneut abfragen und registrieren — dedupliziert über
  // lastRegistered, also ein No-Op, sobald der Token einmal sitzt.
  const recheck = () => {
    // Tauri-Android: Token kommt async über das Plugin (497p). Sonst der
    // synchrone window.AregoNative-Pfad der alten Kotlin-Hülle.
    if (hasTauriAndroidShell()) {
      void getTauriFcmToken().then((t) => { if (t) void registerIfFresh(t); });
      return;
    }
    const t = getNativeFcmToken();
    if (t) void registerIfFresh(t);
  };

  recheck();

  const onTokenChanged = (e: Event) => {
    const detail = (e as CustomEvent<{ token?: string }>).detail;
    if (detail?.token) void registerIfFresh(detail.token);
  };
  const onVisible = () => { if (document.visibilityState === 'visible') recheck(); };
  window.addEventListener('aregolandnative:fcm-token-changed', onTokenChanged);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', recheck);
  // 459f: Einstellungen geändert → Token mit frischen prefs neu registrieren.
  window.addEventListener(PUSH_PREFS_CHANGED_EVENT, recheck);

  return () => {
    window.removeEventListener('aregolandnative:fcm-token-changed', onTokenChanged);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', recheck);
    window.removeEventListener(PUSH_PREFS_CHANGED_EVENT, recheck);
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
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.startRingtone || !api?.stopRingtone) return false;
  try { api.startRingtone(); return true; } catch { return false; }
}

/** Stoppt den nativen Standard-Klingelton. No-Op im Browser. */
export function nativeStopRingtone(): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('stop_ringtone').catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.stopRingtone) return;
  try { api.stopRingtone(); } catch { /* ignore */ }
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
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('set_incoming_caller_name', { name }).catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.setIncomingCallerName) return;
  try { api.setIncomingCallerName(name); } catch { /* ignore */ }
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
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('notify_missed_call_caller', { name }).catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.notifyMissedCallCaller) return;
  try { api.notifyMissedCallCaller(name); } catch { /* ignore */ }
}

/**
 * Reicht den REIN LOKAL aufgelösten Absender-Namen + Vorschau-Text an die bereits
 * gezeigte native Nachrichten-Benachrichtigung nach (Aufgabe 448aq, Gegenstück zu
 * nativeSetIncomingCallerName). Nur aufrufen, wenn der Nutzer die Chat-Vorschau
 * bewusst hochgestellt hat; leere Strings = die jeweilige Stufe nicht zeigen.
 * Inhalt läuft NIE über Push/Firebase — er entsteht lokal in der WebView. Die
 * Hülle aktualisiert nur eine bereits sichtbare Benachrichtigung (Vordergrund =
 * No-Op, da dort das In-App-Banner greift). No-Op im Browser.
 *
 * 448bx: `chatId` markiert den Chat für den Tap auf die Meldung — die Hülle merkt
 * ihn auch bei Stufe „none" (Name/Text dann leer), damit ein Tap exakt diesen Chat
 * öffnet. Er steht nie auf dem Sperrbildschirm und läuft nie über Push/Firebase.
 */
export function nativeSetIncomingMessageContent(title: string, body: string, chatId = ''): void {
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.setIncomingMessageContent) return;
  try { api.setIncomingMessageContent(title, body, chatId); } catch { /* ignore */ }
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
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('set_quiet_hours', { windowsJson }).catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.setQuietHours) return;
  try { api.setQuietHours(windowsJson); } catch { /* ignore */ }
}

/**
 * 448aj: Master-Schalter der Benachrichtigungen (push/messages/calls/sounds) in
 * die Hülle spiegeln. Der FCM-Dienst liest sie, bevor er am gesperrten Gerät
 * eine Anruf-/Nachrichten-Benachrichtigung zeigt. No-Op im Browser.
 */
export function nativeSetNotifPrefs(prefsJson: string): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('set_notif_prefs', { prefsJson }).catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.setNotifPrefs) return;
  try { api.setNotifPrefs(prefsJson); } catch { /* ignore */ }
}

// ── Anruf über dem Sperrbildschirm (Aufgabe 440am) ───────────────────────────

/**
 * Meldet der nativen Hülle, dass der Anruf-Screen der WebView jetzt sichtbar ist.
 * Bei einem über dem Sperrbildschirm angenommenen Anruf entfernt die Hülle damit
 * ihre „Verbindung wird aufgebaut"-Abdeckung — Ton/Bild werden über dem
 * Sperrbildschirm sichtbar. No-Op im Browser/auf entsperrtem Gerät (die Hülle
 * prüft selbst, ob der Anruf über dem Sperrbildschirm lief).
 */
export function nativeNotifyCallScreenVisible(): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('notify_call_screen_visible').catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.notifyCallScreenVisible) return;
  try { api.notifyCallScreenVisible(); } catch { /* ignore */ }
}

/**
 * Meldet der nativen Hülle, dass der Anruf beendet ist. Wurde der Anruf über dem
 * Sperrbildschirm angenommen, sperrt die Hülle das Gerät wieder (Sperrbildschirm
 * erscheint, restliche App bleibt geschützt). No-Op im Browser.
 */
export function nativeNotifyCallEnded(): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('notify_call_ended').catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.notifyCallEnded) return;
  try { api.notifyCallEnded(); } catch { /* ignore */ }
}

/**
 * 509a: Räumt JEDE system-seitige „Eingehender Anruf"-Anzeige weg, solange die App
 * im VORDERGRUND ist — dann ist das In-App-Klingel-Banner der einzige sichtbare
 * Kanal (Aras' Vorgabe: „App offen → nur in der App"). Behebt das Doppel-Klingeln
 * (Banner + System-Benachrichtigung) und das Weiterklingeln nach dem Annehmen im
 * Banner. Deckt beide Welten ab:
 *  - native Android-Hülle (Tauri bzw. alte Kotlin-WebView): die FCM-Anruf-
 *    Benachrichtigung über die Brücke wegräumen (native Seite lässt sie ÜBER DEM
 *    SPERRBILDSCHIRM stehen — 508 bleibt unberührt),
 *  - Browser/PWA: die Service-Worker-Anruf-Benachrichtigung schließen.
 * Der Vordergrund-Check (document.visibilityState) liegt hier, damit ein im
 * Hintergrund klingelndes Gerät seine Benachrichtigung behält.
 */
export function suppressSystemIncomingCallUi(): void {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('cancel_incoming_call_notification').catch(() => {});
  } else {
    const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
    if (api?.cancelIncomingCallNotification) {
      try { api.cancelIncomingCallNotification(); } catch { /* ignore */ }
    }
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
 * Aufgabe 497s: Auf Tauri-Android werden eingehende Anruf-Ereignisse, die beim
 * Kaltstart über das Antippen der Anruf-Benachrichtigung entstehen
 * (callIncoming/callAccepted/callRejected), nativ gepuffert, bis das Frontend
 * seine window-Hörer registriert hat. Diese Funktion gibt der Hülle das
 * „bin bereit"-Signal und spült die gepufferten Ereignisse nach.
 *
 * Per setTimeout(0) verzögert, damit sie ERST läuft, nachdem alle Mount-Effekte
 * (use-p2p-handlers für call-incoming, App.tsx für call-accepted/-rejected) ihre
 * Hörer angehängt haben — sonst feuerten die nachgespülten window-Events ins
 * Leere. No-Op außerhalb von Tauri-Android.
 */
export function flushNativeColdStartCalls(): void {
  if (!hasTauriAndroidShell()) return;
  setTimeout(() => {
    void invokeNativePlugin<void>('drain_pending_call_events').catch(() => {});
  }, 0);
}

// ── Anruf-Ton-Routing (Aufgabe 504o) ─────────────────────────────────────────

/**
 * Steuert über die native Android-Hülle, ob der Anruf-Ton auf dem Ohr-Hörer
 * (`speaker=false`, Standard — normales Telefonat) oder dem Lautsprecher
 * (`speaker=true`) läuft. `active=true` schaltet beim Anruf-Start in den
 * Telefonat-Modus, `active=false` setzt ihn beim Auflegen zurück.
 *
 * Die Web-Plattform bietet KEINE API, um die Audio-Route zu wählen — die WebView
 * routet sonst unbestimmt. Darum nativ (AudioManager). No-Op im Browser/Desktop
 * und in der alten Kotlin-Hülle (die den Befehl nicht kennt).
 */
export function nativeSetCallAudioMode(active: boolean, speaker: boolean): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('set_call_audio_mode', { active, speaker }).catch(() => {});
  }
}

// ── Hardware-Keystore (Aufgabe 1074b; Tauri-Android-Pfad 497o) ────────────────
//
// Drei Laufzeit-Welten, gleicher Web-Code (siehe Tauri-IPC-Block oben):
//   • Tauri-Android  → Tauri-Plugin (`plugin:aregolandnative|*_hardware_key`),
//                       async — die Funktionen geben hier ein Promise zurück.
//   • alte Kotlin-APK → window.AregoNative (synchrones JS-Interface, Fallback).
//   • Browser/PWA + PC-Tauri → kein Hardware-Keystore (Software-/WebAuthn-Pfad).
//
// Die Tauri-Befehle liefern bereits getypte Objekte (kein JSON-String mehr); das
// Result-/Fehler-Format bleibt drop-in zum Software-Pfad (raw IEEE-P1363, 64 B).

/** True wenn dieses Gerät die Hardware-Keystore-API anbietet (native Android-Shell). */
export function hasNativeHardwareKeyApi(): boolean {
  // Tauri-Android: die gecachte ShellInfo meldet, ob das Plugin den Keystore kann.
  if (tauriShellInfo) return tauriShellInfo.hardwareKeystore === true;
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  return !!api?.generateHardwareKey && !!api?.signWithHardwareKey;
}

/** Prüft ob unter dem Alias bereits ein Hardware-Schlüssel angelegt ist. */
export async function nativeHasHardwareKey(alias: string): Promise<boolean> {
  if (tauriShellInfo) {
    try { return await invokeNativePlugin<boolean>('has_hardware_key', { alias }); }
    catch { return false; }
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.hasHardwareKey) return false;
  try { return !!api.hasHardwareKey(alias); } catch { return false; }
}

/**
 * Entfernt den Hardware-Schlüssel-Eintrag (z.B. nach fehlgeschlagener Anmeldung).
 * Best-effort-Aufräumen — auf Tauri-Android fire-and-forget (invoke ist async).
 */
export function nativeDeleteHardwareKey(alias: string): void {
  if (tauriShellInfo) {
    void invokeNativePlugin<boolean>('delete_hardware_key', { alias }).catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.deleteHardwareKey) return;
  try { api.deleteHardwareKey(alias); } catch { /* ignore */ }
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
      attestation?: string | null;
      securityLevel?: string;
    }>('generate_hardware_key', { alias, attestationChallengeB64: challengeB64 });
    return {
      publicKeyJwk: r.publicKeyJwk,
      attestation: typeof r.attestation === 'string' ? r.attestation : null,
      securityLevel: normalizeSecurityLevel(r.securityLevel),
    };
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.generateHardwareKey) throw new Error('native_hardware_key_unavailable');
  const raw = api.generateHardwareKey(alias, challengeB64);
  const parsed = safeParseJson(raw);
  if (!parsed || !parsed.ok) {
    throw new Error(parsed?.error ? `native_hardware_key_${parsed.error}` : 'native_hardware_key_generate_failed');
  }
  return {
    publicKeyJwk: parsed.publicKeyJwk as JsonWebKey,
    attestation: typeof parsed.attestation === 'string' ? parsed.attestation : null,
    securityLevel: normalizeSecurityLevel(parsed.securityLevel),
  };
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
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.signWithHardwareKey) throw new Error('native_hardware_key_unavailable');
  const raw = api.signWithHardwareKey(alias, dataB64);
  const parsed = safeParseJson(raw);
  if (!parsed || !parsed.ok || typeof parsed.signatureBase64 !== 'string') {
    throw new Error(parsed?.error ? `native_hardware_sign_${parsed.error}` : 'native_hardware_sign_failed');
  }
  return parsed.signatureBase64;
}

function safeParseJson(s: string): { ok?: boolean; error?: string; [k: string]: unknown } | null {
  try { return JSON.parse(s) as { ok?: boolean; error?: string }; } catch { return null; }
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
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (api?.openPlayStore) {
    try { return !!api.openPlayStore(); } catch { return false; }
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

// ── Play-Integrity-API (Aufgabe 1261d) ────────────────────────────────────

export interface PlayIntegrityTokenResult {
  /** Token nicht (mehr) gecacht — Native loest einen Refresh aus. Spaeter erneut anfragen. */
  refreshing: boolean;
  /** Google-signiertes Token (JWE-Form), null wenn refreshing oder Fehler. */
  token: string | null;
  /** Alter des gecachten Tokens in ms, null wenn refreshing/fresh. */
  ageMs: number | null;
  /** Fehlercode wenn Native die Anforderung abgelehnt hat. */
  error: string | null;
}

export function isPlayIntegrityAvailable(): boolean {
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  return !!api?.requestPlayIntegrityToken;
}

/**
 * Holt ein Play-Integrity-Token fuer die uebergebene Nonce (Server-issued,
 * Replay-Schutz). Das Ergebnis kann „refreshing" sein — dann hat die
 * native Huelle einen Refresh angestossen und das Token kommt mit dem
 * naechsten Aufruf (paar Sekunden spaeter).
 */
export function requestNativePlayIntegrityToken(nonce: Uint8Array): PlayIntegrityTokenResult {
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.requestPlayIntegrityToken) {
    return { refreshing: false, token: null, ageMs: null, error: 'unavailable' };
  }
  const nonceB64 = bufferToBase64Url(nonce);
  const raw = api.requestPlayIntegrityToken(nonceB64);
  const parsed = safeParseJson(raw);
  if (!parsed || !parsed.ok) {
    return {
      refreshing: false,
      token: null,
      ageMs: null,
      error: typeof parsed?.error === 'string' ? parsed.error : 'request_failed',
    };
  }
  return {
    refreshing: parsed.refreshing === true,
    token: typeof parsed.token === 'string' ? parsed.token : null,
    ageMs: typeof parsed.ageMs === 'number' ? parsed.ageMs : null,
    error: null,
  };
}

// ── Wetter-Widget (Aufgabe 1311; Tauri-Android-Pfad 497aq) ────────────────────
//
// Homescreen-AppWidget. Das Widget hat keinen localStorage-Zugriff — die WebView
// spiegelt den aktiven Standort als JSON in app-private SharedPreferences, der
// native WeatherWidgetProvider rendert von dort und holt Open-Meteo selbst
// (direkt vom Gerät, kein Server — eiserne Regel). Drei Laufzeit-Welten, gleicher
// Web-Code (siehe Tauri-IPC-Block oben):
//   • Tauri-Android  → Tauri-Plugin (`plugin:aregolandnative|*_weather_widget*`),
//                       async fire-and-forget (invoke ist async, kein Rückgabewert
//                       nötig — das Widget rendert eigenständig).
//   • alte Kotlin-APK → window.AregoNative (synchrones JS-Interface, Fallback).
//   • Browser/PWA + PC-Tauri → kein Widget (No-Op).

/**
 * Spiegelt den aktiven Wetter-Standort (JSON) an die native Hülle, die ihn in
 * app-private SharedPreferences ablegt; leerer String entfernt ihn. No-Op im
 * Browser/auf Plattformen ohne Widget.
 */
export function nativeSetWeatherWidgetLocation(locationJson: string): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('set_weather_widget_location', { locationJson }).catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.setWeatherWidgetLocation) return;
  try { api.setWeatherWidgetLocation(locationJson); } catch { /* ignore */ }
}

/** Stößt ein sofortiges Refresh aller installierten Wetter-Widgets an. No-Op im Browser. */
export function nativeRefreshWeatherWidget(): void {
  if (hasTauriAndroidShell()) {
    void invokeNativePlugin<void>('refresh_weather_widget').catch(() => {});
    return;
  }
  const api = typeof window !== 'undefined' ? window.AregoNative : undefined;
  if (!api?.refreshWeatherWidget) return;
  try { api.refreshWeatherWidget(); } catch { /* ignore */ }
}

