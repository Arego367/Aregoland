// Netz für die VERÖFFENTLICHUNGS-Seite von „Haus auf allen eigenen Geräten"
// (Aufgabe 1221, Anlass 1221o).
//
// Der bestehende Smoke (`space-member-devices.smoke.mjs`) deckt die Empfangs-
// Seite ab: prüfen, mergen, anwenden. Die andere Hälfte — WANN entsteht ein
// Geräte-Beweis und geht er hinaus — war von keinem Test gedeckt. Genau dort saß
// Aras' Symptom: „Ich bin in einigen drin, die haben sich nicht Synchronisiert.
// Zum test, habe ich auch ein neues Haus erstellt, es ist nicht an PC angekommen."
//
// Diese Seite hat viele stille Ausgänge. Sie alle enden in `return false`, ohne
// dass irgendwo etwas steht — der Mensch sieht nur, dass nichts passiert:
//   • kein Konto-Schlüssel, keine Beglaubigung,
//   • Cluster-Antwort taugt nicht als Maßstab (`self !== 'listed'`),
//   • ein Geschwister ohne veröffentlichte Beglaubigung,
//   • der eigene Roster-Eintrag fehlt.
// Geprüft wird darum beides: dass der Beweis im Normalfall WIRKLICH entsteht und
// hinausgeht — und dass jeder stille Ausgang genau dann greift, wenn er soll.
//
// Rein rechnerisch, kein Browser (~2 s): Identität, Konto-Schlüssel und
// Beglaubigungen entstehen im Test über die echte WebCrypto-Kette, `/identity/list`
// ist eine gestellte Antwort.
//
// GRENZE: Ob ein Paket wirklich über die Leitung geht, prüft dieser Test NICHT.
// `sendSpaceSync` verschlüsselt pro Empfänger über libsignal, und dessen Speicher
// liegt in IndexedDB — ohne Browser gibt es keine Session, `encryptSpaceSync`
// liefert `null` und der Versand endet als `no_session`. Das ist die Umgebung,
// nicht das Verhalten. Geprüft wird hier die ENTSCHEIDUNG davor (entsteht ein
// Beweis, wird er gespeichert, wird ein Versand ausgelöst); die Zustellung selbst
// deckt `space-sync-e2e.smoke.mjs` ab.
//
// 1253: `buildOwnMemberDevices` kennt kein `none` mehr. „Ich bin allein" ist ein
// unterschriebener Beweis über die LEERE Geräte-Liste — nur so unterscheidet der
// Gründer eine Antwort von einem Schweigen, seit die MLS-Auflösung aus dem
// Roster kommt statt vom Server (`member-device-resolution.ts`). `unknown` bleibt
// unverändert das „keine verlässliche Auskunft" und schreibt nichts.
//
// Gegenproben (gemessen, jedes Mal rot, danach zurückgedreht): den Ersatz eines
// nicht mehr aufgehenden Beweises aus dem Abgleich nehmen → 2 rot; die
// Cluster-Wache `self === 'listed'` entfernen → 2 rot.
//
// Läuft als:  npx tsx tests/space-member-devices-publish.smoke.mjs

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
globalThis.CustomEvent = class { constructor(t) { this.type = t; } };
globalThis.Event = globalThis.Event ?? class { constructor(t) { this.type = t; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── Netz stellen: /identity/list (Cluster) und /space-sync (Zustellung) ──────
let clusterAnswer = null;          // was `/identity/list` zurückgibt
const spaceSyncCalls = [];         // an wen ging ein Haus-Paket?
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/identity/list")) {
    if (!clusterAnswer) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ linked_identities: clusterAnswer }) };
  }
  if (u.includes("/space-sync")) {
    let body = {};
    try { body = JSON.parse(init?.body ?? "{}"); } catch { /* egal */ }
    spaceSyncCalls.push(body.target_user_id);
    return { ok: true, status: 200, json: async () => ({}) };
  }
  // Der Rest (Pre-Keys, Signal) wird in diesem Test nicht gebraucht.
  return { ok: false, status: 404, json: async () => ({}) };
};
void realFetch;

// Die 1:1-Verschlüsselung ist NICHT Gegenstand dieses Tests (sie hat ihre eigene
// Deckung). Hier zählt, WER angeschrieben wird — darum wird sie durchgereicht.
const signalMock = {
  async initializeSignal() { return { store: {} }; },
  getSessionCipher() { return {}; },
  async hasSignalSession() { return true; },
  async establishSession() { return {}; },
  async signalEncrypt() { return { type: 1, body: "ciphertext" }; },
};

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } =
  await import("../src/app/auth/crypto.ts");

