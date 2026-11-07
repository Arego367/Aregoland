// Smoke fuer den vollen Browser-Speicher bei Momenten (moments.ts, 1381).
//
// Anlass: `writeMoments` schluckte einen Quota-Fehler stillschweigend
// (`catch { /* Quota */ }`) und JEDER Aufrufer lief danach weiter, als waere
// geschrieben worden. Die Bruchart ist leise und teuer:
//
//   • `applyReceivedMoment` meldete `true` — daran haengt die Meldung
//     "Neuer Moment" (`use-p2p-handlers.ts`). Der Mensch tippt darauf und
//     findet nichts, und beim naechsten Start ist es genauso.
//   • Schlimmer: der nicht abgelegte Moment ging trotzdem an die EIGENEN
//     Geraete (`mirrorMoment` -> `syncUpsert`). Das legt einen Historien-
//     Eintrag an, und der Verteiler liest einen Eintrag, den er in
//     `momentSyncState()` nicht wiederfindet, beim naechsten Delta als
//     GELOESCHT. Aus dem stillen `catch` wurde damit eine LOESCHUNG auf allen
//     Geraeten — auf einem Schwestergeraet, das noch reichlich Platz hatte.
//
// Gemessen (1381a, echtes Chromium): der Deckel liegt bei ~5 MiB fuer die ganze
// App. Ein Moment mit normalem Foto kostet ~155 KB, ein Kurzvideo an der 3-MB-
// Grenze allein ~4,2 MB. Der 200er-Deckel des Feeds wird also NIE erreicht —
// Schluss ist bei rund 23-33 Fotos bzw. beim ersten Video. Der Fall ist der
// Normalfall, nicht die Ausnahme.
//
// Held here:
//   • Nothing stored => nothing reported, nothing passed on, NO delete
//     instruction to my own devices.
//   • Every own action (post, heart, comment) returns the REASON instead of
//     silently doing nothing — the refusal must say who resolves it (P14).
//   • The state can be queried (`momentsStorageFailure`) and clears by itself
//     as soon as something gets through again — the status card must not stick.
//   • Counter-probe with space: everything goes through normally (otherwise the
//     test would be green because it measures nothing).
//   • "Nothing passed on" is measured at the line itself (2373): every event
//     the device sync sends out is recorded (`getDeviceSync().onBroadcast`).
//     The delta alone could not see it — since 1445 the distributor skips a
//     history entry whose moment is missing, so a mirror sent BEFORE the write
//     check (a live `sync_change` carrying a moment that is not stored) stayed
//     green. Counter-probe: with space, the post and the received moment DO
//     go out.
//
// Laeuft als:  npx tsx tests/moment-storage-full.smoke.mjs

// ── localStorage-Ersatz MIT Deckel (vor dem Import setzen) ───────────────────
// Gedeckelt wird NUR der Momente-Topf. Der Daten-Verteiler braucht seine eigenen
// Schluessel weiter, sonst misst der Test seinen Aufbau statt den Befund.
const store = new Map();
const GEDECKELT = "aregoland_moments";
// 4348c: die Leitungs-Outbox liegt im wandernden Topf — er teilt den Deckel.
const gedeckelt = (k) => k.startsWith(GEDECKELT) || k === "aregoland_delivery_queue";
/** Zeichen-Deckel fuer die Momente-Schluessel. `Infinity` = Platz genug. */
let deckel = Infinity;
const belegt = () => {
  let n = 0;
  for (const [k, v] of store) if (gedeckelt(k)) n += k.length + v.length;
  return n;
};
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const s = String(v);
    if (gedeckelt(k)) {
      const alt = store.has(k) ? k.length + store.get(k).length : 0;
      if (belegt() - alt + k.length + s.length > deckel) {
        const e = new Error("QuotaExceededError");
        e.name = "QuotaExceededError";
        throw e;
      }
    }
    store.set(k, s);
  },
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

// Medien-Speicher (1461) — ohne ihn prueft die Datei den Rueckfall-Zweig
// (Bytes bleiben am Eintrag) statt des echten Wegs.
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB();
globalThis.indexedDB = idb.indexedDB;
/** Die Bytes, wie sie im Medien-Speicher liegen. */
const mediaBytes = (id) => idb.stores.get("media")?.get(id)?.dataUrl ?? null;

