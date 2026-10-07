/**
 * Web-Push (VAPID) — Eigenbau-Sender nach RFC 8291 (aes128gcm-Payload-
 * Verschlüsselung) und RFC 8292 (VAPID-Auth), ohne npm-Wrapper. Paralleler
 * Zustellweg zum nativen FCM-Push (sendFcmWakeup/sendFcmCall in server.js):
 * erreicht Browser- und PWA-Clients, die per pushManager.subscribe ein
 * Web-Push-Abo angelegt haben (Aufgabe 350a — Fundament für echten Push).
 *
 * Datenschutz (350a): die Nutzlast ist nur ein Wecksignal — {_t:'wakeup'} bzw.
 * {_t:'call', room}. KEIN Inhalt, KEINE Klartext-Wer-mit-wem-Info. Die
 * RFC-8291-Verschlüsselung sorgt zusätzlich dafür, dass der Push-Vermittler
 * (Mozilla/Google/Apple) den verschlüsselten Body nicht lesen kann; die Details
 * holt der Service Worker über unseren eigenen Kanal nach.
 *
 * Plattform: Web-Push deckt Desktop-Browser, Android-Chrome und installierte
 * PWAs (inkl. iOS 16.4+ als Home-Screen-PWA) ab. Die native Android-WebView-
 * Hülle hat keine Push-API → die nutzt weiter FCM (provider='fcm'). Beide
 * Wege leben Seite an Seite in push_tokens (Spalte provider).
 */

import crypto from 'crypto';

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:support@aregoland.de';

// VAPID-JWT max. 24h gültig (RFC 8292 §6.1); wir nehmen 12h mit Puffer.
const VAPID_JWT_TTL_SEC = 12 * 60 * 60;

// RFC 8188 Record-Size — ein einzelner Record reicht für das winzige Wecksignal.
const RECORD_SIZE = 4096;

// 2944d #6: Frist pro Zustellversuch. Ohne sie hielt ein Endpoint, der die
// Verbindung annimmt und nie antwortet (slow loris), den globalen Reminder-
// Ticker für immer fest — jede weitere Erinnerung aller Nutzer blieb liegen.
export const PUSH_FETCH_TIMEOUT_MS = 5000;

// 2944d #7: Erinnerungen dürfen beim Push-Dienst liegen bleiben, bis das Gerät
// wieder erreichbar ist (Doze, kurz offline). 60 s ließen jede Erinnerung
// verfallen, sobald das Gerät länger als eine Minute schlief.
export const REMINDER_PUSH_TTL_SEC = 60 * 60;

// 2944d #6: Nur echte Push-Dienste sind Ziel eines Server-Requests. Der
// Endpoint kommt vom Client (/push/register); ohne diese Liste war er eine
// SSRF-Tür ins interne Netz (Audit-2912 #3). Bekannte Dienste:
//   Chrome/Edge-Chromium/Opera/Samsung → fcm.googleapis.com
//   Firefox                            → *.push.services.mozilla.com
//   Edge (WNS)                         → *.notify.windows.com
//   Safari/iOS-PWA                     → web.push.apple.com, *.push.apple.com
const PUSH_HOSTS_EXACT = new Set(['fcm.googleapis.com', 'web.push.apple.com']);
const PUSH_HOST_SUFFIXES = ['.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'];
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * True, wenn `endpoint` eine https-Adresse eines bekannten Push-Dienstes ist
 * (Standard-Port, keine Zugangsdaten in der URL). Nur unter NODE_ENV=test ist
 * zusätzlich Loopback erlaubt — die Smokes stellen dort einen Mock-Dienst.
 */
export function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (process.env.NODE_ENV === 'test' && LOOPBACK_HOSTS.has(host)
      && (url.protocol === 'http:' || url.protocol === 'https:')) {
    return true;
  }
  if (url.protocol !== 'https:' || url.port !== '') return false;
  if (PUSH_HOSTS_EXACT.has(host)) return true;
  return PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/**
 * Lädt das persistente VAPID-Schlüsselpaar aus der DB oder erzeugt es einmalig.
 * Liegt in der server_keys-Tabelle (überlebt Neustarts mit demselben Volume wie
 * push_tokens). Liefert { publicKey (base64url, applicationServerKey für den
 * Client), privateJwk }.
 */
