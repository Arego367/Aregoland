// LiveKit RoomService — Eigenbau-Aufruf gegen die LOKALE SFU (Aufgabe 529g).
//
// Bisher war der Daemon reine Token-Steuer-Ebene (livekit-token.js): er stellt
// Zugangs-Token aus, das Media läuft danach Client↔SFU. Für die Moderation im
// SFU-Modus (Kick/Mute) reicht das nicht — ein manipulierter Client könnte mit
// gültigem Token im LiveKit-Room verbleiben und weiter Bild/Ton publizieren,
// selbst wenn ihn der Moderator gekickt hat. Erst ein SERVER-seitiger Rauswurf
// aus dem Room (RoomService.RemoveParticipant) macht den Kick im Großgruppen-
// Video bündig zum Mesh (dort schließt jeder Peer hart seine Verbindung).
//
// Souveränität + Eigenbau (Eiserne Regeln): KEIN `livekit-server-sdk`. Die
// RoomService-API von LiveKit ist Twirp-über-HTTP mit JSON-Body (etablierter
// Standard — den nehmen wir, den Aufruf bauen wir selbst). Authentifiziert wird
// mit demselben HS256-API-Secret wie die Token-Ausstellung; der Aufruf geht an
// den LOKALEN Container des eigenen Knotens (`apiUrl`, Default `http://livekit:7880`
// im Compose-Netz), nicht über einen fremden/zentralen Server.

import { issueLiveKitToken } from './livekit-token.js';

// Admin-Token für die RoomService-API: minimal-privilegiert (nur `roomAdmin`
// für genau diesen Room, kein Join/Publish/Subscribe). Kurze TTL — der Token
// lebt nur für den einen API-Aufruf.
function issueRoomAdminToken({ apiKey, apiSecret, room }) {
  return issueLiveKitToken({
    apiKey,
    apiSecret,
    identity: `daemon-admin:${room}`,
    room,
    ttlSeconds: 60,
    grants: {
      roomAdmin: true,
      roomJoin: false,
      canPublish: false,
      canSubscribe: false,
      canPublishData: false,
    },
  });
}

// Ein RoomService-Twirp-Aufruf. `method` ist der Twirp-Methodenname
// (z.B. `RemoveParticipant`). Wirft bei Nicht-2xx mit der Twirp-Fehlermeldung.
async function roomServiceCall({ apiUrl, apiKey, apiSecret, room, method, body }) {
  if (!apiUrl) throw new Error('roomServiceCall: apiUrl fehlt');
  const token = issueRoomAdminToken({ apiKey, apiSecret, room });
  const res = await fetch(`${apiUrl}/twirp/livekit.RoomService/${method}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { const j = JSON.parse(text); msg = j.msg || j.code || text; } catch {}
    throw new Error(`${method} ${res.status}: ${msg}`);
  }
  if (!text) return {};
  try { return JSON.parse(text); } catch { return {}; }
}

/**
 * Teilnehmer hart aus dem LiveKit-Room werfen (RoomService.RemoveParticipant).
 * Der Gekickte verliert seine Server-Verbindung zur SFU sofort — er kann nicht
 * mehr publizieren/abonnieren, auch wenn sein Client die `space_call_kicked`-
 * Nachricht ignoriert. Ein nicht (mehr) im Room befindlicher Teilnehmer ist ein
 * harmloser No-Op (LiveKit antwortet auch dann erfolgreich bzw. mit einem
 * Fehler, den der Aufrufer schluckt).
 *
 * @param {object} opts
 * @param {string} opts.apiUrl    Lokale RoomService-API-URL (http://livekit:7880)
 * @param {string} opts.apiKey    API-Key (= keys-Eintrag in livekit.yaml)
 * @param {string} opts.apiSecret API-Secret (HMAC, lokal geteilt)
 * @param {string} opts.room      Room-Name (`space-call:<spaceId>`)
 * @param {string} opts.identity  Teilnehmer-Identität (= deviceId)
 */
export async function removeParticipant({ apiUrl, apiKey, apiSecret, room, identity }) {
  return roomServiceCall({
    apiUrl, apiKey, apiSecret, room,
    method: 'RemoveParticipant',
    body: { room, identity },
  });
}

/**
 * Einen veröffentlichten Track eines Teilnehmers server-seitig stummschalten
 * (RoomService.MutePublishedTrack). LiveKit braucht dafür die Track-SID, die
 * wir vorher per GetParticipant auflösen (`track`='audio'|'video' → erster
 * passender Track). Findet sich kein passender Track, ist es ein No-Op.
 */
export async function muteParticipantTrack({ apiUrl, apiKey, apiSecret, room, identity, track = 'audio' }) {
  const info = await roomServiceCall({
    apiUrl, apiKey, apiSecret, room,
    method: 'GetParticipant',
    body: { room, identity },
  });
  const wantType = String(track).toUpperCase() === 'VIDEO' ? 'VIDEO' : 'AUDIO';
  const tracks = Array.isArray(info?.tracks) ? info.tracks : [];
  // Twirp-JSON serialisiert TrackType als Enum-Namen ('AUDIO'/'VIDEO').
  const target = tracks.find((t) => String(t?.type ?? '').toUpperCase() === wantType);
  if (!target?.sid) return { muted: false, reason: 'no_track' };
  await roomServiceCall({
    apiUrl, apiKey, apiSecret, room,
    method: 'MutePublishedTrack',
    body: { room, identity, track_sid: target.sid, muted: true },
  });
  return { muted: true, trackSid: target.sid };
}
