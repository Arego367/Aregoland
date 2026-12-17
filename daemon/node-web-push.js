// 5526b — WEB PUSH STRAIGHT FROM THE NODE (card 6.73, plan 4724p/x piece 4, part 2).
//
// A browser or installed web app is woken through its push service (Google,
// Mozilla, Apple, Microsoft) with Web Push (RFC 8291 payload encryption, RFC
// 8292 VAPID). Unlike FCM/APNs this needs no key of ours: whoever holds the
// VAPID key a subscription was made with may wake it. So the house's node
// keeps its OWN VAPID key, the app subscribes with it and hands that
// subscription to the node over its house line — not to us — and the node
// wakes the member's browser itself when its line misses an envelope for it
// (house-wake.js). The native wake (FCM, APNs) stays with our server (Aras
// Q755, part 1 `node_wake`).
//
// THE SENDER is a port of our server's own build (signaling-server/web-push.js,
// 350a, no npm wrapper): the daemon ships as its own image and cannot import
// from the server. Same push-service host list (no SSRF door), same 5 s
// deadline, no redirects. The payload is the content-free `{_t:'wakeup'}`.
//
// THE KEY lives in the node's disk database (`node_keys`, beside its pairing
// and Olm keys — keys stay on the node, Aras 3510t); a new key orphans every
// subscription, so it is made once.
//
// THE SUBSCRIPTIONS are house data (which member device is woken where): the
// house table `node_push_subs` (house-db.js, memory + the house's sealed S3),
// one per device, written only by that device's own proven line. It leaves
// when the device withdraws it (`subscription: null` — push switched off or
// the permission gone), when the push service calls it gone, and when the
// house state no longer names the device (`prune`, at every new state).
//
// THE FRAMES on the house line (a member's proven line only):
//   in:  {type:'push_key_ask', space_id}
//   out: {type:'push_key', space_id, key}            — the node's public VAPID key
//   in:  {type:'push_subscribe', space_id, subscription:{endpoint, keys:{p256dh, auth}} | null}
//   out: {type:'push_subscribe_ok', space_id, kept:true|false}
// A subscription whose endpoint is no known push service is refused
// (kept:false). `null` removes the device's subscription.

import crypto from 'crypto';

/** Deadline of one push request (the server's `PUSH_FETCH_TIMEOUT_MS`). */
export const PUSH_FETCH_TIMEOUT_MS = 5000;
/** A wake may wait this long at the push service (the server's wake TTL). */
export const WAKE_TTL_SEC = 60;
const VAPID_JWT_TTL_SEC = 12 * 60 * 60;
const RECORD_SIZE = 4096;
/** Subscriptions the node keeps for one house at most. */
export const MAX_SUBS = 20_000;

// The push services (signaling-server/web-push.js, 2944d #6).
const PUSH_HOSTS_EXACT = new Set(['fcm.googleapis.com', 'web.push.apple.com']);
const PUSH_HOST_SUFFIXES = ['.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'];

/** True when `endpoint` is an https address of a known push service. */
export function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol !== 'https:' || url.port !== '') return false;
  const host = url.hostname.toLowerCase();
  if (PUSH_HOSTS_EXACT.has(host)) return true;
  return PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlDecode = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** The node's VAPID key pair from its disk database, made once. */
export function loadOrCreateNodeVapid(db, log = () => {}) {
  db.exec('CREATE TABLE IF NOT EXISTS node_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const row = db.prepare("SELECT value FROM node_keys WHERE name = 'vapid'").get();
  if (row) {
    try {
      const parsed = JSON.parse(row.value);
      if (parsed?.publicKey && parsed?.privateJwk) return parsed;
    } catch { /* unreadable → new */ }
    log('[push] VAPID-Schlüssel unlesbar — neuer Schlüssel; die Browser der Mitglieder melden sich neu an');
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([0x04]), b64urlDecode(pubJwk.x), b64urlDecode(pubJwk.y)]);
  const keys = { publicKey: b64url(raw), privateJwk: privateKey.export({ format: 'jwk' }) };
  db.prepare("INSERT OR REPLACE INTO node_keys (name, value) VALUES ('vapid', ?)").run(JSON.stringify(keys));
  log('[push] eigener VAPID-Schlüssel erzeugt');
  return keys;
}

