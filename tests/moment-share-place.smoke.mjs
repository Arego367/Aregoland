// Smoke fuer Datum und Ort aus dem Foto, „Ort mitschicken", Album und Stichwoerter beim Teilen (1490bu).
//
// Abgesichert:
//   1) Aufnahme-Zeit und GPS werden aus dem EXIF gelesen — JPEG (APP1), WebP
//      (EXIF-Chunk), PNG (eXIf); Sued/West werden negativ; ohne EXIF, mit 0/0
//      oder kaputtem Block gibt es einfach nichts, und nichts wirft.
//   2) Der Ort geht nur mit „Ort mitschicken" auf die Leitung: `addOwnMoment`
//      traegt ihn nur, wenn er gegeben wird, und nur auf 3 Stellen (≈ 100 m,
//      3444); ankommend nimmt die Tuer nur zwei Zahlen im Bereich an.
//   5) Ein Kind-Konto schickt nie einen Ort (3444): `addOwnMoment` laesst ihn
//      weg, auch wenn er gegeben wird, und eine frueher gespeicherte Vorgabe
//      „Ort mitschicken" gilt nicht.
//   4) Stichwoerter reisen nur mit „Stichwörter mitgeben" und werden nur mit
//      „Von anderen annehmen" angenommen (1490bv), in ihrer einen Form.
//   3) Was das Teilen-Blatt waehlt — Zeit, Ort, Album, Stichwoerter — liegt in
//      EINEM Schreibvorgang bei „Nur bei dir".
//
// Laeuft als:  npx tsx tests/moment-share-place.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB({ fail: () => false }).indexedDB;