store.set("aregoland_identity", JSON.stringify({ deviceId: "MEIN-HANDY", displayName: "Ich" }));
// 2950d: ein fremder Moment wird nur von jemandem angenommen, den ich kenne.
store.set("aregoland_contacts", JSON.stringify([{ deviceId: "MIA", name: "Mia" }]));

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  addOwnMoment, addOwnMomentComment, addMomentPending, applyReceivedMoment,
  initMomentSync, loadMomentPending, loadMoments, momentsStorageFailure,
  setOwnMomentHeart,
} = await import("../src/app/lib/moments.ts");
const { exportChangesSince } = await import("../src/app/lib/sync-engine.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");

// Every moment change the device sync hands to my own devices (live or outbox).
// Observers run first and synchronously in `broadcast`, even while the channel
// is stopped — so this sees each `syncUpsert` of the moment pot.
const hinaus = [];
getDeviceSync().onBroadcast((ev) => {
  if (ev?.type === "sync_change" && ev.pot === "moment") hinaus.push(ev.id);
});

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// Zeit-Achse relativ zur echten Uhr (Fehler #81): nie ein festes Kalender-Datum.
const ANKER = Date.now() - 10 * 86_400_000;
const t = (tage, stunden = 10) => new Date(ANKER + tage * 86_400_000 + stunden * 3_600_000).toISOString();

/** Ein Foto in der Groessenordnung, die 1381a gemessen hat (~155 KB Zeichen). */
const FOTO = "data:image/jpeg;base64," + "A".repeat(4000);

const post = async (text, extra = {}) => addOwnMoment({
  authorDeviceId: "MEIN-HANDY", authorName: "Ich", text,
  recipients: [{ deviceId: "MIA", name: "Mia" }], ...extra,
});
const fremd = (id, extra = {}) => ({
  id, authorDeviceId: "MIA", authorName: "Mia", text: "Gruss von Mia",
  createdAt: t(1), updatedAt: t(1), recipients: [{ deviceId: "MEIN-HANDY", name: "Ich" }], ...extra,
});

initMomentSync();

// ── 1) Gegenprobe: mit Platz laeuft alles wie immer ─────────────────────────
console.log("── 1) Mit Platz (Gegenprobe) ──");
const heil = await post("geht", { photo: FOTO });
ok("done" in heil, "mit Platz: der Moment wird abgelegt");
ok(loadMoments().some((m) => m.id === heil.done?.id), "… und liegt im Speicher");
ok(momentsStorageFailure() === null, "… kein Speicher-Zustand gemeldet");
ok(await applyReceivedMoment(fremd("m-heil"), "MIA") === true, "mit Platz: fremder Moment wird angenommen");
ok(hinaus.includes(heil.done?.id) && hinaus.includes("m-heil"),
   `counter-probe: with space, the own post and the received moment go out to my own devices (${hinaus.join(", ") || "nothing sent"})`);
ok(addMomentPending("MEIN-HANDY:room-1", { kind: "post", momentId: "m-heil", moment: fremd("m-heil") }) === true,
   "mit Platz: das Paket wartet in der Outbox");

// ── 2) Deckel zu: der eigene Post ─────────────────────────────────────────────
console.log("── 2) Speicher voll ──");
const seqVorPost = exportChangesSince(null).maxSeq;
const hinausVorPost = hinaus.length;
deckel = belegt();   // ab hier passt nichts Groesseres mehr hinein — genau der
                     // Zustand, in dem ein Handy nach ~30 Fotos steckt (1381a).
const voll = await post("passt nicht", { photo: FOTO });
ok("blocked" in voll && voll.blocked === "storage",
   "addOwnMoment sagt WARUM nichts passiert ist (storage), statt still einen Moment zu behaupten");
ok(momentsStorageFailure() === "full", "der Zustand ist abfragbar — die Status-Karte haengt daran");

