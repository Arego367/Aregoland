// 3460 (Support #74) — the circle queues at start.
//
// Before: the row above the group list stood on „In Zustellung" for good when
// a circle entry lay without a deadline in a line that never came up again
// (the deadline was given only by that line's flush), or towards a device that
// was no member of the group any more. Measured here:
//   A. An entry without a deadline gets one at start, counted from its own
//      newest time stamp: an old one ends at once (X, „Erneut senden"), a young
//      one keeps its clock until seven days after its stamp; one without any
//      stamp counts from now.
//   B. An entry towards a device that is no member of its group goes — the row
//      leaves; one towards a member stays.
//   C. Timeline `member_removed` and `left` stay towards a device outside the
//      list (they are meant for it); a `meta_updated` there goes.
//   D. A group this device holds no member list for is left alone.
//   E. An entry that already has its deadline keeps it.
//   G. 3911 (Aras): my invitation (`group_announce`) to a member who wrote in
//      the group AFTER it was built goes — at start from the history, and the
//      moment such a message is filed (`settleGroupInviteHeardFrom`). One to
//      a member who wrote only before it, or never, stays; so does anything
//      else that waits for the member who wrote.
//   H. 3911: the receiver says „got it" to an invitation into a circle it
//      already holds with itself in it, instead of keeping quiet for good.
//   I. 4120 (Aras): it came back — his children post moments and files in the
//      group, they do not write. A moment, a comment under one or a Pinnwand
//      entry of the member AFTER the invitation counts like a chat word; one
//      from before does not. Live, every circle packet of the member that is
//      filed settles it (moment, comment, Pinnwand, lists, poll, timetable,
//      costs, budget).
//
// Runs as:  npx tsx tests/circle-pending-sweep.smoke.mjs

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

const TAG = 24 * 60 * 60 * 1000;
let jetzt = Date.parse("2026-10-19T12:00:00.000Z");
Date.now = () => jetzt;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const MAMA = "b1b1b1b1b1b1b1b1b1b1b1b1";
const KIND = "c1c1c1c1c1c1c1c1c1c1c1c1";
const ALTES_GERAET = "d1d1d1d1d1d1d1d1d1d1d1d1";
const raum = (a, b) => [a, b].sort().join(":");
const frisch = () => {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
};
frisch();

const kreis = await import("../src/app/lib/circle-receipt-queues.ts");
const fegen = await import("../src/app/lib/circle-pending-sweep.ts");
const lesen = await import("../src/app/lib/sending-read.ts");
const pinnwand = await import("../src/app/lib/pinboard.ts");
const zeitleiste = await import("../src/app/lib/group-event-pending.ts");
const gruppen = await import("../src/app/lib/menschen-group-members.ts");

const G = "grp-3460", OHNE_LISTE = "grp-ohne-liste";
const rMama = raum(ICH, MAMA), rKind = raum(ICH, KIND), rAlt = raum(ICH, ALTES_GERAET);
const iso = (t) => new Date(t).toISOString();

const gruppe = () => {
  gruppen.saveGroupMeta({ id: G, name: "Mit Mama und Papa.", createdAt: iso(jetzt - 60 * TAG) });
  gruppen.saveGroupMembers(G, [
    { deviceId: ICH, displayName: "Ich", role: "owner" },
    { deviceId: MAMA, displayName: "Mama", role: "member" },
    { deviceId: KIND, displayName: "Kind", role: "member" },
  ]);
};
const eintrag = (id, groupId, stamp) => ({
  id, groupId, authorDeviceId: ICH, authorName: "Ich", text: "Tor 4711", order: 1,
  ...(stamp === undefined ? {} : { createdAt: stamp, updatedAt: stamp }),
});
/** Park like a queue from before 1758l: the same entry, no deadline. */
const ohneFrist = (r, e, ack) => {
  pinnwand.addPinboardPending(r, e, ack);
  const items = pinnwand.loadPinboardPending(r).map((x) => {
    const { triesUntil: _weg, ...rest } = x._receipt ?? {};
    return { ...x, _receipt: rest };
  });
  pinnwand.writePinboardPending(r, items);
};
const frist = (r, id) => pinnwand.loadPinboardPending(r).find((x) => x.id === id)?._receipt?.triesUntil;