// Card 11: the moments' records of this device run in the core's cards module (4000a).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const cap = await import("../src/app/lib/photo-capture-info.ts");
const { addOwnMoment, applyReceivedMoment, loadMoments } = await import("../src/app/lib/moments.ts");
const L = await import("../src/app/lib/moment-labels.ts");

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? "OK " : "X  "}${label}`); if (!cond) failed = true; };
const expect = (label, actual, want) => {
  const a = JSON.stringify(actual), e = JSON.stringify(want);
  if (a === e) console.log(`OK ${label}`);
  else { console.error(`X  ${label}\n   erwartet: ${e}\n   bekommen: ${a}`); failed = true; }
};

// ── Ein TIFF-Block wie aus einer Kamera (big-endian) ────────────────────────
function tiff({ date = "2019:10:18 14:32:05", lat = [50, 49, 38.4], latRef = "N", lon = [6, 54, 0.6], lonRef = "E", gps = true } = {}) {
  const b = [];
  const u16 = (v) => b.push((v >> 8) & 0xff, v & 0xff);
  const u32 = (v) => b.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  const at = (i, v) => { b[i] = (v >>> 24) & 0xff; b[i + 1] = (v >> 16) & 0xff; b[i + 2] = (v >> 8) & 0xff; b[i + 3] = v & 0xff; };
  b.push(0x4d, 0x4d); u16(42); u32(8);
  // IFD0 at 8: ExifIFD pointer and (maybe) GPS pointer
  const n0 = gps ? 2 : 1;
  u16(n0);
  u16(0x8769); u16(4); u32(1); const exifPtrAt = b.length; u32(0);
  let gpsPtrAt = -1;
  if (gps) { u16(0x8825); u16(4); u32(1); gpsPtrAt = b.length; u32(0); }
  u32(0);
  // Exif IFD
  at(exifPtrAt, b.length);
  u16(1); u16(0x9003); u16(2); u32(20); const dateAt = b.length; u32(0); u32(0);
  at(dateAt, b.length); for (const ch of date) b.push(ch.charCodeAt(0)); b.push(0);
  if (gps) {
    at(gpsPtrAt, b.length);
    u16(4);
    u16(1); u16(2); u32(2); b.push(latRef.charCodeAt(0), 0, 0, 0);
    u16(2); u16(5); u32(3); const latAt = b.length; u32(0);
    u16(3); u16(2); u32(2); b.push(lonRef.charCodeAt(0), 0, 0, 0);
    u16(4); u16(5); u32(3); const lonAt = b.length; u32(0);
    u32(0);
    const rat = (v) => { u32(Math.round(v * 100)); u32(100); };
    at(latAt, b.length); lat.forEach(rat);
    at(lonAt, b.length); lon.forEach(rat);
  }
  return new Uint8Array(b);
}
const exifHead = [0x45, 0x78, 0x69, 0x66, 0, 0];
function jpeg(t) {
  const payload = [...exifHead, ...t];
  const len = payload.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...payload, 0xff, 0xd9]);
}
function webp(t) {
  const chunk = [0x45, 0x58, 0x49, 0x46, t.length & 0xff, (t.length >> 8) & 0xff, 0, 0, ...t, ...(t.length % 2 ? [0] : [])];
  const size = 4 + chunk.length;
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 0xff, (size >> 8) & 0xff, 0, 0, 0x57, 0x45, 0x42, 0x50, ...chunk]);
}
function png(t) {
  const len = t.length;
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, 0x65, 0x58, 0x49, 0x66, ...t, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
}

console.log("── 1) Aus dem Foto gelesen ──");
{
  const want = { takenAt: "2019-10-18T14:32:05", place: { lat: 50.82733, lon: 6.90017 } };
  expect("JPEG", await cap.readPhotoCaptureInfo(new Blob([jpeg(tiff())])), want);
  expect("WebP", await cap.readPhotoCaptureInfo(new Blob([webp(tiff())])), want);
  expect("PNG", await cap.readPhotoCaptureInfo(new Blob([png(tiff())])), want);
  expect("Sued und West sind negativ", (await cap.readPhotoCaptureInfo(new Blob([jpeg(tiff({ latRef: "S", lonRef: "W" }))]))).place, { lat: -50.82733, lon: -6.90017 });
  expect("ohne GPS nur die Zeit", await cap.readPhotoCaptureInfo(new Blob([jpeg(tiff({ gps: false }))])), { takenAt: "2019-10-18T14:32:05" });
  expect("0/0 ist kein Ort", (await cap.readPhotoCaptureInfo(new Blob([jpeg(tiff({ lat: [0, 0, 0], lon: [0, 0, 0] }))]))).place, undefined);
  expect("ein leeres Datum ist keins", (await cap.readPhotoCaptureInfo(new Blob([jpeg(tiff({ date: "0000:00:00 00:00:00" }))]))).takenAt, undefined);
  expect("ohne EXIF: nichts", await cap.readPhotoCaptureInfo(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0])])), {});
  const broken = jpeg(tiff()).slice(0, 40);
  ok("ein abgeschnittener Block wirft nicht", typeof (await cap.readPhotoCaptureInfo(new Blob([broken]))) === "object");
  expect("so steht der Ort da", cap.formatPlace({ lat: 50.82733, lon: -6.9 }, "de", { n: "N", s: "S", e: "O", w: "W" }), "50,82733° N · 6,900° W");
  expect("so steht ein mitgeschickter Ort da", cap.formatPlace(cap.sendablePlace({ lat: 50.82733, lon: 6.90017 }), "de", { n: "N", s: "S", e: "O", w: "W" }), "50,827° N · 6,900° O");
}

console.log("── 2) Der Ort auf der Leitung ──");
{
  store.set("aregoland_identity", JSON.stringify({ deviceId: "me-1", displayName: "Ich" }));
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: "peer-a", name: "Mama" }]));
  const ohne = await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "ohne Ort", recipients: [{ deviceId: "peer-a", name: "Mama" }] });
  ok("ohne „Ort mitschicken“ traegt der Moment keinen Ort", "done" in ohne && ohne.done.place === undefined);
  const mit = await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "mit Ort", recipients: [{ deviceId: "peer-a", name: "Mama" }], place: { lat: 50.827331, lon: 6.900169 } });
  expect("mit „Ort mitschicken“ der Ort, auf 3 Stellen (≈ 100 m)", "done" in mit && mit.done.place, { lat: 50.827, lon: 6.9 });
  const at = new Date().toISOString();
  const base = { authorDeviceId: "peer-a", authorName: "Mama", text: "", createdAt: at, updatedAt: at, recipients: [{ deviceId: "me-1", name: "Ich" }] };
  await applyReceivedMoment({ ...base, id: "rx-ok", place: { lat: 48.1, lon: 11.5 } }, "peer-a");
  await applyReceivedMoment({ ...base, id: "rx-bad", place: { lat: 123, lon: "x" } }, "peer-a");
  await applyReceivedMoment({ ...base, id: "rx-extra", place: { lat: 1, lon: 2, note: "mehr" } }, "peer-a");
  const byId = new Map(loadMoments().map((m) => [m.id, m]));
  expect("ankommend: zwei Zahlen im Bereich", byId.get("rx-ok")?.place, { lat: 48.1, lon: 11.5 });
  expect("ausserhalb des Bereichs faellt er weg", byId.get("rx-bad")?.place, undefined);
  expect("nur die beiden Zahlen bleiben", byId.get("rx-extra")?.place, { lat: 1, lon: 2 });
}

console.log("── 3) Was das Blatt waehlt, liegt bei „Nur bei dir“ ──");
{
  ok("in einem Schritt", L.setNewMomentLabels("m-neu", { takenAt: "2019-10-18T14:32:05", place: { lat: 50.8, lon: 6.9 }, album: "Harz", tags: ["Wandern", "wandern "] }));
  const l = L.momentLabels("m-neu");
  expect("Zeit und Ort", [l.takenAt, l.place], ["2019-10-18T14:32:05", { lat: 50.8, lon: 6.9 }]);
  expect("das Album", L.momentAlbum("m-neu")?.name, "Harz");
  expect("die Stichwoerter, einmal", L.momentPlainTags("m-neu"), ["Wandern"]);
  ok("Zeit und Ort halten den Eintrag, auch ohne Stichwort", L.removeMomentTag("m-neu", "Wandern") && L.removeMomentTag("m-neu", "Harz") && !!L.momentLabels("m-neu").place);
}

console.log("── 4) Stichwoerter mitgeben und annehmen (1490bv) ──");
{
  const mit = await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "mit Stichwort", recipients: [{ deviceId: "peer-a", name: "Mama" }], tags: ["Harz", " Wandern ", "wandern"] });
  expect("mit „Stichwörter mitgeben“ reisen sie, einmal und sauber", "done" in mit && mit.done.tags, ["Harz", "Wandern"]);
  const ohne = await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "ohne", recipients: [{ deviceId: "peer-a", name: "Mama" }] });
  ok("ohne bleibt der Moment ohne", "done" in ohne && ohne.done.tags === undefined);
  const at2 = new Date().toISOString();
  const base2 = { authorDeviceId: "peer-a", authorName: "Mama", text: "", createdAt: at2, updatedAt: at2, recipients: [{ deviceId: "me-1", name: "Ich" }] };
  await applyReceivedMoment({ ...base2, id: "tx-off", tags: ["Ausflug"] }, "peer-a");
  ok("„Von anderen annehmen“ aus: an der Tuer verworfen", loadMoments().find((m) => m.id === "tx-off")?.tags === undefined);
  store.set("aregoland_moments_tags_take", "1");
  const many = Array.from({ length: 30 }, (_, i) => `W${i}`);
  await applyReceivedMoment({ ...base2, id: "tx-on", tags: ["Ausflug", 7, "  ", "ausflug", "x".repeat(80), ...many] }, "peer-a");
  const got = loadMoments().find((m) => m.id === "tx-on")?.tags ?? [];
  expect("an: angenommen, nur Woerter, einmal", got.slice(0, 2), ["Ausflug", "x".repeat(60)]);
  expect("hoechstens 20", got.length, 20);
  store.delete("aregoland_moments_tags_take");
}

console.log("── 5) Ein Kind-Konto schickt keinen Ort (3444) ──");
{
  const { loadSendPlaceDefault, saveSendPlaceDefault } = await import("../src/app/lib/moment-media-receive.ts");
  saveSendPlaceDefault(true);
  ok("Erwachsen: die Vorgabe gilt", loadSendPlaceDefault() === true);
  store.set("aregoland_identity", JSON.stringify({ deviceId: "me-1", displayName: "Ich", is_child: true }));
  ok("Kind: eine frueher gespeicherte Vorgabe gilt nicht", loadSendPlaceDefault() === false);
  const kind = await addOwnMoment({ authorDeviceId: "me-1", authorName: "Ich", text: "Kind mit Ort", recipients: [{ deviceId: "peer-a", name: "Mama" }], place: { lat: 50.827331, lon: 6.900169 } });
  ok("Kind: der Moment traegt keinen Ort, auch wenn er gegeben wird", "done" in kind && kind.done.place === undefined);
  ok("Kind: auch im Feed steht keiner", loadMoments().find((m) => "done" in kind && m.id === kind.done.id)?.place === undefined);
  store.set("aregoland_identity", JSON.stringify({ deviceId: "me-1", displayName: "Ich" }));
  saveSendPlaceDefault(false);
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE TESTS GRUEN");
process.exit(failed ? 1 : 0);
