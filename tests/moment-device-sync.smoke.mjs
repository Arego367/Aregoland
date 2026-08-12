// Smoke für den Momente-Geräte-Abgleich (moments.ts, 1060).
//
// Aras 1060: „Ich sehe jetzt die Gruppe drin aber leider nicht alle Fotos die ich
// da in Momente gepostet habe. Eines ist zu sehen, was Mia gepostet hat aber nicht
// das was ich gemacht habe." (Nachfrage: es fehlt in der Windows-App, beide
// eigenen Fotos, eines älter und eines neuer als das sichtbare fremde.) Ursache:
// die Fanout-Ziele beim Posten sind die MITGLIEDER-Geräte der Gruppe — meine
// eigenen Zweitgeräte stehen dort nie drin. Der fremde Moment kam an, weil die
// Absenderin beide meiner Geräte beliefert; mein eigener blieb liegen. Jetzt
// reisen Momente zusätzlich über den Daten-Verteiler zwischen meinen Geräten
// (Topf `moment`, LWW, kein Server).
//
// Abgesichert:
//   • Der BESTAND (schon gepostete Momente) wird beim ersten Start einmalig
//     nachgereicht — ohne das blieben Aras' zwei Fotos für immer unsichtbar.
//   • Ein neuer eigener Moment wird an die eigenen Geräte weitergegeben.
//   • Der Voll-/Delta-Stand lässt KEINEN Eintrag weg (nur Medien-Bytes werden
//     gedeckelt) — ein fehlender Eintrag läse sich beim Delta als GELÖSCHT.
//   • Empfang vom eigenen Gerät: anlegen, LWW, Union von Herzen/Kommentaren,
//     fehlende Medien-Bytes nachnehmen.
//   • Rückzug reist als Lösch-Notiz und hält den Moment weg (keine Auferstehung).
//
// Läuft als:  npx tsx tests/moment-device-sync.smoke.mjs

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
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

// BESTAND: zwei Momente liegen schon im Speicher, BEVOR der Verteiler den Topf
// kennt — genau Aras' Lage (die Fotos waren längst gepostet, als der Abgleich
// eingebaut wurde). Muss vor dem Import stehen, `initMomentSync` liest sie.
const ALT = {
  id: "moment-alt",
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "älteres Foto",
  photo: "data:image/jpeg;base64,AAAA",
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:00:00.000Z",
  recipients: [{ deviceId: "MIA", name: "Mia" }],
};
const NEU = { ...ALT, id: "moment-neu", text: "neueres Foto", createdAt: "2026-08-05T10:00:00.000Z", updatedAt: "2026-08-05T10:00:00.000Z" };
store.set("aregoland_moments", JSON.stringify([NEU, ALT]));

