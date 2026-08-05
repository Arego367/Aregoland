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
//   • „(Standard)“-Marke: Eine nie angefasste Einstellung muss als Standard
//     markiert sein, eine bewusst gesetzte NICHT — sonst kann der Support nicht
//     unterscheiden, ob ein „aus“ gewollt war oder nur nie eingeschaltet wurde.
//   • KEIN KIND ERKENNBAR: Aus dem Block darf sich nicht ablesen lassen, ob das
//     Konto einem Kind gehört. Das Heikle ist nicht der Wert, sondern die
//     STRUKTUR — eine Zeile, die nur bei Kindern (oder nur bei Erwachsenen)
//     auftaucht, verrät genauso viel wie ihr Inhalt, und auch die Standard-Marke
//     kann verraten, wenn ihr Vergleichswert am Konto-Typ hängt. Der Test
//     vergleicht darum den ganzen Zeilen-Aufbau Kind gegen Erwachsen.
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

// ── 4. „(Standard)“-Marke trennt gewollt von nie-angefasst ──────────────────
ok(rowFor(rows, "Nachrichten")?.isDefault === false, "Bewusst gesetztes „aus“ ist NICHT Standard");
ok(rowFor(rows, "Push (Hauptschalter)")?.isDefault === true, "Nie angefasster Hauptschalter ist Standard");
ok(block.includes("Push (Hauptschalter): an (Standard)"), "Standard-Marke steht im Block");
ok(!block.includes("Nachrichten: aus (Standard)"), "Gesetzter Wert trägt KEINE Standard-Marke");

// ── 5. Leerer Speicher: nur Standardwerte, kein Absturz ─────────────────────
store.clear();
const emptyRows = getSettingsInfo();
const emptyBlock = buildSettingsBlock();
ok(emptyRows.length > 0, "Leerer Speicher liefert trotzdem die volle Liste");
ok(
  emptyRows.filter((r) => !r.isDefault).every((r) => ["System-Berechtigung", "Weck-Kanal"].includes(r.label)),
  "Ohne gespeicherte Wahl ist alles als Standard markiert (außer System-Zuständen)",
);
ok(emptyBlock.includes("Häuser stummgeschaltet: 0 von 0 (Standard)"), "Ohne Häuser: 0 von 0");
ok(emptyBlock.includes("Speicher-Limit: unbegrenzt (Standard)"), "Ohne Limit: unbegrenzt");

// ── 6. Kind-Konto ist NICHT erkennbar ───────────────────────────────────────
// Aras (959d): „Nimm auch FSK Stufe raus, das kann man identifizieren ob es ein
// Kind ist oder nicht." Geprüft wird das Prinzip, nicht die eine Zeile: derselbe
// Speicher-Zustand einmal als Erwachsener und einmal als Kind (mit allem, was ein
// Verwalter zustellen kann) muss denselben BLOCK-AUFBAU liefern.
const asAccount = (identity, extra = {}) => {
  store.clear();
  put("aregoland_identity", identity);
  put("aregoland_notifications", { messages: false });
  put("aregoland_spaces", [{ id: "s-1", name: POISON.spaceName }]);
  for (const [k, v] of Object.entries(extra)) put(k, v);
  return { rows: getSettingsInfo(), block: buildSettingsBlock() };
};

const adult = asAccount({ deviceId: POISON.deviceId, is_child: false });
// Ein Kind mit FSK 6, gesperrter Welt, verbotenen Anrufen und Verwalter-Links —
// also allem, was früher eine eigene Zeile oder einen Zusatz erzeugt hat.
const child = asAccount(
  { deviceId: POISON.deviceId, is_child: true, guardians: [{ id: POISON.contactId, name: POISON.displayName }] },
  {
    aregoland_fsk: { level: 6, verified: true, method: "parent" },
    aregoland_child_world_mode: "off",
    aregoland_child_room_likes: "false",
    aregoland_child_settings: { calls_enabled: false, visibleSpaceIds: [POISON.spaceId] },
    aregoland_child_allow_links: "true",
  },
);

const shape = (rows) => rows.map((r) => `${r.group}|${r.label}`).join("\n");
ok(shape(child.rows) === shape(adult.rows), "Kind und Erwachsener haben denselben Zeilen-Aufbau");
ok(
  child.block.split("\n").filter((l) => l.startsWith("— ")).join() ===
    adult.block.split("\n").filter((l) => l.startsWith("— ")).join(),
  "Kind und Erwachsener haben dieselben Gruppen",
);
ok(!child.rows.some((r) => r.group === "account"), "Die Gruppe Konto gibt es nicht mehr");

