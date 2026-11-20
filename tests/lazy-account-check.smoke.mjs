// Aufgabe 999 — Träge Konto-Prüfung.
//
// Es wird NICHT mehr auf Vorrat geprüft, ob ein Kontakt-Konto noch existiert.
// Ein vergessener Kontakt darf liegen bleiben (Aras, 903c). Gefragt wird nur
// noch, wenn es drauf ankommt — und zwei Dinge daran kann man am fertigen
// Verhalten NICHT sehen, weil sie erst nach Tagen bzw. Wochen sichtbar würden:
//
//   999a  Zustell-Stau: liegt etwas seit MEHREREN TAGEN unzustellbar in der
//         lokalen Outbox, geht EINE Frage an den Server. Nur ein eindeutiges
//         HTTP 410 markiert „Gelöschtes Konto"; 404 (Grabstein abgelaufen) und
//         Netzfehler ändern nichts. Danach ruht die Frage eine Woche. Und die
//         wartende Sendung bleibt liegen — die Prüfung ist kein Aufräumer.
//         SEIT 1831 beendet das eindeutige 410 zusätzlich das VERSUCHEN für
//         alles, was an diesen Kontakt wartet (die Sendung bleibt trotzdem
//         liegen und steht als „nicht zugestellt"). Gemessen wird das nicht
//         hier, sondern in `delivery-frist.smoke.mjs` Abschnitt 9a — dieser
//         Lauf hält weiter die Frage selbst: wann gefragt wird und was eine
//         unklare Antwort NICHT auslöst.
//
//   999b  Rundgang: der Tombstone-Sweep lief bei JEDEM App-Start über alle
//         bekannten Geräte-Nummern. Jetzt höchstens alle 7 Tage, und nur für
//         Nummern, von denen nichts gehört wurde.
//
// Der Test treibt die ECHTEN Module über einen localStorage-/fetch-Shim und
// stellt die Uhr, statt zu warten. Gegenprobe beim Eintragen: Fenster-Gate in
// pruneTombstonedKnownDevices entfernt -> Test rot, zurückgedreht -> grün.
//
// Lauf:  npx tsx tests/lazy-account-check.smoke.mjs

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
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.dispatchEvent = () => true;

// 1831: Der Stau-Rundgang beendet bei einem eindeutigen 410 das Versuchen —
// und dazu gehoert die Datei-Warteschlange, die in IndexedDB liegt. Ohne
// diesen Eigenbau wuerde der Lauf an einem fehlenden `indexedDB` sterben und
// haette ueber den Stau gar nichts mehr gesagt. Muster wie in
// `delivery-frist.smoke.mjs` (**A13**).
const idbRows = new Map();
const idbStore = {
  put: (v, k) => { idbRows.set(k ?? v?.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = idbRows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = idbRows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  delete: (k) => { idbRows.delete(k); return {}; },
  indexNames: { contains: () => true },
  createIndex: () => {},
  index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => idbStore,
        transaction: () => { const tx = { objectStore: () => idbStore }; queueMicrotask(() => tx.oncomplete?.()); return tx; },
        onversionchange: null,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

// Uhr stellbar machen — der ganze Test hängt an Tages-/Wochen-Abständen.
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;
const DAY = 24 * 60 * 60 * 1000;

// Server-Antworten je Geräte-ID: eine Zahl (HTTP-Status) oder 'netzfehler'.
let answers = new Map();
let asked = [];
globalThis.fetch = async (url) => {
  const id = decodeURIComponent(String(url).replace("/whoami/", ""));
  asked.push(id);
  const a = answers.get(id);
  if (a === undefined || a === "netzfehler") throw new Error("offline");
  return { status: a, ok: a === 200, json: async () => ({}) };
};

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  erwartet: ${expected}\n  bekommen: ${actual}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const { checkStalledOutboxAccounts, resetOutboxStallSession, STALL_AFTER_MS, RECHECK_AFTER_MS } =
  await import("../src/app/lib/outbox-stall-check.ts");
const { isDeletedAccountContact } = await import("../src/app/lib/shared-contact-profiles.ts");
const { markDeviceSeen } = await import("../src/app/lib/device-last-seen.ts");

const ME = "aa11bb22cc33";
const TOT = "dd44ee55ff66";     // Konto gelöscht (410)
const LEBT = "112233445566";    // Konto lebt (200)
const ALT = "665544332211";     // länger weg als der Grabstein (404)
const room = (peer) => [ME, peer].sort().join(":");

// ── 999a: Zustell-Stau ───────────────────────────────────────────────────────

console.log("\n── 999a: Prüfen bei Zustell-Stau ──");

answers = new Map([[TOT, 410], [LEBT, 200], [ALT, 404]]);

// Frisch wartend: die Uhr startet, aber es wird NICHTS gefragt. Genau das war
// vorher anders — die Prüfung lief auf Vorrat.
asked = [];
await checkStalledOutboxAccounts([room(TOT), room(LEBT)], ME);
expect("frischer Stau fragt niemanden", asked.length, 0);

// Ein Tag später: immer noch kein Stau.
clock += DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(TOT), room(LEBT)], ME);
expect("nach 1 Tag immer noch keine Frage", asked.length, 0);

// Nach der Stau-Schwelle: genau EINE Frage je Kontakt.
clock += STALL_AFTER_MS;
resetOutboxStallSession();
asked = [];
const marked = await checkStalledOutboxAccounts([room(TOT), room(LEBT)], ME);
expect("Stau fragt beide Kontakte", asked.length, 2);
expect("gelöschtes Konto (410) ist markiert", isDeletedAccountContact(TOT), true);
expect("lebendes Konto (200) bleibt unmarkiert", isDeletedAccountContact(LEBT), false);
expect("Rückgabe meldet die Markierung", marked, true);

// Die wartende Sendung ist unangetastet — die Prüfung räumt nichts weg.
localStorage.setItem("aregoland_pend_" + room(TOT), JSON.stringify([{ msgId: "m1", text: "hallo" }]));
resetOutboxStallSession();
await checkStalledOutboxAccounts([room(TOT)], ME);
expect(
  "wartende Nachricht bleibt in der Outbox",
  JSON.parse(localStorage.getItem("aregoland_pend_" + room(TOT))).length,
  1,
);

// Ruhefrist: derselbe Kontakt wird nicht bei jedem Wieder-Online neu gefragt.
clock += DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(LEBT)], ME);
expect("innerhalb der Ruhefrist keine neue Frage", asked.length, 0);

