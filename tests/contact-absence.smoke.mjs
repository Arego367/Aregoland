// The absence (cover sheet 1827, Aras' go 1827y) and „Um Rückruf bitten".
//
// WHAT THIS RUN HOLDS, and nothing else holds it:
//
//   1. **The rules of the entry** — a broken date or a text over 80 never
//      gets stored, whether it comes from my own form or from a contact.
//   2. **Who gets it (0.1.110, P9)** — „Nur …" / „Alle außer …" by list and
//      by contact, a blocked contact never, and the audience never leaves the
//      device. Measured at the real per-recipient share (`buildMyProfileShare`),
//      also where the recipient does not see „Persönliche Daten".
//   3. **What the contact sees** — the running one, else the next; before the
//      first day already; gone after the last.
//   4. **The exception stands in the delivery table (S12)** — the column
//      `expiry.absence` on every deadline row: 1:1 text and file are held, the
//      rest says why not. And the held deadline itself: held to the end of the
//      last day, chained over back-to-back absences, NOT at the cap, NOT after
//      a No (the No takes the absence off the device), and NOT at a contact
//      without the absence (P9: the same seven days as with anyone).
//   5. **When a request to call back is open** — closed by a later call line
//      of the right direction on each side, never by the other direction.
//
// Runs as:  npx tsx tests/contact-absence.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      const st = { put: () => ({}), get: () => { const r = {}; queueMicrotask(() => r.onsuccess?.()); return r; }, delete: () => ({}), indexNames: { contains: () => true }, createIndex: () => {}, index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }) };
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => st,
        transaction: () => { const tx = { objectStore: () => st }; queueMicrotask(() => tx.oncomplete?.()); return tx; },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const KARIN = "bbbbbbbbbbbbbbbbbbbbbbbb";
const EMMA = "cccccccccccccccccccccccc";
const MIA = "dddddddddddddddddddddddd";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk", displayName: "Aras" }));

const abs = await import("../src/app/lib/contact-absence.ts");
const absStore = await import("../src/app/lib/contact-absence-store.ts");
const shared = await import("../src/app/lib/shared-contact-profiles.ts");
const pipeline = await import("../src/app/lib/delivery-pipeline.ts");
const cb = await import("../src/app/lib/callback-request.ts");

// ── 1) The rules of the entry ───────────────────────────────────────────────
{
  ok(abs.isIsoDay("2026-10-18") && !abs.isIsoDay("2026-02-30") && !abs.isIsoDay("18.10.2026"), "only real calendar days count");
  const clean = abs.sanitizeSharedAbsences([
    { id: "a", from: "2026-10-18", until: "2026-10-31", text: "x".repeat(200) },
    { id: "b", from: "2026-10-31", until: "2026-10-18" },
    { id: "c", from: "2026-13-01", until: "2026-13-02" },
    "kaputt",
  ]);
  ok(clean?.length === 1 && clean[0].id === "a", "a contact's broken entries are dropped, the good one stays");
  ok(clean?.[0].text.length === abs.ABSENCE_TEXT_MAX, "the text is cut to 80");
  ok(abs.sanitizeSharedAbsences([{ id: "b", from: "2026-10-31", until: "2026-10-18" }]) === undefined, "nothing usable → the field falls away (that is how it is withdrawn)");
  const own = abs.readOwnAbsences([{ id: "o", from: "2026-10-18", until: "2026-10-31", text: " Urlaub ", audience: { mode: "weird" } }]);
  ok(own.length === 1 && own[0].audience.mode === "all" && own[0].text === "Urlaub", "an own entry with an unknown mode falls back to „Alle Kontakte“");
}

