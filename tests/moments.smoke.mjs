// Smoke-Test für die Kreis-Momente (src/app/lib/moments.ts).
//
// Abgesichert:
//   • addOwnMoment legt lokal an (id/Stempel), neueste zuerst, Deckel greift.
//   • applyReceivedMoment: Absender-Bindung (behaupteter Autor muss zum
//     Transport-Peer gehören), Dedupe/LWW über id/updatedAt.
//   • applyRemoteMomentRevoke: nur der GEBUNDENE Autor des gespeicherten
//     Moments darf zurückziehen.
//   • Pending-Outbox: Dedupe pro Moment, ein Rückzug lässt einen noch
//     wartenden Post ersatzlos fallen (kein Rückzug nötig), Deckel je Leitung.
//
// Läuft als:  npx tsx tests/moments.smoke.mjs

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

// Medien-Speicher (1461) — ohne ihn prueft die Datei den Rueckfall-Zweig
// (Bytes bleiben am Eintrag) statt des echten Wegs.
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB();
globalThis.indexedDB = idb.indexedDB;
/** Die Bytes, wie sie im Medien-Speicher liegen. */
const mediaBytes = (id) => idb.stores.get("media")?.get(id)?.dataUrl ?? null;

const {
  activeHearts,
  addOwnMoment,
  applyReceivedMoment,
  assignMissingMomentGroupIds,
  matchMomentGroup,
  removeMomentLocal,
  applyRemoteMomentRevoke,
  loadMoments,
  addMomentPending,
  loadMomentPending,
  removeMomentPending,
  setOwnMomentHeart,
  applyMomentReaction,
  addOwnMomentComment,
  applyMomentComment,
} = await import("../src/app/lib/moments.ts");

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

const wire = (id, over = {}) => ({
  id,
  authorDeviceId: "peer-a",
  authorName: "Mama",
  text: "Hallo",
  createdAt: "2026-07-10T10:00:00.000Z",
  updatedAt: "2026-07-10T10:00:00.000Z",
  recipients: [{ deviceId: "me-1", name: "Ich" }],
  ...over,
});

console.log("── Eigene Momente ──");
store.clear();
// 1381: `addOwnMoment` liefert jetzt Ergebnis-ODER-Grund. Ein blosses `.id` am
// Rueckgabewert traegt nicht mehr — genau das ist der Punkt: wer den Moment
// benutzen will, muss den Fehlerfall vorher wegnehmen.
const ownResult = await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "Erster!", recipients: [{ deviceId: "peer-a", name: "Mama" }] });
expect("addOwnMoment meldet Erfolg", "done" in ownResult, true);
const own = ownResult.done;
expect("addOwnMoment vergibt moment-Id", own.id.startsWith("moment-"), true);
expect("… und speichert lokal", loadMoments().length, 1);
expect("removeMomentLocal räumt", (removeMomentLocal(own.id), loadMoments().length), 0);

console.log("── Empfang (Bindung + LWW) ──");
store.clear();
expect("gebundener Autor (claimed === peer) wird angenommen", await applyReceivedMoment(wire("moment-1"), "peer-a"), true);
expect("fremder Transport-Peer wird abgewiesen", await applyReceivedMoment(wire("moment-x"), "peer-z"), false);
expect("Duplikat (gleicher Stand) verworfen", await applyReceivedMoment(wire("moment-1"), "peer-a"), false);
expect("frischerer Stand gewinnt (LWW)", await applyReceivedMoment(wire("moment-1", { text: "Neu", updatedAt: "2026-07-11T10:00:00.000Z" }), "peer-a"), true);
expect("… Text aktualisiert", loadMoments()[0].text, "Neu");