// ── A) ohne Frist ───────────────────────────────────────────────────────────
{
  frisch(); gruppe();
  ohneFrist(rMama, eintrag("p-alt", G, iso(jetzt - 30 * TAG)), "ob-alt");
  ok(lesen.readCircleGroupStates(jetzt).states.get(G) === "in-delivery", "A0: vorher — ohne Frist steht die Zeile fuer immer auf der Uhr");
  const n = fegen.sweepCirclePendingAtStart(jetzt);
  ok(n.stamped === 1 && n.removed === 0, `A1: der Eintrag bekommt seine Frist (${JSON.stringify(n)})`);
  ok(frist(rMama, "p-alt") === Date.parse(iso(jetzt - 30 * TAG)) + 7 * TAG, "A2: gezaehlt vom eigenen Zeitstempel, nicht von jetzt");
  ok(lesen.readCircleGroupStates(jetzt).states.get(G) === "not-delivered", "A3: dreissig Tage alt — die Zeile sagt X (Erneut senden), nicht mehr die Uhr");
  ok(fegen.sweepCirclePendingAtStart(jetzt).stamped === 0, "A4: ein zweiter Lauf aendert nichts");

  frisch(); gruppe();
  ohneFrist(rMama, eintrag("p-jung", G, iso(jetzt - 1 * TAG)), "ob-jung");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(frist(rMama, "p-jung") === jetzt + 6 * TAG, "A5: einen Tag alt — noch sechs Tage Versuchen");
  ok(lesen.readCircleGroupStates(jetzt).states.get(G) === "in-delivery", "A6: und solange die Uhr");

  frisch(); gruppe();
  ohneFrist(rMama, eintrag("p-ohne", G, undefined), "ob-ohne");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(frist(rMama, "p-ohne") === jetzt + 7 * TAG, "A7: ohne jeden Zeitstempel — sieben Tage ab jetzt");

  frisch(); gruppe();
  ohneFrist(rMama, eintrag("p-zukunft", G, iso(jetzt + 3 * TAG)), "ob-z");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(frist(rMama, "p-zukunft") === jetzt + 7 * TAG, "A8: ein Zeitstempel in der Zukunft zaehlt nie spaeter als jetzt");
}

// ── B) Ziel ausserhalb der Gruppe ───────────────────────────────────────────
{
  frisch(); gruppe();
  const e = eintrag("p-1", G, iso(jetzt - 2 * TAG));
  pinnwand.addPinboardPending(rAlt, e, "ob-alt");
  pinnwand.addPinboardPending(rKind, e, "ob-kind");
  const n = fegen.sweepCirclePendingAtStart(jetzt);
  ok(n.removed === 1, `B1: der Eintrag an das Geraet, das kein Mitglied ist, geht (${JSON.stringify(n)})`);
  ok(pinnwand.loadPinboardPending(rAlt).length === 0, "B2: seine Leitung ist leer");
  ok(pinnwand.loadPinboardPending(rKind).length === 1, "B3: der an das Kind (Mitglied) bleibt");

  frisch(); gruppe();
  pinnwand.addPinboardPending(rAlt, e, "ob-alt");
  ok(lesen.readCircleGroupStates(jetzt).states.get(G) === "in-delivery", "B4: vorher — die Zeile auf der Uhr, nur wegen des fremden Geraets");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(!lesen.readCircleGroupStates(jetzt).states.has(G), "B5: danach — die Zeile ueber der Liste ist weg");
}

