// Die acht Zeilen ohne Quittung haben jetzt eine (Deckblatt 1975).
//
// DER BEFUND, DEN DIESER LAUF FESTNAGELT. Nach 1758 blieben in der Zustell-Tuer
// genau acht Zeilen stehen, die ihren Warteschlangen-Eintrag auf den EIGENEN
// SENDE-ERFOLG hin raeumten (`clearedBy: "own-send-ok"`, alle acht ausserhalb
// des Kreises):
//
//   task-approval-report · task-approval-decision · family-reward ·
//   calendar-proposal · calendar-proposal-response · slot-request ·
//   slot-response · calendar-counter
//
// Dahinter stehen der Termin-Wunsch eines Kindes an seinen Verwalter, dessen
// Antwort, die persoenliche Terminanfrage und ihre Zu- oder Absage, der
// Gegenvorschlag, der Familien-Punkt und die zwei Freigabe-Wege. `send()` gibt
// `true` zurueck, sobald der Datenkanal die Bytes genommen hat — nicht, wenn die
// Gegenseite sie hat. Der Eintrag verschwand also, waehrend drueben niemand
// etwas abgelegt hatte, und kein Nachlieferer suchte danach (**P16**).
//
// WAS DIESER LAUF PRUEFT, in sechs Haelften — und JE ZEILE, nicht an einer
// Stichprobe:
//
//  A) DIE ACHT ZEILEN (Abschnitt 1). Behoben ist der Befund als GEAENDERTE
//     TABELLE, nicht als Riegel an acht Sende-Stellen (**A20**). Gemessen wird
//     die BEZIEHUNG (1575f): alle acht tragen jetzt dieselbe Form wie die
//     1:1-Datei (`ack-if-acknowledged`, je Ziel entschieden), und KEINE Zeile
//     der Tabelle raeumt mehr ganz auf den eigenen Sende-Erfolg hin. Mit zwei
//     Gegenproben, damit das nicht bloss heisst, dass inzwischen alle Zeilen
//     dasselbe sagen: der 1:1-Text wartet auf JEDE Gegenseite (`ack`), und der
//     Anruf wartet auf gar keine (`parkAt: "none"`).
//
//  B) DASS DER EINTRAG NACH GELUNGENEM SENDEN LIEGEN BLEIBT (Abschnitt 2), je
//     Zeile, gegen eine Gegenseite, die quittiert. Das ist der Kern: bis 1975
//     war er nach `ok === true` weg.
//
//  C) DASS EINE ALTE GEGENSEITE NICHTS VERLIERT UND KEINE EWIGE WARTESCHLANGE
//     BEKOMMT (Abschnitt 3), je Zeile. Die andere Richtung derselben Frage und
//     der Grund, warum „einfach auf `ack` stellen" falsch waere: eine Fassung
//     von vor 1975 echot `_ob` nirgends zurueck. Gegen sie raeumt der eigene
//     Sende-Erfolg weiter — und zwar bei JEDEM Durchlauf neu gelesen, nicht
//     einmal beim Vormerken: ein Eintrag, der vorgemerkt wurde, waehrend die
//     Leitung stand, kennt das Merkmal der Gegenseite gar nicht.
//
//  D) GEGENPROBE JE ZEILE: ECHO AUS, DER EINTRAG LIEGT WEITER (Abschnitt 4).
//     Ohne sie hiesse das Gruen in B nur, dass die Warteschlange nie etwas
//     wegnimmt.
//
//  E) FRIST UND DECKEL WIE BEI DEN SIEBEN BEREICHS-WARTESCHLANGEN (Abschnitt 5),
//     je Zeile — auch fuer Eintraege, die es VOR diesem Bau schon gab (**S15**).
//     Gemessen mit beiden Enden: beim siebten Durchlauf liegt der Eintrag noch
//     und wird weiter versucht, beim achten ist das Versuchen vorbei und er
//     liegt TROTZDEM noch (**P16**: am Deckel fliegt nichts mehr raus).
//
//  F) THAT THE WIRING BELOW REALLY STANDS (section 6). A right row without a
//     receive branch that echoes something back would be a queue that never
//     empties. Since 2373c the eight receive branches are DRIVEN: each block
//     is cut out of `p2p-manager.ts` and run with a real packet and a
//     recording `this`; it must echo the packet's `_ob` as 'door-ack' on its
//     handler's own verdict (and not echo a packet without `_ob`). The eight
//     send hooks stay a source check, read without comments. Counter-probes in
//     both directions (a kind without a receipt, driven the same way, does not
//     echo; an invented one is not found at all).
//
// UND DAS URTEIL SELBST (Abschnitt 7). Der Termin-Wunsch und seine Antwort sind
// die zwei, bei denen das Ablegen vorher gar nicht im Speicher stand: die
// Antwort wurde an ein Fenster-Ereignis gereicht, und wer darauf hoerte, war
// `CalendarScreen`. Stand das Kind woanders in der App, hoerte niemand zu.
// Gefahren wird darum `applyReceivedProposalResponse` mit allen drei Ausgaengen.
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * NO WIRE. Everything here is store and module level. That something really
//    arrives at the second device is not driven; that the receiver echoes the
//    receipt is driven per receive branch in section 6, but not over a wire.
//  * ER SAGT NICHTS UEBER DIE ZIEL-MENGE. Die acht gehen weiter an die
//    eingebackenen Geraete-Kennungen (`anchor-only`); zeigt eine auf ein totes
//    Geraet, erreicht die Sendung niemanden. Das ist eine eigene Frage.
//  * IT DOES NOT DRIVE THE VERDICT OF THE SIX OTHER RECEIVE HANDLERS. They sit
//    in a React hook; that each of them returns one AT ALL is enforced by the
//    compiler (the return type is `ReceiptResult`, not `void | ReceiptResult`)
//    — and that the verdict goes into `ackWhenFiled` rather than past it,
//    section 6 measures by driving the receive branch with a recording handler.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. Gemessen gegen `f336ffd5`
// (origin/main) plus diesen Umbau, hier auf Node v22.22.1.
//
//   heil: 3 von 3 GRUEN
//
// DIE MUTANTEN, je 3 Laeufe, und WO jeder stirbt. Jeder dreht GENAU EIN Stueck
// des Umbaus zurueck; es steht dabei, an welchem Halt er faellt — zwei Mutanten
// am selben Halt liessen den Rest unbelegt.
//
//   M1  `family-reward.clearedBy` zurueck auf `own-send-ok`
//                          -> ROT 3/3, Abschnitt 1 „geraeumt je Ziel" + „dieselbe
//                             Raeum-Form wie die 1:1-Datei"
//   M2  `slot-request.expiry` zurueck auf die Frist OHNE Deckel
//                          -> ROT 3/3, Abschnitt 1 „Frist und Deckel" +
//                             Abschnitt 5 „beim 8. ist das Versuchen vorbei"
//   M3  beide Nachsende-Schleifen lesen wieder nur `item.ackId`, statt die
//       Spalte je Ziel zu fragen
//                          -> ROT 3/3, Abschnitt 3 „alte Gegenseite: der Eintrag
//                             ist nach gelungenem Senden weg" (alle acht)
//   M4  der Empfangs-Zweig des Familien-Punktes echot nicht mehr
//                          -> ROT 3/3, Abschnitt 6 „echot seine Quittung zurueck"
//   2373c, 2 of 2 runs each: the family-reward echo behind `if (false)`,
//       commented out, or on a fixed `'yes'` instead of the handler's verdict
//                          -> RED, section 6 'family-reward: … echot seine
//                             Quittung zurueck' (the old text check stayed green)
//   M5  `applyReceivedProposalResponse` quittiert eine Antwort, zu der gar kein
//       Wunsch liegt, mit `yes` statt `never`
//                          -> ROT 3/3, Abschnitt 7 „`never` mit Grund"
//   M6  ein Sende-Haken raeumt wieder blind nach gelungenem Senden
//                          -> ROT 3/3, Abschnitt 6 „keine der acht raeumt mehr
//                             blind" + „genau acht fragen die Spalte"
//   M7  `receiptIdToward` gibt die Kennung IMMER zurueck (ignoriert `acknowledges`)
//                          -> ROT 3/3, Abschnitt 3 (alle acht)
//   M8  `calendar-counter.ask` zurueck auf `never`
//                          -> ROT 3/3, Abschnitt 1 „fragt jetzt vor dem Nachsenden"
//   M10 die Idempotenz-Sperre in `applyReceivedProposalResponse` faellt weg
//                          -> ROT 3/3, Abschnitt 7 „macht KEINEN zweiten Termin"
//
//   M9  REINE UMBENENNUNG: der Helfer im Sende-Hook heisst anders
//                          -> GRUEN 3/3, wie es sein muss. Dieser eine wird
//                             gesetzt, um zu sehen, dass er NICHT rot wird: ein
//                             Lauf, der auf einen NAMEN zeigt statt auf eine
//                             Zusicherung, haelt jeden fremden Umbau auf, ohne
//                             dass etwas kaputt ist (1575c). Abschnitt 6 liest
//                             beide Namen — den Quittungs-Weg und den Helfer —
//                             darum aus ihrer Deklaration.
//
// UND EINER, DER ZUERST UEBERLEBTE, weil er nichts aendert: den Helfer im Hook
// auf `manager.peerSupportsPlanAck(roomId)` zu verkuerzen ist heute dasselbe
// Ergebnis — jeder der acht Haken mintet seine Kennung selbst, also gibt es den
// Fall „Eintrag ohne Kennung" dort gar nicht. Er steht hier, weil er die Grenze
// des Quelltext-Halts benennt: Abschnitt 6 misst, DASS die Spalte gefragt wird
// und dass das Raeumen daran haengt — nicht, dass niemand sie je aequivalent
// umschreiben kann.
//
// Laeuft als:  npx tsx tests/acht-ohne-quittung.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}
globalThis.dispatchEvent = () => true;


