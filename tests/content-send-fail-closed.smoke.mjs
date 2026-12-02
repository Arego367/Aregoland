// Guard + behaviour smoke for the fail-closed bolt on content sends (886).
//
// BACKGROUND. Since 454cn a 1:1 message NEVER leaves over the unverified (plain
// ECDH) line — `chatFailClosed` blocks it, the caller holds it, and when the
// line is upgraded to the verified Signal line (`flushAfterSignalConverged` →
// 'connected') it goes out after. Only `send`/`sendFile`/`sendMoment` had the
// bolt at first: the container discussion comment (5.51) and the other content
// packets (appointment, task, pinboard, shopping, pocket money, profile …)
// slipped out over the same unverified line.
//
// WHAT IS MEASURED (rebuilt 2373b — up to then part 1 was a regex over the
// method bodies and part 2 a hand-made manager mock plus two mirror helpers;
// a `return false;` at the top of `chatFailClosed`, or the bolt line in
// `sendTaskDiscussion` commented out, left this run green):
//
//   PART 1 (guard, driven): EVERY public `send*` method of the P2PManager is
//   classified — content (bolt required), pure control signal (no bolt) or own
//   bolt (call). A NEW, unclassified send* method turns this run red. Then
//   every classified method is CALLED on the real P2PManager, over a fake
//   channel that records frames, once on an unverified ECDH line and once on a
//   verified Signal line: a content send puts no frame on the ECDH line (and a
//   frame on the Signal line — the counter-probe that the call shape reaches
//   the wire at all); a control send goes out on the ECDH line too.
//
//   PART 2 (behaviour, driven): the real `onSendTaskDiscussion`
//   (use-calendar-sync-outbox.ts) and the real `flushPending`
//   (use-p2p-handlers.ts) are cut out of their hooks
//   (tests/harness/source-reader.mjs) and run against the real manager and the
//   real chat outbox (chats.ts): the comment held on the ECDH line waits in
//   the outbox WITH its container reference, and after the upgrade goes out as
//   a `task_discussion` frame, not as bare chat text. `flushPendingEdit` is
//   driven the same way for the edit bolt.
//
// Measured mutants (p2p-manager.ts unless named), each red:
//   `return false;` as first statement of chatFailClosed   -> part 1, every content send
//   `// if (await this.chatFailClosed(roomId)) return false;` in sendTaskDiscussion
//                                                         -> part 1 sendTaskDiscussion + part 2
//   `if (false && await this.chatFailClosed(roomId)) …`   -> the same
//   use-p2p-handlers.ts: flush picks `manager.send` for every item -> part 2
//   use-calendar-sync-outbox.ts: savePendingMessage call commented out -> part 2
//   a new send* method without an entry in a list        -> 'every send* method is classified'
//
// Not driven here: askBeforeResend (the 1816 ask before resending, handed in
// as "not asked") and the file queue (handed in as empty) — they have their
// own runs.
//
// Runs as:  npx tsx tests/content-send-fail-closed.smoke.mjs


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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// ── PART 1: every send* method classified, and each one driven ─────────────