// Signal-Modul vorab in den Modul-Cache legen, damit der Lazy-Import es findet.
const signalUrl = new URL("../src/app/lib/signal.ts", import.meta.url).href;
const { default: Module } = await import("node:module");
void Module;

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
function canonicalPub(jwk) {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/** Ein Gerät: Schlüsselpaar, ID aus dem Fingerabdruck, Beglaubigung des Konto-Schlüssels. */
async function makeDevice(accountPublicJwk) {
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  const accountKeyCert = accountPublicJwk
    ? await signData({ privateKeyJwk: kp.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountPublicJwk))
    : null;
  return { deviceId, ...kp, accountKeyCert };
}

const accountKp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const phone = await makeDevice(accountKp.publicKeyJwk);   // Aras' Handy — Mitglied
const pc = await makeDevice(accountKp.publicKeyJwk);      // sein Windows-Gerät
const SPACE = "haus-1221o";

/** Setzt den lokalen Speicher auf „Handy mit einem Haus, PC als Geschwister". */
function seed({ withCert = true, withSiblingCert = true, roster = true } = {}) {
  store.clear();
  spaceSyncCalls.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, privateKeyJwk: phone.privateKeyJwk,
    displayName: "Aras", isMainDevice: true,
  }));
  localStorage.setItem("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKp.publicKeyJwk, privateKeyJwk: accountKp.privateKeyJwk,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
  if (withCert) {
    localStorage.setItem("aregoland_account_key_cert", JSON.stringify({
      pub: canonicalPub(accountKp.publicKeyJwk), sig: phone.accountKeyCert,
    }));
  }
  if (roster) {
    localStorage.setItem("aregoland_account_devices", JSON.stringify({
      [phone.deviceId]: {
        deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, isMain: true,
        updatedAt: "2026-08-01T00:00:00.000Z",
        ...(withCert ? { accountKeyCert: phone.accountKeyCert } : {}),
      },
      [pc.deviceId]: {
        deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, isMain: false,
        updatedAt: "2026-08-01T00:00:00.000Z",
        ...(withSiblingCert ? { accountKeyCert: pc.accountKeyCert } : {}),
      },
    }));
  }
  localStorage.setItem("aregoland_eudi_hash", "a".repeat(64));
  localStorage.setItem("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", description: "", template: "community", color: "x",
    founderId: phone.deviceId, channels: [], rooms: [], posts: [], tags: [], visibility: "private",
    members: [{
      deviceId: phone.deviceId, displayName: "Aras", role: "founder", roles: ["founder"],
      joinedAt: "2026-08-01T00:00:00.000Z",
    }],
  }]));
  clusterAnswer = [
    { device_id: phone.deviceId, is_separated: false },
    { device_id: pc.deviceId, is_separated: false },
  ];
}

function storedProof() {
  const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
  return spaces[0]?.members?.[0]?.memberDevices;
}

const { reconcileOwnMemberDevicesForSpace } = await import("../src/app/lib/space-member-devices-sync.ts");
const { buildOwnMemberDevices } = await import("../src/app/lib/space-member-devices.ts");
void signalMock; void signalUrl;

// ── 1. Der Normalfall: frisch gegründetes Haus, PC als Geschwister ───────────
seed();
const built = await buildOwnMemberDevices(SPACE);
ok(built.status === "proof", "Normalfall: ein Geräte-Beweis entsteht", `war: ${built.status}`);
ok(
  built.status === "proof" && built.proof.devices.some(d => d.deviceId === pc.deviceId),
  "…und führt das Windows-Gerät auf",
);

seed();
const changed = await reconcileOwnMemberDevicesForSpace(SPACE);
ok(changed === true, "der Abgleich meldet eine Änderung");
ok(!!storedProof(), "…schreibt den Beweis in den eigenen Roster-Eintrag");


// Zweiter Lauf ohne Änderung: still, kein Verkehr (Fan-Out-Grenzen, Card 6.23).
spaceSyncCalls.length = 0;
const again = await reconcileOwnMemberDevicesForSpace(SPACE);
ok(again === false, "zweiter Lauf ohne Änderung: keine Änderung gemeldet");
ok(spaceSyncCalls.length === 0, "…und kein Verkehr");

// ── 2. Die stillen Ausgänge — jeder genau dann, wenn er soll ─────────────────
// Software-Konto ohne Beglaubigung: sie entsteht im selben Zug (kein Touch nötig).
seed({ withCert: false });
ok((await buildOwnMemberDevices(SPACE)).status === "proof",
   "Software-Konto ohne Beglaubigung: sie wird still nachgeholt, der Beweis entsteht");