// ── C) Zeitleiste ───────────────────────────────────────────────────────────
{
  frisch(); gruppe();
  const evt = (action, extra) => ({ _t: "group_event", groupId: G, action, senderDeviceId: ICH, ts: iso(jetzt - TAG), ...extra });
  zeitleiste.addGroupEventPending(rAlt, ALTES_GERAET, evt("member_removed", { memberDeviceId: ALTES_GERAET }), "ob-rm");
  zeitleiste.addGroupEventPending(rAlt, ALTES_GERAET, evt("meta_updated", { groupMeta: { name: "x" } }), "ob-meta");
  zeitleiste.addGroupEventPending(rKind, KIND, evt("meta_updated", { groupMeta: { name: "x" } }), "ob-meta2");
  fegen.sweepCirclePendingAtStart(jetzt);
  const alt = zeitleiste.loadGroupEventPending(rAlt).map((q) => q.evt.action);
  ok(alt.length === 1 && alt[0] === "member_removed", `C1: an das entfernte Geraet bleibt nur member_removed (${alt.join(",")})`);
  ok(zeitleiste.loadGroupEventPending(rKind).length === 1, "C2: meta_updated an ein Mitglied bleibt");

  frisch(); gruppe();
  zeitleiste.addGroupEventPending(rAlt, ALTES_GERAET, evt("left", {}), "ob-left");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(zeitleiste.loadGroupEventPending(rAlt).length === 1, "C3: left bleibt");
}

// ── D) keine Mitglieder-Liste ───────────────────────────────────────────────
{
  frisch(); gruppe();
  pinnwand.addPinboardPending(rAlt, eintrag("p-x", OHNE_LISTE, iso(jetzt)), "ob-x");
  const n = fegen.sweepCirclePendingAtStart(jetzt);
  ok(n.removed === 0 && pinnwand.loadPinboardPending(rAlt).length === 1, "D1: ohne Liste wird nichts weggeraeumt");
}

// ── E) Frist schon da ───────────────────────────────────────────────────────
{
  frisch(); gruppe();
  pinnwand.addPinboardPending(rMama, eintrag("p-f", G, iso(jetzt - 30 * TAG)), "ob-f");
  const vorher = frist(rMama, "p-f");
  const n = fegen.sweepCirclePendingAtStart(jetzt);
  ok(n.stamped === 0 && frist(rMama, "p-f") === vorher, "E1: eine vorhandene Frist bleibt, wie sie ist");
}