/** Inhalt über eine 1:1-Leitung → Riegel PFLICHT. Aufrufer hält + liefert nach. */
const CONTENT_SENDS = [
  // Chat-Kern (Text, Datei, Container-Kommentar 5.51)
  'send', 'sendFile', 'sendTaskDiscussion',
  // Der neue Text einer bearbeiteten Nachricht — Outbox: addEditPending
  'sendEdit',
  // Termine/Kalender (5.x) — Outbox: addCalendarPending
  'sendCalendarInvite', 'sendCalendarRsvp', 'sendCalendarProposal',
  'sendCalendarProposalResponse', 'sendEventAlternativeProposal',
  // Zurückgeholter Verlauf (901) — der Auftrag bleibt liegen und wird beim
  // nächsten Flush KOMPLETT neu geschickt (flushRestoreGrant).
  'sendHistoryRestoreChunk',
  // Zurückgeholte Termine (901) — Inhalt, darum geriegelt. Anders als der
  // Verlauf hat die Antwort noch KEINEN Halte-/Nachliefer-Weg: sie ist ein
  // Sofort-Reflex auf die eingehende Anfrage und bricht bei `false` nur ab.
  // Bleibt Inhalt, gehört also hierher — der fehlende Auftrag ist offen.
  'sendCalendarResyncOffer',
  // Haus-Relays (6.11/6.12) — Outbox: addBookingPending / addAbsencePending
  'sendBookingRelay', 'sendAbsenceRelay',
  // Geteilte Aufgaben/Listen (5.5x) — Outbox-first: addTaskPending
  'sendTaskInvite', 'sendTaskStatusUpdate', 'sendTaskListInvite',
  'sendTaskListItemStatus', 'sendTaskApprovalReport', 'sendTaskApprovalDecision',
  'sendTaskInviteDecline',
  // Raum-Aufgaben (Haus) — Outbox: addRoomTaskPending
  'sendRoomTaskUpsert', 'sendRoomTaskComment',
  // Kreis-Momente — Outbox: addMomentPending
  'sendMoment', 'sendMomentReact', 'sendMomentComment',
  // Familien-/Gruppen-Inhalte (11.x) — je eigene Outbox
  'sendPocketMoneyConfig', 'sendPocketMoneyEntry', 'sendPocketMoneyRequest',
  'sendFamilyReward', 'sendFamilyRound', 'sendGroupAreaConfig',
  'sendPinboard', 'sendBringList', 'sendFoodOffer', 'sendShoppingList', 'sendPoll',
  'sendCostItem', 'sendBudgetItem', 'sendAttachment',
  // Stundenplan (11.31) — Faecher, Raeume, Lehrkraefte eines Kindes; Outbox:
  // addTimetablePending
  'sendTimetablePlan',
  // „Mahlzeiten teilen" (0.1.106) — Outbox: addMealSuggestionPending
  'sendMealSuggestion',
  // Profil/Geräte-Liste — Nachlieferung ist der Neu-Versand bei jedem 'connected'
  // (flushProfileShare / flushDeviceRoster)
  'sendProfileShare', 'sendAvatarChunks', 'sendDeviceRoster',
  // Gruppen-Fan-out — riegelt je Ziel-Leitung (chatFailClosed(target.roomId))
  'sendGroupText', 'sendGroupFile', 'sendGroupEvent',
  // 1816: die Nachfrage vor dem Nachsenden. KEIN Inhalt — aber die Kennungen
  // GEHALTENER Inhalte, und ihre Antwort raeumt Warteschlangen. Auf einer
  // ungeprueften Leitung bekaeme ein Dazwischensitzender genau die Kennungen, mit
  // denen er eine Antwort faelschen und gehaltene Sendungen still verschwinden
  // lassen koennte (Sicherheits-Pruefung in 1816). Darum geriegelt; ohne Frage
  // wird nachgesendet wie vorher, und das ist dort ohnehin zurueckgehalten.
  'sendDeliveryHaveRequest',
  // 2912w: key material of group encryption and group calls — the server must
  // never read it. Replay: the welcome outbox (addWelcomePending) and
  // sendGroupCallKeyWithRetry (App.tsx).
  'sendMlsWelcome', 'sendGroupCallKey',
  // 3207: names only over Signal. The group ring carries the caller's and the
  // round's name and fails closed like a 1:1 call (454cn) — the caller repeats
  // within the ring window and reports the failure (App.tsx `ringFailed`).
  // The history question carries the asker's name; it waits as `restore-ask`
  // and goes with the 'connected' flush after convergence (flushRestoreAsk).
  'sendGroupCallRing', 'sendHistoryRestoreRequest',
  // 1490af: the ask for a waiting moment medium names the moment it wants. It
  // waits on the moment (`mediaWaiting.asked`) and goes with the 'connected'
  // flush (flushMomentMediaAsks).
  'sendMomentMediaRequest',
  // 5042: "a call is running, these devices are in it" to the members not in
  // it — device ids of a running call, so bolted like the ring. Replay: the
  // caller repeats it every 20 s while the call runs and marks a member told
  // only on `true` (App.tsx groupCallLiveToldRef).
  'sendGroupCallLive',
  // 5737c: the Nest invitation carries the place's claim and key half; the
  // decline names the place. Both wait in their house queues (nest-invite.ts)
  // and go with the 'connected' flush (flushPendingNestInvites).
  'sendNestInvite', 'sendNestInviteAnswer',
];

