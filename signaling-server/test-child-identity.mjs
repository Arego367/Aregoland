// Test-Helfer: erzeugt eine selbst-zertifizierende Kind-Identität (ECDSA-P-256)
// und signiert eine /child-link-Anfrage genau wie der Client (QRCodeScreen /
// FamilyTab). Die Aregoland-ID ist der SHA-256-Fingerabdruck des Public-Keys —
// Spiegelbild von src/app/auth/crypto.ts und deriveDeviceIdFromJwk in
// server.js. Aufgabe 374: Standard-Breite ist die volle 12-Byte-Form (96 Bit,
// 24 Hex). Mit dem Wegfall des Server-Schlüssel-Ankers (374) sind die kurzen
// 48-Bit-IDs abgeschaltet — nur noch 96 Bit zertifizieren sich selbst. Tests, die
// die Ablehnung kurzer IDs prüfen, erzeugen die 6-Byte-Form explizit mit
// `makeIdentity({ idBytes: 6 })`.
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';

const { subtle } = webcrypto;
const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');

// Formatiert die ersten `idBytes` des Hashes als Aregoland-ID. 6 Bytes ergeben
// die Alt-Form AC-XXXX-XXXXXXXX (2+4 Bytes); ab 329a gruppiert die volle Form
// in 2-Byte-Blöcke (AC-XXXX-XXXX-…), wie der Client (formatDeviceId).
function formatDeviceId(hash, idBytes) {
  if (idBytes === 6) return `AC-${toHex(hash.slice(0, 2))}-${toHex(hash.slice(2, 6))}`;
  const groups = [];
  for (let i = 0; i < idBytes; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

export async function makeChildIdentity({ idBytes = 12 } = {}) {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', kp.publicKey);
  const raw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
  const id = formatDeviceId(hash, idBytes);
  return { id, jwk, priv: kp.privateKey };
}

// Generischer Alias — eine selbst-zertifizierende Identität (Erwachsener oder
// Kind) ist kryptografisch dasselbe: ein ECDSA-P-256-Schlüsselpaar, dessen
// Fingerabdruck die Aregoland-ID ist.
export const makeIdentity = makeChildIdentity;

// Aufgabe 329a: neue 12-Byte-ID (96 Bit, 24 Hex) wie sie der Client ab 329a für
// frische Konten erzeugt.
export const makeIdentityWide = () => makeChildIdentity({ idBytes: 12 });

// Aufgabe 374: Bringt eine Identität per WS-Login ONLINE und hält die Verbindung
// offen. Der Server hält keinen Schlüssel-Vorrat mehr — er prüft jede signierte
// (HTTP-)Anfrage gegen den LIVE im WS-Login bewiesenen, nur im Arbeitsspeicher an
// die offene Verbindung gebundenen Identitäts-Schlüssel. In Produktion hält die
// App diese WS-Verbindung dauerhaft offen; Tests, die signierte HTTP-Endpoints
// gegen eine Identität aufrufen, müssen sie daher zuvor online bringen und den
// zurückgegebenen Socket bis zum Test-Ende offen halten (am Ende `ws.close()`).
// `port` ist der Test-Port; `identity` hat die Form aus makeIdentity ({id,jwk,priv}).
// `fsk` ist die vom Gerät BEHAUPTETE Stufe. Sie hat seit 1056b keine Wirkung mehr —
// der Server liest die Stufe aus der Datenbank, statt sie vom Client zu übernehmen.
// Das Feld bleibt hier, damit Tests genau das prüfen können (siehe
// fsk-no-self-declaration.smoke.mjs). Braucht ein Test wirklich eine Stufe, kommt
// sie über den Verwalter-Weg (POST /guardian-setting, 0/6) oder über die
// Hand-Freischaltung: `AREGOLAND_ACCOUNT_FSK` beim Server-Start setzen und die
// Identität VOR dem spawn erzeugen (ihre ID muss ja in die Liste).
// `onAuthOk` (optional): bekommt die geparste auth_ok-Nachricht — z.B. um den
// `session_token` abzugreifen, den Endpoints mit Token-gebundenem Verhalten
// (Body-Limit von /space-channel-acl, /space-sync-Auth) als Header verlangen.
// How long online() waits for auth_ok before it throws (2591).
const AUTH_OK_LIMIT_MS = 10_000;
export async function online(port, identity, { watchIds = [], hideOnlineStatus = false, fsk = 18, onAuthOk = null } = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws-signal`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  // 2955: the proof is bound to this line (`lineProof`).
  const proof = await lineProof(ws, identity, 'auth');
  ws.send(JSON.stringify({
    type: 'auth', ...proof,
    watchIds, hideOnlineStatus, fsk_stufe: fsk,
  }));
  // 2591: without auth_ok the identity is not online, and every signed call
  // after it fails somewhere else. So this throws at the cause — on auth_error,
  // on a closed line, or when auth_ok has not come within the limit.
  await new Promise((res, rej) => {
    const fail = (why) => { clearTimeout(t); ws.off('message', onMessage); ws.off('close', onClose); rej(new Error(`online(${identity.id}): ${why}`)); };
    const t = setTimeout(() => fail(`no auth_ok within ${AUTH_OK_LIMIT_MS} ms`), AUTH_OK_LIMIT_MS);
    const onClose = (code) => fail(`line closed before auth_ok (code ${code})`);
    const onMessage = (m) => {
      let msg;
      try { msg = JSON.parse(m.toString()); } catch { return; }
      if (msg.type === 'auth_error') { fail(`auth_error ${msg.error ?? ''}`); return; }
      if (msg.type !== 'auth_ok') return;
      if (typeof onAuthOk === 'function') { try { onAuthOk(msg); } catch {} }
      clearTimeout(t); ws.off('message', onMessage); ws.off('close', onClose); res();
    };
    ws.on('message', onMessage);
    ws.once('close', onClose);
  });
  return ws;
}

// 2955 (E): the owner proof as the app sends it now (`buildWhoamiUrl` in
// src/app/auth/identity.ts) — a POST whose body carries sig, ts and the JWK,
// nothing in the URL. Returns the fetch init. Since 2955br it is the only
// owner proof; a GET with ?sig&ts&pubkey answers like a bare GET.
export async function whoamiOwnerRequest(identity) {
  const ts = Date.now().toString();
  const data = identity.id + 'whoami' + ts;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sig: Buffer.from(sig).toString('base64'), ts, pubkey: identity.jwk }),
  };
}

// 2955 (C) / 2955br: the signed string of a push/call route — mirror of
// `pushSignedStringV2` in server.js: `aregoland/<route>/v2|<field>|<field>|…`.
// The body carries `sig_v: 2`; a request without it is refused (403) since
// 2955br. The field order per route stands at each `verifyPushRequest` call.
export function pushSignedStringV2(route, fields) {
  return `aregoland/${route}/v2|${fields.map((f) => String(f ?? '')).join('|')}`;
}
export async function signPushV2(identity, route, fields) {
  const data = pushSignedStringV2(route, fields);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

/**
 * 1357 — Ein Einmal-Teil in der Form, die `/child-link` verlangt: 12
 * Kleinbuchstaben-Hex. Der Server prüft nur die Form und rechnet ihn in den
 * unterschriebenen String ein; einmalig gemacht wird er auf dem Verwalter-Gerät
 * (`src/app/lib/child-link-tickets.ts`), nicht hier.
 */
export function makeChildLinkTicket() {
  const bytes = new Uint8Array(6);
  webcrypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Liefert den fertigen Body für POST /child-link.
//
// 1353d: Der Endpunkt verlangt ZWEI Unterschriften — die des Kindes (es hat den
// Code gescannt) und die des Verwalters (er hat die Bitte bestätigt). `parent`
// ist darum normalerweise eine ganze Identität ({id, jwk, priv}); dann entsteht
// die Verwalter-Unterschrift hier mit. Wer nur eine ID (String) übergibt oder
// `{ guardian: false }` setzt, bekommt einen Body OHNE Verwalter-Teil — genau
// das, was der Server mit `guardian_confirmation_required` abweist (dafür gibt es
// den Weg).
export async function signChildLink(childIdentity, parent, { guardian = true, ticket = makeChildLinkTicket(), consentFrom = null, consentOverrides = null } = {}) {
  const parentId = typeof parent === 'string' ? parent : parent.id;
  const timestamp = new Date().toISOString();
  // 1357: Der Einmal-Teil hängt hinten dran, durch einen Punkt getrennt —
  // zeichengleich mit `childLinkSignedData` in `server.js` und in
  // `src/app/lib/child-link-pending.ts`.
  const data = childIdentity.id + 'child_link' + parentId + timestamp + '.' + ticket;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, childIdentity.priv, new TextEncoder().encode(data));
  const body = {
    child_id: childIdentity.id,
    parent_id: parentId,
    child_public_key_jwk: childIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    link_ticket: ticket,
  };
  if (guardian && typeof parent === 'object' && parent?.priv) {
    // Der Zeitstempel der Kind-Bitte steckt MIT im signierten String — die
    // Bestätigung gilt damit für genau diese eine Anfrage.
    const guardianTs = new Date().toISOString();
    const gData = parentId + 'child_link_confirm' + childIdentity.id + timestamp + guardianTs;
    const gSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, parent.priv, new TextEncoder().encode(gData));
    body.guardian_signature = Buffer.from(gSig).toString('base64');
    body.guardian_timestamp = guardianTs;
    body.guardian_public_key_jwk = parent.jwk;
  }
  // 1586: Sitzt schon ein Verwalter auf dem Kind-Konto, braucht es SEINE
  // Zustimmung — eine DRITTE Unterschrift. `consentFrom` ist die Identität des
  // vorhandenen Verwalters; `consentOverrides` verbiegt einzelne Felder für die
  // Gegenproben (falscher Empfänger, falscher Zeitstempel, fremder Unterzeichner).
  if (consentFrom?.priv) {
    Object.assign(body, await signChildLinkConsent(consentFrom, childIdentity.id, parentId, timestamp, consentOverrides ?? {}));
  }
  return body;
}

/**
 * 1586 — Die Zustimmung des VORHANDENEN Verwalters als die vier Felder, die
 * `/child-link` erwartet. Zeichengleich mit `childLinkConsentSignedData` in
 * `server.js` und `src/app/lib/child-link-pending.ts`.
 *
 * Die Gegenproben entstehen, indem der Aufrufer hier ANDERE Werte unterschreiben
 * lässt, als im Body stehen (signiert für Verwalter A, gesendet an B → der Server
 * muss ablehnen); `sentGuardianId` verbiegt zusätzlich die gesendete Kennung.
 */
export async function signChildLinkConsent(guardianIdentity, childId, newParentId, childTimestamp, {
  sentGuardianId = null, withKey = true, consentTimestamp = null,
} = {}) {
  const ts = consentTimestamp ?? new Date().toISOString();
  const data = guardianIdentity.id + 'child_link_consent' + childId + newParentId + childTimestamp + ts;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  const out = {
    existing_guardian_id: sentGuardianId ?? guardianIdentity.id,
    existing_guardian_signature: Buffer.from(sig).toString('base64'),
    existing_guardian_timestamp: ts,
  };
  if (withKey) out.existing_guardian_public_key_jwk = guardianIdentity.jwk;
  return out;
}

/**
 * 1586 — Body für `POST /child-remove-co-guardian`: ein Verwalter räumt den
 * PLATZ DES ANDEREN. Spiegelbild von `handleRemoveCoGuardian` (FamilyTab.tsx),
 * signiert über `<child_id>child_remove_co_guardian<target><ts>`.
 *
 * `signedTarget` überschreibt NUR den signierten Teil (Manipulations-Gegenprobe:
 * signiert wird Platz A, gesendet Platz B → muss ablehnen).
 */
export async function signRemoveCoGuardian(guardianIdentity, childId, targetGuardianId, { withKey = true, signedTarget = null } = {}) {
  const timestamp = new Date().toISOString();
  const data = childId + 'child_remove_co_guardian' + (signedTarget ?? targetGuardianId) + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  const body = {
    child_id: childId,
    guardian_id: guardianIdentity.id,
    target_guardian_id: targetGuardianId,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.guardian_public_key_jwk = guardianIdentity.jwk;
  return body;
}

// Aufgabe 417r: Liefert den fertigen Body für POST /child-unlink mit gültiger
// Verwalter-Signatur. Spiegelbild von handleUnlinkChild im Client
// (FamilyTab.tsx): Signatur über `<child_id>child_unlink<ts>`, dazu der
// selbst-zertifizierende Verwalter-Public-Key (guardian_public_key_jwk), damit
// der Server den Eigentümer auch OHNE offene WS-Verbindung bestätigt.
// `withKey: false` lässt den Public-Key weg (Alt-Client / reiner Live-WS-Pfad).
export async function signChildUnlink(guardianIdentity, childId, { withKey = true } = {}) {
  const timestamp = new Date().toISOString();
  const data = childId + 'child_unlink' + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  const body = {
    child_id: childId,
    guardian_id: guardianIdentity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.guardian_public_key_jwk = guardianIdentity.jwk;
  return body;
}

// 2955: the nonce the server gives THIS line (`auth_challenge_request` →
// `auth_challenge`). Works with the test client (`on`/`off`) and a WHATWG
// WebSocket (`addEventListener`). Throws when none comes — a proof without it
// is refused by the server.
export function askLineNonce(ws, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const node = typeof ws.on === 'function';
    const off = () => { if (node) ws.off('message', on); else ws.removeEventListener('message', on); };
    const t = setTimeout(() => { off(); reject(new Error('no auth_challenge on this line')); }, timeoutMs);
    const on = (m) => {
      const raw = node ? m : m.data;
      let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg?.type !== 'auth_challenge' || typeof msg.nonce !== 'string') return;
      clearTimeout(t); off(); resolve(msg.nonce);
    };
    if (node) ws.on('message', on); else ws.addEventListener('message', on);
    ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
  });
}

// 2955: the line-bound session proof (`auth_v: 3`) as the app builds it
// (`getLineProof` in src/app/auth/ownership-proof.ts): the identity signs a
// session key, the session key signs this line's nonce, the purpose ('auth'
// for the handshake, 'join' for a proving join) and the frame key. Returns the
// fields for the frame: { deviceId, publicKeyJwk, signature, timestamp,
// auth_v, session_jwk, binding }. `timestamp` bends the identity's stamp (for
// an expired-proof case).
export async function lineProof(ws, identity, purpose = 'auth', { frameKey = '', timestamp = Date.now().toString(), nonce = null } = {}) {
  const lineNonce = nonce ?? await askLineNonce(ws);
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await subtle.exportKey('jwk', pair.publicKey);
  const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const ts = String(timestamp);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv,
    new TextEncoder().encode(`aregoland/ws-session/v1|${identity.id}|${sessionJwk.x}|${sessionJwk.y}|${ts}`));
  const binding = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${identity.id}|${lineNonce}|${purpose}|${frameKey}`));
  return {
    deviceId: identity.id,
    publicKeyJwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp: ts,
    auth_v: 3,
    session_jwk: sessionJwk,
    binding: Buffer.from(binding).toString('base64'),
  };
}

