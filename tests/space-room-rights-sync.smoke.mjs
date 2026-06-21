// Aufgabe 524bx — Smoke-Test für die raum-gebundenen Wolke-Rechte + die
// Brücken-Durchsetzung. Der echte Modul-Code (`space-room-rights-sync.ts` /
// `space-room-cloud.ts`) hängt an localStorage, loadIdentity/loadSpaces und der
// libsignal-Haus-Sync — in Node nicht nachstellbar. Wie die 524a-/524bi-Smokes
// prüft dieser Test die NEUE reine Logik, indem er sie eigenständig nachbildet:
//
//   1) Diskriminator: ein `space-room-rights`-Payload wird erkannt, andere NICHT.
//   2) LWW-Merge: ein jüngeres Rechte-Set ersetzt das ältere, ein älteres wird
//      abgewiesen; Tombstone verhindert die Wiederbelebung eines entzogenen Rechts.
//   3) Ordner→Raum-Resolver: läuft die Ordner-Eltern-Kette hoch zum zugewiesenen
//      Raum (Datei in Unter-Ordner erbt den Raum); Zyklus-Schutz.
//   4) Durchsetzung: self/Brücke/raumlos = erlaubt; Mitglied granted/denied je
//      Häkchen; fehlender Record = verweigert.
//
// Lauf:  node tests/space-room-rights-sync.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── 1) Diskriminator (1:1-Nachbau von isRoomRightsMessage) ───────────────────
const isRoomRightsMessage = (p) =>
  !!p && typeof p === 'object' && p.kind === 'space-room-rights';

expect('Diskriminator: room-rights erkannt',
  isRoomRightsMessage({ kind: 'space-room-rights', op: 'add', space_id: 's1' }), true);
expect('Diskriminator: Voll-Sync NICHT',
  isRoomRightsMessage({ space_id: 's1', name: 'Haus' }), false);
expect('Diskriminator: Wolke-Index NICHT',
  isRoomRightsMessage({ kind: 'space-cloud-index', space_id: 's1' }), false);
expect('Diskriminator: Anbieter-Geheimnis NICHT',
  isRoomRightsMessage({ kind: 'space-folder-provider-secret', space_id: 's1' }), false);

// ── 2) LWW-Store mit Tombstones (Nachbau der Kernlogik) ──────────────────────
const ts = (u) => (u ? Date.parse(u) || 0 : 0);
const makeStore = () => ({ records: [], tombstones: {} });
const isResurrection = (s, id, recTs) => (s.tombstones[id] ?? 0) >= recTs && (s.tombstones[id] ?? 0) > 0;
function save(s, rec) {
  if (isResurrection(s, rec.id, ts(rec.updatedAt))) return false;
  const i = s.records.findIndex((r) => r.id === rec.id);
  if (i >= 0) { if (ts(s.records[i].updatedAt) >= ts(rec.updatedAt)) return false; s.records[i] = rec; }
  else s.records.push(rec);
  delete s.tombstones[rec.id];
  return true;
}
function remove(s, id, atMs) { s.tombstones[id] = atMs; const n = s.records.length; s.records = s.records.filter((r) => r.id !== id); return s.records.length !== n; }
const rid = (room, dev) => `${room}:${dev}`;

const st = makeStore();
const rOld = { spaceId: 's1', id: rid('room1', 'devA'), updatedAt: '2026-06-21T10:00:00Z', roomId: 'room1', memberDeviceId: 'devA', canSee: true, canUpload: false, canDelete: false };
const rNew = { ...rOld, updatedAt: '2026-06-21T11:00:00Z', canUpload: true };
expect('LWW: erstes Set speichert', save(st, rOld), true);
expect('LWW: jüngeres Set überschreibt', save(st, rNew), true);
expect('LWW: gespeichert ist das jüngere (canUpload)', st.records[0].canUpload, true);
expect('LWW: älteres Set wird abgewiesen', save(st, rOld), false);
expect('Tombstone: Entzug entfernt das Set', remove(st, rid('room1', 'devA'), Date.parse('2026-06-21T12:00:00Z')), true);
expect('Tombstone: gleich-altes Set wird NICHT wiederbelebt', save(st, rNew), false);
const rResurrect = { ...rNew, updatedAt: '2026-06-21T13:00:00Z' };
expect('Tombstone: nachweislich jüngeres Set überholt die Lösch-Notiz', save(st, rResurrect), true);

