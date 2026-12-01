// APNs — the wake-up channel of the Apple app (cover sheet 3375, step 3375aa).
//
// The counterpart of the FCM sender in server.js for iPhone, iPad and Mac:
// token-based APNs over HTTP/2 with Node's own `http2` and `crypto`, no
// library. The key (`.p8`) lies only on the live server (data/apns-auth-key.p8,
// 3375m); key id and team id come from the environment. Without them every
// send answers `{ ok: false }` and nothing else changes.
//
// CONTENT-FREE, like every wake-up (350a): no sender, no text, no room. Since
// 3407 not even the KIND in clear — Apple reads the payload, and `family` /
// `guardian` per token would mark a child's or a guardian's device. Every
// non-call line is the one neutral localisation key `wakeup_text_generic`
// (calls keep `call_incoming_title[_video]` — the names of the Android strings
// in the plugin's res/values, which the Apple build turns into its
// Localizable.strings); the kind, quiet and test travel sealed in `s`
// (wake-seal.js) under the install's wake key, and `mutable-content` lets the
// app's notification extension open it and put in the line of the kind in the
// person's language (3375ac).
//
// Two providers in push_tokens: `apns` (store/TestFlight builds → production
// host) and `apns-dev` (development builds signed on the Mac → sandbox host).
// A token only works against the host its build was made for, so the provider
// is what the app reported, never guessed.

import { connect } from 'node:http2';
import { createPrivateKey, sign as cryptoSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { sealWake } from './wake-seal.js';

// 3653d: dev serves the test app only (eu.aregoland.app.test, card 0.130) — its
// own bundle id is its push topic; live serves the real app.
export const APNS_TOPIC = (process.env.INSTANCE_ID || 'prod').toLowerCase() === 'dev' ? 'eu.aregoland.app.test' : 'eu.aregoland.app';
export const APNS_PROVIDERS = Object.freeze(['apns', 'apns-dev']);
// 3375cl: the PushKit token of the iPhone app — a token of its own, for calls
// alone (CallKit). Kept apart from APNS_PROVIDERS on purpose: every other
// wake-up loop asks isApnsProvider and must never send a VoIP token a line.
export const APNS_VOIP_TOPIC = `${APNS_TOPIC}.voip`;
export const APNS_VOIP_PROVIDERS = Object.freeze(['apns-voip', 'apns-voip-dev']);
const HOSTS = Object.freeze({
  apns: 'https://api.push.apple.com',
  'apns-dev': 'https://api.sandbox.push.apple.com',
  'apns-voip': 'https://api.push.apple.com',
  'apns-voip-dev': 'https://api.sandbox.push.apple.com',
});
/** Same deadline as every other push request (web-push.js PUSH_FETCH_TIMEOUT_MS). */
const SEND_TIMEOUT_MS = 5000;
/** Apple refuses a provider token older than 60 min and one renewed more often than every 20. */
const JWT_REUSE_SEC = 40 * 60;

/** The kinds that get a visible line; everything else is a silent background wake-up. */
const ALERT_KINDS = new Set([
  'message', 'file', 'contact', 'calendar', 'task', 'list', 'guardian',
  'reminder', 'moment', 'space', 'family', 'call', 'videocall',
  // 5562: the Nest's „Dein Nest braucht deine Aufmerksamkeit".
  'nest',
]);

export function isApnsProvider(provider) {
  return APNS_PROVIDERS.includes(provider);
}

export function isApnsVoipProvider(provider) {
  return APNS_VOIP_PROVIDERS.includes(provider);
}

/** A device token is 32 bytes, sent as hex; Apple reserves the right to grow it. */
export function isValidApnsToken(token) {
  return typeof token === 'string' && /^[0-9a-f]{64,200}$/i.test(token);
}

/**
 * Reads the key once at start. `origin` replaces Apple's host — only the smoke
 * passes one (server.js reads it under NODE_ENV=test alone). Returns null (APNs off) when anything is
 * missing — logged without the key or its path content.
 */
export function loadApnsConfig({ keyPath, keyId, teamId, origin = null, log = console }) {
  if (!keyId || !teamId) {
    log.log('[apns] APNS_KEY_ID / APNS_TEAM_ID not set — APNs wake-ups off');
    return null;
  }
  if (!keyPath || !existsSync(keyPath)) {
    log.log('[apns] no key file — APNs wake-ups off');
    return null;
  }
  try {
    const key = createPrivateKey(readFileSync(keyPath, 'utf8'));
    log.log(`[apns] key loaded (key id ${keyId})`);
    return { key, keyId, teamId, origin, jwt: null, jwtAt: 0 };
  } catch (e) {
    log.error('[apns] key file unreadable:', e?.message || e);
    return null;
  }
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

/** The provider token (ES256 JWT), reused for JWT_REUSE_SEC. */
export function providerToken(cfg, nowSec = Math.floor(Date.now() / 1000)) {
  if (cfg.jwt && nowSec - cfg.jwtAt < JWT_REUSE_SEC) return cfg.jwt;
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: cfg.keyId }));
  const claims = b64url(JSON.stringify({ iss: cfg.teamId, iat: nowSec }));
  const sig = cryptoSign('sha256', Buffer.from(`${head}.${claims}`), { key: cfg.key, dsaEncoding: 'ieee-p1363' });
  cfg.jwt = `${head}.${claims}.${b64url(sig)}`;
  cfg.jwtAt = nowSec;
  return cfg.jwt;
}

