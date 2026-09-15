// Wächter + Verhaltens-Smoke für den fail-closed-Riegel auf Inhalts-Sends (886).
//
// HINTERGRUND. Eine 1:1-Nachricht geht seit 454cn NIE über die ungeprüfte
// (reine ECDH-) Leitung raus — `chatFailClosed` blockt sie, der Aufrufer hält
// sie zurück, und beim Hochstufen auf die geprüfte Signal-Linie
// (`flushAfterSignalConverged` → 'connected') geht sie nach. Den Riegel hatten
// aber nur `send`/`sendFile`/`sendMoment`: der Container-Diskussions-Kommentar
// (5.51) und die übrigen Inhalts-Pakete (Termin, Aufgabe, Pinnwand, Einkauf,
// Taschengeld, Profil …) rutschten über dieselbe ungeprüfte Leitung hinaus.
//
// Zwei Dinge hält dieser Lauf fest:
//
//   TEIL 1 (Wächter): JEDE `send*`-Methode des P2PManagers ist eingeordnet —
//   Inhalt (Riegel Pflicht), reines Steuer-Signal (kein Riegel) oder eigener
//   Riegel (Anruf). Eine NEUE, nicht eingeordnete send*-Methode macht diesen
//   Lauf rot: so kann kein Inhalts-Send mehr still ohne Riegel dazukommen.
//   Der Riegel darf zudem nur dort stehen, wo der Aufrufer den `false`-Fall
//   HÄLT und nachliefert — sonst wäre fail-closed ein stiller Verlust.
//
//   TEIL 2 (Verhalten): Der zurückgehaltene Diskussions-Kommentar liegt in der
//   Chat-Outbox (chats.ts, echt — kein Nachbau) und geht nach dem Konvergieren
//   als `task_discussion` MIT Container-Bezug raus, nicht als nackter Chat-Text.
//   `sendComment`/`flushOnce` spiegeln onSendTaskDiscussion
//   (use-calendar-sync-outbox.ts) und den 1:1-Zweig von flushPending
//   (use-p2p-handlers.ts) — werden die geändert, gehören diese beiden Helfer
//   mitgeändert.
//
// Gegenprobe vor dem Eintragen (jedes Mal rot): Riegel aus `sendTaskDiscussion`
// entfernt → „Inhalts-Send hat den fail-closed-Riegel" rot; `relatedTaskId`-Zweig
// aus dem echten flushPending entfernt → „schickt einen wartenden Kommentar als
// task_discussion nach" rot; `savePendingMessage` aus onSendTaskDiscussion
// entfernt → „legt den Kommentar VOR dem Senden … in die Outbox" rot; eine neue
// send*-Methode ohne Eintrag in eine der Listen → „jede send*-Methode ist
// eingeordnet" rot.
//
// Läuft als:  npx tsx tests/content-send-fail-closed.smoke.mjs

import { readFileSync } from 'fs';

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

// ── TEIL 1: Wächter über die Einordnung aller send*-Methoden ─────────────────

/** Inhalt über eine 1:1-Leitung → Riegel PFLICHT. Aufrufer hält + liefert nach. */
const CONTENT_SENDS = [
  // Chat-Kern (Text, Datei, Container-Kommentar 5.51)
  'send', 'sendFile', 'sendTaskDiscussion',
  // Der neue Text einer bearbeiteten Nachricht — Outbox: addEditPending
  'sendEdit',
  // Termine/Kalender (5.x) — Outbox: addCalendarPending
  'sendCalendarInvite', 'sendCalendarRsvp', 'sendCalendarProposal',
  'sendCalendarProposalResponse', 'sendSlotRequest', 'sendSlotResponse',
  'sendEventAlternativeProposal',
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
  'sendPinboard', 'sendBringList', 'sendShoppingList', 'sendPoll',
  'sendCostItem', 'sendBudgetItem', 'sendAttachment',
  // Stundenplan (11.31) — Faecher, Raeume, Lehrkraefte eines Kindes; Outbox:
  // addTimetablePending
  'sendTimetablePlan',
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
  'sendGroupCallRing', 'sendGroupCallCancel', 'sendGroupCallKey',
  // 901: die Frage nach dem gemeinsamen Verlauf — trägt nur IDs/Name/Zeit, also
  // nichts, was drüben nicht schon liegt. Der Verlauf selbst geht erst nach dem
  // „Ja" des Menschen raus, und der ist geriegelt (sendHistoryRestoreChunk).
  'sendHistoryRestoreRequest',
  // Schlüssel-Material der Gruppen-Verschlüsselung, kein Nutzer-Inhalt.
  'sendMlsWelcome',
];

