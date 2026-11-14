// Aufgabe 1262 — Wer aus einem Haus geworfen wurde, schreibt nicht mehr hinein.
//
// DER FEHLER: Ein Rauswurf lief nur P2P. Der EHRLICHE Client des Entfernten
// hörte danach von selbst auf, weil das Haus bei ihm weggeräumt wurde (1197) —
// ein umgebauter nicht. Und bei den Verbliebenen fragte niemand nach:
//
//   * Kanal-Chat: der Empfang prüfte das Schreibrecht anhand einer
//     Mitglieder-Liste, die beim ÖFFNEN des Kanals eingefroren wurde und sich
//     nicht auffrischt. Wer rausgeworfen wurde, WÄHREND der Kanal offen war,
//     stand dort weiter drin und schrieb bis zum nächsten Öffnen mit.
//   * Raum-Aufgaben: `acceptedForSpace` prüfte, ob ICH noch Mitglied bin — nie,
//     ob der ABSENDER es ist. Ein verbliebenes Mitglied nahm die
//     Aufgaben-Änderung eines längst Rausgeworfenen an.
//   * Und die Schlüssel: die Verbliebenen behielten den Sender-Schlüssel des
//     Entfernten. Ihr EIGENER wurde bei der Mitglieder-Änderung längst rotiert
//     (er sollte nichts Neues mehr lesen können) — die Gegenrichtung fehlte,
//     also blieb SEIN Mitschreiben lesbar. `dropReceivedSenderKeysOf` gab es,
//     aufgerufen hat sie niemand.
//
// DER RIEGEL sitzt auf der EMPFANGSSEITE, nicht am Server (S11): die
// Verbliebenen werfen das Schlüsselmaterial weg, dann ist Mitschreiben nicht
// mehr verboten, sondern unmöglich (S12) — und es braucht dafür keinen
// Server-Hebel. Die Mitglieds-Frage steht an EINER Stelle
// (`space-member-gate.ts`), die alle Wege benutzen, statt je Weg neu gebaut zu
// werden; sonst fehlt sie beim nächsten Weg wieder.
//
// What is checked is the REAL logic: the real storage path, real AES-GCM sender
// keys, the real module functions — no rebuild. At the end the P2P binding is
// cut out of `use-p2p-handlers.ts` and driven (2373), because the sender
// question only holds if EACH of the three task paths hands in the sender
// taken from the pair room, not one the packet names.
//
// Lauf:  npx tsx tests/space-member-gate.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? '✓ ' : '✗ ') + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz vor dem Modul-Import ─────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  location: { protocol: 'https:', host: 'localhost', origin: 'https://localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.indexedDB = undefined;

const {
  isSpaceMemberDevice, spaceIdOfChannel, judgeChannelSender, resetSpaceMemberGateCache,
} = await import('../src/app/lib/space-member-gate.ts');
const {
  saveReceivedSenderKey, loadReceivedSenderKey, pruneReceivedSenderKeysOfNonMembers,
} = await import('../src/app/lib/sender-keys.ts');
const {
  admitToPendingDecrypt, encryptSpaceChatMessageWithKey, decryptSpaceChatMessage,
} = await import('../src/app/lib/space-chats.ts');
const { generateSenderKeyBase64 } = await import('../src/app/auth/crypto.ts');
const {
  handleRoomTaskUpsert, handleRoomTaskRemove, handleRoomTaskComment,
} = await import('../src/app/lib/room-task-pending.ts');
const { loadRoomTasks, loadRoomTaskComments } = await import('../src/app/lib/room-tasks.ts');

