// Aufgabe 538o — Unit-Tests für die Personen-Gruppierung (mehrere Geräte EINER
// Person als EINE Person). Deckt drei Schichten ab:
//
//   • person-identity.buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" }): Union-Find über die geteilten Geräte-
//     Listen — zwei Geräte einer Person ergeben EINE Gruppe; kanonische ID =
//     Hauptgerät (sonst kleinste ID); transitiver Zusammenschluss über mehrere
//     Listen; unbekannte ID bleibt für sich.
//   • menschen.buildMenschenEntries(): zwei Chats/Kontakte derselben Person
//     fallen zu EINEM Eintrag zusammen (Aras' Bug „ich sehe dich doppelt"),
//     Zähler (ungelesen/verpasst) werden summiert; eine fremde Person bleibt
//     getrennt; der Ein-Geräte-Pfad ohne geteilte Liste bleibt unverändert.
//   • call-targets.resolveCallTargets(): der Anruf-Fan-out trifft ALLE Geräte der
//     Person (Aras' Bug „nur ein Gerät klingelt"), auch wenn unter der bekannten
//     ID keine Liste empfangen wurde, ein anderes Gerät der Person seine aber
//     teilte — seit 1561 aber nur ueber eine BEGLAUBIGTE Liste. Beides steht in
//     Abschnitt 5 nebeneinander; die Sende-Seite selbst haengt in
//     `delivery-targets.smoke.mjs`.
//
// Alle Module lesen ausschließlich aus localStorage — der Test stellt einen
// localStorage-Ersatz + die nötigen Browser-Globals und seedet pro Szenario.
//
// Läuft als:  npx tsx tests/person-identity.smoke.mjs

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

const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");
// 1561: `resolvePersonId`/`getPersonDevices` gibt es nicht mehr — zwei Tueren zum
// vollen Index, die ihre Fassung nicht nannten (ueber `getPersonDevices` zog der
// 1:1-Anruf-Fan-out seine Ziele). Der Lauf prueft dieselben Fragen ueber den
// ausdruecklich gebauten Index.
const FULL = { provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" };
const resolvePersonId = (id) => (id ? buildPersonIndex(FULL).personIdOf(id) : id);
const getPersonDevices = (id) => (id ? buildPersonIndex(FULL).devicesOf(id) : []);
const { buildMenschenEntries } = await import("../src/app/lib/menschen.ts");
const { resolveCallTargets } = await import("../src/app/lib/call-targets.ts");
// 1606m: echte Kryptographie fuer den einen Fall, der einen BELEG braucht.
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}
function seed(data) {
  store.clear();
  for (const [k, v] of Object.entries(data)) localStorage.setItem(k, JSON.stringify(v));
}
const byId = (entries, id) => entries.find((e) => e.id === id);

const K = {
  chats: "aregoland_chats",
  callLog: "aregoland_call_log",
  contacts: "aregoland_contacts",
  rosters: "aregoland_contact_device_rosters",
};

// Geräte-IDs bewusst so wählen, dass die kleinste NICHT das Hauptgerät ist —
// so prüft sich, dass der Hauptgerät-Marker den Vertreter bestimmt, nicht die ID.
const PHONE = "zzz-phone";   // Hauptgerät
const PC = "aaa-pc";      // Zweitgerät (lexikografisch kleiner)
const STRANGER = "mmm-bob";

function roster(knownId, devices, updatedAt = "2026-01-01T00:00:00.000Z") {
  return { [knownId]: { devices, updatedAt } };
}
// Eine WIRKLICH beglaubigte Liste — echte Schluessel, echte Unterschrift, echter
// Empfangs-Weg. Der Nachbau (`attested: [...]` in den Speicher) geht seit 1606m
// nicht mehr; die Begruendung steht im Helfer, der seit 1606y geteilt ist.
const { attestedAccount } = await import("./harness/attested-roster.mjs");
const attestedPerson = async () => {
  const { main, second, msg } = await attestedAccount("2026-01-01T00:00:00.000Z");
  return { phone: main, pc: second, msg };
};

const dev = (deviceId, isMain) => ({ deviceId, publicKeyJwk: {}, isMain, updatedAt: "2026-01-01T00:00:00.000Z" });

// ── 1. person-identity: Gruppierung ──────────────────────────────────────────
console.log("\n── person-identity: Gruppierung ──");
{
  seed({ [K.rosters]: roster(PHONE, [dev(PHONE, true), dev(PC, false)]) });

  // Beide Geräte → dieselbe kanonische Personen-ID (= Hauptgerät, nicht kleinste ID).
  eq(resolvePersonId(PHONE), PHONE, "Hauptgerät ist seine eigene Personen-ID");
  eq(resolvePersonId(PC), PHONE, "Zweitgerät mappt auf das Hauptgerät als Personen-ID");

  const devices = getPersonDevices(PC).map((d) => d.deviceId).sort();
  eq(devices, [PC, PHONE].sort(), "devicesOf liefert beide Geräte der Person");

  // Eine unbekannte/fremde ID bleibt für sich.
  eq(resolvePersonId(STRANGER), STRANGER, "unbekannte ID bleibt eigene Person");
  eq(getPersonDevices(STRANGER).map((d) => d.deviceId), [STRANGER], "unbekannte ID hat nur sich selbst");
}