// ── G) 3911: Einladung an jemanden, der schon drin ist ─────────────────────
{
  const { saveHistory } = await import("../src/app/lib/chats.ts");
  const G2 = "group-3911";
  const gruppe2 = () => {
    gruppen.saveGroupMeta({ id: G2, name: "Familie", createdAt: iso(jetzt - 60 * TAG) });
    gruppen.saveGroupMembers(G2, [
      { deviceId: ICH, displayName: "Ich", role: "member" },
      { deviceId: MAMA, displayName: "Mama", role: "owner" },
      { deviceId: KIND, displayName: "Kind", role: "member" },
    ]);
  };
  const einladung = (ts) => ({ _t: "group_event", groupId: G2, action: "group_announce", senderDeviceId: ICH, ts: iso(ts), members: [] });
  const wort = (id, von, at) => ({ id, text: "hallo", sender: "them", senderDeviceId: von, timestamp: "12:00", at, status: "delivered", type: "text" });
  const ankuendigungen = (r) => zeitleiste.loadGroupEventPending(r).filter((q) => q.evt.action === "group_announce").length;

  frisch(); gruppe2();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 20 * TAG), "ob-k");
  zeitleiste.addGroupEventPending(rKind, KIND, { _t: "group_event", groupId: G2, action: "meta_updated", groupMeta: { name: "y" }, senderDeviceId: ICH, ts: iso(jetzt - 19 * TAG) }, "ob-km");
  zeitleiste.addGroupEventPending(rMama, MAMA, einladung(jetzt - 20 * TAG), "ob-m");
  saveHistory(G2, [wort("w1", KIND, jetzt - 2 * TAG)], { mirror: false });
  ok(lesen.readCircleGroupStates(jetzt).states.has(G2), "G0: vorher — eine Zeile ueber der Gruppe, obwohl das Kind darin schreibt");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(ankuendigungen(rKind) === 0, "G1: die Einladung an das Kind, das nach ihr geschrieben hat, geht");
  ok(zeitleiste.loadGroupEventPending(rKind).length === 1, "G2: was sonst fuer das Kind wartet (meta_updated), bleibt");
  ok(ankuendigungen(rMama) === 1, "G3: die an Mama, die nie schrieb, bleibt");

  frisch(); gruppe2();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 1 * TAG), "ob-k");
  saveHistory(G2, [wort("w1", KIND, jetzt - 2 * TAG)], { mirror: false });
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(ankuendigungen(rKind) === 1, "G4: hat das Kind nur VOR der Einladung geschrieben, bleibt sie");

  frisch(); gruppe2();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 1 * TAG), "ob-k");
  zeitleiste.addGroupEventPending(rMama, MAMA, einladung(jetzt - 1 * TAG), "ob-m");
  zeitleiste.addGroupEventPending(rKind, KIND, { _t: "group_event", groupId: G, action: "group_announce", senderDeviceId: ICH, ts: iso(jetzt - TAG), members: [] }, "ob-anders");
  const n = fegen.settleGroupInviteHeardFrom(G2, KIND);
  ok(n === 1 && zeitleiste.loadGroupEventPending(rKind).filter((q) => q.evt.groupId === G2).length === 0, `G5: eine Nachricht des Kindes kommt an — die Einladung an es geht sofort (${n})`);
  ok(zeitleiste.loadGroupEventPending(rKind).some((q) => q.evt.groupId === G), "G6: die Einladung in eine ANDERE Gruppe bleibt");
  ok(ankuendigungen(rMama) === 1, "G7: die an Mama bleibt");
  ok(lesen.readCircleGroupStates(jetzt).states.get(G2) === "in-delivery", "G8: die Zeile spricht nur noch von Mama");
}

