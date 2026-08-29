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

// Der Medien-Speicher (1461). OHNE ihn liefe die ganze Pruefung am neuen Weg
// VORBEI: `externalizeMomentMedia` faengt einen fehlenden IndexedDB ab und laesst
// die Bytes am Eintrag — die Datei pruefte dann gruen den Rueckfall-Zweig und
// nicht das, was auf einem echten Geraet passiert.
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB();
globalThis.indexedDB = idb.indexedDB;
/** Die Bytes, wie sie im Medien-Speicher liegen. */
const mediaBytes = (id) => idb.stores.get("media")?.get(id)?.dataUrl ?? null;

// Zeit-Achse der ganzen Prüfung — BEWUSST relativ zur echten Uhr, NIE ein festes
// Kalender-Datum. Der Rückzug unten reist als Lösch-Notiz, und die verfällt nach
// 180 Tagen (`device-sync-tombstones.ts`, gemessen gegen `Date.now()`). Auf einem
// festen Datum wäre das eine Zeitbombe: 180 Tage später ist die Notiz weggeräumt,
// der zurückgezogene Moment lebt wieder auf und die letzte Prüfung wird rot, ohne
// dass jemand Code angefasst hat (so geschehen bei Fehler #81 an einer anderen
// Frist, siehe `space-room-rights-signature.smoke.mjs`).
// `t(0)` liegt 10 Tage zurück, der späteste Stempel `t(8)` damit sicher in der
// Vergangenheit — die Abstände zwischen den Ständen bleiben wie gehabt.
const ANKER = Date.now() - 10 * 86_400_000;
const t = (tage, stunden = 10) =>
  new Date(ANKER + tage * 86_400_000 + stunden * 60 * 60 * 1000).toISOString();

// BESTAND: zwei Momente liegen schon im Speicher, BEVOR der Verteiler den Topf
// kennt — genau Aras' Lage (die Fotos waren längst gepostet, als der Abgleich
// eingebaut wurde). Muss vor dem Import stehen, `initMomentSync` liest sie.
const ALT = {
  id: "moment-alt",
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "älteres Foto",
  photo: "data:image/jpeg;base64,AAAA",
  createdAt: t(0),
  updatedAt: t(0),
  recipients: [{ deviceId: "MIA", name: "Mia" }],
};
const NEU = { ...ALT, id: "moment-neu", text: "neueres Foto", createdAt: t(4), updatedAt: t(4) };
store.set("aregoland_moments", JSON.stringify([NEU, ALT]));

