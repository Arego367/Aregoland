// Smoke-Test für Aufgabe 25b — Daemon-Handler verarbeiten `space_call_*` als
// Replay-Puffer. Kein WS, kein Server: wir instanziieren `store` + `handlers`
// direkt im Test-Prozess und füttern die im Server erzeugten Frame-Formen
// (siehe signaling-server/server.js `fanOutSpaceCallToNodes`-Aufrufe).
//
// Geprüft:
//   1. `space_call_joined` → Roster (3510ds: im Speicher, `callRoster`) mit der
//      mitgeschickten Teilnehmer-Liste + Moderator + Start-Zeit.
//   2. `space_call_participant_joined` ergänzt den Roster.
//   3. `space_call_muted_by_moderator` markiert das Ziel in `mutedBy`.
//   4. `space_call_sdp` + `space_call_ice` mutieren den Roster nicht
//      (Pair-Handshake-Frames) und landen in KEINEM Log auf dem Datenträger
//      des Knotens (3510ds).
//   5. `space_call_participant_left` schrumpft den Roster.
//   6. Letzter `space_call_participant_left` löscht den Roster vollständig.
//   7. Frames der ignorierten Klassen (`presence_*`, `auth_*`) lösen keine
//      Speicher-Mutation aus.

import { mkdirSync, rmSync } from 'fs';
import { resolve } from 'path';
import { openDaemonStore } from './store.js';
import { createHandlers } from './handlers.js';
import { smokeDbPath } from '../signaling-server/test-db.mjs';

const DATA_DIR = smokeDbPath('daemon-call-smoke');
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
mkdirSync(DATA_DIR, { recursive: true });

function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`assert ${label}: expected ${e}, got ${a}`);
}

function assertTrue(cond, label) {
  if (!cond) throw new Error(`assert ${label}: condition false`);
}

const SPACE = 'sp-call-smoke';
const A = 'aid-alice';
const B = 'aid-bob';
const C = 'aid-carol';

const store = openDaemonStore(DATA_DIR);
const handlers = createHandlers({ store, storage: null, log: () => {} });

function loadRoster() {
  return handlers.callRoster(SPACE);
}