// ── 3) Ordner→Raum-Resolver (Nachbau von resolveRoomForFolder) ───────────────
function resolveRoomForFolder(folderId, roomByFolder, parentOf) {
  if (!folderId) return null;
  if (roomByFolder.size === 0) return null;
  let cur = folderId; const seen = new Set();
  while (cur && !seen.has(cur)) { seen.add(cur); if (roomByFolder.has(cur)) return roomByFolder.get(cur); cur = parentOf.get(cur) ?? null; }
  return null;
}
// room1 -> folderTop; Unter-Ordner: folderSub (parent folderTop), folderLeaf (parent folderSub)
const roomByFolder = new Map([['folderTop', 'room1']]);
const parentOf = new Map([['folderTop', null], ['folderSub', 'folderTop'], ['folderLeaf', 'folderSub']]);
expect('Resolver: zugewiesener Top-Ordner → Raum', resolveRoomForFolder('folderTop', roomByFolder, parentOf), 'room1');
expect('Resolver: tiefe Datei erbt den Raum über die Eltern-Kette', resolveRoomForFolder('folderLeaf', roomByFolder, parentOf), 'room1');
expect('Resolver: fremder Ordner → kein Raum', resolveRoomForFolder('folderOther', roomByFolder, parentOf), null);
expect('Resolver: keine Zuordnungen → null', resolveRoomForFolder('folderTop', new Map(), parentOf), null);
// Zyklus-Schutz: folderX <-> folderY zeigen aufeinander, keiner ist Raum-Ordner
const cyc = new Map([['folderX', 'folderY'], ['folderY', 'folderX']]);
expect('Resolver: Zyklus terminiert (null)', resolveRoomForFolder('folderX', roomByFolder, cyc), null);

// ── 4) Durchsetzung (Nachbau von evaluateRoomCloudAccess) ────────────────────
const opGranted = (r, op) => (op === 'see' ? r.canSee : op === 'upload' ? r.canUpload : r.canDelete);
function evaluate(folderId, op, requester, { me, bridges, roomByFolder, parentOf, rightsByKey }) {
  const req = (requester ?? '').trim();
  if (!req || req === me) return { allowed: true, reason: 'self' };
  if (bridges.includes(req)) return { allowed: true, reason: 'bridge' };
  const roomId = resolveRoomForFolder(folderId, roomByFolder, parentOf);
  if (!roomId) return { allowed: true, reason: 'no-room' };
  const rights = rightsByKey.get(rid(roomId, req)) ?? null;
  const allowed = !!rights && opGranted(rights, op);
  return { allowed, reason: allowed ? 'granted' : 'denied' };
}
const env = {
  me: 'devBridge', bridges: ['devBridge', 'devManager'], roomByFolder, parentOf,
  rightsByKey: new Map([
    [rid('room1', 'devMember'), { canSee: true, canUpload: true, canDelete: false }],
  ]),
};
expect('Durchsetzung: eigene Operation (self) erlaubt', evaluate('folderTop', 'upload', undefined, env).reason, 'self');
expect('Durchsetzung: Brücken-Gerät erlaubt', evaluate('folderTop', 'delete', 'devManager', env).reason, 'bridge');
expect('Durchsetzung: raumloser Ordner erlaubt', evaluate('folderOther', 'see', 'devMember', env).reason, 'no-room');
expect('Durchsetzung: Mitglied mit see-Recht (tiefe Datei) erlaubt', evaluate('folderLeaf', 'see', 'devMember', env).allowed, true);
expect('Durchsetzung: Mitglied mit upload-Recht erlaubt', evaluate('folderTop', 'upload', 'devMember', env).allowed, true);
expect('Durchsetzung: Mitglied OHNE delete-Recht verweigert', evaluate('folderTop', 'delete', 'devMember', env).allowed, false);
expect('Durchsetzung: fremdes Mitglied ohne Record verweigert', evaluate('folderTop', 'see', 'devStranger', env).allowed, false);

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Checks grün.');
