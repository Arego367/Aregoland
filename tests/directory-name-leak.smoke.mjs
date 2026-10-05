// 2941d — die Verzeichnis-Zeile trägt nur freigegebene Namen, und ein Schreiben,
// das nicht ankam, wird nachgeholt statt still liegen zu bleiben.
//
// Was hier abgesichert wird:
//   1. `directoryNameFields`: Vor-/Nachname aus → `displayName` leer. Bis 2941d
//      ging der volle Name der Identität IMMER als `displayName` an den Server —
//      die Suche fand und lieferte ihn, auch mit beiden Namens-Schaltern aus.
//   2. Ein nie gespeichertes Profil leitet die Namen aus der Identität ab wie die
//      Profil-Seite; ein gespeicherter LEERER Name gilt (gelöscht ist gelöscht).
//   3. Der echte POST-Körper von `directoryRegister` hält sich daran.
//   4. Ausstand: kein Netz / 5xx → Merker an, der Heartbeat holt es sofort nach
//      (nicht erst nach 2 Tagen), Erfolg → Merker weg. Ein 403 setzt keinen.
//   5. Schalter aus + Heartbeat-Merker = Entfernen steht aus; gelungenes
//      Entfernen räumt beides.
//
// Gegenproben am Code (einzeln gesetzt, rot gesehen, zurückgedreht):
//   * `displayName: names.displayName` → `identity.displayName`      → 3 rot
//   * Ausstand im Heartbeat ignoriert (`!pending &&` entfernt)        → 4 rot
//
// Rein rechnerisch, Netz gestubbt (~1 s).
// Läuft als:  npx tsx tests/directory-name-leak.smoke.mjs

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
globalThis.Event = globalThis.Event ?? class { constructor(t) { this.type = t; } };
globalThis.CustomEvent = globalThis.CustomEvent ?? class { constructor(t) { this.type = t; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

// Netz: jede Anfrage wird mitgeschrieben, die Antwort bestimmt `netz`.
const calls = [];
let netz = { status: 200 };
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : null });
  if (netz.throws) throw new TypeError("Failed to fetch");
  return { ok: netz.status >= 200 && netz.status < 300, status: netz.status, json: async () => ({ al_id: null }) };
};

const {
  directoryNameFields,
  directoryRegister,
  directoryRemove,
  isDirectorySyncPending,
  maybeDirectoryHeartbeat,
  DISCOVERABLE_KEY,
  DISCOVERABLE_FIELDS_KEY,
} = await import("../src/app/lib/directory.ts");

let failed = false;
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) { failed = true; console.error(`  ✗ ${label}\n      erwartet ${e}\n      bekommen ${a}`); return; }
  console.log(`  ✓ ${label}`);
}

const ALL = { alId: true, firstName: true, lastName: true, nickname: true };
const NAMES_OFF = { alId: true, firstName: false, lastName: false, nickname: true };

console.log("── 1. nur freigegebene Namen ──");
{
  const profile = { firstName: "Max", lastName: "Muster", nickname: "maxi" };
  assertEq(directoryNameFields(profile, "Max Muster", NAMES_OFF),
    { displayName: "", firstName: "", lastName: "", nickname: "maxi" },
    "Vor- und Nachname aus → kein Name in der Zeile, auch nicht im displayName");
  assertEq(directoryNameFields(profile, "Max Muster", { ...ALL, lastName: false }).displayName, "Max",
    "nur Nachname aus → displayName nur der Vorname");
  assertEq(directoryNameFields(profile, "Max Muster", { ...ALL, nickname: false }).nickname, "",
    "Spitzname aus → leer");
}

console.log("\n── 2. woher die Namen kommen ──");
{
  assertEq(directoryNameFields({}, "Erika Maria Muster", ALL),
    { displayName: "Erika Maria Muster", firstName: "Erika", lastName: "Maria Muster", nickname: "" },
    "nie gespeichertes Profil → aus der Identität, geteilt wie die Profil-Seite");
  assertEq(directoryNameFields({ firstName: "", lastName: "" }, "Max Muster", ALL).displayName, "",
    "gespeicherter LEERER Name gilt — der alte Identitäts-Name kommt nicht zurück");
  assertEq(directoryNameFields({}, "", ALL).displayName, "", "kein Name nirgends → leer");
}

