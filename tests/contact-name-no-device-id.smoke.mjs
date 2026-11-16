// Support #110 (Forgejo): In „Termin anfragen“ → Empfänger standen zwei
// Kontakte mit ihrer rohen GERÄTE-KENNUNG als Name in der Liste.
//
// Ursache lag NICHT in der Anzeige, sondern in den Daten: jeder Anlege-Weg
// (Kurzcode, QR, Kontakt-Link, Sym-Pairing, contact_reverse, Familien-Sync,
// Verwalter-Freigabe, Anwesenheit, Geräte-Abgleich) übernimmt `displayName` roh
// aus dem Paket der Gegenseite. Ein Konto ohne gesetzten Namen trug vor 961
// seine eigene Kennung in genau diesem Feld und schickte sie so mit — beim
// Empfänger landete sie im Kontakt-Speicher und blieb dort stehen. Zwei Wege
// setzten sie sogar selbst als letzte Notlösung ein (`… || fc.deviceId`).
//
// Die Kennung ist eine interne Routing-Adresse und steht nirgends in der
// Oberfläche (1101a); die sichtbare Kennung eines Menschen ist die AL-ID.
//
// Geprüft wird die Eigenschaft, nicht die Formulierung:
//   1) Kontakt mit Kennung im Namensfeld → wird beim Speichern abgeräumt, und
//      zwar auf ALLEN Wegen (auch dem Geräte-Abgleich)
//   2) Bestandskontakte werden beim Lesen einmalig geheilt (S15) — sonst
//      profitierte nur ein NEU angelegter Kontakt vom Fix und Aras' Liste bliebe
//      wie sie ist
//   3) Ein echter Name wird nie angefasst
//   4) Die Anzeige-Kaskade liefert danach die AL-ID, sonst einen sprechenden
//      Platzhalter — nie die Kennung, auch nicht gekürzt
//   5) Ein mitgereister Namens-Schnappschuss, der selbst die Kennung ist, wird
//      verworfen (die Gegenseite kann auf altem Stand sein)
//
// Gegenprobe vor dem Eintragen ins Gate (Quelltext gebrochen, jedes Mal wie
// erwartet rot, zurückgebaut wieder grün):
//   • `displayableContactName` gibt den Namen unverändert zurück → 9 rot
//     (alles unter 1) und 2), inklusive der Anzeige aus dem Speicher).
//   • Nur `healDeviceIdNames` stillgelegt (das Speichern bleibt sauber) → 3 rot:
//     genau die Bestands-Fälle unter 2) — das ist der gemeldete Fall.
//   • Die Prüfung ohne `isDeviceId` (nur `name === deviceId`) → 3 rot: eine
//     FREMDE Kennung als Name bliebe stehen, und der Nachtrage-Weg nähme sie an.
//
// Läuft als:  npx tsx tests/contact-name-no-device-id.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const CONTACTS_KEY = "aregoland_contacts";

// Echte Geräte-Kennungen — genau die Formen, die `isDeviceId` erkennt.
const ME = "aa11bb22cc33";
const NAMED = "dd44ee55ff66";        // Kontakt mit echtem Namen
const NAMELESS = "371232d2f46b78a001c0ed10";  // 24-stellig, wie im Ticket
const WITH_AL = "b5be0a4b7703a94bc432e2e8";   // wie im Ticket, aber mit AL-ID
const LEGACY = "AC-1A2B-3C4D-5E6F";  // altes Kennungs-Format

localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: ME, displayName: "Aras", publicKeyJwk: {},
}));

const { saveContact, loadContacts, updateContactDisplayName, clearContactDisplayName } =
  await import("../src/app/auth/contacts.ts");
