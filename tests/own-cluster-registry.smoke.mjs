// Aufgabe 1131a — „Eine Registry-Antwort, in der das eigene Gerät fehlt, ist keine
// Wahrheit über die eigenen Geschwister."
//
// Hintergrund: Wird ein Gerät per `POST /identity/unlink` aus der Registry genommen,
// fragt es weiter mit seinem lokalen `eudi_hash` ab und bekommt eine Antwort, in der
// es selbst nicht steht. Wer diese Antwort als Maßstab nimmt, wirft die ECHTEN
// Geschwister-Geräte weg (Peer-Liste des Geräte-Abgleichs, Nest-Leitungen, Roster) —
// der Abgleich zwischen den eigenen Geräten endet still. Genauso eine ausgebliebene
// Antwort: keine Antwort ist ein Nein (S10), kein Freibrief zum Wegwerfen.
//
// Geprüft wird:
//   1. `readOwnClusterDevices` (src/app/auth/identity.ts) — der Stand des EIGENEN
//      Eintrags: listed / missing / unanswered, über alle Antwort-Formen.
//   2. Ein echter Wegwerf-Ort (`pruneUnlinked` in account-devices.ts, über
//      `initAccountDevices`): wirft NICHT weg bei `missing`/`unanswered` — und
//      wirft weiterhin weg bei `listed` (634a/744 bleibt wirksam).
//   3. Die automatische Hauptgerät-Wahl (`recordElectedMainDevice`, läuft in
//      `listLinkedDevices` mit, 1171/1174a): ein abgespaltenes Profil ist sein
//      eigenes Hauptgerät, und eine Antwort ohne den eigenen Eintrag schreibt
//      den Wahl-Cache nicht um.
//
// Läuft als:  npx tsx tests/own-cluster-registry.smoke.mjs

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
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log("OK", msg);
  else { console.error("X ", msg); failed++; }
};

// ── Registry-Antwort stellbar machen ─────────────────────────────────────────
// `null` = Netzfehler (fetch wirft), `false` = non-ok-Antwort.
let answer = [];
globalThis.fetch = async (url) => {
  if (String(url).includes("/identity/list")) {
    if (answer === null) throw new Error("offline");
    if (answer === false) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ linked_identities: answer }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

const row = (device_id, extra = {}) => ({
  device_id,
  is_separated: false,
  device_name: device_id,
  created_at: "2026-01-01T00:00:00.000Z",
  last_seen_at: "2026-01-01T00:00:00.000Z",
  ...extra,
});

const SELF = "aaaaaaaaaaaaaaaaaaaaaaaa";
const SIBLING = "bbbbbbbbbbbbbbbbbbbbbbbb";
const FOREIGN = "cccccccccccccccccccccccc";

const setIdentity = (deviceId) => {
  if (!deviceId) { store.delete("aregoland_identity"); return; }
  store.set("aregoland_identity", JSON.stringify({
    deviceId, publicKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" },
    keyType: "jwk", displayName: "Test", createdAt: "2026-01-01T00:00:00.000Z",
  }));
};

setIdentity(SELF);
store.set("aregoland_eudi_hash", "hash-1131");

const identity = await import("../src/app/auth/identity.ts");
const { readOwnClusterDevices } = identity;

// Vorbedingung: der Hash muss ankommen, sonst prüft der Rest nichts.
answer = [row(SELF), row(SIBLING)];
ok((await readOwnClusterDevices()).devices.length === 2, "Aufbau: Registry wird überhaupt abgefragt");

// ── 1. Eigenes Gerät steht drin → die Antwort taugt als Maßstab ──────────────
answer = [row(SELF), row(SIBLING)];
let snap = await readOwnClusterDevices();
ok(snap.self === "listed", "eigenes Gerät in der Antwort → listed");
ok(snap.devices.map((d) => d.deviceId).sort().join() === [SELF, SIBLING].sort().join(),
  "listed: Haupt-Cluster = alle nicht-abgespaltenen Geräte");

// Abgespaltenes eigenes Profil (2.7.3, 683a): Cluster = nur das eigene Gerät.
answer = [row(SELF, { is_separated: true }), row(SIBLING)];
snap = await readOwnClusterDevices();
ok(snap.self === "listed", "abgespaltenes eigenes Gerät steht drin → listed");
ok(snap.devices.length === 1 && snap.devices[0].deviceId === SELF,
  "abgespalten: Cluster ist nur das eigene Gerät (683a unverändert)");

// ── 2. Eigenes Gerät fehlt → missing ────────────────────────────────────────
answer = [row(SIBLING)];
snap = await readOwnClusterDevices();
ok(snap.self === "missing", "entferntes Gerät: Antwort ohne eigenen Eintrag → missing");

answer = [row(FOREIGN)];
snap = await readOwnClusterDevices();
ok(snap.self === "missing", "Antwort über einen FREMDEN Cluster → missing");

// ── 3. Keine brauchbare Antwort → unanswered ────────────────────────────────
answer = [];
ok((await readOwnClusterDevices()).self === "unanswered", "leere Antwort → unanswered");
answer = false;
ok((await readOwnClusterDevices()).self === "unanswered", "non-ok-Antwort → unanswered");
answer = null;
ok((await readOwnClusterDevices()).self === "unanswered", "Netzfehler → unanswered");

answer = [row(SELF), row(SIBLING)];
setIdentity(null);
ok((await readOwnClusterDevices()).self === "unanswered", "ohne lokale Identität → unanswered (kein Urteil)");
setIdentity(SELF);

// 1131n: Eine Kurzform ohne den Stand des eigenen Eintrags gibt es NICHT mehr —
// sie war die Stelle, an der die Prüfung vergessen wurde. 1171: einen rohen Stand
// über ALLE Cluster gibt es auch nicht mehr — der Server schneidet schon zu.
ok(identity.listOwnClusterDevices === undefined, "keine ungeprüfte Kurzform mehr im Modul");

// ── 3b. Hauptgerät-Wahl eines abgespaltenen Profils (1171) ──────────────────
// Der Server liefert einem abgespaltenen Profil nur noch seine EIGENE Zeile.
// `electMainDeviceId` überspringt abgespaltene Geräte, findet dort also keinen
// Kandidaten — ohne Nachfassen bliebe die Wahl auf dem stehen, was einmal gecacht
// wurde. Und gecacht war vor 1171 ein Gerät des HAUPT-Kontos: das Profil bekam
// den rohen Server-Stand und wählte quer über die Trennungsgrenze. Ein
// abgespaltenes Profil ist sein eigenes Hauptgerät.
const ELECTED = "aregoland_elected_main_device";
store.set(ELECTED, SIBLING);                                  // Alt-Stand: fremdes Gerät
answer = [row(SELF, { is_separated: true })];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF, "abgespaltenes Profil ist sein eigenes Hauptgerät (kein fremdes)");

