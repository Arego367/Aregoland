// Aufgabe 524bx — Smoke-Test für die raum-gebundenen Wolke-Rechte + die
// Brücken-Durchsetzung.
//
// Geprüft wird der ECHTE Modul-Code (`space-room-rights-sync.ts` /
// `space-room-cloud.ts`):
//
//   1) Diskriminator: ein `space-room-rights`-Payload wird erkannt, ein
//      Voll-Sync-, Wolke-Index- und Geheimnis-Payload NICHT.
//   2) Ordner→Raum-Resolver: eine Datei tief in der Ordner-Kette erbt den Raum
//      ihres zugewiesenen Ober-Ordners; ein Zyklus terminiert fail-closed.
//   3) 1051b — die strenge Auflösung unterscheidet „gehört zu keinem Raum" von
//      „diesen Ordner kenne ich nicht". Ohne den Unterschied käme ein Eintrag in
//      einem hier unbekannten Ordner ohne Raum-Gate durch und hinge später in
//      einem Raum, in dem sein Urheber nie schreiben durfte.
//   4) Durchsetzung: self/Brücke/raumlos ist erlaubt; ein Mitglied nur mit dem
//      passenden Häkchen, und ohne Rechte-Eintrag gar nicht.
//
// NICHT hier, sondern in `tests/space-room-rights-signature.smoke.mjs` (898,
// steht ebenfalls im Gate und fährt schon den echten Code): dass eine
// Rechte-Änderung überhaupt nur mit gültiger Unterschrift zählt, dass ein
// Entzug gegen Replay und alte Schnappschüsse hält, und LWW auf dem Draht.
// Doppelt prüfen wäre hier nur Lärm.
//
// 1257z: Bis hierher baute dieser Test Diskriminator, Store, Resolver und
// Durchsetzung im Testfile NACH und prüfte damit nur seine eigene Kopie — keine
// Änderung am Modul konnte ihn rot machen. Ein Test, der beim Kaputtmachen des
// Geprüften grün bleibt, belegt nichts (S7). Die Begründung („hängt an
// localStorage, loadIdentity/loadSpaces und der libsignal-Haus-Sync — in Node
// nicht nachstellbar") trägt nicht: beide Module laden über `npx tsx` sauber,
// und die Ablage ist Umgebung, die man stellen darf.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-room-rights-sync.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

const ME = 'devBridge';
const FOUNDER = 'devBridge';
const MANAGER = 'devManager';
const MEMBER = 'devMember';
const STRANGER = 'devStranger';
const SPACE = 's1';

// Ablage stellen (Umgebung): eigene Identität, ein Haus mit einem Raum, der auf
// `folderTop` zeigt, die Ordner-Kette und ein Rechte-Eintrag für das Mitglied.
store.set('aregoland_identity', JSON.stringify({
  deviceId: ME, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Bruecke', createdAt: '2026-01-01T00:00:00.000Z',
}));
store.set('aregoland_spaces', JSON.stringify([{
  id: SPACE, name: 'Haus', founderId: FOUNDER,
  rooms: [
    { id: 'room1', name: 'Raum 1', cloudFolderId: 'folderTop' },
    { id: 'room2', name: 'Raum 2' },
  ],
}]));
store.set('aregoland_space_index_folders', JSON.stringify([
  { spaceId: SPACE, id: 'folderTop', name: 'Oben', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
  { spaceId: SPACE, id: 'folderSub', name: 'Mitte', parentFolderId: 'folderTop', updatedAt: '2026-01-01T00:00:00.000Z' },
  { spaceId: SPACE, id: 'folderLeaf', name: 'Unten', parentFolderId: 'folderSub', updatedAt: '2026-01-01T00:00:00.000Z' },
  { spaceId: SPACE, id: 'folderFrei', name: 'Ohne Raum', parentFolderId: null, updatedAt: '2026-01-01T00:00:00.000Z' },
  // Zyklus: X zeigt auf Y, Y auf X — keiner haengt an einem Raum.
  { spaceId: SPACE, id: 'folderX', name: 'X', parentFolderId: 'folderY', updatedAt: '2026-01-01T00:00:00.000Z' },
  { spaceId: SPACE, id: 'folderY', name: 'Y', parentFolderId: 'folderX', updatedAt: '2026-01-01T00:00:00.000Z' },
]));
// Der Gruender hat MANAGER bevollmaechtigt (Bruecken-Geraet).
store.set(`aregoland_space_delegation:${SPACE}`, JSON.stringify({
  roles: ['manager'], issuedDeviceIds: [MANAGER], lastIssuedAt: '2026-01-01T00:00:00.000Z', expiresAt: 0,
}));
store.set('aregoland_space_room_rights', JSON.stringify([
  {
    spaceId: SPACE, id: `room1:${MEMBER}`, updatedAt: '2026-06-21T10:00:00.000Z',
    roomId: 'room1', memberDeviceId: MEMBER,
    canSee: true, canUpload: true, canDelete: false,
  },
  // Der Topf ist hausuebergreifend und nach `${roomId}:${deviceId}` geschluesselt.
  // Ein Haus s2 kann darum dieselbe Id tragen. Dieses Recht gilt NUR in s2 —
  // sonst gaebe ein fremdes Haus einem Geraet Rechte in diesem hier.
  {
    spaceId: 's2', id: `room1:${STRANGER}`, updatedAt: '2026-06-21T10:00:00.000Z',
    roomId: 'room1', memberDeviceId: STRANGER,
    canSee: true, canUpload: true, canDelete: true,
  },
]));

const {
  isRoomRightsMessage,
  roomRightId,
  readRoomRights,
  readRoomRightsForRoom,
  getMemberRoomRights,
} = await import('../src/app/lib/space-room-rights-sync.ts');
const {
  resolveRoomForFolder,
  resolveRoomForFolderStrict,
  evaluateRoomCloudAccess,
  mayMemberOperateOnFolder,
} = await import('../src/app/lib/space-room-cloud.ts');

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: room-rights erkannt',
  isRoomRightsMessage({ kind: 'space-room-rights', op: 'add', space_id: SPACE }), true);