/**
 * The payload of one wake-up. `kind` from the FCM call sites; `call` with
 * `callType` 'video' becomes 'videocall'. 3407: the kind never stands in clear
 * — it only picks between a background wake, a call line and the one neutral
 * line; kind, quiet and test themselves go sealed in `s` when the install
 * registered a `wakeKey`, and not at all when it did not.
 */
export function apnsPayload({ kind = null, test = false, quiet = false, wakeKey = null, chat = null, room = null } = {}) {
  const sealed = sealWake(wakeKey, { kind, quiet, test });
  // 3495cd: the blinded chat tags (`cn`/`ct`, wakeChatFields) — random-looking
  // per push, so Apple learns nothing; the extension stays silent for a muted chat.
  // 4892d: the blinded pair room (`rn`/`rt`, blindCallRoom — fresh per push, as
  // on FCM since 956): the app, woken in the background, knows WHO has
  // something for it and wakes the sender back, so the message is fetched
  // without the app being opened.
  const extra = {
    ...(sealed ? { s: sealed } : {}),
    ...(chat ? { cn: chat.cn, ct: chat.ct } : {}),
    ...(room?.rn && room?.rt ? { rn: room.rn, rt: room.rt } : {}),
  };
  if (!kind || !ALERT_KINDS.has(kind)) {
    // Sync and the plain relay wake-up: no line, just a chance for the app.
    return { pushType: 'background', priority: '5', body: { aps: { 'content-available': 1 }, _t: 'wakeup', ...extra } };
  }
  // The names of the Android strings (and of notif-text-table.ts) — one table.
  const locKey = kind === 'call' ? 'call_incoming_title'
    : kind === 'videocall' ? 'call_incoming_title_video'
      : 'wakeup_text_generic';
  const aps = {
    alert: test ? { 'title-loc-key': 'wakeup_test_title', 'loc-key': locKey } : { 'loc-key': locKey },
    'mutable-content': 1,
    // 4892d: the line AND a chance for the app — iOS wakes it in the background
    // (not after a force quit, throttled at its own discretion) and the page
    // fetches what waits. A call line has PushKit for that and stays as it was.
    ...(kind === 'call' || kind === 'videocall' ? {} : { 'content-available': 1 }),
  };
  if (!quiet) aps.sound = 'default';
  return { pushType: 'alert', priority: '10', body: { aps, _t: 'wakeup', ...extra } };
}

// One HTTP/2 session per host, opened on demand and dropped on any error.
const sessions = new Map();
function session(origin) {
  const open = sessions.get(origin);
  if (open && !open.closed && !open.destroyed) return open;
  const s = connect(origin);
  s.on('error', () => sessions.delete(origin));
  s.on('close', () => sessions.delete(origin));
  s.on('goaway', () => sessions.delete(origin));
  s.setTimeout(10 * 60 * 1000, () => s.close());
  s.unref();
  sessions.set(origin, s);
  return s;
}

/**
 * Sends one wake-up. Answers like the FCM sender: `ok` when Apple accepted it,
 * `gone` when the token is dead (410, or a token Apple calls bad for this
 * topic/host) so the caller clears the row; `status`/`reason` for the log.
 *
 * @param opts.origin only for the smoke test (a local HTTP/2 stand-in).
 */
