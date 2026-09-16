// Support #89 (Forgejo): Im Mitglieder-Tab eines Hauses standen frisch
// aufgenommene Mitglieder mit ihrer rohen GERÄTE-ID im Namens-Feld.
//
// Ursache: `memberDisplayName` fiel auf `member.deviceId` zurück, und der
// Roster-Eintrag trägt sehr oft keinen brauchbaren Namen —
//   • `identity.displayName` fällt bei namenloser Konto-Erstellung selbst auf die
//     Geräte-ID zurück und reist so durch die Beitritts-Anfrage,
//   • eine Anfrage von einem privaten Konto kommt ganz ohne Namen an
//     (`user_name: ''`, kein Verzeichnis-Eintrag — spaces-api 374),
//   • und der Aufnahme-Pfad schrieb `req.user_name || req.user_id` in den Roster,
//     schickte die ID also per Sync auch noch an alle anderen Mitglieder weiter.
//
// Regel (439k/711, Forgejo #23/#59, jetzt auch fürs Haus): Die rohe Geräte-ID
// erscheint NIE als Anzeigename. Erst mein lokaler Spitzname (0.1.60), dann der
// Haus-Name, dann die lokale Kaskade
// (verknüpftes Kind → Kontakt → geteiltes Profil → Chat → AL-ID), sonst der
// Platzhalter „Unbekannt" — und `known: false`, damit die Oberfläche die Kennung
// als solche BESCHRIFTET danebenschreiben kann (zwei namenlose Mitglieder
// müssen unterscheidbar bleiben).
//
// Läuft als:  npx tsx tests/space-member-name.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Echte 12-stellige Hex-Geräte-IDs — genau die Form, die `isDeviceId` erkennt.
const ME = "aa11bb22cc33";
const KNOWN_CONTACT = "dd44ee55ff66";
const AL_ID_ONLY = "1122334455aa";
const STRANGER = "99aa88bb77cc";

localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: ME,
  // Namenloses Konto: der Anzeigename IST die Geräte-ID (auth/identity.ts).
  displayName: ME,
  publicKeyJwk: {},
}));
localStorage.setItem("aregoland_al_id", "AL-MEIN");
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: KNOWN_CONTACT, displayName: "Frau Schmidt", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
  // Kontakt ohne echten Namen, aber mit lesbarer AL-ID.
  { deviceId: AL_ID_ONLY, displayName: AL_ID_ONLY, publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z", alId: "AL-XY7Q" },
]));

const { memberDisplayName, memberNameInfo } = await import("../src/app/lib/spaces-domain.ts");
const { default: i18n } = await import("../src/i18n/i18n.ts");
// Seit Card 0.30 wird die Sprache NACHGELADEN, und ohne gemerkte Wahl startet
// die App in der Sprachwahl (Card 0.31) — ganz ohne Sprachdatei. Der Test misst
// deutsche Texte, also fordert er Deutsch auch an; sonst stünde in UNKNOWN der
// Notbehelf aus dem Schlüsselnamen und der Test vergliche zwei Platzhalter.
await i18n.changeLanguage("de");

const UNKNOWN = i18n.t("menschen.unknownLabel");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

console.log("\n── Haus-Name gewinnt ──");
{
  const info = memberNameInfo({ deviceId: STRANGER, displayName: "Herr Meier" });
  ok(info.name === "Herr Meier", "echter Haus-Name wird angezeigt");
  ok(info.known === true, "echter Name gilt als bekannt");
}

console.log("\n── Geräte-ID im Namens-Feld (der gemeldete Fehler) ──");
{
  // Genau der Roster-Eintrag, den der alte Aufnahme-Pfad erzeugte:
  // displayName === deviceId, weil `req.user_name` leer war.
  const info = memberNameInfo({ deviceId: STRANGER, displayName: STRANGER });
  ok(info.name !== STRANGER, "rohe Geräte-ID erscheint NICHT als Name");
  ok(info.name === UNKNOWN, "stattdessen der Platzhalter „Unbekannt\"");
  ok(info.known === false, "known=false — die Oberfläche schreibt die Kennung dazu");
}
{
  const info = memberNameInfo({ deviceId: STRANGER, displayName: "" });
  ok(info.name !== STRANGER, "auch bei LEEREM Namens-Feld keine rohe Geräte-ID");
  ok(info.known === false, "leeres Namens-Feld → known=false");
}

