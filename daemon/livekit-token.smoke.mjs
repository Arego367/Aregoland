// Smoke-Test für den Eigenbau-LiveKit-Token (Aufgabe 529). Kein WS, kein
// Server, keine fremde Bibliothek: wir stellen ein Token aus und prüfen, dass
// es ein gültiges HS256-JWT mit den von LiveKit erwarteten Claims ist und dass
// die Signatur nur mit dem richtigen Secret aufgeht.
//
// Geprüft:
//   1. Struktur: drei base64url-Teile, Header {alg:HS256, typ:JWT}.
//   2. Claims: iss=apiKey, sub=identity, video.room=room, roomJoin=true,
//      canPublish/canSubscribe=true, nbf<=iat<exp.
//   3. Signatur verifiziert mit dem korrekten Secret …
//   4. … und schlägt mit falschem Secret fehl.
//   5. Zeit-Claims: ein in der Vergangenheit abgelaufenes Token wird abgelehnt.
//   6. Pflichtfelder: fehlende apiKey/identity/room werfen.

import { issueLiveKitToken, verifyLiveKitToken } from './livekit-token.js';

function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`assert ${label}: expected ${e}, got ${a}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`assert ${label}: condition false`);
}
function assertThrows(fn, label) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  if (!threw) throw new Error(`assert ${label}: expected throw`);
}

const API_KEY = 'aregoland';
const API_SECRET = 'super-geheim-nur-lokal-1234567890';
const IDENTITY = 'aid-alice';
const SPACE = 'sp-xyz';
const ROOM = `space-call:${SPACE}`;
const NOW = 1_700_000_000; // fixe Zeit für deterministische Claims

// 1. Struktur
const token = issueLiveKitToken({
  apiKey: API_KEY, apiSecret: API_SECRET, identity: IDENTITY, room: ROOM, now: NOW, ttlSeconds: 3600,
});
const parts = token.split('.');
assertEq(parts.length, 3, '1: drei JWT-Teile');
const header = JSON.parse(Buffer.from(parts[0], 'base64').toString('utf8'));
assertEq(header, { alg: 'HS256', typ: 'JWT' }, '1: header');

// 2. Claims
const payload = verifyLiveKitToken(token, API_SECRET, NOW);
assertEq(payload.iss, API_KEY, '2: iss=apiKey');
assertEq(payload.sub, IDENTITY, '2: sub=identity');
assertEq(payload.video.room, ROOM, '2: video.room');
assertEq(payload.video.roomJoin, true, '2: roomJoin');
assertEq(payload.video.canPublish, true, '2: canPublish');
assertEq(payload.video.canSubscribe, true, '2: canSubscribe');
assertEq(payload.nbf, NOW, '2: nbf');
assertEq(payload.iat, NOW, '2: iat');
assertEq(payload.exp, NOW + 3600, '2: exp');

// 3. + 4. Signatur-Verifikation
assertTrue(verifyLiveKitToken(token, API_SECRET, NOW), '3: verify mit richtigem Secret');
assertThrows(() => verifyLiveKitToken(token, 'falsches-secret', NOW), '4: verify falsches Secret wirft');

// 5. Zeit-Claims: zur exp-Zeit ist es abgelaufen
assertThrows(() => verifyLiveKitToken(token, API_SECRET, NOW + 3600), '5: exp abgelaufen wirft');

// 6. Pflichtfelder
assertThrows(() => issueLiveKitToken({ apiSecret: API_SECRET, identity: IDENTITY, room: ROOM }), '6: apiKey fehlt');
assertThrows(() => issueLiveKitToken({ apiKey: API_KEY, apiSecret: API_SECRET, room: ROOM }), '6: identity fehlt');
assertThrows(() => issueLiveKitToken({ apiKey: API_KEY, apiSecret: API_SECRET, identity: IDENTITY }), '6: room fehlt');

console.log('livekit-token.smoke: alle Checks bestanden ✓');
