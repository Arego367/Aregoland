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
import { logDiag } from '@/app/lib/diagnostics';
import { diagErrorName } from '@/app/lib/diag-error';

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
  signRefusedAt.clear();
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
  // 4117: the signature failed a moment ago (a locked phone) — the kept proof
  // serves the rest of the join wave without asking the key again per room.
  const refusedAt = signRefusedAt.get(identity.deviceId);
  if (refusedAt !== undefined && Date.now() - refusedAt < SIGN_RETRY_AFTER_REFUSAL_MS) {
    const kept = await keptSessionProof(identity);
    if (kept) return kept;
  }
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
      signRefusedAt.delete(deviceId);
      void keepSessionProof(proof);
      for (const heard of signedHandlers) { try { heard(deviceId); } catch (err) { console.warn('[ownership-proof] signed handler failed', err); } }
      return proof;
    } catch (err) {
      // 4117: a phone woken by a push while locked cannot sign with its
      // keystore key (3712), a passkey account not without a touch. Then the
      // proof kept at the last signature proves the line, as long as the
      // server still takes it.
      signRefusedAt.set(deviceId, Date.now());
      logDiag('connection', 'Unterschrift nicht möglich', `fehler=${errorName(err)}`);
      const kept = await keptSessionProof(identity, true);
      if (kept) return kept;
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

// ── 4117: the session proof kept across a locked phone ───────────────────────
//
// A push wakes a locked phone to take what waits for it. The keystore key signs
// only on an unlocked phone (3712), so the woken app could not make a session
// proof: the server refused every room join, the sender's queue found nobody on
// the line, and a contact on a single phone got nothing until both people had
// the app open at the same moment (4117: photos in a group never reached Mia,
// while hers reached the sender's second device at once).
//
// So the last session proof is kept WITH its session key in its own IndexedDB
// database. The key is non-extractable: IndexedDB keeps a `CryptoKey` by
// structured clone with that flag, so this origin can use it and nobody can
// read it out (`media-at-rest.ts`, the same reasoning). It is used only when a
// fresh signature fails. What proves the line stays fresh: the kept key signs
// this line's nonce. The server takes a session signature up to
// `WS_SESSION_CERT_MAX_AGE_MS` (7 days) old (server.js); here it is used up to
// an hour short of that. One record per own identity; it goes with the account
// (`deleteDatabasesExcept`) and is never handed over (`HANDOVER_SKIPPED_DBS`).

const KEPT_DB = 'aregoland-ws-session';
const KEPT_DB_VERSION = 1;
const KEPT_STORE = 'proofs';
const KEPT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000;
/** The server's tolerance for a clock ahead (server.js `WS_SESSION_CERT_MAX_AHEAD_MS`). */
const KEPT_MAX_AHEAD_MS = 5 * 60 * 1000;
/** After a refused signature, the kept proof serves this long before the key is asked again. */
const SIGN_RETRY_AFTER_REFUSAL_MS = 30_000;

const signRefusedAt = new Map<string, number>();

// ── 5530z: a line that may never ask for a touch ─────────────────────────────
//
// The line to a house's node opens in the background, one per house. For a key
// that asks for a touch (`requiresTouchToSign`) it takes the session proof the
// person's own touch made for our server's line — from this run's memory or the
// kept record — for as long as a server takes it (7 days, the node as well),
// and never signs one itself.

// `requiresTouchToSign` itself stays out: the browser extension builds on this
// file, and a value from identity.ts would pull the account's code into it.
const asksForTouch = (identity: UserIdentity): boolean => identity.keyType === 'webauthn';

const signedHandlers = new Set<(deviceId: string) => void>();
/** Runs each time an identity signed a fresh session proof (a silent line that had none can log in now). */
export function onSessionProofSigned(handler: (deviceId: string) => void): () => void {
  signedHandlers.add(handler);
  return () => { signedHandlers.delete(handler); };
}

/** The session proof without a touch: a silent key signs as always, a touch key gives only what it signed before. */
async function silentSessionProof(identity: UserIdentity): Promise<SessionProof | null> {
  if (!asksForTouch(identity)) return getSessionProof(identity);
  const cached = sessionCached.get(identity.deviceId);
  if (cached) {
    const age = Date.now() - Number(cached.timestamp);
    if (age <= KEPT_MAX_AGE_MS && age >= -KEPT_MAX_AHEAD_MS) return cached;
  }
  return keptSessionProof(identity);
}

/** Can this identity prove a line right now without asking for a touch? */
export async function canProveSilently(identity: UserIdentity): Promise<boolean> {
  return !asksForTouch(identity) || !!await silentSessionProof(identity);
}

interface KeptSessionRecord {
  deviceId: string;
  publicKeyJwk: unknown;
  signature: string;
  timestamp: string;
  sessionJwk: JsonWebKey;
  sessionKey: CryptoKey;
}

function openKeptDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(KEPT_DB, KEPT_DB_VERSION);
    req.onblocked = () => reject(new Error('ws_session_db_blocked'));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEPT_STORE)) db.createObjectStore(KEPT_STORE, { keyPath: 'deviceId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? 'idb_open_error');
  });
}

