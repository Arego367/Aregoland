/**
 * Web-Push-Abo-Verwaltung (Client-Seite, Aufgabe 350a).
 *
 * Meldet den Browser/die PWA per `pushManager.subscribe` beim Push-Vermittler
 * an (mit unserem öffentlichen VAPID-Schlüssel als applicationServerKey) und
 * registriert die entstehende Subscription ECDSA-signiert beim Signaling-Server
 * (`POST /push/register`, provider `webpush`). Der Server kann darüber später
 * ein inhaltsfreies Wecksignal zustellen, auch wenn die App komplett geschlossen
 * ist — der `push`-Handler im Service Worker (src/sw.ts) zeigt die Notification.
 *
 * Native Android-Hülle: dort übernimmt FCM (src/app/lib/native/bridge.ts) —
 * die WebView hat keine Web-Push-API. Diese Datei ist daher der Browser/PWA-Weg.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { defaultPushEnabled } from '@/app/lib/notif-settings';
import { readLocal } from '@/app/lib/local-store';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { isEmbeddedShell } from '@/app/lib/server-base';
import { PUSH_SIG_V2, pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';

const SIGNALING_BASE_URL = signalingBaseUrl();

const NOTIF_KEY = 'aregoland_notifications';

/**
 * True, wenn dieser Client überhaupt echten Web-Push kann (Browser/PWA mit SW).
 *
 * 2944d #19: Das eingebettete Bundle (PC-App, Tauri) registriert bewusst keinen
 * Service Worker — auch wenn seine WebView die Schnittstellen meldet. Dort würde
 * sonst eine Zeitpunkt-Liste an den Server gehen, die niemanden wecken kann, und
 * das Abmelden hinge für immer an `serviceWorker.ready`.
 */
export function isWebPushSupported(): boolean {
  if (isEmbeddedShell()) return false;
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Master-Push-Schalter aus den Benachrichtigungs-Einstellungen (Default an). */
function isMasterPushOn(): boolean {
  try {
    const s = JSON.parse(readLocal(NOTIF_KEY) ?? '{}');
    return s.push ?? defaultPushEnabled();
  } catch {
    return defaultPushEnabled();
  }
}

/** base64url-VAPID-Schlüssel → Uint8Array (applicationServerKey-Format). */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Holt den öffentlichen VAPID-Schlüssel vom Server (null bei Fehler). */
async function getVapidPublicKey(): Promise<string | null> {
  try {
    const resp = await fetch(`${SIGNALING_BASE_URL}/push/vapid-public-key`);
    if (!resp.ok) return null;
    const json = await resp.json();
    return typeof json.publicKey === 'string' && json.publicKey.length > 0 ? json.publicKey : null;
  } catch {
    return null;
  }
}

/**
 * 2943 (G MED 7): with `public_key_jwk` the server checks self-certifying
 * (424l) — without it the check needs this device's online WS key, and at app
 * start (before the line) every registration came back 403 and was never
 * retried.
 */
async function registerSubscription(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  subscription: PushSubscription,
): Promise<boolean> {
  const token = JSON.stringify(subscription.toJSON());
  const timestamp = new Date().toISOString();
  // 2955 (C): the v2 string names this route (see push-wakeup.ts).
  const signature = await signData(signingKey,
    pushSignedStringV2('push-register', [deviceId, 'webpush', timestamp, token]));
  // 3301 (F5): the other identities on this install share the subscription.
  const { pushIdentityProofs } = await import('@/app/lib/identities/push-identities');
  const identities = await pushIdentityProofs(deviceId, 'webpush', timestamp, token).catch(() => []);
  const resp = await fetch(`${SIGNALING_BASE_URL}/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // 2941c: public_key_jwk wie beim FCM-Weg (424l) — die Registrierung läuft
    // beim Start oft BEVOR der WebSocket steht; mit dem Schlüssel prüft der
    // Server gegen den Fingerabdruck der device_id statt gegen die offene WS.
    body: JSON.stringify({
      device_id: deviceId, token, provider: 'webpush', signature, timestamp, public_key_jwk: publicKeyJwk, sig_v: PUSH_SIG_V2,
      ...(identities.length ? { identities } : {}),
    }),
  });
  return resp.ok;
}

/** 2943: spacing of the retries after a failed registration (then the next start/visibility). */
const REGISTER_RETRY_MS = [5_000, 30_000, 120_000];
let registerRetryTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Stellt sicher, dass ein gültiges Web-Push-Abo existiert und beim Server
 * registriert ist. No-Op (gibt false) wenn: Web-Push nicht unterstützt,
 * Master-Push aus, Browser-Erlaubnis nicht `granted`, oder kein VAPID-Schlüssel.
 *
 * Idempotent — bei bestehendem Abo wird nur (erneut) registriert. Best-effort:
 * Fehler werden geschluckt, der Aufrufer-Pfad darf nie blockieren.
 */
export async function ensureWebPushSubscription(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  attempt = 0,
): Promise<boolean> {
  if (registerRetryTimer) { clearTimeout(registerRetryTimer); registerRetryTimer = null; }
  const ok = await ensureOnce(deviceId, signingKey, publicKeyJwk);
  if (ok === false && attempt < REGISTER_RETRY_MS.length) {
    registerRetryTimer = setTimeout(() => {
      registerRetryTimer = null;
      void ensureWebPushSubscription(deviceId, signingKey, publicKeyJwk, attempt + 1);
    }, REGISTER_RETRY_MS[attempt]);
  }
  return ok === true;
}

/** true = registered, false = failed (retry), null = nothing to do (off/unsupported). */
async function ensureOnce(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
): Promise<boolean | null> {
  try {
    if (!isWebPushSupported()) return null;
    if (!isMasterPushOn()) return null;
    if (Notification.permission !== 'granted') return null;

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const key = await getVapidPublicKey();
      if (!key) return false;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key),
      });
    }
    return await registerSubscription(deviceId, signingKey, publicKeyJwk, sub);
  } catch {
    return false;
  }
}

/**
 * Hebt das Web-Push-Abo auf: deregistriert es beim Server (ECDSA-signiert) und
 * meldet es beim Push-Vermittler ab. Best-effort. Aufruf, wenn der Nutzer Push
 * abschaltet oder das Konto lokal zurücksetzt.
 */
export async function disableWebPushSubscription(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
): Promise<void> {
  if (registerRetryTimer) { clearTimeout(registerRetryTimer); registerRetryTimer = null; }
  // 5526p: the houses' own subscriptions with their nodes go with ours.
  try { await (await import('@/app/lib/house-push')).withdrawAllHousePush(); } catch { /* best effort */ }
  try {
    if (!isWebPushSupported()) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const token = JSON.stringify(sub.toJSON());
    const timestamp = new Date().toISOString();
    // 2955 (C): v2 also binds the token (legacy signed only id + timestamp).
    const signature = await signData(signingKey,
      pushSignedStringV2('push-deregister', [deviceId, timestamp, token]));
    await fetch(`${SIGNALING_BASE_URL}/push/register`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, token, signature, timestamp, public_key_jwk: publicKeyJwk, sig_v: PUSH_SIG_V2 }),
    }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  } catch {
    /* best-effort */
  }
}