// ── Das Haus ────────────────────────────────────────────────────────────────
//
// GRUENDER ist der Gründer und steht bewusst NICHT in `members` — er ist
// trotzdem im Haus. ICH bin ein verbliebenes Mitglied, RAUS ist der
// Rausgeworfene, RAUS_PC sein Zweitgerät. Das Haus hat einen Haus-Kanal UND
// einen Raum-Kanal: der Raum-Kanal ist der Fall, den ein Riegel „je Kanal-Art"
// als erstes vergisst — er hängt eine Ebene tiefer (`space.rooms[].channels`)
// und kommt in keinem der Aufräum-Aufrufe als Liste vor.
const GRUENDER = 'AL-gruender';
const ICH = 'AL-ich';
const RAUS = 'AL-raus';
const RAUS_PC = 'AL-raus-pc';
const SPACE = 'space-turnverein';
const CH_HAUS = 'ch-global-space-turnverein';
const CH_RAUM = 'ch-m8x71a';           // Kanal eines Raums — trägt die Haus-ID NICHT
const CH_ANRUF = 'call:group:abc123';  // gehört zu keinem Haus
const FREMD_SPACE = 'space-nie-gesehen';

const mitglied = (deviceId, role, devices) => ({
  deviceId, role, roles: [role],
  ...(devices ? { memberDevices: { devices: devices.map(d => ({ deviceId: d })) } } : {}),
});

// `removedMembers` ist der Grabstein, den `handleRemoveMember` beim Rauswurf
// setzt (`addRemovedMember`) und den ein Wieder-Aufnehmen abraeumt
// (`clearRemovedMember`) — der BELEG einer Entfernung, im Unterschied zum
// blossen Fehlen im Roster.
const hausMit = (members, removed = []) => ([{
  id: SPACE,
  founderId: GRUENDER,
  members,
  removedMembers: removed.map(deviceId => ({ deviceId, removedAt: '2026-08-30T10:05:00.000Z' })),
  channels: [{ id: CH_HAUS, isGlobal: true, writeRoles: ['founder', 'admin', 'guest'] }],
  rooms: [{ id: 'sub-1', channels: [{ id: CH_RAUM, readRoles: ['admin'], writeRoles: ['admin'] }] }],
}]);

const schreibeHaus = (members, removed) => {
  localStorage.setItem('aregoland_spaces', JSON.stringify(hausMit(members, removed)));
};

// Vorher: RAUS ist noch Mitglied (mit Zweitgerät).
schreibeHaus([
  mitglied(ICH, 'admin'),
  mitglied(RAUS, 'admin', [RAUS_PC]),
]);
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ICH, displayName: 'Ich' }));

// ── 1) Die Tür beantwortet die eine Frage ───────────────────────────────────

ok('Mitglied ist Mitglied', isSpaceMemberDevice(SPACE, ICH));
ok('der Gründer auch, obwohl er nicht in der Mitglieder-Liste steht',
  isSpaceMemberDevice(SPACE, GRUENDER));
ok('ein Zweitgerät eines Mitglieds zählt mit (derselbe Mensch, anderes Gerät)',
  isSpaceMemberDevice(SPACE, RAUS_PC));
ok('ein Haus, das dieses Gerät nicht kennt, ergibt Nein — Nicht-Wissen ist ein Nein',
  !isSpaceMemberDevice(FREMD_SPACE, ICH));
ok('der Haus-Kanal wird seinem Haus zugeordnet', spaceIdOfChannel(CH_HAUS) === SPACE);
ok('der RAUM-Kanal ebenso — obwohl seine ID die Haus-ID nicht enthält',
  spaceIdOfChannel(CH_RAUM) === SPACE);
ok('ein Gruppen-Anruf-Kanal gehört zu keinem Haus', spaceIdOfChannel(CH_ANRUF) === null);
ok('Urteil vor dem Rauswurf: Mitglied', judgeChannelSender(CH_HAUS, RAUS) === 'member');
ok('Urteil für den Anruf-Kanal: keine Haus-Frage, also kein Nein',
  judgeChannelSender(CH_ANRUF, RAUS) === 'no-space');

// ── 2) Die Schlüssel liegen — noch berechtigt ───────────────────────────────