/**
 * Trägt Inhalt, hat aber KEINEN Halte-/Nachliefer-Weg — darum bewusst NICHT
 * geriegelt (fail-closed wäre hier stiller Verlust).
 *
 * DIE LISTE IST LEER UND SOLL ES BLEIBEN. Der letzte Eintrag (`sendEdit`) hat
 * seine Warteschlange bekommen (edit-pending.ts) und steht jetzt normal unter
 * den geriegelten Inhalts-Sends. Wer hier etwas einträgt, nimmt einen stillen
 * Verlust in Kauf — der richtige Weg ist eine Outbox, nicht ein Loch im Riegel.
 */
const CONTENT_WITHOUT_REPLAY = [];

/** Bringt seinen eigenen 454cn-Riegel mit (blockt selbst auf 'ecdh'). */
const OWN_GATE = ['sendCallSignal'];

const SRC = readFileSync(new URL('../src/app/lib/p2p-manager.ts', import.meta.url), 'utf8');

/** Rumpf einer Klassen-Methode ausschneiden (bis zur nächsten Methode). */
function methodBody(name) {
  const start = SRC.search(new RegExp(`\\n  async ${name}\\(`));
  if (start < 0) return null;
  const next = SRC.slice(start + 3).search(/\n  (async |private |\/\*\*)/);
  return next < 0 ? SRC.slice(start) : SRC.slice(start, start + 3 + next);
}

