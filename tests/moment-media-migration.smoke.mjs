// Aufgabe 1461 — Der Umzug der Momente-Medien und das Aufräumen danach.
//
// ANLASS: Foto und Kurzvideo eines Moments lagen als Base64 IM Moment, also im
// Schlüssel-Speicher. Der fasst für die GANZE App rund 5 MiB (1445b, im echten
// Chromium gemessen: 5.242.132 Zeichen). Ein Moment mit Foto kostete davon
// 266.699 Zeichen — nach 19 Stück nahm die App gar nichts mehr an: kein Termin,
// kein Kontakt, keine Zustellung ans Kind. Ein Kurzvideo (Grenze 3 MB) füllte
// den Speicher mit einem einzigen Stück.
//
// WAS HIER GEPRÜFT WIRD, und warum genau das:
//
//   1) Der Umzug holt die Bytes heraus — aus dem Feed UND aus den Leitungs-
//      Outboxen. Die Outboxen sind kein Nebenschauplatz: ein Post reist mit
//      seinen Bytes in JEDE Leitung, deren Gegenstelle offline ist (1381a).
//   2) **DER FALL, DER WEHTUT (S15):** Der Umzug läuft auf einem Gerät, das
//      durch genau diese Momente RANDVOLL ist. Das ist beim Umzug der
//      Normalfall, nicht die Ausnahme — 19 Fotos genügten. Ein Umzug, der erst
//      Platz braucht, um Platz zu schaffen, käme auf keinem betroffenen Gerät je
//      an, und die alten Momente wären für immer eingesperrt.
//   3) Der frei gewordene Platz ist WIRKLICH frei — danach passt wieder etwas
//      hinein, das vorher abgewiesen wurde. Nichts in der App räumt den
//      Schlüssel-Speicher auf; einmal voll bliebe sonst voll.
//   4) Ein halber Umzug setzt die Marke NICHT und wird fortgesetzt.
//   5) Das Aufräumen wirft nur weg, worauf wirklich nichts mehr zeigt — und erst
//      nach einer Schonfrist.
//
// Der Speicher-Ersatz unten hat eine ECHTE Obergrenze (kein Deckel-Schalter):
// ein Schreibvorgang scheitert, wenn die Summe sie übersteigt, und ein Schlüssel,
// der KLEINER neu geschrieben wird, geht durch. Genau darauf stützt sich der
// Umzug, und ohne diese Semantik prüfte die Datei ihre wichtigste Zusicherung an
// einem Speicher, den es so nicht gibt.
//
// Läuft als:  npx tsx tests/moment-media-migration.smoke.mjs

// ── Speicher-Ersatz MIT Obergrenze ──────────────────────────────────────────
const LIMIT = 5_242_132; // die in 1445b ausgemessene Grenze, Zeichen
const store = new Map();
const belegt = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const value = String(v);
    const vorher = store.has(k) ? k.length + store.get(k).length : 0;
    // Der ersetzte Wert wird im selben Zug frei — deshalb geht ein SCHRUMPFENDER
    // Schreibvorgang auch am Anschlag durch. Das ist keine Bequemlichkeit für den
    // Test, sondern das Verhalten echter Browser, und der ganze Grund, warum der
    // Umzug auf einem vollen Gerät funktioniert.
    if (belegt() - vorher + k.length + value.length > LIMIT) {
      const e = new Error("QuotaExceededError");
      e.name = "QuotaExceededError";
      throw e;
    }
    store.set(k, value);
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

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
// Der Medien-Speicher darf abschaltbar sein: Abschnitt 4 prüft, was passiert,
// wenn er NICHT annimmt (ein zweiter Tab auf altem Stand hält die Datenbank).
let idbFaellt = false;
const idb = makeIndexedDB({ fail: () => idbFaellt });
globalThis.indexedDB = idb.indexedDB;
// Ueber `rows` holen, nicht ueber `stores.get`: nach einem `reset` gaebe das
// eine losgeloeste Map zurueck, in die der Test schreibt, ohne dass der Code sie
// je sieht.
const medien = () => idb.rows("media");
const bytesVon = (id) => medien().get(id)?.dataUrl ?? null;
const merker = () => idb.rows("state");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// ── Ausgangslage: ein randvolles Gerät ──────────────────────────────────────
//
// Gebaut wie ein echtes: Momente mit Foto, bis nichts mehr hineinpasst. Die
// Zahlen stammen aus der Messung — ein Foto kostet ~266.699 Zeichen.
const FOTO_ZEICHEN = 266_699;
const foto = (n) => "data:image/jpeg;base64," + String(n).padStart(4, "0") + "A".repeat(FOTO_ZEICHEN - 27);
const ANKER = Date.now() - 10 * 86_400_000;
const t = (tage) => new Date(ANKER + tage * 86_400_000).toISOString();

