// Unit-Tests für den Einstellungs-Sammler (diagnostics.ts, getSettingsInfo/buildSettingsBlock).
//
// Der Sammler legt die Schalter-Stellungen des Nutzers einem Support-Anliegen bei.
// Drei Zusagen müssen dabei halten, und alle drei sind still brechbar:
//
//   • POSITIV-LISTE: Nur ausbuchstabierte Zeilen gehen mit. Der Test füllt den
//     Speicher mit realistischen Einstellungen, in denen überall Kennungen und
//     Freitext mit drinstecken (Haus-Namen, Cloud-Konto, eigene Kachel-
//     Beschriftung, EUDI-Hash, Geräte-ID) und prüft, dass KEINE davon im Block
//     auftaucht. Reißt jemand später einen Negativ-Filter ein oder gibt ein
//     ganzes Objekt aus, fällt genau das hier auf.
//   • NUR DER WERT, NIE DAS WER/WARUM: Eine Zeile ist Label + Wert, sonst nichts.
//     Auch eine vom Verwalter gesperrte Einstellung steht mit ihrem Wert drin —
//     sie SOLL drinstehen, denn genau sie erklärt „bei mir geht Anrufen nicht".
//     Kein „gesperrt", kein „vom Verwalter", kein „(Standard)".
//   • KEIN KIND ERKENNBAR: Aus dem Block darf sich nicht ablesen lassen, ob das
//     Konto einem Kind gehört. Das Heikle ist nicht der Wert, sondern die
//     STRUKTUR — eine Zeile, die nur bei Kindern (oder nur bei Erwachsenen)
//     auftaucht, verrät genauso viel wie ihr Inhalt. Der Test vergleicht darum
//     den ganzen Zeilen-Aufbau Kind gegen Erwachsen.
//
// Läuft als:  npx tsx tests/settings-info.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
// `navigator` ist in Node nur lesbar — überschreiben geht nur per defineProperty.
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36", onLine: true },
  configurable: true,
});

const { getSettingsInfo, buildSettingsBlock, SETTINGS_INFO_MARKER } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const put = (k, v) => store.set(k, typeof v === "string" ? v : JSON.stringify(v));
const rowFor = (rows, label) => rows.find((r) => r.label === label);

// ── Gift-Werte: alles, was NIE mitgehen darf ────────────────────────────────
// Jeder String hier steckt gleich in einer Einstellung, die der Sammler anfasst.
const POISON = {
  deviceId: "dev-9f3a71c4e5",
  alId: "AL-7KQ2XZ",
  displayName: "Mia Beispiel",
  nickname: "Miaus",
  spaceName: "Familie Beispiel — Zuhause",
  spaceId: "space-abc123",
  contactId: "dev-kontakt-4711",
  cloudAccount: "mia@beispiel.de",
  cloudUrl: "https://cloud.beispiel.de/remote.php/dav",
  cloudBucket: "aregoland-mia-backup",
  tileLabel: "Mias Lieblingskacheln",
  eudiHash: "8f14e45fceea167a5a36dedd4bea2543",
  themeName: "Mias Abendfarben",
};

