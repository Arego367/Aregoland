// Smoke fuer „Momente aufbewahren" (1490bq, Karte 11.8 / 0.1.105, Q209/Q210/Q217).
//
// Die Aufraeum-Regel nimmt Originale von DIESEM Geraet — darum steht hier jede
// Zusage, die sie davor bewahrt, etwas zu verlieren:
//   1) Wer faellig ist (pur): Alter, Platz (aelteste zuerst, bis die Luecke
//      gedeckt ist), Beides, und die Ausnahme je Gruppe.
//   2) Der faire Deckel: eine laute Gruppe draengt keine stille aus dem warmen
//      Feed; der Ueberlauf liegt kalt, nichts ist weg.
//   3) Ohne eigene Wolke tut die Regel nichts und es gibt keine Ansage; mit
//      „Alles behalten" ebenso.
//   4) Angesagt wird nur, was NACHWEISLICH in der eigenen Wolke liegt (851), und
//      nichts, was noch in einer Warteschlange steht.
//   5) Vor dem Tag passiert nichts; am Tag geht das Original, die kleine
//      Fassung bleibt, der Eintrag zieht kalt um.
//   6) Die Sicherung ueberschreibt das Original in der Wolke NIE mit der kleinen
//      Fassung — auch nicht, wenn ihr Merker verloren ist; „Original laden" holt
//      es zurueck, und ein Zurueckholen ohne Zwang laesst das Geraet klein.
//   7) „Diesmal nicht" beendet die Runde ohne Folgen; „Behalten" nimmt ein Jahr
//      heraus; ohne kleine Fassung bleibt das Original.
//
// Laeuft als:  npx tsx tests/moment-keep.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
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
// Gezaehlt wird das Signal „Regel gespeichert“: erst danach sind ihre Flaggen geleert.
let keepChanged = 0;
globalThis.dispatchEvent = (ev) => { if (ev?.type === "aregoland-moment-keep-changed") keepChanged++; return true; };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB({ fail: () => false });
globalThis.indexedDB = idb.indexedDB;

// Erst der Manager, dann die Momente (Lade-Reihenfolge des grossen Kreises).
// Card 11: the moments' records of this device run in the core's cards module (4000a).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
await import("../src/app/lib/p2p-manager.ts");
const {
  addOwnMoment, addMomentPending, loadMoments, drainMomentOverflow, fairWarmMomentIds,
  readMomentMediaUrl, isMomentOriginalInCloud, momentSmallId,
} = await import("../src/app/lib/moments.ts");
const { readAllArchivedMoments, kreisBinarySource } = await import("../src/app/lib/moment-archive.ts");
const { putMomentMedia, getMomentMedia } = await import("../src/app/lib/moment-media.ts");
const keep = await import("../src/app/lib/moment-keep.ts");
const engine = await import("../src/app/lib/cloud-backup-engine.ts");
const { BINARY_STATE_KEY } = await import("../src/app/lib/cloud-backup-state.ts");

