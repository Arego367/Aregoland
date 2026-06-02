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
  aregolandId: string,
  signingKey: SigningKey,
  token: string,
  provider: 'fcm',
): Promise<void> {
  const timestamp = new Date().toISOString();
  const dataToSign = aregolandId + token + timestamp;
  const signature = await signData(signingKey, dataToSign);

  const resp = await fetch(`${SIGNALING_BASE_URL}/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ arego_id: aregolandId, token, provider, signature, timestamp }),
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
  aregolandId: string,
  signingKey: SigningKey,
  targetAregolandId: string,
  room: string,
  permit?: unknown,
): Promise<void> {
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = aregolandId + targetAregolandId + room + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aregoland_id: aregolandId,
        target_aregoland_id: targetAregolandId,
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
  aregolandId: string,
  signingKey: SigningKey,
  targetAregolandId: string,
): Promise<void> {
  const now = Date.now();
  const last = lastMessageWakeupByTarget.get(targetAregolandId) ?? 0;
  if (now - last < MESSAGE_WAKEUP_THROTTLE_MS) return;
  lastMessageWakeupByTarget.set(targetAregolandId, now);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = aregolandId + targetAregolandId + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/wakeup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        aregoland_id: aregolandId,
        target_aregoland_id: targetAregolandId,
        signature,
        timestamp,
      }),
    });
  } catch {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
  }
}