const { resolvePeerLabel, resolvePeerName } = await import("../src/app/lib/app-helpers.ts");
const { isDeviceId } = await import("../src/app/auth/crypto.ts");
const { default: i18n } = await import("../src/i18n/i18n.ts");
// Seit Card 0.30 wird die Sprache nachgeladen; der Test misst deutschen Text.
await i18n.changeLanguage("de");
const UNKNOWN = i18n.t("menschen.unknownLabel");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const contact = (deviceId, displayName, extra = {}) => ({
  deviceId, displayName, publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z", ...extra,
});
const stored = (deviceId) => loadContacts().find((c) => c.deviceId === deviceId);
const rawStored = (deviceId) =>
  JSON.parse(localStorage.getItem(CONTACTS_KEY) ?? "[]").find((c) => c.deviceId === deviceId);

console.log("── 1) Beim Speichern: die Kennung wird kein Name ──");
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));

  saveContact(contact(NAMED, "Mia Laptop"));
  saveContact(contact(NAMELESS, NAMELESS));
  saveContact(contact(WITH_AL, WITH_AL, { alId: "AL-XY7Q" }));
  saveContact(contact(LEGACY, LEGACY));
  // Eine FREMDE Kennung als „Name“ ist genauso wenig ein Name — die Prüfung
  // hängt an der FORM des Wertes, nicht am Vergleich mit der eigenen Kennung.
  saveContact(contact("77dd88ee99ff", NAMELESS));

  ok(stored(NAMED).displayName === "Mia Laptop", "echter Name wird unverändert gespeichert");
  ok(stored(NAMELESS).displayName === "", "eigene Kennung im Namensfeld → leerer Name");
  ok(stored(LEGACY).displayName === "", "altes AC-Format ebenfalls");
  ok(stored("77dd88ee99ff").displayName === "", "fremde Kennung als „Name“ ebenfalls");
  ok(stored(WITH_AL).alId === "AL-XY7Q", "die AL-ID bleibt in ihrem eigenen Feld erhalten");
  ok(stored(WITH_AL).displayName !== "AL-XY7Q",
    "die AL-ID rutscht NICHT ins Namensfeld (sie schlüge sonst einen später gelernten echten Namen)");
  // Der Wert geht per Geräte-Abgleich an die eigenen Geräte — auch dort sauber.
  ok(!isDeviceId(rawStored(NAMELESS).displayName ?? ""), "auch im gespeicherten Datensatz keine Kennung");

  ok(updateContactDisplayName(NAMED, NAMELESS) === false,
    "Nachtragen eines Namens nimmt keine Kennung an");
  ok(stored(NAMED).displayName === "Mia Laptop", "und lässt den vorhandenen echten Namen stehen");
  ok(updateContactDisplayName(NAMELESS, "Onkel Ben") === true, "ein ECHTER Name wird nachgetragen");
  ok(stored(NAMELESS).displayName === "Onkel Ben", "und steht danach im Kontakt");
}

console.log("\n── 2) Bestand wird geheilt (S15) ──");
{
  // Genau der gemeldete Zustand: die Kontakte liegen schon so im Speicher.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([
    contact(NAMELESS, NAMELESS),
    contact(WITH_AL, WITH_AL, { alId: "AL-XY7Q" }),
    contact(NAMED, "Mia Laptop"),
  ]));

  ok(stored(NAMELESS).displayName === "", "Bestandskontakt: Kennung fliegt beim Lesen aus dem Namen");
  ok(stored(WITH_AL).displayName === "", "Bestandskontakt mit AL-ID: ebenso");
  ok(stored(NAMED).displayName === "Mia Laptop", "echter Name überlebt die Heilung");
  ok(!isDeviceId(rawStored(NAMELESS).displayName ?? ""), "auch der gespeicherte Datensatz ist danach sauber");

  // `loadContacts` läuft sehr oft (jede Liste, jeder Picker) — nach dem ersten
  // Mal ist nichts mehr zu heilen, also darf nichts mehr geschrieben werden.
  writes = 0;
  loadContacts(); loadContacts(); loadContacts();
  ok(writes === 0, "geheilt wird genau einmal, nicht bei jedem Lesen");
}