const keyRausHaus = generateSenderKeyBase64();
const keyRausRaum = generateSenderKeyBase64();
const keyRausAnruf = generateSenderKeyBase64();
const keyGruender = generateSenderKeyBase64();
const jetzt = '2026-08-30T10:00:00.000Z';
saveReceivedSenderKey({ senderDeviceId: RAUS, channelId: CH_HAUS, keyBase64: keyRausHaus, receivedAt: jetzt });
saveReceivedSenderKey({ senderDeviceId: RAUS, channelId: CH_RAUM, keyBase64: keyRausRaum, receivedAt: jetzt });
saveReceivedSenderKey({ senderDeviceId: RAUS, channelId: CH_ANRUF, keyBase64: keyRausAnruf, receivedAt: jetzt });
saveReceivedSenderKey({ senderDeviceId: GRUENDER, channelId: CH_HAUS, keyBase64: keyGruender, receivedAt: jetzt });

ok('solange er Mitglied ist, ist sein Schlüssel da',
  loadReceivedSenderKey(RAUS, CH_HAUS)?.keyBase64 === keyRausHaus);

// Eine echte, mit seinem Schlüssel versiegelte Nachricht — vor dem Rauswurf.
const wire = await encryptSpaceChatMessageWithKey({
  id: 'msg-1', channelId: CH_HAUS, authorId: RAUS, authorName: 'Raus Peter',
  text: 'Ich bin noch da', timestamp: jetzt, type: 'text',
}, keyRausHaus);
const vorher = await decryptSpaceChatMessage(wire);
ok('… und seine Nachricht ist lesbar', vorher.result === 'decrypted' && vorher.msg.text === 'Ich bin noch da');