// Aufgabe 287: the proof fields for the `auth` handshake of THIS line, as the
// app sends them (handleOpen in src/app/hooks/use-inbox-listener.ts). Since
// 2955 bound to the line, so it needs the socket: `signWsAuth(identity, ws)`.
export async function signWsAuth(identity, ws, { frameKey = '' } = {}) {
  if (!ws) throw new Error('signWsAuth(identity, ws): the proof is bound to a line (2955)');
  return lineProof(ws, identity, 'auth', { frameKey });
}

// Aufgabe 876: Liefert den fertigen Body für POST /child-settings/account-anchor
// mit gültiger Verwalter-Signatur. Spiegelbild von fetchChildAccountAnchor im
// Client (src/app/lib/child-account-anchor.ts): Signatur über
// `<child_id>child_account_anchor<ts>`, dazu der selbst-zertifizierende
// Verwalter-Public-Key (gilt auch ohne offene WS-Verbindung).
// `proposedAnchor` setzt den Anker-Vorschlag fürs Alt-Bestand-Nachziehen.
export async function signChildAccountAnchor(guardianIdentity, childId, { withKey = true, proposedAnchor = null } = {}) {
  const timestamp = new Date().toISOString();
  const data = childId + 'child_account_anchor' + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  const body = {
    guardian_id: guardianIdentity.id,
    child_id: childId,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.guardian_public_key_jwk = guardianIdentity.jwk;
  if (proposedAnchor) body.proposed_anchor = proposedAnchor;
  return body;
}

// Aufgabe 986: Kanonische, mitsignierte Form der drei Kind-Schalter aus
// POST /child-settings — zeichengleich zu `childSwitchesSignedValues` in
// server.js und src/app/lib/child-switches-send.ts. Ein nicht gesetztes Feld
// zählt als '-' (dieser Aufruf rührt den Schalter nicht an).
export function childSwitchesSignedValues(values = {}) {
  const flag = (v) => (v === undefined ? '-' : (v ? '1' : '0'));
  const num = (v) => (v === undefined ? '-' : String(v));
  return `nickname_self_edit=${flag(values.nickname_self_edit)}`
    + `|calls_enabled=${flag(values.calls_enabled)}`
    + `|max_call_participants=${num(values.max_call_participants)}`;
}

// Aufgabe 986: Liefert den fertigen Body für POST /child-settings mit gültiger
// Verwalter-Signatur. Spiegelbild von postChildSwitches im Client
// (src/app/lib/child-switches-send.ts): Signatur über
// `<child_id>child_settings<werte><ts>`, geprüft gegen den live im WS-Login
// bewiesenen Schlüssel — der Verwalter muss also online sein.
// `signedValues` überschreibt NUR den signierten Teil (Manipulations-Gegenprobe:
// signiert wird A, gesendet B → der Server muss ablehnen).
export async function signChildSettings(guardianIdentity, childId, values = {}, { signedValues = null } = {}) {
  const timestamp = new Date().toISOString();
  const data = childId + 'child_settings' + childSwitchesSignedValues(signedValues ?? values) + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  return {
    child_id: childId,
    parent_id: guardianIdentity.id,
    ...values,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
}

// 1056b: `signEudiUpgrade` ist weg — POST /fsk/eudi-upgrade existiert nicht mehr.
// Eine Stufe wird nicht mehr behauptet, sondern gesetzt: vom Verwalter (0/6) oder
// von Hand nach geprüftem Nachweis (AREGOLAND_ACCOUNT_FSK).

export async function signEudiRegister(identity, eudiHash, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'eudi_register' + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    device_id: identity.id,
    eudi_hash: eudiHash,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// Aufgabe 289: Liefert den fertigen Body für POST /identity/link mit gültiger
// Geräte-Inhaber-Signatur. Spiegelbild von signIdentityLink im Client
// (src/app/auth/identity.ts): Signatur über `<id>identity_link<hash><ts>`.
// Das verknüpfte Gerät signiert seine eigene Verknüpfung.
export async function signIdentityLink(identity, eudiHash, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'identity_link' + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    eudi_hash: eudiHash,
    device_id: identity.id,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// 5670b: a NEW storage device (role:'storage') links only with a voucher of a
// person device of the account — its signature over
// `<voucher id>identity_link_storage<new id><hash><ts>` (server.js storageVoucherOk).
export async function signStorageVoucher(voucher, newId, eudiHash, { timestamp = new Date().toISOString() } = {}) {
  const data = voucher.id + 'identity_link_storage' + newId + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, voucher.priv, new TextEncoder().encode(data));
  return { device_id: voucher.id, public_key_jwk: voucher.jwk, signature: Buffer.from(sig).toString('base64'), timestamp };
}

// 5670b: the body of a storage link (role:'storage') with the person device's voucher.
export async function signStorageLink(identity, eudiHash, voucher, extra = {}) {
  return signIdentityLink(identity, eudiHash, {
    role: 'storage',
    storage_proof: await signStorageVoucher(voucher, identity.id, eudiHash),
    ...extra,
  });
}

// 5713: a voucher for a further PERSON device — a person device of the account
// (`kind:'person'`) or a guardian under 12 (`kind:'guardian'`) signs
// `<its id>identity_link_person|identity_link_guardian<for><hash><ts>`
// (server.js personVoucherOk; client signPersonVoucher).
export async function signPersonVoucher(voucher, forId, eudiHash, { kind = 'person', timestamp = new Date().toISOString() } = {}) {
  const data = voucher.id + (kind === 'guardian' ? 'identity_link_guardian' : 'identity_link_person') + forId + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, voucher.priv, new TextEncoder().encode(data));
  return { kind, device_id: voucher.id, public_key_jwk: voucher.jwk, for: forId, signature: Buffer.from(sig).toString('base64'), timestamp };
}

// 5713: the body of POST /identity/account-recovery-key — the device's signature
// over `<id>account_recovery_key<hash><x>.<y><ts>` and the key's public half.
export async function signAccountRecoveryKey(identity, eudiHash, recoveryPublicJwk) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'account_recovery_key' + eudiHash + recoveryPublicJwk.x + '.' + recoveryPublicJwk.y + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    device_id: identity.id,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    recovery_jwk: { kty: 'EC', crv: 'P-256', x: recoveryPublicJwk.x, y: recoveryPublicJwk.y },
  };
}