// ── Speicher füllen: realistisches Gerät, teils bewusst umgestellt ──────────
put("aregoland_identity", { deviceId: POISON.deviceId, is_child: false, displayName: POISON.displayName, nickname: POISON.nickname });
put("aregoland_al_id", POISON.alId);
// Nachrichten AUS, Ton AUS — genau der Fall, für den es den Sammler gibt.
put("aregoland_notifications", { messages: false, sounds: false });
put("aregoland_push_triggers", { task_member_done: false });
put("aregoland_spaces", [
  { id: POISON.spaceId, name: POISON.spaceName, members: [{ id: POISON.contactId, name: POISON.displayName }] },
  { id: "space-def456", name: "Sportverein", members: [] },
]);
put("aregoland_room_floating", { [POISON.spaceId]: { showInMenschen: true, notifications: "muted", modeChosen: true } });
put("aregoland_network_helper", { [POISON.spaceId]: { enabled: true, mobileData: true } });
put("aregoland_allow_links", "1");
put("aregoland_discoverable", "true");
put("aregoland_discoverable_fields", { alId: true, firstName: true, lastName: false, nickname: false });
put("aregoland_privacy_visibility", { personal: "none", address: "custom", addressCats: ["family"], contact: "custom", social: "all" });
put("aregoland_fsk", { level: 16, verified: true, method: "eudi", eudiHash: POISON.eudiHash });
put("aregoland_cloud_backup_enabled", "true");
put("aregoland_cloud_index_providers", [
  { id: "account:1", provider: "nextcloud", label: POISON.cloudAccount, config: { url: POISON.cloudUrl, bucket: POISON.cloudBucket } },
]);
put(`aregoland.storage.limit.v1.${POISON.deviceId}`, String(5 * 1024 * 1024 * 1024));
put("aregoland_language", "de");
put("aregoland_dark_mode", "false");
put("aregoland_theme", { fontSize: "large", reduceMotion: true });
put("aregoland_theme_profiles", [{ id: "t1", name: POISON.themeName, config: {} }]);
put("aregoland_start_screen", "menschen");
put(`aregoland.dashboard.tiles.v1.${POISON.deviceId}`, [
  { id: "menschen", visible: true, customLabel: POISON.tileLabel },
  { id: "money", visible: false, customLabel: POISON.tileLabel },
  { id: "diary", visible: false },
]);
put("aregoland_guardian_approved", [POISON.contactId]);

const rows = getSettingsInfo();
const block = buildSettingsBlock();

// ── 1. Keine einzige Kennung, kein Freitext im Block ────────────────────────
for (const [name, value] of Object.entries(POISON)) {
  ok(!block.includes(value), `Gift-Wert bleibt draußen: ${name}`);
}

// ── 2. Die Schalter-Stellungen stehen wirklich drin ─────────────────────────
ok(block.startsWith(SETTINGS_INFO_MARKER), "Block beginnt mit dem Marker");
ok(rowFor(rows, "Nachrichten")?.value === "aus", "Nachrichten: aus wird gemeldet");
ok(rowFor(rows, "Ton")?.value === "aus", "Ton: aus wird gemeldet");
ok(rowFor(rows, "Weck-Meldung je Art")?.value === "alle an", "Weck-Arten unangetastet → alle an");
ok(rowFor(rows, "Push-Trigger (Aufgaben & Listen)")?.value === "aus: Aufgabe erledigt", "Push-Trigger nennt nur den ausgeschalteten");
ok(rowFor(rows, "Erscheinungsbild")?.value === "hell", "Erscheinungsbild wird gemeldet");
ok(rowFor(rows, "Schriftgröße")?.value === "groß", "Schriftgröße auf deutsch");
ok(rowFor(rows, "Startbildschirm")?.value === "Menschen", "Startbildschirm auf deutsch");
ok(rowFor(rows, "Speicher-Limit")?.value === "5 GB", "Speicher-Limit lesbar");
ok(rowFor(rows, "Wolke-Anbieter-Art")?.value === "Nextcloud", "Nur die Anbieter-Art, nicht das Konto");
ok(rowFor(rows, "Ausgeblendete Module")?.value === "Geld, Tagebuch", "Ausgeblendete Module mit festem Modul-Namen");

// ── 3. Häuser nur als ANZAHL, nie welche ────────────────────────────────────
ok(rowFor(rows, "Häuser stummgeschaltet")?.value === "1 von 2", "Stumme Häuser nur als Anzahl");
ok(rowFor(rows, "Netzwerk-Helfer aktiv")?.value === "in 1 Haus", "Netzwerk-Helfer nur als Anzahl");
ok(rowFor(rows, "Mobilfunk-Relay erlaubt")?.value === "in 1 Haus", "Mobilfunk-Relay nur als Anzahl");

// ── 4. Nur Label + Wert — kein Warum ────────────────────────────────────────
// Aras (959g): „Diese einstellung ist an/aus. Wer oder warum oder wie sollte uns
// doch egal sein." Also weder eine Standard-Marke noch ein Sperr-Hinweis.
ok(rows.every((r) => !("isDefault" in r)), "Zeilen tragen keine Standard-Marke mehr");
for (const zusatz of ["(Standard)", "gesperrt", "vom Verwalter"]) {
  ok(!block.includes(zusatz), `Kein Warum im Block: ${zusatz}`);
}
ok(
  block.split("\n").filter((l) => !l.startsWith("—") && !l.startsWith("═")).every((l) => /^[^:]+: .+$/.test(l)),
  "Jede Zeile ist genau Label + Wert",
);

