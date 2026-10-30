// Termin-Antwort (RSVP) an die Leitung gebunden, dem Menschen zugeordnet, und
// nie mehr still verworfen (1740 — S17, P16, P14).
//
// DER DEFEKT. `onCalendarRsvp((_roomId, rsvp) => applyReceivedRsvp(rsvp.eventId,
// rsvp.responderDeviceId, rsvp.status))` warf den Kanal weg und suchte den
// Eingeladenen allein nach der BEHAUPTETEN Kennung. Wer eine `eventId` hatte
// (jeder Mit-Eingeladene) und die Kennung eines anderen Eingeladenen, setzte
// dessen Zu- oder Absage. Und passte eine Antwort auf keinen Eintrag, gab die
// Funktion `false` zurueck, niemand las es, und die Sendung war beim Absender
// schon auf den eigenen Sende-Erfolg hin geraeumt: er sah „zugesagt", der
// Organisator „ausstehend".
//
// WAS DIESER LAUF ZUSICHERT — je Zusicherung ein Abschnitt:
//   Z1  Wer geantwortet hat, liest die LEITUNG. Eine fremde Leitung, die eine
//       andere Kennung behauptet, aendert deren Eintrag nicht.
//   Z2  Ein Paket, dessen Behauptung der Leitung widerspricht, wird GAR NICHT
//       angewendet — auch nicht auf den Eintrag der Leitung selbst.
//   Z3  Der Termin meint den MENSCHEN (1645j): ein BELEGTES Zweitgeraet trifft
//       den Eintrag seines Erstgeraets.
//   Z4  Ein nur BEHAUPTETES Zweitgeraet (unbeglaubigte Liste) trifft ihn nicht.
//   Z5  Was nicht abgelegt ist, sagt `not-yet` — nie `yes`. Damit geht keine
//       Quittung hinaus, und die Antwort bleibt beim Absender liegen.
//   Z6  Eine schon abgelegte Antwort, die noch einmal kommt, wird quittiert,
//       aber nicht noch einmal geschrieben (sie kommt jetzt wieder, bis die
//       Quittung da ist).
//   Z7  Der Handler gibt den Kanal weiter und das Urteil zurueck.
//   Z8  Der Absender traegt eine Quittungs-Kennung und raeumt NICHT mehr auf
//       den eigenen Sende-Erfolg; die Zeile sagt `ack`.
// Dass der Empfangs-Zweig das Urteil quittiert und dass jeder Ausgang des
// Handlers ein Urteil traegt, hielten zwei Smokes, die der Schnitt 2870a69d
// geloescht hat.
//
// GEGENPROBE — je Zusicherung ein Mutant, der nur sie verletzt, gegen den Lauf
// gefahren (alle ROT, danach zurueck und GRUEN):
//   M1  Suche wieder nach der Behauptung (`i.deviceId === rsvp.responderDeviceId`,
//       ohne Leitungs-Pruefung)                        -> ROT Z1
//   M2  Behauptungs-Pruefung entfernt, Suche bleibt an der Leitung -> ROT Z2
//   M3  Suche geraete-genau an der Leitung (`i.deviceId === transportPeerId`)
//                                                      -> ROT Z3
//   M4  `isSenderAccountBound` statt `isSenderAccountProven` bei der Suche
//                                                      -> ROT Z4
//   M5  kein Eingeladener getroffen -> `FILED`         -> ROT Z5
//   M6  kein Termin -> `FILED`                         -> ROT Z5
//   M7  die „schon abgelegt"-Abkuerzung entfernt       -> ROT Z6
//   M8  Handler gibt `rsvp.responderDeviceId` statt der Leitung weiter -> ROT Z7
//   M9  Absender raeumt wieder auf `sent`              -> ROT Z8
//   M10 Zeile `calendar-rsvp` zurueck auf `own-send-ok` -> ROT Z8
//
// Laeuft als:  npx tsx tests/termin-antwort-leitung.smoke.mjs

import { cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";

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
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

// 3897a: card 5's event store and day frame run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { applyReceivedRsvp, loadCalendarEvents, CALENDAR_EVENTS_KEY } = await import("../src/app/lib/calendar-events-store.ts");
const { isSenderAccountBound, isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
const { DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");
const { attestedAccount } = await import("./harness/attested-roster.mjs");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Feste Welt ───────────────────────────────────────────────────────────────
// Ich:  M1, Organisator des Termins.
// Anna: Konto mit A1 (eingeladen) und A2 (Zweitgeraet, BEGLAUBIGT geteilt).
// Emil: E1, ebenfalls eingeladen — der Mit-Eingeladene, der faelscht.
// Uwe:  U1 eingeladen, U2 steht nur in seiner UNBEGLAUBIGTEN Liste.
const kontoA = await attestedAccount();
const A1 = kontoA.main.deviceId, A2 = kontoA.second.deviceId;
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Ich" }));

console.log("── Vorbedingung ──");
ok(await handleIncomingDeviceRoster(A1, kontoA.msg), "Annas beglaubigte Liste kommt an");
ok(getAttestedContactDevices(A1).length === 2, "beide Geraete Annas sind belegt");
const stamp = "2026-01-01T00:00:00.000Z";
const rosters = JSON.parse(localStorage.getItem("aregoland_contact_device_rosters"));
localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
  ...rosters,
  U1: { devices: [
    { deviceId: "U1", publicKeyJwk: {}, isMain: true, updatedAt: stamp },
    { deviceId: "U2", publicKeyJwk: {}, isMain: false, updatedAt: stamp },
  ], updatedAt: stamp },                               // KEIN Beleg
}));
// Ohne diese Zeilen waere Z3 gruen, weil gar nichts belegt ist, und Z4, weil
// die Liste gar nicht liegt (1375).
ok(isSenderAccountProven(A1, A2), "A2 ist als Geraet Annas BELEGT");
ok(isSenderAccountBound("U1", "U2") && !isSenderAccountProven("U1", "U2"),
   "U2 ist Uwe nur BEHAUPTET: der volle Index fuehrt beide zusammen, der Beweis-Modus nicht");

const OLD = "2025-12-01T00:00:00.000Z";
function seed() {
  localStorage.setItem(CALENDAR_EVENTS_KEY, JSON.stringify([{
    id: "ev-1", title: "Grillen", date: "2026-10-01", startTime: "18:00", duration: "2h",
    reminders: [], organizerDeviceId: "M1", updatedAt: OLD,
    invitees: [
      { deviceId: A1, displayName: "Anna", status: "pending" },
      { deviceId: "E1", displayName: "Emil", status: "pending" },
      { deviceId: "U1", displayName: "Uwe", status: "pending" },
    ],
  }]));
}
const statusOf = (id) => loadCalendarEvents()[0]?.invitees?.find((i) => i.deviceId === id)?.status;
const answer = (responderDeviceId, status, eventId = "ev-1") => ({ eventId, responderDeviceId, status });

// ── Z1: die Leitung entscheidet, wer geantwortet hat ─────────────────────────
console.log("\n── Z1 ──");
seed();
{
  const v = applyReceivedRsvp(answer(A1, "accepted"), A1);
  ok(v.filed === "yes" && statusOf(A1) === "accepted", "ehrlich: Anna ueber ihre eigene Leitung sagt zu");
  seed();
  const f = applyReceivedRsvp(answer(A1, "declined"), "E1");
  ok(statusOf(A1) === "pending", `Emils Leitung, die Anna behauptet, aendert Annas Eintrag nicht (${statusOf(A1)})`);
  ok(f.filed === "not-yet", `…und wird nicht quittiert (${f.filed})`);
}

// ── Z2: Behauptung gegen Leitung — gar nichts angewendet ─────────────────────
console.log("\n── Z2 ──");
seed();
{
  applyReceivedRsvp(answer(A1, "declined"), "E1");
  ok(statusOf("E1") === "pending",
     `ein Paket, das luegt, setzt auch den Eintrag der Leitung nicht (${statusOf("E1")})`);
}

// ── Z3: der Termin meint den Menschen ────────────────────────────────────────
console.log("\n── Z3 ──");
seed();
{
  const v = applyReceivedRsvp(answer(A2, "maybe"), A2);
  ok(v.filed === "yes", `Annas belegtes Zweitgeraet wird zugeordnet (${v.filed})`);
  ok(statusOf(A1) === "maybe", `…und trifft ihren Eintrag (${statusOf(A1)})`);
  ok(statusOf("E1") === "pending" && statusOf("U1") === "pending", "…und keinen anderen");
}

// ── Z4: ein behauptetes Zweitgeraet zaehlt nicht ─────────────────────────────
console.log("\n── Z4 ──");
seed();
{
  const v = applyReceivedRsvp(answer("U2", "accepted"), "U2");
  ok(statusOf("U1") === "pending", `U2 aus einer unbeglaubigten Liste trifft Uwes Eintrag nicht (${statusOf("U1")})`);
  ok(v.filed === "not-yet", `…und bleibt beim Absender liegen (${v.filed})`);
}