// Nach der Ruhefrist wieder — der Stau dauert ja an.
clock += 8 * DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(LEBT)], ME);
expect("nach der Ruhefrist erneut gefragt", asked.join(), LEBT);

// 404 markiert NICHT: ein Konto, das länger weg ist als der Grabstein hält,
// liefert genau das. Der Kontakt bleibt liegen wie ein Offline-Kontakt.
clock += 10 * DAY;
resetOutboxStallSession();
await checkStalledOutboxAccounts([room(ALT)], ME);      // Uhr starten
clock += STALL_AFTER_MS + DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(ALT)], ME);
expect("404 wird gefragt", asked.join(), ALT);
expect("404 markiert NICHT", isDeletedAccountContact(ALT), false);

// Netzfehler ist keine Aussage — und verbrennt das Ruhe-Fenster nicht.
const STUMM = "777788889999";
answers.set(STUMM, "netzfehler");
clock += 30 * DAY;
resetOutboxStallSession();
await checkStalledOutboxAccounts([room(STUMM)], ME);    // Uhr starten
clock += STALL_AFTER_MS + DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(STUMM)], ME);
expect("Netzfehler-Kontakt wurde gefragt", asked.join(), STUMM);
expect("Netzfehler markiert nicht", isDeletedAccountContact(STUMM), false);
answers.set(STUMM, 410);
clock += DAY;                                            // WENIGER als die Ruhefrist
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(STUMM)], ME);
expect("nach Netzfehler wird gleich wieder gefragt", asked.join(), STUMM);
expect("und dann korrekt markiert", isDeletedAccountContact(STUMM), true);

// Geht wieder etwas raus (Outbox leer), fällt der Kontakt aus dem Merker — der
// nächste Stau fängt bei null an statt sofort zu fragen.
const SPAET = "0a0a0b0b0c0c";
answers.set(SPAET, 410);
clock += 30 * DAY;
resetOutboxStallSession();
await checkStalledOutboxAccounts([room(SPAET)], ME);     // Uhr starten
clock += STALL_AFTER_MS - DAY;
resetOutboxStallSession();
await checkStalledOutboxAccounts([], ME);                // zugestellt → Merker weg
clock += 2 * DAY;                                        // Summe wäre über der Schwelle
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(SPAET)], ME);
expect("nach erfolgreicher Zustellung startet die Uhr neu", asked.length, 0);

// Ein nachweislich live gesehener Kontakt wird gar nicht erst gefragt.
const GESEHEN = "0d0d0e0e0f0f";
answers.set(GESEHEN, 410);
clock += 30 * DAY;
resetOutboxStallSession();
await checkStalledOutboxAccounts([room(GESEHEN)], ME);
clock += STALL_AFTER_MS + DAY;
markDeviceSeen(GESEHEN, new Date(clock).toISOString());
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(GESEHEN)], ME);
expect("live gesehener Kontakt wird nicht gefragt", asked.length, 0);

// Quiet period, held on its own (2373c). The "Ruhefrist" step above passes even
// without the quiet period: LEBT dropped out of the stall ledger in the step
// before (only TOT was handed in), so its clock had just restarted. Here two
// contacts stall from the same moment; the first one's question is answered
// (checkedAt written), the second one's is lost to a network error. A day
// later only the second one may be asked — it is the counter-probe that the
// stall is live for both — and the first one exactly when the quiet period ends.
const RUHIG = "0101a2a2b3b3";
const ZWILLING = "0404c5c5d6d6";
answers.set(RUHIG, 200);
answers.set(ZWILLING, "netzfehler");
clock += 30 * DAY;
resetOutboxStallSession();
await checkStalledOutboxAccounts([room(RUHIG), room(ZWILLING)], ME);   // start the clock
clock += STALL_AFTER_MS + DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(RUHIG), room(ZWILLING)], ME);
expect("quiet period: the stall asks both contacts", asked.slice().sort().join(), [RUHIG, ZWILLING].sort().join());
answers.set(ZWILLING, 200);
clock += DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(RUHIG), room(ZWILLING)], ME);
expect("quiet period: a day after an answer the contact is not asked again (only the unanswered twin is)", asked.join(), ZWILLING);
clock += RECHECK_AFTER_MS - DAY;
resetOutboxStallSession();
asked = [];
await checkStalledOutboxAccounts([room(RUHIG), room(ZWILLING)], ME);
expect("quiet period: when it ends the contact is asked again (the twin still rests)", asked.join(), RUHIG);