const momente = [];
for (let i = 0; i < 18; i++) {
  momente.push({
    id: `moment-${i}`,
    authorDeviceId: "MEIN-HANDY",
    authorName: "Ich",
    text: `Foto ${i}`,
    photo: foto(i),
    createdAt: t(i % 9),
    updatedAt: t(i % 9),
    recipients: [{ deviceId: "MIA", name: "Mia" }],
  });
}
store.set("aregoland_moments", JSON.stringify(momente));
// Und eine Leitungs-Outbox: ein Post an eine Gegenstelle, die offline ist. HIER
// sitzt laut 1381a der eigentliche Verbrauch — die Bytes liegen ein zweites Mal.
store.set("aregoland_moments_pending_room-mia", JSON.stringify([
  { kind: "post", momentId: "moment-0", moment: momente[0] },
  { kind: "react", momentId: "moment-1", msg: { _t: "moment_react" } },
]));
store.set("aregoland_identity", JSON.stringify({ deviceId: "MEIN-HANDY", displayName: "Ich" }));

const vorher = belegt();
ok(vorher > LIMIT * 0.9,
   `Vorbedingung: das Gerät ist randvoll (${vorher} von ${LIMIT} Zeichen) — sonst prüft der Umzug unten nichts`);
// Die Gegenprobe, ohne die „voll" nur ein Wort wäre: JETZT geht nichts mehr rein.
let neuerSchluesselGing = true;
try { localStorage.setItem("aregoland_probe", "x".repeat(200_000)); } catch { neuerSchluesselGing = false; }
ok(!neuerSchluesselGing,
   "Vorbedingung: ein neuer Schlüssel wird abgewiesen — genau die Lage, in der ein Mensch nichts mehr ablegen kann");

const {
  migrateInlineMomentMedia, sweepOrphanedMomentMedia, loadMoments, loadMomentPending, MOMENTS_KEY,
  removeMomentLocal, removeGroupMomentsLocal,
} = await import("../src/app/lib/moments.ts");

// ── 1) + 2) Der Umzug auf dem randvollen Gerät (S15) ────────────────────────
console.log("── 1) Umzug auf einem randvollen Gerät ──");
await migrateInlineMomentMedia();

const nachher = loadMoments();
ok(nachher.length === 18, "alle 18 Momente sind noch da — der Umzug verliert keinen Eintrag");
ok(nachher.every((m) => !m.photo && !m.video),
   "kein Moment trägt mehr Bytes im Schlüssel-Speicher");
ok(nachher.every((m) => !!m.mediaId && m.mediaKind === "photo"),
   "jeder trägt stattdessen seinen Verweis samt Art");
// Und zwar JEDER an SEINEM Moment: die Zuordnung ist die eigentliche Gefahr —
// eine Schleife, die Bytes und Eintrag verwechselt, hinterlässt 18 heile Momente
// mit fremden Bildern. Eine Prüfung auf blosse Länge oder Vorhandensein bemerkt
// das nie, darum wird hier Text gegen Bytes gehalten.
ok(nachher.every((m) => bytesVon(m.mediaId) === foto(Number(m.text.slice(5)))),
   "jeder Moment zeigt auf SEINE Bytes — byte-genau dieselben wie vorher");
ok(new Set(nachher.map((m) => m.mediaId)).size === 18,
   "… und jeder auf ein eigenes Medium (keine geteilte Kennung)");
ok(!store.get(MOMENTS_KEY).includes("base64,0007"),
   "im Schlüssel-Speicher steckt das Foto nirgends mehr");

// Die Outbox mit.
const wartend = loadMomentPending("room-mia");
ok(wartend.length === 2, "die Outbox behält beide Einträge");
const wartenderPost = wartend.find((x) => x.kind === "post");
ok(!wartenderPost.moment.photo && !!wartenderPost.moment.mediaId,
   "auch das wartende Paket trägt nur noch den Verweis (dort lag es ein zweites Mal)");