// Kein Wort, an dem ein Kind hängt — weder Zeile noch Zusatz.
for (const trace of ["FSK", "Kind", "Verwalter", "gesperrt", "Gefällt-mir", "eingeschränkt"]) {
  ok(!child.block.includes(trace), `Kind-Spur bleibt draußen: ${trace}`);
}

// Die Standard-Marke darf nicht verraten: bei Kind-Konten ist Push-aus der
// eingebaute Default. Hinge der Vergleichswert daran, hiesse "Push: aus
// (Standard)" zwangsläufig Kind — die Marke selbst wäre der Verräter.
const childPush = rowFor(child.rows, "Push (Hauptschalter)");
ok(childPush?.value === "aus", "Kind-Default Push aus wird als Wert gemeldet");
ok(childPush?.isDefault === false, "Push-Zeile trägt beim Kind KEINE Standard-Marke");
ok(!child.block.includes("Push (Hauptschalter): aus (Standard)"), "Push-Standard-Marke verrät kein Kind");
// Gegenprobe, dass die Marke überhaupt noch etwas misst: beim Erwachsenen mit
// unangetastetem Push steht sie.
ok(
  adult.block.includes("Push (Hauptschalter): an (Standard)"),
  "Beim Erwachsenen bleibt die Push-Standard-Marke erhalten",
);

// Und weiterhin keine Kennungen — auch nicht die des Verwalters.
for (const [name, value] of Object.entries(POISON)) {
  ok(!child.block.includes(value), `Kind-Konto — Gift-Wert bleibt draußen: ${name}`);
}

// ── 7. „(Standard)" überlebt das Schreiben GANZER Objekte ───────────────────
// Die echten Schreibwege legen nie ein einzelnes Feld ab: ein Tippen auf „Ton"
// schreibt alle 14 Benachrichtigungs-Felder, `saveTheme` schreibt das ganze
// Theme. Würde die Marke daran hängen, ob ein Feld im Speicher STEHT, verlöre
// jede unangetastete Zeile sie beim ersten Tippen — der Support läse dann
// „bewusst abgeschaltet", wo nie jemand war.
store.clear();
put("aregoland_identity", { deviceId: POISON.deviceId, is_child: false });
put("aregoland_notifications", {
  push: true, messages: true, calls: true, sounds: false, contact: true, calendar: true,
  task: true, list: true, files: true, moments: true, family: true, spaces: true,
  reminders: true, reminderTitle: false,
});
put("aregoland_theme", {
  accent: "violet", bgTint: "neutral", textTint: "neutral", iconVivid: "standard",
  fontSize: "normal", font: "system", roundness: "normal", density: "normal", reduceMotion: false,
});
put("aregoland_dark_mode", "true");
const wholeRows = getSettingsInfo();
ok(rowFor(wholeRows, "Ton")?.isDefault === false, "Ganzes Objekt: der gekippte Schalter ist NICHT Standard");
ok(rowFor(wholeRows, "Nachrichten")?.isDefault === true, "Ganzes Objekt: unangetasteter Nachbar bleibt Standard");
ok(
  rowFor(wholeRows, "Erinnerung nennt den Termin")?.isDefault === true,
  "Ganzes Objekt: unangetastetes Aus bleibt Standard",
);
ok(rowFor(wholeRows, "Schriftgröße")?.isDefault === true, "Ganzes Theme: unangetastete Schriftgröße bleibt Standard");
ok(rowFor(wholeRows, "Erscheinungsbild")?.isDefault === true, "Ganzes Theme: unangetastetes Dunkel bleibt Standard");

// ── 8. Prototyp-Schlüssel im Speicher: Text, kein Objekt/keine Funktion ─────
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

// ── 9. Positiv-Listen kennen die Alt-Werte ─────────────────────────────────
store.clear();
put("aregoland_identity", { deviceId: POISON.deviceId, is_child: false });
put("aregoland_start_screen", "community"); // Alt-Wert, den die Boot-Migration umschreibt
put("aregoland_cloud_index_providers", [{ id: "a", provider: "s3", label: POISON.cloudAccount }]);
const legacyRows = getSettingsInfo();
ok(rowFor(legacyRows, "Startbildschirm")?.value === "Haus", "Alt-Wert des Startbildschirms wird erkannt");
ok(rowFor(legacyRows, "Startbildschirm")?.isDefault === false, "Alt-Wert gilt nicht als Standard");
ok(rowFor(legacyRows, "Wolke-Anbieter-Art")?.value === "S3", "Alt-Kennung des Anbieters wird erkannt");
ok(!buildSettingsBlock().includes(POISON.cloudAccount), "Alt-Kennung: Konto bleibt trotzdem draußen");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