console.log("\n── Auflösung über die lokalen Quellen ──");
{
  const info = memberNameInfo({ deviceId: KNOWN_CONTACT, displayName: KNOWN_CONTACT });
  ok(info.name === "Frau Schmidt", "Name aus den Kontakten wird genommen");
  ok(info.known === true, "aufgelöster Kontakt-Name gilt als bekannt");
}
{
  const info = memberNameInfo({ deviceId: AL_ID_ONLY, displayName: "" });
  ok(info.name === "AL-XY7Q", "ohne echten Namen die lesbare AL-ID statt der Geräte-ID");
  ok(info.known === true, "AL-ID gilt als anzeigbar");
}

console.log("\n── Eigener Eintrag ──");
{
  // Eigenes namenloses Konto: der Resolver darf nicht die eigene Geräte-ID zeigen.
  const info = memberNameInfo({ deviceId: ME, displayName: ME });
  ok(info.name === "AL-MEIN", "eigenes namenloses Konto zeigt die eigene AL-ID");
  ok(info.known === true, "eigene AL-ID gilt als bekannt");
}

console.log("\n── memberDisplayName bleibt der schlanke Aufruf ──");
{
  ok(memberDisplayName({ deviceId: KNOWN_CONTACT, displayName: KNOWN_CONTACT }) === "Frau Schmidt",
    "memberDisplayName liefert denselben Namen wie memberNameInfo");
  ok(memberDisplayName({ deviceId: STRANGER, displayName: STRANGER }) !== STRANGER,
    "memberDisplayName gibt nie die rohe Geräte-ID zurück");
}

console.log("\n── Merker veraltet nicht ──");
{
  // Der Merker in `memberNameInfo` spart die vier localStorage-Töpfe innerhalb
  // EINES Render-Durchlaufs. Er darf einen inzwischen bekannten Namen nicht
  // festhalten — nach dem nächsten Microtask muss die Kaskade wieder laufen.
  const NEU = "abcabc123123";
  ok(memberNameInfo({ deviceId: NEU, displayName: "" }).known === false,
    "vorher: kein Name bekannt");
  const contacts = JSON.parse(localStorage.getItem("aregoland_contacts"));
  contacts.push({ deviceId: NEU, displayName: "Herr Neu", publicKeyJwk: {}, addedAt: "2026-02-01T00:00:00.000Z" });
  localStorage.setItem("aregoland_contacts", JSON.stringify(contacts));
  await Promise.resolve();
  ok(memberNameInfo({ deviceId: NEU, displayName: "" }).name === "Herr Neu",
    "nach dem Microtask greift der neue Kontakt-Name (kein hängender Merker)");
}

console.log("\n── Mein Spitzname schlägt den Haus-Namen (0.1.60) ──");
{
  // Der scharfe Fall braucht BEIDES: einen echten Haus-Namen des Mitglieds UND
  // meinen lokalen Spitznamen. Mit nur einem von beiden misst der Fall die
  // Reihenfolge nicht (0.1.60, letzter Absatz vor „Überall").
  const NICKED = "c0ffee123456";
  localStorage.setItem("aregoland_contact_notes", JSON.stringify({ [NICKED]: { nickname: "Tante Rita" } }));
  await Promise.resolve();
  ok(memberNameInfo({ deviceId: NICKED, displayName: "Rita" }).name === "Tante Rita",
    "mein Spitzname steht vor dem Namen, den das Mitglied selbst trägt");
  localStorage.removeItem("aregoland_contact_notes");
  await Promise.resolve();
  ok(memberNameInfo({ deviceId: NICKED, displayName: "Rita" }).name === "Rita",
    "ohne Spitzname gilt wieder der Haus-Name");
}

console.log("\n── Sortierung nach Namen (Mitglieder-Tab) ──");
{
  // Der Tab sortiert über den AUFGELÖSTEN Namen. Vorher sortierte er über die
  // rohe ID — namenlose Mitglieder landeten nach ihrem Hex-Präfix irgendwo
  // zwischen den echten Namen.
  const roster = [
    { deviceId: STRANGER, displayName: STRANGER },
    { deviceId: KNOWN_CONTACT, displayName: KNOWN_CONTACT },
    { deviceId: "0000ffff1111", displayName: "Anton" },
  ];
  const sorted = roster
    .map((m) => memberNameInfo(m).name)
    .sort((a, b) => a.localeCompare(b));
  ok(sorted[0] === "Anton" && sorted[1] === "Frau Schmidt" && sorted[2] === UNKNOWN,
    "alphabetisch über die angezeigten Namen, Unbekannte hinten");
}

console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) ROT.`);
process.exit(failed === 0 ? 0 : 1);