ok(bytesVon(wartenderPost.moment.mediaId).length === FOTO_ZEICHEN,
   "… und seine Bytes sind aus dem Medien-Speicher lesbar");

// ── 3) Der Platz ist WIRKLICH frei ──────────────────────────────────────────
console.log("── 2) Der frei gewordene Platz ──");
const danach = belegt();
ok(danach < vorher / 10,
   `der Schlüssel-Speicher ist von ${vorher} auf ${danach} Zeichen geschrumpft`);
// Der Beweis, auf den es ankommt: was vorher abgewiesen wurde, geht jetzt durch.
let gehtJetzt = true;
try { localStorage.setItem("aregoland_probe", "x".repeat(200_000)); } catch { gehtJetzt = false; }
ok(gehtJetzt,
   "was vorher abgewiesen wurde, passt jetzt hinein — ein Termin, ein Kontakt, eine Zustellung ans Kind");
localStorage.removeItem("aregoland_probe");

// Der Merker liegt im MEDIEN-Speicher, nicht im Schlüssel-Speicher. Sonst wäre er
// auf einem vollen Gerät der erste abgewiesene Schreibvorgang — und der volle
// Scan liefe bei JEDEM Start wieder, ausgerechnet dort.
ok(!!merker().get("media-migrated"), "die Marke steht — im Medien-Speicher");
ok(![...store.keys()].some((k) => k.includes("media-migrat")),
   "… und NICHT im Schlüssel-Speicher (dort wäre sie auf einem vollen Gerät abgewiesen worden)");

// Zweiter Lauf: nichts passiert.
const medienVorher = medien().size;
const schluesselVorher = store.get(MOMENTS_KEY);
await migrateInlineMomentMedia();
ok(medien().size === medienVorher && store.get(MOMENTS_KEY) === schluesselVorher,
   "ein zweiter Lauf tut nichts (idempotent)");

// ── 4) Ein halber Umzug setzt die Marke nicht ───────────────────────────────
console.log("── 3) Wenn der Medien-Speicher nicht annimmt ──");
idb.reset();
store.clear();
store.set("aregoland_moments", JSON.stringify([{
  id: "moment-neu", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "mit Bild",
  photo: foto(1), createdAt: t(1), updatedAt: t(1), recipients: [{ deviceId: "MIA", name: "Mia" }],
}]));
idbFaellt = true;
await migrateInlineMomentMedia();
const stecken = loadMoments()[0];
ok(stecken.photo === foto(1) && !stecken.mediaId,
   "nimmt der Medien-Speicher nicht an, BLEIBEN die Bytes am Moment — nie ein Verweis ins Leere");
idbFaellt = false;
ok(!merker().get("media-migrated"), "… und die Marke fällt nicht");
await migrateInlineMomentMedia();
ok(!loadMoments()[0].photo && !!loadMoments()[0].mediaId,
   "der nächste Lauf holt es nach — der Umzug ist nicht verloren, nur verschoben");
ok(!!merker().get("media-migrated"), "… und erst jetzt steht die Marke");

// ── 5) Aufräumen: nur was wirklich verwaist ist, und erst nach der Frist ────
console.log("── 4) Aufräumen ──");
idb.reset();
store.clear();
const GRACE = 30 * 24 * 60 * 60 * 1000;
const jetzt = Date.now();
// Drei Medien: eines hängt am Feed, eines an der wartenden Outbox, eines an nichts.
medien().set("mm-feed", { id: "mm-feed", kind: "photo", dataUrl: foto(1), storedAt: t(1) });
medien().set("mm-outbox", { id: "mm-outbox", kind: "photo", dataUrl: foto(2), storedAt: t(1) });
medien().set("mm-waise", { id: "mm-waise", kind: "photo", dataUrl: foto(3), storedAt: t(1) });
store.set("aregoland_moments", JSON.stringify([
  { id: "m-1", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "a", mediaId: "mm-feed", mediaKind: "photo", createdAt: t(1), updatedAt: t(1), recipients: [] },
]));
store.set("aregoland_moments_pending_room-mia", JSON.stringify([
  { kind: "post", momentId: "m-2", moment: { id: "m-2", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "b", mediaId: "mm-outbox", mediaKind: "photo", createdAt: t(1), updatedAt: t(1), recipients: [] } },
]));