console.log("\n── 3) Anzeige: AL-ID, sonst Platzhalter — nie die Kennung ──");
{
  ok(resolvePeerLabel(WITH_AL) === "AL-XY7Q", "kein Name, aber AL-ID → die lesbare AL-ID");
  ok(resolvePeerLabel(NAMELESS) === UNKNOWN, "kein Name und keine AL-ID → sprechender Platzhalter");
  ok(resolvePeerLabel(NAMED) === "Mia Laptop", "echter Name → der Name");
  ok(resolvePeerLabel("77dd88ee99ff") === UNKNOWN, "wildfremde Kennung ohne jede Quelle → Platzhalter");
  for (const id of [NAMELESS, WITH_AL, "77dd88ee99ff"]) {
    const shown = resolvePeerLabel(id);
    ok(shown !== id, `Ergebnis für ${id.slice(0, 6)}… ist nie die Kennung selbst`);
    ok(!shown.startsWith(id.slice(0, 8)), `… und auch nicht ihr Anfang (die frühere id.slice(0, 8)-Notlösung)`);
  }
}

console.log("\n── 4) Mitgereister Schnappschuss ──");
{
  // Der Name, den ein Paket mitbringt (Termin-Anfrage, Antwort, Einladung), ist
  // ungeprüft: die Gegenseite kann auf altem Stand sein und ihre Kennung senden.
  ok(resolvePeerLabel(NAMELESS, NAMELESS) === UNKNOWN,
    "Kennung als Schnappschuss → verworfen, Platzhalter statt Kennung");
  ok(resolvePeerLabel(WITH_AL, WITH_AL) === "AL-XY7Q",
    "Kennung als Schnappschuss, aber AL-ID bekannt → die AL-ID");
  ok(resolvePeerLabel(NAMELESS, "Onkel Ben") === "Onkel Ben",
    "echter Schnappschuss wird genommen (die Gegenseite kennt ihren Namen am besten)");
  ok(resolvePeerLabel(NAMELESS, "   ") === UNKNOWN, "Leerraum ist kein Name");
  ok(resolvePeerName(NAMELESS, NAMELESS) === UNKNOWN,
    "dasselbe für die teilbare Fassung (die reist mit und darf keine Kennung tragen)");
}

console.log("\n── 5) Profil gelöscht (2822i, 4.24): der geteilte Name geht mit ──");
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));
  saveContact(contact(WITH_AL, "Prüf-B2", { alId: "AL-XY7Q" }));
  saveContact(contact(NAMELESS, "Prüf-C"));
  ok(clearContactDisplayName(WITH_AL) === true, "Löschung räumt den gespeicherten Namen");
  ok(stored(WITH_AL).displayName === "", "danach steht kein Name mehr im Kontakt");
  ok(resolvePeerLabel(WITH_AL) === "AL-XY7Q", "die Anzeige fällt auf die AL-ID zurück, nicht auf den alten Namen");
  ok(clearContactDisplayName(WITH_AL) === false, "ein zweites Mal ist nichts zu räumen");
  ok(stored(NAMELESS).displayName === "Prüf-C", "andere Kontakte bleiben unberührt");
}

console.log("\n── 6) AL-ID im Namensfeld (3336): der geteilte Name gewinnt ──");
{
  // Termin erstellen zeigte alle Kontakte nur als AL-ID: Familien-Sync und
  // contact_reverse legten sie mangels Namen ins Namensfeld, und dieser
  // Schnappschuss schlug den geteilten Profil-Namen, den Menschen längst zeigte.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([contact(WITH_AL, "AL-XY7Q", { alId: "AL-XY7Q" })]));
  ok(stored(WITH_AL).displayName === "", "Bestand: AL-ID fliegt beim Lesen aus dem Namensfeld");
  saveContact(contact(NAMELESS, "AL-ABCD", { alId: "AL-ABCD" }));
  ok(stored(NAMELESS).displayName === "", "Speichern: AL-ID wird kein Name");
  localStorage.setItem("aregoland_shared_contact_profiles", JSON.stringify({
    [WITH_AL]: { displayName: "Lena Berg", firstName: "Lena", lastName: "Berg", updatedAt: "2026-01-02T00:00:00.000Z" },
  }));
  ok(resolvePeerLabel(WITH_AL, stored(WITH_AL).displayName) === "Lena Berg",
    "Picker-Zeile: Vor-/Nachname aus dem geteilten Profil statt AL-ID");
  ok(resolvePeerLabel(WITH_AL, "AL-XY7Q") === "Lena Berg",
    "alter Einladungs-Schnappschuss mit der AL-ID → der geteilte Name");
  ok(resolvePeerLabel(NAMELESS, "AL-ABCD") === "AL-ABCD", "ohne Namen bleibt die AL-ID die Notlösung");
  ok(updateContactDisplayName(WITH_AL, "AL-XY7Q") === false, "Nachtragen nimmt die AL-ID nicht als Namen an");
}

