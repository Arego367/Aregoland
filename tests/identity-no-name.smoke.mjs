// Konto ohne Namen — die Geräte-Kennung wird NIE zum Anzeigenamen (961).
//
// Anlass: Wer sein Konto ohne Namen anlegt (der stille Erst-Start macht genau
// das, `createIdentity("")` in App.tsx), bekam die rohe Geräte-Kennung als
// Anzeigenamen in den gespeicherten Blob geschrieben. Von dort reiste sie als
// `senderName`/`authorName` über die Leitung mit und landete beim Empfänger in
// der Oberfläche — die gemeinsame Ursache hinter Forgejo #23, #59, #70 und #98.
//
// Warum ein Empfänger-seitiger Fallback das NICHT auffängt: `senderName ||
// senderDeviceId` sieht einen gefüllten Wert und greift gar nicht erst. Genau
// deshalb muss die Wurzel dicht sein und nicht nur die Anzeige.
//
// Geprüft wird die Eigenschaft, nicht die Formulierung:
//   1) Konto ohne Namen  → Anzeigename leer, insbesondere NICHT die Kennung
//   2) Nur Leerzeichen   → wie ohne Namen (kein „Name" aus Leerraum)
//   3) Echter Name       → bleibt unangetastet
//   4) Bestands-Konto mit Kennung im Blob → wird beim Laden geheilt (auch das
//      alte `AC-…`-Format), und zwar genau EINMAL (kein Schreiben pro Aufruf)
//   5) Ein echter Name wird von der Heilung nie angefasst
//   6) Fremde Kennung als „Name" → wird ebenfalls entfernt
//
// Gegenprobe vor dem Eintragen ins Gate (Quelltext gebrochen, jedes Mal wie
// erwartet rot, zurückgebaut wieder grün):
//   • `displayName.trim() || NO_DISPLAY_NAME` zurück auf `|| deviceId` (= der
//     Zustand vor 961) → 6 rot: alles unter 1) und 2).
//   • Den Heilungs-Block in `loadIdentity` stillgelegt → 5 rot: 4) und 6).
//   • Die Heilung ohne die `isDeviceId`-Bedingung (also immer leeren) → 3 rot:
//     5) und beide Male „geheilt wird genau einmal" (ein Dauer-Leeren schreibt
//     bei JEDEM Laden erneut).
//
// Läuft als:  npx tsx tests/identity-no-name.smoke.mjs

const store = new Map();
let writes = 0;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { writes++; store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
// Die Kollisions-Prüfung fragt den Server („ist diese Kennung schon vergeben?").
// Ohne Server gilt „nicht vergeben" — hier kurz und ohne Netz beantwortet.
globalThis.fetch = async () => { throw new Error("offline"); };

const IDENTITY_KEY = "aregoland_identity";

const { createIdentity, loadIdentity } = await import("../src/app/auth/identity.ts");
const { isDeviceId } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

const readBlob = () => JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}");

// ── 1) Konto ohne Namen ──────────────────────────────────────────────────────
store.clear();
const nameless = await createIdentity("");
ok(nameless.displayName === "", "ohne Namen: Anzeigename ist leer");
ok(nameless.displayName !== nameless.deviceId, "ohne Namen: Anzeigename ist NICHT die Geräte-Kennung");
ok(!isDeviceId(nameless.displayName), "ohne Namen: im Anzeigenamen steckt überhaupt keine Kennung");
// Das ist der Wert, der über die Leitung mitreist (senderName/authorName lesen
// genau dieses Feld) — er muss auch im GESPEICHERTEN Blob sauber sein.
ok(!isDeviceId(readBlob().displayName ?? ""), "ohne Namen: auch im gespeicherten Blob keine Kennung");

// ── 2) Nur Leerraum ist kein Name ────────────────────────────────────────────
store.clear();
const blank = await createIdentity("   ");
ok(blank.displayName === "", "nur Leerzeichen: Anzeigename ist leer");
ok(!isDeviceId(blank.displayName), "nur Leerzeichen: keine Kennung als Ersatz");

// ── 3) Echter Name bleibt echt ───────────────────────────────────────────────
store.clear();
const named = await createIdentity("  Lena  ");
ok(named.displayName === "Lena", "echter Name wird übernommen (und getrimmt)");

// ── 4) Bestands-Konto wird beim Laden geheilt ────────────────────────────────
// Konten, die VOR dieser Änderung ohne Namen entstanden sind, tragen die Kennung
// im Blob. Ohne Heilung würde nur ein NEUES Konto vom Fix profitieren — die
// Bestands-Geräte senden sie munter weiter.
for (const [label, legacyId] of [
  ["Hex-Kennung", "1a2b3c4d5e6f7a8b9c0d1e2f"],
  ["altes AC-Format", "AC-1A2B-3C4D-5E6F"],
]) {
  store.clear();
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId: legacyId, displayName: legacyId, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  const healed = loadIdentity();
  ok(healed.displayName === "", `Bestands-Konto (${label}): Kennung fliegt aus dem Anzeigenamen`);
  ok(!isDeviceId(readBlob().displayName ?? ""), `Bestands-Konto (${label}): auch der Blob ist sauber`);
  ok(healed.deviceId === legacyId, `Bestands-Konto (${label}): die Kennung selbst bleibt unverändert`);

  // Die Heilung darf nicht bei JEDEM Laden schreiben — `loadIdentity` läuft sehr
  // oft. Nach dem ersten Mal ist der Wert leer, die Bedingung greift nie wieder.
  writes = 0;
  loadIdentity(); loadIdentity(); loadIdentity();
  ok(writes === 0, `Bestands-Konto (${label}): geheilt wird genau einmal, nicht bei jedem Laden`);
}

// ── 5) Ein echter Name wird nie weggeheilt ───────────────────────────────────
store.clear();
localStorage.setItem(IDENTITY_KEY, JSON.stringify({
  deviceId: "1a2b3c4d5e6f7a8b9c0d1e2f", displayName: "Lena", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
}));
ok(loadIdentity().displayName === "Lena", "echter Name überlebt die Heilung");

// ── 6) Auch eine FREMDE Kennung ist kein Name ────────────────────────────────
// Die Heilung hängt an der FORM des Wertes, nicht am Vergleich mit der eigenen
// Kennung — sonst bliebe eine fremde Kennung als „Name" stehen.
store.clear();
localStorage.setItem(IDENTITY_KEY, JSON.stringify({
  deviceId: "1a2b3c4d5e6f7a8b9c0d1e2f", displayName: "aaaaaaaaaaaabbbbbbbbbbbb", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
}));
ok(loadIdentity().displayName === "", 'fremde Kennung als „Name" wird ebenfalls entfernt');

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