const { DELIVERY_RULES, clearedByFor, quietAfterFor, receiptIdToward, tryingEnded, waitsForReceipt } =
  await import("../src/app/lib/delivery-pipeline.ts");
const { RESEND_SPACING_MAX_MS } = await import("../src/app/lib/resend-spacing.ts");
const {
  addCalendarPending, loadCalendarPending, removeCalendarPendingByAckIds, flushCalendarPendingQueue,
} = await import("../src/app/lib/calendar-invitations.ts");
const {
  addTaskPending, loadTaskPending, removeTaskPendingByAckIds, flushTaskPendingQueue,
} = await import("../src/app/lib/task-invitations.ts");
const { applyReceivedProposalResponse, loadCalendarEvents } = await import("../src/app/lib/calendar-events-store.ts");
const proposals = await import("../src/app/lib/calendar-proposals.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`ok: ${msg}`);
  else { failed++; console.log(`FAIL: ${msg}`); }
}

const ICH = "aaaaaaaaaaaaaaaaaaaaaaaa";
const BEA = "bbbbbbbbbbbbbbbbbbbbbbbb";
const RAUM = deriveRoomId(ICH, BEA);

function frischerSpeicher() {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
}
frischerSpeicher();

/** Die acht Zeilen, die dieses Deckblatt eingesammelt hat — in EINER Liste. */
const ACHT = [
  "task-approval-report", "task-approval-decision", "family-reward",
  "calendar-proposal", "calendar-proposal-response",
  "slot-request", "slot-response", "calendar-counter",
];