function vapidAuthHeader(endpoint, keys, subject) {
  const url = new URL(endpoint);
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(JSON.stringify({ aud: `${url.protocol}//${url.host}`, exp: Math.floor(Date.now() / 1000) + VAPID_JWT_TTL_SEC, sub: subject }));
  const input = `${header}.${claims}`;
  const key = crypto.createPrivateKey({ key: keys.privateJwk, format: 'jwk' });
  const sig = crypto.sign(null, Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${input}.${b64url(sig)}, k=${keys.publicKey}`;
}

/** RFC 8291 aes128gcm body: salt(16) | rs(4) | idlen(1) | as_public(65) | ciphertext+tag. */
function encryptPayload(subscription, plaintext) {
  const clientPub = b64urlDecode(subscription.keys.p256dh);
  const authSecret = b64urlDecode(subscription.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(clientPub);
  const salt = crypto.randomBytes(16);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), clientPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const enc = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([0x02])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE, 0);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, enc]);
}

/** One encrypted push to one subscription: { ok, status, gone }. */
export async function sendWebPush(subscription, payloadObj, keys, subject, ttlSeconds = WAKE_TTL_SEC) {
  if (!subscription?.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) return { ok: false, status: 0, gone: false };
  if (!isAllowedPushEndpoint(subscription.endpoint)) return { ok: false, status: 0, gone: true };
  let resp;
  try {
    resp = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidAuthHeader(subscription.endpoint, keys, subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttlSeconds),
        Urgency: 'normal',
      },
      body: encryptPayload(subscription, JSON.stringify(payloadObj)),
      redirect: 'error',
      signal: AbortSignal.timeout(PUSH_FETCH_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 0, gone: false };
  }
  try { await resp.body?.cancel(); } catch { /* released */ }
  return { ok: resp.ok, status: resp.status, gone: resp.status === 404 || resp.status === 410 };
}

/** A subscription as the app hands it, checked and narrowed — or null. */
function cleanSubscription(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { endpoint } = raw;
  const p256dh = raw.keys?.p256dh;
  const auth = raw.keys?.auth;
  if (!isAllowedPushEndpoint(endpoint)) return null;
  if (typeof p256dh !== 'string' || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh)) return null;
  if (typeof auth !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

/**
 * The node's Web Push for one house. `db` is the house db (house-db.js),
 * `keys` the node's VAPID pair, `subject` its contact for the push services
 * (the house line's https address).
 */
export function createNodeWebPush({ db, keys, subject, spaceId, isMember, send = sendWebPush, log = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS node_push_subs (
    device_id TEXT PRIMARY KEY,
    sub       TEXT NOT NULL,
    at        INTEGER NOT NULL
  )`);
  const put = db.prepare('INSERT INTO node_push_subs (device_id, sub, at) VALUES (?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET sub = excluded.sub, at = excluded.at');
  const drop = db.prepare('DELETE FROM node_push_subs WHERE device_id = ?');
  const getOne = db.prepare('SELECT sub FROM node_push_subs WHERE device_id = ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM node_push_subs');

  const answer = (line, body) => { try { line.send(JSON.stringify({ space_id: spaceId, ...body })); } catch { /* gone */ } };

  return {
    /** The house line's `onFrame`: true when the frame was one of these. */
    onFrame(deviceId, msg, line) {
      if (msg?.type === 'push_key_ask') {
        if (msg.space_id === spaceId) answer(line, { type: 'push_key', key: keys.publicKey });
        return true;
      }
      if (msg?.type !== 'push_subscribe') return false;
      if (msg.space_id !== spaceId) return true;
      if (msg.subscription === null) {
        drop.run(deviceId);
        answer(line, { type: 'push_subscribe_ok', kept: false });
        return true;
      }
      const sub = cleanSubscription(msg.subscription);
      const known = !!getOne.get(deviceId);
      if (!sub || (!known && count.get().n >= MAX_SUBS)) {
        answer(line, { type: 'push_subscribe_ok', kept: false });
        return true;
      }
      put.run(deviceId, JSON.stringify(sub), Date.now());
      answer(line, { type: 'push_subscribe_ok', kept: true });
      return true;
    },
    /**
     * 5526p: drops the subscription of every device the house no longer
     * holds — called with each new house state, so a member who left loses
     * it then, not only at the next wake.
     */
    prune() {
      const gone = db.prepare('SELECT device_id FROM node_push_subs').all().map((r) => r.device_id).filter((id) => !isMember(id));
      for (const id of gone) drop.run(id);
      if (gone.length) log(`[push] ${gone.length} Abo(s) von Geräten außerhalb des Hauses entfernt`);
      return gone.length;
    },
    /** Wakes `target`'s browser if it handed the node a subscription. */
    async wake(target) {
      const row = getOne.get(target);
      if (!row) return 'no_sub';
      if (!isMember(target)) { drop.run(target); return 'not_in_house'; }
      let sub;
      try { sub = JSON.parse(row.sub); } catch { drop.run(target); return 'bad_sub'; }
      const r = await send(sub, { _t: 'wakeup' }, keys, subject);
      if (r.gone) { drop.run(target); log(`[push] Abo von ${String(target).slice(0, 8)}… erloschen, entfernt`); return 'gone'; }
      return r.ok ? 'pushed' : 'failed';
    },
  };
}