console.log("\n── 7) Gruppen-Mitglied ohne Kontakt (2837e): der Listen-Name statt „Unbekannt“ ──");
{
  // Die Zusage eines Mit-Mitglieds zu einem Kreis-Termin bringt keinen Namen
  // mit; es ist kein Kontakt. Die Mitglieder-Liste der gemeinsamen Gruppe kennt
  // ihn aber — „Unbekannt“ wäre dort eine falsche Aussage.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: {} }));
  const gruppen = await import("../src/app/lib/menschen-group-members.ts");
  const CO = "c0c0c0c0c0c0c0c0c0c0c0c0";
  gruppen.saveGroupMeta({ id: "grp-2837", name: "Prüf-Gruppe", createdAt: "2026-01-01T00:00:00.000Z" });
  gruppen.saveGroupMembers("grp-2837", [
    { deviceId: ME, displayName: "Aras", role: "owner" },
    { deviceId: CO, displayName: "Prüf-B", role: "member" },
  ]);
  ok(resolvePeerLabel(CO) === "Prüf-B", "kein Kontakt, kein Schnappschuss → der Name aus der Mitglieder-Liste");
  ok(resolvePeerLabel(CO, "Bea") === "Bea", "ein mitgereister echter Name bleibt vorn");
  ok(resolvePeerLabel(NAMELESS) === UNKNOWN, "wer in keiner Liste steht, bleibt beim Platzhalter");
  ok(resolvePeerName(CO) === UNKNOWN, "die teilbare Fassung bleibt unberührt (nur die Anzeige liest die Liste)");
}

console.log("\n── 8) Seine geteilte Einladung in Menschen (4938n, P87): die Zeile wie das Blatt ──");
{
  // Ein Mit-Mitglied ohne Kontakt teilt einen Termin; die Abfrage nennt ihn
  // (`pendingShareText` → `resolvePeerLabel`). Die Zeile „Geteilt" in Menschen
  // stand dagegen auf „Unbekannt" — sie nimmt jetzt denselben Listen-Namen.
  const CO = "c0c0c0c0c0c0c0c0c0c0c0c0";
  const { PENDING_SHARES_KEY } = await import("../src/app/lib/share-consent.ts");
  localStorage.setItem(PENDING_SHARES_KEY, JSON.stringify([
    { id: "event:ev-4938", kind: "event", objectId: "ev-4938", fromDeviceId: CO, fromName: "", title: "Prüf-Gruppe", receivedAt: Date.now(), payload: {} },
  ]));
  const { buildMenschenEntries } = await import("../src/app/lib/menschen.ts");
  const row = buildMenschenEntries().find((e) => e.id === CO);
  ok(row?.pendingShare === true, "die Abfrage steht als Zeile „Geteilt“ in Menschen");
  ok(row?.name === "Prüf-B", `die Zeile trägt den Namen aus der Mitglieder-Liste (ist: ${row?.name})`);
  localStorage.setItem(PENDING_SHARES_KEY, JSON.stringify([
    { id: "event:ev-4938b", kind: "event", objectId: "ev-4938b", fromDeviceId: NAMELESS, fromName: "", title: "Prüf-Nein", receivedAt: Date.now(), payload: {} },
  ]));
  const fremd = buildMenschenEntries().find((e) => e.id === NAMELESS);
  ok(fremd?.name === UNKNOWN, "wer in keiner Liste steht, bleibt „Unbekannt“");
}

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