export function loadOrCreateVapidKeys(db) {
  db.run(`CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const rows = db.exec(`SELECT value FROM server_keys WHERE name = 'vapid'`);
  if (rows.length && rows[0].values.length) {
    try {
      const parsed = JSON.parse(rows[0].values[0][0]);
      if (parsed && parsed.publicKey && parsed.privateJwk) return parsed;
    } catch { /* korrupt → neu erzeugen */ }
    // 2943 (LOW 14): not silently — a new key orphans every web-push
    // subscription there is (their applicationServerKey no longer matches).
    console.error('[web-push] stored VAPID key unreadable — generating a NEW one; every existing web-push subscription stops working until the apps re-subscribe');
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  const privJwk = privateKey.export({ format: 'jwk' });
  // Unkomprimierter Punkt 0x04 || X || Y (65 B) — das ist der applicationServerKey.
  const rawPub = Buffer.concat([Buffer.from([0x04]), b64urlDecode(pubJwk.x), b64urlDecode(pubJwk.y)]);
  const keys = { publicKey: b64url(rawPub), privateJwk: privJwk };
  db.run(`INSERT OR REPLACE INTO server_keys (name, value) VALUES ('vapid', ?)`, [JSON.stringify(keys)]);
  console.log('[web-push] VAPID-Schlüsselpaar erzeugt und in server_keys verwahrt');
  return keys;
}

/** Baut den VAPID-Authorization-Header für ein Push-Endpoint (RFC 8292). */
function vapidAuthHeader(endpoint, keys) {
  const url = new URL(endpoint);
  const aud = `${url.protocol}//${url.host}`;
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = b64url(JSON.stringify({ aud, exp: nowSec + VAPID_JWT_TTL_SEC, sub: VAPID_SUBJECT }));
  const signingInput = `${header}.${claims}`;
  const privKey = crypto.createPrivateKey({ key: keys.privateJwk, format: 'jwk' });
  // ES256 → rohe r||s-Signatur (64 B), nicht DER (dsaEncoding: 'ieee-p1363').
  const sig = crypto.sign(null, Buffer.from(signingInput), { key: privKey, dsaEncoding: 'ieee-p1363' });
  const jwt = `${signingInput}.${b64url(sig)}`;
  return `vapid t=${jwt}, k=${keys.publicKey}`;
}

/**
 * Verschlüsselt die Nutzlast nach RFC 8291 (aes128gcm). Body-Aufbau:
 * salt(16) | rs(4) | idlen(1) | as_public(65) | ciphertext+tag.
 */
function encryptPayload(subscription, plaintext) {
  const clientPub = b64urlDecode(subscription.keys.p256dh); // ua_public (65 B)
  const authSecret = b64urlDecode(subscription.keys.auth);  // 16 B

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const serverPub = ecdh.getPublicKey();          // as_public (65 B, unkomprimiert)
  const sharedSecret = ecdh.computeSecret(clientPub);

  const salt = crypto.randomBytes(16);

  // RFC 8291 §3.4: IKM = HKDF(auth, ecdh_secret, "WebPush: info"||0x00||ua||as, 32)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), clientPub, serverPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));

  // RFC 8188: CEK und NONCE aus IKM mit dem zufälligen salt.
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  // Einzelner (= letzter) Record: plaintext || 0x02-Delimiter.
  const record = Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE, 0);
  const idlen = Buffer.from([serverPub.length]);
  const headerBlock = Buffer.concat([salt, rs, idlen, serverPub]);

  return Buffer.concat([headerBlock, encrypted]);
}

/**
 * Sendet einen verschlüsselten Web-Push an ein einzelnes Abo.
 *
 * @param subscription { endpoint, keys:{ p256dh, auth } } (wie pushManager liefert)
 * @param payloadObj   kleines JSON-Wecksignal, z.B. { _t:'wakeup' } / { _t:'call', room }
 * @param keys         VAPID-Schlüssel aus loadOrCreateVapidKeys
 * @returns { ok, status, gone } — gone=true bei 404/410 (Abo erloschen, Aufrufer kann löschen)
 */
export async function sendWebPush(subscription, payloadObj, keys, ttlSeconds = 60) {
  if (!subscription || !subscription.endpoint || !subscription.keys
      || !subscription.keys.p256dh || !subscription.keys.auth) {
    return { ok: false, status: 0, gone: false };
  }
  // 2944d #6: Ein Abo, dessen Endpoint kein bekannter Push-Dienst ist (alt
  // gespeichert vor der Liste, oder eingeschleust), wird nie angefragt und als
  // erloschen gemeldet — der Aufrufer räumt die Zeile dann ab.
  if (!isAllowedPushEndpoint(subscription.endpoint)) {
    return { ok: false, status: 0, gone: true };
  }
  const body = encryptPayload(subscription, JSON.stringify(payloadObj));
  let resp;
  try {
    resp = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': vapidAuthHeader(subscription.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'TTL': String(ttlSeconds),
        'Urgency': payloadObj && payloadObj._t === 'call' ? 'high' : 'normal',
      },
      body,
      // Kein Umleiten: ein Push-Dienst leitet nicht um, und ein Redirect wäre
      // der Umweg an der Host-Liste vorbei ins interne Netz.
      redirect: 'error',
      signal: AbortSignal.timeout(PUSH_FETCH_TIMEOUT_MS),
    });
  } catch {
    // Zeitüberschreitung, Netzfehler, verweigerter Redirect — kein Beweis, dass
    // das Abo erloschen ist; der Aufrufer versucht es später erneut.
    return { ok: false, status: 0, gone: false };
  }
  // Body nicht lesen, aber freigeben (sonst hält undici die Verbindung offen).
  try { await resp.body?.cancel(); } catch { /* egal */ }
  return { ok: resp.ok, status: resp.status, gone: resp.status === 404 || resp.status === 410 };
}