// ── 5. Leerer Speicher: erlaubende Werte, kein Absturz ──────────────────────
store.clear();
const emptyRows = getSettingsInfo();
const emptyBlock = buildSettingsBlock();
ok(emptyRows.length > 0, "Leerer Speicher liefert trotzdem die volle Liste");
ok(emptyBlock.includes("Häuser stummgeschaltet: 0 von 0"), "Ohne Häuser: 0 von 0");
ok(emptyBlock.includes("Speicher-Limit: unbegrenzt"), "Ohne Limit: unbegrenzt");
// Die Werte, die ein Verwalter setzen kann, stehen auch ohne jede Vorgabe da —
// dann eben erlaubend. Sonst wäre ihre Anwesenheit selbst ein Kind-Hinweis.
ok(rowFor(emptyRows, "Anrufen erlaubt")?.value === "an", "Ohne Vorgabe: Anrufen erlaubt an");
ok(rowFor(emptyRows, "Welt")?.value === "an", "Ohne Vorgabe: Welt an");
ok(rowFor(emptyRows, "Gefällt-mir")?.value === "an", "Ohne Vorgabe: Gefällt-mir an");

// ── 6. Gesperrte Werte sichtbar, Konto-Typ nicht ───────────────────────────
// Aras (959g): „Wir sehen doch alle Einstellungen also alles was auch ein
// Verwalter gesperrt hat … für uns sollte das einfach als Neutral aussehen."
// Also beides zugleich: die Werte MÜSSEN da sein, der Konto-Typ darf es nicht.
const asAccount = (identity, extra = {}) => {
  store.clear();
  put("aregoland_identity", identity);
  put("aregoland_notifications", { messages: false });
  put("aregoland_spaces", [{ id: "s-1", name: POISON.spaceName }]);
  for (const [k, v] of Object.entries(extra)) put(k, v);
  return { rows: getSettingsInfo(), block: buildSettingsBlock() };
};

const adult = asAccount({ deviceId: POISON.deviceId, is_child: false });
// Ein Kind mit allem, was ein Verwalter sperren kann.
const child = asAccount(
  { deviceId: POISON.deviceId, is_child: true, guardians: [{ id: POISON.contactId, name: POISON.displayName }] },
  {
    aregoland_fsk: { level: 6, verified: true, method: "parent" },
    aregoland_child_world_mode: "off",
    aregoland_child_room_likes: "false",
    aregoland_child_settings: { calls_enabled: false, visibleSpaceIds: [POISON.spaceId] },
  },
);

// (a) Die Sperren sind SICHTBAR — genau das braucht der Support, um zu sagen
//     „diese Einstellung muss an sein".
ok(rowFor(child.rows, "Anrufen erlaubt")?.value === "aus", "Gesperrte Anrufe stehen als aus im Block");
ok(rowFor(child.rows, "Welt")?.value === "aus", "Abgeschaltete Welt steht als aus im Block");
ok(rowFor(child.rows, "Gefällt-mir")?.value === "aus", "Gesperrtes Gefällt-mir steht als aus im Block");
ok(rowFor(child.rows, "Links erlauben")?.value === "aus", "Gesperrte Links stehen als aus im Block");
// Zwischenstufe der Welt bleibt eine eigene Aussage — „an" oder „aus" wäre falsch.
const limited = asAccount(
  { deviceId: POISON.deviceId, is_child: true, guardians: [{ id: POISON.contactId }] },
  { aregoland_fsk: { level: 6 }, aregoland_child_world_mode: "limited" },
);
ok(rowFor(limited.rows, "Welt")?.value === "eingeschränkt", "Eingeschränkte Welt wird als solche gemeldet");