// ── Z5: was nicht liegt, wird nie als abgelegt gemeldet ──────────────────────
console.log("\n── Z5 ──");
seed();
{
  const fremd = applyReceivedRsvp(answer("X1", "accepted"), "X1");
  ok(fremd.filed === "not-yet" && typeof fremd.why === "string" && fremd.why.length > 0,
     `kein Eingeladener getroffen: \`not-yet\` mit Grund (${fremd.filed})`);
  const weg = applyReceivedRsvp(answer(A1, "accepted", "ev-gibt-es-nicht"), A1);
  ok(weg.filed === "not-yet" && typeof weg.why === "string" && weg.why.length > 0,
     `kein Termin: \`not-yet\` mit Grund (${weg.filed})`);
  const ohneLeitung = applyReceivedRsvp(answer(A1, "accepted"), null);
  ok(ohneLeitung.filed === "not-yet" && statusOf(A1) === "pending", "ohne Leitung: nichts angewendet, nichts quittiert");
  ok(loadCalendarEvents()[0].updatedAt === OLD, "…und der Termin ist in keinem dieser Faelle angefasst");
}

// ── Z6: eine wiederkommende Antwort wird nicht noch einmal geschrieben ───────
console.log("\n── Z6 ──");
seed();
{
  ok(applyReceivedRsvp(answer(A1, "accepted"), A1).filed === "yes", "Vorbedingung: die erste Antwort liegt");
  const evs = loadCalendarEvents();
  evs[0].updatedAt = OLD;
  localStorage.setItem(CALENDAR_EVENTS_KEY, JSON.stringify(evs));
  const v = applyReceivedRsvp(answer(A1, "accepted"), A1);
  ok(v.filed === "yes", "dieselbe Antwort noch einmal: quittiert");
  ok(loadCalendarEvents()[0].updatedAt === OLD, "…aber nicht noch einmal geschrieben und verteilt");
  ok(applyReceivedRsvp(answer(A1, "declined"), A1).filed === "yes" && loadCalendarEvents()[0].updatedAt !== OLD,
     "Gegenprobe: eine GEAENDERTE Antwort wird geschrieben");
}

// ── Z7: the handler binds to the line ────────────────────────────────────────
// Driven, not read: the real `manager.onCalendarRsvp` callback is cut out of the
// hook and run with the real store behind it. A line that claims someone else
// must change nothing and get `not-yet` back; the honest line (counter-probe)
// must be filed and get `yes` back — so the drive is seen to run the store.
console.log("\n── Z7 ──");
{
  const HOOK = "src/app/hooks/use-p2p-handlers.ts";
  const handler = cut(HOOK, { callArg: "manager.onCalendarRsvp" });
  ok(!!handler.node, "precondition: the handler is there");
  // 3897a: the handler waits for the cards module (the store runs there) — async now.
  const real = await importsFor(HOOK, ["getPeerIdFromRoomId", "notYetFiled", "NO_IDENTITY_WHY", "applyReceivedRsvp", "whenCards"]);
  const log = [];
  let identity = { deviceId: "M1", displayName: "Ich" };
  const scope = { ...real, loadIdentity: () => identity, ownIdentityForRoom: () => identity, applyReceivedRsvp: spy("applyReceivedRsvp", real.applyReceivedRsvp, log) };
  const run = handler.node ? drive(handler.text, scope, { log, name: HOOK }) : null;
  const room = (peer) => [peer, "M1"].sort().join(":");
  const passed = () => log.filter((e) => e.name === "applyReceivedRsvp" && e.call).map((e) => e.args[1]);

  seed();
  const honest = run ? await run.value(room(A1), answer(A1, "accepted")) : null;
  ok(honest?.filed === "yes" && statusOf(A1) === "accepted",
     `counter-probe: Anna's own line is filed and the verdict comes back (${honest?.filed}, ${statusOf(A1)})`);
  seed(); run?.reset();
  const forged = run ? await run.value(room("E1"), answer(A1, "declined")) : null;
  ok(statusOf(A1) === "pending", `Emil's line claiming Anna does not change Anna's entry (${statusOf(A1)})`);
  ok(forged?.filed === "not-yet", `…and the handler returns the store's \`not-yet\` (${forged?.filed})`);
  ok(passed().length === 1 && passed()[0] === "E1",
     `…because the store is handed the peer of THIS line, not an id from the packet (${passed().join(", ")})`);
  seed(); run?.reset(); identity = null;
  const noMe = run ? await run.value(room(A1), answer(A1, "accepted")) : null;
  ok(noMe?.filed === "not-yet" && passed().length === 0 && statusOf(A1) === "pending",
     `without an identity nothing is applied and nothing receipted (${noMe?.filed})`);
}