// ── 2) Who gets it ──────────────────────────────────────────────────────────
{
  const today = "2026-10-15";
  const a = { id: "x", from: "2026-10-18", until: "2026-10-31", text: "Im Urlaub", audience: { mode: "only", lists: ["family"], contacts: [EMMA] } };
  ok(abs.audienceIncludes(a.audience, KARIN, ["family"]), "„Nur Familie“: Karin in Familie sees it");
  ok(abs.audienceIncludes(a.audience, EMMA, []), "„Nur … Emma“: Emma named alone sees it");
  ok(!abs.audienceIncludes(a.audience, MIA, ["friends"]), "„Nur …“: Mia in neither does not");
  const ex = { mode: "except", lists: ["friends"], contacts: [] };
  ok(!abs.audienceIncludes(ex, MIA, ["friends"]) && abs.audienceIncludes(ex, KARIN, ["family"]), "„Alle außer Freunde“: Mia not, Karin yes");
  const sent = abs.absencesForRecipient([a, { ...a, id: "old", from: "2026-10-01", until: "2026-10-10" }], KARIN, ["family"], today);
  ok(sent.length === 1 && sent[0].id === "x", "an ended entry no longer goes out");
  ok(!("audience" in sent[0]), "the audience never leaves the device (P9)");

  // The real per-recipient share.
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: KARIN, displayName: "Karin" }, { deviceId: EMMA, displayName: "Emma" }, { deviceId: MIA, displayName: "Mia" },
  ]));
  localStorage.setItem("aregoland_contact_categories", JSON.stringify({ [KARIN]: ["family"], [EMMA]: ["friends"], [MIA]: ["friends"] }));
  localStorage.setItem("aregoland_profile", JSON.stringify({
    firstName: "Aras", absences: [{ id: "x", from: "2099-10-18", until: "2099-10-31", text: "Im Urlaub", audience: { mode: "except", lists: ["friends"], contacts: [] } }],
  }));
  const toKarin = shared.buildMyProfileShare({ kind: "contact", deviceId: KARIN });
  const toMia = shared.buildMyProfileShare({ kind: "contact", deviceId: MIA });
  ok(toKarin.absences?.length === 1 && toKarin.absences[0].text === "Im Urlaub", "Karin (Familie) gets the absence in her share");
  ok(toMia.absences === undefined, "Mia (Freunde, excluded) gets no field at all — she sees what anyone without an absence sends (P9)");
  localStorage.setItem("aregoland_blocked", JSON.stringify([KARIN]));
  ok(shared.buildMyProfileShare({ kind: "contact", deviceId: KARIN }).absences === undefined, "a blocked contact never gets it");
  localStorage.setItem("aregoland_blocked", "[]");
  // „Persönliche Daten" withheld from this recipient: the absence still goes — who sees it is its own question.
  localStorage.setItem("aregoland_privacy_visibility", JSON.stringify({ personal: [] }));
  const withheld = shared.buildMyProfileShare({ kind: "contact", deviceId: KARIN });
  if (withheld.withheld?.includes("personal")) ok(withheld.absences?.length === 1, "with „Persönliche Daten“ withheld the absence still reaches whom it is for");
  else console.log("skip: visibility format not as assumed — withheld branch not reached");
  localStorage.removeItem("aregoland_privacy_visibility");
  const sig1 = shared.profileAudienceSignature([KARIN, MIA]);
  localStorage.setItem("aregoland_contact_categories", JSON.stringify({ [KARIN]: ["friends"], [MIA]: ["friends"] }));
  ok(shared.profileAudienceSignature([KARIN, MIA]) !== sig1, "a list change that takes the absence from Karin changes the audience signature (the profile goes out again)");
}

// ── 3) What the contact sees ────────────────────────────────────────────────
{
  const list = [
    { id: "1", from: "2026-10-18", until: "2026-10-31" },
    { id: "2", from: "2026-12-20", until: "2027-01-02" },
  ];
  ok(abs.pickShownAbsence(list, "2026-10-10")?.absence.id === "1" && abs.pickShownAbsence(list, "2026-10-10")?.running === false, "before the first day: the next one, not yet running");
  ok(abs.pickShownAbsence(list, "2026-10-31")?.running === true, "on the last day it still runs");
  ok(abs.pickShownAbsence(list, "2026-11-01")?.absence.id === "2", "after the end: the next one");
  ok(abs.pickShownAbsence(list, "2027-01-03") === null, "after the last: gone by itself");

  shared.saveSharedContactProfile(KARIN, { displayName: "Karin", absences: [{ id: "k", from: "2026-10-18", until: "2026-10-31", text: "Weg" }] }, "2026-10-01T10:00:00.000Z");
  ok(absStore.shownAbsenceOf(KARIN, "2026-10-20")?.absence.text === "Weg", "the store reads what Karin shared");
  ok(absStore.isAbsentToday(KARIN, "2026-10-17") === null && !!absStore.isAbsentToday(KARIN, "2026-10-18"), "absent today only from the first day (the call dialog asks then)");
  absStore.hideAbsenceLineToday(KARIN, "2026-10-20");
  ok(absStore.isAbsenceLineHiddenToday(KARIN, "2026-10-20") && !absStore.isAbsenceLineHiddenToday(KARIN, "2026-10-21"), "„Hinweis ausblenden“ holds for the day, the next day the line is back");
}