async function keepSessionProof(proof: SessionProof): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openKeptDb();
    const record: KeptSessionRecord = {
      deviceId: proof.deviceId, publicKeyJwk: proof.publicKeyJwk, signature: proof.signature,
      timestamp: proof.timestamp, sessionJwk: proof.sessionJwk, sessionKey: proof.sessionKey,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEPT_STORE, 'readwrite');
      tx.objectStore(KEPT_STORE).put(record);
      tx.oncomplete = () => resolve();
      // 5906c: an abort without a reason has `tx.error === null` (WebKit drops
      // the connection when the app goes to the background) — named, not „null“.
      tx.onerror = () => reject(tx.error ?? 'idb_tx_error');
      tx.onabort = () => reject(tx.error ?? 'idb_tx_aborted');
    });
    db.close();
  } catch (err) {
    // Not kept: the next locked wake proves nothing, as before.
    console.warn('[ownership-proof] session proof could not be kept', err);
    logDiag('connection', 'Nachweis nicht abgelegt', `fehler=${errorName(err)}`);
  }
}

/**
 * The kept proof of this identity, if the server still takes it.
 *
 * 3536v: with `say`, the outcome is one diag line — diagnose #159 (31.10.) had a
 * call on a locked phone whose first join wave was refused `proof_required`
 * although this path existed, and nothing said whether a proof was kept, too
 * old, for another key, or unreadable.
 */
async function keptSessionProof(identity: UserIdentity, say = false): Promise<SessionProof | null> {
  const note = (outcome: string) => {
    if (say) logDiag('connection', 'Nachweis aus der Ablage', outcome);
  };
  if (typeof indexedDB === 'undefined') { note('keine Ablage (kein IndexedDB)'); return null; }
  try {
    const db = await openKeptDb();
    const record = await new Promise<KeptSessionRecord | undefined>((resolve, reject) => {
      const req = db.transaction(KEPT_STORE, 'readonly').objectStore(KEPT_STORE).get(identity.deviceId);
      req.onsuccess = () => resolve(req.result as KeptSessionRecord | undefined);
      req.onerror = () => reject(req.error ?? 'idb_read_error');
    });
    db.close();
    if (!record) { note('keiner abgelegt'); return null; }
    if (!(record.sessionKey instanceof CryptoKey)) { note('abgelegt, Schlüssel unlesbar'); return null; }
    // The key the identity holds now: a proof kept for another key proves nothing.
    if (JSON.stringify(record.publicKeyJwk) !== JSON.stringify(identity.publicKeyJwk)) { note('abgelegt für einen anderen Schlüssel'); return null; }
    const age = Date.now() - Number(record.timestamp);
    if (!Number.isFinite(age) || age > KEPT_MAX_AGE_MS || age < -KEPT_MAX_AHEAD_MS) {
      note(`abgelegt, zu alt alter=${ageText(age)}`);
      return null;
    }
    note(`benutzt alter=${ageText(age)}`);
    return {
      deviceId: record.deviceId, publicKeyJwk: record.publicKeyJwk, signature: record.signature,
      timestamp: record.timestamp, sessionJwk: record.sessionJwk, sessionKey: record.sessionKey,
    };
  } catch (err) {
    note(`Ablage nicht lesbar fehler=${errorName(err)}`);
    return null;
  }
}

/** A clock age for a diag line — minutes up to two hours, then hours. */
function ageText(ms: number): string {
  if (!Number.isFinite(ms)) return '?';
  const min = Math.round(ms / 60_000);
  return Math.abs(min) < 120 ? `${min} min` : `${Math.round(min / 60)} h`;
}

/** The name of an error, never its message (a diag line carries no content; 5906c: lib/diag-error.ts). */
export const errorName = diagErrorName;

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
  /** 5530z: never ask for a touch (`silentSessionProof`). */
  opts: { silent?: boolean } = {},
): Promise<LineProofFields | null> {
  return boundProof(ws, identity, (id, nonce) => `aregoland/ws-bind/v1|${id}|${nonce}|${purpose}|${frameKeyHex}`, opts);
}

/**
 * 5530ey: the proof a GUEST OF A HOUSE'S CALL gives that house's node
 * (house-line.ts `openGuestLine`). The node's address came with a ring, so the
 * far side may be anybody's server. It must not get the string above: it could
 * hand on a nonce of OUR server and be logged in there as this device. This one
 * has a prefix of its own that our server never accepts, and names the node and
 * the address dialled, so no other node takes it either
 * (`verifyGuestLineProof`, daemon/house-line-server.js).
 */
export async function getGuestLineProof(
  ws: WebSocket,
  identity: UserIdentity | null,
  door: { nodeId: string; url: string },
): Promise<LineProofFields | null> {
  return boundProof(ws, identity, (id, nonce) => `aregoland/house-guest-bind/v1|${id}|${door.nodeId}|${door.url}|${nonce}`, { silent: true });
}

/** Both proofs above: this run's session key signs `text` over the line's nonce. */
async function boundProof(
  ws: WebSocket,
  identity: UserIdentity | null,
  text: (deviceId: string, nonce: string) => string,
  opts: { silent?: boolean },
): Promise<LineProofFields | null> {
  if (!identity?.deviceId) return null;
  const nonce = await lineNonce(ws);
  // No nonce (the line closed, the server did not answer): no proof — the
  // server refuses anything not bound to the line (2955bs).
  if (nonce) {
    const session = await (opts.silent ? silentSessionProof(identity) : getSessionProof(identity));
    if (!session) return null;
    try {
      const data = text(session.deviceId, nonce);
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