// ── Z8: the sender waits for the receipt ─────────────────────────────────────
// Driven: the real `onSendRsvp` runs against recording stand-ins for the
// manager and the pending store. What it parks and what it sends is the
// measurement: both carry the same receipt id, parking comes before sending,
// and nothing else (no clearing on the own send success) is touched.
console.log("\n── Z8 ──");
{
  const OUTBOX = "src/app/hooks/use-calendar-sync-outbox.ts";
  const sender = cut(OUTBOX, "onSendRsvp");
  ok(!!sender.node, "precondition: the send hook is there");
  const log = [];
  let sendResult = true;
  const scope = {
    ...(await importsFor(OUTBOX, ["deriveRoomId", "makeAckId", "ownNameTo"])),
    myDeviceId: "A1-me", myName: "Anna",
    addCalendarPending: spy("addCalendarPending", () => {}, log),
    manager: { sendCalendarRsvp: spy("manager.sendCalendarRsvp", async () => sendResult, log) },
    wakePeer: spy("wakePeer", () => {}, log),
    // 4023 (3642au item 2): the first send goes through the hook's door note.
    sendFirst: spy("sendFirst", (_kind, _room, _ack, send) => send(), log),
    // 3301 (H5c): the answer goes as the identity the invitation came to — here the page.
    invitationReceiverOf: () => null,
    // 4098: the handler waits for the cards module (the queue's rules are the core's).
    cardsReady: () => true,
    whenCards: async () => {},
  };
  scope.selfSide = () => ({ myDeviceId: scope.myDeviceId, myName: scope.myName, wakePeer: scope.wakePeer });
  const run = sender.node ? drive(sender.text, scope, { log, name: OUTBOX }) : null;
  const fire = async (detail) => { run.reset(); await run.value({ detail }); await settle(); };
  const calls = (n) => log.filter((e) => e.call && e.name === n);

  if (run) await fire({ eventId: "ev-1", organizerDeviceId: "M1", status: "accepted" });
  const parked = calls("addCalendarPending")[0]?.args;
  const sent = calls("manager.sendCalendarRsvp")[0]?.args;
  ok(!!sent && sent[1]?.eventId === "ev-1" && sent[1]?.status === "accepted",
     "counter-probe: the answer is really sent (the drive runs the send path)");
  ok(calls("sendFirst")[0]?.args[0] === "calendar-rsvp", "the first send of the answer is noted at the door as calendar-rsvp (3642au item 2)");
  const ackId = sent?.[1]?._ob;
  ok(typeof ackId === "string" && ackId.length > 0, `the sent answer carries a receipt id (${ackId})`);
  ok(!!parked && parked[1]?.ackId === ackId && parked[1]?.rsvp?._ob === ackId && parked[0] === sent?.[0],
     "…and its pending entry, for the same room, carries the same one");
  ok(log.findIndex((e) => e.name === "addCalendarPending" && e.call) < log.findIndex((e) => e.name === "manager.sendCalendarRsvp" && e.call),
     "…parked BEFORE it is sent");
  // 3005e: `ownNameTo` gates my name for the organizer — it clears nothing.
  // 4023: `sendFirst` notes the first send at the door (spacing), it clears nothing.
  const allowed = new Set(["deriveRoomId", "makeAckId", "ownNameTo", "myDeviceId", "myName", "addCalendarPending", "manager", "wakePeer", "selfSide", "invitationReceiverOf", "sendFirst", "cardsReady", "whenCards"]);
  const extra = run ? run.touched().filter((n) => !allowed.has(n)) : ["no run"];
  ok(extra.length === 0, `the own send success clears nothing (touched besides park/send: ${extra.join(", ") || "none"})`);
  sendResult = false;
  if (run) await fire({ eventId: "ev-1", organizerDeviceId: "M1", status: "declined" });
  ok(calls("wakePeer").length === 1 && calls("addCalendarPending").length === 1,
     "a failed send wakes the organizer and the entry stays parked");
  const zeile = DELIVERY_RULES["calendar-rsvp"];
  ok(zeile.durability.clearedBy === "ack", `the row clears via the receipt (${zeile.durability.clearedBy})`);
  ok(zeile.ask.asks === "before-resend" && zeile.expiry.quietAfter !== null,
     "…asks before resending and carries the cap of the receipted kinds");
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Fehler`);
process.exit(failed === 0 ? 0 : 1);