store.delete(ELECTED);
answer = [row(SELF), row(SIBLING)];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF || store.get(ELECTED) === SIBLING,
  "normaler Cluster wählt weiterhin aus seinen eigenen Geräten");

// Die GEMISCHTE Antwort (1174d): eigene abgespaltene Zeile UND Zeilen des
// Haupt-Kontos. Der `missing`-Riegel aus 3c lässt sie durch — die eigene Zeile
// steht ja drin. Läuft die Wahl danach über die ROHE Liste, überspringt
// `electMainDeviceId` die eigene Zeile als `isSeparated` und wählt quer über die
// Trennungsgrenze. Darum stellt der Aufrufer die Cluster-Frage VOR der Wahl,
// wörtlich wie `readOwnClusterDevices`.
store.set(ELECTED, SELF);
answer = [row(SELF, { is_separated: true }), row(SIBLING), row(FOREIGN)];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF,
  "abgespalten: fremde Zeilen in derselben Antwort ändern die Wahl nicht");

store.set(ELECTED, SIBLING); // Alt-Stand aus der Zeit vor dem Zuschnitt
answer = [row(SELF, { is_separated: true }), row(SIBLING)];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF,
  "abgespalten: gemischte Antwort heilt einen alten fremden Wahl-Eintrag");

// Gegenrichtung: ein NORMALES Gerät nimmt eine abgespaltene Zeile nicht als
// Kandidat, auch wenn sie die älteste ist.
store.delete(ELECTED);
answer = [
  row(SELF, { created_at: "2026-06-01T00:00:00.000Z" }),
  row(SIBLING, { is_separated: true, created_at: "2025-01-01T00:00:00.000Z" }),
];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF, "normal: abgespaltene Zeile ist kein Kandidat");