/**
 * Je Zeile: wie ihr Warteschlangen-Eintrag aussieht, in welchem Topf er liegt
 * und unter welchem Schluessel er wiedergefunden wird. EINE Liste — die
 * Abschnitte 2 bis 5 fahren alle acht daraus, statt je Abschnitt eine eigene
 * Stichprobe zu waehlen.
 */
const EINTRAEGE = {
  "task-approval-report": {
    topf: "task", schluessel: "T1",
    bauen: (ack) => ({ kind: "task_approval_report", taskId: "T1", ackId: ack, msg: { _t: "task_approval_report", taskId: "T1", _ob: ack } }),
  },
  "task-approval-decision": {
    topf: "task", schluessel: "T1:MEM",
    bauen: (ack) => ({ kind: "task_approval_decision", taskId: "T1", memberDeviceId: "MEM", ackId: ack, msg: { _t: "task_approval_decision", taskId: "T1", memberDeviceId: "MEM", _ob: ack } }),
  },
  "family-reward": {
    topf: "task", schluessel: "AW1",
    bauen: (ack) => ({ kind: "family_reward", ackId: ack, msg: { _t: "family_reward", award: { id: "AW1" }, _ob: ack } }),
  },
  "calendar-proposal": {
    topf: "calendar", schluessel: "P1",
    bauen: (ack) => ({ kind: "proposal", proposalId: "P1", ackId: ack, proposal: { _t: "calendar_proposal", proposalId: "P1", _ob: ack } }),
  },
  "calendar-proposal-response": {
    topf: "calendar", schluessel: "P1",
    bauen: (ack) => ({ kind: "proposal_response", proposalId: "P1", ackId: ack, response: { _t: "calendar_proposal_response", proposalId: "P1", _ob: ack } }),
  },
  "slot-request": {
    topf: "calendar", schluessel: "SR1",
    bauen: (ack) => ({ kind: "slot_request", requestId: "SR1", ackId: ack, request: { _t: "slot_request", requestId: "SR1", _ob: ack } }),
  },
  "slot-response": {
    topf: "calendar", schluessel: "SR1",
    bauen: (ack) => ({ kind: "slot_response", requestId: "SR1", ackId: ack, response: { _t: "slot_response", requestId: "SR1", _ob: ack } }),
  },
  "calendar-counter": {
    topf: "calendar", schluessel: "GV1",
    bauen: (ack) => ({ kind: "event_alternative_proposal", proposalId: "GV1", ackId: ack, message: { _t: "event_alternative_proposal", proposalId: "GV1", _ob: ack } }),
  },
};

