/**
 * Der Eigentums-Nachweis dieses Geräts — EINMAL für die ganze App (1378), seit
 * 2955 an jede Leitung gebunden.
 *
 * WAS ER IST: Der Geräte-Schlüssel (die Aregoland-Kennung IST sein
 * Fingerabdruck, 96 Bit, `deriveDeviceIdFromJwk` — der Nachweis zertifiziert
 * sich selbst, der Server braucht nichts Gespeichertes) unterschreibt EINMAL
 * einen Sitzungs-Schlüssel dieses App-Laufs; der Sitzungs-Schlüssel
 * unterschreibt je Leitung die Zufallszahl, die der Server genau dieser Leitung
 * gegeben hat. Der Server prüft beides im `auth`-Handshake (287/288) und am
 * `join` eines Paar-Raums (1378), `verifyLineSessionProof` in server.js.
 *
 * WARUM AN EINER STELLE: Das Unterschreiben ist nicht immer still. Bei einer
 * WebAuthn-Identität verlangt jede Signatur ein Antippen
 * (`requiresTouchToSign`; der Android-Keystore signiert still, braucht aber ein
 * entsperrtes Handy — 3712), und die App baut beim Start mehrere Leitungen
 * gleichzeitig auf — Inbox, Haus, Anruf und die gemeinsame Signaling-Leitung.
 * Mit dem gemeinsamen Sitzungs-Nachweis ist es EIN Antippen alle vier Minuten;
 * jede Leitung bindet ihn still an sich.
 *
 * Der Speicher hängt an der KENNUNG: wechselt die Identität, wird er verworfen,
 * statt eine fremde Unterschrift weiterzureichen.
 *
 * Das Alter wird als BETRAG gerechnet, nicht als Differenz. Springt die Uhr des
 * Geräts zurück, wäre die Differenz negativ und der Stempel gälte für immer als
 * frisch — der Server rechnet aber ebenfalls mit dem Betrag und wiese ihn ab.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { getSigningKey } from '@/app/auth/signing-key';
import { signData } from '@/app/auth/crypto';

/**
 * Der Server nimmt einen Zeitstempel bis ±5 Minuten an; wir frischen bei 4
 * Minuten auf und haben damit eine Minute Luft für Laufzeit und Uhr-Drift.
 */
const PROOF_MAX_AGE_MS = 4 * 60 * 1000;

/**
 * Den gemerkten Nachweis wegwerfen — nach einer Ablehnung durch den Server, beim
 * „Jetzt ausweisen" aus dem stehenden Hinweis, beim Identitäts-Wechsel und in
 * Tests. Ohne das liefe der nächste Anlauf in denselben alten Stempel, und ein
 * Antippen käme nie.
 */
export function resetOwnershipProof(): void {
  sessionCached.clear();
  sessionInFlight.clear();
  sessionGeneration++;
}

// ── 2955: the proof bound to ONE line ───────────────────────────────────────
//
// The former proof (`<id>auth<ts>`) was not bound to a connection: seen once,
// it could be replayed on another line for five minutes, and the `frame_key`
// beside it was unsigned. Signing a fresh proof per line would be a touch per
// line for a WebAuthn or keystore identity. So two steps:
//  1. The identity signs a session key ONCE (cached for four
//     minutes): `aregoland/ws-session/v1|<id>|<x>|<y>|<ts>`. The session key is
//     a fresh software key pair of this app run; its private part is not
//     extractable and never leaves the device.
//  2. Per line the app asks the server for a nonce (`auth_challenge_request` →
//     `auth_challenge`) and the session key signs it, silently:
//     `aregoland/ws-bind/v1|<id>|<nonce>|<purpose>|<frame_key>`.
// The server checks both (`verifyLineSessionProof` in server.js). A captured
// frame carries its own line's nonce and proves nothing on another line.

/**
 * How long a line waits for the server's nonce before it falls back.
 * 3644: was 3 s. The server answers at once, but on a fresh start of a slow
 * page (the hot test iPhone) the main thread is busy for seconds; the answer
 * then stood in the queue behind the already expired timer, and the line
 * logged in without a proof — no session for many minutes.
 */
const LINE_NONCE_WAIT_MS = 10_000;

/** What a line is bound for: the login of a line or a room join on it. */
export type LinePurpose = 'auth' | 'join';