// Aufgabe 1171: Liefert den fertigen Body für POST /identity/list. Der Endpunkt
// gibt seine Liste nur noch an einen AUSGEWIESENEN Aufrufer heraus und schneidet
// sie auf dessen Cluster zu — der Anker allein reicht nicht mehr (er ist ein
// Geheimnis der ganzen Konto-Familie, auch jedes abgespaltenen Profils). Für
// Aufrufer ohne offene WS-Verbindung ist der Nachweis eine frische Signatur über
// `<device_id>identity_list<hash><ts>`; die App nimmt stattdessen den
// `x-session-token`.
export async function signIdentityList(identity, eudiHash, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'identity_list' + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    eudi_hash: eudiHash,
    device_id: identity.id,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// 997a: Liefert den fertigen Body für POST /identity/change-al-id mit gültiger
// Inhaber-Signatur. Spiegelbild von signAlIdChange im Client
// (src/app/auth/identity.ts): Signatur über `<device_id>al_id_change<ts>`.
// `withKey: false` lässt den Public-Key weg (reiner Live-WS-Pfad).
// `signedTimestamp` überschreibt NUR den signierten Teil (Manipulations-
// Gegenprobe: signiert wird ts A, gesendet ts B → der Server muss ablehnen).
export async function signAlIdChange(identity, { withKey = true, signedTimestamp = null } = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'al_id_change' + (signedTimestamp ?? timestamp);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  const body = {
    device_id: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.public_key_jwk = identity.jwk;
  return body;
}

// 1001b: Wunsch-AL-ID. Signatur über `<device_id>al_id_wish<al_id><ts>` — die
// gewünschte ID ist MITSIGNIERT, sonst ließe sich ein abgefangener Aufruf auf
// eine andere ID umbiegen. `signedAlId`/`signedTimestamp` überschreiben NUR den
// signierten Teil (Manipulations-Gegenprobe: signiert wird A, gesendet B → der
// Server muss ablehnen).
export async function signAlIdWish(identity, alId, { withKey = true, signedAlId = null, signedTimestamp = null } = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'al_id_wish' + (signedAlId ?? alId) + (signedTimestamp ?? timestamp);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  const body = {
    device_id: identity.id,
    al_id: alId,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.public_key_jwk = identity.jwk;
  return body;
}

// 1042a: AL-ID-Gutschein einlösen. Signatur über
// `<device_id>al_id_voucher<code><wish><ts>` — der Code ist MITSIGNIERT, sonst
// ließe sich ein abgefangener Aufruf auf einen anderen Gutschein umbiegen.
// 1342es: Bei einem OFFENEN Gutschein steht die gewählte Nummer mit drin, aus
// demselben Grund. Ohne Wahl geht ein leerer String hinein — der signierte Text
// ist dann Zeichen für Zeichen derselbe wie vor 1342es.
// `signedCode`/`signedWish`/`signedTimestamp` überschreiben NUR den signierten
// Teil (Manipulations-Gegenprobe: signiert wird A, gesendet B → der Server muss
// ablehnen).
export async function signAlIdVoucher(identity, code, { withKey = true, signedCode = null, signedWish = null, signedTimestamp = null, wish = '' } = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'al_id_voucher' + (signedCode ?? code) + (signedWish ?? wish) + (signedTimestamp ?? timestamp);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  const body = {
    device_id: identity.id,
    code,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    wish,
  };
  if (withKey) body.public_key_jwk = identity.jwk;
  return body;
}

// Aufgabe 593a: Spiegelbild von signIdentitySeparate im Client. Der Caller
// signiert `<device_id>identity_separate<hash><target><ts>` (target = neue bzw.
// zu markierende Geräte-ID).
// 2912v: for `create` the NEW id proves itself too — pass the new identity
// object ({ id, jwk, priv }) as `target`, and the helper adds its key and its
// signature over `<new id>identity_separate_new<hash><caller id><ts>`. A bare
// id string sends no such proof (the server answers 403).
export async function signIdentitySeparate(callerIdentity, eudiHash, action, targetOrIdentity, extra = {}) {
  const newIdentity = targetOrIdentity && typeof targetOrIdentity === 'object' ? targetOrIdentity : null;
  const target = newIdentity ? newIdentity.id : targetOrIdentity;
  const timestamp = new Date().toISOString();
  const data = callerIdentity.id + 'identity_separate' + eudiHash + (target || '') + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, callerIdentity.priv, new TextEncoder().encode(data));
  const body = {
    eudi_hash: eudiHash,
    device_id: callerIdentity.id,
    action,
    public_key_jwk: callerIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
  if (action === 'create') body.new_device_id = target;
  else if (action === 'mark') body.target_device_id = target;
  if (action === 'create' && newIdentity?.priv) {
    const newData = target + 'identity_separate_new' + eudiHash + callerIdentity.id + timestamp;
    const newSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, newIdentity.priv, new TextEncoder().encode(newData));
    body.new_public_key_jwk = newIdentity.jwk;
    body.new_signature = Buffer.from(newSig).toString('base64');
  }
  return body;
}

// 1171k: Liefert den fertigen Body für POST /identity/cloud-device-mode mit
// gültiger Aufrufer-Signatur. Ziel-Gerät UND Modus sind mitsigniert, damit die
// Signatur nicht auf ein anderes Gerät oder einen anderen Wert umgebogen werden
// kann. Spiegelbild von signIdentityCloudMode im Client (src/app/auth/identity.ts).
export async function signIdentityCloudMode(callerIdentity, eudiHash, targetDeviceId, mode) {
  const timestamp = new Date().toISOString();
  const data = callerIdentity.id + 'identity_cloud_mode' + eudiHash + targetDeviceId + mode + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, callerIdentity.priv, new TextEncoder().encode(data));
  return {
    eudi_hash: eudiHash,
    device_id: callerIdentity.id,
    target_device_id: targetDeviceId,
    mode,
    public_key_jwk: callerIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
}

// Aufgabe 593a: Spiegelbild von signDeviceConfirm im Client. Das Gerät weist sich
// per EUDI aus — Signatur über `<id>device_confirm<hash><ts>`.
export async function signDeviceConfirm(identity, eudiHash, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'device_confirm' + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    device_id: identity.id,
    eudi_hash: eudiHash,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// Aufgabe 593a/1137a: Spiegelbild von deleteAccountOnServer im Client. Signatur
// über `<id>delete-account<ts>` (ISO-Zeitstempel).
export async function signAccountDelete(identity, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'delete-account' + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    device_id: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// Aufgabe 583h: Spiegelbild von signIdentityUnlink im Client
// (src/app/auth/identity.ts): der Caller signiert das destruktive Entlinken über
// `<device_id>identity_unlink<hash><target><ts>`. Ziel + Hash sind mitsigniert.
export async function signIdentityUnlink(callerIdentity, eudiHash, targetDeviceId, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = callerIdentity.id + 'identity_unlink' + eudiHash + targetDeviceId + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, callerIdentity.priv, new TextEncoder().encode(data));
  return {
    eudi_hash: eudiHash,
    device_id: callerIdentity.id,
    target_device_id: targetDeviceId,
    public_key_jwk: callerIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// 987h: Liefert den fertigen Body für POST /child-settings/remove-guardian mit
// gültiger Kind-Signatur. Spiegelbild von handleRemoveGuardian im Client
// (FamilyTab.tsx): Signatur über `<child_id>remove_guardian<guardian_id><ts>`,
// dazu der selbst-zertifizierende Kind-Public-Key (Kind-Konten stehen NIE im
// Verzeichnis, ohne den Key ginge es ohne offene WS-Verbindung gar nicht).
// `signedGuardianId` überschreibt NUR den signierten Teil (Manipulations-
// Gegenprobe: signiert wird Verwalter A, gesendet Verwalter B → muss ablehnen).
export async function signRemoveGuardian(childIdentity, guardianId, { withKey = true, signedGuardianId = null } = {}) {
  const timestamp = new Date().toISOString();
  const data = childIdentity.id + 'remove_guardian' + (signedGuardianId ?? guardianId) + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, childIdentity.priv, new TextEncoder().encode(data));
  const body = {
    child_id: childIdentity.id,
    guardian_id: guardianId,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.public_key_jwk = childIdentity.jwk;
  return body;
}

// 987: Liefert den fertigen Body für POST /child-settings/update mit gültiger
// Verwalter-Signatur. Spiegelbild von sendGuardianSettingToChildDevices im
// Client (src/app/lib/guardian-settings-send.ts): Signatur über
// `guardianSettingSignedData` — seit 1855 mit dem Wert (Umschlag und blanke
// Stufe aus `extra`) —, geprüft gegen den live im WS-Login bewiesenen
// Schlüssel — der Verwalter muss also online sein.
export async function signGuardianSettingUpdate(guardianIdentity, childId, kategorie, extra = {}) {
  const timestamp = new Date().toISOString();
  const payloadEncrypted = typeof extra.payload_encrypted === 'string' ? extra.payload_encrypted : '';
  const data = guardianSettingSignedData(childId, kategorie, timestamp, extra.fsk_level, payloadEncrypted);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  return {
    guardian_id: guardianIdentity.id,
    child_id: childId,
    kategorie,
    aktion: 'update',
    payload_encrypted: payloadEncrypted,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// 1855: Zeichengleich mit `guardianSettingSignedData` in server.js und in
// src/app/lib/guardian-grant-signing.ts.
export function guardianSettingSignedData(childId, kategorie, timestamp, fskLevel, payloadEncrypted) {
  const fsk = fskLevel === undefined || fskLevel === null ? '' : String(fskLevel);
  return childId + 'guardian_setting' + kategorie + '|' + timestamp + '|' + fsk + '|' + payloadEncrypted;
}

// 987a: Liefert den fertigen Body für POST /child-settings/approve-contact mit
// gültiger Verwalter-Signatur. Spiegelbild von approveContactForChild im Client
// (src/app/lib/contact-grants.ts): Signatur über
// `<child_id>approve_contact<contact_device_id><ts><ciphertext>` — der leere
// Ciphertext ('') zählt mit.
export async function signApproveContact(guardianIdentity, childId, contactDeviceId) {
  const timestamp = new Date().toISOString();
  const data = childId + 'approve_contact' + contactDeviceId + timestamp + '';
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  return {
    parent_id: guardianIdentity.id,
    child_id: childId,
    contact_device_id: contactDeviceId,
    display_name_encrypted: '',
    parent_public_key_jwk: guardianIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
}

// 1129a: Signiert POST /child-settings/approve-space-join — der Verwalter lässt
// sein Kind (< FSK 12) in ein Haus. Spiegelbild von `spaceJoinApprovalSignedData`
// in `src/app/lib/guardian-grant-signing.ts`: Haus, Gründer UND der für den
// Gründer verschlossene Namens-Blob des Kindes hängen mit in der Signatur.
export async function signApproveSpaceJoin(guardianIdentity, childId, spaceId, gruenderId, sealed = '') {
  const timestamp = new Date().toISOString();
  const data = childId + 'approve_space_join' + spaceId + gruenderId + timestamp + sealed + '';
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, guardianIdentity.priv, new TextEncoder().encode(data));
  return {
    parent_id: guardianIdentity.id,
    child_id: childId,
    space_id: spaceId,
    gruender_id: gruenderId,
    sealed,
    space_name_encrypted: '',
    parent_public_key_jwk: guardianIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
}

// 1137: Liefert den fertigen Body für die drei schreibenden Invite-Endpoints mit
// gültigem Eigentümer-Nachweis. Spiegelbild von `postInviteCode`/
// `revokeInviteCode`/`sendInviteHeartbeat` in `src/app/lib/spaces-api.ts`.
//
// `signInviteCreate` gibt die Signatur separat zurück (`__signed`), weil ein
// Aufruf mehrere Codes durchprobieren darf: der Code steht bewusst NICHT im
// Signier-String. Wer die Kollisions-Schleife nachstellt, hängt einfach ein
// anderes `code` an denselben Body.
export async function signInviteCreate(identity, spaceId, extra = {}) {
  const timestamp = Date.now();
  const data = `invite-create|${spaceId}|${identity.id}|${timestamp}`;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    spaceId,
    founderId: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    founder_public_key_jwk: identity.jwk,
    ...extra,
  };
}

export async function signInviteDelete(identity, code, extra = {}) {
  const timestamp = Date.now();
  const data = `invite-delete|${code}|${identity.id}|${timestamp}`;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    founderId: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    founder_public_key_jwk: identity.jwk,
    ...extra,
  };
}

export async function signInviteHeartbeat(identity, extra = {}) {
  const timestamp = Date.now();
  const data = `invite-heartbeat|${identity.id}|${timestamp}`;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    founderId: identity.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    founder_public_key_jwk: identity.jwk,
    ...extra,
  };
}

// 987f / 2944 #22: the proof for GET /child-settings/export/:child_id as the app
// sends it since 2955cq (FamilyTab) — signature over `<child_id>export<ts>`;
// requester_id stays in the query, signature + timestamp travel in headers
// (the query form is refused since 2955br).
export async function signChildExportRequest(requesterIdentity, childId) {
  const timestamp = new Date().toISOString();
  const data = childId + 'export' + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, requesterIdentity.priv, new TextEncoder().encode(data));
  return {
    query: `?${new URLSearchParams({ requester_id: requesterIdentity.id })}`,
    headers: { 'x-aregoland-signature': Buffer.from(sig).toString('base64'), 'x-aregoland-timestamp': timestamp },
  };
}

// 2990: POST /fsk/self-set — das Konto setzt seine eigene Stufe. Signatur über
// `<device_id>fsk_self_set<level><ts>`, die Stufe ist MITSIGNIERT.
export async function signFskSelfSet(identity, level, { withKey = true } = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'fsk_self_set' + level + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  const body = { device_id: identity.id, fsk_level: level, signature: Buffer.from(sig).toString('base64'), timestamp };
  if (withKey) body.public_key_jwk = identity.jwk;
  return body;
}
