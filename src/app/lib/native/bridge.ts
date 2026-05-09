/**
 * Bruecke zum nativen Shell (Android / spaeter iOS).
 *
 * Im Browser: kein Effekt — die Helfer geben null zurueck und Listener
 * laufen ins Leere. Im nativen Shell ist window.AregoNative durch
 * addJavascriptInterface gesetzt; native Events kommen als CustomEvents
 * ("aregolandnative:*") am window an.
 */

import { registerPushToken } from '@/app/lib/signal/push-wakeup';
import { getSigningKey, type UserIdentity } from '@/app/auth/identity';

export interface ShellInfo {
  platform: 'android' | 'ios';
  applicationId: string;
  versionName: string;
  versionCode: number;
  fcmAvailable: boolean;
}

interface NativeBridgeApi {
  getShellInfo(): string;
  getFcmToken(): string;
}

declare global {
  interface Window {
    AregoNative?: NativeBridgeApi;
  }
}

export function getShellInfo(): ShellInfo | null {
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
  if (!info || !info.fcmAvailable) return () => {};

  let lastRegistered: string | null = null;

  const registerIfFresh = async (token: string) => {
    if (!token || token === lastRegistered) return;
    try {
      await registerPushToken(identity.aregolandId, getSigningKey(identity), token, 'fcm');
      lastRegistered = token;
    } catch (err) {
      console.warn('[native-bridge] push register failed', err);
    }
  };

  const initial = getNativeFcmToken();
  if (initial) void registerIfFresh(initial);

  const onTokenChanged = (e: Event) => {
    const detail = (e as CustomEvent<{ token?: string }>).detail;
    if (detail?.token) void registerIfFresh(detail.token);
  };
  window.addEventListener('aregolandnative:fcm-token-changed', onTokenChanged);

  return () => {
    window.removeEventListener('aregolandnative:fcm-token-changed', onTokenChanged);
  };
}