/** The proof fields an `auth` or `join` frame carries. */
export interface LineProofFields {
  deviceId: string;
  publicKeyJwk: unknown;
  signature: string;
  timestamp: string;
  /** 3 = session proof bound to this line (see above). */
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

// 3301 (H2): one entry per own identity (device id). A Haus line logs in as
// the identity the Haus knows (a profile), the inbox line as the page's — one
// slot for both made each evict the other and cost a fresh signature per line.
const sessionCached = new Map<string, SessionProof>();
const sessionInFlight = new Map<string, { deviceId: string; run: Promise<SessionProof | null> }>();
let sessionGeneration = 0;

/** The identity's signature over this run's session key — cached, one touch per four minutes. */
async function getSessionProof(identity: UserIdentity): Promise<SessionProof | null> {
  const cached = sessionCached.get(identity.deviceId);
  if (cached && Math.abs(Date.now() - Number(cached.timestamp)) <= PROOF_MAX_AGE_MS) return cached;
  const flying = sessionInFlight.get(identity.deviceId);
  if (flying) return flying.run;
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
      if (myGeneration === sessionGeneration) sessionCached.set(deviceId, proof);
      return proof;
    } catch (err) {
      console.warn('[ownership-proof] session key could not be signed', err);
      return null;
    } finally {
      if (sessionInFlight.get(deviceId) === entry) sessionInFlight.delete(deviceId);
    }
  })();
  // Already settled (failed before the first await)? Then `finally` has run.
  sessionInFlight.set(deviceId, entry);
  void entry.run.then(() => { if (sessionInFlight.get(deviceId) === entry) sessionInFlight.delete(deviceId); });
  return entry.run;
}

const lineNonces = new WeakMap<WebSocket, Promise<string | null>>();

/**
 * The nonce the server issued for THIS line — asked once per line
 * (`auth_challenge_request`), then from memory. null when the line is not
 * open, closes, or the server does not answer within LINE_NONCE_WAIT_MS; then
 * asked again next time. Heard with `addEventListener`: the lines keep their own `onmessage`,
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
    // Any failure here (a line without listeners, a closed line) ends in null.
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
 * above). null when the line got no nonce or nothing could be signed (touch
 * cancelled, no key); the caller treats it as a missing proof.
 */
export async function getLineProof(
  ws: WebSocket,
  identity: UserIdentity | null,
  purpose: LinePurpose,
  frameKeyHex = '',
): Promise<LineProofFields | null> {
  if (!identity?.deviceId) return null;
  const nonce = await lineNonce(ws);
  // No nonce (the line closed, the server did not answer): no proof — the
  // server refuses anything not bound to the line (2955bs).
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
  return null;
}

/**
 * 3301 (F6): the proof of a FURTHER own identity on a line that already proved
 * its own (`auth_identity`). Same two steps as {@link getLineProof} — the
 * identity signs this run's session key, the session key signs the line's
 * nonce — with the purpose `auth-identity`. The identity's key is a software
 * key from the identity key store (`identities/keys.ts`); it is signed fresh
 * each time, nothing is cached beside the main identity's proof.
 */
export async function getIdentityLineProof(
  ws: WebSocket,
  identity: { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey },
): Promise<LineProofFields | null> {
  const nonce = await lineNonce(ws);
  if (!nonce || !identity.deviceId) return null;
  try {
    const session = await sessionKeyOfThisRun();
    const timestamp = Date.now().toString();
    const signature = await signData({ keyType: 'jwk', privateKeyJwk: identity.privateKeyJwk },
      `aregoland/ws-session/v1|${identity.deviceId}|${session.jwk.x}|${session.jwk.y}|${timestamp}`);
    const data = `aregoland/ws-bind/v1|${identity.deviceId}|${nonce}|auth-identity|`;
    const binding = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.key, new TextEncoder().encode(data));
    return {
      deviceId: identity.deviceId,
      publicKeyJwk: identity.publicKeyJwk,
      signature,
      timestamp,
      auth_v: 3,
      session_jwk: session.jwk,
      binding: bytesToBase64(new Uint8Array(binding)),
    };
  } catch (err) {
    console.warn('[ownership-proof] identity line proof could not be signed', err);
    return null;
  }
}