console.log("── Rückzug ──");
expect("fremder Rückzug (falscher Autor) abgewiesen", applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-1", authorDeviceId: "peer-z", deletedAt: "x" }, "peer-z"), false);
expect("gebundener Autor zieht zurück", applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-1", authorDeviceId: "peer-a", deletedAt: "x" }, "peer-a"), true);
expect("… Moment ist weg", loadMoments().length, 0);

console.log("── Pending-Outbox ──");
store.clear();
const m2 = wire("moment-2");
addMomentPending("room-1", { kind: "post", momentId: "moment-2", moment: m2 });
addMomentPending("room-1", { kind: "post", momentId: "moment-2", moment: { ...m2, text: "frischer" } });
expect("Dedupe pro Moment (frischer Stand ersetzt)", loadMomentPending("room-1").length, 1);
expect("… trägt den frischen Text", loadMomentPending("room-1")[0].moment.text, "frischer");
addMomentPending("room-1", { kind: "revoke", momentId: "moment-2", msg: { _t: "moment_revoke", momentId: "moment-2", authorDeviceId: "me-1", deletedAt: "x" } });
expect("Rückzug lässt wartenden Post ersatzlos fallen", loadMomentPending("room-1").length, 0);
addMomentPending("room-1", { kind: "revoke", momentId: "moment-9", msg: { _t: "moment_revoke", momentId: "moment-9", authorDeviceId: "me-1", deletedAt: "x" } });
expect("Rückzug ohne wartenden Post wird gequeut", loadMomentPending("room-1").map((x) => x.kind), ["revoke"]);
removeMomentPending("room-1", loadMomentPending("room-1")[0]);
expect("removeMomentPending räumt", loadMomentPending("room-1").length, 0);
for (let i = 0; i < 25; i++) addMomentPending("room-2", { kind: "post", momentId: `moment-c${i}`, moment: wire(`moment-c${i}`) });
expect("Deckel je Leitung greift (20)", loadMomentPending("room-2").length, 20);

console.log("── Herzen + Kommentare (Teil 2) ──");
store.clear();
await applyReceivedMoment(wire("moment-h"), "peer-a");
const react = setOwnMomentHeart("moment-h", { deviceId: "me-1", name: "Ich" }, true);
expect("eigenes Herz liefert Wire-Reaktion", react.done?._t, "moment_react");
expect("… Herz gespeichert", activeHearts(loadMoments()[0]).length, 1);
expect("Fern-Herz mit Bindung angenommen", applyMomentReaction({ _t: "moment_react", momentId: "moment-h", deviceId: "peer-b", name: "Papa", on: true, at: "2026-07-12T10:00:00.000Z" }, "peer-b"), true);
expect("… zwei Herzen", activeHearts(loadMoments()[0]).length, 2);
expect("Fern-Herz OHNE Bindung abgewiesen", applyMomentReaction({ _t: "moment_react", momentId: "moment-h", deviceId: "peer-c", name: "X", on: true, at: "x" }, "peer-z"), false);
applyMomentReaction({ _t: "moment_react", momentId: "moment-h", deviceId: "peer-b", name: "Papa", on: false, at: "2026-07-12T11:00:00.000Z" }, "peer-b");
expect("on=false nimmt Herz zurück", activeHearts(loadMoments()[0]).length, 1);
applyMomentReaction({ _t: "moment_react", momentId: "moment-h", deviceId: "peer-b", name: "Papa", on: true, at: "2026-07-12T10:30:00.000Z" }, "peer-b");
expect("stale Reaktion (älterer Stempel) ändert nichts", activeHearts(loadMoments()[0]).length, 1);

const cmt = addOwnMomentComment("moment-h", { deviceId: "me-1", name: "Ich" }, "Schön!");
expect("eigener Kommentar liefert Wire-Nachricht", cmt.done?._t, "moment_comment");
expect("Fern-Kommentar mit Bindung angenommen", applyMomentComment({ _t: "moment_comment", momentId: "moment-h", comment: { id: "c-2", authorDeviceId: "peer-b", authorName: "Papa", text: "Toll", createdAt: "2026-07-12T10:00:00.000Z" } }, "peer-b"), true);
expect("… zwei Kommentare", loadMoments()[0].comments.length, 2);
expect("Duplikat-Kommentar (gleiche Id) ignoriert (idempotent)", (applyMomentComment({ _t: "moment_comment", momentId: "moment-h", comment: { id: "c-2", authorDeviceId: "peer-b", authorName: "Papa", text: "Toll", createdAt: "2026-07-12T10:00:00.000Z" } }, "peer-b"), loadMoments()[0].comments.length), 2);

// Union-Merge beim Voll-Stand: frischerer Fern-Stand ohne hearts/comments darf sie nicht löschen.
await applyReceivedMoment(wire("moment-h", { text: "Editiert", updatedAt: "2026-07-12T12:00:00.000Z" }), "peer-a");
expect("Voll-Stand-Merge behält Herzen (Union)", activeHearts(loadMoments()[0]).length, 1);
expect("Voll-Stand-Merge behält Kommentare (Union)", loadMoments()[0].comments.length, 2);
expect("… Inhalt aktualisiert", loadMoments()[0].text, "Editiert");

console.log("── Fremde Herzen/Kommentare im Paket (1382) ──");
store.clear();
{
  const carlaHeart = { deviceId: "peer-c", name: "Carla", at: "2026-07-12T10:00:00.000Z", on: true };
  const carlaComment = { id: "c-carla", authorDeviceId: "peer-c", authorName: "Carla", text: "Untergeschoben", createdAt: "2026-07-12T10:00:00.000Z" };
  const ownHeart = { deviceId: "peer-a", name: "Mama", at: "2026-07-12T10:00:00.000Z", on: true };
  const ownComment = { id: "c-own", authorDeviceId: "peer-a", authorName: "Mama", text: "Eigen", createdAt: "2026-07-12T10:01:00.000Z" };
  await applyReceivedMoment(wire("moment-f", { hearts: [carlaHeart, ownHeart], comments: [carlaComment, ownComment] }), "peer-a");
  const m = loadMoments().find((x) => x.id === "moment-f");
  expect("frischer Einbau: nur das Herz des Absenders", activeHearts(m).map((h) => h.deviceId), ["peer-a"]);
  expect("frischer Einbau: nur der Kommentar des Absenders", m.comments.map((c) => c.id), ["c-own"]);
  // Carlas echtes Herz und ihr echter Kommentar kommen auf ihrem eigenen Weg an …
  applyMomentReaction({ _t: "moment_react", momentId: "moment-f", ...carlaHeart }, "peer-c");
  applyMomentComment({ _t: "moment_comment", momentId: "moment-f", comment: { ...carlaComment, id: "c-carla-echt", text: "Echt" } }, "peer-c");
  // … und ein Re-Fanout des Autors ohne sie räumt sie nicht weg; ein neuer untergeschobener fällt.
  await applyReceivedMoment(wire("moment-f", {
    text: "Editiert", updatedAt: "2026-07-13T10:00:00.000Z",
    hearts: [{ ...carlaHeart, on: false, at: "2026-07-13T09:00:00.000Z" }],
    comments: [{ ...carlaComment, id: "c-carla-2" }],
  }), "peer-a");
  const m2 = loadMoments().find((x) => x.id === "moment-f");
  expect("Re-Fanout: lokales Carla-Herz bleibt (kein fremdes on=false)", activeHearts(m2).map((h) => h.deviceId).sort(), ["peer-a", "peer-c"]);
  expect("Re-Fanout: lokale Kommentare bleiben, neuer fremder fällt", m2.comments.map((c) => c.id), ["c-carla-echt", "c-own"]);
}

console.log("── Pending-Slots (Teil 2) ──");
store.clear();
addMomentPending("room-3", { kind: "post", momentId: "moment-p", moment: wire("moment-p") });
addMomentPending("room-3", { kind: "react", momentId: "moment-p", msg: { _t: "moment_react", momentId: "moment-p", deviceId: "me-1", name: "Ich", on: true, at: "1" } });
expect("Reaktion verdrängt wartenden Post NICHT", loadMomentPending("room-3").map((x) => x.kind).sort(), ["post", "react"]);
addMomentPending("room-3", { kind: "react", momentId: "moment-p", msg: { _t: "moment_react", momentId: "moment-p", deviceId: "me-1", name: "Ich", on: false, at: "2" } });
expect("eigene Reaktion hält nur den letzten Stand", loadMomentPending("room-3").filter((x) => x.kind === "react").length, 1);
addMomentPending("room-3", { kind: "comment", momentId: "moment-p", msg: { _t: "moment_comment", momentId: "moment-p", comment: { id: "c-9", authorDeviceId: "me-1", authorName: "Ich", text: "Hi", createdAt: "x" } } });
addMomentPending("room-3", { kind: "revoke", momentId: "moment-p", msg: { _t: "moment_revoke", momentId: "moment-p", authorDeviceId: "me-1", deletedAt: "x" } });
expect("Rückzug räumt ALLES Wartende zum Moment", loadMomentPending("room-3").length, 0);

console.log("── Gruppen-Kennung: Zuordnung des Bestands (1076) ──");
store.clear();
const momentIn = (over) => ({
  id: "m-probe", authorDeviceId: "me-1", authorName: "Ich", text: "x",
  createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-01T10:00:00.000Z",
  recipients: [], ...over,
});
const anAB = [{ deviceId: "peer-a" }, { deviceId: "peer-b" }];
const gruppeAB = { groupId: "group-ab", roundDeviceIds: ["me-1", "peer-a", "peer-b"], memberDeviceIds: [["peer-a"], ["peer-b"]] };
const gruppeC = { groupId: "group-c", roundDeviceIds: ["me-1", "peer-c"], memberDeviceIds: [["peer-c"]] };

expect("ungestörte Runde trifft ihre Gruppe",
  matchMomentGroup(momentIn({ recipients: anAB }), [gruppeAB, gruppeC]), "group-ab");
// Der Kern des Befunds: peer-b ist weg. Die Alt-Regel (alle Empfänger heute
// Mitglied) findet den Moment nie wieder — die Nachzug-Regel schon.
expect("ausgeschiedener Empfänger: Gruppe wird trotzdem gefunden",
  matchMomentGroup(momentIn({ recipients: anAB }),
    [{ groupId: "group-ab", roundDeviceIds: ["me-1", "peer-a"], memberDeviceIds: [["peer-a"]] }]), "group-ab");
expect("später hinzugekommenes Mitglied: Gruppe wird gefunden",
  matchMomentGroup(momentIn({ recipients: anAB }),
    [{ groupId: "group-ab", roundDeviceIds: ["me-1", "peer-a", "peer-b", "peer-d"], memberDeviceIds: [["peer-a"], ["peer-b"], ["peer-d"]] }]), "group-ab");
expect("ungestörte Gruppe schlägt die verschobene",
  matchMomentGroup(momentIn({ recipients: anAB }), [
    { groupId: "group-teil", roundDeviceIds: ["me-1", "peer-a"], memberDeviceIds: [["peer-a"]] },
    gruppeAB,
  ]), "group-ab");
expect("zwei gleich passende Gruppen → lieber gar keine Zuordnung",
  matchMomentGroup(momentIn({ recipients: anAB }), [gruppeAB, { ...gruppeAB, groupId: "group-ab2" }]), null);
expect("Autor außerhalb der Runde → keine Zuordnung (Anker bleibt)",
  matchMomentGroup(momentIn({ authorDeviceId: "fremd", recipients: anAB }), [gruppeAB]), null);
expect("Moment ohne Empfänger → keine Zuordnung",
  matchMomentGroup(momentIn({}), [gruppeAB]), null);
// Ein Mitglied kann unter einer ANDEREN seiner Geräte-Kennungen in der
// Empfänger-Liste stehen (ein Eintrag trägt nur EINE Kennung je Person).
expect("Mitglied unter anderer Geräte-Kennung zählt mit",
  matchMomentGroup(momentIn({ recipients: [{ deviceId: "peer-a-tablet" }] }),
    [{ groupId: "group-a", roundDeviceIds: ["me-1", "peer-a", "peer-a-tablet"], memberDeviceIds: [["peer-a", "peer-a-tablet"]] }]), "group-a");

store.clear();
const bestand = (await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "Alt", recipients: [{ deviceId: "peer-a", name: "Mama" }, { deviceId: "peer-b", name: "Papa" }] })).done;
expect("Bestands-Moment hat noch keine Kennung", bestand.groupId, undefined);
expect("Nachzug ordnet ihn zu", assignMissingMomentGroupIds([gruppeAB, gruppeC]), 1);
expect("… Kennung sitzt am Moment", loadMoments()[0].groupId, "group-ab");
expect("zweiter Lauf ist ein No-Op", assignMissingMomentGroupIds([gruppeAB, gruppeC]), 0);
store.clear();
await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "F", recipients: [{ deviceId: "peer-a", name: "Mama" }], family: true });
expect("Familien-Moment bleibt außen vor (11.15 hat eigene Regel)",
  assignMissingMomentGroupIds([{ groupId: "fg-1", roundDeviceIds: ["me-1", "peer-a"], memberDeviceIds: [["peer-a"]] }]), 0);