/**
 * Reine Steuer-Signale (IDs/Zeitstempel, kein Nutzer-Inhalt) → KEIN Riegel.
 * Ein Rückzug/Löschen soll die Gegenseite auch dann erreichen, wenn die Linie
 * (noch) ungeprüft ist; er trägt nichts, was dort nicht schon liegt.
 */
const CONTROL_SENDS = [
  'sendDelete', 'sendChatClear',
  'sendDeliveryStateRequest', 'sendDeliveryState',
  'sendCalendarInviteCancel', 'sendTaskInviteRevoke', 'sendTaskListInviteRevoke',
  'sendRoomTaskRemove', 'sendMomentRevoke',
  'sendGroupCallCancel',
];

/**
 * Trägt Inhalt, hat aber KEINEN Halte-/Nachliefer-Weg — darum bewusst NICHT
 * geriegelt (fail-closed wäre hier stiller Verlust).
 *
 * DIE LISTE IST LEER UND SOLL ES BLEIBEN. Der letzte Eintrag (`sendEdit`) hat
 * seine Warteschlange bekommen (seit 4349 im reisenden Topf, chat-signals.ts) und steht jetzt normal unter
 * den geriegelten Inhalts-Sends. Wer hier etwas einträgt, nimmt einen stillen
 * Verlust in Kauf — der richtige Weg ist eine Outbox, nicht ein Loch im Riegel.
 */
const CONTENT_WITHOUT_REPLAY = [];

/** Bringt seinen eigenen 454cn-Riegel mit (blockt selbst auf 'ecdh'). */
const OWN_GATE = ['sendCallSignal'];

const reader = await import('./harness/source-reader.mjs');
const { ts, parse, cut, drive, importsFor, findAll, settle } = reader;
const MANAGER = 'src/app/lib/p2p-manager.ts';

// The public async send* methods of the class, read as the compiler sees them.
const managerClass = findAll(parse(MANAGER), (n) => ts.isClassDeclaration(n) && n.name?.text === 'P2PManager')[0];
const declared = (managerClass?.members ?? [])
  .filter((m) => ts.isMethodDeclaration(m) && m.body && ts.isIdentifier(m.name) && /^send[A-Za-z]*$/.test(m.name.text)
    && (m.modifiers ?? []).some((k) => k.kind === ts.SyntaxKind.AsyncKeyword)
    && !(m.modifiers ?? []).some((k) => k.kind === ts.SyntaxKind.PrivateKeyword || k.kind === ts.SyntaxKind.ProtectedKeyword))
  .map((m) => m.name.text);
ok(declared.length > 40, `stage: the public send* methods are read from the class (${declared.length})`);
const classified = new Set([...CONTENT_SENDS, ...CONTROL_SENDS, ...CONTENT_WITHOUT_REPLAY, ...OWN_GATE]);

const unclassified = declared.filter((n) => !classified.has(n));
ok(unclassified.length === 0,
  `every send* method is classified (not classified: ${unclassified.join(', ') || '—'})`);

const missingInSource = [...classified].filter((n) => !declared.includes(n));
ok(missingInSource.length === 0,
  `no dead entry in the lists (no longer in the code: ${missingInSource.join(', ') || '—'})`);

const { P2PManager, SEND_WAY_KINDS } = await import('../src/app/lib/p2p-manager.ts');
const { resendFromQueue } = await import('../src/app/lib/delivery-resend.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');

const ME = 'geraet-ich-00000000000000';
const PEER = 'geraet-peer-0000000000000';
const ROOM = deriveRoomId(ME, PEER);
// 1817: the text queue lives in the travelling pot and is kept per TARGET
// device — this device has to know who it is.
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, keyType: 'jwk' }));

/**
 * The real P2PManager with one line to PEER over a channel that records every
 * frame. 'ecdh' = a fresh line with only the server-brokered key (unverified),
 * 'signal' = the verified Signal line. Encryption is the identity (the channel
 * is fake anyway), so a frame reads as its JSON.
 */
function lineManager(security) {
  const m = new P2PManager();
  const frames = [];
  const conn = {
    roomId: ROOM, pc: null,
    sessionKey: {},
    signalSession: security === 'signal' ? { verified: true } : null,
    peerDeliveryCapable: true, peerHaveCapable: true,
    channel: { readyState: 'open', bufferedAmount: 0, send: (x) => frames.push(String(x)), addEventListener() {}, removeEventListener() {} },
  };
  m.conns.set(ROOM, conn);
  m.encryptForConn = async (_c, plain) => plain;
  m.encryptForRelay = async (_c, plain) => plain;
  return { m, frames, conn };
}