/** Ein Stub-Manager, der IMMER erfolgreich sendet und NIE quittiert. */
function manager(quittiert) {
  let versuche = 0;
  return {
    get versuche() { return versuche; },
    peerSupportsHaveAsk: () => false,
    peerSupportsPlanAck: () => quittiert,
    sendTaskApprovalReport: async () => { versuche++; return true; },
    sendTaskApprovalDecision: async () => { versuche++; return true; },
    sendFamilyReward: async () => { versuche++; return true; },
    sendCalendarProposal: async () => { versuche++; return true; },
    sendCalendarProposalResponse: async () => { versuche++; return true; },
    sendSlotRequest: async () => { versuche++; return true; },
    sendSlotResponse: async () => { versuche++; return true; },
    sendEventAlternativeProposal: async () => { versuche++; return true; },
    // Die uebrigen Sorten desselben Topfes — der Flush kennt sie alle.
    sendTaskInvite: async () => true, sendTaskStatusUpdate: async () => true,
    sendTaskListInvite: async () => true, sendTaskListItemStatus: async () => true,
    sendTaskListInviteRevoke: async () => true, sendTaskInviteRevoke: async () => true,
    sendTaskInviteDecline: async () => true,
    sendCalendarInvite: async () => true, sendCalendarInviteCancel: async () => true,
    sendCalendarRsvp: async () => true,
  };
}

const liegt = (topf) => (topf === "task" ? loadTaskPending(RAUM) : loadCalendarPending(RAUM));
const einreihen = (topf, item) => (topf === "task" ? addTaskPending(RAUM, item) : addCalendarPending(RAUM, item));
const flush = (topf, m) => (topf === "task" ? flushTaskPendingQueue(m, RAUM) : flushCalendarPendingQueue(m, RAUM));
const quittieren = (topf, acks) => (topf === "task" ? removeTaskPendingByAckIds(RAUM, acks) : removeCalendarPendingByAckIds(RAUM, acks));

// ── Abschnitt 1: die acht Zeilen ────────────────────────────────────────────
{
  const zeilen = Object.entries(DELIVERY_RULES);
  ok(zeilen.length >= 16, `Vorbedingung: die Tabelle hat ihre Zeilen (${zeilen.length})`);
  ok(ACHT.every((k) => DELIVERY_RULES[k]), "Vorbedingung: alle acht Sorten gibt es (kein Tippfehler im Namen)");

  for (const k of ACHT) {
    const r = DELIVERY_RULES[k];
    ok(r.durability.parkAt === "before-send" && r.durability.clearedBy === "ack-if-acknowledged",
       `${k}: vorgemerkt vor dem Senden, geraeumt je Ziel`);
    ok(clearedByFor(k, true) === "ack" && clearedByFor(k, false) === "own-send-ok",
       `${k}: Quittung, wo die Gegenseite quittiert — sonst der eigene Sende-Erfolg`);
    ok(typeof r.durability.why === "string" && r.durability.why.trim().length >= 40,
       `${k}: und der Grund fuer die alte Gegenseite steht in der SPALTE (**P14**)`);
    ok(r.ask.asks === "before-resend" && r.ask.by === "door-ack",
       `${k}: fragt jetzt vor dem Nachsenden, unter der Kennung der Tuer`);
    ok(r.expiry.ends === "deadline" && r.expiry.quietAfter === 8,
       `${k}: Frist und Deckel wie bei den sieben Bereichs-Warteschlangen`);
    ok(waitsForReceipt(k) === true, `${k}: die Sorte wartet ueberhaupt auf eine Quittung`);
  }

  // DIE FORM IST DIE DER 1:1-DATEI, nicht eine neue daneben (**A13**).
  for (const k of ACHT) {
    ok(DELIVERY_RULES[k].durability.clearedBy === DELIVERY_RULES.file.durability.clearedBy,
       `${k}: dieselbe Raeum-Form wie die 1:1-Datei (1758h)`);
  }

  // KEINE ZEILE MEHR AUF `own-send-ok` — das ist die Aussage des Deckblatts als
  // abgeleitete MENGE, nicht als Vorkommen eines Wertes.
  const nochOwnSendOk = zeilen
    .filter(([, r]) => r.durability.parkAt !== "none" && r.durability.clearedBy === "own-send-ok")
    .map(([k]) => k);
  ok(nochOwnSendOk.length === 0,
     `keine Zeile raeumt mehr ganz auf den eigenen Sende-Erfolg hin (${nochOwnSendOk.join(", ") || "keine"})`);

  // UND ZWEI GEGENPROBEN, damit das nicht heisst, dass alle Zeilen dasselbe
  // sagen: eine wartet auf JEDE Gegenseite, eine auf gar keine.
  ok(clearedByFor("message", true) === "ack" && clearedByFor("message", false) === "ack",
     "Gegenprobe: der 1:1-Text wartet auf JEDE Gegenseite");
  ok(clearedByFor("call", true) === null && DELIVERY_RULES.call.durability.parkAt === "none",
     "Gegenprobe: der Anruf wartet auf gar keine — er merkt nichts vor");
  ok(quietAfterFor("call") === null,
     "…und traegt darum auch keinen Deckel: ohne Eintrag gibt es keine Durchlaeufe zu zaehlen");
}