// Der Kern: NICHTS darf an die eigenen Geraete gegangen sein. Ein Historien-
// Eintrag ohne Moment im Bestand wird beim naechsten Delta zur Loesch-Anweisung.
const delta = exportChangesSince(seqVorPost).changes.filter((c) => c.pot === "moment");
ok(delta.length === 0,
   "KEIN Eintrag an die eigenen Geraete — sonst wuerde das naechste Delta ihn dort LOESCHEN");
ok(!delta.some((c) => c.op === "remove"),
   "… und erst recht keine Loesch-Anweisung fuer einen Moment, den es nie gab");
ok(hinaus.length === hinausVorPost,
   `nothing went out on the line either — no live change for a moment that is not stored (${hinaus.slice(hinausVorPost).join(", ") || "none"})`);

// ── 3) Empfang: keine Meldung fuer etwas, das nicht liegt ──────────────────
const angenommen = await applyReceivedMoment(fremd("m-voll", { photo: FOTO }), "MIA");
ok(angenommen === false,
   "applyReceivedMoment meldet false — an dieses `true` haengt die Meldung 'Neuer Moment'");
ok(!loadMoments().some((m) => m.id === "m-voll"), "… und der Moment liegt tatsaechlich nicht");
const deltaEmpfang = exportChangesSince(seqVorPost).changes.filter((c) => c.pot === "moment" && c.id === "m-voll");
ok(deltaEmpfang.length === 0, "… auch der FREMDE Moment wird nicht an die eigenen Geraete weitergereicht");
ok(!hinaus.includes("m-voll"), "… not even as a live change on the line");

// ── 4) Herz und Kommentar an einem liegenden Moment ────────────────────────
const liegt = loadMoments().find((m) => m.id === heil.done?.id);
ok(!!liegt, "Vorbedingung: der Moment aus Schritt 1 liegt noch");
const herz = setOwnMomentHeart(liegt.id, { deviceId: "MEIN-HANDY", name: "Ich" }, true);
ok("blocked" in herz && herz.blocked === "storage", "setOwnMomentHeart nennt den Grund statt still null");
ok((loadMoments().find((m) => m.id === liegt.id)?.hearts ?? []).length === 0,
   "… und das Herz ist NICHT gesetzt (kein Herz, das nur die anderen sehen)");
const kommentar = addOwnMomentComment(liegt.id, { deviceId: "MEIN-HANDY", name: "Ich" }, "Schoen!");
ok("blocked" in kommentar && kommentar.blocked === "storage", "addOwnMomentComment nennt den Grund");
ok((loadMoments().find((m) => m.id === liegt.id)?.comments ?? []).length === 0, "… und der Kommentar liegt nicht");

// Ein nicht vorhandener Moment ist ein ANDERER Grund — die Absage sagt etwas anderes.
const weg = setOwnMomentHeart("gibt-es-nicht", { deviceId: "MEIN-HANDY", name: "Ich" }, true);
ok("blocked" in weg && weg.blocked === "gone", "fehlender Moment => `gone`, nicht `storage`");

// ── 5) Leitungs-Outbox ────────────────────────────────────────────────────
const gequeut = addMomentPending("MEIN-HANDY:room-2", { kind: "post", momentId: "m-out", moment: fremd("m-out", { photo: FOTO }) });
ok(gequeut === false, "addMomentPending meldet false — das Paket wartet nicht, es ist weg");
ok(loadMomentPending("MEIN-HANDY:room-2").length === 0, "… die Outbox ist wirklich leer");
ok(momentsStorageFailure() === "full", "… auch die Outbox hebt den Zustand (dieselbe Auskunft fuer den Menschen)");

// ── 6) Vorbei ist vorbei: der Zustand klebt nicht ──────────────────────────
console.log("── 3) Wieder Platz ──");
deckel = Infinity;
const wieder = await post("geht wieder");
ok("done" in wieder, "mit wieder freiem Platz laeuft der Post durch");
ok(momentsStorageFailure() === null,
   "… und der Speicher-Zustand ist von selbst weg — die Status-Karte verschwindet, statt zu kleben");

console.log(`\n${fail === 0 ? "✓" : "✗"} ${pass} Checks bestanden, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
