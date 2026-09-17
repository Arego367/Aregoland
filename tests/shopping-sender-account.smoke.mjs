// Einkaufsliste vom Zweitgerät — das Absender-Tor rechnet KONTO-weit (1873).
//
// Anna hat zwei Geräte (A1 Handy, A2 Tablet). Ben hat Anna von ihrem Handy in
// den Haushalt aufgenommen, sein Roster kennt also nur A1. Schreibt Anna vom
// Tablet, trägt das Paket A2 nicht — `ensureSelfMember` läuft nur beim
// Aufnehmen. Das Tor `isShoppingSenderMember` verglich geräte-exakt und warf
// das Paket still weg.
//
// Sichert ab, gegen die echten Funktionen (echt beglaubigte Konten, echtes
// Paket aus `buildShoppingPayload`, echtes Tor):
//   • A2 → Bens Tor: durch (der gemeldete Fall)
//   • A1 → Bens Tor: weiter durch
//   • Fremder → draußen
//   • Fremder nur im mitgereisten Roster, ohne mich → draußen; mit mir →
//     genau wie vorher (das Bootstrap-Bein bleibt geräte-exakt)
//   • Zweitgerät eines FREMDEN beglaubigten Kontos → draußen
//   • Bens Zweitgerät als Empfänger: durch
//
// Gegenprobe vor dem Eintragen: kontoweite Zeile in `isShoppingSenderMember`
// wieder geräte-exakt → die A2-Prüfungen rot.
//
// Läuft als:  npx tsx tests/shopping-sender-account.smoke.mjs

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

const { buildShoppingPayload, isShoppingSenderMember, applyReceivedShoppingList, addShoppingMember, loadShoppingMembers } =
  await import("../src/app/lib/shopping-list.ts");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");
const { attestedAccount } = await import("./harness/attested-roster.mjs");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

const anna = await attestedAccount();
const ben = await attestedAccount();
const fremd = await attestedAccount();
const A1 = anna.main.deviceId, A2 = anna.second.deviceId;
const B1 = ben.main.deviceId, B2 = ben.second.deviceId;
const F1 = fremd.main.deviceId, F2 = fremd.second.deviceId;
const at = "2026-01-01T00:00:00.000Z";
const asDevice = (id) => localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: id, displayName: id }));

// ── Annas Tablet baut das Paket ──────────────────────────────────────────────
// Der Haushalt kam per Geräte-Sync vom Handy: A1 und Ben, das Tablet selbst nicht.
store.clear();
asDevice(A2);
applyReceivedShoppingList({
  members: [
    { deviceId: A1, name: "Anna", updatedAt: at },
    { deviceId: B1, name: "Ben", updatedAt: at },
  ],
  items: [{ id: "m:klopapier", key: "klopapier", name: "Klopapier", origin: "manual", boughtBy: [], updatedAt: at }],
});
const paket = buildShoppingPayload();
ok(paket.members.length === 2 && !paket.members.some((m) => m.deviceId === A2),
  "Vorbedingung: das Tablet-Paket trägt A1 und Ben, das Tablet selbst nicht");

// ── Bens Welt ────────────────────────────────────────────────────────────────
function bensWelt(me) {
  store.clear();
  asDevice(me);
}
async function kenntKonten() {
  ok(await handleIncomingDeviceRoster(A1, anna.msg), "Vorbedingung: Annas beglaubigte Geräte-Liste kommt an");
  ok(getAttestedContactDevices(A1).length === 2, "Vorbedingung: BEIDE Geräte Annas sind belegt");
  ok(await handleIncomingDeviceRoster(F1, fremd.msg), "Vorbedingung: die beglaubigte Liste des Fremden kommt an");
}

console.log("── Bens Handy ──");
bensWelt(B1);
addShoppingMember(A1, "Anna");
ok(loadShoppingMembers().map((m) => m.deviceId).sort().join() === [A1, B1].sort().join(),
  "Vorbedingung: Bens Roster kennt nur A1 und sich selbst");
await kenntKonten();

ok(isShoppingSenderMember(A2, paket.members), "A2 (Annas Tablet) → Bens Tor: durch");
ok(isShoppingSenderMember(A1, paket.members), "A1 (Annas Handy) → Bens Tor: weiter durch");
ok(!isShoppingSenderMember(F1, paket.members), "Fremder mit Annas Paket → draußen");
ok(!isShoppingSenderMember(F2, paket.members), "Zweitgerät eines fremden beglaubigten Kontos → draußen");
ok(!isShoppingSenderMember(F1, [
  { deviceId: F1, name: "F", updatedAt: at },
  { deviceId: A1, name: "Anna", updatedAt: at },
]), "Fremder im mitgereisten Roster neben einem Mitglied, ohne mich → draußen");
ok(!isShoppingSenderMember(F2, [
  { deviceId: F1, name: "F", updatedAt: at },
  { deviceId: B1, name: "Ben", updatedAt: at },
]), "Fremdes Zweitgerät, nur sein Erstgerät steht mit mir im mitgereisten Roster → draußen (Bootstrap bleibt geräte-exakt)");
ok(isShoppingSenderMember(F1, [
  { deviceId: F1, name: "F", updatedAt: at },
  { deviceId: B1, name: "Ben", updatedAt: at },
]), "Bootstrap unverändert: Sender UND ich im mitgereisten Roster → wie vorher durch");
ok(!isShoppingSenderMember("", paket.members), "leere Absender-Kennung → draußen");

console.log("── Bens Tablet ──");
// Sein Roster kam per Geräte-Sync vom Handy (A1, B1) — B2 steht nicht drin.
bensWelt(B2);
applyReceivedShoppingList({ members: [
  { deviceId: A1, name: "Anna", updatedAt: at },
  { deviceId: B1, name: "Ben", updatedAt: at },
] });
await kenntKonten();
ok(isShoppingSenderMember(A2, paket.members), "A2 → Bens Tablet: durch");
ok(isShoppingSenderMember(A1, paket.members), "A1 → Bens Tablet: durch");
ok(!isShoppingSenderMember(F2, paket.members), "fremdes Zweitgerät → Bens Tablet: draußen");

// ── Die Zeile selbst ─────────────────────────────────────────────────────────
const { readFileSync } = await import("node:fs");
const src = readFileSync(new URL("../src/app/lib/shopping-list.ts", import.meta.url), "utf8");
const body = src.slice(src.indexOf("export function isShoppingSenderMember"));
ok(body.slice(0, body.indexOf("\n}\n")).includes("isSenderAccountProven("),
  "isShoppingSenderMember fragt die Beweis-Fassung (isSenderAccountProven)");

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail ? 1 : 0);