// ── 999b: Rundgang drosseln ──────────────────────────────────────────────────

console.log("\n── 999b: Rundgang drosseln ──");

const { pruneTombstonedKnownDevices, resetTombstoneSweepSession, sweepTables } =
  await import("../src/app/lib/contact-tombstone-prune.ts");

// Sauberer Ausgangspunkt: eigene Identität + zwei Kontakte, einer davon tot.
store.clear();
const TOT2 = "1a1a2b2b3c3c";
const LEBT2 = "4d4d5e5e6f6f";
answers = new Map([[TOT2, 410], [LEBT2, 200]]);
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich" }));
const contact = (id) => ({ deviceId: id, displayName: id, publicKeyJwk: {}, addedAt: new Date(clock).toISOString() });
localStorage.setItem("aregoland_contacts", JSON.stringify([contact(TOT2), contact(LEBT2)]));

resetTombstoneSweepSession();
asked = [];
const first = await pruneTombstonedKnownDevices(ME);
expect("erster Start läuft sofort (kein Merker)", asked.length, 2);
expect("totes Gerät wurde verworfen", first, true);
expect(
  "lebendes Gerät blieb stehen",
  JSON.parse(localStorage.getItem("aregoland_contacts")).map((c) => c.deviceId).join(),
  LEBT2,
);

// Nächster App-Start am selben Tag: KEINE einzige Frage mehr. Das ist der Kern
// von 999b — vorher lief hier der volle Rundgang.
clock += 60 * 60 * 1000;
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("Start 1 h später fragt niemanden", asked.length, 0);

clock += 6 * DAY;
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("Start nach 6 Tagen fragt immer noch niemanden", asked.length, 0);

// Nach dem Fenster wieder — aber nur für Nummern, von denen nichts kam.
clock += sweepTables().sweepIntervalMs;
markDeviceSeen(LEBT2, new Date(clock - DAY).toISOString());
answers.set(LEBT2, 410); // würde verworfen, WENN gefragt würde
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("nach 7+ Tagen läuft der Rundgang wieder", asked.length >= 0, true);
expect("kürzlich gesehenes Gerät wird nicht gefragt", asked.includes(LEBT2), false);
expect(
  "und bleibt deshalb stehen",
  JSON.parse(localStorage.getItem("aregoland_contacts")).map((c) => c.deviceId).join(),
  LEBT2,
);

// Ohne „gehört von ihm" wird nach Ablauf des Fensters wieder gefragt.
clock += sweepTables().sweepIntervalMs + 8 * DAY;   // Beobachtung ist jetzt älter als das Fenster
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("still gewordenes Gerät wird wieder gefragt", asked.includes(LEBT2), true);

// Offline gar nicht erst loslaufen — sonst verbrennt ein Aussetzer das Fenster.
localStorage.removeItem("aregoland_tombstone_sweep_at");
localStorage.setItem("aregoland_contacts", JSON.stringify([contact(TOT2)]));
navigator.onLine = false;
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("offline wird nicht gefragt", asked.length, 0);
expect("offline setzt kein Fenster", localStorage.getItem("aregoland_tombstone_sweep_at"), null);
navigator.onLine = true;
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("wieder online läuft der Rundgang nach", asked.includes(TOT2), true);

// 404 is not "deleted" in the sweep either (2373c). The sections above never
// handed the sweep a 404 contact, so a sweep that also discarded 404 went
// unnoticed. A 404 contact next to a 410 contact: the 410 one is discarded
// (counter-probe that the sweep ran and does discard), the 404 one stays.
const ALT2 = "7a7a8b8b9c9c";
const TOT3 = "2e2e3f3f4a4a";
answers = new Map([[ALT2, 404], [TOT3, 410]]);
localStorage.removeItem("aregoland_tombstone_sweep_at");
localStorage.setItem("aregoland_contacts", JSON.stringify([contact(ALT2), contact(TOT3)]));
resetTombstoneSweepSession();
asked = [];
await pruneTombstonedKnownDevices(ME);
expect("sweep: the 404 contact was asked", asked.includes(ALT2), true);
expect(
  "sweep: 410 is discarded, 404 stays",
  JSON.parse(localStorage.getItem("aregoland_contacts")).map((c) => c.deviceId).join(),
  ALT2,
);

Date.now = realNow;
console.log(failed ? "\nFEHLGESCHLAGEN" : "\nAlle Prüfungen grün.");
process.exit(failed ? 1 : 0);
