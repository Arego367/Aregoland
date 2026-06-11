/**
 * Push-Token-Registrierung beim Signaling-Server.
 *
 * Genutzt von src/app/lib/native/bridge.ts (1052), wenn die native Huelle
 * einen FCM-Token anbietet. Server-Endpoint /push/register signiert via
 * ECDSA aus der Identitaet im WebView.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';

const SIGNALING_BASE_URL =
  (import.meta as any).env?.VITE_SIGNALING_URL_HTTP ??
  `${window.location.protocol}//${window.location.host}`;

export async function registerPushToken(
  deviceId: string,
  signingKey: SigningKey,
  token: string,
  provider: 'fcm',
): Promise<void> {
  const timestamp = new Date().toISOString();
  const dataToSign = deviceId + token + timestamp;
  const signature = await signData(signingKey, dataToSign);

  const resp = await fetch(`${SIGNALING_BASE_URL}/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, token, provider, signature, timestamp }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Push register failed: ${resp.status} ${(err as any).error || ''}`);
  }
}

/**
 * Stößt beim Start eines ausgehenden Anrufs einen High-Priority-Anruf-Push an
 * den Signaling-Server an (84a). Weckt die geschlossene/gesperrte App des
 * Empfängers. Best-effort — Fehler werden geschluckt (das Wecken ist optional,
 * der P2P-Anruf läuft parallel weiter).
 *
 * @param permit Optionaler Anruf-Erlaubnis-Schein (nötig, um ein Kind zu wecken).
 */
export async function sendCallPush(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  room: string,
  permit?: unknown,
): Promise<void> {
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + room + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        room,
        permit: permit ?? null,
        signature,
        timestamp,
      }),
    });
  } catch {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
  }
}

/**
 * Inhaltsfreie Wake-Ketten-Diagnose (Aufgabe 424f). Meldet einmal pro
 * Vordergrund an den Signaling-Server, in welchem Zustand die native Hülle den
 * Anruf-Wecker findet — damit wir REMOTE (ohne adb/echtes Gerät) sehen, wo die
 * Kette bricht: Hülle erkannt? FCM in der Hülle verfügbar? Wake-Token vorhanden?
 *
 * KEIN Token, kein Inhalt, kein Name wird übertragen — nur drei Booleans plus
 * die signierte Geräte-ID (Server loggt davon nur die ersten 8 Zeichen).
 * Best-effort: Fehler werden geschluckt.
 */
export async function sendPushDiag(
  deviceId: string,
  signingKey: SigningKey,
  diag: { shell: boolean; fcmAvailable: boolean; hasToken: boolean },
): Promise<void> {
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/diag`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        shell: diag.shell,
        fcm_available: diag.fcmAvailable,
        has_token: diag.hasToken,
        signature,
        timestamp,
      }),
    });
  } catch {
    /* Diagnose ist best-effort — Netzfehler nicht eskalieren. */
  }
}

// Pro Empfänger gedrosselt: mehrere Nachrichten an dieselbe offline Person in
// kurzer Folge lösen nur EIN Wecksignal aus — ein Reconnect holt ohnehin alle
// gepufferten Nachrichten über den P2P-Kanal nach. Hält zugleich das
// server-seitige Rate-Limit von /push/wakeup (5/min pro Absender) locker ein.
const MESSAGE_WAKEUP_THROTTLE_MS = 60_000;
const lastMessageWakeupByTarget = new Map<string, number>();

/**
 * Weckt den Empfänger einer neuen Nachricht, wenn die Live-Zustellung über den
 * P2P-Kanal nicht griff (Empfänger offline / App geschlossen) — Aufgabe 350c.
 * Schickt nur ein inhaltsfreies Wecksignal an /push/wakeup; die Nachricht selbst
 * fließt weiter ausschließlich über den verschlüsselten P2P-Kanal (Pending-Queue
 * + Flush beim Reconnect, App.tsx/use-p2p-handlers). KEIN Inhalt, kein
 * Absendername an den Push-Vermittler (Datenschutz 350a).
 *
 * Best-effort und pro Empfänger gedrosselt — Fehler werden geschluckt, das
 * Wecken ist optional (der P2P-Catch-up läuft unabhängig).
 */
export async function sendMessageWakeup(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
): Promise<void> {
  const now = Date.now();
  const last = lastMessageWakeupByTarget.get(targetDeviceId) ?? 0;
  if (now - last < MESSAGE_WAKEUP_THROTTLE_MS) return;
  lastMessageWakeupByTarget.set(targetDeviceId, now);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/wakeup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        signature,
        timestamp,
      }),
    });
  } catch {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
  }
}