// ── 3c. Wahl-Cache bei einer Antwort ohne den eigenen Eintrag (1174a) ───────
// Dieselbe Regel wie für die anderen Leser (2.7.14): eine Antwort, in der das
// eigene Gerät fehlt, ist keine Wahrheit über die eigenen Geschwister — also
// auch kein Grund, die Wahl umzuschreiben. `recordElectedMainDevice` prüfte das
// nur im „kein Kandidat"-Zweig; fand `electMainDeviceId` einen Kandidaten, wurde
// gecacht, ohne dass das eigene Gerät in der Antwort stehen musste. Über unseren
// Server ist das seit 1171 nicht mehr auslösbar (er gibt einem fremden Aufrufer
// eine leere Liste) — es ist der zweite Riegel (S12): die Wahl darf nicht davon
// abhängen, dass der Server sich richtig verhält. Und sie läuft bei JEDEM
// Registry-Abruf mit.
store.set(ELECTED, SELF);
answer = [row(FOREIGN)];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF, "missing: fremder Cluster schreibt die Wahl nicht um");

store.set(ELECTED, SELF);
answer = [row(SIBLING)]; // eigenes Gerät entfernt, Geschwister steht noch drin
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF, "missing: entferntes Gerät behält seine gecachte Wahl");

store.set(ELECTED, SIBLING);
answer = null; // Funkloch
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SIBLING, "unanswered: keine Antwort ändert die Wahl nicht (S10)");

// Der Riegel darf die echte Wahl nicht lähmen: steht das eigene Gerät drin,
// wird weiterhin frisch gerechnet und ein alter Wert überschrieben.
store.set(ELECTED, FOREIGN);
answer = [row(SELF), row(SIBLING)];
await identity.listLinkedDevices();
ok(store.get(ELECTED) === SELF, "listed: die Wahl wird weiterhin frisch gerechnet");
store.delete(ELECTED);

// 1174a: `getMyMainDevice()` ist weg — sie hatte keinen Aufrufer, die
// Hauptgerät-Rolle läuft überall über `UserIdentity.isMainDevice`.
ok(identity.getMyMainDevice === undefined, "kein zweiter Weg zur Hauptgerät-Frage");

// ── 4. Echter Wegwerf-Ort: pruneUnlinked (account-devices.ts) ────────────────
const devices = await import("../src/app/lib/account-devices.ts");

const seedRoster = () => store.set("aregoland_account_devices", JSON.stringify({
  [SELF]: { deviceId: SELF, publicKeyJwk: {}, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" },
  [SIBLING]: { deviceId: SIBLING, publicKeyJwk: {}, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" },
}));
const rosterIds = () => devices.getAccountRoster().map((d) => d.deviceId).sort().join();
// pruneUnlinked ist privat und läuft asynchron in initAccountDevices an; einmal
// verdrahtet bleibt es verdrahtet, darum je Fall frisch importieren.
const runPrune = async ({ schrumpft = false } = {}) => {
  const vorher = rosterIds();
  const fresh = await import(`../src/app/lib/account-devices.ts?case=${Math.random()}`);
  fresh.initAccountDevices();
  if (schrumpft) {
    // Waits on the prune changing the roster, not a fixed 50 ms: under gate load the clock lost (2585).
    const bis = Date.now() + 10_000;
    while (rosterIds() === vorher && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  } else {
    // Fixed wait on purpose: absence check — the roster may not shrink in this window.
    await new Promise((r) => setTimeout(r, 50));
  }
};

// Der schädliche Fall ist eine Antwort über einen FREMDEN Cluster: eigenes Gerät
// entfernt UND der Hash trägt inzwischen andere Geräte (1108a, Konto-Übernahme).
// Ohne den Riegel steht kein Geschwister mehr in `allowed` → es fliegt raus.
seedRoster();
answer = [row(FOREIGN)];
await runPrune();
ok(rosterIds() === [SELF, SIBLING].sort().join(),
  "missing: Geschwister bleiben im Roster (kein stiller Rauswurf der eigenen Geräte)");

// Reines Entfernen dieses Geräts (Geschwister unverändert) darf ebenfalls nichts ändern.
seedRoster();
answer = [row(SIBLING)];
await runPrune();
ok(rosterIds() === [SELF, SIBLING].sort().join(), "missing: einfaches Entfernen ändert den Roster nicht");

seedRoster();
answer = null; // Funkloch
await runPrune();
ok(rosterIds() === [SELF, SIBLING].sort().join(), "unanswered: keine Antwort verkleinert nichts (S10)");

seedRoster();
answer = [row(SELF)]; // Geschwister wirklich entfernt, eigenes Gerät steht drin
await runPrune({ schrumpft: true });
ok(rosterIds() === SELF, "listed: echtes Entfernen wirkt weiterhin (634a/744 bleibt)");

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