// (b) Aber ohne jedes Wer/Warum.
// „Verwalter" nicht als blosses Wort pruefen: „Familie/Verwalter" ist eine
// legitime Weck-Meldungs-Art und stuende im Block, sobald jemand sie ausschaltet.
for (const zusatz of ["gesperrt", "vom Verwalter", "(Standard)", "Kind-Konto", "FSK"]) {
  ok(!child.block.includes(zusatz), `Kein Warum beim Kind-Konto: ${zusatz}`);
}

// (c) Und der Aufbau ist derselbe wie beim Erwachsenen — sonst verriete schon die
//     Anwesenheit einer Zeile den Konto-Typ.
const shape = (rows) => rows.map((r) => `${r.group}|${r.label}`).join("\n");
ok(shape(child.rows) === shape(adult.rows), "Kind und Erwachsener haben denselben Zeilen-Aufbau");
ok(
  child.block.split("\n").filter((l) => l.startsWith("— ")).join() ===
    adult.block.split("\n").filter((l) => l.startsWith("— ")).join(),
  "Kind und Erwachsener haben dieselben Gruppen",
);
// Beim Erwachsenen stehen dieselben Zeilen erlaubend da — die Zeile selbst ist
// also kein Hinweis, nur ihr Wert.
ok(rowFor(adult.rows, "Anrufen erlaubt")?.value === "an", "Beim Erwachsenen: Anrufen erlaubt an");
ok(rowFor(adult.rows, "Welt")?.value === "an", "Beim Erwachsenen: Welt an");

// (d) Und weiterhin keine Kennungen — auch nicht die des Verwalters.
for (const [name, value] of Object.entries(POISON)) {
  ok(!child.block.includes(value), `Kind-Konto — Gift-Wert bleibt draußen: ${name}`);
}

// ── 7. Prototyp-Schlüssel im Speicher: Text, kein Objekt/keine Funktion ─────
// Ein gespeichertes "__proto__"/"constructor" trifft bei einem direkten
// Tabellen-Zugriff die Prototyp-Kette. Das Ergebnis wäre ein Objekt bzw. eine
// Funktion — in der Werte-Liste des Support-Chats ein Absturz ("Objects are not
// valid as a React child"), also genau dort, wo der Nutzer sein Problem melden
// will. Die Positiv-Listen müssen über hasOwnProperty gehen.
for (const evil of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
  store.clear();
  put("aregoland_identity", { deviceId: POISON.deviceId, is_child: false });
  put("aregoland_start_screen", evil);
  put("aregoland_theme", { fontSize: evil });
  put("aregoland_privacy_visibility", { personal: evil });
  put("aregoland_cloud_index_providers", [{ id: "a", provider: evil }]);
  put(`aregoland.dashboard.tiles.v1.${POISON.deviceId}`, [{ id: evil, visible: false }]);
  const evilRows = getSettingsInfo();
  ok(
    evilRows.every((r) => typeof r.value === "string" && typeof r.label === "string"),
    `Prototyp-Schlüssel "${evil}": jede Zeile bleibt Text`,
  );
  const evilBlock = buildSettingsBlock();
  ok(!evilBlock.includes("[object Object]"), `Prototyp-Schlüssel "${evil}": kein [object Object] im Block`);
  ok(!evilBlock.includes("native code"), `Prototyp-Schlüssel "${evil}": keine Funktion im Block`);
  ok(rowFor(evilRows, "Startbildschirm")?.value === "Startseite", `Prototyp-Schlüssel "${evil}": Startbildschirm fällt auf den Standard`);
}

// ── 8. Positiv-Listen kennen die Alt-Werte ─────────────────────────────────
store.clear();
put("aregoland_identity", { deviceId: POISON.deviceId, is_child: false });
put("aregoland_start_screen", "community"); // Alt-Wert, den die Boot-Migration umschreibt
put("aregoland_cloud_index_providers", [{ id: "a", provider: "s3", label: POISON.cloudAccount }]);
const legacyRows = getSettingsInfo();
ok(rowFor(legacyRows, "Startbildschirm")?.value === "Haus", "Alt-Wert des Startbildschirms wird erkannt");
ok(rowFor(legacyRows, "Wolke-Anbieter-Art")?.value === "S3", "Alt-Kennung des Anbieters wird erkannt");
ok(!buildSettingsBlock().includes(POISON.cloudAccount), "Alt-Kennung: Konto bleibt trotzdem draußen");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