/** Group sends take a room ticket per member; this is the row they carry. */
const GROUP_KIND = { sendGroupText: 'group-message', sendGroupFile: 'group-file', sendGroupEvent: 'group-timeline' };
const probe = { _t: 'probe', groupId: 'g1', eventId: 'e1', id: 'x1', taskId: 't1', listId: 'l1', momentId: 'm1', poll: {}, plan: {}, item: {}, action: 'offer' };

/**
 * One call of `name` on `m`, in the shape its signature wants. A method whose
 * row needs a room ticket gets one from the real resend door, as the app does.
 * Returns true when the method reported success.
 */
async function callSend(m, name) {
  const shape = (room) => {
    switch (name) {
      case 'sendFile': return m.sendFile(room, 'eA==', 'x.bin', 'application/octet-stream', 'f-1');
      case 'sendTaskDiscussion': return m.sendTaskDiscussion(room, 'comment', 'tdm-p', 't1', 'Task');
      case 'sendAttachment': return m.sendAttachment(room, { attachmentId: 'a1', dataUrl: 'data:x', mime: 'x', groupId: 't1', scope: 'task', senderDeviceId: ME });
      case 'sendDeliveryHaveRequest': return m.sendDeliveryHaveRequest(room, 'p1', [{ id: 'i1', k: 'msg' }]);
      // N2 P2P step: the core writes only a real call signal (`callSignalText`).
      case 'sendCallSignal': return m.sendCallSignal(room, { _t: 'call', action: 'offer', callType: 'audio', sdp: 'v=0' });
      default:
        if (GROUP_KIND[name]) {
          return m[name]({ evt: probe, groupId: 'g1', msgId: 'gm-1', text: 'x', fileData: 'eA==', fileName: 'x', fileMime: 'x',
            senderDeviceId: ME, senderName: 'I', perMemberRoomIds: [{ deviceId: PEER, room }] }).then((r) => r[0]?.delivered === true);
        }
        return m[name](room, probe, 'g1', 'x', 'y');
    }
  };
  const kinds = GROUP_KIND[name] ? [GROUP_KIND[name]] : SEND_WAY_KINDS[name];
  try {
    const r = kinds
      ? await resendFromQueue({ kind: kinds[0], roomId: ROOM, receipt: null, unackedBefore: null, via: 'queue' }, shape)
      : await shape(ROOM);
    return r === true;
  } catch (e) {
    return `throws ${e?.message}`;
  }
}

/** Frames `name` puts on a fresh line of the given security, and what it answered. */
async function framesOn(security, name) {
  const { m, frames } = lineManager(security);
  const said = await callSend(m, name);
  await settle();
  return { n: frames.length, said };
}

for (const name of CONTENT_SENDS) {
  const ecdh = await framesOn('ecdh', name);
  const signal = await framesOn('signal', name);
  ok(signal.n > 0 && signal.said === true,
    `${name}: counter-probe — on the verified line the call reaches the wire (${signal.n} frame(s), answered ${signal.said})`);
  ok(ecdh.n === 0 && ecdh.said === false,
    `${name}: content send holds on the unverified ECDH line — no frame, answers false (${ecdh.n} frame(s), answered ${ecdh.said})`);
}
for (const name of [...CONTROL_SENDS, ...CONTENT_WITHOUT_REPLAY]) {
  const ecdh = await framesOn('ecdh', name);
  ok(ecdh.n > 0, `${name}: control send goes out on the ECDH line too, no bolt (${ecdh.n} frame(s))`);
}
for (const name of OWN_GATE) {
  const ecdh = await framesOn('ecdh', name);
  const signal = await framesOn('signal', name);
  ok(signal.n > 0, `${name}: counter-probe — on the verified line it goes out (${signal.n} frame(s))`);
  ok(ecdh.n === 0 && ecdh.said === false, `${name}: its own 454cn bolt blocks the ECDH line (${ecdh.n} frame(s))`);
}
ok(CONTENT_WITHOUT_REPLAY.length === 0,
  'no content send without a replay path any more (the exception list is empty)');

// ── PART 2: the held comment arrives after convergence — driven ─────────────