const declared = [...SRC.matchAll(/\n {2}async (send[A-Za-z]*)\(/g)].map((m) => m[1]);
const classified = new Set([...CONTENT_SENDS, ...CONTROL_SENDS, ...CONTENT_WITHOUT_REPLAY, ...OWN_GATE]);

const unclassified = declared.filter((n) => !classified.has(n));
ok(unclassified.length === 0,
  `jede send*-Methode ist eingeordnet (nicht eingeordnet: ${unclassified.join(', ') || '—'})`);

const missingInSource = [...classified].filter((n) => !declared.includes(n));
ok(missingInSource.length === 0,
  `keine Karteileiche in den Listen (nicht mehr im Code: ${missingInSource.join(', ') || '—'})`);

for (const name of CONTENT_SENDS) {
  const body = methodBody(name);
  ok(!!body && /chatFailClosed\(/.test(body), `${name}: Inhalts-Send hat den fail-closed-Riegel`);
}
for (const name of [...CONTROL_SENDS, ...CONTENT_WITHOUT_REPLAY]) {
  const body = methodBody(name);
  ok(!!body && !/chatFailClosed\(/.test(body), `${name}: Steuer-/Ohne-Nachlieferung-Send ohne Riegel`);
}
for (const name of OWN_GATE) {
  const body = methodBody(name);
  ok(!!body && /454cn/.test(body), `${name}: eigener 454cn-Riegel vorhanden`);
}

// Der Halte-/Nachliefer-Weg des Kommentars steht im echten Code — Teil 2 unten
// spiegelt ihn nur. Fällt er dort weg, ist der Riegel ein stiller Verlust, ohne
// dass der Nachbau es merken würde: darum hier gegen die Quelle geprüft.
const SENDER_SRC = readFileSync(new URL('../src/app/hooks/use-calendar-sync-outbox.ts', import.meta.url), 'utf8');
const FLUSH_SRC = readFileSync(new URL('../src/app/hooks/use-p2p-handlers.ts', import.meta.url), 'utf8');
const senderFn = SENDER_SRC.slice(
  SENDER_SRC.indexOf('const onSendTaskDiscussion'),
  SENDER_SRC.indexOf('const onSendBookingRelay'),
);
ok(/savePendingMessage\(\s*roomId,\s*detail\.msgId/.test(senderFn) && /relatedTaskId:\s*detail\.relatedTaskId/.test(senderFn),
  'onSendTaskDiscussion legt den Kommentar VOR dem Senden mit Container-Bezug in die Outbox');
// Seit 1825d steht der Aufruf im Rueckruf der Nachsende-Tuer (`resendFromQueue`)
// und darum ohne eigenes `await` — gefragt wird nach der Weiche, nicht danach.
ok(/item\.relatedTaskId\s*\n?\s*\?\s*(?:await\s+)?manager\.sendTaskDiscussion\(/.test(FLUSH_SRC),
  'flushPending schickt einen wartenden Kommentar als task_discussion nach');

// Dasselbe für den zuletzt hinzugekommenen Riegel (`sendEdit`): sein Halte-Weg
// ist die Bearbeiten-Outbox. Fällt der Flush weg, wäre der Riegel ein stiller
// Verlust — die Gegenseite behielte für immer den alten Text. Der Ablauf im
// Ganzen steht in tests/edit-pending-outbox.smoke.mjs.
ok(/removeEditPending\(roomId, item\.msgId\)/.test(FLUSH_SRC),
  'flushPendingEdit reicht einen zurückgehaltenen Bearbeiten-Text nach');
ok(CONTENT_WITHOUT_REPLAY.length === 0,
  'kein Inhalts-Send ohne Nachliefer-Weg mehr (die Ausnahme-Liste ist leer)');

// ── TEIL 2: Der zurückgehaltene Kommentar kommt nach dem Konvergieren an ─────

const { savePendingMessage, loadPendingMessages, removePendingMessages } =
  await import('../src/app/lib/chats.ts');
const { recordContactSend, markPacketSent, packetKey, wasRecentlySent } =
  await import('../src/app/lib/contact-delivery.ts');

const ROOM = 'devA:devB';
// 1817: Die Text-Warteschlange liegt im reisenden Topf und wird je ZIEL-GERAET
// gefuehrt — dafuer muss dieses Geraet wissen, wer es ist. Vorher lag sie unter
// dem rohen Raum-Namen und kam ohne Identitaet aus.
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'devA', keyType: 'jwk' }));

/** Leitung: `verified: false` = frische ECDH-Leitung → der Riegel greift. */
function makeManager(line) {
  return {
    calls: [],
    async sendTaskDiscussion(roomId, text, msgId, relatedTaskId, relatedTaskTitle) {
      this.calls.push({ fn: 'sendTaskDiscussion', roomId, msgId, text, relatedTaskId, relatedTaskTitle });
      return line.verified;
    },
    async send(roomId, text, msgId) {
      this.calls.push({ fn: 'send', roomId, msgId, text });
      return line.verified;
    },
  };
}

/** Spiegelt onSendTaskDiscussion (use-calendar-sync-outbox.ts). */
async function sendComment(manager, msgId, text, taskId, title) {
  savePendingMessage(ROOM, msgId, text, undefined, { relatedTaskId: taskId, relatedTaskTitle: title });
  recordContactSend(ROOM, 'msg', msgId);
  const sent = await manager.sendTaskDiscussion(ROOM, text, msgId, taskId, title);
  if (sent) markPacketSent(packetKey(ROOM, 'msg', msgId));
  return sent;
}

/** Spiegelt den 1:1-Zweig von flushPending (use-p2p-handlers.ts). */
async function flushOnce(manager) {
  for (const item of loadPendingMessages(ROOM)) {
    const pkey = packetKey(ROOM, 'msg', item.msgId);
    if (wasRecentlySent(pkey)) continue;
    const ok2 = item.relatedTaskId
      ? await manager.sendTaskDiscussion(ROOM, item.text, item.msgId, item.relatedTaskId, item.relatedTaskTitle ?? '')
      : await manager.send(ROOM, item.text, item.msgId);
    if (!ok2) break;
    markPacketSent(pkey);
  }
}

// 1) Ungeprüfte Leitung: der Riegel hält den Kommentar zurück.
const line = { verified: false };
const manager = makeManager(line);
const sent = await sendComment(manager, 'tdm-1', 'Mache ich morgen', 'task-7', 'Müll rausbringen');
ok(sent === false, 'auf der ungeprüften Leitung geht der Kommentar NICHT raus');

const queued = loadPendingMessages(ROOM);
ok(queued.length === 1 && queued[0].msgId === 'tdm-1', 'er wartet in der Chat-Outbox (kein stiller Verlust)');
ok(queued[0].relatedTaskId === 'task-7' && queued[0].relatedTaskTitle === 'Müll rausbringen',
  'der Container-Bezug wartet mit (sonst käme er ohne Aufgaben-Pille an)');
ok(!wasRecentlySent(packetKey(ROOM, 'msg', 'tdm-1')),
  'die Resend-Drossel steht NICHT (ein Fehlschlag darf nicht als gesendet gelten)');

// 2) Ein Flush auf der immer noch ungeprüften Leitung ändert nichts.
await flushOnce(manager);
ok(loadPendingMessages(ROOM).length === 1, 'Flush vor dem Konvergieren lässt ihn in der Outbox');

// 3) Nach dem Hochstufen auf Signal geht er als task_discussion MIT Bezug raus.
line.verified = true;
manager.calls.length = 0;
await flushOnce(manager);
const out = manager.calls;
ok(out.length === 1 && out[0].fn === 'sendTaskDiscussion',
  'nach dem Konvergieren geht er als task_discussion nach (nicht als nackter Text)');
ok(out[0].relatedTaskId === 'task-7' && out[0].text === 'Mache ich morgen',
  'Text UND Container-Bezug kommen unverändert an');

// 4) Die Empfangs-Quittung räumt ihn; danach geht nichts erneut raus.
removePendingMessages(ROOM, ['tdm-1']);
manager.calls.length = 0;
await flushOnce(manager);
ok(manager.calls.length === 0, 'quittiert = aus der Outbox, kein Doppel-Versand');

// 5) Keine Regression: normaler Text ohne Container-Bezug geht weiter über send().
savePendingMessage(ROOM, 'msg-2', 'Hallo');
manager.calls.length = 0;
await flushOnce(manager);
ok(manager.calls.length === 1 && manager.calls[0].fn === 'send',
  'normaler 1:1-Text geht unverändert über send()');

console.log(failed === 0 ? '\nAlle Prüfungen grün.' : `\n${failed} Prüfung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