await sweepOrphanedMomentMedia();
ok(medien().size === 3,
   "erster Lauf löscht NICHTS — ein Medium wird abgelegt, bevor sein Moment steht; wer sofort löscht, erwischt den gerade eintreffenden");
ok(!!merker().get("media-orphans")["mm-waise"], "… die Waise wird nur vorgemerkt");
ok(merker().get("media-orphans")["mm-feed"] === undefined
   && merker().get("media-orphans")["mm-outbox"] === undefined,
   "… was am Feed ODER an der Outbox hängt, wird gar nicht erst vorgemerkt");

// Die Frist ist um: jetzt fällt die Waise — und nur sie.
merker().set("media-swept-at", new Date(jetzt - 2 * 86_400_000).toISOString());
merker().set("media-orphans", { "mm-waise": jetzt - GRACE - 1000 });
await sweepOrphanedMomentMedia();
ok(!medien().has("mm-waise"), "nach der Schonfrist fällt die Waise");
ok(medien().has("mm-feed") && medien().has("mm-outbox"),
   "… und NUR sie — was noch referenziert wird, bleibt (auch aus der Outbox heraus)");

// Der Riegel gegen den Totalverlust: fehlt der Feed-Schlüssel ganz, ist
// „nichts gelesen" nicht von „nichts referenziert" zu unterscheiden.
merker().set("media-swept-at", new Date(jetzt - 2 * 86_400_000).toISOString());
merker().set("media-orphans", { "mm-feed": jetzt - GRACE - 1000, "mm-outbox": jetzt - GRACE - 1000 });
store.delete("aregoland_moments");
await sweepOrphanedMomentMedia();
ok(medien().has("mm-feed") && medien().has("mm-outbox"),
   "ohne Feed-Schlüssel wird GAR NICHT geräumt — sonst nähme ein Zurückholen, dessen Momente noch nicht geschrieben sind, alle Bilder mit");

// Und die Drossel: zweimal hintereinander läuft der Scan nicht.
store.set("aregoland_moments", JSON.stringify([]));
merker().set("media-swept-at", new Date(jetzt).toISOString());
merker().set("media-orphans", { "mm-feed": jetzt - GRACE - 1000 });
await sweepOrphanedMomentMedia();
ok(medien().has("mm-feed"), "innerhalb von 24 Stunden läuft der Scan nicht noch einmal");

// ── 5) The SHORT VIDEO moves the same way ───────────────────────────────────
//
// Moments know two media kinds, the chat knows one — so this is the half of the
// template there was nothing to carry over from. Until 1408t every case in this
// file ran with `foto()`, and the video branch of `storeMomentMedia`
// (`moment.video ? "video" : "photo"`) was covered by nothing in the whole tree.
// A fault there costs exactly what this file exists for: the video stays behind
// as 3 MB of base64 in key storage, the tile puts an `<img>` in front of a
// video, and the marker never falls — so the full scan runs at EVERY start, on
// the device that is already at the wall.
console.log("── 5) Das Kurzvideo ──");
idb.reset();
store.clear();

// Kept small on purpose: what is measured here is the BRANCH, not the size. A
// real 3 MB film would be over the limit four times over (feed plus three
// lines) — a state no real browser ever reaches, and the move would then fail
// on the precondition instead of on the video. What a large medium costs is
// measured by sections 1 to 3, with photos.
const VIDEO_ZEICHEN = 300_000;
const video = "data:video/mp4;base64," + "V".repeat(VIDEO_ZEICHEN - 22);
const filmMoment = {
  id: "m-film", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "Der Film",
  video, createdAt: t(1), updatedAt: t(1), recipients: [{ deviceId: "MIA", name: "Mia" }],
};
const ohneMedium = {
  id: "m-nackt", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "Nur Text",
  createdAt: t(2), updatedAt: t(2), recipients: [],
};
store.set("aregoland_moments", JSON.stringify([filmMoment, ohneMedium]));
// The same post waits in THREE lines — that is how it really lay before the move.
for (const raum of ["room-a", "room-b", "room-c"]) {
  store.set(`aregoland_moments_pending_${raum}`,
    JSON.stringify([{ kind: "post", momentId: "m-film", moment: filmMoment }]));
}
store.set("aregoland_identity", JSON.stringify({ deviceId: "MEIN-HANDY", displayName: "Ich" }));