// Der Empfang lässt ihn durch — er ist ja Mitglied mit Schreibrolle.
ok('… und der Empfang nimmt sie an',
  await admitToPendingDecrypt(
    { authorId: RAUS, channelId: CH_HAUS },
    ['admin'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'admit');

// ── 3) DER RAUSWURF ─────────────────────────────────────────────────────────
//
// Nur der Haus-Stand ändert sich. Kein Ereignis, kein Aufräum-Aufruf, nichts —
// genau der Fall, der bisher durchrutschte: der Kanal ist noch offen, die
// Closure des Empfangs kennt die alte Liste.
schreibeHaus([mitglied(ICH, 'admin')], [RAUS, RAUS_PC]);

ok('die Tür antwortet sofort neu — ohne dass jemand sie benachrichtigt hat',
  !isSpaceMemberDevice(SPACE, RAUS));
ok('… auch für sein Zweitgerät', !isSpaceMemberDevice(SPACE, RAUS_PC));
ok('… und das Urteil für den Kanal lautet: belegt entfernt',
  judgeChannelSender(CH_HAUS, RAUS) === 'removed');

// ── 4) Der Riegel: unmöglich, nicht verboten ────────────────────────────────

ok('sein Schlüssel wird nicht mehr herausgegeben', loadReceivedSenderKey(RAUS, CH_HAUS) === null);
const rohNachLesen = JSON.parse(localStorage.getItem('aregoland_received_sender_keys'));
ok('… und ist im selben Zug WEGGEWORFEN, nicht nur abgelehnt (R6)',
  rohNachLesen[RAUS]?.[CH_HAUS] === undefined);

const nachher = await decryptSpaceChatMessage(wire);
ok('dieselbe Nachricht ist jetzt nicht mehr lesbar',
  nachher.result !== 'decrypted' && nachher.msg.text !== 'Ich bin noch da');

// Ein Rausgeworfener kann einen FRISCHEN Sender-Schlüssel nachschieben: die
// 1:1-Signal-Sitzung zu seinen früheren Mitgliedern besteht weiter, sie ist eine
// Kontakt-Sache und keine Haus-Sache. Gemessen wird hier der ROHE Speicher, nicht
// `loadReceivedSenderKey` — der Lese-Riegel würde den Eintrag beim Nachsehen
// ohnehin wegwerfen und damit dasselbe Ergebnis herstellen. Die Frage ist aber,
// ob er überhaupt erst abgelegt wurde.
saveReceivedSenderKey({ senderDeviceId: RAUS, channelId: CH_HAUS, keyBase64: generateSenderKeyBase64(), receivedAt: jetzt });
ok('ein FRISCHER Schlüssel von ihm wird gar nicht erst abgelegt',
  JSON.parse(localStorage.getItem('aregoland_received_sender_keys'))[RAUS]?.[CH_HAUS] === undefined);

// ── 5) Der Empfang hält auch die UNVERSCHLÜSSELTE Nachricht auf ─────────────
//
// Der Schlüssel-Riegel greift nur bei `enc`. Ein umgebauter Client schickt
// einfach Klartext — dagegen steht die Mitglieds-Stufe im Empfangs-Gate. Die
// Rollen werden hier bewusst so übergeben, wie die eingefrorene Closure sie
// noch kennt: „admin". Genau daran scheiterte es vorher.
ok('Klartext von einem Nicht-mehr-Mitglied wird abgewiesen — auch mit den alten Rollen in der Hand',
  await admitToPendingDecrypt(
    { authorId: RAUS, channelId: CH_HAUS },
    ['admin'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'not-member');
ok('… ebenso über den Raum-Kanal (der Weg, den ein Riegel je Kanal-Art vergisst)',
  await admitToPendingDecrypt(
    { authorId: RAUS, channelId: CH_RAUM },
    ['admin'],
    { writeRoles: ['admin'] },
  ) === 'not-member');
ok('… und über sein Zweitgerät',
  await admitToPendingDecrypt(
    { authorId: RAUS_PC, channelId: CH_HAUS },
    ['admin'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'not-member');
ok('ein verbliebenes Mitglied kommt weiter durch',
  await admitToPendingDecrypt(
    { authorId: ICH, channelId: CH_HAUS },
    ['admin'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'admit');
ok('die Rollen-Stufe dahinter bleibt scharf (Mitglied ohne Schreibrolle)',
  await admitToPendingDecrypt(
    { authorId: ICH, channelId: CH_HAUS },
    ['guest'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'not-writer');
ok('ein Kanal ohne Haus wird von der Mitglieds-Stufe nicht beurteilt (Gruppen-Anruf)',
  await admitToPendingDecrypt(
    { authorId: RAUS, channelId: CH_ANRUF },
    ['admin'],
    { writeRoles: ['admin'] },
  ) === 'admit');

// ── 6) Das vorsorgliche Wegräumen ───────────────────────────────────────────

// Den Raum-Kanal-Schlüssel hat noch niemand angefasst — er liegt also noch da.
const rohVorPrune = JSON.parse(localStorage.getItem('aregoland_received_sender_keys'));
ok('vor dem Aufräumen liegt sein Raum-Kanal-Schlüssel noch da',
  rohVorPrune[RAUS]?.[CH_RAUM] !== undefined);

const weggeraeumt = pruneReceivedSenderKeysOfNonMembers();
const rohNachPrune = JSON.parse(localStorage.getItem('aregoland_received_sender_keys'));
ok('das Aufräumen wirft genau einen Eintrag weg (den Raum-Kanal)', weggeraeumt === 1);
ok('… der Raum-Kanal-Schlüssel des Entfernten ist weg', rohNachPrune[RAUS]?.[CH_RAUM] === undefined);
ok('… sein Gruppen-Anruf-Schlüssel bleibt (kein Haus, keine Mitglieds-Frage)',
  rohNachPrune[RAUS]?.[CH_ANRUF]?.keyBase64 === keyRausAnruf);
ok('… und der Schlüssel des Gründers bleibt unangetastet',
  rohNachPrune[GRUENDER]?.[CH_HAUS]?.keyBase64 === keyGruender);
ok('ein zweiter Lauf wirft nichts mehr weg (idempotent)',
  pruneReceivedSenderKeysOfNonMembers() === 0);

// ── 7) Der zweite Weg: die Raum-Aufgaben ────────────────────────────────────

// A complete task as the app builds it — the receiver checks the shape.
const aufgabe = (id, titel) => ({
  id, spaceId: SPACE, title: titel, assignedTo: [], status: 'open', proofRequired: false,
  proofVisibility: 'requester_and_assignee', tags: [], createdBy: GRUENDER, createdAt: jetzt, updatedAt: jetzt,
});

handleRoomTaskUpsert({ _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-1', 'Von einem Fremden') }, RAUS);
ok('eine Aufgaben-Änderung des Entfernten wird NICHT angenommen',
  loadRoomTasks(SPACE).length === 0);

handleRoomTaskUpsert({ _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-1', 'Von einem Fremden') }, RAUS_PC);
ok('… auch nicht von seinem Zweitgerät', loadRoomTasks(SPACE).length === 0);

handleRoomTaskUpsert({ _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-1', 'Ohne Absender') }, null);
ok('… und ohne belegbaren Absender erst recht nicht (S10)', loadRoomTasks(SPACE).length === 0);

handleRoomTaskUpsert({ _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-2', 'Vom Gründer') }, GRUENDER);
ok('vom Gründer kommt sie an', loadRoomTasks(SPACE).some(t => t.id === 't-2'));

handleRoomTaskRemove({ _t: 'room_task_remove', spaceId: SPACE, taskId: 't-2', removedAt: jetzt }, RAUS);
ok('ein Lösch-Paket des Entfernten wirkt nicht', loadRoomTasks(SPACE).some(t => t.id === 't-2'));

handleRoomTaskComment({
  _t: 'room_task_comment', spaceId: SPACE,
  comment: { id: 'c-1', roomTaskId: 't-2', authorId: RAUS, text: 'Mische mit', createdAt: jetzt },
}, RAUS);
ok('ein Kommentar des Entfernten kommt nicht an', loadRoomTaskComments(SPACE).length === 0);

handleRoomTaskComment({
  _t: 'room_task_comment', spaceId: SPACE,
  comment: { id: 'c-2', roomTaskId: 't-2', authorId: GRUENDER, text: 'Passt', createdAt: jetzt },
}, GRUENDER);
ok('… vom Gründer schon', loadRoomTaskComments(SPACE).some(c => c.id === 'c-2'));

handleRoomTaskRemove({ _t: 'room_task_remove', spaceId: SPACE, taskId: 't-2', removedAt: jetzt }, GRUENDER);
ok('… und sein Lösch-Paket wirkt', !loadRoomTasks(SPACE).some(t => t.id === 't-2'));

// ── 7b) Der Wettlauf, den der Riegel NICHT gewinnen darf ───────────────────
//
// Ein frisch beigetretenes Mitglied (und genauso ein frisch verknüpftes
// Zweitgerät) verteilt seinen Sender-Schlüssel, sobald ES den Kanal öffnet —
// der Beweis seiner Zugehörigkeit reist auf einem anderen Weg. Trifft der
// Schlüssel zuerst ein, sieht er für dieses Gerät aus wie der eines Fremden.
// GELESEN wird er trotzdem nicht (Nicht-Wissen ist ein Nein, S10) — aber
// WEGGEWORFEN darf er nicht werden: nachgereicht würde er erst beim nächsten
// Kanal-Öffnen des Absenders, aus einem gelösten Wettlauf würde ein neuer.
const NEU = 'AL-neu';
const keyNeu = generateSenderKeyBase64();
ok('ein noch unbekannter Absender ist „unbekannt", nicht „belegt entfernt"',
  judgeChannelSender(CH_HAUS, NEU) === 'unknown');
saveReceivedSenderKey({ senderDeviceId: NEU, channelId: CH_HAUS, keyBase64: keyNeu, receivedAt: jetzt });
ok('sein Schlüssel wird angenommen (kein Beleg, dass er nicht dazugehört)',
  JSON.parse(localStorage.getItem('aregoland_received_sender_keys'))[NEU]?.[CH_HAUS]?.keyBase64 === keyNeu);
ok('… gelesen wird er trotzdem nicht', loadReceivedSenderKey(NEU, CH_HAUS) === null);
ok('… und das Nachsehen wirft ihn NICHT weg',
  JSON.parse(localStorage.getItem('aregoland_received_sender_keys'))[NEU]?.[CH_HAUS]?.keyBase64 === keyNeu);
ok('… auch das Aufräumen lässt ihn liegen', pruneReceivedSenderKeysOfNonMembers() === 0);
ok('… geschrieben werden darf er ebenfalls nicht',
  await admitToPendingDecrypt(
    { authorId: NEU, channelId: CH_HAUS },
    ['admin'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'not-member');

// Der Beitritt kommt an — ab jetzt trägt der Schlüssel, ohne dass er neu
// geschickt werden musste.
schreibeHaus([mitglied(ICH, 'admin'), mitglied(NEU, 'admin')], [RAUS, RAUS_PC]);
ok('sobald sein Beitritt ankommt, trägt der aufgehobene Schlüssel',
  loadReceivedSenderKey(NEU, CH_HAUS)?.keyBase64 === keyNeu);
schreibeHaus([mitglied(ICH, 'admin')], [RAUS, RAUS_PC]);

// ── 8) Wieder aufgenommen: der Riegel ist keine Einbahnstraße ───────────────

schreibeHaus([mitglied(ICH, 'admin'), mitglied(RAUS, 'admin', [RAUS_PC])]);
ok('nach dem Wieder-Aufnehmen darf er sofort wieder schreiben',
  await admitToPendingDecrypt(
    { authorId: RAUS, channelId: CH_HAUS },
    ['admin'],
    { writeRoles: ['founder', 'admin'] },
  ) === 'admit');
handleRoomTaskUpsert({ _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-3', 'Wieder dabei') }, RAUS);
ok('… und seine Aufgaben kommen wieder an', loadRoomTasks(SPACE).some(t => t.id === 't-3'));

// ── 9) Der Zwischenspeicher darf nie älter sein als der Haus-Stand ──────────
//
// Die Tür merkt sich den gelesenen Haus-Stand, um nicht bei jeder Frage neu zu
// zerlegen. Verglichen wird die Rohform selbst — nicht ein Ereignis, das ein
// Schreiber vergessen kann. Ein per `removeItem` geleerter Stand ist der härteste
// Fall: keine Zeichenkette mehr, wo eben noch eine war.
resetSpaceMemberGateCache();
ok('nach dem Vergessen antwortet sie unverändert', isSpaceMemberDevice(SPACE, RAUS));
localStorage.removeItem('aregoland_spaces');
ok('ein geleerter Haus-Stand heißt: kein Haus, also kein Mitglied',
  !isSpaceMemberDevice(SPACE, RAUS) && spaceIdOfChannel(CH_HAUS) === null);
localStorage.setItem('aregoland_spaces', 'kaputt{');
ok('ein unlesbarer Haus-Stand ebenso — fail-closed, nicht fail-open',
  !isSpaceMemberDevice(SPACE, RAUS) && judgeChannelSender(CH_HAUS, RAUS) === 'no-space');

// ── 10) The P2P binding: the sender comes from the pair room, not the packet ─
//
// There is no default for the sender in the receivers (a forgotten caller
// would run on silently), so TypeScript enforces the argument. What the types
// cannot see is WHICH sender is handed in. Until 2373 this was held by a regex
// over the source, and `roomId = (msg as any).fromRoomId ?? roomId;` in front
// of the call let the packet pick its sender room while the regex stayed green
// (1352h). Now the three `manager.onRoomTask*` callbacks and `roomTaskSender`
// are cut out of `use-p2p-handlers.ts` and DRIVEN, with the real modules the
// file imports: the removed member sends through his own pair room while the
// packet claims the founder's. Counter-probe: the founder's own pair room gets
// through on the same path, so the path really runs.
{
  const { cut, drive, importsFor } = await import('./harness/source-reader.mjs');
  const P2P = 'src/app/hooks/use-p2p-handlers.ts';
  schreibeHaus([mitglied(ICH, 'admin')], [RAUS, RAUS_PC]);
  resetSpaceMemberGateCache();
  const real = await importsFor(P2P, [
    'getPeerIdFromRoomId', 'loadIdentity', 'ownIdentityForRoom', 'handleRoomTaskUpsert', 'handleRoomTaskRemove', 'handleRoomTaskComment',
    // 4350b: the callbacks answer a receipt verdict.
    'neverFiled', 'FILED', 'ROOM_TASK_REFUSED_WHY',
  ]);
  const senderCut = cut(P2P, 'roomTaskSender');
  ok('stage: roomTaskSender is cut out of the P2P handlers', !!senderCut.node);
  const roomTaskSender = senderCut.node ? drive(senderCut.text, real, { strict: true, name: P2P }).value : () => null;
  const scope = { ...real, roomTaskSender };
  const callback = (kind) => {
    const c = cut(P2P, { callArg: `manager.onRoomTask${kind}` });
    ok(`stage: the onRoomTask${kind} callback is cut out`, !!c.node);
    return c.node ? drive(c.text, scope, { strict: true, name: P2P }).value : () => {};
  };
  const onUpsert = callback('Upsert');
  const onRemove = callback('Remove');
  const onComment = callback('Comment');
  const room = (peer) => [ICH, peer].sort().join(':');
  // What a rebuilt client puts into the packet to pose as the founder.
  const lie = { fromRoomId: room(GRUENDER), roomId: room(GRUENDER), senderId: GRUENDER, deviceId: GRUENDER, from: GRUENDER };

  onUpsert(room(RAUS), { _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-p2p-1', 'Via P2P'), ...lie });
  ok('driven: an upsert through the removed member\'s pair room is refused, whatever sender the packet claims',
    !loadRoomTasks(SPACE).some(t => t.id === 't-p2p-1'));
  onUpsert(room(GRUENDER), { _t: 'room_task_upsert', spaceId: SPACE, task: aufgabe('t-p2p-2', 'From the founder') });
  ok('counter-probe driven: the same upsert through the founder\'s pair room arrives (the path runs)',
    loadRoomTasks(SPACE).some(t => t.id === 't-p2p-2'));

  onComment(room(RAUS), {
    _t: 'room_task_comment', spaceId: SPACE, ...lie,
    comment: { id: 'c-p2p-1', roomTaskId: 't-p2p-2', authorId: GRUENDER, text: 'Via P2P', createdAt: jetzt },
  });
  ok('driven: a comment through the removed member\'s pair room is refused',
    !loadRoomTaskComments(SPACE).some(c => c.id === 'c-p2p-1'));
  onComment(room(GRUENDER), {
    _t: 'room_task_comment', spaceId: SPACE,
    comment: { id: 'c-p2p-2', roomTaskId: 't-p2p-2', authorId: GRUENDER, text: 'Fine', createdAt: jetzt },
  });
  ok('counter-probe driven: the founder\'s comment arrives', loadRoomTaskComments(SPACE).some(c => c.id === 'c-p2p-2'));

  onRemove(room(RAUS), { _t: 'room_task_remove', spaceId: SPACE, taskId: 't-p2p-2', removedAt: jetzt, ...lie });
  ok('driven: a removal through the removed member\'s pair room does not take effect',
    loadRoomTasks(SPACE).some(t => t.id === 't-p2p-2'));
  onRemove(room(GRUENDER), { _t: 'room_task_remove', spaceId: SPACE, taskId: 't-p2p-2', removedAt: jetzt });
  ok('counter-probe driven: the founder\'s removal takes effect', !loadRoomTasks(SPACE).some(t => t.id === 't-p2p-2'));
}

console.log(failed === 0 ? '\nAlle Prüfungen grün.' : `\n${failed} Prüfung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