const { loadPendingMessages, removePendingMessages, savePendingMessage } = await import('../src/app/lib/chats.ts');
const { packetKey, wasRecentlySent } = await import('../src/app/lib/contact-delivery.ts');

const SENDER = 'src/app/hooks/use-calendar-sync-outbox.ts';
const HOOK = 'src/app/hooks/use-p2p-handlers.ts';
const line = lineManager('ecdh');
const manager = line.m;
const upgrade = () => { line.conn.signalSession = { verified: true }; };
const frames = () => line.frames.map((f) => { try { return JSON.parse(f); } catch { return { raw: f }; } });

// The sender: onSendTaskDiscussion with its own module-level room issuer.
const issuerCut = cut(SENDER, (n) => ts.isCallExpression(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === 'beforeDoorIssuer');
const sendCut = cut(SENDER, 'onSendTaskDiscussion');
ok(!!issuerCut.node && !!sendCut.node, 'stage: onSendTaskDiscussion and its room issuer are cut out of the hook');
const senderImports = await importsFor(SENDER, ['deriveRoomId', 'savePendingMessage', 'recordContactSend', 'markPacketSent', 'packetKey', 'claimSendRoomIssuer']);
const onSendTaskDiscussion = drive(sendCut.text, {
  ...senderImports,
  beforeDoorIssuer: drive(issuerCut.text, senderImports, { strict: true, name: SENDER }).value,
  myDeviceId: ME,
  // 3301 (H5c): the side of the identity the task belongs to — here the page.
  selfSide: () => ({ myDeviceId: ME }),
  manager,
}, { strict: true, name: SENDER }).value;
const sendComment = (msgId, text, relatedTaskId, relatedTaskTitle) =>
  onSendTaskDiscussion(new CustomEvent('x', { detail: { peerDeviceId: PEER, msgId, text, relatedTaskId, relatedTaskTitle } }));

// The flush: flushPending with the hook's real imports. The ask-before-resend
// round (1816) answers "not asked", the file queue is empty.
const flushCut = cut(HOOK, 'flushPending');
ok(!!flushCut.node, 'stage: flushPending is cut out of the hook');
const flushNames = ['setPendingOrderDeadlines', 'loadPendingMessages', 'loadIdentity', 'ownIdentityForRoom',
  'getPeerIdFromRoomId', 'loadOrders', 'tryingEndedFor', 'forgetContactSend', 'mayIDeliver', 'takeBrakeTurn', 'loadGroupMembers',
  'endPendingMessageTrying', 'packetKey', 'wasRecentlySent', 'markPacketSent', 'clearedByFor', 'resendFromQueue', 'ownShareableName',
  'groupWireMeta', 'unmarkPacketSent', 'bumpPendingMessageAttempts', 'quietAfterFor', 'removePendingMessages', 'logDiag', 'shortId',
  'endPendingFileTrying', 'bumpPendingFileAttempts', 'removePendingFiles', 'updateMessagesStatus'];
const flushPending = drive(flushCut.text, {
  ...(await importsFor(HOOK, flushNames)),
  manager,
  flushingRooms: new Set(),
  askBeforeResend: async () => null,
  flushPendingChatClear: async () => {},
  setPendingFileDeadlines: async () => {},
  loadPendingFiles: async () => [],
  pendingFileSource: async () => null,
  markiereKreisWegVonMir: () => {},
  activeChatDataRef: { current: null },
  activeChatStatusRef: { current: null },
}, { strict: true, name: HOOK }).value;
const flushOnce = async () => { await flushPending(ROOM); await settle(); };

// 1) Unverified line: the bolt holds the comment back.
await sendComment('tdm-1', 'Mache ich morgen', 'task-7', 'Müll rausbringen');
await settle();
ok(line.frames.length === 0, `on the unverified line the comment does NOT go out (${line.frames.length} frame(s))`);

const queued = loadPendingMessages(ROOM);
ok(queued.length === 1 && queued[0].msgId === 'tdm-1', 'it waits in the chat outbox (no silent loss)');
ok(queued[0]?.relatedTaskId === 'task-7' && queued[0]?.relatedTaskTitle === 'Müll rausbringen',
  'the container reference waits with it (else it would arrive without its task pill)');
ok(!wasRecentlySent(packetKey(ROOM, 'msg', 'tdm-1')),
  'the resend throttle is NOT set (a failure must not count as sent)');

// 2) A flush on the still unverified line changes nothing.
await flushOnce();
ok(line.frames.length === 0 && loadPendingMessages(ROOM).length === 1,
  `a flush before convergence leaves it in the outbox and sends nothing (${line.frames.length} frame(s))`);

// 3) After the upgrade to Signal it goes out as task_discussion WITH its reference.
upgrade();
await flushOnce();
const out = frames();
ok(out.length === 1 && out[0].id === 'tdm-1',
  `counter-probe: after convergence the flush puts the comment on the line (${out.length} frame(s))`);
ok(out[0]?.relatedTaskId === 'task-7' && out[0]?.relatedTaskTitle === 'Müll rausbringen' && out[0]?.text === 'Mache ich morgen',
  'after convergence it goes out as task_discussion: text AND container reference unchanged (not bare text)');

// 4) The receipt clears it; after that nothing goes out again.
removePendingMessages(ROOM, ['tdm-1']);
line.frames.length = 0;
await flushOnce();
ok(line.frames.length === 0, 'receipted = out of the outbox, no double send');

// 5) No regression: plain text without a container reference goes via send().
savePendingMessage(ROOM, 'msg-2', 'Hallo');
await flushOnce();
const plain = frames();
ok(plain.length === 1 && plain[0].id === 'msg-2' && plain[0].text === 'Hallo' && !('relatedTaskId' in plain[0]),
  'a plain 1:1 text goes out unchanged over send()');

// 6) The edit bolt's hold path: flushPendingChatSignals (4349: the correction
//    lies in the travelling pot, `chat-signals.ts`), driven.
{
  const { addEditPending, loadEditPending } = await import('../src/app/lib/chat-signals.ts');
  const editCut = cut(HOOK, 'flushPendingChatSignals');
  ok(!!editCut.node, 'stage: flushPendingChatSignals is cut out of the hook');
  const ed = lineManager('ecdh');
  const flushPendingChatSignals = drive(editCut.text, {
    ...(await importsFor(HOOK, ['editReceipts', 'deleteReceipts', 'loadEditPending', 'loadDeletePending', 'removeEditPending',
      'removeDeletePending', 'flushReceiptQueue', 'resendFromQueue'])),
    manager: ed.m,
  }, { strict: true, name: HOOK }).value;
  ok(addEditPending(ROOM, 'msg-e', 'neuer Text'), 'stage: the correction is laid into the pot');
  await flushPendingChatSignals(ROOM);
  ok(ed.frames.length === 0 && loadEditPending(ROOM).length === 1,
    'an edit held on the ECDH line stays in the edit outbox');
  ed.conn.signalSession = { verified: true };
  await flushPendingChatSignals(ROOM);
  ok(ed.frames.length === 1 && loadEditPending(ROOM).length === 0,
    'flushPendingChatSignals hands a held edit text on after convergence and then clears it (a peer that does not acknowledge)');
}

// ── PART 4 (2912w): the RECEIVE side is fail-closed too ─────────────────────
{
  const rx = new P2PManager();
  const onSignal = { roomId: ROOM, sessionKey: {}, signalSession: { verified: true } };
  let dropped = false;
  try { await rx.decryptForConn(onSignal, JSON.stringify({ t: 'delete', ct: 'xx' })); } catch (e) { dropped = /fail-closed/.test(String(e?.message)); }
  ok(dropped, 'an ECDH frame on a line with a Signal session is dropped before decrypting (fail-closed)');
  let plainDropped = false;
  try { await rx.decryptForConn(onSignal, JSON.stringify({ ct: 'xx' })); } catch (e) { plainDropped = /fail-closed/.test(String(e?.message)); }
  ok(plainDropped, 'the untagged ECDH chat frame is dropped on a Signal line as well');
  let idReached = false;
  try { await rx.decryptForConn(onSignal, JSON.stringify({ t: 'id', ct: 'xx' })); } catch (e) { idReached = !/fail-closed/.test(String(e?.message)); }
  ok(idReached, 'the ECDH id handshake still reaches the decrypt (convergence keeps working)');
}

console.log(failed === 0 ? '\nAll checks green.' : `\n${failed} check(s) red.`);
process.exit(failed === 0 ? 0 : 1);