// ── Abschnitt 2: gelungenes Senden raeumt NICHTS mehr ───────────────────────
//
// Je Zeile, gegen eine Gegenseite, die quittiert. Der Kern des Befunds.
{
  for (const k of ACHT) {
    frischerSpeicher();
    const e = EINTRAEGE[k];
    einreihen(e.topf, e.bauen(`ob-${k}`));
    ok(liegt(e.topf).length === 1, `${k}: Vorbedingung — der Eintrag liegt vorgemerkt da`);
    const m = manager(true);
    await flush(e.topf, m);
    ok(m.versuche === 1, `${k}: die Leitung hat die Bytes genommen (send = true)`);
    const danach = liegt(e.topf);
    ok(danach.length === 1 && danach[0].ackId === `ob-${k}`,
       `${k}: der Eintrag liegt TROTZDEM noch, mit derselben Kennung`);
  }
}

// ── Abschnitt 3: eine alte Gegenseite verliert nichts und staut nichts ──────
//
// Dieselben acht Eintraege, dieselbe Kennung — aber die Gegenseite meldet das
// Merkmal nicht. Dann raeumt der eigene Sende-Erfolg wie vor 1975.
{
  for (const k of ACHT) {
    frischerSpeicher();
    const e = EINTRAEGE[k];
    einreihen(e.topf, e.bauen(`ob-${k}`));
    const m = manager(false);
    await flush(e.topf, m);
    ok(m.versuche === 1, `${k} (alte Gegenseite): gesendet wird wie bisher`);
    ok(liegt(e.topf).length === 0,
       `${k} (alte Gegenseite): der Eintrag ist nach gelungenem Senden weg — keine Warteschlange, die nie leer wird`);
  }

  // UND DASS DIE ENTSCHEIDUNG BEI JEDEM DURCHLAUF NEU FAELLT, nicht beim
  // Vormerken: derselbe Eintrag, erst gegen eine alte Gegenseite gefragt (dann
  // waere er weg), hier gegen eine neue. Ohne diesen Halt koennte die Antwort
  // aus dem Moment des Vormerkens stammen — und der kennt sie gar nicht, weil
  // die Leitung da womoeglich nicht stand.
  ok(receiptIdToward("family-reward", "ob-x", true) === "ob-x",
     "die Kennung geht mit, wo die Gegenseite quittiert");
  ok(receiptIdToward("family-reward", "ob-x", false) === null,
     "…und nicht, wo sie es nicht tut — dieselbe Kennung, andere Antwort");
  ok(receiptIdToward("family-reward", undefined, true) === null,
     "Gegenprobe: ein Eintrag OHNE Kennung (Bestand vor 1975) raeumt auf den Sende-Erfolg (**S15**)");
  ok(receiptIdToward("message", "ob-x", false) === "ob-x",
     "Gegenprobe: eine Zeile, die auf JEDE Gegenseite wartet, laesst sich davon nicht umstimmen");
}

// ── Abschnitt 4: Echo aus — der Eintrag liegt weiter ────────────────────────
//
// Je Zeile, in beide Richtungen: die richtige Kennung raeumt, eine fremde nicht.
{
  for (const k of ACHT) {
    frischerSpeicher();
    const e = EINTRAEGE[k];
    einreihen(e.topf, e.bauen(`ob-${k}`));
    quittieren(e.topf, ["eine-fremde-kennung"]);
    ok(liegt(e.topf).length === 1, `${k}: eine fremde Quittung raeumt nichts`);
    quittieren(e.topf, [`ob-${k}`]);
    ok(liegt(e.topf).length === 0, `${k}: die eigene Quittung raeumt den Eintrag`);
  }
}