console.log("── Gruppen-Kennung beim Empfang (1076) ──");
store.clear();
localStorage.setItem("aregoland_group_members", JSON.stringify({
  "group-ab": [{ deviceId: "me-1", displayName: "Ich" }, { deviceId: "peer-a", displayName: "Mama" }],
}));
const receivedGroupId = (id) => loadMoments().find((m) => m.id === id)?.groupId;
await applyReceivedMoment(wire("moment-g1", { groupId: "group-ab" }), "peer-a");
expect("Kennung eines Mitglieds wird übernommen", receivedGroupId("moment-g1"), "group-ab");
// Ein Kontakt darf keinen Inhalt in die Karte einer Gruppe legen, in der er
// nicht ist — der Moment selbst bleibt aber (er ist an mich adressiert).
await applyReceivedMoment(wire("moment-g2", { authorDeviceId: "peer-z", groupId: "group-ab" }), "peer-z");
expect("Kennung eines Nicht-Mitglieds wird abgenommen", receivedGroupId("moment-g2"), undefined);
expect("… der Moment selbst bleibt erhalten", !!loadMoments().find((m) => m.id === "moment-g2"), true);
await applyReceivedMoment(wire("moment-g3", { groupId: "group-unbekannt" }), "peer-a");
expect("Kennung einer unbekannten Gruppe wird abgenommen", receivedGroupId("moment-g3"), undefined);
await applyReceivedMoment(wire("moment-g1", { text: "Neu", updatedAt: "2026-07-12T10:00:00.000Z" }), "peer-a");
expect("ein Paket ohne Kennung wirft den Moment nicht aus seiner Gruppe", receivedGroupId("moment-g1"), "group-ab");
expect("… der frischere Inhalt zieht trotzdem nach", loadMoments().find((m) => m.id === "moment-g1").text, "Neu");

if (failed) {
  console.error("\nX es gibt fehlgeschlagene Checks");
  process.exit(1);
}
console.log("\n✓ alle Checks bestanden");