expect('Diskriminator: Voll-Sync NICHT',
  isRoomRightsMessage({ space_id: SPACE, name: 'Haus' }), false);
expect('Diskriminator: Wolke-Index NICHT',
  isRoomRightsMessage({ kind: 'space-cloud-index', space_id: SPACE }), false);
expect('Diskriminator: Anbieter-Geheimnis NICHT',
  isRoomRightsMessage({ kind: 'space-folder-provider-secret', space_id: SPACE }), false);

expect('roomRightId ist Raum + Geraet', roomRightId('room1', MEMBER), `room1:${MEMBER}`);

// ── 2) Ablage lesen ─────────────────────────────────────────────────────────
expect('readRoomRights liefert die Rechte des Hauses', readRoomRights(SPACE).length, 1);
expect('readRoomRightsForRoom filtert auf den Raum', readRoomRightsForRoom(SPACE, 'room2').length, 0);
expect('getMemberRoomRights findet das Set', getMemberRoomRights(SPACE, 'room1', MEMBER)?.canUpload, true);
// Haus-Grenze: fuer STRANGER gibt es einen Eintrag mit GENAU dieser Id — aber in
// Haus s2. In s1 darf er nicht zaehlen.
expect('getMemberRoomRights: Recht aus einem anderen Haus zaehlt nicht',
  getMemberRoomRights(SPACE, 'room1', STRANGER), null);
expect('getMemberRoomRights: in seinem eigenen Haus zaehlt es schon',
  getMemberRoomRights('s2', 'room1', STRANGER)?.canDelete, true);

// ── 3) Ordner→Raum-Resolver ─────────────────────────────────────────────────
expect('Resolver: zugewiesener Top-Ordner → Raum', resolveRoomForFolder(SPACE, 'folderTop'), 'room1');
expect('Resolver: tiefe Datei erbt den Raum über die Eltern-Kette', resolveRoomForFolder(SPACE, 'folderLeaf'), 'room1');
expect('Resolver: Ordner ohne Raum → null', resolveRoomForFolder(SPACE, 'folderFrei'), null);
expect('Resolver: Zyklus terminiert (null)', resolveRoomForFolder(SPACE, 'folderX'), null);
expect('Resolver: Wurzel (kein Ordner) → null', resolveRoomForFolder(SPACE, null), null);

// ── 4) 1051b: „kein Raum" ist nicht dasselbe wie „kenne ich nicht" ──────────
expect('streng: Ordner bis zur Wurzel ohne Raum → known, kein Raum',
  resolveRoomForFolderStrict(SPACE, 'folderFrei'), { known: true, roomId: null });
expect('streng: unbekannter Ordner → NICHT known (fail-closed)',
  resolveRoomForFolderStrict(SPACE, 'folderNieGesehen'), { known: false, roomId: null });
expect('streng: Zyklus → NICHT known (fail-closed)',
  resolveRoomForFolderStrict(SPACE, 'folderX'), { known: false, roomId: null });
expect('streng: zugewiesener Ordner → known mit Raum',
  resolveRoomForFolderStrict(SPACE, 'folderLeaf'), { known: true, roomId: 'room1' });

// ── 5) Durchsetzung ─────────────────────────────────────────────────────────
expect('Durchsetzung: eigene Operation (self) erlaubt',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'upload', undefined).reason, 'self');
expect('Durchsetzung: das eigene Geraet als Anfrager ist auch self',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'delete', ME).reason, 'self');
expect('Durchsetzung: Bruecken-Geraet (bevollmaechtigt) erlaubt',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'delete', MANAGER).reason, 'bridge');
expect('Durchsetzung: raumloser Ordner erlaubt',
  evaluateRoomCloudAccess(SPACE, 'folderFrei', 'see', MEMBER).reason, 'no-room');
expect('Durchsetzung: Mitglied mit see-Recht (tiefe Datei) erlaubt',
  evaluateRoomCloudAccess(SPACE, 'folderLeaf', 'see', MEMBER).allowed, true);
expect('Durchsetzung: Mitglied mit upload-Recht erlaubt',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'upload', MEMBER).allowed, true);
expect('Durchsetzung: Mitglied OHNE delete-Recht verweigert',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'delete', MEMBER).allowed, false);
expect('Durchsetzung: fremdes Mitglied verweigert (sein Recht gilt in einem anderen Haus)',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'see', STRANGER).allowed, false);
expect('Durchsetzung: Grund bei Verweigerung ist denied',
  evaluateRoomCloudAccess(SPACE, 'folderTop', 'see', STRANGER).reason, 'denied');
expect('Durchsetzung: der aufgelöste Raum reist im Ergebnis mit',
  evaluateRoomCloudAccess(SPACE, 'folderLeaf', 'see', MEMBER).roomId, 'room1');
expect('Boolean-Wrapper stimmt mit der Auswertung überein',
  mayMemberOperateOnFolder(SPACE, 'folderTop', 'delete', MEMBER), false);

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Checks grün.');