await migrateInlineMomentMedia();

const umgezogen = loadMoments().find((m) => m.id === "m-film");
ok(!umgezogen.video && !!umgezogen.mediaId, "the video leaves the entry");
ok(umgezogen.mediaKind === "video",
   "… and is stored as a VIDEO, not a photo — otherwise the tile puts an <img> in front of a video");
ok(bytesVon(umgezogen.mediaId) === video, "… the bytes lie in the media store character for character");
ok(!store.get(MOMENTS_KEY).includes("video/mp4"),
   "… and NO longer in key storage — the whole point of the move");
ok(!!merker().get("media-migrated"),
   "the marker falls for a video too — otherwise the full scan runs again at every start");

const nackt = loadMoments().find((m) => m.id === "m-nackt");
ok(!nackt.mediaId && !nackt.mediaKind, "a moment without a medium is left untouched");

// ── 6) The move stores the bytes ONCE, not per line ─────────────────────────
//
// Measured in 1408u: without this guarantee every copy of the same moment — the
// feed plus each waiting line — got its own id through `externalizeMomentMedia`
// and therefore its own copy of the bytes. With one short video and six offline
// lines that was 7 rows and 21 million characters for a 3 MB video. Nothing was
// lost, but it happened on exactly the device the move exists for. The everyday
// path has long shared ONE id (the delivery door parks the storage form); the
// move now produces the same state.
const inLeitungen = ["room-a", "room-b", "room-c"]
  .map((raum) => loadMomentPending(raum).find((x) => x.kind === "post").moment);
ok(inLeitungen.every((m) => !m.video && !!m.mediaId),
   "in the lines too the post now carries only the id");
ok(inLeitungen.every((m) => m.mediaId === umgezogen.mediaId),
   "… and the SAME one as in the feed — not a copy of its own per line (1408u)");
ok(medien().size === 1,
   `… so exactly ONE row in the media store for four copies of the same moment (found: ${medien().size})`);

// ── 7) Removing clears BOTH sides (R6) ──────────────────────────────────────
//
// Since the bytes no longer sit IN the moment, that is two moves instead of one.
// Until 1408t only the COLD one of the four removal paths was covered
// (`moment-archive.smoke.mjs`): each of the three warm ones could lose its
// `dropMomentMedia` without a single run going red. The cost is bounded and
// quiet — the picture of a removed moment stays and goes on travelling into the
// user's own cloud until the orphan sweep takes it after 30 days. The third path
// (moderation, `markMomentRemoved`) sits in `moment-moderation.smoke.mjs`, where
// the mirror for the verdict already stands.
console.log("── 6) Entfernen nimmt die Bytes mit ──");

/** `dropMomentMedia` fires and does not wait — without this tick the test would
 *  measure the moment BEFORE the delete and be green for any breakage. */
const tick = () => new Promise((r) => setTimeout(r, 0));

const mitBild = (id, groupId) => ({
  id, authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: id,
  mediaId: `mm-${id}`, mediaKind: "photo",
  createdAt: t(1), updatedAt: t(1), groupId, recipients: [],
});
const lege = (momente) => {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "MEIN-HANDY", displayName: "Ich" }));
  store.set("aregoland_moments", JSON.stringify(momente));
  idb.reset();
  for (const m of momente) {
    medien().set(m.mediaId, { id: m.mediaId, kind: "photo", dataUrl: foto(1), storedAt: t(1) });
  }
};

lege([mitBild("m-weg", "group-1")]);
ok(removeMomentLocal("m-weg") === true, "withdrawal: the moment falls");
await tick();
ok(!medien().has("mm-m-weg"), "… and its picture falls with it (removeMomentLocal)");

lege([mitBild("m-g1", "group-1"), mitBild("m-g2", "group-1"), mitBild("m-bleibt", "group-2")]);
ok(removeGroupMomentsLocal("group-1") === 2, "leaving a group: both moments of the group fall");
await tick();
ok(!medien().has("mm-m-g1") && !medien().has("mm-m-g2"),
   "… and both pictures fall with them (removeGroupMomentsLocal)");
ok(medien().has("mm-m-bleibt"),
   "… the picture of ANOTHER group stays — cleared away, not cleared out");

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