// ── 2. person-identity: transitiver Zusammenschluss über zwei Listen ─────────
console.log("\n── person-identity: transitiv über mehrere Listen ──");
{
  const THIRD = "kkk-tablet";
  // Liste unter PHONE kennt {PHONE, PC}; Liste unter PC kennt {PHONE, PC, THIRD}. Über
  // PC verbunden müssen alle drei eine Person sein. Beide sind attestiert (eigene
  // Liste geteilt) → das 691-Veto verlangt gegenseitiges Listen; genau so liefert die
  // echte `getAccountRoster()` die VOLLE Konto-Liste (ein Gerät listet alle Geschwister).
  // THIRD ist NICHT attestiert (nur in PCs Liste) → wird über die Einzel-Behauptung
  // von PC angeschlossen (538o) und erreicht PHONE transitiv.
  seed({
    [K.rosters]: {
      ...roster(PHONE, [dev(PHONE, true), dev(PC, false)]),
      ...roster(PC, [dev(PHONE, true), dev(PC, false), dev(THIRD, false)]),
    },
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  const pid = idx.personIdOf(THIRD);
  eq(pid, PHONE, "drittes Gerät landet transitiv beim Hauptgerät");
  eq(idx.devicesOf(THIRD).map((d) => d.deviceId).sort(), [PC, PHONE, THIRD].sort(), "alle drei Geräte = eine Person");
}

// ── 3. menschen: zwei Geräte einer Person = EIN Eintrag ──────────────────────
//
// 1650 — GEFALTET WIRD NUR NOCH AUF BELEGTER ZUGEHOERIGKEIT. Bis dahin nahm
// `collapsePersons` den VOLLEN Index, mit der Begruendung „reine Anzeige — eine
// falsche Faltung ist aergerlich, nicht gefaehrlich". Der Satz stimmte woertlich
// und war trotzdem falsch: die Faltung entscheidet, WELCHER von zwei ECHTEN
// Kontakten die Zeile ist, und an der Zeilen-Kennung haengt Chat und Anruf
// (`handleMenschenOpenChat`/`handleMenschenStartCall` nehmen `entry.id`). Der
// Angriff dazu steht unten als eigener Abschnitt.
//
// 538o bleibt dort, wo es hingehoert: mit einer BEGLAUBIGTEN Liste faltet die
// Liste unveraendert. Der Nachbau (`attested` in den Speicher legen) geht seit
// 1606m nicht mehr — darum echte Schluessel, echte Unterschrift, echter
// Empfangs-Weg, wie in Abschnitt 5.
console.log("\n── menschen: Geräte-Faltung ──");
{
  const echt = await attestedPerson();
  store.clear();
  ok(await handleIncomingDeviceRoster(echt.phone.deviceId, echt.msg),
     "Vorbedingung: die ECHTE beglaubigte Liste kommt an");
  ok(getAttestedContactDevices(echt.phone.deviceId).length === 2,
     "Vorbedingung: und sie belegt BEIDE Geräte");
  // Nach dem Empfang setzen, nicht per seed() — das raeumt den Speicher und
  // damit die gerade angekommene Liste.
  localStorage.setItem(K.contacts, JSON.stringify([
    { deviceId: echt.phone.deviceId, displayName: "Aras", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: echt.pc.deviceId, displayName: "Aras", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  localStorage.setItem(K.chats, JSON.stringify([
    { id: echt.phone.deviceId, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "vom Handy", sortKey: 2000, unreadCount: 1, roomId: "" },
    { id: echt.pc.deviceId, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "vom PC", sortKey: 3000, unreadCount: 2, roomId: "" },
  ]));

  const entries = buildMenschenEntries().filter((e) => e.kind === "person");
  eq(entries.length, 1, "zwei BELEGTE Geräte → genau ein Person-Eintrag");
  const e = entries[0];
  eq(e.id, echt.phone.deviceId, "zusammengeführter Eintrag trägt die Hauptgerät-ID");
  eq(e.unreadCount, 3, "ungelesene Zähler beider Geräte summiert (1+2)");
  eq(e.lastActivity?.timestamp, 3000, "letzte Aktivität = die jüngere der beiden");
}

// ── 3b. menschen: der PREIS der Enge — und was er NICHT kostet (1650) ────────
// Eine UNBEGLAUBIGTE Liste faltet nicht mehr. Das ist der benannte Preis
// (**P14**): dieselbe Person erscheint als ZWEI Zeilen. Was ausdruecklich NICHT
// passiert: dass eine Zeile verschwindet oder ihre Zaehler woandershin wandern.
{
  seed({
    [K.chats]: [
      { id: PHONE, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "vom Handy", sortKey: 2000, unreadCount: 1, roomId: "" },
      { id: PC, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "vom PC", sortKey: 3000, unreadCount: 2, roomId: "" },
    ],
    [K.rosters]: roster(PHONE, [dev(PHONE, true), dev(PC, false)]),
  });
  const persons = buildMenschenEntries().filter((e) => e.kind === "person");
  eq(persons.length, 2, "unbeglaubigte Liste faltet NICHT mehr — zwei ehrliche Zeilen (1650)");
  ok(byId(persons, PHONE)?.unreadCount === 1 && byId(persons, PC)?.unreadCount === 2,
     "und beide Zeilen behalten ihren eigenen Zähler — nichts wandert, nichts verschwindet");
}

// ── 3c. menschen: die Faltung folgt keiner fremden Behauptung mehr (1650) ────
// DER GEMESSENE ANGRIFF (Tester, 1650, Verfassung V1'). Mallory schreibt Beas
// STILLES Zweitgeraet in seine EIGENE Liste — Beas eigene Liste kennt es
// ohnehin, also lief die Vereinigung transitiv: BEA ~ BEA2 ~ MALLORY. Ergebnis
// vor 1650: aus zwei Zeilen wurde EINE, Beas Zeile war weg (**P14**), und die
// verbleibende trug Beas Ungelesen-Zaehler und Beas Vorschau bei MALLORYS
// Kennung — also beim Handlungs-Ziel des Behauptenden.
//
// Die Kennungen sind mit Absicht so gewaehlt, dass MALLORY der Vertreter wuerde:
// beide sind in ihrer je eigenen Liste Hauptgeraet, dann entscheidet die
// kleinere Kennung — und die ist ein Schluessel-Fingerabdruck, den ein Angreifer
// wuerfeln kann, bis sie kleiner ist. Der Angriff ist also gesteuert, nicht
// zufaellig.
{
  const MALLORY = "aaa-mallory", BEA = "zzz-bea", BEA2 = "mmm-bea2";
  seed({
    [K.contacts]: [
      { deviceId: BEA, displayName: "Bea", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
      { deviceId: MALLORY, displayName: "Mallory", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
    ],
    [K.chats]: [
      { id: BEA, name: "Bea", avatarUrl: "", isGroup: false, lastMessage: "Bis morgen!", sortKey: 3000, unreadCount: 2, roomId: "" },
      { id: MALLORY, name: "Mallory", avatarUrl: "", isGroup: false, lastMessage: "", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.rosters]: {
      ...roster(BEA, [dev(BEA, true), dev(BEA2, false)]),
      ...roster(MALLORY, [dev(MALLORY, true), dev(BEA2, false)]),
    },
  });

  // Gegenprobe zuerst: der Angriff ist ueberhaupt hergestellt — im VOLLEN Index
  // (Anzeige/Zuordnung, unveraendert) sind Bea und Mallory eine Person. Ohne
  // diese Zeile saehe ein misslungener Aufbau genauso gruen aus wie ein
  // haltender Riegel.
  const voll = buildPersonIndex(FULL);
  eq(voll.personIdOf(BEA), voll.personIdOf(MALLORY),
     "Gegenprobe: im vollen Index vereint die Behauptung Bea und Mallory");

  const persons = buildMenschenEntries().filter((e) => e.kind === "person");
  eq(persons.length, 2, "die Behauptung faltet die Menschen-Liste NICHT mehr");
  const bea = byId(persons, BEA);
  ok(!!bea, "Beas Zeile ist noch da — sie verschwindet nicht (P14)");
  ok(bea?.unreadCount === 2 && bea?.lastActivity?.preview === "Bis morgen!",
     "Beas Ungelesen-Zähler und Vorschau hängen an BEAS Kennung");
  const mal = byId(persons, MALLORY);
  ok(mal?.unreadCount === 0 && !mal?.lastActivity?.preview,
     "Mallorys Zeile trägt nichts von Bea");
}

// ── 4. menschen: fremde Person bleibt getrennt; Ein-Geräte-Pfad unverändert ──
console.log("\n── menschen: keine Über-Faltung ──");
{
  // Mit BELEGTER Liste — sonst prueft dieser Abschnitt seit 1650 gar nichts
  // mehr: ohne Beleg bleiben die Zeilen ohnehin getrennt, und „keine
  // Ueber-Faltung" waere trivial wahr.
  const echt = await attestedPerson();
  store.clear();
  ok(await handleIncomingDeviceRoster(echt.phone.deviceId, echt.msg),
     "Vorbedingung: die beglaubigte Liste liegt vor");
  localStorage.setItem(K.chats, JSON.stringify([
    { id: echt.phone.deviceId, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "hi", sortKey: 2000, unreadCount: 1, roomId: "" },
    { id: echt.pc.deviceId, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "hi", sortKey: 2500, unreadCount: 1, roomId: "" },
    { id: STRANGER, name: "Bob", avatarUrl: "", isGroup: false, lastMessage: "moin", sortKey: 1000, unreadCount: 5, roomId: "" },
  ]));
  const persons = buildMenschenEntries().filter((e) => e.kind === "person");
  eq(persons.length, 2, "Aras (2 Geräte) + Bob (fremd) = zwei Einträge");
  const bob = byId(persons, STRANGER);
  ok(bob && bob.unreadCount === 5, "fremde Person bleibt eigenständig und unverändert");
}
{
  // Ganz ohne geteilte Liste: jeder Chat bleibt sein eigener Eintrag (Regression-Schutz).
  seed({
    [K.chats]: [
      { id: PHONE, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "hi", sortKey: 2000, unreadCount: 1, roomId: "" },
      { id: PC, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "hi", sortKey: 2500, unreadCount: 1, roomId: "" },
    ],
  });
  const persons = buildMenschenEntries().filter((e) => e.kind === "person");
  eq(persons.length, 2, "ohne geteilte Liste bleibt jedes Gerät ein eigener Eintrag");
}

// ── 5. call-targets: Fan-out trifft alle Geräte der Person ───────────────────
console.log("\n── call-targets: Anruf-Fan-out ──");
{
  const ME = "ggg-me";
  // Anruf an das Zweitgerät PC; die Person-Liste wurde unter PHONE empfangen. Der
  // Fan-out muss trotzdem BEIDE Geräte (PC + PHONE) als Ziel haben. 538o gilt
  // unveraendert — es haengt seit 1561 nur an einer BEGLAUBIGTEN Liste.
  // Echte Beglaubigung, echter Empfangs-Weg (1606m — nachbauen geht nicht mehr).
  const echt = await attestedPerson();
  store.clear();
  ok(await handleIncomingDeviceRoster(echt.phone.deviceId, echt.msg),
     "Vorbedingung: die ECHTE beglaubigte Liste kommt an");
  ok(getAttestedContactDevices(echt.phone.deviceId).length === 2,
     "Vorbedingung: und sie belegt BEIDE Geräte");
  const targets = resolveCallTargets(ME, echt.pc.deviceId).map((t) => t.deviceId).sort();
  eq(targets, [echt.pc.deviceId, echt.phone.deviceId].sort(),
     "Fan-out trifft alle Geräte der Person, auch quer zur empfangenen Liste");

  // 1561 — DER UNTERSCHIED, den diese Aufgabe gemacht hat. Dieselbe Liste OHNE
  // Beglaubigung faechert nicht mehr auf: `resolveCallTargets` speist den
  // ausgehenden Anruf UND (ueber `message-fanout`) jede 1:1-Nachricht und jede
  // Datei, und eine unbeglaubigte Liste ist eine Behauptung — wer sich
  // hineinschreibt, bekaeme den Klingelton und die Nachrichten (**S13**).
  // Bis 1561 stand hier die Zeile darueber MIT `roster(...)`, also mit der
  // unbeglaubigten Liste; genau das war der Befund.
  seed({ [K.rosters]: roster(PHONE, [dev(PHONE, true), dev(PC, false)]) });
  const claimed = resolveCallTargets(ME, PC).map((t) => t.deviceId);
  eq(claimed, [PC], "unbeglaubigte Liste faechert NICHT auf — nur das adressierte Gerät (1561)");
  // Und die Gegenprobe dazu, damit die Zeile darueber nicht bloss „nichts
  // gefunden" heisst: fuer die ANZEIGE gilt dieselbe Liste weiter.
  eq(buildPersonIndex(FULL).devicesOf(PC).map((d) => d.deviceId).sort(), [PC, PHONE].sort(),
     "Gegenprobe: fuer die Anzeige faltet dieselbe unbeglaubigte Liste weiter");

  // Ohne Liste: genau das bekannte Gerät (heutiges Verhalten, keine Regression).
  seed({});
  const single = resolveCallTargets(ME, PC).map((t) => t.deviceId);
  eq(single, [PC], "ohne geteilte Liste bleibt es beim einen bekannten Ziel");
}

console.log(failed === 0 ? "\nAlle Tests grün." : `\n${failed} Test(s) FEHLGESCHLAGEN.`);
process.exit(failed === 0 ? 0 : 1);