// ── I) 4120: Momente und Pinnwand zaehlen wie ein Wort ─────────────────────
{
  await (await import("../src/app/lib/core/app-core.ts")).whenCards();
  const G3 = "group-4120";
  const gruppe3 = () => {
    gruppen.saveGroupMeta({ id: G3, name: "Mit Mama und Papa.", createdAt: iso(jetzt - 60 * TAG) });
    gruppen.saveGroupMembers(G3, [
      { deviceId: ICH, displayName: "Ich", role: "owner" },
      { deviceId: MAMA, displayName: "Mama", role: "member" },
      { deviceId: KIND, displayName: "Kind", role: "member" },
    ]);
  };
  const einladung = (ts) => ({ _t: "group_event", groupId: G3, action: "group_announce", senderDeviceId: ICH, ts: iso(ts), members: [] });
  const anhaengen = (key, item) => {
    const all = JSON.parse(store.get(key) ?? "[]");
    all.push(item);
    store.set(key, JSON.stringify(all));
  };
  const moment = (id, von, at, comments) => ({
    id, authorDeviceId: von, authorName: "Kind", text: "Bild", createdAt: iso(at), updatedAt: iso(at),
    recipients: [{ deviceId: ICH, name: "Ich" }], groupId: G3, groupIdVetted: true, ...(comments ? { comments } : {}),
  });
  const ankuendigungen = (r) => zeitleiste.loadGroupEventPending(r).filter((q) => q.evt.action === "group_announce").length;

  frisch(); gruppe3();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 20 * TAG), "ob-k");
  zeitleiste.addGroupEventPending(rMama, MAMA, einladung(jetzt - 20 * TAG), "ob-m");
  anhaengen("aregoland_moments", moment("mom-k", KIND, jetzt - 2 * TAG));
  ok(fegen.groupWordsAtStart(G3).some((w) => w.senderDeviceId === KIND), "I0: der Moment des Kindes steht unter den Worten der Gruppe");
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(ankuendigungen(rKind) === 0, "I1: das Kind postet nur Momente — die Einladung an es geht beim Start");
  ok(ankuendigungen(rMama) === 1, "I2: die an Mama, von der nichts kam, bleibt");

  frisch(); gruppe3();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 1 * TAG), "ob-k");
  anhaengen("aregoland_moments", moment("mom-alt", KIND, jetzt - 2 * TAG));
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(ankuendigungen(rKind) === 1, "I3: ein Moment von VOR der Einladung beweist nichts — sie bleibt");

  frisch(); gruppe3();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 20 * TAG), "ob-k");
  anhaengen("aregoland_moments", moment("mom-ich", ICH, jetzt - 30 * TAG, [
    { id: "c1", authorDeviceId: KIND, authorName: "Kind", text: "schoen", createdAt: iso(jetzt - 3 * TAG) },
  ]));
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(ankuendigungen(rKind) === 0, "I4: ein Kommentar des Kindes unter meinem Moment zaehlt ebenso");

  frisch(); gruppe3();
  zeitleiste.addGroupEventPending(rKind, KIND, einladung(jetzt - 20 * TAG), "ob-k");
  anhaengen("aregoland_pinboard", {
    id: "pin-k", groupId: G3, authorDeviceId: KIND, authorName: "Kind", text: "Zettel", order: 1,
    createdAt: iso(jetzt - 4 * TAG), updatedAt: iso(jetzt - 4 * TAG),
  });
  fegen.sweepCirclePendingAtStart(jetzt);
  ok(ankuendigungen(rKind) === 0, "I5: ein Pinnwand-Zettel des Kindes zaehlt ebenso");

  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  ok(/settleGroupInviteHeardFrom\(momentGroupId, peerId\)/.test(src), "I6: ein abgelegter Moment raeumt live die Einladung an den, der ihn schickte");
  ok(/settleGroupInviteHeardFrom\(commentGroupId, peerId\)/.test(src), "I7: ebenso ein Kommentar");
  const bereiche = ["msg.entry.groupId", "msg.list.groupId", "msg.offer.groupId", "msg.poll.groupId", "msg.plan.groupId", "msg.item.groupId"];
  ok(bereiche.every((g) => src.includes(`if (placed.result) settleGroupInviteHeardFrom(${g}, msg.senderDeviceId)`)), "I8: ebenso Pinnwand, Listen, Essen, Umfrage, Stundenplan, Kosten und Budget");
}

// ── H) Empfaenger: schon drin heisst quittieren ─────────────────────────────
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  ok(/return alreadyIn \? neverFiled\(TIMELINE_ANNOUNCE_ALREADY_IN_WHY\) : notYetFiled\(TIMELINE_NOT_ALLOWED_WHY\)/.test(src),
    "H1: eine nicht genommene Einladung in einen Kreis, in dem ich bin, wird quittiert");
  ok(/if \(alreadyIn && !stampAhead\) return neverFiled\(TIMELINE_ANNOUNCE_ALREADY_IN_WHY\)/.test(src),
    "H2: auch bei nicht haltendem Nachweis — ausser im Uhren-Fall");
  ok(/settleGroupInviteHeardFrom\(msg\.groupId, msg\.senderDeviceId\)/.test(src), "H3: eine abgelegte Kreis-Nachricht raeumt die Einladung an ihren Absender");
}

// Every queue of the read is swept — one list, not a second one beside it.
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/lib/circle-receipt-queues.ts", import.meta.url), "utf8");
  ok(/export function sweepCirclePending[\s\S]*?for \(const s of CIRCLE_SCANS\)/.test(src), "F1: der Lauf geht ueber dieselbe Liste wie die Anzeige (CIRCLE_SCANS)");
}

if (failed > 0) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nall ok");
