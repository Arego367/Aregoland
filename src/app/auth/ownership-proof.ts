/**
 * Der Eigentums-Nachweis dieses Geräts — EINMAL für die ganze App (1378).
 *
 * WAS ER IST: eine Signatur über `<Kennung>auth<Zeitstempel>`, geleistet mit dem
 * Geräte-Schlüssel. Die Aregoland-Kennung IST der Fingerabdruck dieses
 * Schlüssels (96 Bit, `deriveDeviceIdFromJwk`), der Nachweis zertifiziert sich
 * also selbst: der Server braucht dafür nichts Gespeichertes. Er prüft ihn im
 * `auth`-Handshake (287/288) und seit 1378 auch am `join` eines Paar-Raums.
 *
 * WARUM AN EINER STELLE: Das Unterschreiben ist nicht immer still. Bei einer
 * WebAuthn- oder Android-Keystore-Identität verlangt jede Signatur ein Antippen
 * (`requiresTouchToSign`), und die App baut beim Start mehrere Leitungen
 * gleichzeitig auf — Inbox, Haus, und seit 1378 die gemeinsame Signaling-Leitung.
 * Drei eigene Zwischenspeicher hießen bis zu drei Fingerabdruck-Abfragen im
 * selben Wimpernschlag. Mit einem gemeinsamen Speicher ist es eine, und die
 * übrigen Leitungen nehmen dieselbe Unterschrift mit.
 *
 * Der Speicher hängt an der KENNUNG: wechselt die Identität, wird er verworfen,
 * statt eine fremde Unterschrift weiterzureichen.
 *
 * Das Alter wird als BETRAG gerechnet, nicht als Differenz. Springt die Uhr des
 * Geräts zurück, wäre die Differenz negativ und der Stempel gälte für immer als
 * frisch — der Server rechnet aber ebenfalls mit dem Betrag und wiese ihn ab.
 * Das Ergebnis wäre ein Konto, das sich bis zum nächsten App-Start an keine
 * Leitung mehr anmelden kann.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey, requiresTouchToSign } from '@/app/auth/identity';
import { signData } from '@/app/auth/crypto';

export interface OwnershipProof {
  /** Die Kennung, für die dieser Nachweis gilt. */
  deviceId: string;
  /** Der selbst-zertifizierende öffentliche Schlüssel (Fingerabdruck = Kennung). */
  publicKeyJwk: unknown;
  /** Signatur über `<deviceId>auth<timestamp>`, base64 (oder `WA1:`-Umschlag). */
  signature: string;
  /** Millisekunden als Text — der Server nimmt ±5 Minuten an. */
  timestamp: string;
}

/**
 * Der Server nimmt einen Zeitstempel bis ±5 Minuten an; wir frischen bei 4
 * Minuten auf und haben damit eine Minute Luft für Laufzeit und Uhr-Drift.
 */
const PROOF_MAX_AGE_MS = 4 * 60 * 1000;

let cached: OwnershipProof | null = null;
/**
 * Läuft gerade eine Unterschrift? Mehrere Leitungen gehen im selben Wimpernschlag
 * auf; ohne diese Klammer sähen alle den leeren Speicher und signierten
 * gleichzeitig. Bei einem Schlüssel mit Antippen heißt das überlappende
 * Abfragen — die zweite bricht ab, und wer auf sie gewartet hat, macht still zu.
 */
let inFlight: Promise<OwnershipProof | null> | null = null;

function isFresh(proof: OwnershipProof | null, deviceId: string): boolean {
  if (!proof || proof.deviceId !== deviceId) return false;
  return Math.abs(Date.now() - Number(proof.timestamp)) <= PROOF_MAX_AGE_MS;
}

/**
 * Den Nachweis holen — aus dem Speicher, oder frisch unterschrieben.
 *
 * Gibt `null` zurück, wenn das Unterschreiben scheitert (Fingerabdruck
 * abgebrochen, Schlüssel weg). Was daraus folgt, entscheidet der Aufrufer: die
 * Haus-Leitung kommt dann gar nicht zustande (**S10**), die Inbox meldet sich
 * bewusst unbewiesen an (sie will erreichbar bleiben), und ein Paar-Raum wird
 * vom Server abgewiesen — sichtbar, nicht still.
 */