// Speichert die Regel und wartet auf ihr Signal statt auf die Uhr.
async function saveRule(r) {
  const vorher = keepChanged;
  keep.saveMomentKeepRule(r);
  const bis = Date.now() + 20000;
  while (keepChanged === vorher && Date.now() < bis) await new Promise((res) => setTimeout(res, 5));
  if (keepChanged === vorher) throw new Error("Regel gespeichert, aber kein Signal");
}

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? "OK " : "X  "}${label}`); if (!cond) failed = true; };
const expect = (label, actual, want) => {
  const a = JSON.stringify(actual), e = JSON.stringify(want);
  if (a === e) console.log(`OK ${label}`);
  else { console.error(`X  ${label}\n   erwartet: ${e}\n   bekommen: ${a}`); failed = true; }
};

const DAY = 24 * 60 * 60 * 1000;
const GB = 1024 * 1024 * 1024;
const NOW = Date.parse("2026-10-18T10:00:00Z");
const rule = (over = {}) => ({ ...keep.DEFAULT_MOMENT_KEEP_RULE, groups: {}, ...over });

// ── 1) Wer faellig ist ──────────────────────────────────────────────────────
console.log("── 1) Wer faellig ist ──");
{
  const c = (id, daysOld, groupId, bytes = 1_000_000) =>
    ({ mediaId: id, createdAt: new Date(NOW - daysOld * DAY).toISOString(), groupId, bytes });
  const list = [c("alt", 800, "g1"), c("mittel", 200, "g1"), c("neu", 10, "g1"), c("still", 900, "g2"), c("nie", 3000, "g3")];
  const nie = { g3: "never" };
  expect("„Alles behalten“ macht nichts faellig", keep.dueMomentMedia(list, rule({ groups: nie }), NOW, 0), []);
  expect("Nach Alter (1 Jahr): nur die aelteren, „Nie auslagern“ nie",
    keep.dueMomentMedia(list, rule({ mode: "age", age: "1y", groups: nie }), NOW, null).sort(), ["alt", "still"]);
  expect("eine Gruppe mit eigenem Alter folgt nur ihm, auch unter „Alles behalten“",
    keep.dueMomentMedia(list, rule({ groups: { g1: "3m" } }), NOW, null).sort(), ["alt", "mittel"]);
  expect("Platz: genug frei → nichts", keep.dueMomentMedia(list, rule({ mode: "space", freeGb: 1, groups: nie }), NOW, 2 * GB), []);
  expect("Platz: aelteste zuerst, bis die Luecke gedeckt ist",
    keep.dueMomentMedia(list, rule({ mode: "space", freeGb: 1, groups: nie }), NOW, GB - 1_500_000), ["still", "alt"]);
  expect("Beides: was zuerst eintritt",
    keep.dueMomentMedia(list, rule({ mode: "both", age: "1y", freeGb: 1, groups: nie }), NOW, GB - 2_500_000).sort(), ["alt", "mittel", "still"]);
  expect("ein unlesbares Datum ist nie faellig",
    keep.dueMomentMedia([{ mediaId: "x", createdAt: "kaputt", bytes: 1 }], rule({ mode: "age", age: "3m" }), NOW, null), []);
  ok("„Alles behalten“ ohne Ausnahme greift nicht", !keep.momentKeepRuleActs(rule()));
  ok("eine Gruppe mit eigenem Alter greift", keep.momentKeepRuleActs(rule({ groups: { g1: "1y" } })));
}

// ── 2) Der faire Deckel ─────────────────────────────────────────────────────
console.log("── 2) Eine laute Gruppe draengt keine stille hinaus ──");
{
  const m = (id, groupId, i) => ({ id, groupId, createdAt: new Date(NOW + i * 60_000).toISOString() });
  const laut = Array.from({ length: 250 }, (_, i) => m(`l${i}`, "laut", i));
  const leise = Array.from({ length: 10 }, (_, i) => m(`s${i}`, "leise", i - 100_000));
  const keepIds = fairWarmMomentIds([...laut, ...leise], 200);
  expect("200 bleiben warm", keepIds.size, 200);
  ok("die stille Gruppe behaelt alle zehn, obwohl sie die aeltesten sind", leise.every((x) => keepIds.has(x.id)));
  ok("die laute behaelt ihre NEUESTEN", keepIds.has("l249") && !keepIds.has("l0"));
  const drei = fairWarmMomentIds([m("a1", "a", 1), m("a2", "a", 2), m("a3", "a", 3), m("b1", "b", 4), m("b2", "b", 5), m("b3", "b", 6), m("c1", "c", 7)], 4);
  expect("der Rest der Teilung geht an die neuesten", [...drei].sort(), ["a3", "b2", "b3", "c1"]);

  store.clear(); idb.reset();
  const feed = [...laut.map((x) => ({ ...x, authorDeviceId: "p", authorName: "P", text: "", updatedAt: x.createdAt, recipients: [] })),
    ...leise.map((x) => ({ ...x, authorDeviceId: "p", authorName: "P", text: "", updatedAt: x.createdAt, recipients: [] }))]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  localStorage.setItem("aregoland_moments", JSON.stringify(feed));
  await drainMomentOverflow();
  const warm = loadMoments();
  const kalt = await readAllArchivedMoments();
  expect("warm: 200, kalt: der Rest", [warm.length, kalt.length], [200, 60]);
  ok("kalt liegt nur die laute Gruppe", kalt.every((x) => x.groupId === "laut"));
  ok("die stille ist ganz warm", leise.every((x) => warm.some((w) => w.id === x.id)));
}

// ── Aufbau fuer 3–7: ein eigenes Geraet mit Wolke ───────────────────────────
const cloud = new Map();
const backupDeps = {
  store: {
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => { localStorage.setItem(k, v); return true; },
    keys: () => [...store.keys()],
  },
  now: () => NOW,
  context: () => ({ deviceId: "PC-1", alId: "al-x", signingKey: {} }),
  ready: () => true,
  encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
  decrypt: async (blob) => await blob.arrayBuffer(),
  upload: async (key, blob) => { cloud.set(key, { bytes: await blob.arrayBuffer(), lm: "2026-10-18T10:00:01Z" }); },
  download: async (key) => {
    if (!cloud.has(key)) throw new Error("not_found");
    return new Blob([new Uint8Array(cloud.get(key).bytes)]);
  },
  list: async (prefix) => [...cloud.entries()]
    .filter(([k]) => k.startsWith(prefix))
    .map(([k, v]) => ({ storageKey: k, lastModified: v.lm, sizeBytes: v.bytes.byteLength })),
  remove: async (key) => { cloud.delete(key); },
  discover: async () => [],
};
let clock = NOW;
let cloudOn = true;
const keepDeps = {
  cloudReady: async () => cloudOn,
  ownIdsInCloud: () => engine.listOwnBinaryItemIdsInCloud("kreis", backupDeps),
  freeBytes: async () => 50 * GB,
  now: () => clock,
};
engine.__clearBackupBinarySources();
engine.registerBackupBinarySource("kreis", kreisBinarySource());
const backup = () => engine.runCloudBackup(backupDeps, { respectScope: false });

const ORIGINAL = "data:image/jpeg;base64,T1JJR0lOQUwtT1JJR0lOQUwtT1JJR0lOQUw=";
const SMALL = "data:image/jpeg;base64,S0xFSU4=";

/** Ein eigener Post von `jahr`, mit kleiner Fassung im eigenen Satz. */
async function post(text, jahr, { small = true, groupId } = {}) {
  const r = await addOwnMoment({
    authorDeviceId: "me-1", authorName: "Ich", text, photo: ORIGINAL,
    recipients: [{ deviceId: "peer-a", name: "Mama" }], ...(groupId ? { groupId } : {}),
  });
  if (!("done" in r)) throw new Error(`addOwnMoment abgewiesen: ${r.blocked}`);
  const at = `${jahr}-06-01T12:00:00.000Z`;
  const feed = JSON.parse(localStorage.getItem("aregoland_moments"));
  localStorage.setItem("aregoland_moments", JSON.stringify(feed.map((m) => (m.id === r.done.id ? { ...m, createdAt: at } : m))));
  if (small) await putMomentMedia({ id: momentSmallId(r.done.mediaId), kind: "photo", dataUrl: SMALL, storedAt: new Date(NOW).toISOString() });
  return { ...r.done, createdAt: at };
}
const fresh = () => {
  store.clear(); idb.reset(); cloud.clear(); clock = NOW; cloudOn = true;
  store.set("aregoland_identity", JSON.stringify({ deviceId: "me-1", displayName: "Ich" }));
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: "peer-a", name: "Mama" }]));
};

// ── 3) Ohne Wolke / „Alles behalten" ────────────────────────────────────────
console.log("── 3) Ohne eigene Wolke tut die Regel nichts ──");
{
  fresh();
  await post("alt", 2020);
  await backup();
  expect("„Alles behalten“: keine Runde", await keep.planMomentKeepRound(keepDeps), null);
  await saveRule(rule({ mode: "age", age: "1y" }));
  cloudOn = false;
  expect("ohne Wolke: keine Runde", await keep.planMomentKeepRound(keepDeps), null);
  expect("ohne Wolke: keine Ansage", await keep.readMomentKeepNotice(keepDeps), null);
  cloudOn = true;
  ok("die Regel bleibt eingestellt", keep.loadMomentKeepRule().mode === "age");
}

// ── 4) Angesagt wird nur Belegtes ───────────────────────────────────────────
console.log("── 4) Nur was nachweislich in der eigenen Wolke liegt ──");
let alt, wartet, unbelegt;
{
  fresh();
  await saveRule(rule({ mode: "age", age: "1y" }));
  alt = await post("alt", 2020);
  wartet = await post("wartet noch", 2019);
  // Die Leitung zu Mama ist zu: der Post wartet in ihrer Warteschlange.
  ok("Ausgangslage: der Post wartet", addMomentPending("me-1:room-mama", { kind: "post", momentId: wartet.id, moment: wartet }));
  await backup();
  unbelegt = await post("nach der Sicherung", 2018); // nicht in der Wolke
  const notice = await keep.planMomentKeepRound(keepDeps);
  expect("eine Runde mit genau dem belegten Original, das nicht mehr wartet", notice?.years, [{ year: 2020, count: 1 }]);
  expect("der Tag liegt sechs Tage voraus", notice?.day, "2026-10-24");
  expect("dieselbe Ansage liest die Fensterkarte", (await keep.readMomentKeepNotice(keepDeps))?.day, "2026-10-24");
}

// ── 5) Vor dem Tag nichts, am Tag das Original ──────────────────────────────
console.log("── 5) Am angesagten Tag ──");
{
  expect("vor dem Tag: nichts", await keep.runMomentKeepRound({}, keepDeps), 0);
  expect("… das Original liegt noch", (await getMomentMedia(alt.mediaId))?.dataUrl, ORIGINAL);
  const storedAt = (await getMomentMedia(alt.mediaId))?.storedAt;
  clock = Date.parse("2026-10-24T08:00:00");
  expect("am Tag: ein Original geht", await keep.runMomentKeepRound({}, keepDeps), 1);
  const rec = await getMomentMedia(alt.mediaId);
  expect("der Satz ist leer, sagt, wo das Original ist, und behaelt seinen Stempel", [rec?.dataUrl, rec?.inCloud, rec?.storedAt], ["", true, storedAt]);
  expect("die kleine Fassung bleibt", (await getMomentMedia(momentSmallId(alt.mediaId)))?.dataUrl, SMALL);
  expect("angezeigt wird die kleine Fassung", (await readMomentMediaUrl(alt.mediaId)).value, SMALL);
  ok("„Original laden“ weiss, dass es in der Wolke liegt", await isMomentOriginalInCloud(alt.mediaId));
  ok("der Eintrag ist kalt", (await readAllArchivedMoments()).some((m) => m.id === alt.id) && !loadMoments().some((m) => m.id === alt.id));
  expect("der wartende Moment behaelt sein Original", (await getMomentMedia(wartet.mediaId))?.dataUrl, ORIGINAL);
  expect("der unbelegte ebenso", (await getMomentMedia(unbelegt.mediaId))?.dataUrl, ORIGINAL);
  expect("die Runde ist vorbei, keine Ansage mehr", await keep.readMomentKeepNotice(keepDeps), null);
}

// ── 6) Die Wolke behaelt das Original ───────────────────────────────────────
console.log("── 6) Die Sicherung ueberschreibt das Original nie ──");
{
  const originalInCloud = async () => {
    const blob = await engine.fetchBinaryItemFromCloud("kreis", alt.mediaId, backupDeps);
    return blob ? await blob.text() : null;
  };
  expect("vorher: das Original liegt in der Wolke", await originalInCloud(), ORIGINAL);
  await backup();
  expect("nach einem Lauf: unveraendert", await originalInCloud(), ORIGINAL);
  // Der Merker der Sicherung ist weg (neue Geraete-Kennung, eingespielter Alt-Stand):
  // der Motor will alles neu hochladen — und bekommt fuer das Original keine Bytes.
  store.delete(BINARY_STATE_KEY);
  const lauf = await backup();
  ok("der Lauf lief ohne Fehler", lauf.failed.length === 0);
  expect("auch ohne Merker: das Original in der Wolke bleibt das Original", await originalInCloud(), ORIGINAL);
  ok("keine leere Huelle und keine kleine Fassung unter seinem Namen",
    [...cloud.entries()].filter(([k]) => k.includes(alt.mediaId) && !k.includes(".s")).every(([, v]) => v.bytes.byteLength >= ORIGINAL.length));
  await engine.runCloudRestore(backupDeps, { respectScope: false, force: false });
  expect("ein Zurueckholen ohne Zwang laesst das Geraet klein", (await getMomentMedia(alt.mediaId))?.inCloud, true);
}

// ── 7) Diesmal nicht / Behalten / ohne kleine Fassung ───────────────────────
console.log("── 7) Diesmal nicht, Behalten, keine kleine Fassung ──");
{
  fresh();
  await saveRule(rule({ mode: "age", age: "1y" }));
  const a = await post("a", 2020);
  const b = await post("b", 2021);
  const ohne = await post("ohne klein", 2019, { small: false });
  await backup();
  expect("drei Jahre angesagt", (await keep.planMomentKeepRound(keepDeps))?.years.map((y) => y.year), [2021, 2020, 2019]);
  await keep.stopMomentKeepRound(keepDeps);
  expect("„Diesmal nicht“: keine Ansage mehr", await keep.readMomentKeepNotice(keepDeps), null);
  clock = NOW + 7 * DAY;
  expect("… und keine Runde am Tag", await keep.runMomentKeepRound({}, keepDeps), 0);
  expect("… das Original liegt noch", (await getMomentMedia(a.mediaId))?.dataUrl, ORIGINAL);
  expect("vor Ablauf der Pause keine neue Ansage", await keep.planMomentKeepRound(keepDeps), null);
  clock = NOW + 31 * DAY;
  ok("nach der Pause die naechste Ansage", !!(await keep.planMomentKeepRound(keepDeps)));
  await keep.keepMomentKeepYear(2021, keepDeps);
  expect("„Behalten“ nimmt 2021 heraus", (await keep.readMomentKeepNotice(keepDeps))?.years.map((y) => y.year), [2020, 2019]);
  expect("„Jetzt schon“ wartet nicht auf den Tag — und nur 2020 geht", await keep.runMomentKeepRound({ now: true }, keepDeps), 1);
  expect("2021 behalten", (await getMomentMedia(b.mediaId))?.dataUrl, ORIGINAL);
  expect("ohne kleine Fassung bleibt das Original (jeder Moment bleibt sichtbar)", (await getMomentMedia(ohne.mediaId))?.dataUrl, ORIGINAL);
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE TESTS GRUEN");
process.exit(failed ? 1 : 0);
