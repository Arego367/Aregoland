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
// Dass der Empfangs-Zweig das Urteil quittiert, haelt
// `termin-haltbarkeit.smoke.mjs` (Abschnitt „echot"), dass jeder Ausgang des
// Handlers ein Urteil traegt, `quittung-abgelegt.smoke.mjs`.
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

import { readFileSync } from "node:fs";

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

// ── Z7: der Handler bindet an den Kanal ──────────────────────────────────────
console.log("\n── Z7 ──");
{
  const hook = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const start = hook.indexOf("manager.onCalendarRsvp(");
  ok(start >= 0, "Vorbedingung: der Handler ist da");
  const rest = hook.slice(start);
  const block = rest.slice(0, rest.indexOf("\n    manager.on", 1));
  ok(/onCalendarRsvp\(\s*\(\s*roomId\b/.test(block), "der Handler nimmt den Kanal an (nicht `_roomId`)");
  ok(/applyReceivedRsvp\(\s*rsvp\s*,\s*getPeerIdFromRoomId\(\s*roomId\b/.test(block),
     "…und gibt die Gegenseite DIESER Leitung weiter, nicht eine Kennung aus dem Paket");
  ok(/return\s+applyReceivedRsvp\(/.test(block), "…und gibt das Urteil zurueck");
}

// ── Z8: der Absender wartet auf die Quittung ─────────────────────────────────
console.log("\n── Z8 ──");
{
  const outbox = readFileSync(new URL("../src/app/hooks/use-calendar-sync-outbox.ts", import.meta.url), "utf8");
  const start = outbox.indexOf("const onSendRsvp = async");
  ok(start >= 0, "Vorbedingung: der Sende-Haken ist da");
  const rest = outbox.slice(start);
  const block = rest.slice(0, rest.indexOf("\n    const on", 1));
  ok(/_ob:\s*ackId/.test(block) && /addCalendarPending\([^)]*ackId/.test(block),
     "die Antwort traegt eine Quittungs-Kennung, und ihr Eintrag dieselbe");
  ok(!/removeCalendarPending\(/.test(block), "der eigene Sende-Erfolg raeumt den Eintrag NICHT mehr");
  const zeile = DELIVERY_RULES["calendar-rsvp"];
  ok(zeile.durability.clearedBy === "ack", `die Zeile raeumt ueber die Quittung (${zeile.durability.clearedBy})`);
  ok(zeile.ask.asks === "before-resend" && zeile.expiry.quietAfter !== null,
     "…fragt vor dem Nachsenden und traegt den Deckel der quittierten Sorten");
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Fehler`);
process.exit(failed === 0 ? 0 : 1);
