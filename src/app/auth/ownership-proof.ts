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
import { getSigningKey } from '@/app/auth/identity';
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
  // 2955bq: the session proof goes with it (same reasons).
  sessionCached = null;
  sessionInFlight = null;
  sessionGeneration++;
}

// ── 2955bq: the proof bound to ONE line ─────────────────────────────────────
//
// The proof above (`<id>auth<ts>`) is not bound to a connection: seen once, it
// could be replayed on another line for five minutes, and the `frame_key`
// beside it was unsigned. Signing a fresh proof per line would be a touch per
// line for a WebAuthn or keystore identity. So two steps:
//  1. The identity signs a session key ONCE (cached like the proof above, four
//     minutes): `aregoland/ws-session/v1|<id>|<x>|<y>|<ts>`. The session key is
//     a fresh software key pair of this app run; its private part is not
//     extractable and never leaves the device.
//  2. Per line the app asks the server for a nonce (`auth_challenge_request` →
//     `auth_challenge`) and the session key signs it, silently:
//     `aregoland/ws-bind/v1|<id>|<nonce>|<purpose>|<frame_key>`.
// The server checks both (`verifyLineSessionProof` in server.js). A captured
// frame carries its own line's nonce and proves nothing on another line.

/** How long a line waits for the server's nonce before it falls back. */
const LINE_NONCE_WAIT_MS = 3_000;

/** What a line is bound for: the login of a line or a room join on it. */
export type LinePurpose = 'auth' | 'join';

/** The proof fields an `auth` or `join` frame carries. */
export interface LineProofFields {
  deviceId: string;
  publicKeyJwk: unknown;
  signature: string;
  timestamp: string;
  /** 3 = session proof bound to this line (see above); absent = legacy. */
  auth_v?: number;
  session_jwk?: JsonWebKey;
  binding?: string;
}

interface SessionProof {
  deviceId: string;
  publicKeyJwk: unknown;
  /** Identity signature over the ws-session string. */
  signature: string;
  timestamp: string;
  sessionJwk: JsonWebKey;
  sessionKey: CryptoKey;
}

let sessionKeyPair: Promise<{ key: CryptoKey; jwk: JsonWebKey }> | null = null;
/** The session key of this app run — made once, kept in memory only. */
function sessionKeyOfThisRun(): Promise<{ key: CryptoKey; jwk: JsonWebKey }> {
  if (!sessionKeyPair) {
    const made = (async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
      return { key: pair.privateKey, jwk: { kty: full.kty, crv: full.crv, x: full.x, y: full.y } };
    })();
    sessionKeyPair = made;
    made.catch(() => { if (sessionKeyPair === made) sessionKeyPair = null; });
  }
  return sessionKeyPair;
}

let sessionCached: SessionProof | null = null;
let sessionInFlight: { deviceId: string; run: Promise<SessionProof | null> } | null = null;
let sessionGeneration = 0;

/** The identity's signature over this run's session key — cached, one touch per four minutes. */
async function getSessionProof(identity: UserIdentity): Promise<SessionProof | null> {
  const fresh = sessionCached && sessionCached.deviceId === identity.deviceId
    && Math.abs(Date.now() - Number(sessionCached.timestamp)) <= PROOF_MAX_AGE_MS;
  if (fresh) return sessionCached;
  if (sessionInFlight && sessionInFlight.deviceId === identity.deviceId) return sessionInFlight.run;
  const myGeneration = sessionGeneration;
  const deviceId = identity.deviceId;
  const entry: { deviceId: string; run: Promise<SessionProof | null> } = { deviceId, run: Promise.resolve(null) };
  entry.run = (async () => {
    try {
      const session = await sessionKeyOfThisRun();
      const timestamp = Date.now().toString();
      const signature = await signData(getSigningKey(identity),
        `aregoland/ws-session/v1|${deviceId}|${session.jwk.x}|${session.jwk.y}|${timestamp}`);
      const proof: SessionProof = {
        deviceId, publicKeyJwk: identity.publicKeyJwk, signature, timestamp,
        sessionJwk: session.jwk, sessionKey: session.key,
      };
      if (myGeneration === sessionGeneration) sessionCached = proof;
      return proof;
    } catch (err) {
      console.warn('[ownership-proof] session key could not be signed', err);
      return null;
    } finally {
      if (sessionInFlight === entry) sessionInFlight = null;
    }
  })();
  // Already settled (failed before the first await)? Then `finally` has run.
  sessionInFlight = entry;
  void entry.run.then(() => { if (sessionInFlight === entry) sessionInFlight = null; });
  return entry.run;
}

