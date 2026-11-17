/**
 * Kann DIESES Gerät überhaupt eine Meldung zeigen — und wenn nicht, warum?
 *
 * Der Anlass (1336): Auf Aras' Windows-PC standen in den Einstellungen sechs
 * Schalter auf „an", während das Gerät gar keinen Melde-Weg hatte. Er sah
 * „alles eingeschaltet" und bekam nichts — genau das wortlose „geht nicht", das
 * **P14** verbietet. Der Grund gehört dorthin, wo es nicht ging, und er muss
 * sagen, WER ihn auflösen kann: der Mensch oder wir.
 *
 * Darum EINE Stelle, die diese Frage beantwortet. Sie wird an zwei Orten
 * gelesen — in der Benachrichtigungs-Seite (sichtbarer Hinweis) und in der
 * Diagnose (damit im Mitschnitt steht, was das Gerät wirklich kann). Zwei
 * getrennte Herleitungen liefen sonst auseinander, und dann stimmt eine von
 * beiden nicht mehr.
 *
 * Die drei Sorten Gerät:
 *
 *  • **Android-Hülle** — die Hülle postet selbst (POST_NOTIFICATIONS). Die
 *    Web-Erlaubnis ist dort bedeutungslos und meldet dauerhaft „denied"; sie
 *    darf hier deshalb nie mitreden. Geweckt wird über FCM. Ob die Hülle melden
 *    DARF, sagt sie selbst (3547, `refreshShellNotifPermission`): ohne die
 *    Erlaubnis klingelt dort nicht einmal ein Anruf.
 *  • **Alles andere (Browser, PWA, PC-App)** — wird GEMESSEN, nicht am Gehäuse
 *    erraten: erst der Erlaubnis-Stand, dann der Weck-Weg. Zwei Fragen, die
 *    auseinanderfallen können — die PC-App liegt als lokales Bündel auf
 *    `tauri.localhost` und bekommt dort keinen Service Worker (`main-app.tsx`),
 *    kann also durchaus melden, solange sie offen ist, aber nie geweckt werden.
 *    Wer das an „ist das Tauri?" festmacht, schreibt eine Behauptung fest, die
 *    beim nächsten WebView-Update still falsch wird — und sie stünde als Satz
 *    vor dem Nutzer.
 *
 * Rein lesend, kein Netz, keine Nebenwirkung: darf überall aufgerufen werden.
 */

import { getShellInfo, nativeNotificationPermissionState, type ShellNotifPermission } from '@/app/lib/native/bridge';
import { isTauri } from '@/app/lib/tauri-bridge';

/**
 * 3547: die Erlaubnis der Handy-Hülle, zuletzt gemessen. Die Hülle antwortet nur
 * asynchron, `notifCapability()` ist synchron — darum misst, wer sie zeigt, erst
 * nach (`refreshShellNotifPermission`). `null` = (noch) nicht gemessen oder eine
 * Hülle von vor 3547: dann gilt wie bisher „ok".
 */
let shellPermission: ShellNotifPermission | null = null;

/** 3547: misst die Erlaubnis der Hülle neu. Außerhalb einer Hülle ein No-Op. */
export async function refreshShellNotifPermission(): Promise<void> {
  if (!getShellInfo()) return;
  shellPermission = await nativeNotificationPermissionState();
}

/** Warum dieses Gerät (k)eine System-Meldung zeigen kann. */
export type NotifBlockReason =
  /** Alles da — Meldungen können erscheinen. */
  | 'ok'
  /** Der Nutzer hat Meldungen verboten (Browser, oder die Handy-Hülle, 3547). Er kann es zurücknehmen. */
  | 'permission-denied'
  /** Noch nie gefragt (Browser, oder die Handy-Hülle, 3547). Der Nutzer muss einmal erlauben. */
  | 'permission-default'
  /**
   * Meldungen erscheinen, solange die App offen ist — geweckt werden kann sie
   * aber nicht (kein Service Worker, also kein Web-Push). Das trifft heute die
   * PC-App. Der Nutzer kann daran nichts ändern; das müssen wir bauen.
   */
  | 'no-wake-channel'
  /** Browser ohne Notification-API. Niemand kann das hier auflösen. */
  | 'unsupported'
  /**
   * 5018: the PC app's web view (WebView2) reports „denied" although the person
   * never refused anything — the shell does not answer the notification
   * permission, so the web view refuses it itself. There are no browser
   * settings to change in the app: the gap is ours (`resolvableBy: 'us'`).
   */
  | 'app-blocked';

