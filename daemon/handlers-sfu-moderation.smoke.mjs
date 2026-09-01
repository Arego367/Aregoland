// Smoke-Test für Aufgabe 529g — Daemon-seitige SFU-Moderation (Kick/Mute).
//
// Im SFU-Modus läuft das Media über den eigenen Knoten-Container. Ein vom
// Moderator gekickter, aber manipulierter Client könnte mit gültigem Token im
// LiveKit-Room verbleiben — erst ein server-seitiger RemoveParticipant durch
// den Daemon macht den Kick bündig zum Mesh. Der Daemon ruft die RoomService-
// API per Eigenbau-Twirp (livekit-room.js), KEIN livekit-server-sdk.
//
// Kein echter LiveKit-Container: wir mocken `global.fetch` und prüfen, dass der
// Daemon die richtigen Twirp-Endpunkte mit gültigem Admin-Token aufruft.
//
// Geprüft:
//   1. `space_call_sfu_kick` → POST RemoveParticipant {room, identity},
//      Authorization: Bearer <HS256-Token mit roomAdmin-Grant für den Room>.
//   2. `space_call_sfu_mute` → erst GetParticipant, dann MutePublishedTrack mit
//      der aufgelösten Track-SID (audio-Default).
//   3. `space_call_sfu_mute` track:'video' → muten des VIDEO-Tracks.
//   4. Ohne konfigurierte SFU (`livekit` null) → KEIN fetch (stiller No-Op).
//   5. Unvollständige Anweisung (identity fehlt) → KEIN fetch.
//   6. Diese Steuer-Frames werden NICHT im Replay-Log gespeichert (Moderation,
//      kein Roster-Frame).

import { mkdirSync, rmSync } from 'fs';
import { openDaemonStore } from './store.js';
import { createHandlers } from './handlers.js';
import { verifyLiveKitToken } from './livekit-token.js';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

const DATA_DIR = smokeDbPath('daemon-sfu-mod-smoke');
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
mkdirSync(DATA_DIR, { recursive: true });

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`assert ${label}: expected ${e}, got ${a}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(`assert ${label}: condition false`); }

const API_KEY = 'aregoland';
const API_SECRET = 'super-geheim-nur-lokal-1234567890';
const API_URL = 'http://livekit:7880';
const SPACE = 'sp-mod';
const ROOM = `space-call:${SPACE}`;
const TARGET = 'aid-mallory';

const LIVEKIT = { url: 'wss://knoten.example', apiUrl: API_URL, apiKey: API_KEY, apiSecret: API_SECRET, sfuThreshold: 6, tokenTtlSeconds: 21600 };

// fetch-Mock: zeichnet Aufrufe auf, antwortet je nach Twirp-Methode.
let calls = [];
function installFetch() {
  calls = [];
  global.fetch = async (url, opts) => {
    const method = String(url).split('/').pop();
    calls.push({ url: String(url), method, headers: opts.headers, body: JSON.parse(opts.body) });
    if (method === 'GetParticipant') {
      return new Response(JSON.stringify({
        sid: 'PA_xyz', identity: TARGET,
        tracks: [
          { sid: 'TR_audio', type: 'AUDIO' },
          { sid: 'TR_video', type: 'VIDEO' },
        ],
      }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
}

async function run() {
  const store = openDaemonStore(DATA_DIR);
  const handlers = createHandlers({ store, storage: null, log: () => {}, livekit: LIVEKIT });

  function messageCount() {
    return store.db.prepare(`SELECT COUNT(*) AS c FROM messages`).get().c;
  }

  // 1. Kick → RemoveParticipant
  installFetch();
  const before = messageCount();
  await handlers.dispatch({ type: 'space_call_sfu_kick', spaceId: SPACE, identity: TARGET });
  check('1: Kick ruft RemoveParticipant', () => {
    assertEq(calls.length, 1, '1: genau ein fetch');
    assertTrue(calls[0].url.endsWith('/twirp/livekit.RoomService/RemoveParticipant'), '1: Endpunkt RemoveParticipant');
    assertEq(calls[0].body, { room: ROOM, identity: TARGET }, '1: body room+identity');
  });
  check('1: Admin-Token gültig + roomAdmin-Grant für den Room', () => {
    const auth = calls[0].headers['Authorization'] ?? calls[0].headers['authorization'];
    assertTrue(typeof auth === 'string' && auth.startsWith('Bearer '), '1: Bearer-Header');
    const payload = verifyLiveKitToken(auth.slice('Bearer '.length), API_SECRET);
    assertEq(payload.video.roomAdmin, true, '1: roomAdmin');
    assertEq(payload.video.room, ROOM, '1: token room');
    assertEq(payload.video.canPublish, false, '1: kein publish');
  });
  check('6: Kick-Frame nicht im Replay-Log gespeichert', () => {
    assertEq(messageCount(), before, '6: messages unverändert');
  });

  // 2. Mute (audio) → GetParticipant + MutePublishedTrack mit audio-SID
  installFetch();
  await handlers.dispatch({ type: 'space_call_sfu_mute', spaceId: SPACE, identity: TARGET, track: 'audio' });
  check('2: Mute audio löst GetParticipant + MutePublishedTrack aus', () => {
    assertEq(calls.length, 2, '2: zwei fetch');
    assertTrue(calls[0].method === 'GetParticipant', '2: erst GetParticipant');
    assertTrue(calls[1].method === 'MutePublishedTrack', '2: dann MutePublishedTrack');
    assertEq(calls[1].body, { room: ROOM, identity: TARGET, track_sid: 'TR_audio', muted: true }, '2: audio-SID gemutet');
  });

  // 3. Mute video → VIDEO-SID
  installFetch();
  await handlers.dispatch({ type: 'space_call_sfu_mute', spaceId: SPACE, identity: TARGET, track: 'video' });
  check('3: Mute video mutet VIDEO-Track', () => {
    assertEq(calls[1].body.track_sid, 'TR_video', '3: video-SID');
  });

  // 4. Ohne SFU-Config → No-Op
  installFetch();
  const noSfu = createHandlers({ store, storage: null, log: () => {}, livekit: null });
  await noSfu.dispatch({ type: 'space_call_sfu_kick', spaceId: SPACE, identity: TARGET });
  check('4: ohne SFU-Config kein fetch', () => {
    assertEq(calls.length, 0, '4: kein fetch');
  });

  // 5. identity fehlt → No-Op
  installFetch();
  await handlers.dispatch({ type: 'space_call_sfu_kick', spaceId: SPACE, identity: '' });
  check('5: fehlende identity → kein fetch', () => {
    assertEq(calls.length, 0, '5: kein fetch');
  });

  console.log(failures === 0 ? '\nSFU-Moderation-Smoke OK' : `\n${failures} Fehler`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