const {
  addOwnMoment, loadMoments, initMomentSync, momentSyncState, setOwnMomentHeart, removeMomentLocal,
} = await import("../src/app/lib/moments.ts");
const { buildFullState, applySyncState, exportChangesSince } = await import("../src/app/lib/sync-engine.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

/** Was dieses Gerät zu den Momenten hinausgibt. */
const stateOf = (id) => (buildFullState((pot) => pot === "moment").pots.moment ?? []).find((m) => m.id === id) ?? null;
/** Einen Stand von einem anderen EIGENEN Gerät hereinreichen. */
const receive = (moment) =>
  applySyncState({ type: "sync_state", full: false, pots: { moment: [moment] }, ts: new Date().toISOString() }, "test");
/** Eine Lösch-Notiz von einem anderen eigenen Gerät hereinreichen. */
const receiveRemove = (id, atMs) =>
  applySyncState({ type: "sync_state", full: false, pots: {}, removes: { moment: [{ id, at: atMs }] }, ts: new Date().toISOString() }, "test");
/** Trägt das Delta seit `since` diesen Moment als Änderung? */
const inDeltaSince = (since, id) => exportChangesSince(since).changes.some((c) => c.pot === "moment" && c.id === id && c.op === "upsert");

// ── 1) Bestand: der einmalige Nachlauf trägt die vorhandenen Momente ein ─────
const baseline = exportChangesSince(null).maxSeq;
initMomentSync();
ok(inDeltaSince(baseline, ALT.id) && inDeltaSince(baseline, NEU.id),
   "Bestand wird nachgereicht — sonst bleiben schon gepostete Fotos auf dem einen Gerät liegen");
ok(!!store.get("aregoland_moments_sync_backfill"), "Nachlauf merkt sich, dass er lief");

// ── 2) Neuer eigener Moment geht an die eigenen Geräte ──────────────────────
const seqVorPost = exportChangesSince(null).maxSeq;
const eigener = addOwnMoment({
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "frisch gepostet",
  photo: "data:image/jpeg;base64,BBBB",
  recipients: [{ deviceId: "MIA", name: "Mia" }],
});
ok(inDeltaSince(seqVorPost, eigener.id), "eigener Moment wird an die eigenen Geräte weitergegeben");
ok(!!stateOf(eigener.id), "eigener Moment steht im Stand");

// ── 3) Der Stand lässt keinen Eintrag weg — nur Bytes werden gedeckelt ──────
const dick = addOwnMoment({
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "riesiges Video",
  video: "d".repeat(7_000_000),
  recipients: [{ deviceId: "MIA", name: "Mia" }],
});
const alleIds = new Set(momentSyncState().map((m) => m.id));
ok(loadMoments().every((m) => alleIds.has(m.id)),
   "JEDER lokale Moment steht im Stand — ein fehlender läse sich beim Delta als geloescht");
ok(!stateOf(dick.id)?.video, "über dem Budget reist der Eintrag OHNE Bytes");
ok(stateOf(eigener.id)?.photo === "data:image/jpeg;base64,BBBB", "im Budget reisen die Bytes mit");

// ── 4) Empfang vom eigenen Gerät: anlegen + LWW ─────────────────────────────
const VOM_HANDY = {
  id: "moment-vom-handy",
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "auf dem Handy gepostet",
  photo: "data:image/jpeg;base64,CCCC",
  createdAt: "2026-08-06T10:00:00.000Z",
  updatedAt: "2026-08-06T10:00:00.000Z",
  recipients: [{ deviceId: "MIA", name: "Mia" }],
};
await receive(VOM_HANDY);
ok(!!loadMoments().find((m) => m.id === VOM_HANDY.id), "Stand vom eigenen Gerät wird übernommen");
await receive({ ...VOM_HANDY, text: "alt", updatedAt: "2026-08-02T10:00:00.000Z" });
ok(loadMoments().find((m) => m.id === VOM_HANDY.id)?.text === "auf dem Handy gepostet", "älterer Stand ändert nichts (LWW)");
await receive({ ...VOM_HANDY, text: "neu", updatedAt: "2026-08-07T10:00:00.000Z" });
ok(loadMoments().find((m) => m.id === VOM_HANDY.id)?.text === "neu", "neuerer Stand zieht nach");

// ── 5) Nicht neuer: Herzen/Kommentare vereinigen, fehlende Bytes nachnehmen ─
setOwnMomentHeart(VOM_HANDY.id, { deviceId: "MEIN-PC", name: "Ich" }, true);
await receive({
  ...VOM_HANDY,
  text: "neu",
  updatedAt: "2026-08-07T10:00:00.000Z",
  hearts: [{ deviceId: "MIA", name: "Mia", at: "2026-08-07T11:00:00.000Z", on: true }],
  comments: [{ id: "comment-1", authorDeviceId: "MIA", authorName: "Mia", text: "schön!", createdAt: "2026-08-07T11:00:00.000Z" }],
});
const vereinigt = loadMoments().find((m) => m.id === VOM_HANDY.id);
ok((vereinigt?.hearts ?? []).length === 2, "Herzen werden vereinigt, auch ohne neueren Stempel");
ok((vereinigt?.comments ?? []).length === 1, "Kommentar kommt dazu");

const OHNE_BYTES = { ...VOM_HANDY, id: "moment-ohne-bytes", photo: undefined, updatedAt: "2026-08-08T10:00:00.000Z" };
await receive(OHNE_BYTES);
await receive({ ...OHNE_BYTES, photo: "data:image/jpeg;base64,DDDD" });
ok(loadMoments().find((m) => m.id === OHNE_BYTES.id)?.photo === "data:image/jpeg;base64,DDDD",
   "fehlende Medien-Bytes werden nachgenommen (Reaktions-Spiegel reist ohne sie)");

// ── 5b) Gruppen-Kennung (1076) geht zwischen den eigenen Geräten nie verloren ─
const MIT_KENNUNG = { ...VOM_HANDY, id: "moment-kennung", groupId: "group-ab", updatedAt: "2026-08-08T10:00:00.000Z" };
await receive({ ...MIT_KENNUNG, groupId: undefined });
await receive(MIT_KENNUNG);
ok(loadMoments().find((m) => m.id === MIT_KENNUNG.id)?.groupId === "group-ab",
   "ein Schwestergerät reicht die nachgetragene Kennung herüber");
await receive({ ...MIT_KENNUNG, text: "neuer, ohne Kennung", groupId: undefined, updatedAt: "2026-08-09T10:00:00.000Z" });
const nachNeuerem = loadMoments().find((m) => m.id === MIT_KENNUNG.id);
ok(nachNeuerem?.groupId === "group-ab" && nachNeuerem?.text === "neuer, ohne Kennung",
   "ein Gerät mit älterem Stand nimmt dem Moment seine Gruppe nicht wieder weg");
ok(stateOf(MIT_KENNUNG.id)?.groupId === "group-ab", "die Kennung steht im Stand nach draußen");

// ── 6) Rückzug reist als Lösch-Notiz und hält den Moment weg ────────────────
const seqVorRueckzug = exportChangesSince(null).maxSeq;
removeMomentLocal(eigener.id);
ok(exportChangesSince(seqVorRueckzug).changes.some((c) => c.pot === "moment" && c.id === eigener.id && c.op === "remove"),
   "eigener Rückzug reist als Lösch-Notiz an die eigenen Geräte");
await receiveRemove(VOM_HANDY.id, Date.parse("2026-08-09T10:00:00.000Z"));
ok(!loadMoments().some((m) => m.id === VOM_HANDY.id), "Lösch-Notiz greift: Moment weg");
await receive({ ...VOM_HANDY, text: "wieder da", updatedAt: "2026-08-08T10:00:00.000Z" });
ok(!loadMoments().some((m) => m.id === VOM_HANDY.id), "ein älterer Nachzügler belebt den Rückzug nicht wieder");

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