const {
  addOwnMoment, loadMoments, initMomentSync, momentSyncState, setOwnMomentHeart, removeMomentLocal,
} = await import("../src/app/lib/moments.ts");
const { buildFullState, applySyncState, exportChangesSince } = await import("../src/app/lib/sync-engine.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// Zeitbomben-Wächter (Fehler #81): die Aufbewahrung der Lösch-Notizen misst gegen
// die ECHTE Uhr, nicht gegen ANKER. Wer die Achse wieder auf feste Daten setzt, soll
// HIER mit klarem Namen scheitern — statt unten mit einer rätselhaften roten Zeile.
ok(Date.now() - Date.parse(t(8)) < 179 * 86_400_000 && Date.parse(t(8)) < Date.now(),
   "Zeit-Achse liegt in der Aufbewahrung der Lösch-Notizen und in der Vergangenheit (muss relativ bleiben)");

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
// 1381: `addOwnMoment` liefert Ergebnis-ODER-Grund. `.done` gibt es nur, wenn
// der Moment wirklich liegt — ein nicht abgelegter Moment darf nicht an die
// eigenen Geraete gehen, sonst nimmt ihn das naechste Delta dem Schwestergeraet.
const eigener = (await addOwnMoment({
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "frisch gepostet",
  photo: "data:image/jpeg;base64,BBBB",
  recipients: [{ deviceId: "MIA", name: "Mia" }],
})).done;
ok(inDeltaSince(seqVorPost, eigener.id), "eigener Moment wird an die eigenen Geräte weitergegeben");
ok(!!stateOf(eigener.id), "eigener Moment steht im Stand");

// ── 2b) Die Bytes liegen im Medien-Speicher, nicht im Schlüssel-Speicher ────
//
// DAS IST DER KERN VON 1461. Ein Moment mit Foto kostete im Schlüssel-Speicher
// 266.699 Zeichen; nach 19 Stück nahm die App gar nichts mehr an. Steht das Foto
// wieder im abgelegten Eintrag, ist der Umbau zurückgedreht — und zwar leise.
const abgelegt = () => JSON.parse(store.get("aregoland_moments")).find((m) => m.id === eigener.id);
ok(!abgelegt().photo && !abgelegt().video,
   "der abgelegte Moment trägt KEINE Bytes mehr — sonst läuft der Schlüssel-Speicher wieder nach 19 Fotos voll");
ok(!!abgelegt().mediaId && abgelegt().mediaKind === "photo",
   "er trägt stattdessen den Verweis samt Art (die Kachel braucht die Art, ohne die Bytes zu laden)");
ok(mediaBytes(abgelegt().mediaId) === "data:image/jpeg;base64,BBBB",
   "und die Bytes liegen unverändert im Medien-Speicher");
ok(!store.get("aregoland_moments").includes("base64,BBBB"),
   "im ganzen Schlüssel-Speicher-Eintrag steckt das Foto nirgends mehr");

// ── 3) Der Stand lässt keinen Eintrag weg — und trägt keine Bytes ───────────
const dick = (await addOwnMoment({
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "riesiges Video",
  video: "d".repeat(7_000_000),
  recipients: [{ deviceId: "MIA", name: "Mia" }],
})).done;
const alleIds = new Set(momentSyncState().map((m) => m.id));
ok(loadMoments().every((m) => alleIds.has(m.id)),
   "JEDER lokale Moment steht im Stand — ein fehlender läse sich beim Delta als geloescht");
// Der Voll-Stand trägt seit 1461 GRUNDSÄTZLICH keine Bytes: sie liegen im
// Medien-Speicher und werden getrennt nachgereicht. Ein Stand, der sie doch
// trüge, legte den ganzen Foto-Bestand in EINE Nachricht.
ok(momentSyncState().every((m) => !m.photo && !m.video),
   "kein Eintrag im Stand trägt Bytes");
ok(!!stateOf(dick.id) && !stateOf(dick.id)?.video, "auch das Video reist nicht im Stand mit");
ok(stateOf(eigener.id)?.mediaId === abgelegt().mediaId,
   "der Verweis reist mit — beide Geräte zeigen auf dasselbe Medium");

// Und ein Moment aus einem ÄLTEREN App-Stand, dessen Umzug noch nicht lief: er
// trägt seine Bytes noch am Eintrag. Auch die dürfen den Stand nicht aufblähen.
ok(loadMoments().some((m) => m.id === ALT.id && m.photo === "data:image/jpeg;base64,AAAA"),
   "Vorbedingung: der Bestands-Moment liegt noch unumgezogen (mit Bytes) im Speicher");
ok(!stateOf(ALT.id)?.photo && !!stateOf(ALT.id),
   "auch ein noch nicht umgezogener Moment reist OHNE seine Bytes — der Eintrag bleibt");

// ── 4) Empfang vom eigenen Gerät: anlegen + LWW ─────────────────────────────
const VOM_HANDY = {
  id: "moment-vom-handy",
  authorDeviceId: "MEIN-HANDY",
  authorName: "Ich",
  text: "auf dem Handy gepostet",
  photo: "data:image/jpeg;base64,CCCC",
  createdAt: t(5),
  updatedAt: t(5),
  recipients: [{ deviceId: "MIA", name: "Mia" }],
};
await receive(VOM_HANDY);
ok(!!loadMoments().find((m) => m.id === VOM_HANDY.id), "Stand vom eigenen Gerät wird übernommen");
await receive({ ...VOM_HANDY, text: "alt", updatedAt: t(1) });
ok(loadMoments().find((m) => m.id === VOM_HANDY.id)?.text === "auf dem Handy gepostet", "älterer Stand ändert nichts (LWW)");
await receive({ ...VOM_HANDY, text: "neu", updatedAt: t(6) });
ok(loadMoments().find((m) => m.id === VOM_HANDY.id)?.text === "neu", "neuerer Stand zieht nach");

// ── 5) Nicht neuer: Herzen/Kommentare vereinigen, fehlende Bytes nachnehmen ─
setOwnMomentHeart(VOM_HANDY.id, { deviceId: "MEIN-PC", name: "Ich" }, true);
await receive({
  ...VOM_HANDY,
  text: "neu",
  updatedAt: t(6),
  hearts: [{ deviceId: "MIA", name: "Mia", at: t(6, 11), on: true }],
  comments: [{ id: "comment-1", authorDeviceId: "MIA", authorName: "Mia", text: "schön!", createdAt: t(6, 11) }],
});
const vereinigt = loadMoments().find((m) => m.id === VOM_HANDY.id);
ok((vereinigt?.hearts ?? []).length === 2, "Herzen werden vereinigt, auch ohne neueren Stempel");
ok((vereinigt?.comments ?? []).length === 1, "Kommentar kommt dazu");

// Genau der Weg, den 1461 aufgemacht hat: der EINTRAG kommt zuerst (Stand oder
// Reaktions-Spiegel, beide ohne Bytes), das Bild reicht der Nachreiche-Lauf
// hinterher. Der Eintrag darf sich dabei nicht rühren, aber sein Bild muss
// danach lesbar sein — sonst zeigt die Kachel drüben für immer ihre leere Fläche.
const OHNE_BYTES = { ...VOM_HANDY, id: "moment-ohne-bytes", photo: undefined, updatedAt: t(7) };
await receive(OHNE_BYTES);
ok(!loadMoments().find((m) => m.id === OHNE_BYTES.id)?.mediaId,
   "Vorbedingung: der Eintrag liegt ohne Medium (sonst prüft das Nachreichen unten nichts)");
await receive({ ...OHNE_BYTES, photo: "data:image/jpeg;base64,DDDD" });
const nachgereicht = loadMoments().find((m) => m.id === OHNE_BYTES.id);
ok(!!nachgereicht?.mediaId, "nachgereichte Bytes hinterlassen einen Verweis am Eintrag");
ok(mediaBytes(nachgereicht?.mediaId) === "data:image/jpeg;base64,DDDD",
   "und sind aus dem Medien-Speicher lesbar (Reaktions-Spiegel reist ohne sie)");
ok(!nachgereicht?.photo,
   "der Eintrag selbst bleibt dabei klein — nachreichen darf die Bytes nicht wieder hineinlegen");

// ── 5b) Gruppen-Kennung (1076) geht zwischen den eigenen Geräten nie verloren ─
const MIT_KENNUNG = { ...VOM_HANDY, id: "moment-kennung", groupId: "group-ab", updatedAt: t(7) };
await receive({ ...MIT_KENNUNG, groupId: undefined });
await receive(MIT_KENNUNG);
ok(loadMoments().find((m) => m.id === MIT_KENNUNG.id)?.groupId === "group-ab",
   "ein Schwestergerät reicht die nachgetragene Kennung herüber");
await receive({ ...MIT_KENNUNG, text: "neuer, ohne Kennung", groupId: undefined, updatedAt: t(8) });
const nachNeuerem = loadMoments().find((m) => m.id === MIT_KENNUNG.id);
ok(nachNeuerem?.groupId === "group-ab" && nachNeuerem?.text === "neuer, ohne Kennung",
   "ein Gerät mit älterem Stand nimmt dem Moment seine Gruppe nicht wieder weg");
ok(stateOf(MIT_KENNUNG.id)?.groupId === "group-ab", "die Kennung steht im Stand nach draußen");

// ── 6) Rückzug reist als Lösch-Notiz und hält den Moment weg ────────────────
const seqVorRueckzug = exportChangesSince(null).maxSeq;
removeMomentLocal(eigener.id);
ok(exportChangesSince(seqVorRueckzug).changes.some((c) => c.pot === "moment" && c.id === eigener.id && c.op === "remove"),
   "eigener Rückzug reist als Lösch-Notiz an die eigenen Geräte");
await receiveRemove(VOM_HANDY.id, Date.parse(t(8)));
ok(!loadMoments().some((m) => m.id === VOM_HANDY.id), "Lösch-Notiz greift: Moment weg");
await receive({ ...VOM_HANDY, text: "wieder da", updatedAt: t(7) });
ok(!loadMoments().some((m) => m.id === VOM_HANDY.id), "ein älterer Nachzügler belebt den Rückzug nicht wieder");

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