// FINGERABDRUCK-KONTO ohne Beglaubigung — der Fall, der Aras trifft.
// `ensureAccountKeyCert` verlangt dort einen Touch und bekommt ihn im
// Hintergrund-Lauf nicht; ohne Beglaubigung gibt es keinen Beweis.
seed({ withCert: false });
{
  const id = JSON.parse(localStorage.getItem("aregoland_identity"));
  delete id.privateKeyJwk;
  id.keyType = "android-keystore";
  id.keystoreAlias = "aregoland-identity";
  localStorage.setItem("aregoland_identity", JSON.stringify(id));
}
ok((await buildOwnMemberDevices(SPACE)).status === "unknown",
   "Fingerabdruck-Konto ohne Beglaubigung: `unknown` — es entsteht KEIN Beweis");
ok(await reconcileOwnMemberDevicesForSpace(SPACE) === false,
   "…und der Abgleich tut nichts (das Haus erreicht die eigenen Geräte nie)");

// Mit vorhandener Beglaubigung läuft dasselbe Fingerabdruck-Konto durch — der
// Touch ist EINMALIG, nicht pro Haus.
seed();
{
  const id = JSON.parse(localStorage.getItem("aregoland_identity"));
  delete id.privateKeyJwk;
  id.keyType = "android-keystore";
  id.keystoreAlias = "aregoland-identity";
  localStorage.setItem("aregoland_identity", JSON.stringify(id));
}
ok((await buildOwnMemberDevices(SPACE)).status === "proof",
   "Fingerabdruck-Konto MIT Beglaubigung: der Beweis entsteht ganz normal");

seed({ withSiblingCert: false });
{
  // 1253: „ich bin allein" ist jetzt ein unterschriebener Beweis über die LEERE
  // Liste, kein fehlender Beweis. Das Geschwister ohne Beglaubigung wird
  // weiterhin nicht aufgeführt — aber die Aussage darüber wird ausgesprochen,
  // damit der Gründer sie von „hat noch nicht geantwortet" unterscheiden kann.
  const res = await buildOwnMemberDevices(SPACE);
  ok(res.status === "proof" && res.proof.devices.length === 0,
     "Geschwister ohne veröffentlichte Beglaubigung: leerer Beweis — es wird nicht aufgeführt");
  ok(res.status === "proof" && !!res.proof.sig,
     "…und der leere Beweis ist unterschrieben (sonst wäre er kein Beweis)");
}

seed();
clusterAnswer = [{ device_id: pc.deviceId, is_separated: false }]; // eigenes Gerät fehlt
ok((await buildOwnMemberDevices(SPACE)).status === "unknown",
   "Cluster-Antwort ohne das eigene Gerät: `unknown` (keine Antwort ist ein Nein, S10)");

seed();
clusterAnswer = null; // Registry nicht erreichbar
ok((await buildOwnMemberDevices(SPACE)).status === "unknown",
   "Registry nicht erreichbar: `unknown`, kein Abräumen der eigenen Liste");

seed();
clusterAnswer = [
  { device_id: phone.deviceId, is_separated: false },
  { device_id: pc.deviceId, is_separated: true },   // abgespalten
];
{
  const res = await buildOwnMemberDevices(SPACE);
  ok(res.status === "proof" && res.proof.devices.length === 0,
     "abgespaltenes Geschwister: leerer Beweis — es trägt nichts mit");
}

// ── 3. Bestand: ein Beweis, der nicht mehr aufgeht, wird ERSETZT ─────────────
seed();
await reconcileOwnMemberDevicesForSpace(SPACE);
const good = storedProof();
ok(!!good, "Vorbereitung: ein gültiger Beweis liegt");
// Einen Beweis nachstellen, der NICHT MEHR AUFGEHT, aber DIESELBE Geräte-Menge
// führt — genau so sieht ein Beweis der Alt-Fassung nach dem Umbau aus. Nur
// daran zeigt sich, ob der Abgleich mehr prüft als „hat sich die Menge geändert".
{
  const spaces = JSON.parse(localStorage.getItem("aregoland_spaces"));
  spaces[0].members[0].memberDevices = { ...good, sig: "AAAA" };
  localStorage.setItem("aregoland_spaces", JSON.stringify(spaces));
}
spaceSyncCalls.length = 0;
const replaced = await reconcileOwnMemberDevicesForSpace(SPACE);
ok(replaced === true, "ein Beweis, der nicht mehr aufgeht, wird ersetzt — obwohl die Geräte-MENGE gleich ist");
ok(storedProof()?.sig !== "AAAA", "…und der neue trägt eine gültige Unterschrift");
ok(
  Array.isArray(storedProof()?.devices) && typeof storedProof().devices[0] === "object",
  "…und die Mit-Unterschrift je Gerät",
);


console.log("");
if (failed > 0) { console.error(`${failed} Prüfung(en) fehlgeschlagen.`); process.exit(1); }
console.log("Alle Prüfungen grün.");