export async function getOwnershipProof(identity: UserIdentity | null): Promise<OwnershipProof | null> {
  if (!identity?.deviceId) return null;
  if (isFresh(cached, identity.deviceId)) return cached;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const timestamp = Date.now().toString();
      const signature = await signData(getSigningKey(identity), identity.deviceId + 'auth' + timestamp);
      cached = {
        deviceId: identity.deviceId,
        publicKeyJwk: identity.publicKeyJwk,
        signature,
        timestamp,
      };
      return cached;
    } catch (err) {
      // Nicht stumm: ohne Nachweis kommt weder eine Haus-Leitung noch ein
      // Paar-Raum zustande — der Chat bliebe einfach leer. Ohne diese Zeile
      // stünde dazu nirgends etwas.
      console.warn('[ownership-proof] Eigentums-Nachweis konnte nicht unterschrieben werden', err);
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/**
 * Den gemerkten Nachweis wegwerfen — nach einer Ablehnung durch den Server, beim
 * „Jetzt ausweisen" aus dem stehenden Hinweis, beim Identitäts-Wechsel und in
 * Tests. Ohne das liefe der nächste Anlauf in denselben alten Stempel, und ein
 * Antippen käme nie.
 */
export function resetOwnershipProof(): void {
  cached = null;
  inFlight = null;
}

/** 2955 (D): how long the inbox line waits for the server's nonce. */
const AUTH_CHALLENGE_WAIT_MS = 3_000;

/** The proof fields of a WS `auth` frame. */
export interface WsAuthProof {
  signature: string;
  timestamp: string;
  /** 2 = bound to this line's nonce and the frame key (see below). */
  auth_v?: number;
}

/**
 * Asks the server for this line's nonce (`auth_challenge_request` →
 * `auth_challenge`). null after AUTH_CHALLENGE_WAIT_MS (a server that does not
 * know the challenge yet) or when the line closes.
 */
function requestAuthChallenge(ws: WebSocket): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (nonce: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.removeEventListener('message', onMessage);
        ws.removeEventListener('close', onClose);
      } catch { /* a line without listeners */ }
      resolve(nonce);
    };
    const onMessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string' || !e.data.includes('auth_challenge')) return;
      try {
        const msg = JSON.parse(e.data) as { type?: unknown; nonce?: unknown };
        if (msg?.type === 'auth_challenge' && typeof msg.nonce === 'string'
          && msg.nonce.length > 0 && msg.nonce.length <= 64) finish(msg.nonce);
      } catch { /* not ours */ }
    };
    const onClose = () => finish(null);
    const timer = setTimeout(() => finish(null), AUTH_CHALLENGE_WAIT_MS);
    // Any failure here (a line without listeners, a closed line) ends in null:
    // the caller then sends the legacy proof instead of no `auth` at all.
    try {
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
    } catch { finish(null); }
  });
}

/**
 * 2955 (D, design of 2943): the proof for the `auth` of ONE line. The cached
 * proof above (`<id>auth<ts>`) is not bound to a connection — seen once, it
 * could be replayed on another line for minutes, and the `frame_key` beside it
 * was not signed. This one signs
 * `aregoland/ws-auth/v2|<id>|<ts>|<nonce>|<frame_key>` with the nonce the
 * server issued for this line.
 *
 * Not for a key that needs a touch per signature (`requiresTouchToSign`): a
 * fresh signature per line would be a fingerprint prompt on every reconnect.
 * Such an identity — and any line where the challenge does not come (older
 * server) or signing fails — sends the cached legacy proof, which the server
 * still accepts.
 */
export async function getLineAuthProof(
  ws: WebSocket,
  identity: UserIdentity | null,
  frameKeyHex: string,
): Promise<WsAuthProof | null> {
  if (identity?.deviceId && !requiresTouchToSign(identity)) {
    const nonce = await requestAuthChallenge(ws);
    if (nonce) {
      try {
        const timestamp = Date.now().toString();
        const signature = await signData(getSigningKey(identity),
          `aregoland/ws-auth/v2|${identity.deviceId}|${timestamp}|${nonce}|${frameKeyHex}`);
        return { signature, timestamp, auth_v: 2 };
      } catch (err) {
        console.warn('[ownership-proof] line-bound auth proof could not be signed', err);
      }
    }
  }
  const ownership = await getOwnershipProof(identity);
  return ownership ? { signature: ownership.signature, timestamp: ownership.timestamp } : null;
}