// ── Abschnitt 5: Frist und Deckel, auch fuer Bestands-Eintraege ─────────────
//
// Je Zeile, mit beiden Enden. Und der Eintrag geht OHNE `triesUntil` hinein —
// so sieht ein Eintrag aus, den es vor diesem Bau schon gab (**S15**).
{
  const DECKEL = quietAfterFor("family-reward");
  ok(DECKEL === 8, `Vorbedingung: der Deckel der Zeile ist die dokumentierte 8 (${DECKEL})`);

  for (const k of ACHT) {
    frischerSpeicher();
    const e = EINTRAEGE[k];
    einreihen(e.topf, e.bauen(`ob-${k}`));
    const vorher = liegt(e.topf)[0];
    ok(typeof vorher.triesUntil === "number" && vorher.triesUntil > Date.now(),
       `${k}: der Eintrag bekommt seine Frist aus der Zeile`);

    const m = manager(true);
    // 2148b: the resend door spaces a queue resend (15 s, doubling per
    // unacknowledged run, at most 5 min) — each run here is a later wave, one
    // ceiling after the last, so the cap and not the spacing is what ends it.
    // The clock stays moved until the checks below are read: the end of the
    // trying is stamped with it.
    const echteUhr = Date.now;
    let vorlauf = 0;
    const welle = async () => {
      vorlauf += RESEND_SPACING_MAX_MS;
      Date.now = () => echteUhr() + vorlauf;
      await flush(e.topf, m);
    };
    for (let i = 0; i < DECKEL - 1; i++) await welle();
    const beiSieben = liegt(e.topf)[0];
    ok(beiSieben && !tryingEnded(beiSieben.triesUntil),
       `${k}: bei ${DECKEL - 1} unquittierten Durchlaeufen wird weiter versucht`);
    ok(m.versuche === DECKEL - 1, `${k}: …und es waren wirklich ${DECKEL - 1} (${m.versuche})`);

    await welle();
    const beiAcht = liegt(e.topf)[0];
    ok(beiAcht && tryingEnded(beiAcht.triesUntil),
       `${k}: beim ${DECKEL}. ist das Versuchen vorbei`);
    ok(beiAcht !== undefined,
       `${k}: …und der Eintrag liegt TROTZDEM noch — am Deckel fliegt nichts raus (**P16**)`);

    // Und er wird auch nicht mehr gesendet.
    const vorherZahl = m.versuche;
    await welle();
    Date.now = echteUhr;
    ok(m.versuche === vorherZahl, `${k}: nach dem Deckel geht nichts mehr hinaus`);
  }
}