export interface NotifCapability {
  /** Kann außerhalb der App eine Meldung erscheinen (System-Meldung)? */
  systemNotifications: boolean;
  /** Kann das Gerät geweckt werden, wenn die App ZU ist? */
  wakeWhenClosed: boolean;
  /** Warum nicht — `'ok'`, wenn es geht. */
  reason: NotifBlockReason;
  /**
   * Wer kann das auflösen (**P14**)? `'user'` = der Mensch an seinem Gerät,
   * `'us'` = wir müssen es bauen, `null` = niemand (dann sagen wir wenigstens,
   * dass es so ist). Bei `reason === 'ok'` immer `null`.
   */
  resolvableBy: 'user' | 'us' | null;
  /**
   * Über welchen Weg dieses Gerät geweckt wird — auch fürs Diagnose-Protokoll.
   * `'fcm'` (Android-Hülle), `'apns'` (iPhone-App, 3375ab), `'webpush'` (Browser/PWA mit Service Worker),
   * `'none'` (Desktop-App und alles, wo nichts geht).
   */
  channel: 'fcm' | 'apns' | 'webpush' | 'none';
}

/** Der Erlaubnis-Stand des Browsers, ohne je zu werfen. */
function browserPermission(): NotificationPermission | 'unsupported' {
  try {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

/** Was dieses Gerät wirklich kann. */
export function notifCapability(): NotifCapability {
  // Android-Hülle und iPhone-App (3375ab): Sie zeigen selbst, die
  // Web-Erlaubnis zählt hier nicht. Geweckt wird über FCM bzw. APNs.
  const shell = getShellInfo();
  if (shell) {
    const channel = shell.pushProvider ? 'apns' : shell.fcmAvailable ? 'fcm' : 'none';
    // 3547: Ohne die Erlaubnis der Hülle zeigt das Handy nichts — geweckt wird
    // es trotzdem, nur bleibt die Meldung (auch der klingelnde Anruf) aus.
    if (shellPermission === 'default' || shellPermission === 'denied') {
      return {
        systemNotifications: false,
        wakeWhenClosed: channel !== 'none',
        reason: shellPermission === 'denied' ? 'permission-denied' : 'permission-default',
        resolvableBy: 'user',
        channel,
      };
    }
    return {
      systemNotifications: true,
      wakeWhenClosed: channel !== 'none',
      reason: 'ok',
      resolvableBy: null,
      channel,
    };
  }

  // Alles andere (Browser, PWA, PC-App) wird GEMESSEN, nicht angenommen: Erst
  // fragen, was der Erlaubnis-Stand ist, dann urteilen. Ein festes „die PC-App
  // kann das nicht" wäre eine Behauptung, die beim nächsten WebView-Update still
  // falsch wird — und sie stünde als Satz vor dem Nutzer.
  const perm = browserPermission();
  if (perm === 'unsupported') {
    return {
      systemNotifications: false,
      wakeWhenClosed: false,
      reason: 'unsupported',
      resolvableBy: null,
      channel: 'none',
    };
  }
  if (perm === 'denied' && isTauri()) {
    return {
      systemNotifications: false,
      wakeWhenClosed: false,
      reason: 'app-blocked',
      resolvableBy: 'us',
      channel: 'none',
    };
  }
  if (perm !== 'granted') {
    return {
      systemNotifications: false,
      wakeWhenClosed: false,
      reason: perm === 'denied' ? 'permission-denied' : 'permission-default',
      resolvableBy: 'user',
      channel: 'none',
    };
  }
  // Erlaubt — Wecken bei geschlossener App braucht zusätzlich den Service Worker.
  // Den registriert `main-app.tsx` NUR auf einer echten App-Domain. Die PC-App
  // liegt als eingebautes Bündel auf `tauri.localhost`, fällt also durch dieses
  // Raster: Meldungen bei offener App gehen, geweckt wird sie nie.
  const hasSw =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window;
  if (!hasSw) {
    return {
      systemNotifications: true,
      wakeWhenClosed: false,
      reason: 'no-wake-channel',
      resolvableBy: 'us',
      channel: 'none',
    };
  }
  return {
    systemNotifications: true,
    wakeWhenClosed: true,
    reason: 'ok',
    resolvableBy: null,
    channel: 'webpush',
  };
}

/**
 * Kurz-Text für die Diagnose (deutsch, kein i18n — der Mitschnitt ist ein
 * technisches Protokoll und wird von uns gelesen, nicht vom Nutzer).
 */
export function wakeChannelText(cap: NotifCapability = notifCapability()): string {
  switch (cap.channel) {
    case 'fcm':
      return 'FCM';
    case 'apns':
      return 'APNs';
    case 'webpush':
      return 'Web-Push/PWA';
    default:
      return cap.reason === 'no-wake-channel' ? 'keiner (nur bei offener App)' : 'keiner';
  }
}
