// LiveKit-Zugangs-Token — Eigenbau (kein `livekit-server-sdk`).
//
// Ein LiveKit-Access-Token ist ein ganz normales JWT (HS256): Header +
// Payload, signiert per HMAC-SHA256 mit dem API-Secret. JWT/HS256 ist ein
// etablierter Standard (RFC 7519) — den nehmen wir, das Erzeugen bauen wir
// selbst (Eiserne Regel B: Standards übernehmen, Code-Schichten selbst bauen).
// So braucht der Knoten KEINE fremde LiveKit-Server-Bibliothek; er signiert
// den Token mit Bordmitteln (node:crypto HMAC).
//
// Souveränität (Aufgabe 528i): Der Token wird auf dem EIGENEN Haus-Knoten
// erzeugt — nicht von einem fremden/zentralen Server. Das `iss`-Feld ist der
// API-Key, der auch in der `livekit.yaml` des mit-gehosteten SFU-Containers
// steht; das `secret` teilen Knoten-Daemon und SFU-Container lokal. Eine
// fremde/zentrale LiveKit-Cloud kommt nicht vor.

import { createHmac } from 'node:crypto';

function base64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signHs256(signingInput, secret) {
  return base64url(createHmac('sha256', secret).update(signingInput).digest());
}

/**
 * LiveKit-Access-Token (HS256-JWT) ausstellen.
 *
 * @param {object}  opts
 * @param {string}  opts.apiKey    API-Key (= `iss`; muss dem Key in livekit.yaml entsprechen)
 * @param {string}  opts.apiSecret API-Secret (HMAC-Schlüssel; lokal mit dem SFU-Container geteilt)
 * @param {string}  opts.identity  Teilnehmer-Identität (= `sub`, i.d.R. die deviceId)
 * @param {string}  opts.room      Room-Name (z.B. `space-call:<spaceId>`)
 * @param {string} [opts.name]     Anzeigename (optional)
 * @param {number} [opts.ttlSeconds=21600] Gültigkeit ab jetzt (Default 6 h)
 * @param {number} [opts.now]      Aktuelle Zeit in Sekunden (für Tests injizierbar)
 * @param {object} [opts.grants]   Überschreibt einzelne Video-Grants
 * @returns {string} Signiertes JWT
 */
export function issueLiveKitToken({
  apiKey,
  apiSecret,
  identity,
  room,
  name,
  ttlSeconds = 21600,
  now,
  grants = {},
}) {
  if (!apiKey || !apiSecret) throw new Error('issueLiveKitToken: apiKey/apiSecret fehlen');
  if (!identity) throw new Error('issueLiveKitToken: identity fehlt');
  if (!room) throw new Error('issueLiveKitToken: room fehlt');

  const iat = Number.isFinite(now) ? Math.floor(now) : Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: apiKey,
    sub: identity,
    iat,
    nbf: iat,
    exp: iat + ttlSeconds,
    ...(name ? { name } : {}),
    // LiveKit-Grant: in genau diesen Room joinen, Audio/Video publizieren und
    // abonnieren dürfen. Keine Admin-/Recording-Rechte (Egress aus, Card 6.73).
    video: {
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      ...grants,
    },
  };

  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  return `${signingInput}.${signHs256(signingInput, apiSecret)}`;
}

/**
 * Token verifizieren (für Smoke-Tests / lokale Selbstkontrolle). Prüft die
 * HS256-Signatur und die Zeit-Claims. Gibt das Payload-Objekt zurück oder wirft.
 */
export function verifyLiveKitToken(token, apiSecret, now) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('verify: kein gültiges JWT (drei Teile erwartet)');
  const [h, p, sig] = parts;
  const expected = signHs256(`${h}.${p}`, apiSecret);
  if (sig !== expected) throw new Error('verify: Signatur stimmt nicht');
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  const t = Number.isFinite(now) ? Math.floor(now) : Math.floor(Date.now() / 1000);
  if (typeof payload.nbf === 'number' && t < payload.nbf) throw new Error('verify: noch nicht gültig (nbf)');
  if (typeof payload.exp === 'number' && t >= payload.exp) throw new Error('verify: abgelaufen (exp)');
  return payload;
}