// Eine echte Software-Identität, damit `signDirectoryRegistration` wirklich signiert.
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const identity = {
  deviceId: "ab".repeat(16),
  displayName: "Max Muster",
  keyType: "jwk",
  privateKeyJwk: await crypto.subtle.exportKey("jwk", kp.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey("jwk", kp.publicKey),
};
function frisch() {
  store.clear();
  calls.length = 0;
  netz = { status: 200 };
  store.set("aregoland_identity", JSON.stringify(identity));
  store.set("aregoland_profile", JSON.stringify({ firstName: "Max", lastName: "Muster", nickname: "maxi" }));
  store.set(DISCOVERABLE_KEY, "true");
}

console.log("\n── 3. der echte POST-Körper ──");
{
  frisch();
  store.set(DISCOVERABLE_FIELDS_KEY, JSON.stringify(NAMES_OFF));
  const ok = await directoryRegister(identity.deviceId);
  const body = calls.find((c) => c.method === "POST")?.body ?? {};
  assertEq(ok, true, "Registrierung geht durch");
  assertEq([body.displayName, body.firstName, body.lastName, body.nickname], ["", "", "", "maxi"],
    "Namen aus → weder displayName noch Vor-/Nachname gehen an den Server");
  assertEq(JSON.stringify(body).includes("Muster"), false, "„Muster“ steht nirgends im Körper");
}

console.log("\n── 4. Ausstand beim Schreiben ──");
{
  frisch();
  netz = { throws: true };
  assertEq(await directoryRegister(identity.deviceId), false, "ohne Netz: nicht angekommen");
  assertEq(isDirectorySyncPending(), true, "…und als ausstehend gemerkt");
  // Heartbeat ist frisch (2-Tage-Intervall nicht um) — trotzdem muss er nachholen.
  store.set("aregoland_directory_last_heartbeat", new Date().toISOString());
  netz = { status: 200 };
  calls.length = 0;
  await maybeDirectoryHeartbeat();
  assertEq(calls.filter((c) => c.method === "POST").length, 1, "Heartbeat holt sofort nach, nicht erst nach 2 Tagen");
  assertEq(isDirectorySyncPending(), false, "…und der Merker ist weg");
  calls.length = 0;
  await maybeDirectoryHeartbeat();
  assertEq(calls.length, 0, "ohne Ausstand und mit frischem Heartbeat: kein Netz-Verkehr");

  netz = { status: 503 };
  await directoryRegister(identity.deviceId);
  assertEq(isDirectorySyncPending(), true, "503 → ausstehend");
  netz = { status: 403 };
  await directoryRegister(identity.deviceId);
  assertEq(isDirectorySyncPending(), false, "403 heilt kein zweiter Versuch → kein „wird nachgeholt“");
}

console.log("\n── 5. Ausstand beim Entfernen ──");
{
  frisch();
  store.set(DISCOVERABLE_KEY, "false");
  store.set("aregoland_directory_last_heartbeat", new Date().toISOString());
  assertEq(isDirectorySyncPending(), true, "Schalter aus, Zeile noch da → Entfernen steht aus");
  netz = { throws: true };
  await maybeDirectoryHeartbeat();
  assertEq(isDirectorySyncPending(), true, "ohne Netz bleibt es ausstehend");
  netz = { status: 200 };
  await maybeDirectoryHeartbeat();
  assertEq(calls.filter((c) => c.method === "DELETE").length, 2, "der nächste Moment entfernt die Zeile");
  assertEq(isDirectorySyncPending(), false, "…und nichts steht mehr aus");
  assertEq(await directoryRemove(identity.deviceId), true, "Entfernen ist wiederholbar");
}

if (failed) { console.error("\nROT"); process.exit(1); }
console.log("\nALLES GRÜN");