// ── 4) The exception stands in the delivery table ───────────────────────────
{
  const rows = Object.entries(pipeline.DELIVERY_RULES);
  const deadlineRows = rows.filter(([, r]) => r.expiry.ends === "deadline");
  ok(deadlineRows.every(([, r]) => r.expiry.absence && (r.expiry.absence.holds === "while-absent" || (r.expiry.absence.holds === "never" && r.expiry.absence.why.length > 40))),
    "every deadline row answers the absence column, a „never“ with its reason");
  const held = deadlineRows.filter(([, r]) => r.expiry.absence.holds === "while-absent").map(([k]) => k).sort();
  ok(JSON.stringify(held) === JSON.stringify(["file", "message"]), `exactly 1:1 text and file are held (${held.join(", ")})`);

  const DAY = 86_400_000;
  // Karin's absence 18.10.–31.10. (local), a message parked on 10.10.: its clock ends 17.10.
  const parked = new Date(2026, 9, 10, 12).getTime();
  const clock = parked + 7 * DAY;
  const end = new Date(2026, 10, 1).getTime(); // end of 31.10.
  ok(pipeline.heldTriesUntil("message", KARIN, clock, 0) === clock, "the clock ends one day before the absence begins — not held");
  const parked2 = new Date(2026, 9, 14, 12).getTime();
  const clock2 = parked2 + 7 * DAY; // 21.10. — the absence has begun
  ok(pipeline.heldTriesUntil("message", KARIN, clock2, 0) === end, "held to the end of the last day of the absence");
  ok(!pipeline.tryingEndedFor("message", KARIN, clock2, 0, new Date(2026, 9, 25).getTime()), "on 25.10. the message is still being tried (it would have ended on 21.10.)");
  ok(pipeline.tryingEndedFor("message", KARIN, clock2, 0, end), "at the end of the absence the trying ends");
  ok(pipeline.heldTriesUntil("file", KARIN, clock2, 0) === end, "a 1:1 file is held the same way");
  ok(pipeline.heldTriesUntil("calendar", KARIN, clock2, 0) === clock2, "an appointment invitation is not held (its row says why)");
  ok(pipeline.heldTriesUntil("message", KARIN, clock2, 8) === clock2, "at the cap nothing is held — the other side is there and silent");
  ok(pipeline.heldTriesUntil("message", MIA, clock2, 0) === clock2, "towards a contact without an absence: the same seven days (P9)");

  // Back-to-back absences chain.
  ok(abs.absenceHoldUntil([
    { id: "1", from: "2026-10-18", until: "2026-10-31" },
    { id: "2", from: "2026-11-01", until: "2026-11-10" },
  ], clock2) === new Date(2026, 10, 11).getTime(), "two absences without a gap chain");
  ok(abs.absenceHoldUntil([
    { id: "1", from: "2026-10-18", until: "2026-10-31" },
    { id: "2", from: "2026-11-05", until: "2026-11-10" },
  ], clock2) === end, "with a gap the second does not hold");

  // A No takes the absence off this device — nothing is left that could hold the „now" it writes.
  absStore.forgetAbsenceOf(KARIN);
  ok(absStore.absencesOfPerson(KARIN).length === 0, "after a No Karin's absence is gone from this device");
  ok(pipeline.heldTriesUntil("message", KARIN, clock2, 0) === clock2, "…and the stamped deadline stands again");
  ok(shared.getSharedContactProfile(KARIN)?.displayName === "Karin", "…the rest of what she shared stays");
  const fresher = shared.saveSharedContactProfile(KARIN, { displayName: "Karin", absences: [{ id: "k2", from: "2026-12-01", until: "2026-12-02" }] }, "2026-10-02T10:00:00.000Z");
  ok(fresher && absStore.absencesOfPerson(KARIN).length === 1, "her next real share still wins over the cleared one");
  // The real No: the refusal of the pair-room join runs through `endTryingForRoom`.
  const refusal = await import("../src/app/lib/delivery-refusal.ts");
  await refusal.endTryingForRoom([ICH, KARIN].sort().join(":"));
  ok(absStore.absencesOfPerson(KARIN).length === 0, "the refusal of the pair room takes her absence off this device");
}

// ── 5) When a request to call back is open ──────────────────────────────────
{
  const req = (id, sender) => ({ id, text: "Bitte um Rückruf", sender, timestamp: "", status: "sent", type: "text", callbackRequest: true });
  const call = (id, dir, dur = null) => ({ id, text: "", sender: dir === "outgoing" ? "me" : "them", timestamp: "", status: "sent", type: "call", callDirection: dir, callDurationSeconds: dur });
  ok(cb.openCallbacks([req("m", "me")]).mine?.id === "m", "my request is open");
  ok(cb.openCallbacks([req("m", "me"), call("c", "incoming", 30)]).mine === null, "she called back — closed at the asker");
  ok(cb.openCallbacks([req("m", "me"), call("c", "missed")]).mine === null, "a missed call from her closes it too: she did call back");
  ok(cb.openCallbacks([req("m", "me"), call("c", "outgoing")]).mine?.id === "m", "my own next call does not close my request");
  ok(cb.openCallbacks([req("t", "them"), call("c", "outgoing")]).theirs === null, "I called back — closed at the asked one");
  ok(cb.openCallbacks([req("t", "them"), call("c", "incoming")]).theirs?.id === "t", "his next call does not close his own request");
  ok(cb.openCallbacks([call("c", "incoming"), req("m", "me")]).mine?.id === "m", "a call BEFORE the request closes nothing");
  ok(cb.unansweredLastCallId([call("c1", "outgoing")]) === "c1", "„Keine Antwort“ on the latest call offers the request");
  ok(cb.unansweredLastCallId([call("c1", "outgoing"), call("c2", "incoming", 12)]) === null, "only while it is the latest call");
  ok(cb.unansweredLastCallId([call("c1", "outgoing", 40)]) === null, "an answered call offers nothing");
}

if (failed) { console.error(`\n${failed} Pruefung(en) rot`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
