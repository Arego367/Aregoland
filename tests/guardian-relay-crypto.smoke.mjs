// Aufgabe 812 — Sicherheits-Smoke für den Kind→Verwalter-Hinweg.
//
// Hintergrund: Bis 812 schickte das Kind-Gerät Anzeigename des Fremden, bis zu 80
// Zeichen echten Nachrichten-Text und den Raum-Namen im KLARTEXT an den Server, der
// sie las (und selbst kürzte), bevor er sie an die Verwalter-Geräte verteilte. Das
// verstößt gegen die eiserne Regel: Der Server darf vermitteln, aber der Inhalt muss
// verschlossen bleiben.
//
// Dieser Test prüft das ECHTE Modul (`src/app/lib/guardian-relay-crypto.ts`), nicht
// einen Nachbau, und pinnt die zugesagten Eigenschaften:
//
//   1) Das Verwalter-Gerät kann den Umschlag öffnen (der Verwalter sieht alles wie bisher)
//   2) Auch das ZWEITGERÄT des Verwalters kann ihn öffnen (Server fächert an alle Geräte auf)
//   3) Ein Dritter mit eigenem Schlüssel (z.B. der Server) kann ihn NICHT öffnen
//   4) Ohne Verwalter-Schlüssel geht NICHTS raus (fail-closed statt Klartext-Rückfall)
//   5) Alle Umschläge sind gleich groß — die Länge verrät nichts über den Inhalt
//   6) Ein manipulierter Umschlag geht nicht auf
//
// Lauf:  npx tsx tests/guardian-relay-crypto.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { sealForGuardians, openGuardianRelay } = await import("../src/app/lib/guardian-relay-crypto.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };

async function makeDevice() {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  // Spiegel von deriveDeviceIdFromJwk: 96-Bit-SHA-256-Fingerabdruck des rohen Keys.
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

const IDENTITY_KEY = "aregoland_identity";
const CONTACTS_KEY = "aregoland_contacts";
const ROSTER_KEY = "aregoland_contact_device_rosters";

/** Versetzt den Test in die Rolle eines Geräts (Kind oder Verwalter). */
function beDevice(device, guardians = []) {
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId: device.deviceId,
    publicKeyJwk: device.publicKeyJwk,
    privateKeyJwk: device.privateKeyJwk,
    guardians,
  }));
}

const child = await makeDevice();
const guardianPhone = await makeDevice();   // Verwalter-Gerät, das das Kind kennt
const guardianPc = await makeDevice();      // Zweitgerät desselben Verwalters
const outsider = await makeDevice();        // Der Server / irgendein Dritter

const PAYLOAD = {
  t: "stranger_request",
  child_id: child.deviceId,
  from_device_id: outsider.deviceId,
  from_display_name: "Fremde Person",
  kind: "message",
  preview: "Hallo, willst du mein Freund sein?",
};

// ── Kind-Gerät: kennt den Verwalter als Kontakt und sein Zweitgerät per Roster ──
beDevice(child, [guardianPhone.deviceId]);
localStorage.setItem(CONTACTS_KEY, JSON.stringify([
  { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
]));
localStorage.setItem(ROSTER_KEY, JSON.stringify({
  [guardianPhone.deviceId]: {
    devices: [{ deviceId: guardianPc.deviceId, publicKeyJwk: guardianPc.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" }],
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
}));

const sealed = await sealForGuardians(PAYLOAD);
ok(sealed.length === 2, "Ein Umschlag pro Verwalter-Gerät (Handy + PC)");

// Der Server sieht nur Base64 — nichts vom Inhalt darf darin auftauchen.
const onTheWire = JSON.stringify(sealed);
ok(!onTheWire.includes("Fremde Person"), "Name des Fremden steht nicht auf der Leitung");
ok(!onTheWire.includes("Freund"), "Nachrichten-Vorschau steht nicht auf der Leitung");
ok(!onTheWire.includes(child.deviceId), "Kind-ID steht nicht im Umschlag-Inhalt");

// ── 1) Das Verwalter-Gerät öffnet den Umschlag ───────────────────────────────
beDevice(guardianPhone);
const openedPhone = await openGuardianRelay(sealed);
ok(openedPhone !== null, "Verwalter-Handy kann den Umschlag öffnen");
ok(openedPhone?.from_display_name === "Fremde Person", "Verwalter sieht den Namen wie bisher");
ok(openedPhone?.preview === PAYLOAD.preview, "Verwalter sieht die Vorschau wie bisher");
ok(openedPhone?.t === "stranger_request", "Die Art der Meldung steckt im Umschlag");

// ── 2) Auch das Zweitgerät des Verwalters ────────────────────────────────────
beDevice(guardianPc);
const openedPc = await openGuardianRelay(sealed);
ok(openedPc?.preview === PAYLOAD.preview, "Verwalter-PC (Zweitgerät) kann ihn ebenfalls öffnen");

// ── 3) Ein Dritter (der Server) nicht ────────────────────────────────────────
beDevice(outsider);
const openedOutsider = await openGuardianRelay(sealed);
ok(openedOutsider === null, "Server/Dritter kann den Umschlag NICHT öffnen");

// ── 4) Fail-closed: ohne Verwalter-Schlüssel geht nichts raus ────────────────
beDevice(child, [guardianPhone.deviceId]);
localStorage.setItem(CONTACTS_KEY, JSON.stringify([]));
localStorage.setItem(ROSTER_KEY, JSON.stringify({}));
const noKeys = await sealForGuardians(PAYLOAD);
ok(noKeys.length === 0, "Kein Verwalter-Schlüssel → nichts geht raus (kein Klartext-Rückfall)");

// ── 5) Feste Größe: die Länge verrät nichts über den Inhalt ──────────────────
localStorage.setItem(CONTACTS_KEY, JSON.stringify([
  { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
]));
const tiny = await sealForGuardians({ t: "stranger_request", child_id: child.deviceId, kind: "call" });
const huge = await sealForGuardians({
  t: "stranger_request",
  child_id: child.deviceId,
  from_device_id: outsider.deviceId,
  from_display_name: "M".repeat(80),
  from_public_key_jwk: outsider.publicKeyJwk,
  kind: "message",
  preview: "W".repeat(80),
});
ok(tiny[0].length === huge[0].length, "Kurze und volle Meldung sind exakt gleich groß");
ok(huge.length === 1, "Auch die volle Meldung passt in einen Umschlag");

// ── 6) Manipulierter Umschlag geht nicht auf ─────────────────────────────────
beDevice(guardianPhone);
const tampered = [...sealed];
const bytes = atob(tampered[0]);
const flipped = bytes.slice(0, bytes.length - 1) + String.fromCharCode(bytes.charCodeAt(bytes.length - 1) ^ 0xff);
tampered[0] = btoa(flipped);
const openedTampered = await openGuardianRelay([tampered[0]]);
ok(openedTampered === null, "Verändertes Byte im Umschlag → wird verworfen");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