const lineNonces = new WeakMap<WebSocket, Promise<string | null>>();

/**
 * The nonce the server issued for THIS line — asked once per line
 * (`auth_challenge_request`), then from memory. null when the line is not
 * open, closes, or the server does not answer within LINE_NONCE_WAIT_MS (a
 * server or stand-in that does not know the challenge); then asked again next
 * time. Heard with `addEventListener`: the lines keep their own `onmessage`,
 * which ignores the `auth_challenge` frame.
 */
function lineNonce(ws: WebSocket): Promise<string | null> {
  const known = lineNonces.get(ws);
  if (known) return known;
  const asked = new Promise<string | null>((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string' || !e.data.includes('auth_challenge')) return;
      try {
        const msg = JSON.parse(e.data) as { type?: unknown; nonce?: unknown };
        if (msg?.type === 'auth_challenge' && typeof msg.nonce === 'string'
          && msg.nonce.length > 0 && msg.nonce.length <= 64) finish(msg.nonce);
      } catch { /* not ours */ }
    };
    const onClose = () => finish(null);
    function finish(nonce: string | null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.removeEventListener('message', onMessage);
        ws.removeEventListener('close', onClose);
      } catch { /* a line without listeners */ }
      resolve(nonce);
    }
    // Any failure here (a line without listeners, a closed line) ends in null:
    // the caller then sends the legacy proof instead of none at all.
    try {
      if (ws.readyState !== WebSocket.OPEN) { finish(null); return; }
      timer = setTimeout(() => finish(null), LINE_NONCE_WAIT_MS);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
    } catch { finish(null); }
  });
  lineNonces.set(ws, asked);
  void asked.then((n) => { if (!n && lineNonces.get(ws) === asked) lineNonces.delete(ws); });
  return asked;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * The proof for an `auth` or `join` frame on `ws`, bound to that line (see
 * above). Without a nonce from the server (an older server, a stand-in) the
 * legacy proof goes out — the server still accepts it for a short window
 * (2955bs drops it). null when nothing could be signed (touch cancelled, no
 * key); the caller treats it as a missing proof, as before.
 */
export async function getLineProof(
  ws: WebSocket,
  identity: UserIdentity | null,
  purpose: LinePurpose,
  frameKeyHex = '',
): Promise<LineProofFields | null> {
  if (!identity?.deviceId) return null;
  const nonce = await lineNonce(ws);
  if (nonce) {
    const session = await getSessionProof(identity);
    if (!session) return null;
    try {
      const data = `aregoland/ws-bind/v1|${session.deviceId}|${nonce}|${purpose}|${frameKeyHex}`;
      const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.sessionKey, new TextEncoder().encode(data));
      return {
        deviceId: session.deviceId,
        publicKeyJwk: session.publicKeyJwk,
        signature: session.signature,
        timestamp: session.timestamp,
        auth_v: 3,
        session_jwk: session.sessionJwk,
        binding: bytesToBase64(new Uint8Array(sig)),
      };
    } catch (err) {
      console.warn('[ownership-proof] line binding could not be signed', err);
      return null;
    }
  }
  const legacy = await getOwnershipProof(identity);
  return legacy
    ? { deviceId: legacy.deviceId, publicKeyJwk: legacy.publicKeyJwk, signature: legacy.signature, timestamp: legacy.timestamp }
    : null;
}