export async function sendApns(cfg, provider, token, what = {}, opts = {}) {
  if (!cfg || !isApnsProvider(provider) || !isValidApnsToken(token)) return { ok: false, gone: false, status: 0 };
  const { pushType, priority, body } = apnsPayload(what);
  // An undelivered wake-up older than an hour is worth nothing (the app
  // catches up when it opens) — the same horizon as the reminder TTL.
  return deliver(cfg, provider, token, { topic: APNS_TOPIC, pushType, priority, body,
    expiration: Math.floor(Date.now() / 1000) + 3600 }, opts);
}

/**
 * 3375cl: the payload of a call push to the PushKit token — what sendFcmCall
 * gives Android, no more: `_t` (call, callcancel, callaccept, callreject), the
 * blinded room `rn`/`rt` (905a; only the receiving device resolves it) and on
 * the ring the call type. Content-free, nothing about the caller. `aps` stays
 * empty: PushKit wakes the app, which reports the call to CallKit itself.
 */
export function apnsVoipPayload({ action = 'ring', rn, rt, callType = 'audio' } = {}) {
  const t = action === 'cancel' ? 'callcancel' : action === 'reject' ? 'callreject' : action === 'accept' ? 'callaccept' : 'call';
  const body = { aps: {}, _t: t, rn: String(rn), rt: String(rt) };
  if (t === 'call') body.callType = callType === 'video' ? 'video' : 'audio';
  return body;
}

/**
 * 3375cl: one call push to the PushKit token (push type `voip`, topic
 * `eu.aregoland.app.voip`, priority 10). A ring is worthless once the caller
 * gave up, so Apple tries it once (`apns-expiration` 0). Answers as sendApns.
 */
export async function sendApnsVoip(cfg, provider, token, what = {}, opts = {}) {
  if (!cfg || !isApnsVoipProvider(provider) || !isValidApnsToken(token)) return { ok: false, gone: false, status: 0 };
  return deliver(cfg, provider, token, { topic: APNS_VOIP_TOPIC, pushType: 'voip', priority: '10',
    body: apnsVoipPayload(what), expiration: 0 }, opts);
}

/**
 * One request to Apple: `ok` when Apple accepted it, `gone` when the token is
 * dead (410, or a token Apple calls bad for this topic/host) so the caller
 * clears the row; `status`/`reason` for the log.
 *
 * @param opts.origin only for the smoke test (a local HTTP/2 stand-in).
 */
async function deliver(cfg, provider, token, { topic, pushType, priority, body, expiration }, opts) {
  const origin = opts.origin || cfg.origin || HOSTS[provider];
  const headers = {
    ':method': 'POST',
    ':path': `/3/device/${token}`,
    authorization: `bearer ${providerToken(cfg)}`,
    'apns-topic': topic,
    'apns-push-type': pushType,
    'apns-priority': priority,
    'apns-expiration': String(expiration),
    'content-type': 'application/json',
  };
  let s;
  try { s = session(origin); } catch (e) { return { ok: false, gone: false, status: 0, reason: String(e?.message || e) }; }
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let req;
    try { req = s.request(headers); } catch (e) { sessions.delete(origin); finish({ ok: false, gone: false, status: 0, reason: String(e?.message || e) }); return; }
    const timer = setTimeout(() => { req.close(); finish({ ok: false, gone: false, status: 0, reason: 'timeout' }); }, opts.timeoutMs || SEND_TIMEOUT_MS);
    let status = 0;
    let text = '';
    req.setEncoding('utf8');
    req.on('response', (h) => { status = Number(h[':status']) || 0; });
    req.on('data', (c) => { if (text.length < 1000) text += c; });
    req.on('error', (e) => { clearTimeout(timer); sessions.delete(origin); finish({ ok: false, gone: false, status: 0, reason: String(e?.message || e) }); });
    req.on('end', () => {
      clearTimeout(timer);
      let reason;
      try { reason = text ? JSON.parse(text).reason : undefined; } catch { reason = undefined; }
      // A provider token Apple no longer takes: build a fresh one next time.
      if (status === 403 && (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken')) cfg.jwt = null;
      const gone = status === 410 || (status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'));
      finish({ ok: status === 200, gone, status, reason });
    });
    req.end(JSON.stringify(body));
  });
}