// ── Abschnitt 6: die Verdrahtung darunter ───────────────────────────────────
{
  // 2373c: both files are read WITHOUT comments (a line that is only
  // commented in or out does not count), and the receive branches are no
  // longer read at all — they are driven, below.
  const { ts, parse, findAll, drive, code } = await import("./harness/source-reader.mjs");
  const MGR = "src/app/lib/p2p-manager.ts";
  const p2p = code(MGR);
  const hook = code("src/app/hooks/use-calendar-sync-outbox.ts");

  // Der Name des Weges kommt aus seiner DEKLARATION, nicht aus diesem Lauf: ein
  // Halt, der auf einen Namen zeigt statt auf eine Zusicherung, hielte jede
  // Umbenennung auf, ohne dass etwas kaputt ist (1575c).
  const wegName = (p2p.match(/private\s+(\w+)\s*\(\s*\n?\s*roomId: string,\s*\n?\s*ids: string\[\]/) ?? [])[1];
  ok(typeof wegName === "string" && wegName.length > 0,
     `Vorbedingung: der Quittungs-Weg ist gefunden (${wegName ?? "nicht gefunden"})`);

  // Until 2373c `echot` was a regex over the raw branch text: it asked whether
  // `._ob`, the way's name and 'door-ack' stood in it. An `if (false)` in front
  // of the echo (or a `// `) kept all three and the check green, while no
  // receipt went out and the sender's entry would never clear (measured 1352h).
  //
  // Now the branch `if (msg.t === '<kind>') { … }` is found through the
  // TypeScript parser, its block is CUT out and DRIVEN with a real packet in
  // `text` and a recording `this`: every `this.<x>Cb(…)` hands back a verdict
  // token, `this.<way>(…)` is recorded. `null` still means "this kind has no
  // branch here" — a typo in a kind is not a missing echo.
  const mgrSf = parse(MGR);
  const zweigVon = (sorte) => findAll(mgrSf, (n) => ts.isIfStatement(n) && ts.isBlock(n.thenStatement)
    && n.expression.getText().replace(/\s+/g, "") === `msg.t==='${sorte}'`)[0]?.thenStatement ?? null;
  const fahreZweig = async (block, paket) => {
    const spur = [];
    const self = new Proxy({}, {
      get(_t, k) {
        if (typeof k !== "string") return undefined;
        if (k === wegName) return (...a) => { spur.push({ ack: a }); };
        return (...a) => { const token = { urteilVon: k }; spur.push({ cb: k, args: a, token }); return token; };
      },
    });
    const fn = drive(`async function () ${block.getText()}`,
      { c: { roomId: RAUM }, msg: { t: paket._t }, text: JSON.stringify(paket) }, { name: MGR }).value;
    await fn.apply(self);
    return spur;
  };
  /**
   * What the driven branch did with a packet of this kind: `null` = no branch;
   * else `{ handler, echo }` — `handler` true when a `…Cb` got the packet,
   * `echo` true when exactly one echo went out on THAT handler's verdict, for
   * the packet's `_ob`, as 'door-ack'. With `ohneOb` the packet carries no `_ob`.
   */
  const echot = async (sorte, { ohneOb = false } = {}) => {
    const block = zweigVon(sorte);
    if (!block) return null;
    const ob = `ob-${sorte}`;
    const spur = await fahreZweig(block, { _t: sorte, ...(ohneOb ? {} : { _ob: ob }) });
    const handler = spur.find((e) => e.cb && /Cb$/.test(e.cb) && e.args.some((a) => a?._t === sorte));
    const acks = spur.filter((e) => e.ack);
    const [room, ids, urteil, via] = acks[0]?.ack ?? [];
    return {
      handler: !!handler,
      acks: acks.length,
      echo: acks.length === 1 && room === RAUM && JSON.stringify(ids) === JSON.stringify([ob])
        && !!handler && urteil === handler.token && via === "door-ack",
    };
  };

  const ZWEIGE = {
    "task-approval-report": "task_approval_report",
    "task-approval-decision": "task_approval_decision",
    "family-reward": "family_reward",
    "calendar-proposal": "calendar_proposal",
    "calendar-proposal-response": "calendar_proposal_response",
    "slot-request": "slot_request",
    "slot-response": "slot_response",
    "calendar-counter": "event_alternative_proposal",
  };
  for (const k of ACHT) {
    const r = await echot(ZWEIGE[k]);
    ok(r?.handler === true, `${k}: counter-probe: the driven receive branch hands the packet to its handler`);
    ok(r?.echo === true, `${k}: der Empfangs-Zweig echot seine Quittung zurueck (driven: ${r ? `${r.acks} echo(s)` : "no branch"})`);
    const ohne = await echot(ZWEIGE[k], { ohneOb: true });
    ok(ohne?.handler === true && ohne.acks === 0, `${k}: …and a packet without \`_ob\` (an old sender) is filed but not echoed`);
  }
  // Gegenproben in beide Richtungen: eine Sorte ohne Quittung wird genauso
  // gefahren und echot NICHT, und eine erfundene Sorte wird gar nicht erst
  // gefunden.
  const ohneQuittung = await echot("pocket_money_entry");
  ok(ohneQuittung?.handler === true && ohneQuittung.acks === 0,
     "Gegenprobe: eine Sorte ohne Quittung schlaegt NICHT an (driven, handler reached)");
  warnPoint(await echot("gibt_es_nicht") === null,
     "Gegenprobe: eine erfundene Sorte wird gar nicht erst gefunden");

  // DER SENDE-HAKEN: acht Stellen minten eine Kennung und geben sie BEIDEN —
  // dem Paket (`_ob`) und dem Warteschlangen-Eintrag (`ackId`). Passten die
  // beiden nicht zusammen, faende die zurueckkommende Quittung nichts.
  const minten = (hook.match(/makeAckId\(\)/g) ?? []).length;
  warnPoint(minten >= 9, `die Sende-Haken minten ihre Kennungen selbst (${minten} Stellen: die acht plus die Termin-Antwort von 1740)`);
  // Auch dieser Name kommt aus seiner DEKLARATION — ein Halt, der auf einen
  // erfundenen Namen zeigt, haelt jede Umbenennung auf, ohne dass etwas kaputt
  // ist (1575c). Die Deklaration erkennt man daran, dass sie die Spalte liest
  // (`receiptIdToward`), nicht daran, wie sie heisst.
  const helfer = (hook.match(/const\s+(\w+)\s*=\s*\([^)]*\):\s*boolean\s*=>\s*\n?\s*receiptIdToward\(/) ?? [])[1];
  warnPoint(typeof helfer === "string" && helfer.length > 0,
     `Vorbedingung: der Helfer, der die Spalte je Ziel liest, ist gefunden (${helfer ?? "nicht gefunden"})`);
  const fragt = (hook.match(new RegExp(`${helfer}\\(`, "g")) ?? []).length;
  warnPoint(fragt === ACHT.length,
     `und genau acht Stellen fragen vor dem Raeumen die Spalte je Ziel (${fragt})`);
  for (const k of ACHT) {
    warnPoint(hook.includes(`${helfer}('${k}'`),
       `${k}: der Sende-Haken fragt die Spalte unter SEINEM Sorten-Namen`);
  }
  // UND DASS WIRKLICH DARAN HAENGT, OB GERAEUMT WIRD. Ohne diesen Halt waeren
  // acht Aufrufe gruen, deren Ergebnis niemand liest: jede der acht Stellen
  // raeumt ihren Eintrag NUR, wenn der Helfer nein sagt.
  const raeumtOhneFrage = (hook.match(/if \(sent\) remove(Task|Calendar)Pending\(/g) ?? []).length;
  warnPoint(raeumtOhneFrage === 0,
     `keine der acht raeumt mehr blind nach gelungenem Senden (${raeumtOhneFrage} Stellen)`);
  const raeumtNachFrage = (hook.match(new RegExp(`if \\(sent && !${helfer}\\(`, "g")) ?? []).length;
  warnPoint(raeumtNachFrage === ACHT.length,
     `sondern genau acht raeumen ihn, wenn die Gegenseite NICHT quittiert (${raeumtNachFrage})`);
  // Gegenprobe: die Spalte wird gefragt, nicht das Merkmal der Leitung direkt —
  // wer die Zeile aendert, aendert damit die Stelle mit (**A20**).
  warnPoint(!new RegExp(`peerSupportsPlanAck`).test(hook.replace(new RegExp(`const ${helfer}[\\s\\S]*?\\n\\n`), "")),
     "Gegenprobe: kein Sende-Haken fragt das Merkmal der Leitung an der Zeile vorbei");
}

// ── Abschnitt 7: das Urteil des Empfaengers, gefahren ───────────────────────
//
// Die Antwort des Verwalters lag bis 1975 gar nicht im Speicher — sie wurde an
// ein Fenster-Ereignis gereicht. Alle drei Ausgaenge.
{
  frischerSpeicher();
  // (1) NICHTS DA — `never`, und trotzdem quittiert: das Schweigen waere sonst
  //     die Auskunft „hier hat jemand seinen Wunsch geloescht" (**P9**).
  const leer = applyReceivedProposalResponse({ proposalId: "P-weg", parentDeviceId: BEA, parentName: "Bea", approved: true });
  ok(leer.filed === "never" && typeof leer.why === "string" && leer.why.length > 40,
     "zu einer Antwort ohne Wunsch: `never` mit Grund — quittiert, aber nichts angelegt");
  ok(loadCalendarEvents().length === 0, "…und kein Termin aus dem Nichts");

  // (2) ABGELEHNT — abgelegt, kein Termin.
  proposals.addOutboxEntry({
    proposalId: "P-nein", childDeviceId: ICH, parentDeviceId: BEA,
    title: "Kino", date: "2026-10-01", startTime: "16:00", duration: "2h",
    createdAt: new Date().toISOString(),
  });
  const nein = applyReceivedProposalResponse({ proposalId: "P-nein", parentDeviceId: BEA, parentName: "Bea", approved: false, declineNote: "Zu spaet" });
  ok(nein.filed === "yes", "eine Absage ist abgelegt");
  ok(proposals.loadOutbox().find((o) => o.proposalId === "P-nein")?.status === "declined",
     "…und steht am Wunsch des Kindes");
  ok(loadCalendarEvents().length === 0, "…ohne Termin");

  // (3) ANGENOMMEN — abgelegt, EIN Termin, und eine Wiederholung macht keinen zweiten.
  proposals.addOutboxEntry({
    proposalId: "P-ja", childDeviceId: ICH, parentDeviceId: BEA,
    title: "Zahnarzt", date: "2026-10-02", startTime: "09:00", duration: "1h",
    createdAt: new Date().toISOString(),
  });
  const ja = applyReceivedProposalResponse({ proposalId: "P-ja", parentDeviceId: BEA, parentName: "Bea", approved: true });
  ok(ja.filed === "yes", "eine Annahme ist abgelegt");
  ok(proposals.loadOutbox().find((o) => o.proposalId === "P-ja")?.status === "approved",
     "…und steht am Wunsch des Kindes");
  const termine = loadCalendarEvents();
  ok(termine.length === 1 && termine[0].title === "Zahnarzt" && termine[0].organizerDeviceId === BEA,
     "…und der Termin liegt im Speicher, ohne dass ein Bildschirm zugehoert haette");
  const nochmal = applyReceivedProposalResponse({ proposalId: "P-ja", parentDeviceId: BEA, parentName: "Bea", approved: true });
  ok(nochmal.filed === "yes" && loadCalendarEvents().length === 1,
     "eine wiederholte Zustellung ist abgelegt und macht KEINEN zweiten Termin");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