function messageTypeCount(type) {
  return store.db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE type = ?`).get(type).c;
}

async function run() {
  // 1. Initialer `space_call_joined` für Alice — sie sieht sich selbst als
  //    einzige Teilnehmerin.
  await handlers.dispatch({
    type: 'space_call_joined',
    spaceId: SPACE,
    participants: [A],
    moderatorId: A,
    startTime: 1000,
    mode: 'mesh',
  });
  let roster = loadRoster();
  assertEq(roster?.participants, [A], 'roster nach joined: nur Alice');
  assertEq(roster?.moderatorId, A, 'roster: moderator Alice');
  assertEq(roster?.startTime, 1000, 'roster: startTime gesetzt');
  assertEq(roster?.mode, 'mesh', 'roster: mode mesh');
  assertEq(roster?.mutedBy, {}, 'roster: mutedBy leer');

  // 2. Bob joint → Server sendet zusätzlich `space_call_participant_joined`.
  await handlers.dispatch({
    type: 'space_call_participant_joined',
    spaceId: SPACE,
    deviceId: B,
    participantCount: 2,
    mode: 'mesh',
  });
  roster = loadRoster();
  assertEq(roster?.participants, [A, B], 'roster nach participant_joined: A+B');

  // 3. SDP/ICE landen im messages-Log, ohne den Roster anzufassen.
  await handlers.dispatch({
    type: 'space_call_sdp',
    spaceId: SPACE,
    fromId: A,
    targetId: B,
    sdp: 'opaque-sdp-blob',
    sdpType: 'offer',
  });
  await handlers.dispatch({
    type: 'space_call_ice',
    spaceId: SPACE,
    fromId: B,
    targetId: A,
    candidate: 'opaque-ice-cand',
  });
  roster = loadRoster();
  assertEq(roster?.participants, [A, B], 'roster nach SDP/ICE unverändert');
  assertEq(messageTypeCount('space_call_sdp'), 0, '3510ds: SDP in keinem Log auf dem Datenträger');
  assertEq(messageTypeCount('space_call_ice'), 0, '3510ds: ICE in keinem Log auf dem Datenträger');

  // 4. Carol joint dazu.
  await handlers.dispatch({
    type: 'space_call_participant_joined',
    spaceId: SPACE,
    deviceId: C,
    participantCount: 3,
    mode: 'mesh',
  });
  roster = loadRoster();
  assertEq(roster?.participants, [A, B, C], 'roster nach 3. Joiner');

  // 5. Moderator mutet Carol.
  await handlers.dispatch({
    type: 'space_call_muted_by_moderator',
    spaceId: SPACE,
    targetId: C,
    moderatorId: A,
    track: 'audio',
  });
  roster = loadRoster();
  assertEq(roster?.mutedBy, { [C]: 'audio' }, 'roster: Carol gemutet');

  // 6. Bob verlässt regulär.
  await handlers.dispatch({
    type: 'space_call_participant_left',
    spaceId: SPACE,
    deviceId: B,
    participantCount: 2,
    moderatorId: A,
    mode: 'mesh',
  });
  roster = loadRoster();
  assertEq(roster?.participants, [A, C], 'roster nach Bob-Leave');

  // 7. Carol wird gekickt — Server schickt `space_call_kicked` (Replay-Frame)
  //    + `space_call_participant_left` (Roster-Update). Der `kicked`-Frame
  //    mutiert den Roster nicht direkt, das macht das nachfolgende
  //    `participant_left`.
  await handlers.dispatch({
    type: 'space_call_kicked',
    spaceId: SPACE,
    targetId: C,
    moderatorId: A,
  });
  roster = loadRoster();
  assertEq(roster?.participants, [A, C], 'kicked-Frame allein mutiert nicht');
  await handlers.dispatch({
    type: 'space_call_participant_left',
    spaceId: SPACE,
    deviceId: C,
    participantCount: 1,
    moderatorId: A,
    mode: 'mesh',
    reason: 'kicked',
  });
  roster = loadRoster();
  assertEq(roster?.participants, [A], 'roster nach Carol-Kick: nur Alice');
  assertEq(roster?.mutedBy, {}, 'roster: Carol auch aus mutedBy raus');

  // 8. Alice verlässt — Call beendet, Roster fällt weg.
  await handlers.dispatch({
    type: 'space_call_participant_left',
    spaceId: SPACE,
    deviceId: A,
    participantCount: 0,
    moderatorId: null,
    mode: 'mesh',
    reason: 'disconnected',
  });
  roster = loadRoster();
  assertEq(roster, null, 'roster gelöscht nach letztem Leave');

  // 9. 3510ds: kein Call-Frame liegt auf dem Datenträger des Knotens (früher
  //    stand jeder roh im messages-Log; es hatte keinen Leser).
  const callMsgs = store.db.prepare(`SELECT type FROM messages WHERE type LIKE 'space_call_%'`).all();
  assertTrue(callMsgs.length === 0, `messages-Log hat ${callMsgs.length} Call-Frames (0 erwartet)`);
  assertTrue(store.db.prepare(`SELECT COUNT(*) AS c FROM room_state`).get().c === 0, 'room_state leer (Roster im Speicher)');

  // 10. Ignorierte Typen (presence_*, auth_*) lösen keinen messages-Insert
  //     aus und keinen Roster-State.
  const beforeCount = store.countMessages();
  for (const ignored of ['presence_subscribe', 'presence_update', 'auth_ok', 'pay_update']) {
    await handlers.dispatch({ type: ignored, foo: 'bar' });
  }
  assertEq(store.countMessages(), beforeCount, 'ignorierte Typen mutieren nichts');

  // 11. Zweiter Call-Zyklus im selben Space — nach abgeschlossenem Call
  //     muss eine neue `space_call_joined`-Sequenz den Roster sauber neu
  //     aufbauen (kein Carryover aus dem vorigen Call).
  await handlers.dispatch({
    type: 'space_call_joined',
    spaceId: SPACE,
    participants: [B],
    moderatorId: B,
    startTime: 2000,
    mode: 'mesh',
  });
  roster = loadRoster();
  assertEq(roster?.participants, [B], 'zweiter Call: frischer Roster');
  assertEq(roster?.startTime, 2000, 'zweiter Call: neue Start-Zeit');

  store.close();
  console.log('OK — daemon.handlers-call smoke (11 Checks)');
}

try {
  await run();
  process.exit(0);
} catch (err) {
  console.error('FAIL:', err.message);
  try { store.close(); } catch {}
  process.exit(1);
}
